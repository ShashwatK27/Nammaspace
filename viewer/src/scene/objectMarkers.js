/** Scene-root-local 3D object markers with raycast selection and safe replacement. */
import * as THREE from 'three';
import { on } from '../core/eventBus.js';
import { select, deselect, getSelected } from '../core/selectionManager.js';

const MARKER_RADIUS = 0.18;
const RING_RADIUS = 0.35;
const PULSE_SPEED = 2.5;
const sphereGeo = new THREE.SphereGeometry(MARKER_RADIUS, 24, 16);
const ringGeo = new THREE.RingGeometry(RING_RADIUS * 0.7, RING_RADIUS, 48);

export class ObjectMarkers {
  /**
   * @param {THREE.Group} sceneRoot - the *rendered scene root*, NOT a second scene
   * @param {THREE.Camera} camera
   * @param {HTMLCanvasElement} canvas
   * @param {Array} objects
   */
  constructor(sceneRoot, camera, canvas, objects = []) {
    this.camera = camera;
    this.canvas = canvas;
    this.raycaster = new THREE.Raycaster();
    this.group = new THREE.Group();
    this.group.name = 'object-markers';
    this.group.visible = false; // never show markers without an explicit user action
    this.markerMap = new Map();
    this.objectMap = new Map();

    this._ringMat = new THREE.MeshBasicMaterial({
      color: 0x3B82F6, transparent: true, opacity: 0.7,
      side: THREE.DoubleSide, depthTest: true,
    });
    this._ring = new THREE.Mesh(ringGeo, this._ringMat);
    this._ring.visible = false;
    this.group.add(this._ring);
    sceneRoot.add(this.group);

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
    this.objects = [...objects];
    for (const obj of objects) {
      const material = new THREE.MeshBasicMaterial({
        color: new THREE.Color(obj.color), transparent: true, opacity: 0.85, depthTest: true,
      });
      const marker = new THREE.Mesh(sphereGeo, material);
      marker.position.fromArray(obj.position);
      marker.name = `marker:${obj.id}`;
      marker.userData.objectId = obj.id;
      this.group.add(marker);
      this.markerMap.set(obj.id, marker);
      this.objectMap.set(marker.uuid, obj);
    }
    if (!objects.length) this.group.visible = false;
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
    marker.material.opacity = 1;
    marker.scale.setScalar(1.3);
  }

  _clearHighlight() {
    this._ring.visible = false;
    for (const marker of this.markerMap.values()) {
      marker.material.opacity = 0.85;
      marker.scale.setScalar(1);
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
      this._ring.scale.setScalar(1 + Math.sin(t * PULSE_SPEED) * 0.12);
      this._ringMat.opacity = 0.5 + Math.sin(t * PULSE_SPEED) * 0.2;
    }
    for (const [id, marker] of this.markerMap) {
      if (selected?.id === id) continue;
      marker.scale.setScalar(1 + Math.sin((t + marker.position.x * 0.3) * 1.2) * 0.04);
    }
  }

  dispose() {
    this.canvas.removeEventListener('click', this._onClick);
    this._offSelect();
    this._offDeselect();
    this.setObjects([]);
    this.group.parent?.remove(this.group);
    this._ringMat.dispose();
  }
}
