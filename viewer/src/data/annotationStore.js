/**
 * Annotation persistence layer — localStorage-backed, versioned, scene-isolated.
 *
 * Keeps user corrections (renames, position edits, approve/reject) separate from
 * the original detection catalogue.  Every scene gets its own storage key so
 * Scene A's annotations never bleed into Scene B.
 *
 * Storage schema  (version 1):
 * ```json
 * {
 *   "v": 1,
 *   "sceneId": "placeholder-room",
 *   "corrections": {
 *     "<objectId>": {
 *       "name":     "Renamed Chair",        // null → no rename
 *       "position": [1.1, 2.2, 3.3],        // null → no position edit
 *       "status":   "approved"|"rejected"|null,
 *       "updatedAt": 1700000000000
 *     }
 *   }
 * }
 * ```
 *
 * Designed for future replacement with backend persistence — all reads/writes
 * go through the exported functions, never touch localStorage directly.
 */

const STORAGE_VERSION = 1;
const KEY_PREFIX = 'nammaspace:annotations:';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function _storageKey(sceneId) {
  return `${KEY_PREFIX}${sceneId}`;
}

/** Read and validate the stored blob for a scene. Returns null on any error. */
function _readRaw(sceneId) {
  try {
    const raw = localStorage.getItem(_storageKey(sceneId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.v !== STORAGE_VERSION) return null;        // version mismatch → discard
    if (parsed.sceneId !== sceneId) return null;           // cross-scene safety
    if (!parsed.corrections || typeof parsed.corrections !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Persist the full blob. */
function _writeRaw(sceneId, blob) {
  try {
    localStorage.setItem(_storageKey(sceneId), JSON.stringify(blob));
    return true;
  } catch {
    console.warn('[annotationStore] Failed to write localStorage');
    return false;
  }
}

function _ensureBlob(sceneId) {
  const existing = _readRaw(sceneId);
  if (existing) return existing;
  return { v: STORAGE_VERSION, sceneId, corrections: {} };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function _isFiniteVec3(arr) {
  return Array.isArray(arr) && arr.length === 3
    && arr.every((v) => typeof v === 'number' && Number.isFinite(v));
}

const VALID_STATUSES = new Set([null, 'approved', 'rejected']);

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Get all corrections for a scene.
 * @returns {Object<string,{name:string|null, position:number[]|null, status:string|null, updatedAt:number}>}
 */
export function getCorrections(sceneId) {
  const blob = _readRaw(sceneId);
  if (!blob) return {};
  // Deep-clone and validate each entry
  const result = {};
  for (const [id, correction] of Object.entries(blob.corrections)) {
    if (!correction || typeof correction !== 'object') continue;
    const c = {};
    c.name = typeof correction.name === 'string' && correction.name.trim()
      ? correction.name.trim() : null;
    c.position = _isFiniteVec3(correction.position) ? [...correction.position] : null;
    c.status = VALID_STATUSES.has(correction.status) ? correction.status : null;
    c.updatedAt = typeof correction.updatedAt === 'number' ? correction.updatedAt : Date.now();
    // Only include if there's something meaningful
    if (c.name != null || c.position != null || c.status != null) {
      result[id] = c;
    }
  }
  return result;
}

/**
 * Get the correction for a single object in a scene, or null.
 */
export function getCorrection(sceneId, objectId) {
  return getCorrections(sceneId)[objectId] ?? null;
}

/**
 * Save a correction for a single object.  Merges with existing corrections.
 * @param {string} sceneId
 * @param {string} objectId
 * @param {{name?:string|null, position?:number[]|null, status?:string|null}} patch
 * @returns {boolean} true on success
 */
export function saveCorrection(sceneId, objectId, patch) {
  if (typeof sceneId !== 'string' || !sceneId.trim()) return false;
  if (typeof objectId !== 'string' || !objectId.trim()) return false;
  if (!patch || typeof patch !== 'object') return false;

  const blob = _ensureBlob(sceneId);
  const existing = blob.corrections[objectId] || {};

  if ('name' in patch) {
    existing.name = typeof patch.name === 'string' && patch.name.trim()
      ? patch.name.trim() : null;
  }
  if ('position' in patch) {
    if (patch.position != null && !_isFiniteVec3(patch.position)) return false;
    existing.position = patch.position ? [...patch.position] : null;
  }
  if ('status' in patch) {
    if (!VALID_STATUSES.has(patch.status)) return false;
    existing.status = patch.status;
  }

  existing.updatedAt = Date.now();

  // If the correction is now completely empty, remove it
  if (existing.name == null && existing.position == null && existing.status == null) {
    delete blob.corrections[objectId];
  } else {
    blob.corrections[objectId] = existing;
  }

  return _writeRaw(sceneId, blob);
}

/**
 * Remove a single object's correction (reset to original).
 */
export function clearCorrection(sceneId, objectId) {
  const blob = _ensureBlob(sceneId);
  delete blob.corrections[objectId];
  return _writeRaw(sceneId, blob);
}

/**
 * Remove all corrections for a scene.
 */
export function clearAllCorrections(sceneId) {
  try {
    localStorage.removeItem(_storageKey(sceneId));
    return true;
  } catch {
    return false;
  }
}

/**
 * Check whether any corrections exist for a scene.
 */
export function hasCorrections(sceneId) {
  return Object.keys(getCorrections(sceneId)).length > 0;
}
