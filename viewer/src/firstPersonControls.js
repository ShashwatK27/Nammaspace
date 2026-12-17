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
   * Turning OFF always grounds the player and re-enables collision — if the
   * floor cell under the camera is blocked (you were hovering over furniture),
   * we relocate to the nearest clear floor rather than refuse, so elevation can
   * never get stuck on and silently disable wall collision.
   */
  setElevation(on) {
    if (on === this.elevationMode) { this.onElevationChange?.(on, { relocated: false }); return on; }
    if (!on) {
      const safe = this._nearestGroundedPoint(this.camera.position);
      const relocated = Math.hypot(safe.x - this.camera.position.x, safe.z - this.camera.position.z) > 1e-3;
      this.camera.position.copy(safe);
      this.elevationMode = false;
      this._velocity.set(0, 0, 0);
      this.onElevationChange?.(false, { relocated });
      return false;
    }
    this.elevationMode = true;
    this.onElevationChange?.(true, { relocated: false });
    return true;
  }

  /**
   * Nearest walkable point at eyeHeight to `from`. Returns `from` (dropped to
   * eyeHeight) when already clear or when there is no collision checker; else
   * spirals outward to the first clear cell; falls back to spawn (always clear).
   */
  _nearestGroundedPoint(from) {
    const grounded = new THREE.Vector3(from.x, this.groundEyeAt(from), from.z);
    const checker = this._collisionChecker;
    if (!checker?.canOccupy || checker.canOccupy(grounded)) return grounded;
    const probe = new THREE.Vector3();
    const step = this.surfaceEye ? .005 : .25;
    for (let r = step; r <= (this.surfaceEye ? 1 : 5); r += step) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        probe.set(from.x + Math.cos(ang) * r, this.eyeHeight, from.z + Math.sin(ang) * r);
        probe.y = this.groundEyeAt(probe);
        if (checker.canOccupy(probe)) return probe.clone();
      }
    }
    const s = this.spawn.position;
    return new THREE.Vector3().fromArray(s);
  }

  groundEyeAt(point) {
    return this.surfaceEye?.(point) ?? this.eyeHeight;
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
    if (this.surfaceEye) candidate.y = this.groundEyeAt(candidate);
    this.camera.position.copy(candidate);
    // PointerLockControls yaw is the camera's Y rotation; pitch resets to level.
    this.camera.rotation.set(0, this.spawn.yaw ?? 0, 0, 'YXZ');
    this._velocity.set(0, 0, 0);
    return true;
  }

  // A blocked diagonal may still have a safe component along the object.
  // Check the full swept segment again, including when sprinting.
  _slideAlongGrid(candidate) {
    if (!Number.isFinite(this.slideYaw)) return false;
    const c=Math.cos(this.slideYaw), s=Math.sin(this.slideYaw);
    const from=this.camera.position;
    const delta=candidate.clone().sub(from);
    const axes=[new THREE.Vector3(c,0,-s),new THREE.Vector3(s,0,c)];
    for (const axis of axes) axis.multiplyScalar(delta.dot(axis));
    axes.sort((a,b)=>b.lengthSq()-a.lengthSq());
    for (const move of axes) {
      if (move.lengthSq()<1e-14) continue;
      const next=from.clone().add(move);
      next.y=this.groundEyeAt(next);
      if (!this._collisionChecker(from,next)) continue;
      from.copy(next);
      this._velocity.projectOnVector(move);
      return true;
    }
    return false;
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

    // Resolve horizontal bounds first. Both walking and flight must respect
    // the surface under the candidate, even when moving uphill while descending.
    candidatePos.x = THREE.MathUtils.clamp(candidatePos.x, this.min.x, this.max.x);
    candidatePos.z = THREE.MathUtils.clamp(candidatePos.z, this.min.z, this.max.z);
    const minimumY = this.groundEyeAt(candidatePos);
    candidatePos.y = canFly ? THREE.MathUtils.clamp(candidatePos.y, minimumY, this.max.y) : minimumY;

    // Collision hook applies only while grounded. In elevation mode the player
    // is flying over the furniture/walls that the flat occupancy grid marks as
    // blocked, so the XZ collision is suspended; bounds still contain them.
    if (this._collisionChecker && !this.elevationMode) {
      const allowed = this._collisionChecker(this.camera.position, candidatePos);
      if (allowed) {
        this.camera.position.copy(candidatePos);
      } else if (!this._slideAlongGrid(candidatePos)) {
        this._velocity.set(0, 0, 0);
      }
    } else {
      this.camera.position.copy(candidatePos);
    }

    // Auto-ground: descending back to floor height re-enables walking/collision,
    // so you never need to remember to toggle Fly off to get collision back.
    if (this.elevationMode && this.keys.down && this.camera.position.y <= this.groundEyeAt(this.camera.position) + 1e-3) {
      this.setElevation(false);
    }
  }

  dispose() {
    document.removeEventListener('keydown', this._onKeyDown);
    document.removeEventListener('keyup', this._onKeyUp);
    this.controls.dispose();
  }
}
