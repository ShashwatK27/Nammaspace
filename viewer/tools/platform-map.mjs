// Run from viewer. Trace from the rotated KSplat centre projection, in scene units.
// u points at the stage and v runs from audience left to audience right.
import { stairLeft, stairRight } from '../src/navigation/platformDisplay.js';
import fs from 'node:fs';
import { draftSource } from '../src/review/draftMapModel.js';
const dir='public/scenes/platform/';
const scene=JSON.parse(fs.readFileSync(dir+'scene.json'));
if(scene.sceneVersion!=='platform-walk-v7') throw Error('Retrace the floor for the new export first');
const rotation=.35, c=Math.cos(rotation), s=Math.sin(rotation);
const xz=(u,v)=>[c*u+s*v,-s*u+c*v];
const frame={sceneId:'platform',sceneVersion:scene.sceneVersion,coordinateSpace:'scene-root',units:'scene-units'};
// One scan-aligned outline per item. Selection volumes and the raster use
// the same axes. Named locations have a picking volume but no solid footprint.
const objects=[],landmarks={},solids=[];
function add(id,name,category,box,goal,aliases=[],angle=0,solid=true) {
  const [u,v,w,d,y,h]=box,[x,z]=xz(u,v);
  const position=[x,y,z],dimensions=[w,h,d];
  const [gx,gz]=xz(...goal);
  landmarks[id]={position,dimensions,goal:[gx,-.167,gz]};
  objects.push({id,name,category,aliases,position,dimensions,pickYaw:rotation+angle,
    color:category==='Fire equipment'?'#FA4545':category==='Signs'?'#24CD88':category==='Seating'?'#21A6FF':category==='Audio & video'?'#2DD4BF':'#F5A623',
    meta:{source:'Manual scan annotation',reference:'Left and right face the stage from the audience'}});
  if(solid) solids.push({u,v,w,d,cos:Math.cos(angle),sin:Math.sin(angle)});
}
const av='Audio & video';
add('stage','Centre stage','Stage',[.36,-.052,.035,.035,-.106,.022],[.36,-.052],['stage centre','platform'],0,false);
add('stairs','Wooden stage steps','Stage',[.155,-.422,.067,.095,-.128,.043],[.155,-.422],['stairs','staircase'],0,false);
add('riser','Rear stage riser','Stage',[.593,-.059,.134,.254,-.101,.043],[.50,-.058],['wooden platform','podium','blocks']);
add('stage-left','Stage monitor 1 · left',av,[.159,-.286,.036,.065,-.09,.047],[.206,-.286],['wedge speaker','left speaker'],.32);
add('monitor-2','Stage monitor 2 · centre left',av,[.174,-.143,.041,.066,-.094,.047],[.216,-.143],['wedge speaker']);
add('monitor-3','Stage monitor 3 · centre right',av,[.162,.103,.041,.066,-.103,.046],[.205,.103],['wedge speaker']);
add('stage-right','Stage monitor 4 · right',av,[.171,.261,.042,.065,-.107,.046],[.217,.233],['wedge speaker','right speaker'],-.14);
add('left-cabinet','Floor speaker · left',av,[.098,-.343,.066,.044,-.131,.051],[.044,-.343],['subwoofer','speaker cabinet']);
add('right-cabinet','Floor speaker · right',av,[.098,.309,.07,.056,-.153,.052],[.042,.309],['subwoofer','speaker cabinet'],.12);
add('display','Presenter confidence monitor',av,[.077,-.056,.048,.128,-.125,.087],[.032,-.055],['floor display','screen','teleprompter']);
add('av-unit','Stage AV unit',av,[.144,.01,.032,.049,-.113,.017],[.188,.01],['black box','receiver']);
// Door leaves are distinct from signs above them. Aim at the leaf centre,
// not the adjacent grey wall. Overhead signs do not block the aisle.
add('exit','Fire exit doors · front left','Doors',[.052,-.579,.134,.012,-.035,.214],[.044,-.511],['double doors','audience left']);
add('side-door','Side stage door · left','Doors',[.412,-.584,.068,.012,-.009,.18],[.412,-.536],['backstage door']);
add('rear-door-left','Rear doors · left','Doors',[-.947,-.429,.014,.139,.01,.173],[-.885,-.447],['back doors']);
add('rear-door-right','Rear doors · right','Doors',[-.948,.316,.014,.14,-.014,.18],[-.885,.342],['back doors']);
add('sign-front','Fire exit sign · front left','Signs',[.055,-.566,.032,.008,.1,.017],[.045,-.47],['green sign'],0,false);
add('sign-rear-left','Exit sign · rear left','Signs',[-.937,-.523,.008,.03,.125,.016],[-.845,-.47],['green sign'],0,false);
add('sign-rear-right','Exit sign · rear right','Signs',[-.935,.418,.008,.032,.093,.017],[-.845,.383],['green sign'],0,false);
add('ext-left','Fire extinguisher · left aisle','Fire equipment',[-.387,-.551,.019,.02,-.094,.058],[-.387,-.481],['red cylinder','fire safety']);
add('ext-right','Fire extinguisher · right aisle','Fire equipment',[-.329,.417,.018,.019,-.119,.059],[-.329,.354],['red cylinder','fire safety']);
add('ext-stage','Possible fire extinguisher · rear stage','Fire equipment',[.717,.309,.02,.019,-.09,.053],[.67,.23],['red cylinder','fire safety']);
objects.at(-1).meta.source='Estimated from the stage photo and sparse red splats. Verify in the viewer.';
// Each pair of endpoints is a separate fabric panel in the scan's u,v
// frame. Leave the stage floor between panels open. One POI per wing.
function panel(u0,v0,u1,v1,thickness,poi) {
  const u=(u0+u1)/2, v=(v0+v1)/2;
  const angle=Math.atan2(u1-u0,v1-v0), d=Math.hypot(u1-u0,v1-v0);
  if (poi) {
    const [id,label,y,goal]=poi;
    add(id,label,'Stage',[u,v,thickness,d,y,.20],goal,['wing','drape'],angle);
  } else {
    solids.push({u,v,w:thickness,d,cos:Math.cos(angle),sin:Math.sin(angle)});
  }
}
panel(.390,-.483,.362,-.351,.012,['left-wing','Blue stage curtain · left',-.01,[.325,-.393]]);
panel(.519,-.478,.480,-.350,.010);
panel(.602,-.479,.574,-.348,.010);
panel(.360,.257,.391,.38,.016,['right-wing','Blue stage curtain · right',-.026,[.336,.32]]);
panel(.465,.257,.487,.38,.012);
panel(.579,.257,.598,.38,.012);
add('front','Centre of front row','Seating',[-.084,-.05,.045,.065,-.078,.09],[-.012,-.05],['front seats'],0,false);
for(const [side,v,aisle] of [['Left',-.38,-.428],['Right',.276,.33]]){
  for(const [section,u,tag] of [['front',-.178,'front'],['rear',-.603,'back']]){
    add(side.toLowerCase()+'-'+tag,side+' aisle · '+section+' seats','Seating',
      [u,v,.045,.05,-.078,.09],[u,aisle],[side+' aisle',tag+' '+side],0,false);
  }
}

