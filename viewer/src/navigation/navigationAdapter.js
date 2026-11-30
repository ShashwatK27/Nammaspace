/**
 * Navigation Adapter for NammaSpace.
 *
 * Provides a decoupled interface between the Three.js frontend and path planning
 * providers.
 *
 * Handles:
 *  - Route request dispatching
 *  - Distinguishing "Navigation data not available" vs "No route available"
 *  - Waypoint coordinate validation
 *  - Emitting route lifecycle events on eventBus
 */

import { emit, on } from '../core/eventBus.js';

let _activeProvider = null;
let _currentRoute = null;
let _startPositionProvider = null;
let _requestGeneration = 0;

export const RouteStatus = {
  SUCCESS: 'success',
  UNREACHABLE: 'unreachable',
  UNAVAILABLE: 'unavailable',
  ERROR: 'error',
};

/**
 * Validate that waypoints are an array of at least 2 finite [x, y, z] vectors.
 * @param {any} waypoints
 * @returns {boolean}
 */
export function isValidWaypoints(waypoints) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) return false;
  for (const pt of waypoints) {
    if (!Array.isArray(pt) || pt.length !== 3) return false;
    if (!pt.every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  }
  return true;
}

/**
 * Register the active route provider implementation.
 * @param {{ findRoute: function, hasDataForScene?: function, getCollisionChecker?: function }|null} provider
 */
export function setRouteProvider(provider) {
  _requestGeneration++;
  _activeProvider = provider;
}

export function getRouteProvider() {
  return _activeProvider;
}

export function hasRouteProvider() {
  return _activeProvider !== null && typeof _activeProvider.findRoute === 'function';
}

export function clearRouteProvider() {
  _requestGeneration++;
  _activeProvider = null;
}

/**
 * Register a function that returns the current start position [x, y, z] (usually player/camera).
 * @param {function(): [number, number, number]} fn
 */
export function setStartPositionProvider(fn) {
  _startPositionProvider = typeof fn === 'function' ? fn : null;
}

/**
 * Retrieve the current active route result, if any.
 * @returns {object|null}
 */
export function getActiveRoute() {
  return _currentRoute;
}

/**
 * Explicitly clear the current route and emit navigation:route-cleared.
 */
export function clearCurrentRoute({reason='cleared'} = {}) {
  _requestGeneration++;
  const route = _currentRoute;
  _currentRoute = null;
  emit('navigation:route-cleared', {reason,sceneId:route?.sceneId,destinationId:route?.destinationId});
}

/** Complete only the route that was checked; stale checks cannot clear a newer route. */
export function completeCurrentRoute(expectedRoute) {
  if (!expectedRoute || _currentRoute !== expectedRoute) return false;
  const arrival = {sceneId:expectedRoute.sceneId,destinationId:expectedRoute.destinationId,
    approachPoint:[...expectedRoute.waypoints.at(-1)],units:expectedRoute.units,message:'Destination reached'};
  clearCurrentRoute({reason:'arrived'});
  emit('navigation:arrived', arrival);
  return true;
}

/**
 * Request a route from start to a destination object.
 *
 * @param {object} params
 * @param {string} params.sceneId
 * @param {string} params.destinationId
 * @param {[number, number, number]} [params.start] - Start position; defaults to startPositionProvider if omitted
 * @param {[number, number, number]} [params.destinationPosition] - Target coordinates in scene root space
 * @param {[number, number, number]} [params.approachPoint] - Optional reachable offset point
 * @returns {Promise<{ status: string, sceneId: string, destinationId: string, waypoints?: Array, distance?: number, units?: string, message: string, error?: string }>}
 */
