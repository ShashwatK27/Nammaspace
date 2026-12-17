/**
 * Scene-specific object catalogue loader.
 *
 * Only the explicitly designated asset-free placeholder-room may use sample
 * objects. Reconstructed scenes get objects ONLY when their scene.json points
 * to a real catalogue via assets.objects (a relative path such as objects.json).
 * Positions must already be in the rendered scene root's local coordinates.
 */
import { validAabb } from './objectGeometry.js';
import { assertObjectBinding, versionedAsset } from '../bundle/sceneContract.js';
import { getAllObjects } from './mockObjects.js';

const FALLBACK_COLOR = '#F3A84B';

export function allowsMockObjects(sceneId, config) {
  return sceneId === 'placeholder-room'
    && config?.id === 'placeholder-room'
    && !config?.assets?.mesh
    && !config?.assets?.splat
    && !config?.assets?.objects;
}

function finiteVector3(value) {
  const v = Array.isArray(value) ? value
    : value && typeof value === 'object' ? [value.x, value.y, value.z] : null;
  return v?.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x))
    ? [...v] : null;
}

function dimensionsFrom(raw) {
  if (raw == null) return null;
  const dims = Array.isArray(raw) ? { w: raw[0], h: raw[1], d: raw[2] }
    : { w: raw.w ?? raw.width, h: raw.h ?? raw.height, d: raw.d ?? raw.depth };
  if (![dims.w, dims.h, dims.d].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)) {
    return null;
  }
  return dims;
}

/** Accept an array or {objects:[...]}; drop invalid entries, never fabricate positions. */
export function normalizeObjectCatalogue(payload) {
  const entries = Array.isArray(payload) ? payload : payload?.objects;
  if (!Array.isArray(entries)) throw new Error('Object catalogue must be an array or { objects: [...] }');

  const seen = new Set();
  const result = [];
  for (const item of entries) {
    if (!item || typeof item !== 'object') continue;
    const id = item.id;
    const name = item.name ?? item.label;
    if (item.aabb != null && !validAabb(item.aabb)) continue;
    const aabb = validAabb(item.aabb) ? structuredClone(item.aabb) : null;
    const position = finiteVector3(item.position ?? item.centroid) ?? (aabb ? aabb.min.map((v,i)=>(v+aabb.max[i])/2) : null);
    if (typeof id !== 'string' || !id.trim() || seen.has(id)
      || typeof name !== 'string' || !name.trim() || !position) continue;
    seen.add(id);

    const dimensions = dimensionsFrom(item.dimensions ?? item.extents) ?? (aabb ? {w:aabb.max[0]-aabb.min[0],h:aabb.max[1]-aabb.min[1],d:aabb.max[2]-aabb.min[2]} : null);
    const confidence = typeof item.confidence === 'number'
      && Number.isFinite(item.confidence) && item.confidence >= 0 && item.confidence <= 1
      ? item.confidence : null;
    const color = typeof item.color === 'string' && /^#[\da-fA-F]{6}$/.test(item.color)
      ? item.color : FALLBACK_COLOR;
    const meta = {};
    if (item.meta && typeof item.meta === 'object' && !Array.isArray(item.meta)) {
      for (const [key, value] of Object.entries(item.meta)) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          meta[key] = String(value);
        }
      }
    }
    const aliases = Array.isArray(item.aliases) ? [...new Set(item.aliases.filter(v=>typeof v==='string' && v.trim()))] : [];
    const sourceFrames = Array.isArray(item.sourceFrames) ? item.sourceFrames.filter(v=>typeof v==='string' || Number.isInteger(v)) : [];
    result.push({ id, name, position, dimensions, ...(Number.isFinite(item.pickYaw)?{pickYaw:item.pickYaw}:{}), ...(aabb ? {aabb} : {}), aliases, sourceFrames, category: typeof item.category === 'string'
      && item.category.trim() ? item.category : 'Detected Objects', confidence, color, meta });
  }
  return result;
}

/** Reject absolute paths, URLs, query strings and path traversal. */
export function isSafeCataloguePath(path) {
  return typeof path === 'string' && path.length > 0 && !path.startsWith('/')
    && !path.includes('\\') && !path.includes('?') && !path.includes('#')
    && path.split('/').every((segment) => /^[a-zA-Z0-9_.-]+$/.test(segment)
      && segment !== '..' && segment !== '.')
    && !/^[a-z][a-z\d+.-]*:/i.test(path);
}

/**
 * @returns {Promise<{objects:Array,source:'mock'|'catalogue'|'none',error:string|null}>}
 * Fail closed: a missing or invalid file never falls back to development data.
 */
export async function loadSceneObjects({ sceneId, config, sceneUrl, fetchImpl = fetch }) {
  if (allowsMockObjects(sceneId, config)) {
    return { objects: getAllObjects(), source: 'mock', error: null };
  }

  const path = config?.assets?.objects;
  if (path == null || path === '') return { objects: [], source: 'none', error: null };
  if (!isSafeCataloguePath(path)) {
    return { objects: [], source: 'none', error: 'Invalid assets.objects path' };
  }

  const base = sceneUrl.slice(0, sceneUrl.lastIndexOf('/') + 1);
  try {
    const response = await fetchImpl(versionedAsset(base, path, config));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    if (config.sceneVersion || config.version) assertObjectBinding(sceneId,config,payload);
    const objects = normalizeObjectCatalogue(payload);
    if ((config.sceneVersion || config.version) && objects.length !== payload.objects?.length) throw new Error('Invalid or duplicate objects in versioned catalogue');
    return { objects, source: 'catalogue', error: null };
  } catch (error) {
    console.warn('[sceneObjects] Catalogue unavailable:', error);
    return { objects: [], source: 'none', error: `Could not load objects catalogue: ${error.message}` };
  }
}

/** Keep saved edits tied to the exact detected geometry as well as the scene export. */
export function catalogueRevision(config, objects) {
  const version=config.sceneVersion ?? config.version;
  return version ? JSON.stringify([version,objects.map(o=>({id:o.id,name:o.name,position:o.position,aabb:o.aabb??null,dimensions:o.dimensions??null}))]) : null;
}
