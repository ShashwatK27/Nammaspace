/**
 * Top navigation bar.
 *
 * Compact, branded strip with the NammaSpace wordmark, scene name,
 * status indicators, and mode badge.
 */

import { on } from '../core/eventBus.js';

export function createTopNav(sceneName) {
  const nav = document.createElement('nav');
  nav.id = 'top-nav';
  nav.innerHTML = `
    <div class="tn-left">
      <span class="tn-wordmark">Namma<em>Space</em></span>
      <span class="tn-divider"></span>
      <span class="tn-scene-name" id="tn-scene-name">${sceneName || 'Loading…'}</span>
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
