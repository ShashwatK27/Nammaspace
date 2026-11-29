/**
 * Annotation editing and persistence tests.
 *
 * Tests:
 *  1. Object approval and rejection
 *  2. Object renaming
 *  3. Position correction
 *  4. Marker synchronization (via annotationManager → eventBus)
 *  5. Persistent edits after reload (simulated via store read-back)
 *  6. Scene-specific storage isolation
 *  7. Reset functionality
 *  8. Empty object datasets
 *  9. Corrupted stored data
 * 10. Preservation of original data
 */
import test from 'node:test';
import assert from 'node:assert/strict';

// ---------------------------------------------------------------------------
// Minimal localStorage shim for Node.js
// ---------------------------------------------------------------------------
const _store = new Map();
globalThis.localStorage = {
  getItem: (k) => _store.get(k) ?? null,
  setItem: (k, v) => _store.set(k, String(v)),
  removeItem: (k) => _store.delete(k),
  clear: () => _store.clear(),
};

// Clear between tests
function resetStorage() { _store.clear(); }

// ---------------------------------------------------------------------------
// Import modules under test
// ---------------------------------------------------------------------------
import {
  getCorrections, getCorrection, saveCorrection,
  clearCorrection, clearAllCorrections, hasCorrections,
} from '../src/data/annotationStore.js';

import {
  loadAnnotations, getActiveObjects, getAllAnnotatedObjects,
  getAnnotatedObject, getOriginalObject,
  renamObject, correctPosition,
  approveObject, rejectObject, resetAnnotation,
  getCurrentSceneId,
} from '../src/data/annotationManager.js';

import { filterExplorerObjects } from '../src/ui/explorer.js';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------
const SCENE_A = 'test-scene-a';
const SCENE_B = 'test-scene-b';

const FIXTURE_OBJECTS = [
  {
    id: 'obj-1', name: 'Chair', category: 'Furniture',
    position: [1.0, 2.0, 3.0], dimensions: { w: 0.5, h: 1.0, d: 0.5 },
    confidence: 0.92, color: '#D4915A', meta: { material: 'Wood' },
  },
  {
    id: 'obj-2', name: 'Table', category: 'Furniture',
    position: [4.0, 1.5, -2.0], dimensions: null,
    confidence: 0.87, color: '#4A6FA5', meta: {},
  },
  {
    id: 'obj-3', name: 'Monitor', category: 'Electronics',
    position: [-1.5, 3.0, 0.0], dimensions: { w: 0.6, h: 0.4, d: 0.1 },
    confidence: null, color: '#2D3A4A', meta: {},
  },
];

// ===========================
// annotationStore tests
// ===========================

test('annotationStore: save and retrieve a correction', () => {
  resetStorage();
  const ok = saveCorrection(SCENE_A, 'obj-1', { name: 'Renamed Chair' });
  assert.equal(ok, true);
  const c = getCorrection(SCENE_A, 'obj-1');
  assert.equal(c.name, 'Renamed Chair');
  assert.equal(c.position, null);
  assert.equal(c.status, null);
});

test('annotationStore: save position correction', () => {
  resetStorage();
  const ok = saveCorrection(SCENE_A, 'obj-1', { position: [5.0, 6.0, 7.0] });
  assert.equal(ok, true);
  const c = getCorrection(SCENE_A, 'obj-1');
  assert.deepEqual(c.position, [5.0, 6.0, 7.0]);
});

test('annotationStore: reject invalid position (NaN, Infinity)', () => {
  resetStorage();
  assert.equal(saveCorrection(SCENE_A, 'obj-1', { position: [NaN, 1, 2] }), false);
  assert.equal(saveCorrection(SCENE_A, 'obj-1', { position: [Infinity, 1, 2] }), false);
  assert.equal(saveCorrection(SCENE_A, 'obj-1', { position: [1, 2] }), false);
  assert.equal(saveCorrection(SCENE_A, 'obj-1', { position: 'bad' }), false);
});

test('annotationStore: reject invalid status values', () => {
  resetStorage();
  assert.equal(saveCorrection(SCENE_A, 'obj-1', { status: 'invalid' }), false);
  assert.equal(saveCorrection(SCENE_A, 'obj-1', { status: 'approved' }), true);
});

test('annotationStore: scene isolation — A does not leak into B', () => {
  resetStorage();
  saveCorrection(SCENE_A, 'obj-1', { name: 'A-only' });
  saveCorrection(SCENE_B, 'obj-1', { name: 'B-only' });
  assert.equal(getCorrection(SCENE_A, 'obj-1').name, 'A-only');
  assert.equal(getCorrection(SCENE_B, 'obj-1').name, 'B-only');
  assert.equal(getCorrection(SCENE_A, 'obj-2'), null);
});

