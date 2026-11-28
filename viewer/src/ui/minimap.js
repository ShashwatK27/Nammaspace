/**
 * Minimap — floating spatial panel showing camera position, heading,
 * active navigation route, and verified floor/walkability maps when available.
 *
 * DATA INTEGRITY POLICY:
 *   This component does NOT fabricate floor plans, walkable areas, obstacles,
 *   or metric measurements. When no verified map data is loaded for the active
 *   scene, it displays "Floor map unavailable" while preserving the position
 *   and heading indicator (plus any valid active route).
 */

import * as THREE from 'three';
import { on, emit } from '../core/eventBus.js';
import { isValidWaypoints } from '../navigation/navigationAdapter.js';
import {
  CellState,
  validateMapData,
  getFloorFrame,
  sceneToMap,
  mapToScene,
} from '../navigation/mapContract.js';

const COMPACT_SIZE = 160;
const EXPANDED_SIZE = 272;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4.0;
const ZOOM_STEP = 0.5;

let _container = null;
let _canvas = null;
let _ctx = null;
let _coordsEl = null;
let _statusEl = null;
let _floorSelectEl = null;
let _expandBtn = null;
let _zoomLabelEl = null;

let _camera = null;
let _sceneConfig = null;
let _sceneRoot = null;
let _sceneId = null;

let _open = false;
let _expanded = false;
let _zoom = 1.0;
let _mapSize = COMPACT_SIZE;

let _mapData = null;       // Validated map contract payload or null
let _mapError = null;      // Error string if map load/validation failed
let _selectedFloorId = 'auto';
let _activeRoute = null;

// Cached offscreen renderings for occupancy grids / loaded images (keyed by floor.id)
const _floorCache = new Map();

// Scratch vectors & dirty-check state (zero per-frame allocations)
const _forwardVec = new THREE.Vector3();
const _rootQuaternion = new THREE.Quaternion();
const _localPosVec = new THREE.Vector3();
let _dirty = true;
let _lastX = NaN;
let _lastY = NaN;
let _lastZ = NaN;
let _lastHeading = NaN;

/**
 * Pure helper for projecting a scene-root XZ point into canvas pixel coordinates,
 * preserving aspect ratio and applying zoom. Exported for unit testing.
 */
export function projectPointToCanvas(sceneX, sceneZ, {
  floorFrame = null,
  bounds = null,
  canvasSize = COMPACT_SIZE,
  zoom = 1.0,
  focusScenePos = null,
} = {}) {
  const pad = canvasSize * 0.06;
  const drawSize = canvasSize - pad * 2;

  let u = 0.5;
  let v = 0.5;
  let focusU = 0.5;
  let focusV = 0.5;

  if (floorFrame) {
    const mapped = sceneToMap(sceneX, sceneZ, floorFrame);
    // Preserve aspect ratio using max dimension
    const maxW = Math.max(floorFrame.worldWidth, floorFrame.worldHeight) || 1;
    const offsetU = (maxW - floorFrame.worldWidth) / (2 * maxW);
    const offsetV = (maxW - floorFrame.worldHeight) / (2 * maxW);
    u = offsetU + mapped.u * (floorFrame.worldWidth / maxW);
    v = offsetV + mapped.v * (floorFrame.worldHeight / maxW);

    if (focusScenePos && zoom > 1.0) {
      const fMapped = sceneToMap(focusScenePos[0], focusScenePos[1], floorFrame);
      focusU = offsetU + fMapped.u * (floorFrame.worldWidth / maxW);
      focusV = offsetV + fMapped.v * (floorFrame.worldHeight / maxW);
    }
  } else if (bounds) {
    const spanX = bounds.max[0] - bounds.min[0];
    const spanZ = bounds.max[2] - bounds.min[2];
    const maxSpan = Math.max(spanX, spanZ) || 1;
    const padX = (maxSpan - spanX) * 0.5;
    const padZ = (maxSpan - spanZ) * 0.5;
    u = (sceneX - bounds.min[0] + padX) / maxSpan;
    v = (sceneZ - bounds.min[2] + padZ) / maxSpan;

    if (focusScenePos && zoom > 1.0) {
      focusU = (focusScenePos[0] - bounds.min[0] + padX) / maxSpan;
      focusV = (focusScenePos[1] - bounds.min[2] + padZ) / maxSpan;
    }
  }

  // Apply zoom around focus point (or center when zoom <= 1)
  const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
  const zu = (u - focusU) * z + 0.5;
  const zv = (v - focusV) * z + 0.5;

  return {
    x: pad + zu * drawSize,
    y: pad + zv * drawSize,
    u: zu,
    v: zv,
  };
}

