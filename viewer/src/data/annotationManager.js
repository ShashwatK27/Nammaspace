/**
 * Annotation manager — merges original detection data with saved corrections.
 *
 * Acts as a single source of truth for the annotated object catalogue.
 * The original detection data is never mutated; corrections are stored
 * separately via the annotationStore.
 *
 * Emits events:
 *   annotation:updated  { object, sceneId }  — an annotation was saved
 *   annotation:reset    { objectId, sceneId } — a correction was cleared
 *   annotation:rejected { objectId, sceneId } — an object was rejected
 *   catalogue:replaced  { objects, sceneId }  — full catalogue was reloaded
 */

import { emit } from '../core/eventBus.js';
import { getCorrections, saveCorrection, clearCorrection } from './annotationStore.js';

let _sceneId = null;
let _storageId = null;
/** @type {Map<string, object>} original objects by ID */
let _originals = new Map();
/** @type {Map<string, object>} merged (original + corrections) objects by ID */
let _merged = new Map();

// ---------------------------------------------------------------------------
// Internal
// ---------------------------------------------------------------------------

function _isFiniteVec3(arr) {
  return Array.isArray(arr) && arr.length === 3
    && arr.every((v) => typeof v === 'number' && Number.isFinite(v));
}

/** Merge a single original with its correction, if any. */
function _merge(original, correction) {
  const result = {
    ...structuredClone(original),
    position: [...original.position],
    dimensions: original.dimensions ? { ...original.dimensions } : null,
    meta: original.meta ? { ...original.meta } : {},
    // Annotation fields
    _original: {
      name: original.name,
      position: [...original.position],
    },
    _reviewStatus: correction?.status ?? null,          // null | 'approved' | 'rejected'
    _hasCorrections: correction != null,
    _correctionTimestamp: correction?.updatedAt ?? null,
  };

  if (correction) {
    if (correction.name != null) result.name = correction.name;
    if (correction.position != null) {
      result.position = [...correction.position];
      if (result.aabb) for (const key of ['min','max']) result.aabb[key] = result.aabb[key].map((v,i)=>v+result.position[i]-original.position[i]);
    }
  }

  return result;
}

/** Rebuild the _merged map from _originals + stored corrections. */
function _rebuildMerged() {
  const corrections = _sceneId ? getCorrections(_storageId) : {};
  _merged.clear();
  for (const [id, original] of _originals) {
    _merged.set(id, _merge(original, corrections[id] || null));
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Load a new set of original detections.  Reapplies any saved corrections.
 * @param {string} sceneId
 * @param {Array} originals — the raw normalised catalogue
 */
export function loadAnnotations(sceneId, originals, { version = null } = {}) {
  _sceneId = sceneId;
  _storageId = version ? JSON.stringify([sceneId,version]) : sceneId;
  _originals.clear();
  for (const obj of originals) {
    _originals.set(obj.id, obj);
  }
  _rebuildMerged();
  emit('catalogue:replaced', { objects: getActiveObjects(), sceneId });
}

/**
 * Returns all objects that are NOT rejected.
 * Rejected objects are hidden from markers and explorer but their review
 * status is recoverable.
 */
export function getActiveObjects() {
  return [..._merged.values()].filter((o) => o._reviewStatus !== 'rejected');
}

/**
 * Returns ALL objects including rejected ones.
 */
export function getAllAnnotatedObjects() {
  return [..._merged.values()];
}

/**
 * Get a single annotated object by ID (including rejected).
 */
export function getAnnotatedObject(objectId) {
  return _merged.get(objectId) ?? null;
}

/**
 * Get the original (pre-correction) data for an object.
 */
export function getOriginalObject(objectId) {
  const orig = _originals.get(objectId);
  if (!orig) return null;
  return structuredClone(orig);
}

/**
 * Save a name correction.
 */
export function renamObject(objectId, newName) {
  if (!_sceneId || !_originals.has(objectId)) return false;
  if (typeof newName !== 'string' || !newName.trim()) return false;
  const ok = saveCorrection(_storageId, objectId, { name: newName.trim() });
  if (ok) {
    _rebuildMerged();
    emit('annotation:updated', { object: _merged.get(objectId), sceneId: _sceneId });
  }
  return ok;
}

/**
 * Save a position correction.
 */
export function correctPosition(objectId, newPosition) {
  if (!_sceneId || !_originals.has(objectId)) return false;
  if (!_isFiniteVec3(newPosition)) return false;
  const ok = saveCorrection(_storageId, objectId, { position: [...newPosition] });
  if (ok) {
    _rebuildMerged();
    emit('annotation:updated', { object: _merged.get(objectId), sceneId: _sceneId });
  }
  return ok;
}

/**
 * Approve an object detection.
 */
export function approveObject(objectId) {
  if (!_sceneId || !_originals.has(objectId)) return false;
  const ok = saveCorrection(_storageId, objectId, { status: 'approved' });
  if (ok) {
    _rebuildMerged();
    emit('annotation:updated', { object: _merged.get(objectId), sceneId: _sceneId });
  }
  return ok;
}

/**
 * Reject an object detection.  The object is hidden from active display
 * but its data is preserved for recovery.
 */
export function rejectObject(objectId) {
  if (!_sceneId || !_originals.has(objectId)) return false;
  const ok = saveCorrection(_storageId, objectId, { status: 'rejected' });
  if (ok) {
    _rebuildMerged();
    emit('annotation:rejected', { objectId, sceneId: _sceneId });
  }
  return ok;
}

/**
 * Reset an object's annotations to original values.
 */
export function resetAnnotation(objectId) {
  if (!_sceneId || !_originals.has(objectId)) return false;
  const ok = clearCorrection(_storageId, objectId);
  if (ok) {
    _rebuildMerged();
    emit('annotation:reset', { objectId, sceneId: _sceneId });
  }
  return ok;
}

/**
 * Get the current scene ID.
 */
export function getCurrentSceneId() {
  return _sceneId;
}
