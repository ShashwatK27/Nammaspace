/**
 * Floating viewer toolbar — bottom-centre control cluster (Porcelain Studio).
 *
 * Buttons:
 *   Objects    — toggle the explorer sidebar
 *   Walk       — enter pointer-lock walk mode (with active state)
 *   Fly        — toggle elevation / fly mode (F)
 *   Reset      — reset camera to spawn (R)
 *   Markers    — toggle 3D object markers
 *   Map        — toggle minimap
 *   Fullscreen — toggle browser fullscreen
 */

import { on } from '../core/eventBus.js';
import { isExplorerOpen } from './explorer.js';
import { isMinimapOpen } from './minimap.js';

let _walkBtn = null;
let _flyBtn = null;
let _objectsBtn = null;
let _mapBtn = null;
let _markersBtn = null;

export function createViewerControls(callbacks = {}) {
  const bar = document.createElement('div');
  bar.id = 'viewer-controls';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Viewer controls');
  bar.innerHTML = `
    <button type="button" class="vc-btn" id="vc-objects" title="Toggle Objects panel" aria-label="Toggle object explorer">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 3L3 8l9 5 9-5-9-5z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
        <path d="M3 12.5l9 5 9-5M3 17l9 5 9-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </button>
    <div class="vc-sep" aria-hidden="true"></div>
    <button type="button" class="vc-btn" id="vc-walk" title="Walk mode (WASD + mouse look)" aria-label="Enter walk mode">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12.5" cy="4.5" r="2" fill="currentColor"/>
        <path d="M10.5 8.5h3l2.2 4.5h-1.8l-1-2.2V14l2 5h-1.8l-1.9-4.2L9.4 19H7.6l2-4.8v-3.4l-1.3 2.2H6.6l2.4-4.5z" fill="currentColor"/>
      </svg>
    </button>
    <button type="button" class="vc-btn" id="vc-fly" title="Toggle elevation / fly (F) — Space up, Ctrl down" aria-label="Toggle elevation / fly" aria-pressed="false">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 4l4 4h-3v6h3l-4 4-4-4h3V8H8l4-4z" fill="currentColor"/>
        <path d="M5 20h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      </svg>
    </button>
    <button type="button" class="vc-btn" id="vc-reset" title="Reset camera (R)" aria-label="Reset camera position">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M4 12a8 8 0 108-8H9M9 4L6 7l3 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </button>
    <button type="button" class="vc-btn" id="vc-markers" title="Toggle object markers" aria-label="Toggle object markers">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 2.5C8.4 2.5 5.5 5.4 5.5 9c0 5 6.5 12.5 6.5 12.5S18.5 14 18.5 9c0-3.6-2.9-6.5-6.5-6.5z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
        <circle cx="12" cy="9" r="2.2" stroke="currentColor" stroke-width="1.7"/>
      </svg>
    </button>
    <div class="vc-sep" aria-hidden="true"></div>
    <button type="button" class="vc-btn" id="vc-map" title="Toggle minimap" aria-label="Toggle minimap">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M9 3L3 6v15l6-3 6 3 6-3V3l-6 3-6-3zM9 3v15M15 6v15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </button>
    <button type="button" class="vc-btn" id="vc-fullscreen" title="Toggle fullscreen" aria-label="Toggle fullscreen">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M4 9V5a1 1 0 011-1h4M15 4h4a1 1 0 011 1v4M20 15v4a1 1 0 01-1 1h-4M9 20H5a1 1 0 01-1-1v-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </button>
  `;
  document.body.appendChild(bar);

  _walkBtn = document.getElementById('vc-walk');
  _flyBtn = document.getElementById('vc-fly');
  _objectsBtn = document.getElementById('vc-objects');
  _mapBtn = document.getElementById('vc-map');
  _markersBtn = document.getElementById('vc-markers');
  setMarkerAvailability(false);

  if (isExplorerOpen()) _objectsBtn?.classList.add('active');
  if (isMinimapOpen()) _mapBtn?.classList.add('active');

  _objectsBtn.addEventListener('click', () => callbacks.onToggleExplorer?.());
  _walkBtn.addEventListener('click', () => callbacks.onWalk?.());
  _flyBtn.addEventListener('click', () => callbacks.onToggleElevation?.());
  document.getElementById('vc-reset').addEventListener('click', () => callbacks.onReset?.());
  document.getElementById('vc-markers').addEventListener('click', () => callbacks.onToggleMarkers?.());
  _mapBtn.addEventListener('click', () => callbacks.onToggleMap?.());
  document.getElementById('vc-fullscreen').addEventListener('click', _toggleFullscreen);

  on('mode:walk', () => _walkBtn?.classList.add('active'));
  on('mode:explore', () => _walkBtn?.classList.remove('active'));
  on('elevation:on', () => { _flyBtn?.classList.add('active'); _flyBtn?.setAttribute('aria-pressed', 'true'); });
  on('elevation:off', () => { _flyBtn?.classList.remove('active'); _flyBtn?.setAttribute('aria-pressed', 'false'); });
  on('explorer:open', () => _objectsBtn?.classList.add('active'));
  on('explorer:close', () => _objectsBtn?.classList.remove('active'));
  on('minimap:open', () => _mapBtn?.classList.add('active'));
  on('minimap:close', () => _mapBtn?.classList.remove('active'));

  return bar;
}

function _toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.();
  }
}

/** Disabled when no object catalogue exists; active only when visible. */
export function setMarkerAvailability(available) {
  if (!_markersBtn) return;
  _markersBtn.disabled = !available;
  _markersBtn.title = available ? 'Toggle object markers' : 'No detected objects available';
  _markersBtn.setAttribute('aria-label', _markersBtn.title);
  if (!available) setMarkerVisibleState(false);
}

export function setMarkerVisibleState(visible) {
  if (!_markersBtn) return;
  _markersBtn.classList.toggle('active', Boolean(visible));
  _markersBtn.setAttribute('aria-pressed', String(Boolean(visible)));
}
