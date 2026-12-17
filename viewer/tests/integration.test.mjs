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

test('final auditorium routes, collision, display, arrival and stale preview rejection',async()=>{
  const {RouteRenderer}=await import('../src/navigation/routeRenderer.js');
  const {platformDisplay}=await import('../src/navigation/platformDisplay.js');
  const {completeCurrentRoute}=await import('../src/navigation/navigationAdapter.js');
  const {normalizeObjectCatalogue}=await import('../src/data/sceneObjects.js');
  const load=async file=>JSON.parse(await readFile(new URL('../public/scenes/platform/'+file,import.meta.url),'utf8'));
  const sceneConfig=await load('scene.json'), mapData=await load('navmap.json');
  const mutableObjects=normalizeObjectCatalogue(await load('objects.json'));
  const start=sceneConfig.spawn.position, args={sceneId:'platform',sceneConfig,mapData,mutableObjects,spawn:start};
  const {connection,controls,root}=await setup(args);
  assert.ok(connection.ready,connection.message);
  assert.equal(getMapState().hasMapData,true);
  assert.equal(mutableObjects.length,28);
  const point=(u,v)=>new THREE.Vector3(Math.cos(.35)*u+Math.sin(.35)*v,start[1],-Math.sin(.35)*u+Math.cos(.35)*v);
  const left=point(-.51,-.45),right=point(-.51,.36);
  assert.ok(controls.checker.canOccupy(left)&&controls.checker.canOccupy(right));
  assert.equal(controls.checker(left,right),false);
  assert.ok(controls.checker(point(-.55,-.45),point(-.55,.36)));
  assert.ok(controls.checker(point(-.135,-.45),point(-.135,.36)));
  // Travel close along the front display and behind the wedge speakers.
  assert.ok(controls.checker(point(.042,-.15),point(.042,.02)));
  assert.equal(controls.checker(point(.03,-.05),point(.114,-.05)),false);
  assert.ok(controls.checker(point(.205,-.22),point(.205,.19)));
  assert.equal(controls.checker(point(.17,-.2),point(.17,-.085)),false);
  assert.ok(controls.checker(point(.515,-.21),point(.515,.1)));
  assert.equal(controls.checker(point(.51,0),point(.675,0)),false);
  assert.ok(controls.checker(point(.30,-.052),point(.45,-.052)));
  for (const obj of mutableObjects.filter(o=>o.category==='Audio & video' || o.id==='riser')){
    assert.equal(controls.checker.canOccupy(new THREE.Vector3(...obj.position)),false,obj.name);
  }
  assert.ok(controls.checker.canOccupy(point(-.72,.36)));
  assert.equal(controls.checker.canOccupy(point(-.72,0)),false);
  for (const item of mutableObjects.filter(o=>o.category==='Fire equipment' || o.category==='Doors')) {
    assert.equal(controls.checker.canOccupy(new THREE.Vector3(...item.position)),false,item.name);
  }
  const {FirstPersonControls}=await import('../src/firstPersonControls.js');
  const oldDocument=globalThis.document;
  let walker;
  try {
    globalThis.document=new EventTarget();
    walker=new FirstPersonControls(new THREE.PerspectiveCamera(),null,sceneConfig);
  } finally { globalThis.document=oldDocument; }
  walker.surfaceEye=controls.surfaceEye;
  walker.slideYaw=controls.slideYaw;
  walker.setCollisionChecker(controls.checker);
  const eye=walker.camera.position;
  const base=point(.065,-.412), upper=point(.26,-.412);
  assert.ok(controls.checker(base,upper));
  assert.equal(controls.checker(point(.035,.1),point(.27,.1)),false);
  eye.copy(point(.042,-.07));
  assert.ok(walker._slideAlongGrid(point(.06,-.05)));
  assert.ok(eye.distanceTo(point(.042,-.05).setY(eye.y))<1e-7);
  eye.copy(base);
  eye.y=walker.groundEyeAt(eye);
  const low=eye.y;
  walker.camera.lookAt(upper.clone().setY(low));
  walker.keys.forward=true;
  for(let i=0;i<85;i++){
    const previous=eye.y;
    walker.update(1/60);
    assert.ok(eye.y>=previous-1e-7 && eye.y-previous<.004);
  }
  assert.ok(eye.y-low>.044);
  assert.ok(eye.distanceTo(upper.clone().setY(eye.y))<.02);
  walker.setElevation(true);
  walker.keys={down:true};
  eye.y+=.025;
  for(let i=0;i<35;i++){
    walker.update(1/60);
    assert.ok(eye.y>=walker.groundEyeAt(eye)-1e-8);
  }
  assert.equal(walker.elevationMode,false);
  assert.ok(eye.y-low>.044);
  walker.keys={back:true};
  for(let i=0;i<85;i++) walker.update(1/60);
  assert.ok(Math.abs(eye.y-low)<1e-6);
  assert.ok(walker.reset());
  assert.equal(eye.y,walker.groundEyeAt(eye));
  // Check all six panels, including long steps whose endpoints are clear.
  for(const [v,centres] of [[-.42,[.377,.501,.589]],[.32,[.376,.476,.589]]]){
    for(const u of centres){
      const a=point(u-.034,v), b=point(u+.034,v);
      assert.ok(controls.checker.canOccupy(a)&&controls.checker.canOccupy(b));
      assert.equal(controls.checker.canOccupy(point(u,v)),false);
      assert.equal(controls.checker(a,b),false);
      assert.equal(controls.checker(b,a),false);
    }
    assert.equal(controls.checker(point(.30,v),point(.66,v)),false);
  }
  // Enter and reverse out of both gaps on each wing with Walk enabled.
  for(const [u,v] of [[.435,-.46],[.55,-.46],[.43,.35],[.535,.35]]){
    const from=point(u,v-.155*Math.sign(v)),to=point(u,v);
    assert.ok(controls.checker(from,to)&&controls.checker(to,from));
    walker.reset();
    eye.copy(from);
    eye.y=walker.groundEyeAt(eye);
    walker.camera.lookAt(to.clone().setY(eye.y));
    for (const [key,target] of [['forward',to],['back',from]]){
      walker.keys={[key]:true};
      for(let frame=0;frame<71;frame++) walker.update(1/60);
      assert.ok(eye.distanceTo(target.clone().setY(eye.y))<.02);
      assert.equal(walker.elevationMode,false);
      assert.equal(eye.y,walker.groundEyeAt(eye));
    }
  }
  assert.ok(controls.checker(point(.412,-.30),point(.412,-.536)));
  assert.equal(controls.checker(point(.412,-.536),point(.412,-.584)),false);
  const renderer=new RouteRenderer(root,controls.camera,platformDisplay);
  for(const obj of mutableObjects){
    const route=await requestRoute({sceneId:'platform',start,destinationId:obj.id,destinationPosition:obj.position});
    assert.equal(route.status,'success',obj.name);
    assert.equal(route.units,'scene-units');
    assert.equal(connection.hasArrived(route,controls.camera.position,true),false);
    const pts=route.waypoints.map(p=>new THREE.Vector3(...p).setY(platformDisplay.floor(p[0],p[2])+sceneConfig.player.heightAboveFloor));
    for(let i=1;i<pts.length;i++) assert.ok(controls.checker(pts[i-1],pts[i]));
    renderer.renderRoute(route);
    assert.ok(renderer.group.getObjectByName('route-dest-ring'));
    if(obj.id.endsWith('back')) assert.ok(renderer.group.getObjectByName('route-ground-arrows').count>5);
    assert.ok(connection.hasArrived(route,pts.at(-1),true));
    for(const other of mutableObjects) {
      if(other.id===obj.id) continue;
      const between=await connection.provider.findRoute({sceneId:'platform',start:pts.at(-1).toArray(),destinationId:other.id});
      assert.equal(between.status,'success',obj.name+' to '+other.name);
      const checker=connection.provider.getCollisionChecker('platform');
      between.waypoints.slice(1).forEach((p,i)=>assert.ok(checker(between.waypoints[i],p)));
    }
    completeCurrentRoute(getActiveRoute());
    assert.equal(getActiveRoute(),null);
  }
  renderer.dispose();
  assert.equal((await setup({...args,mapData:{...mapData,sceneVersion:'old'}})).connection.ready,false);
  assert.equal((await setup({...args,sceneConfig:{...sceneConfig,navigation:{preview:false}}})).connection.ready,false);
});
