/**
 * Loading indicator — small, non-blocking status in the top nav area.
 *
 * The old full-screen "click to enter" overlay is GONE. This module provides
 * only a compact loading indicator that appears during scene loading and
 * disappears once the scene is ready. It never reappears on Escape.
 */

let _indicator = null;

export function createLoadingIndicator() {
  _indicator = document.createElement('div');
  _indicator.id = 'loading-indicator';
  _indicator.innerHTML = `
    <div class="li-bar"></div>
    <span class="li-text" id="li-text">Loading scene…</span>
  `;
  document.body.appendChild(_indicator);
  return _indicator;
}

export function setLoadingText(text) {
  const el = document.getElementById('li-text');
  if (el) el.textContent = text;
}

export function setLoadingError(msg) {
  const el = document.getElementById('li-text');
  if (el) {
    el.textContent = msg;
    el.classList.add('error');
  }
  // Stop the animation bar
  const bar = _indicator?.querySelector('.li-bar');
  if (bar) bar.style.animationPlayState = 'paused';
}

export function hideLoading() {
  if (_indicator) {
    _indicator.classList.add('done');
    setTimeout(() => _indicator?.remove(), 500);
    _indicator = null;
  }
}
