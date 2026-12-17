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

test('auditorium dots, selected rings and crosshair hits stay in the fitted volumes',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {normalizeObjectCatalogue}=await import('../src/data/sceneObjects.js');
  const {platformDisplay}=await import('../src/navigation/platformDisplay.js');
  const load=async file=>JSON.parse(await readFile(new URL('../public/scenes/platform/'+file,import.meta.url),'utf8'));
  const objects=normalizeObjectCatalogue(await load('objects.json'));
  const map=await load('navmap.json');
  const camera=new THREE.PerspectiveCamera(70,1,.003,10);
  const root=new THREE.Group();
  const layer=new ObjectMarkers(root,camera,canvas,objects,.06);
  layer.setVisible(true);
  const aim=target=>{
    camera.lookAt(target);
    return layer.objectAtScreenCenter(camera)?.object.id;
  };
  for(const obj of objects){
    const [x,,z]=map.landmarks[obj.id].goal;
    camera.position.set(x,platformDisplay.floor(x,z)+.16,z);
    const centre=new THREE.Vector3(...obj.position);
    assert.equal(aim(centre),obj.id,obj.name);
    const dot=layer.markerMap.get(obj.id);
    const bound=Math.min(obj.dimensions.w,obj.dimensions.h,obj.dimensions.d)/2;
    assert.ok(dot.position.equals(centre));
    select(obj);
    layer.update();
    assert.ok(layer._ring.position.equals(centre));
    assert.ok(dot.scale.x*dot.geometry.parameters.radius<=bound);
    assert.ok(layer._ring.userData.baseScale*1.12*layer._ring.geometry.parameters.outerRadius<=bound);
    deselect();
  }
  const at=(u,v)=>new THREE.Vector3(Math.cos(.35)*u+Math.sin(.35)*v,0,-Math.sin(.35)*u+Math.cos(.35)*v);
  camera.position.copy(at(.312,-.413));
  assert.equal(aim(at(.312,-.584)),undefined,'wall beside side door must stay unlabelled');
  layer.dispose();
});