// Clip the front of the stage at its actual lip. Only the stairs connect levels.
// Unknown areas remain blocked. The player radius is applied by the engine once.
const grid=[],size=[344,220],cellSize=.005;
for(let j=0;j<size[1];j++) for(let i=0;i<size[0];i++){
  const u=-.98+(i+.5)*cellSize,v=-.62+(j+.5)*cellSize;
  const cross=u>-.045 && u<.12 && v>-.55 && v<.425;
  const side=u>-.92 && u<.04 && ((v>-.512 && v<-.405)||(v>.305 && v<.42));
  // Extend only the side aisles to the rear doors. The rear centre remains unknown.
  const bank=u>-.665 && u<=-.045 && v>=-.405 && v<=.305;
  const seats=bank && [-.08,-.185,-.29,-.4,-.505,-.61].some(mid=>Math.abs(u-mid)<.035);
  const stairs=u>.035 && u<.29 && v>stairLeft && v<stairRight;
  const landing=u>.19 && u<.355 && v>-.48 && v<-.255 && !(u<.26 && v<-.44);
  const stage=u>.13 && u<.69 && v>-.345 && v<.25;
  // Walkable wing floor is cut by the individual panel footprints below.
  const wings=u>.26 && u<.69 && v>-.49 && v<.37;
  const doorSteps=u>.355 && u<.475 && v>-.565 && v<=-.49;
  const equipment=solids.some(b=>{
    const du=u-b.u,dv=v-b.v;
    // Include cells touching each rotated footprint.
    const pad=cellSize*.5*(Math.abs(b.cos)+Math.abs(b.sin));
    return Math.abs(b.cos*du-b.sin*dv)<b.w/2+pad-1e-9 &&
           Math.abs(b.sin*du+b.cos*dv)<b.d/2+pad-1e-9;
  });
  grid.push(equipment||seats ? 1 : bank||cross||side||stairs||landing||stage||wings||doorSteps ? 0 : u>=.12 ? 1 : 2);
}
const map={schema:'nammaspace/navmap@1',...frame,source:draftSource('platform',scene),
  preview:true,scaleVerified:false,verification:{approved:false},origin:xz(-.98,-.62),
  rotation,size,cellSize,playerRadius:scene.player.radius,floorY:-.167,yRange:[-.167,.16],inflated:false,grid,landmarks};
fs.writeFileSync(dir+'navmap.json',JSON.stringify(map));
fs.writeFileSync(dir+'objects.json',JSON.stringify({schema:'nammaspace/objects@1',...frame,objects},null,2));
