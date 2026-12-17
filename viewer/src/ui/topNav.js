/**
 * Top navigation bar — Porcelain Studio dark Ink (#292D2B) header.
 *
 * Left: NammaSpace geometric mark + wordmark, scene switcher, and descriptor.
 * Right: Segmented Explore / Walk mode toggle, scene status, FPS readout, and Help popover.
 */

import { on } from '../core/eventBus.js';

// Known scenes offered in the top-bar switcher. Each loads via ?scene=<id>.
const SCENES = [
  { id: 'platform', label: 'Platform — auditorium digital twin · finals preview' },
  { id: 'room2', label: 'Room 2 — reconstructed · POI + navigation' },
  { id: 'tworoom', label: 'Two Rooms — reconstructed · free-roam' },
  { id: 'navigation-test-room', label: 'Navigation Demo (synthetic) — POI + pathfinding' },
  { id: 'multiroom', label: 'Multi-room Apartment — free-roam' },
  { id: 'livingroom', label: 'Living Room — 4K (free-roam)' },
];
const DEFAULT_SCENE = 'room2';

export function createTopNav(sceneName, { onWalk, onExplore } = {}) {
  const current = new URLSearchParams(location.search).get('scene') || DEFAULT_SCENE;
  const options = SCENES.map(
    (s) => `<option value="${s.id}"${s.id === current ? ' selected' : ''}>${s.label}</option>`,
  ).join('');

  const nav = document.createElement('nav');
  nav.id = 'top-nav';
  nav.innerHTML = `
    <div class="tn-left">
      <div class="tn-brand">
        <svg class="tn-logo" width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 2.5L20.5 7.25V16.75L12 21.5L3.5 16.75V7.25L12 2.5Z" stroke="#B9694E" stroke-width="1.8" stroke-linejoin="round"/>
          <path d="M12 21.5V12M12 12L20.5 7.25M12 12L3.5 7.25" stroke="#F1E9DD" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M12 2.5L20.5 7.25L12 12L3.5 7.25L12 2.5Z" fill="#B9694E" fill-opacity="0.28"/>
        </svg>
        <span class="tn-wordmark">NammaSpace</span>
      </div>
      <span class="tn-divider" aria-hidden="true"></span>
      <div class="tn-scene-wrap">
        <span class="tn-scene-name" id="tn-scene-name" hidden>${sceneName || 'Loading…'}</span>
        <select id="tn-scene-select" class="tn-scene-select" title="Switch scene" aria-label="Switch scene">
          ${options}
        </select>
        <span class="tn-descriptor">/ 3D Reconstruction</span>
      </div>
    </div>

    <div class="tn-right">
      <div class="tn-mode-group" role="group" aria-label="Interaction mode">
        <button type="button" class="tn-mode-btn active" id="tn-mode-explore" aria-pressed="true" title="Explore mode (free cursor)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/>
            <path d="M15.5 8.5L13.5 13.5L8.5 15.5L10.5 10.5L15.5 8.5Z" fill="currentColor"/>
          </svg>
          <span>Explore</span>
        </button>
        <button type="button" class="tn-mode-btn" id="tn-mode-walk" aria-pressed="false" title="Walk mode (pointer-lock WASD + mouse look)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12.5" cy="4.5" r="2" fill="currentColor"/>
            <path d="M10.5 8.5h3l2.2 4.5h-1.8l-1-2.2V14l2 5h-1.8l-1.9-4.2L9.4 19H7.6l2-4.8v-3.4l-1.3 2.2H6.6l2.4-4.5z" fill="currentColor"/>
          </svg>
          <span>Walk</span>
        </button>
      </div>

      <span class="tn-divider" aria-hidden="true"></span>

      <span class="tn-status" id="tn-status">
        <span class="tn-dot"></span>
        <span id="tn-status-text">Loading…</span>
      </span>

      <span class="tn-divider" aria-hidden="true"></span>

      <span class="tn-fps" id="tn-fps">FPS —</span>

      <button type="button" class="tn-icon-btn" id="tn-help-btn" title="Controls &amp; shortcuts" aria-label="Controls and shortcuts" aria-expanded="false">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/>
          <path d="M9.5 9.5a2.5 2.5 0 014.9.7c0 1.6-2.4 2.1-2.4 3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
          <circle cx="12" cy="17.2" r="1" fill="currentColor"/>
        </svg>
      </button>
    </div>
  `;
  document.body.prepend(nav);

  // Help popover (real functional controls reference)
  const helpPopover = document.createElement('div');
  helpPopover.id = 'tn-help-popover';
  helpPopover.className = 'tn-help-popover';
  helpPopover.hidden = true;
  helpPopover.innerHTML = `
    <div class="tn-help-header">
      <span>Navigation &amp; Controls</span>
      <button type="button" class="tn-help-close" id="tn-help-close" aria-label="Close help">&times;</button>
    </div>
    <div class="tn-help-list">
      <div class="tn-help-row"><span>Click scene / Walk</span><kbd>Pointer Lock</kbd></div>
      <div class="tn-help-row"><span>Move (Walk mode)</span><kbd>W A S D</kbd></div>
      <div class="tn-help-row"><span>Release cursor</span><kbd>Esc</kbd></div>
      <div class="tn-help-row"><span>Fly / Elevation</span><kbd>F</kbd></div>
      <div class="tn-help-row"><span>Fly Up / Down</span><kbd>Space / Ctrl</kbd></div>
      <div class="tn-help-row"><span>Reset camera</span><kbd>R</kbd></div>
    </div>
  `;
  document.body.appendChild(helpPopover);

  const helpBtn = nav.querySelector('#tn-help-btn');
  const helpClose = helpPopover.querySelector('#tn-help-close');
  const toggleHelp = (force) => {
    const next = typeof force === 'boolean' ? force : helpPopover.hidden;
    helpPopover.hidden = !next;
    helpBtn?.setAttribute('aria-expanded', String(next));
  };
  helpBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleHelp();
  });
  helpClose?.addEventListener('click', () => toggleHelp(false));
  document.addEventListener('click', (e) => {
    if (!helpPopover.hidden && !helpPopover.contains(e.target) && e.target !== helpBtn) {
      toggleHelp(false);
    }
  });

  // Scene switcher: reload the viewer with the chosen scene.
  const sel = nav.querySelector('#tn-scene-select');
  if (sel) sel.addEventListener('change', (e) => {
    const id = e.target.value;
    const url = new URL(location.href);
    url.searchParams.set('scene', id);
    location.href = url.toString();
  });

  const exploreBtn = nav.querySelector('#tn-mode-explore');
  const walkBtn = nav.querySelector('#tn-mode-walk');

  exploreBtn?.addEventListener('click', () => {
    if (document.pointerLockElement) document.exitPointerLock?.();
    onExplore?.();
  });
  walkBtn?.addEventListener('click', () => {
    onWalk?.();
  });

  // React to mode changes
  on('mode:walk', () => {
    exploreBtn?.classList.remove('active');
    exploreBtn?.setAttribute('aria-pressed', 'false');
    walkBtn?.classList.add('active');
    walkBtn?.setAttribute('aria-pressed', 'true');
  });
  on('mode:explore', () => {
    walkBtn?.classList.remove('active');
    walkBtn?.setAttribute('aria-pressed', 'false');
    exploreBtn?.classList.add('active');
    exploreBtn?.setAttribute('aria-pressed', 'true');
  });

  return nav;
}

export function updateNavScene(name) {
  const el = document.getElementById('tn-scene-name');
  if (el) el.textContent = name;
}

export function updateNavFps(fps) {
  const el = document.getElementById('tn-fps');
  if (el) el.textContent = `FPS ${fps}`;
}

export function updateNavStatus(text, isActive = true) {
  const el = document.getElementById('tn-status-text');
  const dot = document.querySelector('.tn-dot');
  if (el) el.textContent = text;
  if (dot) dot.classList.toggle('active', isActive);
}