export function createMinimap(camera, sceneConfig, { sceneRoot = null, sceneId = null } = {}) {
  _camera = camera;
  _sceneConfig = sceneConfig;
  _sceneRoot = sceneRoot;
  _sceneId = sceneId ?? sceneConfig?.id ?? null;
  _mapData = null;
  _mapError = null;
  _selectedFloorId = 'auto';
  _activeRoute = null;
  _zoom = 1.0;
  _expanded = false;
  _mapSize = COMPACT_SIZE;
  _floorCache.clear();
  _dirty = true;

  if (_container) {
    _container.remove();
  }

  _container = document.createElement('div');
  _container.id = 'minimap';
  _container.classList.add('closed');
  _container.innerHTML = `
    <div class="mm-header">
      <span class="mm-title">Minimap</span>
      <div class="mm-header-actions">
        <select class="mm-floor-select" id="mm-floor-select" title="Select floor" aria-label="Select floor" style="display:none"></select>
        <button type="button" class="mm-icon-btn" id="mm-expand" title="Expand minimap" aria-label="Expand minimap">⤢</button>
      </div>
    </div>
    <div class="mm-canvas-wrap">
      <canvas class="mm-canvas" id="mm-canvas" width="${COMPACT_SIZE}" height="${COMPACT_SIZE}"></canvas>
      <div class="mm-zoom-bar">
        <button type="button" class="mm-zoom-btn" id="mm-zoom-out" title="Zoom out" aria-label="Zoom out">−</button>
        <span class="mm-zoom-label" id="mm-zoom-label">1×</span>
        <button type="button" class="mm-zoom-btn" id="mm-zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
      </div>
    </div>
    <div class="mm-status" id="mm-status">Floor map unavailable</div>
    <div class="mm-coords" id="mm-coords">—</div>
  `;
  document.body.appendChild(_container);

  _canvas = document.getElementById('mm-canvas');
  _ctx = _canvas.getContext('2d');
  _coordsEl = document.getElementById('mm-coords');
  _statusEl = document.getElementById('mm-status');
  _floorSelectEl = document.getElementById('mm-floor-select');
  _expandBtn = document.getElementById('mm-expand');
  _zoomLabelEl = document.getElementById('mm-zoom-label');

  _expandBtn.addEventListener('click', () => setMinimapExpanded(!_expanded));
  document.getElementById('mm-zoom-in').addEventListener('click', () => setMinimapZoom(_zoom + ZOOM_STEP));
  document.getElementById('mm-zoom-out').addEventListener('click', () => setMinimapZoom(_zoom - ZOOM_STEP));
  _zoomLabelEl.addEventListener('click', () => setMinimapZoom(1.0));

  _floorSelectEl.addEventListener('change', (e) => {
    _selectedFloorId = e.target.value;
    _dirty = true;
  });

  on('navigation:route-found', (route) => {
    _activeRoute = route;
    _dirty = true;
  });
  on('navigation:route-cleared', () => {
    _activeRoute = null;
    _dirty = true;
  });

  _syncStatusUI();
  return _container;
}

/** Toggle minimap open/closed */
export function toggleMinimap() {
  if (_open) closeMinimap();
  else openMinimap();
}

export function openMinimap() {
  if (_open) return;
  _open = true;
  _dirty = true;
  _container?.classList.remove('closed');
  emit('minimap:open', {});
}

