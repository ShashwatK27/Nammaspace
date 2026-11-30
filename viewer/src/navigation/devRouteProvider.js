/**
 * Development Route Provider.
 *
 * STRICT INTEGRITY CONTRACT:
 *  - Exclusively for isolated development testing and automated tests.
 *  - Restricts mock routing to the explicitly designated development-only
 *    placeholder scene ('placeholder-room').
 *  - Real reconstructed scenes (e.g. 'room2') NEVER receive mock routes.
 *    For real scenes, this provider reports 'unavailable'.
 */

export class DevRouteProvider {
  /**
   * @param {object} [options]
   * @param {string} [options.supportedScene='placeholder-room']
   * @param {string[]} [options.unreachableIds=['fan-ceiling']]
   */
  constructor({
    supportedScene = 'placeholder-room',
    unreachableIds = ['fan-ceiling'],
  } = {}) {
    this.supportedScene = supportedScene;
    this.unreachableIds = new Set(unreachableIds);
  }

  /**
   * Only true for the designated development fixture scene.
   * @param {string} sceneId
   * @returns {Promise<boolean>}
   */
  async hasDataForScene(sceneId) {
    return sceneId === this.supportedScene;
  }

  /**
   * Generate an illustrative test route if in supportedScene and target is reachable.
   * @param {object} params
   * @returns {Promise<object>}
   */
  async findRoute({ sceneId, start, destinationId, destinationPosition }) {
    // 1. Fail closed if not the designated dev scene
    if (sceneId !== this.supportedScene) {
      return {
        status: 'unavailable',
        sceneId,
        destinationId,
        message: 'Navigation data not available',
      };
    }

    // 2. Verified unreachable objects (e.g. fixtures out of walking reach like ceiling fan)
    if (this.unreachableIds.has(destinationId)) {
      return {
        status: 'unreachable',
        sceneId,
        destinationId,
        message: 'No route available',
      };
    }

    // 3. Must have valid destination coordinates
    if (
      !Array.isArray(destinationPosition)
      || destinationPosition.length !== 3
      || !destinationPosition.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      return {
        status: 'unreachable',
        sceneId,
        destinationId,
        message: 'No route available',
      };
    }

    const sx = start[0];
    const sy = start[1];
    const sz = start[2];
    const dx = destinationPosition[0];
    const dy = destinationPosition[1];
    const dz = destinationPosition[2];

    // Orthogonal walking waypoints from start to destination
    const midZ = sz + (dz - sz) * 0.5;
    const waypoints = [
      [sx, sy, sz],
      [sx, sy, midZ],
      [dx, sy, midZ],
      [dx, dy, dz],
    ];

    // Calculate path distance in scene units (unscaled)
    let dist = 0;
    for (let i = 1; i < waypoints.length; i++) {
      const p0 = waypoints[i - 1];
      const p1 = waypoints[i];
      dist += Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
    }

    return {
      status: 'success',
      sceneId,
      destinationId,
      waypoints,
      distance: Math.round(dist * 100) / 100,
      units: 'scene-units', // explicitly unverified metric scale
      message: 'Route plotted (Development Fixture)',
    };
  }

  /**
   * Optional collision checker function for development testing.
   * @param {string} sceneId
   * @returns {function|null}
   */
  getCollisionChecker(sceneId) {
    if (sceneId !== this.supportedScene) return null;
    return (currentPos, nextPos) => {
      // Allow movement within reasonable dev boundary
      return Math.abs(nextPos.x) < 30 && Math.abs(nextPos.z) < 30;
    };
  }
}
