import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { draftSource } from '../src/review/draftMapModel.js';
import { connectNavigation } from '../src/navigation/navigationIntegration.js';
import { requestRoute, getActiveRoute, hasRouteProvider, setRouteProvider, clearCurrentRoute } from '../src/navigation/navigationAdapter.js';
import { getMapState } from '../src/ui/minimap.js';

const folder = new URL('../public/scenes/navigation-test-room/', import.meta.url);
const config = JSON.parse(await readFile(new URL('scene.json', folder), 'utf8'));
const map = JSON.parse(await readFile(new URL('navmap.json', folder), 'utf8'));
const objects = JSON.parse(await readFile(new URL('objects.json', folder), 'utf8')).objects;
async function setup({ sceneId = config.id, sceneConfig = config, mapData = map, spawn = config.spawn.position, mutableObjects = structuredClone(objects) } = {}) {
  const camera = new THREE.PerspectiveCamera(); camera.position.fromArray(spawn);
  const root = new THREE.Group();
  const controls = { camera, spawn: { position: [...spawn] }, flyVertical: true,
    setCollisionChecker(checker) { this.checker = checker; } };
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => structuredClone(mapData) });
  let connection;
  try {
    connection = await connectNavigation({ sceneId, config: structuredClone(sceneConfig), sceneUrl: `/scenes/${sceneId}/scene.json`, root, controls,
      getObjects: () => mutableObjects,
      getOriginal: id => objects.find(o => o.id === id) });
  } finally { globalThis.fetch = previousFetch; }
  return { connection, controls, root, mutableObjects };
}

test('fixture connects map, minimap, grounded camera, collision and actual route adapter', async () => {
  const { connection, controls } = await setup();
  assert.equal(connection.ready, true); assert.equal(getMapState().hasMapData, true);
  assert.equal(controls.flyVertical, false); assert.equal(controls.eyeHeight, 1.6);
  assert.equal(controls.checker(new THREE.Vector3(3.125, 1.6, 1.125), new THREE.Vector3(5.125, 1.6, 1.125)), false);
  const result = await requestRoute({ sceneId: config.id, destinationId: 'test-desk', start: config.spawn.position, destinationPosition: objects[0].position });
  assert.equal(result.status, 'success'); assert.equal(result.units, 'scene-units');
  for (let i = 1; i < result.waypoints.length; i++) assert.ok(connection.provider.getCollisionChecker(config.id)(result.waypoints[i-1], result.waypoints[i]));
});

test('missing room2 map keeps navigation unavailable without inventing geometry', async () => {
  const { connection } = await setup({ sceneId: 'room2', sceneConfig: { ...config, id: 'scene-001', syntheticNavigationFixture: false, assets: {} } });
  assert.equal(connection.ready, false); assert.equal(hasRouteProvider(), false); assert.equal(getMapState().hasMapData, false);
});

test('metricScale 1.0 cannot enable real navigation without explicit calibrated status', async () => {
  for (const calibration of [undefined, { status: 'uncalibrated' }, { status: 'pending' }]) {
    const sceneConfig = { ...config, id: 'room2', syntheticNavigationFixture: false, units: 'm', metricScale: 1, calibration };
    const { connection } = await setup({ sceneId: 'room2', sceneConfig });
    assert.equal(connection.ready, false);
    assert.match(connection.message, /calibration pending/);
    assert.equal(hasRouteProvider(), false);
    assert.equal(getMapState().hasMapData, false);
  }
});

