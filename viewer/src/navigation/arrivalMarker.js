import * as THREE from 'three';

// World-sized floor target. Only the small caret turns toward the camera.
export function addArrivalMarker(group, camera, centre, radius, disposables) {
  const ink=0x14232e, pearl=0xfff9e9, mint=0x96eed5;
  function layer(parent, name, geometry, color, opacity, order) {
    const material=new THREE.MeshBasicMaterial({
      color, transparent:true, opacity, depthTest:true, depthWrite:false,
      side:THREE.DoubleSide, toneMapped:false
    });
    const mesh=new THREE.Mesh(geometry,material);
    mesh.name=name;
    mesh.renderOrder=order;
    parent.add(mesh);
    disposables.push(geometry,material);
    return mesh;
  }
  function band(name, inner, outer, color, opacity, order) {
    const geometry=new THREE.RingGeometry(inner*radius,outer*radius,80);
    geometry.rotateX(-Math.PI/2);
    const mesh=layer(group,name,geometry,color,opacity,order);
    mesh.position.copy(centre);
    return mesh;
  }
  band('route-dest-rim',.84,1.025,ink,.46,11);
  band('route-dest-ring',.894,.974,pearl,.94,12);
  band('route-dest-disc',0,.185,ink,.56,13);
  band('route-dest-point',0,.122,mint,1,14);

  // Rounded V with a narrow dark edge for contrast on the light aisle steps.
  function caretShape(thickness) {
    const shape=new THREE.Shape();
    const h=thickness, w=.42, top=.14, bottom=-.14;
    shape.moveTo(-w,top+h);
    shape.lineTo(0,bottom+h);
    shape.lineTo(w,top+h);
    shape.bezierCurveTo(w+h*1.35,top+h,w+h*1.35,top-h,w,top-h);
    shape.lineTo(.04,bottom-h);
    shape.quadraticCurveTo(0,bottom-h-.026,-.04,bottom-h);
    shape.lineTo(-w,top-h);
    shape.bezierCurveTo(-w-h*1.35,top-h,-w-h*1.35,top+h,-w,top+h);
    return new THREE.ShapeGeometry(shape);
  }
  const caret=new THREE.Group();
  caret.name='route-arrival-caret';
  caret.position.copy(centre);
  caret.scale.setScalar(radius);
  group.add(caret);
  layer(caret,'caret-edge',caretShape(.108),ink,.8,15);
  layer(caret,'caret-face',caretShape(.068),pearl,1,16);
  const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const orientation=new THREE.Quaternion(), parent=new THREE.Quaternion();
  function update(time) {
    caret.position.y=centre.y+radius*(1.62+(reduced ? 0 : .08*Math.sin(time*2.4)));
    group.getWorldQuaternion(parent);
    camera.getWorldQuaternion(orientation);
    caret.quaternion.copy(parent.invert()).multiply(orientation);
  }
  update(0);
  return update;
}
