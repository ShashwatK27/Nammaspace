/**
 * Navigation integration and route rendering regression tests.
 *
 * Tests:
 *  1. Navigation adapter with no provider (unavailable)
 *  2. Navigation adapter with dev provider (success for valid targets, unreachable for blocked targets)
 *  3. Scene isolation (real scenes e.g. room2 return unavailable, dev fixtures do not contaminate real scenes)
 *  4. Waypoint validation (rejects empty, non-array, <2 points, NaN, Infinity)
 *  5. RouteRenderer 3D object creation (lines, start marker, waypoint beads, destination highlight, pulsing ring)
 *  6. RouteRenderer cleanup and geometry/material disposal
 *  7. Route replacement when selecting/navigating to a new target
 *  8. Route clearing on request or when target is rejected/cleared
 *  9. FirstPersonControls collision checker hook integration
 * 10. Start position provider hook
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
  setRouteProvider, getRouteProvider, clearRouteProvider,
  requestRoute, clearCurrentRoute, getActiveRoute,
  setStartPositionProvider, isValidWaypoints, RouteStatus,
} from '../src/navigation/navigationAdapter.js';

import { RouteRenderer } from '../src/navigation/routeRenderer.js';
import { DevRouteProvider } from '../src/navigation/devRouteProvider.js';
import { FirstPersonControls } from '../src/firstPersonControls.js';

// Setup global DOM stubs if not present in Node
if (!globalThis.document) {
  globalThis.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    pointerLockElement: null,
  };
}

test('navigationAdapter: returns UNAVAILABLE when no provider is registered', async () => {
  clearRouteProvider();
  clearCurrentRoute();

  const res = await requestRoute({
    sceneId: 'room2',
    destinationId: 'chair-01',
    start: [0, 1.6, 0],
    destinationPosition: [2, 0, -3],
  });

  assert.equal(res.status, RouteStatus.UNAVAILABLE);
  assert.equal(res.message, 'Navigation data not available');
  assert.equal(getActiveRoute(), null);
});

test('navigationAdapter: fails on missing sceneId or destinationId', async () => {
  const res1 = await requestRoute({ destinationId: 'x' });
  assert.equal(res1.status, RouteStatus.ERROR);

  const res2 = await requestRoute({ sceneId: 'room2' });
  assert.equal(res2.status, RouteStatus.ERROR);
});

test('navigationAdapter: dev provider rejects real scene (room2) with UNAVAILABLE', async () => {
  const devProvider = new DevRouteProvider({ supportedScene: 'placeholder-room' });
  setRouteProvider(devProvider);

  // Even with dev provider registered, room2 must NEVER receive fabricated routes
  const res = await requestRoute({
    sceneId: 'room2',
    destinationId: 'chair-01',
    start: [0, 0, 0],
    destinationPosition: [2, 0, 2],
  });

  assert.equal(res.status, RouteStatus.UNAVAILABLE);
  assert.equal(res.message, 'Navigation data not available');
  assert.equal(getActiveRoute(), null);
});

test('navigationAdapter: dev provider returns SUCCESS for valid reachable targets in placeholder-room', async () => {
  const devProvider = new DevRouteProvider({ supportedScene: 'placeholder-room' });
  setRouteProvider(devProvider);

  const res = await requestRoute({
    sceneId: 'placeholder-room',
    destinationId: 'desk-main',
    start: [0, 1.6, 0],
    destinationPosition: [2.0, -2.5, -3.0],
  });

  assert.equal(res.status, RouteStatus.SUCCESS);
  assert.ok(Array.isArray(res.waypoints));
  assert.ok(res.waypoints.length >= 2);
  assert.equal(res.destinationId, 'desk-main');
  assert.equal(res.units, 'scene-units');
  assert.ok(typeof res.distance === 'number' && res.distance > 0);
  assert.deepEqual(getActiveRoute(), res);
});

test('navigationAdapter: dev provider returns UNREACHABLE for unreachable targets (e.g. ceiling fan)', async () => {
  const devProvider = new DevRouteProvider({
    supportedScene: 'placeholder-room',
    unreachableIds: ['fan-ceiling'],
  });
  setRouteProvider(devProvider);

  const res = await requestRoute({
    sceneId: 'placeholder-room',
    destinationId: 'fan-ceiling',
    start: [0, 1.6, 0],
    destinationPosition: [0.0, 1.5, -1.0],
  });

  assert.equal(res.status, RouteStatus.UNREACHABLE);
  assert.equal(res.message, 'No route available');
  assert.equal(getActiveRoute(), null);
});

test('navigationAdapter: start position provider hook works when start is omitted', async () => {
  const devProvider = new DevRouteProvider({ supportedScene: 'placeholder-room' });
  setRouteProvider(devProvider);

  setStartPositionProvider(() => [5, 1.8, 5]);

  const res = await requestRoute({
    sceneId: 'placeholder-room',
    destinationId: 'chair-desk',
    destinationPosition: [1.2, -3.0, -2.4],
  });

  assert.equal(res.status, RouteStatus.SUCCESS);
  assert.deepEqual(res.waypoints[0], [5, 1.8, 5]);

  setStartPositionProvider(null);
});

test('isValidWaypoints: validates array structure and coordinates', () => {
  assert.equal(isValidWaypoints(null), false);
  assert.equal(isValidWaypoints([]), false);
  assert.equal(isValidWaypoints([[0, 0, 0]]), false, 'Need at least 2 points');
  assert.equal(isValidWaypoints([[0, 0, 0], [1, 2]]), false, 'Each point must have 3 components');
  assert.equal(isValidWaypoints([[0, 0, 0], [1, NaN, 2]]), false, 'Rejects NaN');
  assert.equal(isValidWaypoints([[0, 0, 0], [1, Infinity, 2]]), false, 'Rejects Infinity');
  assert.equal(isValidWaypoints([[0, 0, 0], [1, '2', 3]]), false, 'Rejects string');
  assert.equal(isValidWaypoints([[0, 0, 0], [1, 2, 3]]), true, 'Valid 2-point line');
  assert.equal(isValidWaypoints([[0, 0, 0], [1, 1, 1], [2, 2, 2]]), true, 'Valid 3-point line');
});

test('routeRenderer: renders 3D line, start, intermediate beads, and destination highlight', () => {
  const root = new THREE.Group();
  const camera = new THREE.PerspectiveCamera();
  const renderer = new RouteRenderer(root, camera);

  assert.equal(renderer.group.parent, root);

  const route = {
    destinationId: 'target-1',
    waypoints: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 2],
      [3, 0, 2],
    ],
    distance: 4.5,
    units: 'scene-units',
  };

  const rendered = renderer.renderRoute(route);
  assert.equal(rendered, true);
  assert.equal(renderer.getActiveRoute(), route);

  // Check child meshes in group
  const children = renderer.group.children;
  assert.ok(children.length >= 4, 'Should contain line, start marker, beads, dest sphere, dest ring');

  const line = children.find((c) => c.name === 'route-line');
  assert.ok(line, 'Line exists');
  assert.equal(line.geometry.getAttribute('position').count, 4);

  const startMarker = children.find((c) => c.name === 'route-start-marker');
  assert.ok(startMarker, 'Start marker exists');
  assert.deepEqual(startMarker.position.toArray(), [0, 0, 0]);

  const destSphere = children.find((c) => c.name === 'route-dest-sphere');
  assert.ok(destSphere, 'Dest sphere exists');
  assert.deepEqual(destSphere.position.toArray(), [3, 0, 2]);

  const destRing = children.find((c) => c.name === 'route-dest-ring');
  assert.ok(destRing, 'Dest pulsing ring exists');

  // Animation update does not throw
  renderer.update(0.016);

  // Clear route
  renderer.clearRoute();
  assert.equal(renderer.group.children.length, 0);
  assert.equal(renderer.getActiveRoute(), null);

  renderer.dispose();
  assert.equal(renderer.group.parent, null);
});

test('routeRenderer: rejects invalid waypoints safely and clears existing graphics', () => {
  const root = new THREE.Group();
  const camera = new THREE.PerspectiveCamera();
  const renderer = new RouteRenderer(root, camera);

  // Render valid route first
  renderer.renderRoute({
    destinationId: 'd1',
    waypoints: [[0, 0, 0], [1, 1, 1]],
  });
  assert.ok(renderer.group.children.length > 0);

  // Render invalid route: should safely clear and return false
  const ok = renderer.renderRoute({
    destinationId: 'd2',
    waypoints: [[0, 0, 0]], // only 1 point
  });
  assert.equal(ok, false);
  assert.equal(renderer.group.children.length, 0);
  assert.equal(renderer.getActiveRoute(), null);

  renderer.dispose();
});

test('routeRenderer: route replacement disposes old route and renders new', () => {
  const root = new THREE.Group();
  const camera = new THREE.PerspectiveCamera();
  const renderer = new RouteRenderer(root, camera);

  const route1 = {
    destinationId: 'd1',
    waypoints: [[0, 0, 0], [1, 0, 0]],
  };
  const route2 = {
    destinationId: 'd2',
    waypoints: [[5, 0, 5], [10, 0, 10], [15, 0, 15]],
  };

  renderer.renderRoute(route1);
  assert.equal(renderer.getActiveRoute().destinationId, 'd1');

  // Replace with route2
  renderer.renderRoute(route2);
  assert.equal(renderer.getActiveRoute().destinationId, 'd2');
  const dest = renderer.group.children.find((c) => c.name === 'route-dest-sphere');
  assert.deepEqual(dest.position.toArray(), [15, 0, 15]);

  renderer.dispose();
});

test('firstPersonControls: accepts optional collision checker hook without breaking normal movement', () => {
  const camera = new THREE.PerspectiveCamera();
  const domElement = {
    addEventListener: () => {},
    removeEventListener: () => {},
    ownerDocument: globalThis.document,
    getRootNode: () => globalThis.document,
  };

  const sceneConfig = {
    player: { walkSpeed: 10, eyeHeight: 1.6, flyVertical: false },
    bounds: { min: [-100, 0, -100], max: [100, 10, 100] },
    spawn: { position: [0, 1.6, 0], yaw: 0 },
  };

  const controls = new FirstPersonControls(camera, domElement, sceneConfig);
  assert.equal(controls.getCollisionChecker(), null);

  // Baseline movement without collision checker
  controls.keys.forward = true;
  controls.update(0.1);
  assert.notEqual(camera.position.z, 0, 'Camera should move forward');

  // Set collision checker that blocks all movement
  let checkerCalled = false;
  controls.setCollisionChecker((current, candidate) => {
    checkerCalled = true;
    return false; // block movement
  });

  const posBefore = camera.position.clone();
  controls.update(0.1);
  assert.equal(checkerCalled, true, 'Collision checker was called');
  assert.deepEqual(camera.position, posBefore, 'Movement was blocked by collision checker');

  // Clear collision checker
  controls.setCollisionChecker(null);
  assert.equal(controls.getCollisionChecker(), null);
});