test('calibrated metric scene consumes metres unchanged and still requires a reviewed metric map', async () => {
  const sceneConfig = { ...config, assets:{...config.assets,splat:'splat/test.ksplat'}, schema: 'nammaspace/scene@3', id: 'room2', syntheticNavigationFixture: false,
    units: 'm', metricScale: 1, sceneVersion:'test-v1', player:{...config.player,radius:0.25}, calibration: { status: 'calibrated', scaleFactorApplied: 0.2,method:'synthetic-test-only',reference:'Invented test geometry',date:'2026-11-28' } };
  const mapData = { ...map, sceneId: 'room2', synthetic: false, units: 'm', scaleVerified: true,
    sceneVersion:'test-v1',source:draftSource('room2',sceneConfig),
    verification: { approved: true, floorReviewed:true,clearanceReviewed:true,alignmentReviewed:true,reviewer: 'Automated test fixture only', alignmentReference: 'Invented geometry for testing; not a real room2 map' } };
  const { connection, controls } = await setup({ sceneId: 'room2', sceneConfig, mapData });
  assert.equal(connection.ready, true);
  assert.deepEqual(controls.camera.position.toArray(), config.spawn.position);
  assert.equal(controls.eyeHeight, 1.6);
  const result = await requestRoute({ sceneId: 'room2', destinationId: 'test-desk', start: config.spawn.position });
  assert.equal(result.status, 'success'); assert.equal(result.units, 'm');
  assert.ok(result.distance > 4, 'provenance scaleFactorApplied is not multiplied again');
  for (const invalidUnits of ['arbitrary', 'scene-units']) {
    assert.equal((await setup({ sceneId: 'room2', sceneConfig: { ...sceneConfig, units: invalidUnits }, mapData })).connection.ready, false);
    assert.equal((await setup({ sceneId: 'room2', sceneConfig, mapData: { ...mapData, units: invalidUnits, scaleVerified: false } })).connection.ready, false);
  }
  assert.equal((await setup({ sceneId: 'room2', sceneConfig, mapData: { ...mapData, verification: { approved: false } } })).connection.ready, false);
});

test('wrong scene key and synthetic data in real scenes are refused', async () => {
  assert.equal((await setup({ mapData: { ...map, sceneId: 'other' } })).connection.ready, false);
  const { connection } = await setup({ sceneId: 'room2', sceneConfig: { ...config, id: 'room2', syntheticNavigationFixture: false }, mapData: { ...map, sceneId: 'room2' } });
  assert.equal(connection.ready, false);
});

test('blocked spawn cannot enable grounded navigation', async () => {
  const { connection } = await setup({ spawn: [0.125, 1.6, 0.125] });
  assert.equal(connection.ready, false); assert.match(connection.message, /Spawn/);
});

test('height above floor must be explicit and within reviewed body slab', async () => {
  const bad = structuredClone(config); delete bad.player.heightAboveFloor;
  assert.equal((await setup({ sceneConfig: bad })).connection.ready, false);
  bad.player.heightAboveFloor = 10;
  assert.equal((await setup({ sceneConfig: bad })).connection.ready, false);
});

test('annotation movement updates collisions and invalidates prior route', async () => {
  const { connection, mutableObjects } = await setup();
  const request = { sceneId: config.id, destinationId: 'test-desk', start: config.spawn.position };
  assert.equal((await requestRoute(request)).status, 'success');
  mutableObjects[0].position = [2.5, 0.6, 3.5]; connection.refreshObjects();
  assert.equal(getActiveRoute(), null);
  const check = connection.provider.getCollisionChecker(config.id);
  assert.equal(check.canOccupy([2.5, 1.6, 3.5]), false);
  assert.equal(check.canOccupy([6.5, 1.6, 4]), false);
});

test('rejecting an object prevents routing to it and retains collision footprint', async () => {
  const { connection, mutableObjects } = await setup();
  mutableObjects[0]._reviewStatus = 'rejected'; connection.refreshObjects();
  const result = await requestRoute({ sceneId: config.id, destinationId: 'test-desk', start: config.spawn.position, destinationPosition: objects[0].position });
  assert.equal(result.status, 'unavailable');
  assert.equal(connection.provider.getCollisionChecker(config.id).canOccupy([6.5, 1.6, 4]), false);
});

test('clearing an in-flight route prevents it from being displayed later', async () => {
  let resolveRoute;
  setRouteProvider({ findRoute: () => new Promise(resolve => { resolveRoute = resolve; }) });
  const pending = requestRoute({ sceneId: 'test', destinationId: 'target', start: [0,0,0] });
  clearCurrentRoute(); resolveRoute({ status:'success', waypoints:[[0,0,0],[1,0,0]] });
  assert.equal((await pending).status, 'unavailable'); assert.equal(getActiveRoute(), null);
});

test('a late older request cannot replace a newer route', async () => {
  let resolveOld;
  setRouteProvider({ findRoute: ({destinationId}) => destinationId === 'old'
    ? new Promise(resolve => { resolveOld = resolve; })
    : { status: 'success', waypoints: [[0,0,0],[2,0,0]] } });
  const old = requestRoute({ sceneId: 'test', destinationId: 'old', start: [0,0,0] });
  await requestRoute({ sceneId:'test', destinationId:'new', start:[0,0,0] });
  resolveOld({ status:'success', waypoints:[[0,0,0],[1,0,0]] }); await old;
  assert.equal(getActiveRoute().destinationId, 'new');
});
