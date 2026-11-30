import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {routeHasArrived} from '../src/navigation/routeArrival.js';
import {setRouteProvider,requestRoute,getActiveRoute,clearCurrentRoute,completeCurrentRoute} from '../src/navigation/navigationAdapter.js';
import {on} from '../src/core/eventBus.js';
import {RouteRenderer} from '../src/navigation/routeRenderer.js';
import {NavigationEngine} from '../src/navigation/navigationCore.js';
import {connectNavigation} from '../src/navigation/navigationIntegration.js';
import {readFile} from 'node:fs/promises';

const route={status:'success',sceneId:'test-room',destinationId:'desk',units:'m',waypoints:[[0,0,0],[2,0,1]],approachPoint:[99,0,99]};
const map={sceneId:'test-room',units:'m',floorY:0,cellSize:.25};
function checker(){const c=()=>true;c.canOccupy=()=>true;return c;}
function context(patch={}){return {route,map,sceneId:'test-room',position:[2,1.6,1],heightAboveFloor:1.6,walking:true,checker:checker(),...patch};}

test('arrival uses the reachable final waypoint and camera eye offset; clears within metric tolerance',()=>{
  assert.equal(routeHasArrived(context()),true);
  assert.equal(routeHasArrived(context({position:[2.24,1.6,1]})),true);
  assert.equal(routeHasArrived(context({position:[2.26,1.6,1]})),false);
  assert.equal(routeHasArrived(context({position:[99,1.6,99]})),false,'an object marker or inconsistent approachPoint is not the route endpoint');
  assert.equal(routeHasArrived(context({position:[2,0,1]})),false,'eye Y must include height above floor');
});

test('explore mode, another scene/floor, missing map/collision and invalid inputs cannot complete a route',()=>{
  for(const patch of [{walking:false},{sceneId:'other'},{position:[2,4,1]},{position:[NaN,1.6,1]},
    {checker:null},{heightAboveFloor:0},{arrivalRadius:0},{map:{...map,units:'scene-units'}},
    {route:{...route,waypoints:[[0,0,0],[2,2,1]]}},{route:{...route,status:'unavailable'}},
    {route:{...route,waypoints:[[2,0,1]]}}])assert.equal(routeHasArrived(context(patch)),false);
  const throws=()=>{throw new Error('unavailable');};throws.canOccupy=()=>true;
  assert.equal(routeHasArrived(context({checker:throws})),false);
});

test('scene-unit tolerance derives from the grid and explicit arrivalRadius stays in those units',()=>{
  const input=context({map:{...map,units:'scene-units',cellSize:2},route:{...route,units:'scene-units'},position:[2.8,1.6,1]});
  assert.equal(routeHasArrived(input),true);
  assert.equal(routeHasArrived({...input,position:[3.01,1.6,1]}),false);
  assert.equal(routeHasArrived({...input,arrivalRadius:.5}),false);
});

test('being close across a wall is not arrival; a newly blocked endpoint also prevents completion',()=>{
  const grid=Array.from({length:100},(_,i)=>i%10===5?1:0);
  const navmap={...map,schema:'nammaspace/navmap@1',synthetic:true,coordinateSpace:'scene-root',origin:[0,0],rotation:0,
    size:[10,10],cellSize:.1,yRange:[0,1.8],playerRadius:.02,inflated:false,grid};
  const engine=new NavigationEngine(navmap,{allowSynthetic:true}),check=(a,b)=>engine.canMove(a,b);check.canOccupy=p=>engine.canOccupy(p);
  const input=context({map:navmap,route:{...route,waypoints:[[.35,0,.45],[.65,0,.45]]},position:[.45,1.6,.45],checker:check});
  assert.ok(check.canOccupy(input.position));assert.ok(check.canOccupy(input.route.waypoints.at(-1)));
  assert.equal(routeHasArrived(input),false);
  const blocked=checker();blocked.canOccupy=p=>p[1]!==0;
  assert.equal(routeHasArrived(context({checker:blocked})),false);
});

