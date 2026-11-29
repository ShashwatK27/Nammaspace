import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdtemp,rm,readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {makeWorkflowFixture} from '../tools/workflow-fixture.mjs';
import {readBundle,enforce,stageBundle,jsonWrite,jsonRead,viewerRoot,convertObjects} from '../tools/bundle-io.mjs';
import {validateBundleData} from '../src/bundle/validateBundle.js';
import {promoteDraft} from '../src/review/promoteDraft.js';
import {draftSource} from '../src/review/draftMapModel.js';
import {NavigationEngine} from '../src/navigation/navigationCore.js';
import {normalizeMap} from '../src/navigation/navMap.js';
import {objectBounds,objectObstacles} from '../src/data/objectGeometry.js';
import {loadSceneObjects,catalogueRevision} from '../src/data/sceneObjects.js';
import {loadAnnotations,correctPosition,getAnnotatedObject,getOriginalObject,renamObject} from '../src/data/annotationManager.js';
import {connectNavigation} from '../src/navigation/navigationIntegration.js';
import * as THREE from 'three';

async function inTemp(fn){const folder=await mkdtemp(path.join(tmpdir(),'nammaspace-test-'));try{return await fn(folder);}finally{await rm(folder,{recursive:true,force:true});}}
function cli(file,args){return spawnSync(process.execPath,[path.join(viewerRoot,'tools',file),...args],{encoding:'utf8'});}
function data(f){return {sceneId:f.scene.id,scene:f.scene,map:f.map,catalogue:f.catalogue};}

test('complete workflow binds geometry, reviewed grid and explicit object bounds without rescaling',()=>inTemp(async folder=>{
  const f=await makeWorkflowFixture(path.join(folder,'source'));const report=validateBundleData(data(f));
  assert.equal(report.navigationReady,true);assert.equal(report.objectRoutes[0].status,'ok');
  const engine=new NavigationEngine(f.map,{extraObstacles:objectObstacles(f.catalogue.objects,f.map)});
  const route=engine.findRoute({start:f.scene.spawn.position,object:f.catalogue.objects[0]});
  assert.equal(route.status,'ok');assert.ok(route.distance>4);
  for(let i=1;i<route.waypoints.length;i++)assert.ok(engine.canMove(route.waypoints[i-1],route.waypoints[i]));
  assert.equal(engine.canMove([3.125,1.6,1.125],[5.125,1.6,1.125]),false);
  assert.equal(engine.canOccupy([6.5,1.6,4]),false);
  const normalized=normalizeMap(f.map);assert.equal(normalized.grid[f.draft.cells.indexOf(0)],2,'unknown stays blocked');
  await stageBundle(path.join(folder,'source'),path.join(folder,'installed'),{sceneId:f.scene.id,scene:f.scene});
  enforce(await readBundle(path.join(folder,'installed'),{sceneId:f.scene.id}),{navigation:true,objects:true});
}));

test('review export rejects missing evidence, unchecked reviews, stale draft, unsafe spawn and uncalibrated geometry',()=>inTemp(async folder=>{
  const f=await makeWorkflowFixture(folder);
  const promote=(patch={})=>promoteDraft({sceneId:f.scene.id,config:f.scene,draft:f.draft,review:f.review,...patch});
  assert.throws(()=>promote({review:{...f.review,evidence:''}}),/evidence/);
  assert.throws(()=>promote({review:{...f.review,clearanceReviewed:false}}),/Confirm/);
  assert.throws(()=>promote({config:{...f.scene,calibration:{status:'uncalibrated'}}}),/calibration/i);
  assert.throws(()=>promote({config:{...f.scene,sceneVersion:'new-export'}}),/another scene/);
  assert.throws(()=>promote({config:{...f.scene,spawn:{...f.scene.spawn,position:[.1,1.6,.1]}}}),/Spawn/);
  assert.throws(()=>promote({review:{...f.review,bodyHeight:4}}),/body slab/);
  assert.throws(()=>promote({review:{...f.review,playerRadius:0}}),/positive/);
}));

