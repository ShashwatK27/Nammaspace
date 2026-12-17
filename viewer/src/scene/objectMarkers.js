/** Scene-root-local 3D object markers with raycast selection and safe replacement. */
import * as THREE from 'three';
import { on } from '../core/eventBus.js';
import { select, deselect, getSelected } from '../core/selectionManager.js';

const MARKER_RADIUS = 0.18;
const RING_RADIUS = 0.35;
const PULSE_SPEED = 2.5;
const sphereGeo = new THREE.SphereGeometry(MARKER_RADIUS, 24, 16);
const ringGeo = new THREE.RingGeometry(RING_RADIUS * 0.7, RING_RADIUS, 48);
const SCREEN_CENTER = new THREE.Vector2(0, 0);
const PICK_FALLBACK = 0.5; // half-extent for objects lacking an aabb/dimensions

export class ObjectMarkers {
  /**
   * @param {THREE.Group} sceneRoot - the *rendered scene root*, NOT a second scene
   * @param {THREE.Camera} camera
   * @param {HTMLCanvasElement} canvas
   * @param {Array} objects
   */
  constructor(sceneRoot, camera, canvas, objects = [], markerScale = 1) {
    this.markerScale = markerScale;
    this.camera = camera;
    this.canvas = canvas;
    this.raycaster = new THREE.Raycaster();
    this.group = new THREE.Group();
    this.group.name = 'object-markers';
    this.group.visible = false; // never show markers without an explicit user action
    this.markerMap = new Map();
    this.objectMap = new Map();

    this._ringMat = new THREE.MeshBasicMaterial({
      color: 0xB9694E, transparent: true, opacity: 0.85,
      side: THREE.DoubleSide, depthTest: true,
    });
    this._ring = new THREE.Mesh(ringGeo, this._ringMat);
    this._ring.visible = false;
    this.group.add(this._ring);
    sceneRoot.add(this.group);

    // Invisible pick volumes (full object footprints) used for look-at
    // identification. Always present and pickable, independent of whether the
    // visible markers are toggled on. material.visible=false keeps them
    // unrendered while the meshes stay raycast-able.
    this.pickGroup = new THREE.Group();
    this.pickGroup.name = 'object-pick-volumes';
    sceneRoot.add(this.pickGroup);
    // DoubleSide so look-at still identifies an object when you are close to or
    // inside its footprint (the ray would otherwise miss the outward faces).
    this._pickMat = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
    this.pickMeshes = [];
    this.lastLookAt = null;

    this._onClick = this._handleClick.bind(this);
    canvas.addEventListener('click', this._onClick);
    this._offSelect = on('object:select', ({ object }) => this._highlightMarker(object.id));
    this._offDeselect = on('object:deselect', () => this._clearHighlight());
    this._clock = new THREE.Clock();
    this.setObjects(objects);
  }

  /** Release previous marker meshes and their per-object materials, then rebuild. */
  setObjects(objects) {
    this._clearHighlight();
    for (const marker of this.markerMap.values()) {
      this.group.remove(marker);
      marker.material.dispose();
    }
    this.markerMap.clear();
    this.objectMap.clear();
    // Rebuild pick volumes.
    for (const mesh of this.pickMeshes) { this.pickGroup.remove(mesh); mesh.geometry.dispose(); }
    this.pickMeshes = [];
    this.lastLookAt = null;
    this.objects = [...objects];
    for (const obj of objects) {
      const material = new THREE.MeshBasicMaterial({
        color: new THREE.Color(obj.color), transparent: true, opacity: 0.85, depthTest: true,
      });
      const marker = new THREE.Mesh(sphereGeo, material);
      const box = this._pickBox(obj);
      // Every rotation of the billboard ring must fit through the narrowest
      // dimension, including the pulse peak. Keep separate limits for the dot.
      const limit = Math.min(...box.size) * .45;
      const scale = Math.min(this.markerScale,limit / (MARKER_RADIUS * 1.3));
      marker.userData.baseScale = scale;
      marker.userData.ringScale = Math.min(this.markerScale,limit / (RING_RADIUS * 1.12));
      marker.scale.setScalar(scale);
      marker.position.fromArray(box.center);
      marker.name = `marker:${obj.id}`;
      marker.userData.objectId = obj.id;
      this.group.add(marker);
      this.markerMap.set(obj.id, marker);
      this.objectMap.set(marker.uuid, obj);

      // Pick volume: the object's real footprint when known, else a small cube.
      const pick = new THREE.Mesh(new THREE.BoxGeometry(box.size[0], box.size[1], box.size[2]), this._pickMat);
      // Inset the crosshair hit zone slightly to avoid false edge labels.
      if (Number.isFinite(obj.pickYaw)) pick.scale.setScalar(.92);
      pick.position.fromArray(box.center);
      pick.rotation.y = obj.pickYaw ?? 0;
      pick.name = `pick:${obj.id}`;
      pick.userData.object = obj;
      this.pickGroup.add(pick);
      this.pickMeshes.push(pick);
    }
    if (!objects.length) this.group.visible = false;
  }

