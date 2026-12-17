/** Internal navigation map format. Internal engine format; viewerNavigationBridge.js converts to the supplied frontend contract. */
export const FREE = 0;
export const OBSTACLE = 1;
export const UNKNOWN = 2;
export const MAX_CELLS = 1_000_000;

export function decodeGrid(grid) {
  if (typeof grid === 'string') {
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(grid)) {
      throw new Error('grid must be valid base64');
    }
    return Uint8Array.from(atob(grid), (c) => c.charCodeAt(0));
  }
  if (!Array.isArray(grid) && !(grid instanceof Uint8Array)) throw new Error('grid must be base64 or a flat array');
  if (Array.from(grid).some((v) => !Number.isInteger(v) || v < FREE || v > UNKNOWN)) {
    throw new Error('occupancy values must be 0 (free), 1 (obstacle), or 2 (unknown)');
  }
  return Uint8Array.from(grid);
}

export function encodeGrid(grid) {
  let binary = '';
  for (const value of grid) binary += String.fromCharCode(value);
  return btoa(binary);
}

export function normalizeMap(input, { allowSynthetic = false, allowSceneUnits = false, allowPlatformPreview = false } = {}) {
  if (!input || typeof input !== 'object') throw new Error('A navigation map is required');
  const map = { ...input };
  if (map.schema !== 'nammaspace/navmap@1') throw new Error('Unsupported navmap schema');
  if (typeof map.sceneId !== 'string' || !map.sceneId.trim()) throw new Error('sceneId is required');
  if (!['m', 'scene-units'].includes(map.units)) throw new Error('Map must use metres (m) or explicit scene-units');
  if (map.units === 'scene-units' && !allowSceneUnits) throw new Error('Enable allowSceneUnits explicitly for uncalibrated maps');
  if (!['viewer-world', 'scene-root'].includes(map.coordinateSpace)) throw new Error('Unsupported coordinateSpace');
  if (map.units === 'scene-units' && map.scaleVerified === true) throw new Error('Uncalibrated scene-units cannot claim verified metric scale');
  if (map.metersPerUnit != null && (!Number.isFinite(map.metersPerUnit) || map.metersPerUnit <= 0)) throw new Error('metersPerUnit must be positive when supplied');
  if (map.synthetic === true) {
    if (!allowSynthetic) throw new Error('Synthetic map is for tests only; enable allowSynthetic explicitly');
   } else if (map.preview === true) {
    if (!allowPlatformPreview || map.sceneId !== 'platform' || map.sceneVersion !== 'platform-walk-v7'
      || map.units !== 'scene-units' || map.scaleVerified !== false || map.verification?.approved !== false)
      throw new Error('Unreviewed auditorium map restricted to scene-unit preview');
  } else if (map.verification?.approved !== true || !map.verification?.reviewer?.trim() || !map.verification?.alignmentReference?.trim()) {
    throw new Error('Real maps need approved review, reviewer, and an alignmentReference');
  }
  if (!Array.isArray(map.origin) || map.origin.length !== 2 || !map.origin.every(Number.isFinite)) throw new Error('origin must be [x,z]');
  if (!Number.isFinite(map.rotation)) throw new Error('rotation must be Y-axis radians');
  if (!Number.isFinite(map.cellSize) || map.cellSize <= 0) throw new Error('cellSize must be positive');
  if (map.resolution !== undefined && map.resolution !== map.cellSize) throw new Error('resolution must equal cellSize');
  if (!Array.isArray(map.size) || map.size.length !== 2 || !map.size.every((n) => Number.isSafeInteger(n) && n > 0) || map.size[0] * map.size[1] > MAX_CELLS) throw new Error('Invalid size or map too large');
  if (map.dimensions !== undefined && (map.dimensions?.length !== 2 || map.dimensions.some((n, i) => n !== map.size[i]))) throw new Error('dimensions must equal size');
  if (!Number.isFinite(map.floorY) || !Array.isArray(map.yRange) || map.yRange.length !== 2 || !map.yRange.every(Number.isFinite) || map.yRange[0] !== map.floorY || map.yRange[1] <= map.floorY) throw new Error('yRange must be [floorY, reviewed body-top Y]');
  if (!Number.isFinite(map.playerRadius) || map.playerRadius < 0) throw new Error('playerRadius must be nonnegative');
  if (map.inflated !== false) throw new Error('Supply raw occupancy with inflated:false; radius is applied by the engine');
  const count = map.size[0] * map.size[1];
  if ((typeof map.grid === 'string' && map.grid.length > Math.ceil(count / 3) * 4) || (typeof map.grid !== 'string' && map.grid?.length !== count)) throw new Error('grid length must equal cols * rows');
  map.grid = decodeGrid(map.grid);
  if (map.grid.length !== count || map.grid.some((v) => v > UNKNOWN)) throw new Error('Invalid occupancy grid');
  map.origin = [...map.origin];
  map.size = [...map.size];
  map.yRange = [...map.yRange];
  return map;
}

export function position(point) {
  const p = Array.isArray(point) ? point : [point?.x, point?.y, point?.z];
  if (p.length !== 3 || !p.every(Number.isFinite)) throw new Error('Position must be [x,y,z] or {x,y,z}, with finite numbers');
  return p;
}

// Same yaw convention as THREE.Object3D.rotation.y. Origin is a cell CORNER.
export function worldToLocal(map, point) {
  const [x, , z] = position(point);
  const dx = x - map.origin[0], dz = z - map.origin[1];
  const c = Math.cos(map.rotation), s = Math.sin(map.rotation);
  return [c * dx - s * dz, s * dx + c * dz];
}

export function localToWorld(map, u, v, y = map.floorY) {
  const c = Math.cos(map.rotation), s = Math.sin(map.rotation);
  return [map.origin[0] + c * u + s * v, y, map.origin[1] - s * u + c * v];
}

export function worldToGrid(map, point) {
  const [u, v] = worldToLocal(map, point);
  return [Math.floor(u / map.cellSize), Math.floor(v / map.cellSize)];
}

export function gridToWorld(map, col, row, y = map.floorY) {
  return localToWorld(map, (col + 0.5) * map.cellSize, (row + 0.5) * map.cellSize, y);
}