test('wrong map versions, units, radii, floor heights and calibration provenance never become navigation-ready',()=>inTemp(async folder=>{
  const f=await makeWorkflowFixture(folder);
  for(const patch of [{sceneVersion:'old'},{source:{configurationKey:'wrong'}},{units:'scene-units'},{playerRadius:.5},{scaleVerified:false}]){
    assert.equal(validateBundleData({...data(f),map:{...f.map,...patch}}).navigationReady,false);
  }
  for(const patch of [{metricScale:.2},{units:'arbitrary'},{spawn:{...f.scene.spawn,position:[1.125,0,3.125]}},{calibration:{...f.scene.calibration,reference:null}}]){
    assert.equal(validateBundleData({...data(f),scene:{...f.scene,...patch}}).navigationReady,false);
  }
}));

test('object conversion preserves marker position, explicit bounds, aliases and provenance; rejects bad entries and stale metadata',()=>inTemp(async folder=>{
  const f=await makeWorkflowFixture(folder), converted=convertObjects(f.catalogue,f.scene.id,f.scene), o=converted.objects[0];
  assert.deepEqual(o.position,[6.5,1.1,4]);assert.deepEqual(objectBounds(o).aabb,{min:[6,0,3.5],max:[7,1.2,4.5]});
  assert.deepEqual(o.aliases,['study table']);assert.deepEqual(o.sourceFrames,['synthetic-generator']);assert.equal(o.confidence,null);
  for(const payload of [{...f.catalogue,sceneVersion:'old'},{...f.catalogue,units:'scene-units'},{...f.catalogue,objects:[...f.catalogue.objects,...f.catalogue.objects]},{...f.catalogue,objects:[{...o,aabb:{min:[0,0,0],max:[0,1,1]}}]}]){
    assert.throws(()=>convertObjects(payload,f.scene.id,f.scene));
  }
  const onlyBox={...f.catalogue,objects:[{id:'b',name:'Box',aabb:{min:[0,0,0],max:[1,2,3]}}]};
  assert.deepEqual(convertObjects(onlyBox,f.scene.id,f.scene).objects[0].position,[.5,1,1.5]);
  const loaded=await loadSceneObjects({sceneId:f.scene.id,config:f.scene,sceneUrl:'/scenes/workflow-demo/scene.json',fetchImpl:async()=>({ok:true,json:async()=>({...f.catalogue,sceneVersion:'stale'})})});
  assert.equal(loaded.source,'none');assert.equal(loaded.objects.length,0);
}));

test('corrected explicit object boxes move by the marker delta and saved corrections cannot leak across export versions',()=>inTemp(async folder=>{
  const store=new Map();globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  const f=await makeWorkflowFixture(folder),objects=convertObjects(f.catalogue,f.scene.id,f.scene).objects;
  assert.notEqual(catalogueRevision(f.scene,objects),catalogueRevision(f.scene,[{...objects[0],position:[1,2,3]}]));
  loadAnnotations(f.scene.id,objects,{version:'v1'});correctPosition('test-desk',[5.5,1.1,4]);renamObject('test-desk','Edited desk');
  assert.deepEqual(getAnnotatedObject('test-desk').aabb.min,[5,0,3.5]);
  assert.deepEqual(getOriginalObject('test-desk').aabb.min,[6,0,3.5]);
  const clone=getOriginalObject('test-desk');clone.aabb.min[0]=99;assert.equal(getOriginalObject('test-desk').aabb.min[0],6);
  loadAnnotations(f.scene.id,objects,{version:'v2'});assert.equal(getAnnotatedObject('test-desk').name,'Test Desk');assert.deepEqual(getAnnotatedObject('test-desk').position,[6.5,1.1,4]);
  loadAnnotations(f.scene.id,objects,{version:'v1'});assert.equal(getAnnotatedObject('test-desk').name,'Edited desk');
}));

