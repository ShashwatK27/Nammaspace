import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ObjectMarkers } from '../src/scene/objectMarkers.js';
import { CameraAnimator } from '../src/scene/cameraAnimator.js';
import { select, deselect, getSelected } from '../src/core/selectionManager.js';

const item = { id: 'verified-1', name: 'Chair', category: 'Furniture', color: '#123456', position: [1, 2, 3], dimensions: null };
const canvas = { addEventListener() {}, removeEventListener() {} };

test('marker positions remain local to a scene root and data replacement clears geometry', () => {
  const root = new THREE.Group();
  root.position.x = 10;
  root.updateMatrixWorld(true);
  const camera = new THREE.PerspectiveCamera();
  const layer = new ObjectMarkers(root, camera, canvas, [item]);
  assert.equal(layer.group.parent, root);
  assert.deepEqual(layer.markerMap.get(item.id).position.toArray(), [1, 2, 3]);
  assert.equal(layer.group.visible, false, 'markers must begin hidden');
  layer.setVisible(true);
  assert.equal(layer.group.visible, true);
  select(item);
  assert.equal(layer._ring.visible, true);
  layer.setObjects([]);
  assert.equal(layer.group.visible, false);
  assert.equal(layer.markerMap.size, 0);
  deselect();
  layer.dispose();
  assert.equal(layer.group.parent, null);
});

test('camera focus transforms local object coordinates into world space', () => {
  globalThis.document = { pointerLockElement: null };
  const sceneRoot = new THREE.Group();
  sceneRoot.position.x = 10;
  sceneRoot.updateMatrixWorld(true);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 2, 6);
  const animator = new CameraAnimator(camera, { controls: null, sceneRoot });
  animator.focusOn(item);
  assert.deepEqual(animator._targetLook.toArray(), [11, 2, 3]);
  animator.cancel();
  assert.equal(animator.isAnimating, false);
  animator.dispose();
  delete globalThis.document;
});
