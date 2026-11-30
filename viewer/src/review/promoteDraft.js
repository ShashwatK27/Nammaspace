import { draftSource, importDraft } from './draftMapModel.js';
import { assertMetricScene, sceneVersion } from '../bundle/sceneContract.js';
import { encodeGrid } from '../navigation/navMap.js';
import { NavigationEngine } from '../navigation/navigationCore.js';

/** Only an explicit review of THIS metric export can become a runtime map. */
export function promoteDraft({sceneId, config, draft, review}) {
  assertMetricScene(config); const version = sceneVersion(config);
  const source = draftSource(sceneId,config), checked = importDraft(draft,source);
  if (!review || !['floorReviewed','clearanceReviewed','alignmentReviewed'].every(k=>review[k]===true)) throw new Error('Confirm floor support, full body clearance and alignment before export');
  for (const k of ['reviewer','alignmentReference','evidence']) if (typeof review[k] !== 'string' || !review[k].trim()) throw new Error(`Review ${k} is required`);
  const {floorY, bodyHeight, heightAboveFloor, playerRadius} = review;
  if (![floorY,bodyHeight,heightAboveFloor,playerRadius].every(Number.isFinite) || bodyHeight<=0 || heightAboveFloor<=0 || heightAboveFloor>bodyHeight || playerRadius<=0) throw new Error('Enter valid floor Y, body height, eye height above floor and positive player radius');
  if (floorY < config.bounds.min[1]-1e-6 || floorY+bodyHeight > config.bounds.max[1]+1e-6) throw new Error('Reviewed body slab must fit inside the scene bounds');
  for (let i=0;i<checked.cells.length;i++) if (checked.cells[i]===1) {
    const x=checked.origin[0]+(i%checked.dimensions.width+1)*checked.cellSize;
    const z=checked.origin[1]+(Math.floor(i/checked.dimensions.width)+1)*checked.cellSize;
    if (x>config.bounds.max[0]+1e-6 || z>config.bounds.max[2]+1e-6) throw new Error('Free cells must fit completely inside scene bounds; keep partial edge cells unknown');
  }
  const map = {
    schema:'nammaspace/navmap@1', sceneId, sceneVersion:version, units:'m', coordinateSpace:'scene-root',
    source, scaleVerified:true, origin:[...checked.origin], rotation:checked.rotation, cellSize:checked.cellSize,
    size:[checked.dimensions.width,checked.dimensions.height], floorY, yRange:[floorY,floorY+bodyHeight],
    playerRadius, inflated:false, grid:encodeGrid(checked.cells.map(v=>[2,0,1][v])),
    verification:{...structuredClone(review),approved:true,date:new Date().toISOString(),notes:checked.review.notes},
  };
  if (!checked.cells.includes(1)) throw new Error('No reviewed free cells');
  const scene = structuredClone(config);
  scene.assets = {...scene.assets,navmap:'navmap.json'};
  scene.player = {...scene.player,radius:playerRadius,heightAboveFloor,eyeHeight:floorY+heightAboveFloor,flyVertical:false};
  if (!Array.isArray(scene.spawn?.position) || scene.spawn.position.length!==3 || !scene.spawn.position.every(Number.isFinite)) throw new Error('A finite spawn position is required');
  scene.spawn.position[1] = floorY+heightAboveFloor;
  if (!new NavigationEngine(map).canOccupy(scene.spawn.position)) throw new Error('Spawn lacks navigation clearance; review the spawn area before export');
  return {schema:'nammaspace/navigation-review@1',sceneId,sceneVersion:version,scene,map};
}
