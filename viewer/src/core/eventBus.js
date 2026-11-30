/**
 * Tiny pub/sub event bus.
 *
 * Keeps the UI modules decoupled: a sidebar click emits 'object:select',
 * the 3D marker layer and the inspector both subscribe — neither knows
 * about the other.
 */

const listeners = new Map();

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => off(event, fn);
}

export function off(event, fn) {
  listeners.get(event)?.delete(fn);
}

export function emit(event, payload) {
  listeners.get(event)?.forEach((fn) => {
    try { fn(payload); } catch (e) { console.error(`[eventBus] listener error on "${event}"`, e); }
  });
}
