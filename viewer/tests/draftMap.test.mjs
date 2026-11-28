import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { normalizeMap } from '../src/navigation/navMap.js';
import { draftSource, createDraft, importDraft, paintDraft, worldToDraftCell, draftStats } from '../src/review/draftMapModel.js';
import { sampleSceneEvidence } from '../src/review/sceneEvidence.js';

const config = { id:'scene-001', units:'arbitrary', metricScale:null, calibration:{status:'uncalibrated'},
  bounds:{min:[-2,-8.6,-3],max:[4,5,1]}, assets:{splat:'splat/scene.ksplat'} };
const source = () => draftSource('room2',structuredClone(config));
const draft = () => createDraft(source(),1);

test('all draft cells start unknown, in the active scene-root frame', () => {
  const value=draft(); assert.equal(value.sceneId,'room2');assert.deepEqual(value.origin,[-2,-3]);
  assert.deepEqual(value.dimensions,{width:6,height:4});assert.equal(value.planeY,-8.6);
  assert.deepEqual(draftStats(value),{unknown:24,proposedFree:0,blocked:0,total:24});
  assert.deepEqual(value.review,{status:'draft',approved:false,notes:''});
});
test('metres require explicit calibrated status, never metricScale alone', () => {
  assert.equal(draftSource('room2',{...config,units:'m',metricScale:1}).units,'scene-units');
  assert.equal(draftSource('room2',{...config,units:'m',calibration:{status:'calibrated'}}).units,'m');
});
test('painting brush clips at the map edge and unknown erases a proposal', () => {
  const value=draft();paintDraft(value,0,0,1,3);assert.equal(draftStats(value).proposedFree,4);
  paintDraft(value,0,0,0);assert.equal(draftStats(value).unknown,21);
  paintDraft(value,5,3,2,5);assert.equal(value.cells.length,24);
  assert.equal(draftStats(value).blocked,9);
});
test('outside positions do not paint or wrap to another row', () => {
  const value=draft();paintDraft(value,-1,0,2);paintDraft(value,6,0,2);
  assert.equal(draftStats(value).unknown,24);
  assert.deepEqual(worldToDraftCell(value,-1.5,-2.5),[0,0]);
  assert.equal(worldToDraftCell(value,4,-2),null);assert.equal(worldToDraftCell(value,0,1),null);
  assert.equal(worldToDraftCell(value,NaN,0),null);
});
test('draft JSON round trip preserves painted regions, notes and height filters', () => {
  const value=draft();paintDraft(value,2,1,2);value.review.notes='Doorway needs capture-frame review';value.evidenceBand=[-8.6,-4];
  const restored=importDraft(JSON.parse(JSON.stringify(value)),source());
  assert.deepEqual(restored.cells,value.cells);assert.deepEqual(restored.review,value.review);assert.deepEqual(restored.evidenceBand,[-8.6,-4]);
});
test('drafts cannot be approved or loaded as runtime navmaps', () => {
  const value=draft();assert.throws(()=>normalizeMap(value),/schema/);
  assert.throws(()=>importDraft({...value,schema:'nammaspace/navmap@1'},source()),/format/);
  assert.throws(()=>importDraft({...value,review:{...value.review,approved:true}},source()),/unapproved/);
});
test('scene, transform, geometry path, version and calibration changes invalidate old drafts', () => {
  const value=draft();
  const changes=[{...config,id:'other'}, {...config,transform:{quaternion:[0,1,0,0]}},
    {...config,assets:{mesh:'different.glb'}},{...config,sceneVersion:'new-export'},
    {...config,units:'m',calibration:{status:'calibrated'}}];
  for(const changed of changes)assert.throws(()=>importDraft(value,draftSource('room2',changed)),/configuration/);
  assert.throws(()=>importDraft({...value,sceneId:'other'},source()),/scene/);
});
test('invalid dimensions, state values and nonfinite filters are rejected', () => {
  const value=draft();
  assert.throws(()=>createDraft(source(),0),/positive/);assert.throws(()=>createDraft(source(),0.00001),/large/);
  assert.throws(()=>importDraft({...value,cells:[1]},source()),/grid/);
  assert.throws(()=>importDraft({...value,cells:value.cells.map(()=>7)},source()),/grid/);
  assert.throws(()=>importDraft({...value,evidenceBand:[3,-2]},source()),/band/);
  assert.throws(()=>importDraft({...value,planeY:NaN},source()),/plane/);
  assert.throws(()=>paintDraft(value,0,0,9),/brush/);
});
test('geometry sampling transforms vertices into scene-root local coordinates', () => {
  const root=new THREE.Group();root.position.set(50,20,-7);root.rotation.y=0.7;
  const geometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(1,2,3)]);
  const points=new THREE.Points(geometry,new THREE.PointsMaterial());points.position.set(4,0,-1);root.add(points);
  const evidence=sampleSceneEvidence(root);
  assert.equal(evidence.points.length,1);
  for(let i=0;i<3;i++)assert.ok(Math.abs(evidence.points[0][i]-[5,2,2][i])<1e-8);
});
test('splat centres include the renderer scene transform and honour sample limits', () => {
  const root=new THREE.Group(),mesh=new THREE.Group();let requestedTransform=false;
  mesh.getSplatCount=()=>100;
  mesh.getSplatCenter=(index,point,apply)=>{requestedTransform=apply;point.set(index,2,3);};
  root.add(mesh);const evidence=sampleSceneEvidence(root,10);
  assert.equal(requestedTransform,true);assert.equal(evidence.points.length,10);assert.equal(evidence.sourceCount,100);
  assert.equal(evidence.kind,'splat centres');
});
test('object markers and route graphics are excluded from geometry evidence', () => {
  const root=new THREE.Group();
  for(const name of ['object-markers','route-visualization']){
    const group=new THREE.Group();group.name=name;group.add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial()));root.add(group);
  }
  assert.equal(sampleSceneEvidence(root).points.length,0);
});
