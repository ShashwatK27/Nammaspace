export function validAabb(box) {
  return box && ['min','max'].every(k => Array.isArray(box[k]) && box[k].length === 3 && box[k].every(Number.isFinite))
    && box.max.every((v,i) => v > box.min[i]);
}
export function objectBounds(object, convention) {
  if (!object) return null;
  if (validAabb(object.aabb)) return { id: object.id, aabb: structuredClone(object.aabb) };
  if (convention !== 'center-dimensions') return null;
  const p = object.position, d = object.dimensions;
  if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)
    || !d || ![d.w,d.h,d.d].every(v => Number.isFinite(v) && v > 0)) return null;
  const half = [d.w/2,d.h/2,d.d/2];
  return { id: object.id, aabb: { min:p.map((v,i)=>v-half[i]), max:p.map((v,i)=>v+half[i]) } };
}
export function objectObstacles(objects, map, convention) {
  return objects.map(o=>objectBounds(o,convention)).filter(bounds=>!tracedGoal(map,bounds)).map(bounds=>bounds?.aabb).filter(b => b && b.max[1] >= map.yRange[0] && b.min[1] <= map.yRange[1])
    .map(b=>[b.min[0],b.min[2],b.max[0],b.max[2]]);
}

// Only the unmodified annotations traced into this particular grid can omit
// an extra world-axis obstacle. Moved objects retain the conservative overlay.
export function tracedGoal(map, bounds) {
  if (!map?.preview || map.sceneId!=='platform' || !bounds?.aabb) return null;
  const record=map.landmarks?.[bounds.id];
  if (!record || !Array.isArray(record.goal) || record.goal.length!==3 || !record.goal.every(Number.isFinite)) return null;
  const {min,max}=bounds.aabb;
  const same=min.every((v,i)=>Math.abs((v+max[i])/2-record.position[i])<1e-8
    && Math.abs(max[i]-v-record.dimensions[i])<1e-8);
  return same ? record.goal : null;
}
