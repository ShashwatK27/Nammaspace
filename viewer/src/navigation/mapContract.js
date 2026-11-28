/**
 * Navigation-Map Integration Contract & Coordinate Transforms.
 *
 * Defines the canonical schema, validation, and scene-to-map coordinate
 * transformations shared between navigation output, the 3D
 * RouteRenderer, and the 2D Minimap.
 *
 * COORDINATE CONVENTION:
 *   - 3D Scene: Three.js right-handed Y-up in the rendered scene root's local
 *     coordinate frame: +X right, +Y up, +Z toward viewer / south.
 *   - 2D Map: Top-down XZ projection. Map pixel/cell (0, 0) is at `origin`
 *     [ox, oz] in scene-root XZ, with +mx along rotated +X and +my along
 *     rotated +Z.
 *
 * UNIT SCALE:
 *   - Must explicitly declare `unitScale.units` ('scene-units' | 'meters') and
 *     `unitScale.verified` (boolean). Never assume meters unless verified.
 */

export const MAP_CONTRACT_VERSION = 1;

export const CellState = {
  UNKNOWN: 0,
  WALKABLE: 1,
  BLOCKED: 2,
};

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isFiniteVec2(v) {
  return Array.isArray(v) && v.length === 2 && isFiniteNum(v[0]) && isFiniteNum(v[1]);
}

/**
 * Validate a single floor entry against the navigation-map contract.
 * @param {any} floor
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateFloorData(floor) {
  if (!floor || typeof floor !== 'object') {
    return { valid: false, error: 'Floor entry must be an object' };
  }
  if (typeof floor.id !== 'string' || !floor.id.trim()) {
    return { valid: false, error: 'Floor must have a non-empty string id' };
  }
  if (typeof floor.label !== 'string' || !floor.label.trim()) {
    return { valid: false, error: `Floor "${floor.id}" must have a label` };
  }
  if (!isFiniteVec2(floor.yRange) || floor.yRange[0] > floor.yRange[1]) {
    return { valid: false, error: `Floor "${floor.id}" has invalid yRange` };
  }

  // Must have either (origin + resolution + dimensions) OR bounds
  const hasOriginSpec = isFiniteVec2(floor.origin)
    && isFiniteNum(floor.resolution) && floor.resolution > 0
    && floor.dimensions && typeof floor.dimensions === 'object'
    && isFiniteNum(floor.dimensions.width) && floor.dimensions.width > 0
    && isFiniteNum(floor.dimensions.height) && floor.dimensions.height > 0;

  const hasBoundsSpec = floor.bounds && typeof floor.bounds === 'object'
    && isFiniteVec2(floor.bounds.min) && isFiniteVec2(floor.bounds.max)
    && floor.bounds.max[0] > floor.bounds.min[0]
    && floor.bounds.max[1] > floor.bounds.min[1];

  if (!hasOriginSpec && !hasBoundsSpec) {
    return {
      valid: false,
      error: `Floor "${floor.id}" must provide valid (origin, resolution, dimensions) or bounds`,
    };
  }

  if (floor.rotation != null && !isFiniteNum(floor.rotation)) {
    return { valid: false, error: `Floor "${floor.id}" rotation must be a finite number` };
  }

  if (floor.occupancyGrid != null) {
    const g = floor.occupancyGrid;
    if (
      !g || typeof g !== 'object'
      || !Number.isInteger(g.width) || g.width <= 0
      || !Number.isInteger(g.height) || g.height <= 0
      || !Array.isArray(g.data) || g.data.length !== g.width * g.height
    ) {
      return { valid: false, error: `Floor "${floor.id}" has invalid occupancyGrid` };
    }
  }

  if (floor.imageUrl != null && (typeof floor.imageUrl !== 'string' || !floor.imageUrl.trim())) {
    return { valid: false, error: `Floor "${floor.id}" has invalid imageUrl` };
  }

  return { valid: true };
}

/**
 * Validate a complete navigation-map payload against the contract.
 * @param {any} payload
 * @param {string|null} [expectedSceneId] - If provided, enforces scene isolation
 * @returns {{ valid: boolean, error?: string, data?: object }}
 */
