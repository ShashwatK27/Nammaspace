import { draftSource } from '../review/draftMapModel.js';

export function sceneVersion(config) {
  const version = config?.sceneVersion ?? config?.version;
  if (typeof version !== 'string' || !version.trim()) throw new Error('A nonempty sceneVersion is required; re-export/import this scene first');
  return version;
}
export function assertMetricScene(config) {
  if (config?.calibration?.status !== 'calibrated') throw new Error('Metric calibration pending');
  if (config.units !== 'm' || config.metricScale !== 1) throw new Error('Calibrated coordinates must already be metres with metricScale:1; never scale downstream');
  const c = config.calibration;
  if (!Number.isFinite(c.scaleFactorApplied) || c.scaleFactorApplied <= 0
    || typeof c.method !== 'string' || !c.method.trim()
    || c.reference == null || (typeof c.reference === 'string' && !c.reference.trim())
    || (typeof c.reference === 'object' && Object.keys(c.reference).length === 0)
    || typeof c.date !== 'string' || !Number.isFinite(Date.parse(c.date))) throw new Error('Calibration needs method, measured reference, positive scaleFactorApplied and date');
}
export function assertMapBinding(sceneId, config, map) {
  assertMetricScene(config);
  if (config.schema !== 'nammaspace/scene@3' || config.coordinateSystem !== 'y-up' || config.id !== sceneId) throw new Error('Real navigation needs a schema @3 Y-up scene with a matching ID');
  const source = draftSource(sceneId, config);
  if (map.sceneId !== sceneId || map.coordinateSpace !== 'scene-root' || map.units !== 'm' || map.scaleVerified !== true) throw new Error('Navigation map scene/frame/units mismatch');
  if (map.sceneVersion !== sceneVersion(config) || map.source?.configurationKey !== source.configurationKey) throw new Error('Navigation map belongs to another scene version/configuration; review this export again');
  if (!['floorReviewed', 'clearanceReviewed', 'alignmentReviewed'].every(k => map.verification?.[k] === true)) throw new Error('Navigation review must cover floor support, body clearance and alignment');
  if (!Number.isFinite(map.playerRadius) || map.playerRadius <= 0) throw new Error('Real navigation needs a positive player radius');
  if (config.player?.radius !== map.playerRadius) throw new Error('Scene and map player radii disagree');
  const height = config.player?.heightAboveFloor;
  if (!Number.isFinite(height) || height <= 0 || height > map.yRange?.[1] - map.floorY) throw new Error('Invalid heightAboveFloor for reviewed body slab');
  if (!Number.isFinite(config.player.eyeHeight) || Math.abs(config.player.eyeHeight-(map.floorY+height))>1e-6) throw new Error('player.eyeHeight is absolute Y and must match floorY + heightAboveFloor');
  if (!Number.isFinite(config.player.walkSpeed) || config.player.walkSpeed<=0) throw new Error('Positive walkSpeed in metres per second required');
  if (Math.abs(config.spawn?.position?.[1] - (map.floorY + height)) > 1e-6) throw new Error('Spawn eye Y must equal floorY + heightAboveFloor');
}
export function assertObjectBinding(sceneId, config, payload) {
  if (payload?.schema !== 'nammaspace/objects@1' || payload.sceneId !== sceneId
    || payload.sceneVersion !== sceneVersion(config) || payload.coordinateSpace !== 'scene-root'
    || payload.units !== (config.units === 'm' && config.calibration?.status === 'calibrated' ? 'm' : 'scene-units')) {
    throw new Error('Object catalogue scene version/frame/units mismatch; convert objects for this export');
  }
}
export function versionedAsset(base, path, config) {
  const version = config.sceneVersion ?? config.version;
  return base + path + (version ? `?v=${encodeURIComponent(version)}` : '');
}

// Opt in only for this particular unscaled auditorium reconstruction.
export function isPlatformPreview(id, scene) {
  return id === 'platform' && scene.id === id && scene.schema === 'nammaspace/scene@3'
    && scene.coordinateSystem === 'y-up' && scene.sceneVersion === 'platform-walk-v7'
    && scene.navigation?.preview === true && scene.calibration?.status === 'uncalibrated'
    && scene.units === 'arbitrary' && scene.metricScale === null;
}

export function assertPreviewBinding(id, scene, map) {
  if (!isPlatformPreview(id, scene) || map.sceneId !== id || map.sceneVersion !== scene.sceneVersion
    || map.coordinateSpace !== 'scene-root' || map.units !== 'scene-units' || map.scaleVerified !== false
    || map.preview !== true || map.source?.configurationKey !== draftSource(id, scene).configurationKey
    || map.playerRadius !== scene.player?.radius || !(map.playerRadius > 0)
    || scene.player.eyeHeight !== scene.spawn.position[1]
    || Math.abs(map.floorY + scene.player.heightAboveFloor - scene.player.eyeHeight) > 1e-6)
    throw new Error('Auditorium preview map does not match this export');
}
