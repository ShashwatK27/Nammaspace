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

test('routeRenderer: ground arrows follow each turn and destination circle remains flat', () => {
  const root=new THREE.Group(),camera=new THREE.PerspectiveCamera();
  const renderer=new RouteRenderer(root,camera);
  const route={destinationId:'target-1',waypoints:[[0,0,0],[2,0,0],[2,0,3],[5,0,3]],units:'scene-units'};
  assert.equal(renderer.renderRoute(route),true);assert.equal(renderer.getActiveRoute(),route);
  assert.equal(renderer.group.children.some(child=>child.isLine),false,'3D guidance uses ground arrows');
  const arrows=renderer.group.getObjectByName('route-ground-arrows');
  assert.ok(arrows?.isInstancedMesh);assert.ok(arrows.count>3);
  const matrix=new THREE.Matrix4();
  for(let i=0;i<arrows.count;i++) {
    arrows.getMatrixAt(i,matrix);
    const position=new THREE.Vector3().setFromMatrixPosition(matrix),forward=new THREE.Vector3(0,0,1).transformDirection(matrix);
    assert.ok(Math.abs(position.y-renderer.heightOffset)<1e-6);
    const leg=position.x<1.999 ? [1,0,0] : position.z<2.999 ? [0,0,1] : [1,0,0];
    assert.ok(forward.distanceTo(new THREE.Vector3(...leg))<1e-6,'arrows point along their own route leg');
    const attribute=arrows.geometry.getAttribute('position');
    for(let vertex=0;vertex<attribute.count;vertex++) {
      const point=new THREE.Vector3().fromBufferAttribute(attribute,vertex).applyMatrix4(matrix);
      assert.ok(Math.abs(point.y-renderer.heightOffset)<1e-6,'chevrons lie on the ground plane');
      const onReviewedLeg=leg[2]===1 ? Math.abs(point.x-2)<.19 && point.z>=0 && point.z<=3
        : position.x<1.999 ? Math.abs(point.z)<.19 && point.x>=0 && point.x<=2
        : Math.abs(point.z-3)<.19 && point.x>=2 && point.x<=5;
      assert.ok(onReviewedLeg,'arrow geometry must not extend through a turn');
    }
  }
  const ring=renderer.group.getObjectByName('route-dest-ring'),disc=renderer.group.getObjectByName('route-dest-disc');
  assert.ok(ring&&disc);assert.deepEqual(ring.position.toArray(),[5,renderer.heightOffset,3]);
  assert.ok(ring.geometry.parameters.outerRadius>=.5,'destination is a large floor marker');
  const before=ring.quaternion.clone();camera.position.set(10,7,-10);renderer.update(.016);
  assert.ok(ring.quaternion.equals(before),'moving camera must not tilt the floor circle');
  const vertices=ring.geometry.getAttribute('position');
  for(let i=0;i<vertices.count;i++)assert.ok(Math.abs(vertices.getY(i))<1e-6);
  let disposed=0;arrows.addEventListener('dispose',()=>disposed++);ring.geometry.addEventListener('dispose',()=>disposed++);
  renderer.clearRoute();assert.equal(disposed,2);assert.equal(renderer.group.children.length,0);assert.equal(renderer.getActiveRoute(),null);
  renderer.dispose();assert.equal(renderer.group.parent,null);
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
  const dest = renderer.group.children.find((c) => c.name === 'route-dest-ring');
  assert.deepEqual(dest.position.toArray(), [15, renderer.heightOffset, 15]);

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


test('routeRenderer: an already-reached route shows only the destination without invalid arrow matrices',()=>{
  const renderer=new RouteRenderer(new THREE.Group(),new THREE.PerspectiveCamera());
  assert.equal(renderer.renderRoute({waypoints:[[2,-1,3],[2,-1,3]]}),true);
  assert.equal(renderer.group.getObjectByName('route-ground-arrows'),undefined);
  assert.deepEqual(renderer.group.getObjectByName('route-dest-ring').position.toArray(),[2,-1+renderer.heightOffset,3]);
  renderer.dispose();
});

test('routeRenderer: very long paths keep arrow resources bounded',()=>{
  const renderer=new RouteRenderer(new THREE.Group(),new THREE.PerspectiveCamera(),{maxArrows:32});
  assert.equal(renderer.renderRoute({waypoints:[[0,0,0],[10000,0,0],[10000,0,10000]]}),true);
  const arrows=renderer.group.getObjectByName('route-ground-arrows');assert.ok(arrows.count>0&&arrows.count<=32);
  renderer.dispose();
});

test('auditorium destination stays low, has no light column and clears on arrival',async()=>{
  const {platformDisplay}=await import('../src/navigation/platformDisplay.js');
  const root=new THREE.Group(), camera=new THREE.PerspectiveCamera();
  const renderer=new RouteRenderer(root,camera,{...platformDisplay,heightOffset:.009});
  const route={waypoints:[[0,0,0],[.3,0,.06]]};
  assert.ok(renderer.renderRoute(route));
  const group=renderer.group, ring=group.getObjectByName('route-dest-ring');
  const caret=group.getObjectByName('route-arrival-caret');
  assert.ok(caret && ring);
  assert.equal(group.getObjectByName('route-dest-beacon'),undefined);
  group.traverse(o=>{if(o.isMesh) {
    assert.equal(o.material.depthTest,true);
    assert.notEqual(o.material.blending,THREE.AdditiveBlending);
  }});
  camera.rotation.set(-.55,.9,0);
  renderer.update();
  assert.ok(caret.quaternion.angleTo(camera.quaternion)<1e-6);
  assert.ok(caret.position.y-ring.position.y<.03);
  assert.equal(ring.position.y,platformDisplay.floor(.3,.06)+.009);
  let disposed=false;
  ring.geometry.addEventListener('dispose',()=>disposed=true);
  renderer.clearRoute();
  assert.ok(disposed);
  assert.equal(group.children.length,0);
  renderer.dispose();
});