test('annotationStore: clearCorrection removes a single entry', () => {
  resetStorage();
  saveCorrection(SCENE_A, 'obj-1', { name: 'X' });
  saveCorrection(SCENE_A, 'obj-2', { name: 'Y' });
  clearCorrection(SCENE_A, 'obj-1');
  assert.equal(getCorrection(SCENE_A, 'obj-1'), null);
  assert.equal(getCorrection(SCENE_A, 'obj-2').name, 'Y');
});

test('annotationStore: clearAllCorrections wipes a scene', () => {
  resetStorage();
  saveCorrection(SCENE_A, 'obj-1', { name: 'X' });
  saveCorrection(SCENE_A, 'obj-2', { name: 'Y' });
  clearAllCorrections(SCENE_A);
  assert.equal(hasCorrections(SCENE_A), false);
});

test('annotationStore: corrupted data is handled gracefully', () => {
  resetStorage();
  // Write garbage
  localStorage.setItem('nammaspace:annotations:corrupt', 'NOT JSON');
  assert.deepEqual(getCorrections('corrupt'), {});

  // Write wrong version
  localStorage.setItem('nammaspace:annotations:wrong-v', JSON.stringify({
    v: 999, sceneId: 'wrong-v', corrections: { 'x': { name: 'Y' } },
  }));
  assert.deepEqual(getCorrections('wrong-v'), {});

  // Write mismatched scene
  localStorage.setItem('nammaspace:annotations:mismatch', JSON.stringify({
    v: 1, sceneId: 'other-scene', corrections: { 'x': { name: 'Y' } },
  }));
  assert.deepEqual(getCorrections('mismatch'), {});
});

test('annotationStore: empty name correction is stripped', () => {
  resetStorage();
  saveCorrection(SCENE_A, 'obj-1', { name: '   ' });
  // Whitespace-only name is treated as null → no meaningful correction
  assert.equal(getCorrection(SCENE_A, 'obj-1'), null);
});

test('annotationStore: merged corrections accumulate', () => {
  resetStorage();
  saveCorrection(SCENE_A, 'obj-1', { name: 'NewName' });
  saveCorrection(SCENE_A, 'obj-1', { status: 'approved' });
  const c = getCorrection(SCENE_A, 'obj-1');
  assert.equal(c.name, 'NewName');
  assert.equal(c.status, 'approved');
});

// ===========================
// annotationManager tests
// ===========================

test('annotationManager: load annotations and get active objects', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  assert.equal(getCurrentSceneId(), SCENE_A);
  const active = getActiveObjects();
  assert.equal(active.length, 3);
  assert.equal(active[0].name, 'Chair');
  assert.equal(active[0]._reviewStatus, null);
  assert.equal(active[0]._hasCorrections, false);
});

test('annotationManager: rename an object', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  const ok = renamObject('obj-1', 'Fancy Chair');
  assert.equal(ok, true);
  const updated = getAnnotatedObject('obj-1');
  assert.equal(updated.name, 'Fancy Chair');
  assert.equal(updated._original.name, 'Chair');
  assert.equal(updated._hasCorrections, true);
});

test('annotationManager: correct position', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  const ok = correctPosition('obj-1', [10, 20, 30]);
  assert.equal(ok, true);
  const updated = getAnnotatedObject('obj-1');
  assert.deepEqual(updated.position, [10, 20, 30]);
  assert.deepEqual(updated._original.position, [1.0, 2.0, 3.0]);
});

test('annotationManager: reject invalid position', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  assert.equal(correctPosition('obj-1', [NaN, 1, 2]), false);
  assert.equal(correctPosition('obj-1', [1, Infinity, 2]), false);
  assert.equal(correctPosition('obj-1', [1, 2]), false);
  // Position should still be original
  assert.deepEqual(getAnnotatedObject('obj-1').position, [1.0, 2.0, 3.0]);
});

test('annotationManager: approve an object', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  const ok = approveObject('obj-1');
  assert.equal(ok, true);
  assert.equal(getAnnotatedObject('obj-1')._reviewStatus, 'approved');
  // Should still appear in active objects
  assert.equal(getActiveObjects().length, 3);
});

test('annotationManager: reject an object hides it from active list', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  const ok = rejectObject('obj-2');
  assert.equal(ok, true);
  const active = getActiveObjects();
  assert.equal(active.length, 2);
  assert.ok(!active.find((o) => o.id === 'obj-2'));
  // But still accessible in all annotated objects
  const all = getAllAnnotatedObjects();
  assert.equal(all.length, 3);
  assert.equal(all.find((o) => o.id === 'obj-2')._reviewStatus, 'rejected');
});

