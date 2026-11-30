import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { compileFloorPlan } from '../tools/build-map.mjs';
import { normalizeMap, gridToWorld } from '../../viewer/src/navigation/navMap.js';
import { NavigationEngine } from '../../viewer/src/navigation/navigationCore.js';
import { createNavigationService } from '../../viewer/src/navigation/navigationService.js';
import { toViewerMap, createViewerNavigationProvider } from '../../viewer/src/navigation/viewerNavigationBridge.js';
import { getFloorFrame, sceneToMap, mapToScene } from '../../viewer/src/navigation/mapContract.js';

const options = { allowSynthetic: true, allowSceneUnits: true };
const rows = ['...#...', '...#...', '.......', '...#...', '...#...'];
function fixture(extra = {}) {
  return compileFloorPlan({
    sceneId: 'synthetic-bridge-test', synthetic: true,
    units: 'scene-units', scaleVerified: false, coordinateSpace: 'scene-root',
    origin: [0, 0], rotation: 0, cellSize: 1, playerRadius: 0.2,
    floorY: -8.6, yRange: [-8.6, 1], rows, ...extra,
  }, options);
}
const start = [1.5, 0, 1.5], goal = [5.5, 0, 1.5];

// Exercise the supplied viewer adapter, substituting only its missing event bus dependency.
const busURL = `data:text/javascript,${encodeURIComponent('export const events=[]; export const emit=(name,data)=>events.push({name,data}); export const on=()=>{};')}`;
const source = await readFile(new URL('./fixtures/navigationAdapter.fixture.js', import.meta.url), 'utf8');
const adapter = await import(`data:text/javascript,${encodeURIComponent(source.replace('../core/eventBus.js', busURL))}`);
const bus = await import(busURL);

test('scene-unit maps need explicit opt-in and cannot claim verified scale', () => {
  assert.throws(() => normalizeMap(fixture(), { allowSynthetic: true }), /allowSceneUnits/);
  assert.throws(() => normalizeMap({ ...fixture(), scaleVerified: true }, options), /verified/);
  assert.throws(() => normalizeMap({ ...fixture(), metersPerUnit: -1 }, options), /positive/);
  assert.equal(new NavigationEngine(fixture(), options).findRoute({ start, goal }).units, 'scene-units');
});

test('scene-unit object approach requires an explicit distance in map units', () => {
  const nav = new NavigationEngine(fixture({ rows: Array(6).fill('......') }), options);
  const object = { id: 'desk', aabb: { min: [3, -8.6, 2], max: [4, -7.6, 4] } };
  assert.throws(() => nav.findRoute({ start, object }), /maxApproachDistance/);
  const result = nav.findRoute({ start, object, maxApproachDistance: 1 });
  assert.equal(result.status, 'ok');
  assert.ok(result.approachPoint[0] < 3 || result.approachPoint[0] > 4 || result.approachPoint[2] < 2 || result.approachPoint[2] > 4);
});

test('uniformly scaled maps preserve doorway routing and wall collision', () => {
  const a = fixture(), factor = 5;
  const b = { ...a, origin: a.origin.map(v => v * factor), cellSize: a.cellSize * factor, resolution: a.resolution * factor,
    floorY: a.floorY * factor, yRange: a.yRange.map(v => v * factor), playerRadius: a.playerRadius * factor };
  const first = new NavigationEngine(a, options), second = new NavigationEngine(b, options);
  const scale = p => p.map(v => v * factor);
  const routeA = first.findRoute({ start, goal }), routeB = second.findRoute({ start: scale(start), goal: scale(goal) });
  assert.equal(routeA.status, 'ok'); assert.equal(routeB.status, 'ok');
  assert.ok(Math.abs(routeB.distance - factor * routeA.distance) < 1e-7);
  assert.equal(first.canMove(start, goal), false); assert.equal(second.canMove(scale(start), scale(goal)), false);
});

test('frontend conversion preserves free, blocked and unknown cells', () => {
  const converted = toViewerMap(fixture({ rows: ['.#?', '...'] }), options);
  assert.deepEqual(converted.floors[0].occupancyGrid.data, [1, 2, 0, 1, 1, 1]);
  assert.deepEqual(converted.unitScale, { units: 'scene-units', metersPerUnit: null, verified: false });
});

test('rotated and translated cell centres align with the supplied frontend transforms', () => {
  const map = fixture({ origin: [-12, 7], rotation: 0.73 });
  const frame = getFloorFrame(toViewerMap(map, options).floors[0]);
  for (let row = 0; row < map.size[1]; row++) for (let col = 0; col < map.size[0]; col++) {
    const point = gridToWorld(map, col, row), projected = sceneToMap(point[0], point[2], frame);
    assert.ok(Math.abs(projected.mx - col - 0.5) < 1e-8);
    assert.ok(Math.abs(projected.my - row - 0.5) < 1e-8);
    const back = mapToScene(projected.u, projected.v, frame);
    assert.ok(Math.abs(back[0] - point[0]) < 1e-8 && Math.abs(back[1] - point[2]) < 1e-8);
  }
});

