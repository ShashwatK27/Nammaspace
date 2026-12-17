/**
 * Top navigation bar.
 *
 * Compact, branded strip with the NammaSpace wordmark, scene name,
 * status indicators, and mode badge.
 */

import { on } from '../core/eventBus.js';

// Known scenes offered in the top-bar switcher. Each loads via ?scene=<id>.
// Order: the real navigable reconstruction first, then the synthetic showcase,
// then free-roam-only reconstructions.
const SCENES = [
  { id: 'platform', label: 'Platform — auditorium digital twin (1070 imgs)' },
  { id: 'room2', label: 'Room 2 — reconstructed · POI + navigation' },
  { id: 'tworoom', label: 'Two Rooms — reconstructed (new) · free-roam' },
  { id: 'navigation-test-room', label: 'Navigation Demo (synthetic) — POI + pathfinding' },
  { id: 'multiroom', label: 'Multi-room Apartment — free-roam' },
  { id: 'livingroom', label: 'Living Room — 4K (free-roam)' },
];
const DEFAULT_SCENE = 'room2';

export function createTopNav(sceneName) {
  const current = new URLSearchParams(location.search).get('scene') || DEFAULT_SCENE;
  const options = SCENES.map(
    (s) => `<option value="${s.id}"${s.id === current ? ' selected' : ''}>${s.label}</option>`,
  ).join('');
  const nav = document.createElement('nav');
  nav.id = 'top-nav';
  nav.innerHTML = `
    <div class="tn-left">
      <span class="tn-wordmark">Namma<em>Space</em></span>
      <span class="tn-divider"></span>
      <span class="tn-scene-name" id="tn-scene-name">${sceneName || 'Loading…'}</span>
      <select id="tn-scene-select" class="tn-scene-select" title="Switch scene"
        style="margin-left:10px;background:rgba(255,255,255,0.08);color:#e8eef6;border:1px solid rgba(255,255,255,0.18);border-radius:6px;padding:3px 8px;font:inherit;font-size:12px;cursor:pointer;">
        ${options}
      </select>
    </div>
    <div class="tn-right">
      <span class="tn-mode" id="tn-mode">Explore</span>
      <span class="tn-divider"></span>
      <span class="tn-status" id="tn-status">
        <span class="tn-dot"></span>
        <span id="tn-status-text">Ready</span>
      </span>
      <span class="tn-fps" id="tn-fps">— fps</span>
    </div>
  `;
  document.body.prepend(nav);

  // Scene switcher: reload the viewer with the chosen scene.
  const sel = nav.querySelector('#tn-scene-select');
  if (sel) sel.addEventListener('change', (e) => {
    const id = e.target.value;
    const url = new URL(location.href);
    url.searchParams.set('scene', id);
    location.href = url.toString();
  });

  // React to mode changes
  on('mode:walk', () => {
    const el = document.getElementById('tn-mode');
    if (el) { el.textContent = 'Walk'; el.classList.add('walk'); }
  });
  on('mode:explore', () => {
    const el = document.getElementById('tn-mode');
    if (el) { el.textContent = 'Explore'; el.classList.remove('walk'); }
  });

  return nav;
}

export function updateNavScene(name) {
  const el = document.getElementById('tn-scene-name');
  if (el) el.textContent = name;
}

export function updateNavFps(fps) {
  const el = document.getElementById('tn-fps');
  if (el) el.textContent = `${fps} fps`;
}

export function updateNavStatus(text, isActive = true) {
  const el = document.getElementById('tn-status-text');
  const dot = document.querySelector('.tn-dot');
  if (el) el.textContent = text;
  if (dot) dot.classList.toggle('active', isActive);
}
