/**
 * Minimap — small floating panel showing camera position and heading.
 *
 * DATA INTEGRITY POLICY:
 *   This component does NOT fabricate floor plans or room geometry.
 *   It shows a position dot + heading indicator on a neutral grid background.
 *   When the future navigation-map producer (Amartya) provides real floor-plan
 *   data, it can be wired into setMapData() below.
 *
 * Required map data format (for future integration):
 * ```json
 * {
 *   "floors": [{
 *     "id": "floor-0",
 *     "label": "Ground Floor",
 *     "imageUrl": "/maps/floor-0.svg",   // or .png
 *     "bounds": {
 *       "min": [x_min, z_min],            // world XZ coords at image top-left
 *       "max": [x_max, z_max]             // world XZ coords at image bottom-right
 *     },
 *     "yRange": [y_min, y_max],           // which camera Y range maps to this floor
 *     "rooms": [{ "id": "room-1", "label": "Living Room", "center": [x, z] }],
 *     "navRoutes": []                     // future nav-graph edges
 *   }]
 * }
 * ```
 *
 * Coordinate transform:
 *   world (Three.js y-up) → minimap (2D top-down):
 *     minimap_x = (world_x - bounds.min[0]) / (bounds.max[0] - bounds.min[0]) * mapWidth
 *     minimap_y = (world_z - bounds.min[1]) / (bounds.max[1] - bounds.min[1]) * mapHeight
 *   heading = atan2(forward.x, forward.z) in radians (0 = +Z, CW positive)
 */

import * as THREE from 'three';
import { on, emit } from '../core/eventBus.js';

let _container = null;
let _canvas = null;
let _ctx = null;
let _camera = null;
let _sceneConfig = null;
let _open = false;
let _mapData = null; // null = no real map data available
let _activeRoute = null; // active navigation route if plotted

const MAP_SIZE = 160;
const DOT_RADIUS = 5;