test('an invalid referenced catalogue blocks grounded navigation rather than losing obstacle footprints',()=>inTemp(async folder=>{
  const f=await makeWorkflowFixture(folder),camera=new THREE.PerspectiveCamera();camera.position.fromArray(f.scene.spawn.position);
  const connection=await connectNavigation({sceneId:f.scene.id,config:f.scene,sceneUrl:'/scene.json',root:new THREE.Group(),controls:{camera,setCollisionChecker(){}},getObjects:()=>[],getOriginal:()=>null,objectCatalogueError:'Stale catalogue'});
  assert.equal(connection.ready,false);assert.match(connection.message,/Object catalogue/);
  const failed=await connectNavigation({sceneId:f.scene.id,config:f.scene,sceneUrl:'/scene.json',root:new THREE.Group(),controls:{camera,setCollisionChecker(){}},getObjects:()=>[],getOriginal:()=>null,geometryError:'Renderer failed'});
  assert.equal(failed.ready,false);assert.match(failed.message,/geometry failed/);
}));

test('bundle validator reports missing/corrupt assets and detects changed bytes via manifest',()=>inTemp(async folder=>{
  const source=path.join(folder,'source'),target=path.join(folder,'target'),f=await makeWorkflowFixture(source);
  await stageBundle(source,target,{sceneId:f.scene.id,scene:f.scene});
  await writeFile(path.join(target,'model.glb'),Buffer.from('bad'));
  const broken=await readBundle(target,{sceneId:f.scene.id});assert.equal(broken.report.viewReady,false);assert.match(broken.report.errors.join(';'),/GLB|hash mismatch/);
  await rm(path.join(source,'model.glb'));assert.equal((await readBundle(source,{sceneId:f.scene.id})).report.viewReady,false);
}));

test('CLI imports legacy scene as Explore-only; replacement is explicit and calibrated review applies with a backup',()=>inTemp(async folder=>{
  const source=path.join(folder,'legacy'),targetRoot=path.join(folder,'scenes'),f=await makeWorkflowFixture(source);
  const old={...f.scene,id:'legacy-old',units:'arbitrary (COLMAP up-to-scale)',metricScale:1,assets:{mesh:'model.glb'}};delete old.calibration;delete old.sceneVersion;delete old.schema;
  await jsonWrite(path.join(source,'scene.json'),old);
  let result=cli('ingest-scene.mjs',['--source',source,'--scene-id','capture-test','--target-root',targetRoot]);assert.equal(result.status,0,result.stderr);
  const installed=await jsonRead(path.join(targetRoot,'capture-test/scene.json'));assert.equal(installed.units,'arbitrary');assert.equal(installed.metricScale,null);assert.equal(installed.calibration.status,'uncalibrated');
  result=cli('validate-scene.mjs',['--scene',path.join(targetRoot,'capture-test'),'--require-navigation']);assert.equal(result.status,1);
  result=cli('ingest-scene.mjs',['--source',source,'--scene-id','capture-test','--target-root',targetRoot]);assert.equal(result.status,1);assert.match(result.stderr,/Target exists/);
  const metric=path.join(folder,'metric');const f2=await makeWorkflowFixture(metric);
  const before=structuredClone(f2.scene);delete before.assets.navmap;await jsonWrite(path.join(metric,'scene.json'),before);
  result=cli('apply-review.mjs',['--scene',metric,'--review',path.join(metric,'reviewed-navigation.json')]);assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/backup/);
  enforce(await readBundle(metric,{sceneId:f2.scene.id}),{navigation:true,objects:true});
  // The same version may not be reused for changed geometry.
  const newSource=path.join(folder,'new'),f3=await makeWorkflowFixture(newSource);
  result=cli('ingest-scene.mjs',['--source',newSource,'--scene-id',f3.scene.id,'--target-root',targetRoot]);assert.equal(result.status,0,result.stderr);
  const bytes=await readFile(path.join(newSource,'model.glb'));bytes[bytes.length-1]^=1;await writeFile(path.join(newSource,'model.glb'),bytes);
  result=cli('ingest-scene.mjs',['--source',newSource,'--scene-id',f3.scene.id,'--target-root',targetRoot,'--replace']);assert.equal(result.status,1);assert.match(result.stderr,/NEW sceneVersion/);
}));

