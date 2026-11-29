/**
 * 3D Route Renderer for Three.js.
 *
 * Renders spatial paths from validated waypoints, with:
 *  - Cobalt route path line and intermediate waypoint nodes
 *  - Cobalt start marker at origin
 *  - Amber highlight marker and pulsing destination ring
 *  - Full geometry and material lifecycle disposal
 *  - Safe fallback for invalid inputs
 */

import * as THREE from 'three';
import { isValidWaypoints } from './navigationAdapter.js';

const COBALT_COLOR = 0x3B82F6;
const AMBER_COLOR = 0xE8A830;
const PULSE_SPEED = 3.2;

export class RouteRenderer {
  /**
   * @param {THREE.Group} sceneRoot - Rendered scene root group (shares object coordinates)
   * @param {THREE.Camera} camera
   */
  constructor(sceneRoot, camera) {
    this.sceneRoot = sceneRoot;
    this.camera = camera;
    this.group = new THREE.Group();
    this.group.name = 'route-visualization';
    this.sceneRoot.add(this.group);

    this._activeRoute = null;
    this._disposables = [];
    this._clock = new THREE.Clock();

    // Pulse ring around destination
    this._destRing = null;
    this._destRingMat = null;
  }

  /**
   * Render a route from validated waypoints.
   * @param {object} route - Validated route object with waypoints array
   * @returns {boolean} True if successfully rendered
   */
  renderRoute(route) {
    this.clearRoute();

    if (!route || !isValidWaypoints(route.waypoints)) {
      console.warn('[RouteRenderer] Cannot render: invalid route waypoints', route);
      return false;
    }

    this._activeRoute = route;
    const waypoints = route.waypoints;
    const points = waypoints.map((p) => new THREE.Vector3(p[0], p[1], p[2]));

    // 1. Core Route Line
    const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
    const lineMat = new THREE.LineBasicMaterial({
      color: COBALT_COLOR,
      linewidth: 3,
      transparent: true,
      opacity: 0.95,
      depthTest: true,
    });
    const line = new THREE.Line(lineGeo, lineMat);
    line.name = 'route-line';
    this.group.add(line);
    this._disposables.push(lineGeo, lineMat);

    // 2. Start Marker (Cobalt sphere + base ring)
    const startPos = points[0];
    const startGeo = new THREE.SphereGeometry(0.12, 16, 12);
    const startMat = new THREE.MeshBasicMaterial({
      color: COBALT_COLOR,
      transparent: true,
      opacity: 0.9,
    });
    const startMesh = new THREE.Mesh(startGeo, startMat);
    startMesh.position.copy(startPos);
    startMesh.name = 'route-start-marker';
    this.group.add(startMesh);
    this._disposables.push(startGeo, startMat);

    // 3. Intermediate Waypoint Beads (points 1 .. n-2)
    if (points.length > 2) {
      const beadGeo = new THREE.SphereGeometry(0.045, 12, 8);
      const beadMat = new THREE.MeshBasicMaterial({
        color: COBALT_COLOR,
        transparent: true,
        opacity: 0.75,
      });
      this._disposables.push(beadGeo, beadMat);

      for (let i = 1; i < points.length - 1; i++) {
        const bead = new THREE.Mesh(beadGeo, beadMat);
        bead.position.copy(points[i]);
        bead.name = `route-waypoint-${i}`;
        this.group.add(bead);
      }
    }

    // 4. Destination Highlight (Amber sphere + pulsing billboard ring)
    const destPos = points[points.length - 1];
    const destSphereGeo = new THREE.SphereGeometry(0.16, 20, 16);
    const destSphereMat = new THREE.MeshBasicMaterial({
      color: AMBER_COLOR,
      transparent: true,
      opacity: 0.95,
    });
    const destSphere = new THREE.Mesh(destSphereGeo, destSphereMat);
    destSphere.position.copy(destPos);
    destSphere.name = 'route-dest-sphere';
    this.group.add(destSphere);
    this._disposables.push(destSphereGeo, destSphereMat);

    // Destination pulsing ring
    const ringGeo = new THREE.RingGeometry(0.25, 0.45, 36);
    this._destRingMat = new THREE.MeshBasicMaterial({
      color: AMBER_COLOR,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.7,
      depthTest: true,
    });
    this._destRing = new THREE.Mesh(ringGeo, this._destRingMat);
    this._destRing.position.copy(destPos);
    this._destRing.name = 'route-dest-ring';
    this.group.add(this._destRing);
    this._disposables.push(ringGeo, this._destRingMat);

    return true;
  }

  /**
   * Remove route graphics and dispose all WebGL resources.
   */
  clearRoute() {
    this._activeRoute = null;
    this._destRing = null;
    this._destRingMat = null;

    // Dispose all tracked geometries and materials
    for (const item of this._disposables) {
      try {
        item.dispose?.();
      } catch {
        // Safe disposal
      }
    }
    this._disposables = [];

    // Remove child objects
    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
    }
  }

  /**
   * Update animations (e.g. pulsing destination beacon).
   * @param {number} dt - Delta time
   */
  update(dt) {
    if (!this._activeRoute || !this._destRing || !this.group.visible) return;

    const t = this._clock.getElapsedTime();
    // Billboard the destination ring towards camera in sceneRoot local space
    const cameraLocal = this.group.worldToLocal(this.camera.getWorldPosition(new THREE.Vector3()));
    this._destRing.lookAt(cameraLocal);

    // Pulse scale and opacity
    const scale = 1 + Math.sin(t * PULSE_SPEED) * 0.16;
    this._destRing.scale.setScalar(scale);
    if (this._destRingMat) {
      this._destRingMat.opacity = 0.55 + Math.sin(t * PULSE_SPEED) * 0.25;
    }
  }

  /**
   * Get currently rendered route object.
   * @returns {object|null}
   */
  getActiveRoute() {
    return this._activeRoute;
  }

  /**
   * Destroy renderer completely.
   */
  dispose() {
    this.clearRoute();
    this.group.parent?.remove(this.group);
  }
}