test('arrival clears route graphics, emits arrival once and supports a later route and manual clear',async()=>{
  clearCurrentRoute();setRouteProvider({findRoute:async()=>({...route,status:'success'})});
  const root=new THREE.Group(),renderer=new RouteRenderer(root,new THREE.PerspectiveCamera());
  const found=on('navigation:route-found',r=>renderer.renderRoute(r));
  const cleared=on('navigation:route-cleared',()=>renderer.clearRoute());
  const arrivals=[],off=on('navigation:arrived',r=>arrivals.push(r));
  try{
    const active=await requestRoute({sceneId:route.sceneId,destinationId:route.destinationId,start:[0,0,0]});
    assert.ok(renderer.group.children.length>0);
    assert.equal(completeCurrentRoute(active),true);assert.equal(getActiveRoute(),null);assert.equal(renderer.group.children.length,0);
    assert.equal(completeCurrentRoute(active),false);assert.equal(arrivals.length,1);assert.deepEqual(arrivals[0].approachPoint,[2,0,1]);
    const next=await requestRoute({sceneId:route.sceneId,destinationId:'other',start:[0,0,0]});
    assert.equal(completeCurrentRoute(active),false);assert.equal(getActiveRoute(),next);
    clearCurrentRoute();assert.equal(arrivals.length,1);assert.equal(renderer.group.children.length,0);
  }finally{found();cleared();off();renderer.dispose();clearCurrentRoute();setRouteProvider(null);}
});

test('old arrival checks cannot cancel a newer route request in flight',async()=>{
  clearCurrentRoute();let resolve;
  setRouteProvider({findRoute:({destinationId})=>destinationId==='old'?{...route,status:'success'}:new Promise(r=>{resolve=r;})});
  const old=await requestRoute({sceneId:route.sceneId,destinationId:'old',start:[0,0,0]});
  const pending=requestRoute({sceneId:route.sceneId,destinationId:'new',start:[0,0,0]});
  assert.equal(getActiveRoute(),null);assert.equal(completeCurrentRoute(old),false);
  resolve({...route,status:'success'});const latest=await pending;
  assert.equal(latest.status,'success');assert.equal(getActiveRoute().destinationId,'new');clearCurrentRoute();setRouteProvider(null);
});

test('viewer arrival converts a translated, rotated and uniformly scaled root into map coordinates',async()=>{
  const folder=new URL('../public/scenes/navigation-test-room/',import.meta.url);
  const config=JSON.parse(await readFile(new URL('scene.json',folder),'utf8'));
  const mapData=JSON.parse(await readFile(new URL('navmap.json',folder),'utf8'));
  const objects=JSON.parse(await readFile(new URL('objects.json',folder),'utf8')).objects;
  const root=new THREE.Group();root.position.set(10,3,-8);root.rotation.y=.6;root.scale.setScalar(2);root.updateMatrixWorld(true);
  const camera=new THREE.PerspectiveCamera();camera.position.copy(root.localToWorld(new THREE.Vector3(...config.spawn.position)));
  const controls={camera,spawn:structuredClone(config.spawn),setCollisionChecker(){}};
  const previousFetch=globalThis.fetch;globalThis.fetch=async()=>({ok:true,json:async()=>mapData});
  try{
    const connection=await connectNavigation({sceneId:config.id,config,sceneUrl:'/scene.json',root,controls,getObjects:()=>objects,getOriginal:id=>objects.find(o=>o.id===id)});
    assert.equal(connection.ready,true);
    const result=await connection.provider.findRoute({sceneId:config.id,start:config.spawn.position,destinationId:'test-desk'});
    const active={...result,sceneId:config.id,destinationId:'test-desk'};
    const endpoint=result.waypoints.at(-1),eye=root.localToWorld(new THREE.Vector3(endpoint[0],endpoint[1]+config.player.heightAboveFloor,endpoint[2]));
    assert.equal(connection.hasArrived(active,eye,true),true);assert.equal(connection.hasArrived(active,eye,false),false);
    assert.equal(connection.hasArrived(active,eye.clone().add(new THREE.Vector3(0,2,0)),true),false);
  }finally{globalThis.fetch=previousFetch;clearCurrentRoute();setRouteProvider(null);}
});


test('a fast walking step that passes through the arrival area completes, but blocked or off-floor jumps do not',()=>{
  const input=context({previousPosition:[1.5,1.6,1],position:[2.5,1.6,1]});
  assert.equal(routeHasArrived(input),true);
  assert.equal(routeHasArrived({...input,previousPosition:[1.5,4,1]}),false);
  const blocked=()=>false;blocked.canOccupy=()=>true;
  assert.equal(routeHasArrived({...input,checker:blocked}),false);
});
