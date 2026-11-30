import { NavigationEngine } from './navigationCore.js';

/** Internal service API; viewerNavigationBridge.js adapts this to the supplied frontend. */
export function createNavigationService(options = {}) {
  const engines = new Map();
  return {
    hasDataForScene(sceneId, coordinateSpace = null) {
      const map = engines.get(sceneId)?.map;
      return Boolean(map && (coordinateSpace === null || map.coordinateSpace === coordinateSpace));
    },
    registerMap(input, { extraObstacles = [] } = {}) {
      const engine = new NavigationEngine(input, { ...options, extraObstacles });
      engines.set(engine.map.sceneId, engine);
      return engine;
    },
    unregisterMap(sceneId) { engines.delete(sceneId); },
    getMap(sceneId) {
      const engine = engines.get(sceneId);
      // Return a copy: map edits must be re-registered to rebuild clearance data.
      return engine ? structuredClone(engine.map) : null;
    },
    findRoute(sceneId, request) {
      const engine = engines.get(sceneId);
      return engine ? engine.findRoute(request) : { status: 'unavailable', reason: 'map-not-loaded', message: 'Navigation map unavailable.', waypoints: [], approachPoint: null, distance: null };
    },
    getCollisionChecker(sceneId) {
      // Closure resolves the current map on every call, so replacing a map or
      // unloading a scene cannot leave a stale collision checker active.
      const checker = (from, to) => engines.get(sceneId)?.canMove(from, to) ?? false;
      checker.canMove = checker;
      checker.canOccupy = (point) => engines.get(sceneId)?.canOccupy(point) ?? false;
      checker.clearanceAt = (point) => engines.get(sceneId)?.clearanceAt(point) ?? 0;
      return checker;
    },
  };
}
