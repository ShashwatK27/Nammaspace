/**
 * Camera animator — smoothly flies the camera to focus on a selected object.
 *
 * Works alongside FirstPersonControls: when a focus is requested we temporarily
 * take over the camera, easing it to a viewpoint offset from the target. The
 * animation can be interrupted at any time by the user re-entering pointer lock.
 *
 * Uses simple exponential easing (no external tween library needed).
 */

import * as THREE from 'three';
import { on } from '../core/eventBus.js';

const EASE = 4.0; // higher = snappier
const ARRIVE_THRESHOLD = 0.05;
const OFFSET_FACTOR = 2.5; // distance multiplier relative to object size

export class CameraAnimator {
  /**
   * @param {THREE.Camera} camera
   * @param {object|null} controlsRef — { controls } mutable ref so we can check lock state
   */
  constructor(camera, controlsRef) {
    this.camera = camera;
    this.controlsRef = controlsRef;
    this.sceneRoot = controlsRef?.sceneRoot ?? null;
    this._animating = false;
    this._targetPos = new THREE.Vector3();
    this._targetLook = new THREE.Vector3();
    this._startPos = new THREE.Vector3();
    this._startLook = new THREE.Vector3();
    this._progress = 0;

    this._offSelect = on('object:select', ({ object }) => this.focusOn(object));
    this._offDeselect = on('object:deselect', () => this.cancel());
  }

  focusOn(objectData) {
    // Don't animate if user is in pointer-lock free-roam
    if (document.pointerLockElement) return;

    // Catalogue coordinates belong to the rendered scene root. Convert to
    // world coordinates before moving a world-space camera.
    const pos = new THREE.Vector3().fromArray(objectData.position);
    if (this.sceneRoot) this.sceneRoot.localToWorld(pos);
    if (this.controlsRef?.preservePosition) {
      this.cancel();
      this.camera.lookAt(pos);
      return;
    }
    const dim = objectData.dimensions;
    const size = dim ? Math.max(dim.w, dim.h, dim.d, 0.4) : 0.6;

    // Position camera at an offset — slightly above and in front
    const dir = new THREE.Vector3().subVectors(this.camera.position, pos).normalize();
    if (dir.lengthSq() < 0.01) dir.set(0, 0.3, 1).normalize();
    this._targetPos.copy(pos).addScaledVector(dir, size * OFFSET_FACTOR + 1.5);
    this._targetPos.y = Math.max(this._targetPos.y, pos.y + size * 0.5);
    this._targetLook.copy(pos);

    this._startPos.copy(this.camera.position);
    // Current look direction
    const currentLook = new THREE.Vector3();
    this.camera.getWorldDirection(currentLook);
    this._startLook.copy(this.camera.position).add(currentLook.multiplyScalar(5));

    this._progress = 0;
    this._animating = true;
  }

  /**
   * Called each frame from the animation loop. Returns true when animating
   * (so the caller can skip its own controls.update).
   */
  update(dt) {
    if (!this._animating) return false;

    // Bail if user grabbed pointer lock
    if (document.pointerLockElement) {
      this._animating = false;
      return false;
    }

    this._progress += dt * EASE;
    const t = 1 - Math.exp(-this._progress);

    this.camera.position.lerpVectors(this._startPos, this._targetPos, t);

    const look = new THREE.Vector3().lerpVectors(this._startLook, this._targetLook, t);
    this.camera.lookAt(look);

    if (t > 1 - ARRIVE_THRESHOLD) {
      this.camera.position.copy(this._targetPos);
      this.camera.lookAt(this._targetLook);
      this._animating = false;
    }
    return true;
  }

  cancel() { this._animating = false; }

  dispose() {
    this.cancel();
    this._offSelect();
    this._offDeselect();
  }

  get isAnimating() {
    return this._animating;
  }
}
