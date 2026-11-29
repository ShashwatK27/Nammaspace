import * as THREE from 'three';

/** Sample rendered positions in scene-root coordinates; never infer occupancy. */
export function sampleSceneEvidence(root, limit = 30000) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100000) throw new Error('Invalid sample limit');
  const sources = [];
  root.updateWorldMatrix(true, true);
  function visit(object) {
    if (['object-markers', 'route-visualization'].includes(object.name)) return;
    if (typeof object.getSplatCenter === 'function' && typeof object.getSplatCount === 'function') {
      sources.push({ object, count: object.getSplatCount(), splat: true });
      return;
    }
    const positions = object.geometry?.getAttribute?.('position');
    if ((object.isPoints || object.isMesh) && positions && !object.isBox3Helper && !object.isAxesHelper) {
      sources.push({ object, count: positions.count, positions });
    }
    for (const child of object.children) visit(child);
  }
  visit(root);
  const total = sources.reduce((sum, source) => sum + source.count, 0);
  const stride = Math.max(1, Math.ceil(total / limit));
  const inverse = root.matrixWorld.clone().invert();
  const point = new THREE.Vector3();
  const points = [];
  for (const source of sources) {
    const transform = new THREE.Matrix4().multiplyMatrices(inverse, source.object.matrixWorld);
    for (let i = 0; i < source.count && points.length < limit; i += stride) {
      if (source.splat) source.object.getSplatCenter(i, point, true);
      else point.fromBufferAttribute(source.positions, i);
      point.applyMatrix4(transform);
      if ([point.x, point.y, point.z].every(Number.isFinite)) points.push([point.x, point.y, point.z]);
    }
  }
  return { points, sourceCount: total, kind: sources.some(s => s.splat) ? 'splat centres' : 'geometry vertices' };
}
