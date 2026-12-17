/** Floor-level direction chevrons and a Terracotta destination circle, in scene-root coordinates. */
import * as THREE from 'three';
import { addArrivalMarker } from './arrivalMarker.js';
import { isValidWaypoints } from './navigationAdapter.js';

const BLUE=0xB9694E;      // Terracotta
const ICE_BLUE=0xF1E9DD;  // Warm Canvas highlight
const UP=new THREE.Vector3(0,1,0);
const positive=(value,fallback)=>Number.isFinite(value)&&value>0 ? value : fallback;

function chevronGeometry() {
  // Intrinsic forward is +Z; the notched rear makes the direction clear from eye level.
  const shape=new THREE.Shape();
  shape.moveTo(-.5,-.5);shape.lineTo(0,.5);shape.lineTo(.5,-.5);shape.lineTo(0,-.03);shape.closePath();
  const geometry=new THREE.ShapeGeometry(shape);
  geometry.rotateX(Math.PI/2);
  return geometry;
}

export class RouteRenderer {
  constructor(sceneRoot,camera,{heightOffset=.03,arrowSpacing=.70,arrowLength=.44,arrowWidth=.36,destinationRadius=.55,floor=null,compactDestination=false,beaconHeight=6.5,maxArrows=2048}={}) {
    this.sceneRoot=sceneRoot;this.camera=camera;
    this.heightOffset=Number.isFinite(heightOffset)?heightOffset:.03;
    this.arrowSpacing=positive(arrowSpacing,.70);
    this.arrowLength=positive(arrowLength,.44);
    this.arrowWidth=positive(arrowWidth,.36);
    this.destinationRadius=positive(destinationRadius,.55);
    this.maxArrows=Number.isSafeInteger(maxArrows)&&maxArrows>0 ? Math.min(maxArrows,4096) : 2048;
    this.group=new THREE.Group();this.group.name='route-visualization';sceneRoot.add(this.group);
    this._activeRoute=null;this._disposables=[];this._clock=new THREE.Clock();
    this._destRing=null;this._destRingMat=null;this._destFill=null;this._destFillMat=null;
    this._beam=null;this._beamMat=null;
    // Tall enough to clear a ~1.5-unit standing eye height and read as a wayfinding
    // pillar from across the room when the player is looking straight ahead.
    this.beaconHeight=beaconHeight;
    this.floor=floor;
    this.compactDestination=compactDestination;
  }