test('bridge rejects unconfirmed coordinate space and metric scale', () => {
  assert.throws(() => toViewerMap(fixture({ coordinateSpace: 'viewer-world' }), options), /scene-root/);
  assert.throws(() => toViewerMap(fixture({ units: 'm' }), options), /scaleVerified/);
  const converted = toViewerMap(fixture({ units: 'm', scaleVerified: true }), options);
  assert.equal(converted.unitScale.units, 'meters');
  assert.equal(converted.unitScale.metersPerUnit, 1);
});

test('real scene-unit maps still require geometry review independent of calibration', () => {
  assert.throws(() => new NavigationEngine({ ...fixture(), synthetic: false }, options), /review/);
  const map = { ...fixture(), synthetic: false, verification: { approved: true, reviewer: 'Test fixture only', alignmentReference: 'Test alignment only' } };
  assert.doesNotThrow(() => new NavigationEngine(map, { allowSceneUnits: true }));
});

test('provider works through viewer adapter, emits a route and keeps scene isolation', async () => {
  const service = createNavigationService(options); service.registerMap(fixture());
  const provider = createViewerNavigationProvider(service);
  adapter.setRouteProvider(provider);
  const result = await adapter.requestRoute({ sceneId: 'synthetic-bridge-test', destinationId: 'target', start, approachPoint: goal });
  assert.equal(result.status, 'success'); assert.equal(result.units, 'scene-units');
  assert.ok(result.waypoints.length >= 2);
  assert.equal(bus.events.at(-1).name, 'navigation:route-found');
  const wrongScene = await adapter.requestRoute({ sceneId: 'room2', destinationId: 'target', start, approachPoint: goal });
  assert.equal(wrongScene.status, 'unavailable'); assert.equal(adapter.getActiveRoute(), null);
});

test('provider preserves unreachable result through the actual adapter', async () => {
  const service = createNavigationService(options); service.registerMap(fixture({ rows: Array(5).fill('...#...') }));
  adapter.setRouteProvider(createViewerNavigationProvider(service));
  const result = await adapter.requestRoute({ sceneId: 'synthetic-bridge-test', destinationId: 'target', start, approachPoint: goal });
  assert.equal(result.status, 'unreachable'); assert.equal(adapter.getActiveRoute(), null);
});

test('already-arrived route satisfies the viewer two-waypoint requirement with zero distance', async () => {
  const service = createNavigationService(options); service.registerMap(fixture());
  adapter.setRouteProvider(createViewerNavigationProvider(service));
  const result = await adapter.requestRoute({ sceneId: 'synthetic-bridge-test', destinationId: 'here', start, approachPoint: start });
  assert.equal(result.status, 'success'); assert.equal(result.distance, 0); assert.equal(result.waypoints.length, 2);
});

test('provider requires object geometry or reviewed approach rather than using a marker', async () => {
  const service = createNavigationService(options); service.registerMap(fixture());
  const provider = createViewerNavigationProvider(service);
  const result = await provider.findRoute({ sceneId: 'synthetic-bridge-test', destinationId: 'desk', start, destinationPosition: goal });
  assert.equal(result.status, 'unavailable');
});

test('object resolver and nested scene-unit engine produce a safe approach', async () => {
  const map = fixture({ rows: Array(6).fill('......') });
  const service = createNavigationService(options); service.registerMap(map);
  const object = { id: 'desk', aabb: { min: [3, -8.6, 2], max: [4, -7, 4] } };
  const provider = createViewerNavigationProvider(service, { resolveObject: () => object, maxApproachDistance: 1 });
  const result = await provider.findRoute({ sceneId: map.sceneId, destinationId: 'desk', start });
  assert.equal(result.status, 'success');
  const nav = new NavigationEngine(map, { ...options, extraObstacles: [[3, 2, 4, 4]] });
  for (let i = 1; i < result.waypoints.length; i++) assert.ok(nav.canMove(result.waypoints[i - 1], result.waypoints[i]));
});

test('provider collision hook refreshes after replacement and blocks after unload', () => {
  const service = createNavigationService(options), provider = createViewerNavigationProvider(service);
  const check = provider.getCollisionChecker('synthetic-bridge-test');
  assert.equal(check(start, goal), false);
  service.registerMap(fixture({ rows: Array(5).fill('.......') }));
  assert.equal(check(start, goal), true);
  service.registerMap(fixture()); assert.equal(check(start, goal), false);
  service.unregisterMap('synthetic-bridge-test'); assert.equal(check.canOccupy(start), false);
});