export function validateMapData(payload, expectedSceneId = null) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'Map payload must be an object' };
  }
  if (typeof payload.sceneId !== 'string' || !payload.sceneId.trim()) {
    return { valid: false, error: 'Map payload missing valid sceneId' };
  }
  if (expectedSceneId && payload.sceneId !== expectedSceneId) {
    return {
      valid: false,
      error: `Map sceneId "${payload.sceneId}" does not match active scene "${expectedSceneId}"`,
    };
  }
  if (payload.coordinateConvention && payload.coordinateConvention !== 'y-up') {
    return {
      valid: false,
      error: `Unsupported coordinateConvention "${payload.coordinateConvention}" (expected "y-up")`,
    };
  }
  if (!Array.isArray(payload.floors) || payload.floors.length === 0) {
    return { valid: false, error: 'Map payload must contain at least one floor' };
  }

  const seenIds = new Set();
  for (const floor of payload.floors) {
    const check = validateFloorData(floor);
    if (!check.valid) return check;
    if (seenIds.has(floor.id)) {
      return { valid: false, error: `Duplicate floor id "${floor.id}"` };
    }
    seenIds.add(floor.id);
  }

  const unitScale = payload.unitScale && typeof payload.unitScale === 'object'
    ? {
        units: payload.unitScale.units === 'meters' && payload.unitScale.verified === true
          ? 'meters' : 'scene-units',
        metersPerUnit: isFiniteNum(payload.unitScale.metersPerUnit)
          ? payload.unitScale.metersPerUnit : null,
        verified: Boolean(payload.unitScale.verified),
      }
    : { units: 'scene-units', metersPerUnit: null, verified: false };

  return {
    valid: true,
    data: {
      version: payload.version ?? MAP_CONTRACT_VERSION,
      sceneId: payload.sceneId,
      coordinateConvention: 'y-up',
      unitScale,
      floors: payload.floors,
    },
  };
}

/**
 * Derive canonical map geometry (origin, rotation, width, height, worldWidth, worldHeight)
 * from a validated floor object.
 * @param {object} floor
 */
export function getFloorFrame(floor) {
  if (isFiniteVec2(floor.origin) && isFiniteNum(floor.resolution) && floor.dimensions) {
    const { width, height } = floor.dimensions;
    const res = floor.resolution;
    return {
      origin: [floor.origin[0], floor.origin[1]],
      rotation: floor.rotation ?? 0,
      resolution: res,
      width,
      height,
      worldWidth: width * res,
      worldHeight: height * res,
    };
  }
  // Bounds fallback
  const bMin = floor.bounds.min;
  const bMax = floor.bounds.max;
  const worldWidth = bMax[0] - bMin[0];
  const worldHeight = bMax[1] - bMin[1];
  return {
    origin: [bMin[0], bMin[1]],
    rotation: floor.rotation ?? 0,
    resolution: 1,
    width: worldWidth,
    height: worldHeight,
    worldWidth,
    worldHeight,
  };
}

/**
 * Transform a 3D scene-root local point [x, y, z] (or [x, z]) into normalized
 * map coordinates { u, v } in [0, 1] (can be outside [0, 1] if out of map bounds).
 *
 * @param {number} sceneX
 * @param {number} sceneZ
 * @param {object} floorFrame - Output of getFloorFrame(floor)
 * @returns {{ u: number, v: number, mx: number, my: number }}
 */
export function sceneToMap(sceneX, sceneZ, floorFrame) {
  const dx = sceneX - floorFrame.origin[0];
  const dz = sceneZ - floorFrame.origin[1];
  const rot = floorFrame.rotation || 0;
  let rx = dx;
  let rz = dz;
  if (rot !== 0) {
    const c = Math.cos(-rot);
    const s = Math.sin(-rot);
    rx = dx * c - dz * s;
    rz = dx * s + dz * c;
  }
  const u = floorFrame.worldWidth > 0 ? rx / floorFrame.worldWidth : 0.5;
  const v = floorFrame.worldHeight > 0 ? rz / floorFrame.worldHeight : 0.5;
  return {
    u,
    v,
    mx: u * floorFrame.width,
    my: v * floorFrame.height,
  };
}

/**
 * Inverse transform: normalized map coordinates { u, v } -> scene-root [x, z].
 * @param {number} u
 * @param {number} v
 * @param {object} floorFrame
 * @returns {[number, number]}
 */
export function mapToScene(u, v, floorFrame) {
  const rx = u * floorFrame.worldWidth;
  const rz = v * floorFrame.worldHeight;
  const rot = floorFrame.rotation || 0;
  let dx = rx;
  let dz = rz;
  if (rot !== 0) {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    dx = rx * c - rz * s;
    dz = rx * s + rz * c;
  }
  return [floorFrame.origin[0] + dx, floorFrame.origin[1] + dz];
}