  _pickBox(obj) {
    if (obj.aabb && Array.isArray(obj.aabb.min) && Array.isArray(obj.aabb.max)) {
      const { min, max } = obj.aabb;
      return {
        center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
        size: max.map((value,i)=>value-min[i]),
      };
    }
    const d = obj.dimensions;
    if (d && [d.w, d.h, d.d].every((v) => Number.isFinite(v) && v > 0)) {
      return { center: [...obj.position], size: [d.w, d.h, d.d] };
    }
    return { center: [...obj.position], size: [PICK_FALLBACK * 2, PICK_FALLBACK * 2, PICK_FALLBACK * 2] };
  }

  /**
   * Nearest object whose footprint the view centre points at, or null.
   * Works regardless of marker visibility (uses the always-on pick volumes).
   * @returns {{object:object, distance:number}|null}
   */
  objectAtScreenCenter(camera, maxDistance = Infinity) {
    if (!this.pickMeshes.length) { this.lastLookAt = null; return null; }
    // HUD updates run before rendering, so use this frame's camera transform.
    camera.updateWorldMatrix(true,false);
    this.pickGroup.updateWorldMatrix(true,true);
    this.raycaster.setFromCamera(SCREEN_CENTER, camera);
    const hits = this.raycaster.intersectObjects(this.pickMeshes, false);
    for (const hit of hits) {
      const object = hit.object.userData.object;
      if (object && hit.distance <= maxDistance) {
        this.lastLookAt = { object, distance: hit.distance };
        return this.lastLookAt;
      }
    }
    this.lastLookAt = null;
    return null;
  }

  setVisible(visible) { this.group.visible = Boolean(visible && this.markerMap.size); }

  _handleClick(e) {
    if (e.defaultPrevented || (e.button!==undefined && e.button!==0) || document.pointerLockElement || !this.group.visible) return;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const mouse = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(mouse, this.camera);
    const hits = this.raycaster.intersectObjects([...this.markerMap.values()], false);
    for (const hit of hits) {
      const obj = this.objectMap.get(hit.object.uuid);
      if (obj) { e.preventDefault(); select(obj); return; }
    }
    deselect();
  }

  _highlightMarker(objectId) {
    // Clear the previous marker before applying the new selection.
    this._clearHighlight();
    const marker = this.markerMap.get(objectId);
    if (!marker) return;
    this._ring.visible = true;
    this._ring.position.copy(marker.position);
    this._ring.userData.baseScale = marker.userData.ringScale;
    this._ring.scale.setScalar(marker.userData.ringScale);
    marker.material.opacity = 1;
    marker.scale.setScalar(1.3 * marker.userData.baseScale);
  }

  _clearHighlight() {
    this._ring.visible = false;
    for (const marker of this.markerMap.values()) {
      marker.material.opacity = 0.85;
      marker.scale.setScalar(marker.userData.baseScale);
    }
  }

  update() {
    if (!this.group.visible) return;
    const t = this._clock.getElapsedTime();
    const selected = getSelected();
    if (this._ring.visible) {
      // The ring is parented to the scene root, so convert camera world position.
      const cameraLocal = this.group.worldToLocal(this.camera.getWorldPosition(new THREE.Vector3()));
      this._ring.lookAt(cameraLocal);
      this._ring.scale.setScalar(this._ring.userData.baseScale * (1 + Math.sin(t * PULSE_SPEED) * 0.12));
      this._ringMat.opacity = 0.5 + Math.sin(t * PULSE_SPEED) * 0.2;
    }
    for (const [id, marker] of this.markerMap) {
      if (selected?.id === id) continue;
      marker.scale.setScalar(marker.userData.baseScale * (1 + Math.sin((t + marker.position.x * 0.3) * 1.2) * 0.04));
    }
  }

  dispose() {
    this.canvas.removeEventListener('click', this._onClick);
    this._offSelect();
    this._offDeselect();
    this.setObjects([]);
    this.group.parent?.remove(this.group);
    this.pickGroup.parent?.remove(this.pickGroup);
    this._pickMat.dispose();
    this._ringMat.dispose();
  }
}
