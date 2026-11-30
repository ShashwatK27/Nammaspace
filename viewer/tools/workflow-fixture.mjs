import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {viewerRoot,jsonWrite} from './bundle-io.mjs';
import {draftSource,createDraft} from '../src/review/draftMapModel.js';
import {decodeGrid} from '../src/navigation/navMap.js';
import {promoteDraft} from '../src/review/promoteDraft.js';

/** A self-contained GLB from the SAME occupancy geometry; not a reconstructed room. */
export function fixtureGlb(map) {
  const grid=decodeGrid(map.grid), positions=[], colors=[];
  function face(points,color){for(const i of [0,1,2,0,2,3]){positions.push(...points[i]);colors.push(...color);}}
  function box(x0,y0,z0,x1,y1,z1,color){
    face([[x0,y1,z0],[x0,y1,z1],[x1,y1,z1],[x1,y1,z0]],color);
    face([[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],[x1,y0,z0]],color);
    face([[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]],color);
    face([[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0]],color);
    face([[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[x1,y0,z1]],color);
  }
  const h=map.cellSize;
  for(let row=0;row<map.size[1];row++)for(let col=0;col<map.size[0];col++){
    const x=col*h,z=row*h,state=grid[row*map.size[0]+col];
    if(state===1){const wall=col===0||row===0||col===map.size[0]-1||row===map.size[1]-1||col===16;box(x,0,z,x+h,wall?2.4:1.2,z+h,[.2,.27,.35]);}
    else face([[x,0,z],[x,0,z+h],[x+h,0,z+h],[x+h,0,z]],state===2?[.8,.5,.15]:[.6,.68,.73]);
  }
  const pos=Buffer.from(new Float32Array(positions).buffer),color=Buffer.from(new Float32Array(colors).buffer),bin=Buffer.concat([pos,color]);
  const doc={asset:{version:'2.0',generator:'NammaSpace SYNTHETIC workflow fixture'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0,COLOR_0:1},material:0}]}],materials:[{doubleSided:true,extensions:{KHR_materials_unlit:{}}}],extensionsUsed:['KHR_materials_unlit'],
    buffers:[{byteLength:bin.length}],bufferViews:[{buffer:0,byteOffset:0,byteLength:pos.length},{buffer:0,byteOffset:pos.length,byteLength:color.length}],
    accessors:[{bufferView:0,componentType:5126,count:positions.length/3,type:'VEC3',min:[0,0,0],max:[8,2.4,5]},{bufferView:1,componentType:5126,count:colors.length/3,type:'VEC3'}]};
  let json=Buffer.from(JSON.stringify(doc));json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
  const header=Buffer.alloc(20);header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+bin.length,8);header.writeUInt32LE(json.length,12);header.writeUInt32LE(0x4e4f534a,16);
  const bh=Buffer.alloc(8);bh.writeUInt32LE(bin.length,0);bh.writeUInt32LE(0x004e4942,4);
  return Buffer.concat([header,json,bh,bin]);
}
export async function makeWorkflowFixture(folder,{id='workflow-demo',version='synthetic-workflow-v1'}={}){
  const base=JSON.parse(await readFile(path.join(viewerRoot,'public/scenes/navigation-test-room/scene.json'),'utf8'));
  const originalMap=JSON.parse(await readFile(path.join(viewerRoot,'public/scenes/navigation-test-room/navmap.json'),'utf8'));
  const scene={...base,id,name:'SYNTHETIC — complete workflow test',schema:'nammaspace/scene@3',sceneVersion:version,
    demonstration:{synthetic:true,note:'Invented geometry, objects and measured reference for software testing. Not a captured room.'},
    syntheticNavigationFixture:false,units:'m',metricScale:1,
    calibration:{status:'calibrated',method:'known-synthetic-coordinates',scaleFactorApplied:1,reference:'Synthetic fixture only; no physical measurement',date:'2026-11-28'},
    assets:{mesh:'model.glb',splat:null,objects:'objects.json'}};
  const draft=createDraft(draftSource(id,scene),originalMap.cellSize);
  draft.cells=Array.from(decodeGrid(originalMap.grid),v=>[1,2,0][v]);
  draft.review.notes='SYNTHETIC layout generated from the same grid as the GLB. Software test only.';
  const review={reviewer:'Automated synthetic fixture',alignmentReference:'Generated grid and GLB, identical coordinate source',evidence:'Synthetic generator supplies floor, walls and clearances; this does not approve any captured scene.',
    floorReviewed:true,clearanceReviewed:true,alignmentReviewed:true,floorY:0,bodyHeight:1.8,heightAboveFloor:1.6,playerRadius:.25};
  const result=promoteDraft({sceneId:id,config:scene,draft,review});
  const catalogue={schema:'nammaspace/objects@1',sceneId:id,sceneVersion:version,units:'m',coordinateSpace:'scene-root',objects:[
    {id:'test-desk',name:'Test Desk',position:[6.5,1.1,4],aabb:{min:[6,0,3.5],max:[7,1.2,4.5]},aliases:['study table'],sourceFrames:['synthetic-generator'],confidence:null},
  ]};
  const {mkdir,writeFile}=await import('node:fs/promises');await mkdir(folder,{recursive:true});
  await writeFile(path.join(folder,'model.glb'),fixtureGlb(originalMap));
  await jsonWrite(path.join(folder,'scene.json'),result.scene);await jsonWrite(path.join(folder,'navmap.json'),result.map);
  await jsonWrite(path.join(folder,'objects.json'),catalogue);await jsonWrite(path.join(folder,'draft.json'),draft);await jsonWrite(path.join(folder,'reviewed-navigation.json'),result);
  return {scene:result.scene,map:result.map,catalogue,draft,review,result};
}