export function closeMinimap() {
  if (!_open) return;
  _open = false;
  _container?.classList.add('closed');
  emit('minimap:close', {});
}

export function isMinimapOpen() { return _open; }

export function setMinimapExpanded(expanded) {
  _expanded = Boolean(expanded);
  _mapSize = _expanded ? EXPANDED_SIZE : COMPACT_SIZE;
  _container?.classList.toggle('expanded', _expanded);
  if (_canvas) {
    _canvas.width = _mapSize;
    _canvas.height = _mapSize;
  }
  if (_expandBtn) {
    _expandBtn.textContent = _expanded ? '⤡' : '⤢';
    _expandBtn.title = _expanded ? 'Collapse minimap' : 'Expand minimap';
  }
  _dirty = true;
}

export function isMinimapExpanded() { return _expanded; }

export function setMinimapZoom(zoom) {
  const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(zoom * 10) / 10));
  if (clamped === _zoom) return;
  _zoom = clamped;
  if (_zoomLabelEl) _zoomLabelEl.textContent = `${_zoom}×`;
  _dirty = true;
}

export function getMinimapZoom() { return _zoom; }

/**
 * Wire in verified floor/walkability map data when available.
 * Validates strictly against the navigation-map contract and active sceneId.
 * Returns { valid, error }.
 */
export function setMapData(data, expectedSceneId = _sceneId) {
  _floorCache.clear();
  _selectedFloorId = 'auto';

  if (data == null) {
    _mapData = null;
    _mapError = null;
    _dirty = true;
    _syncStatusUI();
    return { valid: true };
  }

  const check = validateMapData(data, expectedSceneId);
  if (!check.valid) {
    _mapData = null;
    _mapError = check.error || 'Invalid map data';
    _dirty = true;
    _syncStatusUI();
    return { valid: false, error: _mapError };
  }

  _mapData = check.data;
  _mapError = null;

  // Pre-build cached offscreen representations for each floor
  for (const floor of _mapData.floors) {
    if (floor.occupancyGrid) {
      _floorCache.set(floor.id, { type: 'canvas', source: _buildOccupancyCanvas(floor.occupancyGrid) });
    } else if (floor.imageUrl && typeof Image !== 'undefined') {
      const img = new Image();
      const entry = { type: 'image', source: img, ready: false };
      img.onload = () => {
        entry.ready = true;
        _dirty = true;
      };
      img.onerror = () => {
        _mapError = `Failed to load floor map (${floor.label})`;
        _dirty = true;
        _syncStatusUI();
      };
      img.src = floor.imageUrl;
      _floorCache.set(floor.id, entry);
    }
  }

  _dirty = true;
  _syncStatusUI();
  return { valid: true };
}

export function getMapState() {
  return {
    hasMapData: _mapData !== null,
    hasActiveRoute: _activeRoute !== null,
    error: _mapError,
    floors: _mapData?.floors?.map((f) => ({ id: f.id, label: f.label })) ?? [],
    selectedFloorId: _selectedFloorId,
    zoom: _zoom,
    expanded: _expanded,
  };
}

function _buildOccupancyCanvas(grid) {
  if (typeof document === 'undefined') return null;
  const off = document.createElement('canvas');
  off.width = grid.width;
  off.height = grid.height;
  const octx = off.getContext('2d');
  const imgData = octx.createImageData(grid.width, grid.height);
  const px = imgData.data;

  for (let i = 0; i < grid.data.length; i++) {
    const cell = grid.data[i];
    const off4 = i * 4;
    if (cell === CellState.WALKABLE) {
      // Subtle cobalt/slate walkable region
      px[off4] = 43; px[off4 + 1] = 63; px[off4 + 2] = 94; px[off4 + 3] = 220;
    } else if (cell === CellState.BLOCKED) {
      // Muted coral/slate obstacle region
      px[off4] = 224; px[off4 + 1] = 108; px[off4 + 2] = 108; px[off4 + 3] = 150;
    } else {
      // Unknown is blocked by navigation and shown in amber.
      px[off4] = 231; px[off4 + 1] = 180; px[off4 + 2] = 90; px[off4 + 3] = 200;
    }
  }
  octx.putImageData(imgData, 0, 0);
  return off;
}

