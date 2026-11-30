/**
 * Floating viewer toolbar — bottom-centre control cluster.
 *
 * Buttons:
 *   Objects   — toggle the explorer sidebar
 *   Walk      — enter pointer-lock walk mode (with active state)
 *   Reset     — reset camera to spawn
 *   Markers   — toggle 3D object markers
 *   Map       — toggle minimap
 *   Fullscreen — toggle browser fullscreen
 */

import { on } from '../core/eventBus.js';

let _walkBtn = null;
let _flyBtn = null;
let _objectsBtn = null;
let _mapBtn = null;
let _markersBtn = null;

export function createViewerControls(callbacks = {}) {
  const bar = document.createElement('div');
  bar.id = 'viewer-controls';
  bar.innerHTML = `
    <button class="vc-btn vc-labeled" id="vc-objects" title="Toggle object explorer" aria-label="Toggle object explorer">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      <span class="vc-label">Objects</span>
    </button>
    <div class="vc-sep"></div>
    <button class="vc-btn vc-labeled" id="vc-walk" title="Enter walk mode" aria-label="Enter walk mode">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="4.5" r="2" fill="currentColor"/><path d="M10.5 8h3l2.5 5h-2l-1-2.5V14l2 4h-2l-2-4-2 4H7l2-4v-3.5L8 13H6l2.5-5z" fill="currentColor"/></svg>
      <span class="vc-label">Walk</span>
    </button>
    <button class="vc-btn vc-labeled" id="vc-fly" title="Toggle elevation / fly (F) — rise above obstacles; E/Space up, Q/Ctrl down" aria-label="Toggle elevation / fly" aria-pressed="false">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 3l4 4h-3v6h3l-4 4-4-4h3V7H8l4-4z" fill="currentColor"/><path d="M4 21h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      <span class="vc-label">Fly</span>
    </button>
    <button class="vc-btn" id="vc-reset" title="Reset camera (R)" aria-label="Reset camera position">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 4V1L8 5l4 4V6a6 6 0 11-6 6H4a8 8 0 108-8z" fill="currentColor"/></svg>
    </button>
    <button class="vc-btn" id="vc-markers" title="Toggle object markers" aria-label="Toggle object markers">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 110-5 2.5 2.5 0 010 5z" fill="currentColor"/></svg>
    </button>
    <div class="vc-sep"></div>
    <button class="vc-btn vc-labeled" id="vc-map" title="Toggle minimap" aria-label="Toggle minimap">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M9 2L3 5v17l6-3 6 3 6-3V2l-6 3-6-3zM9 2v17M15 5v17" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span class="vc-label">Map</span>
    </button>
    <button class="vc-btn" id="vc-fullscreen" title="Toggle fullscreen" aria-label="Toggle fullscreen">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M3 8V5a2 2 0 012-2h3M16 3h3a2 2 0 012 2v3M21 16v3a2 2 0 01-2 2h-3M8 21H5a2 2 0 01-2-2v-3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
  `;
  document.body.appendChild(bar);

  _walkBtn = document.getElementById('vc-walk');
  _flyBtn = document.getElementById('vc-fly');
  _objectsBtn = document.getElementById('vc-objects');
  _mapBtn = document.getElementById('vc-map');
  _markersBtn = document.getElementById('vc-markers');
  setMarkerAvailability(false);

  _objectsBtn.addEventListener('click', () => callbacks.onToggleExplorer?.());
  _walkBtn.addEventListener('click', () => callbacks.onWalk?.());
  _flyBtn.addEventListener('click', () => callbacks.onToggleElevation?.());
  document.getElementById('vc-reset').addEventListener('click', () => callbacks.onReset?.());
  document.getElementById('vc-markers').addEventListener('click', () => callbacks.onToggleMarkers?.());
  _mapBtn.addEventListener('click', () => callbacks.onToggleMap?.());
  document.getElementById('vc-fullscreen').addEventListener('click', _toggleFullscreen);

  // Sync walk button active state with mode changes
  on('mode:walk', () => _walkBtn?.classList.add('active'));
  on('mode:explore', () => _walkBtn?.classList.remove('active'));
  // Sync fly button with elevation state (toggled by button OR the F key)
  on('elevation:on', () => { _flyBtn?.classList.add('active'); _flyBtn?.setAttribute('aria-pressed', 'true'); });
  on('elevation:off', () => { _flyBtn?.classList.remove('active'); _flyBtn?.setAttribute('aria-pressed', 'false'); });
  on('explorer:open', () => _objectsBtn?.classList.add('active'));
  on('explorer:close', () => _objectsBtn?.classList.remove('active'));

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
