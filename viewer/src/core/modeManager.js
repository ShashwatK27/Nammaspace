/**
 * Interaction mode manager.
 *
 * Manages two explicit modes:
 *   EXPLORE  — default. Free cursor, UI interactive, marker clicking works.
 *   WALK     — pointer-locked first-person. WASD + mouse-look.
 *
 * Emits events via the event bus so the entire UI stays synchronised:
 *   mode:explore   {}
 *   mode:walk      {}
 */

import { emit, on } from './eventBus.js';

/** @type {'explore'|'walk'} */
let _mode = 'explore';

export function getMode() { return _mode; }
export function isExploreMode() { return _mode === 'explore'; }
export function isWalkMode() { return _mode === 'walk'; }

/**
 * Request walk mode. The caller is responsible for actually calling
 * controls.lock() — this function just updates the logical state.
 */
export function enterWalkMode() {
  if (_mode === 'walk') return;
  _mode = 'walk';
  emit('mode:walk', {});
}

/**
 * Return to explore mode. Called when pointer lock is released
 * (by Esc, browser, or explicit exit).
 */
export function enterExploreMode() {
  if (_mode === 'explore') return;
  _mode = 'explore';
  emit('mode:explore', {});
}
