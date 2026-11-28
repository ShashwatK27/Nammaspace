import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFloorPlan } from '../tools/build-map.mjs';
import { normalizeMap, worldToGrid, gridToWorld, encodeGrid, decodeGrid } from '../../viewer/src/navigation/navMap.js';
import { NavigationEngine } from '../../viewer/src/navigation/navigationCore.js';
import { createNavigationService } from '../../viewer/src/navigation/navigationService.js';

function fixture(rows, overrides = {}) {
  return compileFloorPlan({ sceneId: 'unit-test', synthetic: true, units: 'm', coordinateSpace: 'viewer-world', origin: [0, 0], rotation: 0, cellSize: 1, floorY: 0, yRange: [0, 1.8], playerRadius: 0.2, rows, ...overrides });
}
const open = () => fixture(['......', '......', '......', '......', '......', '......']);
const engine = (map) => new NavigationEngine(map, { allowSynthetic: true });
const point = (x, z) => [x, 0, z];
function validSegments(nav, route) {
  assert.equal(route.status, 'ok');
  for (let i = 1; i < route.waypoints.length; i++) assert.ok(nav.canMove(route.waypoints[i - 1], route.waypoints[i]));
}

test('base64 occupancy round trip', () => assert.deepEqual([...decodeGrid(encodeGrid([0, 1, 2, 0]))], [0, 1, 2, 0]));
test('reject malformed base64, occupancy and grid dimensions', () => {
  for (const grid of ['oops!', [0, 1, 7], [0, 1, -1], [0, 1, 1.1], new Uint8Array(2)]) assert.throws(() => normalizeMap({ ...open(), grid }, { allowSynthetic: true }));
});
test('synthetic maps need explicit opt-in', () => assert.throws(() => new NavigationEngine(open()), /Synthetic/));
test('real maps require documented review and metric coordinates', () => {
  assert.throws(() => new NavigationEngine({ ...open(), synthetic: false }), /review/);
  assert.throws(() => engine({ ...open(), units: 'arbitrary' }), /metres/);
  const verified = { ...open(), synthetic: false, verification: { approved: true, reviewer: 'Fixture reviewer', alignmentReference: 'Test-only reference' } };
  assert.doesNotThrow(() => new NavigationEngine(verified));
});
test('aliases must agree; double inflation and smaller player radius are rejected', () => {
  assert.throws(() => engine({ ...open(), resolution: 2 }), /resolution/);
  assert.throws(() => engine({ ...open(), dimensions: [3, 3] }), /dimensions/);
  assert.throws(() => engine({ ...open(), inflated: true }), /raw occupancy/);
  assert.throws(() => new NavigationEngine(open(), { allowSynthetic: true, playerRadius: 0.1 }), /smaller/);
});
test('row-major cell centres round trip with translated rotated origin', () => {
  const map = normalizeMap({ ...open(), origin: [12, -7], rotation: 0.63 }, { allowSynthetic: true });
  for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) assert.deepEqual(worldToGrid(map, gridToWorld(map, c, r)), [c, r]);
});
test('positive map yaw matches Three.js Y rotation', () => {
  const map = normalizeMap({ ...open(), rotation: Math.PI / 2 }, { allowSynthetic: true });
  const p = gridToWorld(map, 1, 0);
  assert.ok(Math.abs(p[0] - 0.5) < 1e-8 && Math.abs(p[2] + 1.5) < 1e-8);
});
test('unknown, outside-map, touching, and invalid coordinates are blocked', () => {
  const nav = engine(fixture(['......', '..?##.', '......', '......']));
  for (const p of [point(2.5, 1.5), point(-1, 2), point(6.1, 2), point(0.2, 2), point(NaN, 2), [2, 2]]) assert.equal(nav.canOccupy(p), false);
  assert.equal(nav.canOccupy(point(1.5, 2.5)), true);
});
test('player footprint blocks centres with inadequate wall clearance', () => {
  const nav = engine(fixture(['......', '..#...', '......', '......']));
  assert.equal(nav.canOccupy(point(1.9, 1.5)), false);
  assert.equal(nav.canOccupy(point(1.7, 1.5)), true);
  assert.ok(Math.abs(nav.clearanceAt(point(1.7, 1.5)) - 0.3) < 1e-8);
});
test('swept movement rejects tunnelling even with valid endpoints', () => {
  const nav = engine(fixture(['...#...', '...#...', '...#...', '...#...', '...#...']));
  assert.ok(nav.canOccupy(point(1.5, 2.5)) && nav.canOccupy(point(5.5, 2.5)));
  assert.equal(nav.canMove(point(1.5, 2.5), point(5.5, 2.5)), false);
});
test('swept circle rejects corner grazing with clear centre line', () => {
  const nav = engine(fixture(['......', '..#...', '......', '......']));
  assert.equal(nav.canMove(point(1.5, 2.1), point(3.5, 2.1)), false);
  assert.equal(nav.canMove(point(1.5, 2.3), point(3.5, 2.3)), true);
});
test('zero-length movement requires a valid footprint', () => {
  const nav = engine(open());
  assert.equal(nav.canMove(point(2, 2), point(2, 2)), true);
  assert.equal(nav.canMove(point(0, 0), point(0, 0)), false);
});
test('straight route retains exact endpoints and returns metres', () => {
  const nav = engine(open()), start = point(1.2, 1.3), goal = point(4.1, 4.6);
  const route = nav.findRoute({ start, goal });
  validSegments(nav, route);
  assert.deepEqual(route.waypoints, [start, goal]);
  assert.ok(Math.abs(route.distance - Math.hypot(2.9, 3.3)) < 1e-8);
});
test('route detours around furniture and simplification stays valid', () => {
  const nav = engine(fixture(['........', '..###...', '..###...', '..###...', '........', '........']));
  const request = { start: point(1.5, 2.5), goal: point(6.5, 2.5) };
  const raw = nav.findRoute({ ...request, simplify: false }), simple = nav.findRoute(request);
  validSegments(nav, raw); validSegments(nav, simple);
  assert.ok(simple.distance > 5 && simple.waypoints.length < raw.waypoints.length);
});
test('a blocked doorway produces No route available', () => {
  const nav = engine(fixture(['...#...', '...#...', '...#...', '...#...', '...#...']));
  const result = nav.findRoute({ start: point(1.5, 2.5), goal: point(5.5, 2.5) });
  assert.equal(result.status, 'unreachable'); assert.equal(result.message, 'No route available.');
});
test('route goes through an open doorway', () => {
  const nav = engine(fixture(['...#...', '...#...', '.......', '...#...', '...#...']));
  validSegments(nav, nav.findRoute({ start: point(1.5, 1.5), goal: point(5.5, 1.5) }));
});
test('a narrow doorway is closed for a wider player', () => {
  const nav = engine(fixture(['...#...', '...#...', '.......', '...#...', '...#...'], { playerRadius: 0.51 }));
  assert.equal(nav.findRoute({ start: point(1.5, 1.5), goal: point(5.5, 1.5) }).status, 'unreachable');
});
test('diagonally touching free cells cannot cut blocked corners', () => {
  const nav = engine(fixture(['.?', '?.'], { playerRadius: 0 }));
  assert.equal(nav.findRoute({ start: point(0.5, 0.5), goal: point(1.5, 1.5) }).status, 'unreachable');
});
test('blocked endpoints are rejected without snapping through walls', () => {
  const nav = engine(fixture(['......', '..#...', '......', '......']));
  assert.equal(nav.findRoute({ start: point(2.5, 1.5), goal: point(4.5, 2.5) }).reason, 'invalid-start');
  assert.equal(nav.findRoute({ start: point(1.5, 2.5), goal: point(2.5, 1.5) }).reason, 'invalid-goal');
});
test('same start and goal gives one valid waypoint', () => {
  const route = engine(open()).findRoute({ start: point(2, 2), goal: point(2, 2) });
  assert.equal(route.distance, 0); assert.equal(route.waypoints.length, 1);
});
test('object approach stays outside object and preserves its marker', () => {
  const nav = engine(open());
  const object = { id: 'desk', marker: [3, 0.8, 3], aabb: { min: [2, 0, 2], max: [4, 1, 4] } };
  const before = JSON.stringify(object), route = nav.findRoute({ start: point(1.5, 3.5), object });
  validSegments(nav, route);
  assert.equal(route.objectId, 'desk');
  assert.ok(route.approachPoint[0] < 2 || route.approachPoint[0] > 4 || route.approachPoint[2] < 2 || route.approachPoint[2] > 4);
  assert.equal(JSON.stringify(object), before);
});
test('new object footprint blocks routing even on a previously free map', () => {
  const nav = engine(open());
  const object = { id: 'new-desk', aabb: { min: [2, 0, 2], max: [4, 1, 4] } };
  const route = nav.findRoute({ start: point(1.5, 3.5), object });
  const overlay = new NavigationEngine(open(), { allowSynthetic: true, extraObstacles: [[2, 2, 4, 4]] });
  validSegments(overlay, route);
  assert.equal(nav.canOccupy(point(3, 3)), true); // no mutation of registered map
});
test('object on another floor and unreachable object have clear failures', () => {
  const nav = engine(fixture(['...#...', '...#...', '...#...', '...#...', '...#...']));
  assert.equal(nav.findRoute({ start: point(1.5, 2.5), object: { aabb: { min: [5, 3, 2], max: [6, 4, 3] } } }).reason, 'object-outside-floor-slab');
  assert.equal(nav.findRoute({ start: point(1.5, 2.5), object: { aabb: { min: [5, 0, 2], max: [6, 1, 3] } } }).status, 'unreachable');
});
test('approach search selects the reachable side of an object in a divider', () => {
  const nav = engine(fixture(['..........', '....#.....', '....#.....', '....#.....', '....#.....', '....#.....', '..........', '..........']));
  const object = { id: 'shelf', aabb: { min: [4, 0, 2], max: [5, 1, 4] } };
  const route = nav.findRoute({ start: point(6.5, 2.5), object });
  validSegments(nav, route);
  assert.ok(route.approachPoint[0] > 5);
});
test('routing and collision agree for translated rotated maps', () => {
  const nav = engine(fixture(['...#...', '...#...', '.......', '...#...', '...#...'], { origin: [-8, 11], rotation: -0.73 }));
  const start = gridToWorld(nav.map, 1, 1), goal = gridToWorld(nav.map, 5, 1);
  assert.equal(nav.canMove(start, goal), false);
  validSegments(nav, nav.findRoute({ start, goal }));
});
test('service fails closed on missing maps and refreshes existing checkers', () => {
  const service = createNavigationService({ allowSynthetic: true }), check = service.getCollisionChecker('unit-test');
  assert.equal(check(point(1.5, 1.5), point(4.5, 1.5)), false);
  assert.equal(service.findRoute('unit-test', {}).status, 'unavailable');
  service.registerMap(open());
  assert.equal(check(point(1.5, 1.5), point(4.5, 1.5)), true);
  service.registerMap(fixture(['...#..', '...#..', '...#..', '...#..', '...#..', '...#..']));
  assert.equal(check(point(1.5, 1.5), point(4.5, 1.5)), false);
  service.unregisterMap('unit-test');
  assert.equal(check.canOccupy(point(1.5, 1.5)), false);
});
test('returned map edits cannot silently stale the collision data', () => {
  const service = createNavigationService({ allowSynthetic: true }); service.registerMap(open());
  const map = service.getMap('unit-test'); map.grid.fill(1);
  assert.equal(service.getCollisionChecker('unit-test').canOccupy(point(2, 2)), true);
});
test('malformed floor plans, metadata, and nonfinite query inputs are rejected', () => {
  assert.throws(() => fixture(['....', '..x.']), /rows/);
  assert.throws(() => fixture(['....', '...']), /rows/);
  assert.throws(() => engine({ ...open(), yRange: [2, 1] }), /yRange/);
  assert.throws(() => engine(open()).findRoute({ start: [NaN, 0, 1], goal: point(2, 2) }), /finite/);
});