function _syncStatusUI() {
  if (_floorSelectEl) {
    _floorSelectEl.replaceChildren();
    if (_mapData && _mapData.floors.length > 0) {
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = 'Auto floor';
      _floorSelectEl.appendChild(autoOpt);
      for (const f of _mapData.floors) {
        const opt = document.createElement('option');
        opt.value = f.id;
        opt.textContent = f.label;
        _floorSelectEl.appendChild(opt);
      }
      _floorSelectEl.value = _selectedFloorId;
      _floorSelectEl.style.display = 'inline-block';
    } else {
      _floorSelectEl.style.display = 'none';
    }
  }

  if (_statusEl) {
    if (_mapError) {
      _statusEl.textContent = _mapError;
      _statusEl.className = 'mm-status mm-status-error';
    } else if (_mapData) {
      const unitNote = _mapData.unitScale?.verified ? 'm' : 'units';
      const activeFloor = _resolveActiveFloor(_localPosVec.y);
      _statusEl.textContent = activeFloor
        ? `${activeFloor.label} (${unitNote})`
        : `Floor map (${unitNote})`;
      _statusEl.className = 'mm-status mm-status-ready';
    } else {
      _statusEl.textContent = 'Floor map unavailable';
      _statusEl.className = 'mm-status mm-status-unavailable';
    }
  }
}

function _resolveActiveFloor(sceneY) {
  if (!_mapData || !_mapData.floors.length) return null;
  if (_selectedFloorId !== 'auto') {
    return _mapData.floors.find((f) => f.id === _selectedFloorId) ?? _mapData.floors[0];
  }
  return _mapData.floors.find((f) => sceneY >= f.yRange[0] && sceneY <= f.yRange[1])
    ?? _mapData.floors[0];
}

/**
 * Call each frame. Redraws only when open AND state (camera pos/heading, route,
 * zoom, floor, or map data) has changed.
 */
