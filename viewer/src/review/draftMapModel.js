export const DRAFT_SCHEMA = 'nammaspace/navmap-draft@1';
export const MAX_DRAFT_CELLS = 65536;
export const DraftCell = Object.freeze({ UNKNOWN: 0, PROPOSED_FREE: 1, BLOCKED: 2 });

function vector(value, length) {
  return Array.isArray(value) && value.length === length && value.every(Number.isFinite);
}

export function draftSource(sceneId, config) {
  const bounds = config?.bounds;
  if (!sceneId || !vector(bounds?.min, 3) || !vector(bounds?.max, 3)
    || bounds.max.some((v, i) => v < bounds.min[i])
    || bounds.max[0] <= bounds.min[0] || bounds.max[2] <= bounds.min[2]) {
    throw new Error('A scene ID and finite X/Z scene bounds are required');
  }
  const calibrationStatus = config.calibration?.status ?? 'uncalibrated';
  const units = calibrationStatus === 'calibrated' && config.units === 'm' ? 'm' : 'scene-units';
  const description = {
    sceneId, declaredId: config.id ?? null, schema: config.schema ?? null,
    version: config.sceneVersion ?? config.version ?? null,
    units, declaredUnits: config.units ?? null, calibrationStatus, calibration: config.calibration ?? null,
    transform: config.transform ?? null, bounds,
    geometry: { splat: config.assets?.splat ?? null, mesh: config.assets?.mesh ?? null },
  };
  // This identifies the configuration, not the contents of the geometry files.
  return { sceneId, units, calibrationStatus, version: description.version,
    configurationKey: JSON.stringify(description), bounds: structuredClone(bounds) };
}

export function createDraft(source, cellSize) {
  if (!source?.configurationKey || !Number.isFinite(cellSize) || cellSize <= 0) throw new Error('Cell size must be positive');
  const width = Math.ceil((source.bounds.max[0] - source.bounds.min[0]) / cellSize);
  const height = Math.ceil((source.bounds.max[2] - source.bounds.min[2]) / cellSize);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width * height > MAX_DRAFT_CELLS) {
    throw new Error('Grid too large; increase cell size');
  }
  return {
    schema: DRAFT_SCHEMA, sceneId: source.sceneId, units: source.units,
    coordinateSpace: 'scene-root', source: structuredClone(source),
    origin: [source.bounds.min[0], source.bounds.min[2]], rotation: 0, cellSize,
    dimensions: { width, height },
    planeY: source.bounds.min[1],
    evidenceBand: [source.bounds.min[1], source.bounds.max[1]],
    cells: new Array(width * height).fill(DraftCell.UNKNOWN),
    review: { status: 'draft', approved: false, notes: '' },
    evidence: { type: 'rendered-geometry-samples', limitation: 'Appearance reference only; no floor-support or clearance certification' },
    updatedAt: new Date().toISOString(),
  };
}

export function importDraft(payload, source) {
  if (!payload || payload.schema !== DRAFT_SCHEMA || payload.sceneId !== source.sceneId
    || payload.source?.configurationKey !== source.configurationKey) {
    throw new Error('Draft belongs to another scene/configuration, or uses the wrong format');
  }
  if (payload.units !== source.units || payload.coordinateSpace !== 'scene-root' || payload.rotation !== 0
    || payload.source.units !== source.units || payload.source.calibrationStatus !== source.calibrationStatus
    || JSON.stringify(payload.source.bounds) !== JSON.stringify(source.bounds)) throw new Error('Draft units/frame do not match this scene');
  const expected = createDraft(source, payload.cellSize);
  if (!vector(payload.origin, 2) || payload.origin.some((v, i) => v !== expected.origin[i])
    || payload.dimensions?.width !== expected.dimensions.width || payload.dimensions?.height !== expected.dimensions.height
    || !Array.isArray(payload.cells) || payload.cells.length !== expected.cells.length
    || payload.cells.some(value => !Number.isInteger(value) || value < 0 || value > 2)) throw new Error('Invalid draft grid');
  if (!Number.isFinite(payload.planeY) || !vector(payload.evidenceBand, 2) || payload.evidenceBand[0] > payload.evidenceBand[1]) {
    throw new Error('Invalid review plane or evidence height band');
  }
  if (payload.review?.status !== 'draft' || payload.review.approved !== false || typeof payload.review.notes !== 'string') {
    throw new Error('Only unapproved drafts can be imported by this tool');
  }
  return { ...expected, planeY: payload.planeY, evidenceBand: [...payload.evidenceBand], cells: [...payload.cells],
    review: { status: 'draft', approved: false, notes: payload.review.notes.slice(0, 20000) },
    updatedAt: new Date().toISOString() };
}

export function worldToDraftCell(draft, x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const column = Math.floor((x - draft.origin[0]) / draft.cellSize);
  const row = Math.floor((z - draft.origin[1]) / draft.cellSize);
  return column >= 0 && row >= 0 && column < draft.dimensions.width && row < draft.dimensions.height ? [column, row] : null;
}

export function paintDraft(draft, column, row, state, brushSize = 1) {
  if (![0, 1, 2].includes(state) || ![1, 3, 5].includes(brushSize)
    || !Number.isInteger(column) || !Number.isInteger(row)) throw new Error('Invalid brush');
  if (column < 0 || row < 0 || column >= draft.dimensions.width || row >= draft.dimensions.height) return;
  const radius = (brushSize - 1) / 2;
  for (let y = Math.max(0, row - radius); y <= Math.min(draft.dimensions.height - 1, row + radius); y++) {
    for (let x = Math.max(0, column - radius); x <= Math.min(draft.dimensions.width - 1, column + radius); x++) draft.cells[y * draft.dimensions.width + x] = state;
  }
  draft.updatedAt = new Date().toISOString();
}

export function draftStats(draft) {
  const counts = [0, 0, 0];
  for (const value of draft.cells) counts[value]++;
  return { unknown: counts[0], proposedFree: counts[1], blocked: counts[2], total: draft.cells.length };
}