test('a supplied object footprint covering spawn fails the CLI navigation gate',()=>inTemp(async folder=>{
  const f=await makeWorkflowFixture(folder);f.catalogue.objects[0].aabb={min:[.5,0,2.5],max:[2,2,4]};
  await jsonWrite(path.join(folder,'objects.json'),f.catalogue);
  const result=cli('validate-scene.mjs',['--scene',folder,'--scene-id',f.scene.id,'--require-navigation']);
  assert.equal(result.status,1);assert.match(result.stderr,/Spawn lacks clearance/);
}));

test('video wrapper plans without running, propagates backend failure and refuses a successful backend with no actual geometry output',()=>inTemp(async folder=>{
  const backend=path.join(folder,'backend with spaces'),video=path.join(folder,'capture with spaces.mp4');await mkdir(path.join(backend,'scripts'),{recursive:true});await writeFile(video,'test');
  const script=path.join(backend,'scripts/reconstruct.py');await writeFile(script,'process.exit(7);');
  const args=['--video',video,'--scene-id','wrapper-test','--backend-root',backend,'--python',process.execPath];
  let result=cli('process-video.mjs',args);assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/plan-only/);
  result=cli('process-video.mjs',[...args,'--run']);assert.equal(result.status,1);assert.match(result.stderr,/exit 7/);
  await writeFile(script,'process.exit(0);');result=cli('process-video.mjs',[...args,'--run']);assert.equal(result.status,1);assert.match(result.stderr,/scene.json|ENOENT/);
}));

test('video wrapper imports a newly produced valid bundle through the real validator (mock backend, not video reconstruction)',()=>inTemp(async folder=>{
  const {randomUUID}=await import('node:crypto'), {pathToFileURL}=await import('node:url');
  const id='wrapper-'+randomUUID().slice(0,8), backend=path.join(folder,'backend'),video=path.join(folder,'capture.mp4'),target=path.join(viewerRoot,'public/scenes',id);
  await mkdir(path.join(backend,'scripts'),{recursive:true});await writeFile(video,'mock input, not a real video');
  const fixtureModule=pathToFileURL(path.join(viewerRoot,'tools/workflow-fixture.mjs')).href;
  await writeFile(path.join(backend,'scripts/reconstruct.py'),`(async()=>{const {makeWorkflowFixture}=await import(${JSON.stringify(fixtureModule)});const id=process.argv[process.argv.indexOf('--scene-id')+1];await makeWorkflowFixture(process.cwd()+'/output/scenes/'+id,{id});})().catch(e=>{console.error(e);process.exitCode=1;});`);
  try{
    const result=cli('process-video.mjs',['--video',video,'--scene-id',id,'--backend-root',backend,'--python',process.execPath,'--run']);
    assert.equal(result.status,0,result.stderr);enforce(await readBundle(target,{sceneId:id}),{navigation:true,objects:true});
    const repeat=cli('process-video.mjs',['--video',video,'--scene-id',id,'--backend-root',backend,'--python',process.execPath,'--run']);
    assert.equal(repeat.status,1);assert.match(repeat.stderr,/already exists/);
  }finally{await rm(target,{recursive:true,force:true});}
}));

test('partial edge cells outside reconstruction bounds cannot become free floor',()=>inTemp(async folder=>{
  const f=await makeWorkflowFixture(folder);const scene={...f.scene,bounds:{...f.scene.bounds,max:[7.95,2.4,5]}};
  const {createDraft}=await import('../src/review/draftMapModel.js');const draft=createDraft(draftSource(scene.id,scene),.25);draft.cells.fill(1);
  assert.throws(()=>promoteDraft({sceneId:scene.id,config:scene,draft,review:f.review}),/partial edge/);
}));