export function updateMinimap() {
  if (!_open || !_ctx || !_camera) return;

  // Compute scene-root local position (matches objects & routes) without allocating
  _camera.getWorldPosition(_localPosVec);
  if (_sceneRoot) _sceneRoot.worldToLocal(_localPosVec);

  _camera.getWorldDirection(_forwardVec);
  if (_sceneRoot) _forwardVec.applyQuaternion(_sceneRoot.getWorldQuaternion(_rootQuaternion).invert());
  let heading = Math.atan2(_forwardVec.x, _forwardVec.z);

  // Dirty check: skip expensive 2D canvas & DOM updates if stationary
  const moved = Math.abs(_localPosVec.x - _lastX) > 1e-4
    || Math.abs(_localPosVec.y - _lastY) > 1e-4
    || Math.abs(_localPosVec.z - _lastZ) > 1e-4
    || Math.abs(heading - _lastHeading) > 1e-3;

  if (!_dirty && !moved) return;

  _lastX = _localPosVec.x;
  _lastY = _localPosVec.y;
  _lastZ = _localPosVec.z;
  _lastHeading = heading;
  _dirty = false;

  const ctx = _ctx;
  const w = _mapSize;
  const h = _mapSize;

  ctx.clearRect(0, 0, w, h);

  // Neutral background
  ctx.fillStyle = '#141C28';
  ctx.fillRect(0, 0, w, h);

  // Subtle neutral grid
  ctx.strokeStyle = '#1E2A3A';
  ctx.lineWidth = 0.5;
  const gridStep = 20;
  for (let x = 0; x <= w; x += gridStep) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = 0; y <= h; y += gridStep) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  const activeFloor = _resolveActiveFloor(_localPosVec.y);
  const floorFrame = activeFloor ? getFloorFrame(activeFloor) : null;
  if (floorFrame) heading += floorFrame.rotation;
  const bounds = _sceneConfig?.bounds ?? null;
  const focusPos = _zoom > 1.0 ? [_localPosVec.x, _localPosVec.z] : null;
  const projOpts = {
    floorFrame,
    bounds,
    canvasSize: w,
    zoom: _zoom,
    focusScenePos: focusPos,
  };

  // Draw verified floor geometry / occupancy grid if available
  if (activeFloor && floorFrame) {
    const cached = _floorCache.get(activeFloor.id);
    if (cached && (cached.type === 'canvas' || cached.ready) && cached.source) {
      const topLeft = projectPointToCanvas(
        floorFrame.origin[0],
        floorFrame.origin[1],
        projOpts
      );
      const farCorner = mapToScene(1, 1, floorFrame);
      const bottomRight = projectPointToCanvas(farCorner[0], farCorner[1], projOpts);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        cached.source,
        topLeft.x,
        topLeft.y,
        bottomRight.x - topLeft.x,
        bottomRight.y - topLeft.y
      );
      ctx.restore();
    }
  } else if (bounds) {
    // Draw scene bounds outline only (no fabricated rooms)
    const tl = projectPointToCanvas(bounds.min[0], bounds.min[2], projOpts);
    const br = projectPointToCanvas(bounds.max[0], bounds.max[2], projOpts);
    ctx.strokeStyle = '#2A3648';
    ctx.lineWidth = 1;
    ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  }

  // Draw active navigation route overlay if valid
  if (_activeRoute && isValidWaypoints(_activeRoute.waypoints)) {
    const wps = _activeRoute.waypoints;
    ctx.save();
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (let i = 0; i < wps.length; i++) {
      const p = projectPointToCanvas(wps[i][0], wps[i][2], projOpts);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.restore();

    // Start indicator (cobalt ring)
    const startPt = projectPointToCanvas(wps[0][0], wps[0][2], projOpts);
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(startPt.x, startPt.y, 4, 0, Math.PI * 2);
    ctx.stroke();

    // Destination indicator (amber dot)
    const lastWp = wps[wps.length - 1];
    const destPt = projectPointToCanvas(lastWp[0], lastWp[2], projOpts);
    ctx.fillStyle = '#E8A830';
    ctx.beginPath();
    ctx.arc(destPt.x, destPt.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#141C28';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Viewer position & heading
  const camPt = projectPointToCanvas(_localPosVec.x, _localPosVec.z, projOpts);
  const cx = camPt.x;
  const cy = camPt.y;

  // A compact navigation pointer: no heading stem or circular pin.
  // The shape points up locally; rotate it into the map's existing heading convention.
  ctx.save();
  ctx.translate(cx,cy);
  ctx.rotate(Math.PI-heading);
  const pointerScale=_expanded ? 1.15 : 1;
  ctx.scale(pointerScale,pointerScale);
  const pointerFill=ctx.createLinearGradient(0,-12,0,8);
  pointerFill.addColorStop(0,'#79D3FF');
  pointerFill.addColorStop(.35,'#348FFF');
  pointerFill.addColorStop(1,'#2256DF');
  ctx.fillStyle=pointerFill;
  ctx.shadowColor='rgba(30,120,255,0.65)';
  ctx.shadowBlur=7;
  ctx.beginPath();
  ctx.moveTo(0,-12);
  ctx.lineTo(7.5,8);
  ctx.lineTo(0,4.5);
  ctx.lineTo(-7.5,8);
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur=0;
  ctx.setLineDash([]);
  ctx.strokeStyle='#F1FAFF';
  ctx.lineWidth=1.7;
  ctx.lineJoin='round';
  ctx.stroke();
  ctx.restore();

  // Update cached DOM readouts
  if (_coordsEl) {
    _coordsEl.textContent = `${_localPosVec.x.toFixed(1)}, ${_localPosVec.y.toFixed(1)}, ${_localPosVec.z.toFixed(1)}`;
  }

  if (_mapData && _statusEl && !_mapError) {
    const unitNote = _mapData.unitScale?.verified ? 'm' : 'units';
    _statusEl.textContent = activeFloor
      ? `${activeFloor.label} (${unitNote})`
      : `Floor map (${unitNote})`;
  }
}
