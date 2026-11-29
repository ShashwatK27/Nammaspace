/** Arrival is measured at the safe route endpoint, in the map's scene-root units. */
export function routeHasArrived({sceneId,route,map,position,heightAboveFloor,walking=false,arrivalRadius,checker,previousPosition=null}) {
  const vec=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
  if (!walking || route?.status!=='success' || route.sceneId!==sceneId || map?.sceneId!==sceneId
    || route.units!==map.units || !Array.isArray(route.waypoints) || route.waypoints.length<2
    || !vec(position) || !Number.isFinite(heightAboveFloor) || heightAboveFloor<=0
    || !Number.isFinite(map.floorY) || !Number.isFinite(map.cellSize) || map.cellSize<=0
    || !['m','scene-units'].includes(map.units)) return false;
  const endpoint=route.waypoints.at(-1);
  if (!vec(endpoint) || Math.abs(endpoint[1]-map.floorY)>1e-6) return false;
  const radius=arrivalRadius??(map.units==='m' ? .25 : map.cellSize/2);
  const verticalTolerance=map.units==='m' ? .15 : map.cellSize/2;
  if (!Number.isFinite(radius) || radius<=0
    || Math.abs(position[1]-(map.floorY+heightAboveFloor))>verticalTolerance) return false;
  const from=vec(previousPosition) && Math.abs(previousPosition[1]-(map.floorY+heightAboveFloor))<=verticalTolerance ? previousPosition : position;
  const dx=position[0]-from[0], dz=position[2]-from[2], length2=dx*dx+dz*dz;
  const t=length2 ? Math.max(0,Math.min(1,((endpoint[0]-from[0])*dx+(endpoint[2]-from[2])*dz)/length2)) : 0;
  if (Math.hypot(from[0]+t*dx-endpoint[0],from[2]+t*dz-endpoint[2])>radius) return false;
  if (typeof checker!=='function' || typeof checker.canOccupy!=='function') return false;
  try {
    // Do not declare arrival across a thin wall or after an object blocks the endpoint.
    return checker(from,position)===true && checker.canOccupy(position)===true && checker.canOccupy(endpoint)===true && checker(position,endpoint)===true;
  } catch { return false; }
}
