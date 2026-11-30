import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';

/**
 * Desktop free-roam controller.
 * - PointerLockControls handles mouse-look + pointer lock (Esc releases).
 * - WASD moves on the horizontal plane; Q/Ctrl + E/Space fly down/up whenever
 *   vertical movement is enabled — either by player.flyVertical (uncalibrated
 *   scenes) or by the Elevation toggle (F) on a grounded, collision-checked scene.
 * - Elevation mode lets you rise above furniture/walls in a tight room where the
 *   flat (XZ) collision grid keeps blocking you; collision is suspended while
 *   airborne, and re-grounding verifies the landing cell is clear first.
 * - Camera stays within scene bounds (with margin). While grounded, Y is pinned
 *   to eyeHeight (the capture / walk height).
 */
export class FirstPersonControls {
  constructor(camera, domElement, sceneConfig) {
    this.camera = camera;
    this.controls = new PointerLockControls(camera, domElement);

    const p = sceneConfig.player || {};
    this.eyeHeight = p.eyeHeight ?? 1.6;
    this.walkSpeed = p.walkSpeed ?? 3.2;
    this.sprintMultiplier = p.sprintMultiplier ?? 2.2;
    this.flyVertical = p.flyVertical ?? false;
    // User-toggled elevation/fly (F or the toolbar button). Independent of
    // flyVertical so a grounded, collision-checked scene can still rise to
    // clear obstacles. onElevationChange(on, {landed}) lets the UI react.
    this.elevationMode = false;
    this.onElevationChange = null;

    const b = sceneConfig.bounds || { min: [-50, 0, -50], max: [50, 10, 50] };
    this.min = new THREE.Vector3().fromArray(b.min);
    this.max = new THREE.Vector3().fromArray(b.max);
    // Allow roaming a bit past the point-cloud bounds so wall geometry is reachable.
    const margin = this.max.clone().sub(this.min).multiplyScalar(0.25);
    this.min.sub(margin);
    this.max.add(margin);

    this.spawn = sceneConfig.spawn || { position: [0, this.eyeHeight, 0], yaw: 0 };

    this.keys = Object.create(null);
    this._velocity = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._collisionChecker = null;

    this._onKeyDown = (e) => {
      // Typing in panels must never move or reset the camera.
      if (e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (this.controls.isLocked) this._setKey(e.code, true, e);
    };
    this._onKeyUp = (e) => this._setKey(e.code, false);
    this.controls.addEventListener('unlock', () => {
      this.keys = Object.create(null);
      this._velocity.set(0, 0, 0);
    });
    document.addEventListener('keydown', this._onKeyDown);
    document.addEventListener('keyup', this._onKeyUp);

    this.reset();
  }

  get object() { return this.controls.object; }

  lock() { this.controls.lock(); }

  onLockChange(lockedCb, unlockedCb) {
    this.controls.addEventListener('lock', lockedCb);
    this.controls.addEventListener('unlock', unlockedCb);
  }

  /**
   * Hook for future collision-safe navigation integration.
   * @param {function(THREE.Vector3, THREE.Vector3): boolean | null} checker
   */
  setCollisionChecker(checker) {
    this._collisionChecker = typeof checker === 'function' ? checker : null;
  }

  getCollisionChecker() {
    return this._collisionChecker;
  }

  /** True when vertical movement is currently available (fly or elevation). */
  canFly() {
    return this.flyVertical || this.elevationMode;
  }

  toggleElevation() {
    return this.setElevation(!this.elevationMode);
  }

  /**
   * Turn elevation/fly on or off. Returns the resulting elevationMode.
   * When grounding (on === false) on a collision-checked scene, the landing
   * cell at eyeHeight must be clear; otherwise we stay airborne so the camera
   * never drops inside a wall, and report {landed:false}.
   */
  setElevation(on) {
    if (!on && this.elevationMode && this._collisionChecker?.canOccupy) {
      const landing = this.camera.position.clone();
      landing.y = this.eyeHeight;
      if (!this._collisionChecker.canOccupy(landing)) {
        this.onElevationChange?.(true, { landed: false });
        return true; // still elevated — nowhere clear to land here
      }
    }
    this.elevationMode = on;
    if (!on) this._velocity.y = 0;
    this.onElevationChange?.(on, { landed: true });
    return on;
  }

  _setKey(code, isDown, event) {
    switch (code) {
      case 'KeyW': case 'ArrowUp': this.keys.forward = isDown; break;
      case 'KeyS': case 'ArrowDown': this.keys.back = isDown; break;
      case 'KeyA': case 'ArrowLeft': this.keys.left = isDown; break;
      case 'KeyD': case 'ArrowRight': this.keys.right = isDown; break;
      case 'ShiftLeft': case 'ShiftRight': this.keys.sprint = isDown; break;
      case 'KeyE': case 'Space': this.keys.up = isDown; if (event) event.preventDefault(); break;
      case 'KeyQ': case 'ControlLeft': case 'ControlRight': this.keys.down = isDown; break;
      case 'KeyF':
        if (isDown) this.toggleElevation();
        if (event) event.preventDefault();
        break;
      case 'Escape':
        if (isDown) this.controls.unlock();
        break;
      case 'KeyR':
        if (isDown) { this.reset(); if (event) event.preventDefault(); }
        break;
    }
  }

  reset() {
    const s = this.spawn.position;
    const candidate = new THREE.Vector3(s[0], s[1] ?? this.eyeHeight, s[2]);
    if (this._collisionChecker?.canOccupy && !this._collisionChecker.canOccupy(candidate)) {
      this._velocity.set(0, 0, 0);
      return false;
    }
    this.camera.position.copy(candidate);
    // PointerLockControls yaw is the camera's Y rotation; pitch resets to level.
    this.camera.rotation.set(0, this.spawn.yaw ?? 0, 0, 'YXZ');
    this._velocity.set(0, 0, 0);
    return true;
  }

  update(dt) {
    // Camera-relative basis, flattened to the walking plane.
    this.camera.getWorldDirection(this._forward);
    this._forward.y = 0;
    this._forward.normalize();
    this._right.crossVectors(this._forward, this.camera.up).normalize();

    // Desired ("wish") velocity from the keys.
    const speed = this.walkSpeed * (this.keys.sprint ? this.sprintMultiplier : 1);
    const wish = new THREE.Vector3();
    if (this.keys.forward) wish.add(this._forward);
    if (this.keys.back) wish.sub(this._forward);
    if (this.keys.right) wish.add(this._right);
    if (this.keys.left) wish.sub(this._right);
    if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(speed);
    const canFly = this.canFly();
    let wishY = 0;
    if (canFly) {
      if (this.keys.up) wishY += speed;
      if (this.keys.down) wishY -= speed;
    }

    // Smoothly accelerate/decelerate toward the wish velocity (frame-rate
    // independent), so movement eases in and coasts to a stop instead of snapping.
    const t = 1 - Math.exp(-12 * dt);
    this._velocity.x += (wish.x - this._velocity.x) * t;
    this._velocity.z += (wish.z - this._velocity.z) * t;
    this._velocity.y += (wishY - this._velocity.y) * t;

    const candidatePos = this.camera.position.clone().addScaledVector(this._velocity, dt);

    // Constraints: hold eye height when grounded; clamp inside padded bounds.
    if (!canFly) {
      candidatePos.y = this.eyeHeight;
    } else {
      candidatePos.y = THREE.MathUtils.clamp(candidatePos.y, this.min.y, this.max.y);
    }
    candidatePos.x = THREE.MathUtils.clamp(candidatePos.x, this.min.x, this.max.x);
    candidatePos.z = THREE.MathUtils.clamp(candidatePos.z, this.min.z, this.max.z);

    // Collision hook applies only while grounded. In elevation mode the player
    // is flying over the furniture/walls that the flat occupancy grid marks as
    // blocked, so the XZ collision is suspended; bounds still contain them.
    if (this._collisionChecker && !this.elevationMode) {
      const allowed = this._collisionChecker(this.camera.position, candidatePos);
      if (allowed) {
        this.camera.position.copy(candidatePos);
      } else {
        this._velocity.set(0, 0, 0);
      }
    } else {
      this.camera.position.copy(candidatePos);
    }
  }

  dispose() {
    document.removeEventListener('keydown', this._onKeyDown);
    document.removeEventListener('keyup', this._onKeyUp);
    this.controls.dispose();
  }
}