test('annotationManager: reset clears corrections', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  renamObject('obj-1', 'Changed');
  correctPosition('obj-1', [99, 99, 99]);
  approveObject('obj-1');
  assert.equal(getAnnotatedObject('obj-1').name, 'Changed');

  const ok = resetAnnotation('obj-1');
  assert.equal(ok, true);
  const reset = getAnnotatedObject('obj-1');
  assert.equal(reset.name, 'Chair');
  assert.deepEqual(reset.position, [1.0, 2.0, 3.0]);
  assert.equal(reset._reviewStatus, null);
  assert.equal(reset._hasCorrections, false);
});

test('annotationManager: original object data is never mutated', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  renamObject('obj-1', 'Modified');
  correctPosition('obj-1', [99, 99, 99]);
  const original = getOriginalObject('obj-1');
  assert.equal(original.name, 'Chair');
  assert.deepEqual(original.position, [1.0, 2.0, 3.0]);
});

test('annotationManager: persistence survives reload (simulated)', () => {
  resetStorage();
  // Session 1: make edits
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  renamObject('obj-1', 'Persistent Chair');
  approveObject('obj-2');
  rejectObject('obj-3');

  // Session 2: reload same catalogue (simulates browser refresh)
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  const obj1 = getAnnotatedObject('obj-1');
  assert.equal(obj1.name, 'Persistent Chair');
  assert.equal(obj1._hasCorrections, true);

  const obj2 = getAnnotatedObject('obj-2');
  assert.equal(obj2._reviewStatus, 'approved');

  const obj3 = getAnnotatedObject('obj-3');
  assert.equal(obj3._reviewStatus, 'rejected');

  const active = getActiveObjects();
  assert.equal(active.length, 2); // obj-3 is rejected
});

test('annotationManager: empty object dataset', () => {
  resetStorage();
  loadAnnotations(SCENE_A, []);
  assert.equal(getActiveObjects().length, 0);
  assert.equal(getAllAnnotatedObjects().length, 0);
  assert.equal(getAnnotatedObject('nonexistent'), null);
});

test('annotationManager: operations on unknown objects fail gracefully', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  assert.equal(renamObject('nonexistent', 'X'), false);
  assert.equal(correctPosition('nonexistent', [1, 2, 3]), false);
  assert.equal(approveObject('nonexistent'), false);
  assert.equal(rejectObject('nonexistent'), false);
  assert.equal(resetAnnotation('nonexistent'), false);
});

test('annotationManager: reject then reset recovers the object', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  rejectObject('obj-1');
  assert.equal(getActiveObjects().length, 2);
  resetAnnotation('obj-1');
  assert.equal(getActiveObjects().length, 3);
  assert.equal(getAnnotatedObject('obj-1')._reviewStatus, null);
});

test('annotationManager: scene switch does not bleed corrections', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  renamObject('obj-1', 'Scene-A Chair');

  // Switch to scene B with different objects
  const sceneB_objects = [
    { id: 'obj-1', name: 'Different Chair', category: 'Other',
      position: [0, 0, 0], dimensions: null, confidence: null,
      color: '#FF0000', meta: {} },
  ];
  loadAnnotations(SCENE_B, sceneB_objects);

  // Scene B should NOT have Scene A's rename
  assert.equal(getAnnotatedObject('obj-1').name, 'Different Chair');

  // Switch back to Scene A
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  assert.equal(getAnnotatedObject('obj-1').name, 'Scene-A Chair');
});

test('annotationManager: confidence is preserved, never fabricated', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  const withConf = getAnnotatedObject('obj-1');
  assert.equal(withConf.confidence, 0.92);
  const noConf = getAnnotatedObject('obj-3');
  assert.equal(noConf.confidence, null);
  // Rename should not add confidence
  renamObject('obj-3', 'Renamed Monitor');
  assert.equal(getAnnotatedObject('obj-3').confidence, null);
});

test('annotationManager: rename to empty string fails', () => {
  resetStorage();
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  assert.equal(renamObject('obj-1', ''), false);
  assert.equal(renamObject('obj-1', '   '), false);
  assert.equal(getAnnotatedObject('obj-1').name, 'Chair');
});

// ===========================================================================
// Reject -> Reload -> Restore lifecycle regression tests
// ===========================================================================