export async function requestRoute({
  sceneId,
  destinationId,
  start,
  destinationPosition,
  approachPoint = null,
}) {
  if (!sceneId || !destinationId) {
    const errRes = {
      status: RouteStatus.ERROR,
      sceneId: sceneId || '',
      destinationId: destinationId || '',
      message: 'Invalid route request: missing sceneId or destinationId',
      error: 'Missing required parameters',
    };
    return errRes;
  }

  const generation = ++_requestGeneration;
  if (_currentRoute) {
    const previous = _currentRoute; _currentRoute = null;
    emit('navigation:route-cleared', {reason:'replaced',sceneId:previous.sceneId,destinationId:previous.destinationId});
  }
  const provider = _activeProvider;
  const superseded = () => ({ status: RouteStatus.UNAVAILABLE, sceneId, destinationId, message: 'Route request superseded' });

  // If start is not supplied, use startPositionProvider
  const resolvedStart = Array.isArray(start) && start.length === 3
    ? start
    : _startPositionProvider ? _startPositionProvider() : [0, 0, 0];

  // 1. Check if provider is available
  if (!provider || typeof provider.findRoute !== 'function') {
    clearCurrentRoute();
    return {
      status: RouteStatus.UNAVAILABLE,
      sceneId,
      destinationId,
      message: 'Navigation data not available',
    };
  }

  // 2. Check scene availability if provider implements hasDataForScene
  if (typeof provider.hasDataForScene === 'function') {
    try {
      const hasData = await provider.hasDataForScene(sceneId);
      if (generation !== _requestGeneration) return superseded();
      if (!hasData) {
        clearCurrentRoute();
        return {
          status: RouteStatus.UNAVAILABLE,
          sceneId,
          destinationId,
          message: 'Navigation data not available',
        };
      }
    } catch {
      if (generation !== _requestGeneration) return superseded();
      clearCurrentRoute();
      return {
        status: RouteStatus.UNAVAILABLE,
        sceneId,
        destinationId,
        message: 'Navigation data not available',
      };
    }
  }

  // 3. Request route from provider
  try {
    const rawResult = await provider.findRoute({
      sceneId,
      start: resolvedStart,
      destinationId,
      destinationPosition,
      approachPoint,
    });

    if (generation !== _requestGeneration) return superseded();
    if (!rawResult || typeof rawResult !== 'object') {
      clearCurrentRoute();
      return {
        status: RouteStatus.ERROR,
        sceneId,
        destinationId,
        message: 'Invalid response from navigation provider',
      };
    }

    if (rawResult.status === RouteStatus.UNAVAILABLE) {
      clearCurrentRoute();
      return {
        status: RouteStatus.UNAVAILABLE,
        sceneId,
        destinationId,
        message: rawResult.message || 'Navigation data not available',
      };
    }

    if (rawResult.status === RouteStatus.UNREACHABLE) {
      clearCurrentRoute();
      return {
        status: RouteStatus.UNREACHABLE,
        sceneId,
        destinationId,
        message: rawResult.message || 'No route available',
      };
    }

    if (rawResult.status === RouteStatus.SUCCESS) {
      if (!isValidWaypoints(rawResult.waypoints)) {
        clearCurrentRoute();
        return {
          status: RouteStatus.ERROR,
          sceneId,
          destinationId,
          message: 'Navigation provider returned invalid waypoints',
        };
      }

      const verifiedRoute = {
        status: RouteStatus.SUCCESS,
        sceneId,
        destinationId,
        waypoints: rawResult.waypoints.map((p) => [p[0], p[1], p[2]]),
        approachPoint: rawResult.approachPoint || null,
        distance: typeof rawResult.distance === 'number' && Number.isFinite(rawResult.distance)
          ? rawResult.distance : null,
        units: rawResult.units || 'scene-units',
        message: rawResult.message || 'Route plotted',
      };

      _currentRoute = verifiedRoute;
      emit('navigation:route-found', verifiedRoute);
      return verifiedRoute;
    }

    clearCurrentRoute();
    return {
      status: rawResult.status || RouteStatus.ERROR,
      sceneId,
      destinationId,
      message: rawResult.message || 'Navigation failed',
    };
  } catch (err) {
    if (generation !== _requestGeneration) return superseded();
    clearCurrentRoute();
    return {
      status: RouteStatus.ERROR,
      sceneId,
      destinationId,
      error: err.message,
      message: `Navigation error: ${err.message}`,
    };
  }
}