  renderRoute(route) {
    this.clearRoute();
    if(!route||!isValidWaypoints(route.waypoints)) {
      console.warn('[RouteRenderer] Cannot render: invalid route waypoints',route);return false;
    }
    const segments=[];let totalLength=0;
    for(let i=1;i<route.waypoints.length;i++) {
      const from=route.waypoints[i-1],to=route.waypoints[i];
      const dx=to[0]-from[0],dz=to[2]-from[2],length=Math.hypot(dx,dz);
      if(!Number.isFinite(length)||!Number.isFinite(totalLength+length))return false;
      if(length>1e-8){segments.push({from,to,dx,dz,length});totalLength+=length;}
    }
    // Increase spacing for unusually long paths rather than allocating unbounded meshes.
    const spacing=Math.max(this.arrowSpacing,totalLength/this.maxArrows);
    const placements=[];
    for(let index=0;index<segments.length&&placements.length<this.maxArrows;index++) {
      const segment=segments[index],isLast=index===segments.length-1;
      // Reserve the destination ring; each arrow stays wholly on its own straight leg.
      const usable=segment.length-(isLast ? this.destinationRadius+Math.min(.04,this.destinationRadius*.1) : 0);
      if(usable<=.08)continue;
      const count=Math.min(this.maxArrows-placements.length,Math.max(1,Math.floor(usable/spacing)));
      const step=usable/count,length=Math.min(this.arrowLength,step*.70),width=this.arrowWidth*Math.min(1,length/this.arrowLength);
      if(length<Math.min(.055,this.arrowLength*.125))continue;
      for(let i=0;i<count;i++) {
        const t=(i+.5)*step/segment.length;
        placements.push({x:segment.from[0]+segment.dx*t,y:segment.from[1]+(segment.to[1]-segment.from[1])*t+this.heightOffset,
          z:segment.from[2]+segment.dz*t,yaw:Math.atan2(segment.dx,segment.dz),length,width});
      }
    }
    this._activeRoute=route;this._clock.start();
    if(placements.length) {
      const geometry=chevronGeometry();
      const blue=new THREE.MeshBasicMaterial({color:BLUE,side:THREE.DoubleSide,transparent:true,opacity:.98,depthTest:true,depthWrite:false});
      const light=new THREE.MeshBasicMaterial({color:ICE_BLUE,side:THREE.DoubleSide,transparent:true,opacity:.95,depthTest:true,depthWrite:false});
      const arrows=new THREE.InstancedMesh(geometry,blue,placements.length);
      const insets=new THREE.InstancedMesh(geometry,light,placements.length);
      arrows.name='route-ground-arrows';insets.name='route-arrow-insets';arrows.renderOrder=10;insets.renderOrder=11;
      const matrix=new THREE.Matrix4(),position=new THREE.Vector3(),rotation=new THREE.Quaternion(),scale=new THREE.Vector3();
      placements.forEach((arrow,index)=>{
        position.set(arrow.x,this.floor ? this.floor(arrow.x,arrow.z)+this.heightOffset : arrow.y,arrow.z);rotation.setFromAxisAngle(UP,arrow.yaw);scale.set(arrow.width,1,arrow.length);
        matrix.compose(position,rotation,scale);arrows.setMatrixAt(index,matrix);
        position.y+=Math.min(.003,this.arrowLength*.01);scale.set(arrow.width*.60,1,arrow.length*.60);matrix.compose(position,rotation,scale);insets.setMatrixAt(index,matrix);
      });
      arrows.instanceMatrix.needsUpdate=true;insets.instanceMatrix.needsUpdate=true;
      arrows.computeBoundingSphere();insets.computeBoundingSphere();
      this.group.add(arrows,insets);
      this._disposables.push(arrows,insets,geometry,blue,light);
    }

    const end=route.waypoints.at(-1),radius=this.destinationRadius;
    const y=this.floor ? this.floor(end[0],end[2]) : end[1];
    if (this.compactDestination) {
      const centre=new THREE.Vector3(end[0],y+this.heightOffset,end[2]);
      this._updateMarker=addArrivalMarker(this.group,this.camera,centre,radius,this._disposables);
      return true;
    }
    const ringGeo=new THREE.RingGeometry(radius*.81,radius,64);ringGeo.rotateX(-Math.PI/2);
    this._destRingMat=new THREE.MeshBasicMaterial({color:BLUE,side:THREE.DoubleSide,transparent:true,opacity:.95,depthTest:true,depthWrite:false});
    this._destRing=new THREE.Mesh(ringGeo,this._destRingMat);this._destRing.name='route-dest-ring';this._destRing.renderOrder=12;
    this._destRing.position.set(end[0],y+this.heightOffset,end[2]);
    const fillGeo=new THREE.CircleGeometry(radius*.78,64);fillGeo.rotateX(-Math.PI/2);
    this._destFillMat=new THREE.MeshBasicMaterial({color:BLUE,side:THREE.DoubleSide,transparent:true,opacity:.18,depthTest:true,depthWrite:false});
    this._destFill=new THREE.Mesh(fillGeo,this._destFillMat);this._destFill.name='route-dest-disc';this._destFill.renderOrder=11;
    this._destFill.position.copy(this._destRing.position);
    this.group.add(this._destFill,this._destRing);
    this._disposables.push(ringGeo,this._destRingMat,fillGeo,this._destFillMat);

    // AR destination beacon: a translucent vertical beam so the target is
    // visible over furniture and from across the room, like a dropped pin.
    const beamGeo=new THREE.CylinderGeometry(radius*.12,radius*.34,this.beaconHeight,20,1,true);
    // depthTest:false so the pillar reads through intervening furniture, like a
    // dropped map pin you can always see — the ground arrows stay depth-tested.
    this._beamMat=new THREE.MeshBasicMaterial({color:BLUE,transparent:true,opacity:.40,
      side:THREE.DoubleSide,depthTest:false,depthWrite:false,blending:THREE.AdditiveBlending});
    this._beam=new THREE.Mesh(beamGeo,this._beamMat);this._beam.name='route-dest-beacon';this._beam.renderOrder=20;
    this._beam.position.set(end[0],y+this.heightOffset+this.beaconHeight/2,end[2]);
    this.group.add(this._beam);
    this._disposables.push(beamGeo,this._beamMat);
    return true;
  }

  clearRoute() {
    this._updateMarker=null;
    this._activeRoute=null;this._destRing=null;this._destRingMat=null;this._destFill=null;this._destFillMat=null;
    this._beam=null;this._beamMat=null;
    for(const resource of this._disposables){try{resource.dispose?.();}catch{}}
    this._disposables=[];this.group.clear();
  }

  update() {
    if(!this._activeRoute||!this.group.visible)return;
    if(this._updateMarker) return this._updateMarker(this._clock.getElapsedTime());
    if(!this._destRing)return;
    const wave=Math.sin(this._clock.getElapsedTime()*3),pulse=1+wave*.06;
    // The marker stays horizontal. It never turns to face the camera.
    this._destRing.scale.set(pulse,1,pulse);
    this._destRingMat.opacity=.84+wave*.12;
    this._destFillMat.opacity=.16+wave*.04;
    if(this._beam){this._beamMat.opacity=.22+(.5+wave*.5)*.22;this._beam.scale.set(pulse,1,pulse);}
  }

  getActiveRoute(){return this._activeRoute;}
  dispose(){this.clearRoute();this.group.parent?.remove(this.group);}
}