export function createMinimap(camera, sceneConfig) {
  _camera = camera;
  _sceneConfig = sceneConfig;

  _container = document.createElement('div');
  _container.id = 'minimap';
  _container.classList.add('closed');
  _container.innerHTML = `
    <div class="mm-header">
      <span class="mm-title">Position</span>
      <span class="mm-floor" id="mm-floor"></span>
    </div>
    <canvas class="mm-canvas" id="mm-canvas" width="${MAP_SIZE}" height="${MAP_SIZE}"></canvas>
    <div class="mm-coords" id="mm-coords">—</div>
  `;
  document.body.appendChild(_container);

  _canvas = document.getElementById('mm-canvas');
  _ctx = _canvas.getContext('2d');

  on('navigation:route-found', (route) => {
    _activeRoute = route;
  });
  on('navigation:route-cleared', () => {
    _activeRoute = null;
  });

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

/**
 * Wire in real map data when available.
 * Validates that the data has the expected structure before using it.
 */
export function setMapData(data) {
  if (data && Array.isArray(data.floors) && data.floors.length > 0) {
    _mapData = data;
  }
}

/**
 * Call each frame to redraw the minimap.
 */
export function updateMinimap() {
  if (!_open || !_ctx || !_camera) return;

  const ctx = _ctx;
  const w = MAP_SIZE;
  const h = MAP_SIZE;

  // Clear
  ctx.clearRect(0, 0, w, h);

  // Background grid (neutral, not fabricated geometry)
  ctx.fillStyle = '#141C28';
  ctx.fillRect(0, 0, w, h);

  // Draw subtle grid lines
  ctx.strokeStyle = '#1E2A3A';
  ctx.lineWidth = 0.5;
  const gridStep = 20;
  for (let x = 0; x <= w; x += gridStep) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = 0; y <= h; y += gridStep) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  // Scene bounds for coordinate mapping
  const bounds = _sceneConfig?.bounds;
  let px, py; // normalised position on the map (0–1)

  if (bounds) {
    const bMin = bounds.min;
    const bMax = bounds.max;
    // XZ → minimap (top-down)
    px = (bMax[0] - bMin[0]) !== 0 ? (_camera.position.x - bMin[0]) / (bMax[0] - bMin[0]) : 0.5;
    py = (bMax[2] - bMin[2]) !== 0 ? (_camera.position.z - bMin[2]) / (bMax[2] - bMin[2]) : 0.5;
  } else {
    px = 0.5;
    py = 0.5;
  }

  // Clamp to map area with padding
  px = Math.max(0.05, Math.min(0.95, px));
  py = Math.max(0.05, Math.min(0.95, py));

  const cx = px * w;
  const cy = py * h;

  // Heading direction from camera
  const forward = new THREE.Vector3();
  _camera.getWorldDirection(forward);
  const heading = Math.atan2(forward.x, forward.z);

  // Draw bounds rectangle outline if we have bounds
  if (bounds) {
    ctx.strokeStyle = '#2A3648';
    ctx.lineWidth = 1;
    const pad = w * 0.05;
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

    // Draw active navigation route on the map
    if (_activeRoute && Array.isArray(_activeRoute.waypoints) && _activeRoute.waypoints.length >= 2) {
      const bMin = bounds.min;
      const bMax = bounds.max;
      const spanX = (bMax[0] - bMin[0]) || 1;
      const spanZ = (bMax[2] - bMin[2]) || 1;

      ctx.save();
      ctx.strokeStyle = '#3B82F6';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      _activeRoute.waypoints.forEach((pt, idx) => {
        const nx = Math.max(0.05, Math.min(0.95, (pt[0] - bMin[0]) / spanX)) * w;
        const ny = Math.max(0.05, Math.min(0.95, (pt[2] - bMin[2]) / spanZ)) * h;
        if (idx === 0) ctx.moveTo(nx, ny);
        else ctx.lineTo(nx, ny);
      });
      ctx.stroke();
      ctx.restore();

      // Destination endpoint dot (amber)
      const lastPt = _activeRoute.waypoints[_activeRoute.waypoints.length - 1];
      const destX = Math.max(0.05, Math.min(0.95, (lastPt[0] - bMin[0]) / spanX)) * w;
      const destY = Math.max(0.05, Math.min(0.95, (lastPt[2] - bMin[2]) / spanZ)) * h;
      ctx.fillStyle = '#E8A830';
      ctx.beginPath();
      ctx.arc(destX, destY, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#141C28';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // Draw heading cone
  const coneLen = 18;
  const coneSpread = 0.4; // radians
  ctx.fillStyle = 'rgba(59, 130, 246, 0.15)';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(
    cx + Math.sin(heading - coneSpread) * coneLen,
    cy + Math.cos(heading - coneSpread) * coneLen
  );
  ctx.lineTo(
    cx + Math.sin(heading + coneSpread) * coneLen,
    cy + Math.cos(heading + coneSpread) * coneLen
  );
  ctx.closePath();
  ctx.fill();

  // Draw heading line
  ctx.strokeStyle = '#3B82F6';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.sin(heading) * 14, cy + Math.cos(heading) * 14);
  ctx.stroke();

  // Draw position dot
  ctx.fillStyle = '#3B82F6';
  ctx.beginPath();
  ctx.arc(cx, cy, DOT_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  // White center
  ctx.fillStyle = '#F5F0E8';
  ctx.beginPath();
  ctx.arc(cx, cy, 2, 0, Math.PI * 2);
  ctx.fill();

  // Update coordinate text
  const coords = document.getElementById('mm-coords');
  if (coords) {
    const p = _camera.position;
    coords.textContent = `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
  }

  // Floor indicator (only if map data is available)
  const floorEl = document.getElementById('mm-floor');
  if (floorEl) {
    if (_mapData) {
      const floor = _mapData.floors.find((f) =>
        _camera.position.y >= f.yRange[0] && _camera.position.y <= f.yRange[1]
      );
      floorEl.textContent = floor?.label ?? '';
    } else {
      floorEl.textContent = '';
    }
  }
}
