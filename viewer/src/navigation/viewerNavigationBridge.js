import { normalizeMap } from './navMap.js';
import { validateMapData } from './mapContract.js';

function requireSceneRoot(map) {
  if (map.coordinateSpace !== 'scene-root') {
    throw new Error('Bridge requires scene-root coordinates; confirm and transform the map before connecting it');
  }
}

/** Convert raw engine occupancy for display only. Collision uses the engine map. */
export function toViewerMap(input, options = {}) {
  const map = normalizeMap(input, options);
  requireSceneRoot(map);
  if (map.units === 'm' && map.scaleVerified !== true) {
    throw new Error('Confirm scaleVerified before displaying metric map coordinates');
  }
  const metric = map.units === 'm';
  const floorId = options.floorId ?? 'ground';
  const payload = {
    version: 1,
    sceneId: map.sceneId,
    coordinateConvention: 'y-up',
    unitScale: {
      units: metric ? 'meters' : 'scene-units',
      verified: metric,
      metersPerUnit: metric ? 1 : null,
    },
    floors: [{
      id: floorId,
      label: options.floorLabel ?? 'Ground floor',
      yRange: [...map.yRange],
      floorY: map.floorY,
      origin: [...map.origin],
      // The viewer contract uses ordinary 2D X/Z rotation; engine uses Three.js Y yaw.
      rotation: -map.rotation,
      resolution: map.cellSize,
      dimensions: { width: map.size[0], height: map.size[1] },
      occupancyGrid: {
        width: map.size[0], height: map.size[1],
        // Engine: free=0, obstacle=1, unknown=2. Frontend: unknown=0, walkable=1, blocked=2.
        data: Array.from(map.grid, (value) => [1, 2, 0][value]),
      },
    }],
  };
  const checked = validateMapData(payload, map.sceneId);
  if (!checked.valid) throw new Error(checked.error);
  return checked.data;
}

/** Implements the provider API expected by viewer navigationAdapter.js. */
export function createViewerNavigationProvider(service, {
  resolveObject = null,
  maxApproachDistance,
  allowPointTargets = false,
} = {}) {
  return {
    hasDataForScene(sceneId) {
      return service.hasDataForScene(sceneId, 'scene-root');
    },
    getCollisionChecker(sceneId) {
      const check = service.getCollisionChecker(sceneId);
      // Both arguments must be in scene-root coordinates, not raw camera world coordinates.
      const ready = () => service.hasDataForScene(sceneId, 'scene-root');
      const wrapped = (from, to) => ready() && check(from, to);
      wrapped.canOccupy = (point) => ready() && check.canOccupy(point);
      return wrapped;
    },
    async findRoute({ sceneId, start, destinationId, destinationPosition, approachPoint }) {
      const map = service.getMap(sceneId);
      if (!map || map.coordinateSpace !== 'scene-root') {
        return { status: 'unavailable', message: 'Navigation data not available' };
      }
      try {
        const object = resolveObject ? await resolveObject(sceneId, destinationId) : null;
        let request;
        if (object?.aabb) {
          request = { start, object, maxApproachDistance };
        } else if (approachPoint != null) {
          request = { start, goal: approachPoint };
        } else if (allowPointTargets && destinationPosition != null) {
          request = { start, goal: destinationPosition };
        } else {
          return { status: 'unavailable', message: 'Destination needs an object bounding box or a reviewed approach point' };
        }
        const result = service.findRoute(sceneId, request);
        if (result.status !== 'ok') return result;
        const waypoints = result.waypoints.map((point) => [...point]);
        // The viewer adapter requires >=2 points, even when the player is already there.
        if (waypoints.length === 1) waypoints.push([...waypoints[0]]);
        return {
          ...result, status: 'success', waypoints,
          units: map.units === 'm' ? 'm' : 'scene-units',
        };
      } catch (error) {
        return { status: 'error', message: error.message };
      }
    },
  };
}
