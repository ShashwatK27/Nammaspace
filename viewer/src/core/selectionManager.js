/**
 * Selection state manager.
 *
 * Central source of truth for which object is selected. Emits events through
 * the eventBus so every consumer stays synchronised.
 *
 * Events emitted:
 *   object:select   { object }     — an object was selected
 *   object:deselect {}             — selection was cleared
 */

import { emit } from './eventBus.js';

let _selected = null;

export function getSelected() {
  return _selected;
}

export function select(objectData) {
  if (_selected?.id === objectData?.id) return; // no-op double select
  _selected = objectData ?? null;
  if (_selected) {
    emit('object:select', { object: _selected });
  } else {
    emit('object:deselect', {});
  }
}

export function deselect() {
  if (!_selected) return;
  _selected = null;
  emit('object:deselect', {});
}

export function toggleSelect(objectData) {
  if (_selected?.id === objectData.id) {
    deselect();
  } else {
    select(objectData);
  }
}