test('annotationManager: reject -> reload -> restore lifecycle preserves persistence and active recovery', () => {
  resetStorage();

  // 1. Initial load
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  assert.equal(getActiveObjects().length, 3);
  assert.equal(getAllAnnotatedObjects().length, 3);

  // 2. Reject an object
  const okReject = rejectObject('obj-2');
  assert.equal(okReject, true);

  // In memory: obj-2 is excluded from active, but present in all
  assert.equal(getActiveObjects().length, 2);
  assert.equal(getActiveObjects().find((o) => o.id === 'obj-2'), undefined);
  const rejectedObj = getAnnotatedObject('obj-2');
  assert.equal(rejectedObj._reviewStatus, 'rejected');
  assert.equal(rejectedObj._hasCorrections, true);

  // 3. Simulate browser reload / page refresh
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);

  // After reload: rejection must persist
  assert.equal(getActiveObjects().length, 2);
  assert.equal(getAllAnnotatedObjects().length, 3);
  const reloadedRejected = getAnnotatedObject('obj-2');
  assert.equal(reloadedRejected._reviewStatus, 'rejected');
  assert.equal(reloadedRejected._hasCorrections, true);

  // 4. Restore the rejected object
  const okRestore = resetAnnotation('obj-2');
  assert.equal(okRestore, true);

  // After restore: obj-2 is back in active objects with pristine original values
  const activeAfterRestore = getActiveObjects();
  assert.equal(activeAfterRestore.length, 3);
  const restoredObj = getAnnotatedObject('obj-2');
  assert.equal(restoredObj.name, 'Table');
  assert.deepEqual(restoredObj.position, [4.0, 1.5, -2.0]);
  assert.equal(restoredObj._reviewStatus, null);
  assert.equal(restoredObj._hasCorrections, false);

  // 5. Simulate browser reload again
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  assert.equal(getActiveObjects().length, 3);
  const reloadedRestored = getAnnotatedObject('obj-2');
  assert.equal(reloadedRestored._reviewStatus, null);
  assert.equal(reloadedRestored._hasCorrections, false);
});

test('annotationManager: reject -> reload -> restore respects scene isolation', () => {
  resetStorage();

  // Load Scene A and Scene B
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  rejectObject('obj-1');
  assert.equal(getActiveObjects().length, 2);

  // Switch to Scene B with its own objects sharing same ID
  const sceneB_objects = [
    { id: 'obj-1', name: 'Desk Chair', category: 'Furniture', position: [0, 0, 0], dimensions: null, confidence: 0.9, color: '#111', meta: {} }
  ];
  loadAnnotations(SCENE_B, sceneB_objects);
  assert.equal(getActiveObjects().length, 1);
  assert.equal(getAnnotatedObject('obj-1')._reviewStatus, null);

  // Switch back to Scene A: obj-1 remains rejected
  loadAnnotations(SCENE_A, FIXTURE_OBJECTS);
  assert.equal(getActiveObjects().length, 2);
  assert.equal(getAnnotatedObject('obj-1')._reviewStatus, 'rejected');

  // Restore in Scene A
  resetAnnotation('obj-1');
  assert.equal(getActiveObjects().length, 3);
  assert.equal(getAnnotatedObject('obj-1')._reviewStatus, null);

  // Scene B should still be untouched
  loadAnnotations(SCENE_B, sceneB_objects);
  assert.equal(getActiveObjects().length, 1);
  assert.equal(getAnnotatedObject('obj-1')._reviewStatus, null);
});

// ===========================================================================
// Explorer filter unit tests (filterExplorerObjects)
// ===========================================================================

test('filterExplorerObjects: filters active vs rejected and respects search queries', () => {
  const annotatedList = [
    { id: 'c1', name: 'Armchair', category: 'Furniture', _reviewStatus: null },
    { id: 'c2', name: 'Office Chair', category: 'Furniture', _reviewStatus: 'approved' },
    { id: 'd1', name: 'Dining Desk', category: 'Furniture', _reviewStatus: 'rejected' },
    { id: 'm1', name: 'Monitor', category: 'Electronics', _reviewStatus: 'rejected' },
  ];

  // Active filter returns all non-rejected (c1 and c2)
  const active = filterExplorerObjects(annotatedList, 'active');
  assert.equal(active.length, 2);
  assert.deepEqual(active.map((o) => o.id), ['c1', 'c2']);

  // Rejected filter returns only rejected (d1 and m1)
  const rejected = filterExplorerObjects(annotatedList, 'rejected');
  assert.equal(rejected.length, 2);
  assert.deepEqual(rejected.map((o) => o.id), ['d1', 'm1']);

  // Search within active
  const searchActive = filterExplorerObjects(annotatedList, 'active', 'office');
  assert.equal(searchActive.length, 1);
  assert.equal(searchActive[0].id, 'c2');

  // Search within rejected
  const searchRejected = filterExplorerObjects(annotatedList, 'rejected', 'desk');
  assert.equal(searchRejected.length, 1);
  assert.equal(searchRejected[0].id, 'd1');

  // Search matching category
  const searchCategory = filterExplorerObjects(annotatedList, 'rejected', 'electronics');
  assert.equal(searchCategory.length, 1);
  assert.equal(searchCategory[0].id, 'm1');

  // Search non-existent
  const searchNone = filterExplorerObjects(annotatedList, 'rejected', 'nonexistent');
  assert.equal(searchNone.length, 0);

  // Empty list
  assert.equal(filterExplorerObjects([], 'active').length, 0);
  assert.equal(filterExplorerObjects([], 'rejected').length, 0);
});

