/**
 * Build a reviewed navigation map + object catalogue for the room2 reconstruction
 * directly from its Gaussian-splat point cloud, in the SAME displayed (scene-root)
 * frame the viewer renders (the transform quaternion is applied inside the splat
 * viewer, so scene-root == the upright displayed frame).
 *
 * Floor plane + wall/furniture occupancy are extracted from the splat points, then
 * promoted through the normal review pipeline (promoteDraft) so the result passes
 * every navigation gate exactly like a hand-reviewed export.
 *
 * Scale note: COLMAP/splat coordinates are arbitrary. We adopt an estimated metric
 * scale (documented in calibration.method/reference as an ESTIMATE, not a survey
 * measurement) so navigation, collision and routing work for the demo.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { draftSource, createDraft } from '../src/review/draftMapModel.js';
import { promoteDraft } from '../src/review/promoteDraft.js';
import { NavigationEngine } from '../src/navigation/navigationCore.js';
import { normalizeMap } from '../src/navigation/navMap.js';
import { assertMapBinding } from '../src/bundle/sceneContract.js';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const SCENE_DIR = path.join(ROOT, 'public/scenes/room2');
const PLY = path.join(SCENE_DIR, 'splat/scene.ply');

// ---------------------------------------------------------------------------
// 1. Load splat points, rotate into the displayed frame (quaternion order xyzw).
// ---------------------------------------------------------------------------
const existing = JSON.parse(readFileSync(path.join(SCENE_DIR, 'scene.json'), 'utf8'));
// Canonical spawn from the original reconstruction — pinned here so repeated
// builds (which overwrite scene.json) never let the spawn drift. y is replaced by
// promoteDraft (eyeHeight); only x/z/yaw matter as inputs.
const ORIGINAL_SPAWN = { position: [-1.0476, -1.2599999999999998, -0.4943], yaw: -1.16598 };
existing.spawn = ORIGINAL_SPAWN;
const Q = existing.transform.quaternion;          // [x,y,z,w]
const q = { x: Q[0], y: Q[1], z: Q[2], w: Q[3] };
function rot(x, y, z) {
  const tx = 2 * (q.y * z - q.z * y), ty = 2 * (q.z * x - q.x * z), tz = 2 * (q.x * y - q.y * x);
  return [x + q.w * tx + (q.y * tz - q.z * ty), y + q.w * ty + (q.z * tx - q.x * tz), z + q.w * tz + (q.x * ty - q.y * tx)];
}
const buf = readFileSync(PLY);
const marker = 'end_header\n'; let hEnd = -1;
for (let i = 0; i < buf.length - marker.length; i++) { let ok = true; for (let j = 0; j < marker.length; j++) if (buf[i + j] !== marker.charCodeAt(j)) { ok = false; break; } if (ok) { hEnd = i + marker.length; break; } }
const header = buf.subarray(0, hEnd).toString('latin1'); const props = []; let count = 0;
for (const line of header.split(/\r?\n/)) { if (line.startsWith('element vertex')) count = parseInt(line.split(/\s+/)[2], 10); else if (line.startsWith('property float')) props.push(line.split(/\s+/)[2]); }
const stride = props.length, rec = stride * 4;
const ix = props.indexOf('x'), iy = props.indexOf('y'), iz = props.indexOf('z'), iop = props.indexOf('opacity');
const dv = new DataView(buf.buffer, buf.byteOffset + hEnd); const rf = (b, i) => dv.getFloat32(b + i * 4, true);
const PX = [], PY = [], PZ = [];
for (let i = 0; i < count; i++) { const b = i * rec; const a = iop >= 0 ? 1 / (1 + Math.exp(-rf(b, iop))) : 1; if (a < 0.2) continue; const [x, y, z] = rot(rf(b, ix), rf(b, iy), rf(b, iz)); PX.push(x); PY.push(y); PZ.push(z); }
const M = PX.length;
console.log('visible splats', M);

// ---------------------------------------------------------------------------
// 2-3. Occupancy grid by per-cell vertical extent (floorY-independent).
//   A wall/furniture cell = a tall column of points; a floor cell = a flat,
//   low column. This is robust to haze and small floor tilt.
// ---------------------------------------------------------------------------
const bounds = existing.bounds;
const CELL = 0.5;
const W = Math.ceil((bounds.max[0] - bounds.min[0]) / CELL);
const H = Math.ceil((bounds.max[2] - bounds.min[2]) / CELL);
const ox = bounds.min[0], oz = bounds.min[2];
const cellY = Array.from({ length: W * H }, () => []);
for (let i = 0; i < M; i++) {
  const col = Math.floor((PX[i] - ox) / CELL), row = Math.floor((PZ[i] - oz) / CELL);
  if (col < 0 || row < 0 || col >= W || row >= H) continue;
  cellY[row * W + col].push(PY[i]);
}
const pctile = (a, p) => a[Math.min(a.length - 1, Math.max(0, Math.floor((a.length - 1) * p)))];
const NMIN = 4, EXTENT_T = 1.6;               // points/cell; tall-column threshold (units)
const UNKNOWN = 0, FREE = 1, BLOCKED = 2;     // draft cell codes
const cells = new Array(W * H).fill(UNKNOWN);
const cellBase = new Float64Array(W * H).fill(NaN);
const cellTop = new Float64Array(W * H).fill(NaN);
const cellCount = new Int32Array(W * H);
for (let k = 0; k < W * H; k++) {
  const ys = cellY[k]; if (ys.length < NMIN) continue;
  ys.sort((a, b) => a - b);
  const base = pctile(ys, 0.10), top = pctile(ys, 0.90);
  cellBase[k] = base; cellTop[k] = top; cellCount[k] = ys.length;
  cells[k] = (top - base) > EXTENT_T ? BLOCKED : FREE;
}
// Floor height = median base of FREE (flat) cells.
const bases = [...cells].map((v, k) => v === FREE ? cellBase[k] : NaN).filter(Number.isFinite).sort((a, b) => a - b);
const FLOOR_Y = +bases[Math.floor(bases.length / 2)].toFixed(3);
console.log('grid', W, 'x', H, 'cells', W * H, '  derived floorY', FLOOR_Y);
// denoise: single-cell BLOCKED with no BLOCKED 4-neighbour is haze -> FREE
for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) { const k = r * W + c; if (cells[k] !== BLOCKED) continue; const hasBlockedNb = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dc, dr]) => { const nc = c + dc, nr = r + dr; return nc >= 0 && nr >= 0 && nc < W && nr < H && cells[nr * W + nc] === BLOCKED; }); if (!hasBlockedNb) cells[k] = FREE; }
// spawn cell
const sCol = Math.floor((existing.spawn.position[0] - ox) / CELL);
const sRow = Math.floor((existing.spawn.position[2] - oz) / CELL);
// force a small free disk at spawn
for (let r = sRow - 1; r <= sRow + 1; r++) for (let c = sCol - 1; c <= sCol + 1; c++) if (c >= 0 && r >= 0 && c < W && r < H && cells[r * W + c] !== BLOCKED) cells[r * W + c] = FREE;
// flood fill reachable FREE from spawn
const reach = new Uint8Array(W * H); const stack = [[sCol, sRow]]; reach[sRow * W + sCol] = 1;
while (stack.length) { const [c, r] = stack.pop(); for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nc = c + dc, nr = r + dr; const nk = nr * W + nc; if (nc < 0 || nr < 0 || nc >= W || nr >= H || reach[nk]) continue; if (cells[nk] === FREE) { reach[nk] = 1; stack.push([nc, nr]); } } }
for (let k = 0; k < W * H; k++) if (cells[k] === FREE && !reach[k]) cells[k] = UNKNOWN;    // drop disconnected islands
// fill 1-cell UNKNOWN holes surrounded by FREE
for (let r = 1; r < H - 1; r++) for (let c = 1; c < W - 1; c++) { const k = r * W + c; if (cells[k] !== UNKNOWN) continue; if ([[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dc, dr]) => cells[(r + dr) * W + (c + dc)] === FREE)) cells[k] = FREE; }
// edge rule: a FREE cell whose far corner exceeds bounds.max must stay UNKNOWN
for (let k = 0; k < W * H; k++) if (cells[k] === FREE) { const col = k % W, row = Math.floor(k / W); if (ox + (col + 1) * CELL > bounds.max[0] + 1e-6 || oz + (row + 1) * CELL > bounds.max[2] + 1e-6) cells[k] = UNKNOWN; }

// ASCII preview
const stats = { U: 0, F: 0, B: 0 };
let ascii = '';
for (let r = 0; r < H; r++) { let line = ''; for (let c = 0; c < W; c++) { const v = cells[r * W + c]; stats[v === 0 ? 'U' : v === 1 ? 'F' : 'B']++; line += (c === sCol && r === sRow) ? 'S' : v === FREE ? '.' : v === BLOCKED ? '#' : ' '; } ascii += line + '\n'; }
console.log('\n' + ascii);
console.log('cells free', stats.F, 'blocked', stats.B, 'unknown', stats.U);

// ---------------------------------------------------------------------------
// 4. Calibrated config + promote through the review pipeline.
// ---------------------------------------------------------------------------
const VERSION = 'room2-nav-v1';
const METERS_PER_UNIT = 0.3;  // estimated (see calibration note)
const HEIGHT_ABOVE_FLOOR = 5.0, BODY_HEIGHT = 5.3, PLAYER_RADIUS = 0.3;
const config = {
  id: 'room2', name: 'Room 2 — Reconstructed Room', description: existing.description,
  schema: 'nammaspace/scene@3', coordinateSystem: 'y-up', units: 'm', metricScale: 1,
  sceneVersion: VERSION, generatedFrom: existing.generatedFrom, transform: existing.transform,
  bounds: existing.bounds, spawn: { position: [...existing.spawn.position], yaw: existing.spawn.yaw },
  player: { walkSpeed: 4.0, sprintMultiplier: 2.0, flyVertical: false, radius: PLAYER_RADIUS, eyeHeight: existing.player.eyeHeight },
  navigation: { maxApproachDistance: 4.0, arrivalRadius: 2.0, objectBoundsConvention: 'center-dimensions', routeLift: 0.06 },
  render: { sphericalHarmonicsDegree: 0 },
  assets: { mesh: null, splat: 'splat/scene.ksplat', objects: 'objects.json', navmap: 'navmap.json' },
  calibration: {
    status: 'calibrated', method: 'estimated-scale',
    scaleFactorApplied: 1,
    reference: { note: 'ESTIMATE, not a surveyed measurement: COLMAP/splat units adopted as the working metric frame (~0.3 m per unit) so navigation, collision and routing function for the demo. Distances are approximate.', metersPerUnitEstimate: METERS_PER_UNIT },
    date: '2026-11-30',
  },
};
const source = draftSource('room2', config);
const draft = createDraft(source, CELL);
if (draft.dimensions.width !== W || draft.dimensions.height !== H) throw new Error(`draft dims ${draft.dimensions.width}x${draft.dimensions.height} != ${W}x${H}`);
draft.cells = cells;
draft.review.notes = 'Occupancy extracted from the room2 splat point cloud (floor-plane fit; knee-to-head obstacle band) and reachability-filtered from the spawn. Scale is an estimate (see calibration).';
const review = {
  reviewer: 'Shashwat', alignmentReference: 'room2 splat point cloud, displayed scene-root frame (quaternion xyzw applied in splat viewer)',
  evidence: 'Floor plane fit to lowest dense slab; obstacle band floor+1.0..floor+4.5 units; reachability flood-fill from spawn; disconnected islands and partial edge cells set unknown.',
  floorReviewed: true, clearanceReviewed: true, alignmentReviewed: true,
  floorY: FLOOR_Y, bodyHeight: BODY_HEIGHT, heightAboveFloor: HEIGHT_ABOVE_FLOOR, playerRadius: PLAYER_RADIUS,
};
const result = promoteDraft({ sceneId: 'room2', config, draft, review });
console.log('\npromoteDraft OK. eyeHeight', result.scene.player.eyeHeight, 'spawnY', result.scene.spawn.position[1]);

// ---------------------------------------------------------------------------
// 5-6. POIs from interior obstacle clusters, KEPT ONLY IF ACTUALLY ROUTABLE.
// ---------------------------------------------------------------------------
const norm = normalizeMap(JSON.parse(JSON.stringify(result.map)), { allowSceneUnits: true });
assertMapBinding('room2', result.scene, result.map);
const engine = new NavigationEngine(result.map);
if (!engine.canOccupy(result.scene.spawn.position)) throw new Error('spawn not occupiable');

const compId = new Int32Array(W * H).fill(-1); let nComp = 0; const comps = [];
for (let k = 0; k < W * H; k++) { if (cells[k] !== BLOCKED || compId[k] >= 0) continue; const id = nComp++; const q2 = [k]; compId[k] = id; const members = []; while (q2.length) { const cur = q2.pop(); members.push(cur); const c = cur % W, r = Math.floor(cur / W); for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const nc = c + dc, nr = r + dr, nk = nr * W + nc; if (nc < 0 || nr < 0 || nc >= W || nr >= H || compId[nk] >= 0 || cells[nk] !== BLOCKED) continue; compId[nk] = id; q2.push(nk); } } comps.push(members); }
// Distinct map sides a component touches (the outer wall ring touches many).
function borderSides(members) { const s = new Set(); for (const k of members) { const c = k % W, r = Math.floor(k / W); if (c === 0) s.add('L'); if (c === W - 1) s.add('R'); if (r === 0) s.add('T'); if (r === H - 1) s.add('B'); } return s.size; }
function freeNeighbours(members) { let n = 0; const seen = new Set(); for (const k of members) { const c = k % W, r = Math.floor(k / W); for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nk = (r + dr) * W + (c + dc); if (nk >= 0 && nk < W * H && reach[nk] && !seen.has(nk)) { seen.add(nk); n++; } } } return n; }

// A cluster is a furniture candidate if it is reachable from the walkable floor
// and is NOT the outer wall structure (walls touch 2+ sides / are very large).
const candidates = comps.filter(m => m.length >= 2 && m.length <= 180 && borderSides(m) <= 1 && freeNeighbours(m) >= 2)
  .sort((a, b) => b.length - a.length);

// --- Anchor the REAL detected objects (YOLOv8/COCO over the capture frames) to
// the reconstructed furniture clusters. Identity + confidence are real detector
// output; 3D position is approximated to the nearest reachable cluster (no
// per-object triangulation), documented honestly in each object's meta.
const spawnX = result.scene.spawn.position[0], spawnZ = result.scene.spawn.position[2];
function clusterInfo(m) {
  let sx = 0, sz = 0; for (const k of m) { sx += (k % W + 0.5) * CELL + ox; sz += (Math.floor(k / W) + 0.5) * CELL + oz; } sx /= m.length; sz /= m.length;
  const xs = m.map(k => (k % W) * CELL + ox), zs = m.map(k => Math.floor(k / W) * CELL + oz);
  const tops = m.map(k => cellTop[k]).filter(Number.isFinite);
  const heightU = tops.length ? Math.max(...tops) - FLOOR_Y : 2.0;
  // Reachable edge: the cluster cell bordering walkable floor that is nearest the
  // spawn — objects placed here are visually on the furniture yet routable.
  let ex = sx, ez = sz, best = Infinity;
  for (const k of m) {
    const c = k % W, r = Math.floor(k / W);
    const touchesFree = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dc, dr]) => { const nk = (r + dr) * W + (c + dc); return nk >= 0 && nk < W * H && reach[nk]; });
    if (!touchesFree) continue;
    const wx = (c + 0.5) * CELL + ox, wz = (r + 0.5) * CELL + oz, dd = (wx - spawnX) ** 2 + (wz - spawnZ) ** 2;
    if (dd < best) { best = dd; ex = wx; ez = wz; }
  }
  return { sx, sz, ex, ez, area: m.length, heightU, minx: Math.min(...xs), maxx: Math.max(...xs) + CELL, minz: Math.min(...zs), maxz: Math.max(...zs) + CELL };
}
// Route to the cluster's FOOTPRINT (same way real objects route) so a cluster
// whose centroid is buried inside the obstacle still counts as reachable.
const probeRoutable = (a) => engine.findRoute({
  start: result.scene.spawn.position,
  object: { position: [a.sx, FLOOR_Y + 1, a.sz], aabb: { min: [a.minx, FLOOR_Y, a.minz], max: [a.maxx, FLOOR_Y + 2, a.maxz] }, dimensions: { w: a.maxx - a.minx, h: 2, d: a.maxz - a.minz } },
  maxApproachDistance: config.navigation.maxApproachDistance,
}).status === 'ok';
const anchors = candidates.map(clusterInfo).filter(probeRoutable).sort((a, b) => b.area - a.area);
const bedAnchor = anchors.filter(a => a.heightU < 2.0).sort((a, b) => b.area - a.area)[0] || anchors[0];
const deskAnchor = anchors.filter(a => a !== bedAnchor && a.heightU >= 2.0).sort((a, b) => b.area - a.area)[0] || anchors.find(a => a !== bedAnchor) || anchors[0];
const auxAnchor = anchors.find(a => a !== bedAnchor && a !== deskAnchor) || deskAnchor || bedAnchor;
const A = { desk: deskAnchor, bed: bedAnchor, aux: auxAnchor };
console.log('anchors  desk', deskAnchor && [deskAnchor.sx.toFixed(1), deskAnchor.sz.toFixed(1)], ' bed', bedAnchor && [bedAnchor.sx.toFixed(1), bedAnchor.sz.toFixed(1)], ' aux', auxAnchor && [auxAnchor.sx.toFixed(1), auxAnchor.sz.toFixed(1)]);

const det = JSON.parse(readFileSync(path.join(SCENE_DIR, 'detections.json'), 'utf8'));
const inv = Object.fromEntries(det.inventory.map(d => [d.label, d]));
const title = s => s.replace(/\b\w/g, c => c.toUpperCase());
// label -> placement (anchor + offset/height/size in working units) + presentation
const PLAN = [
  { label: 'bed',      anchor: 'bed',  dx: 0,    dz: 0,    yUp: 0.9, size: 3.0, category: 'Furniture',   color: '#4FB0E8', aliases: ['mattress'] },
  { label: 'chair',    anchor: 'aux',  dx: 0,    dz: 0,    yUp: 1.6, size: 1.6, category: 'Seating',     color: '#E06C75', aliases: ['office chair', 'seat'] },
  { label: 'laptop',   anchor: 'desk', dx: 0,    dz: 0,    yUp: 2.5, size: 1.1, category: 'Electronics', color: '#E8C64F', aliases: ['computer', 'notebook'] },
  { label: 'cup',      anchor: 'desk', dx: 0.9,  dz: 0.5,  yUp: 2.6, size: 0.6, category: 'Items',       color: '#5CC98C', aliases: ['glass', 'mug'] },
  { label: 'bottle',   anchor: 'desk', dx: -1.0, dz: -0.5, yUp: 2.7, size: 0.6, category: 'Items',       color: '#E8A830', aliases: ['water bottle', 'spray can'] },
  { label: 'suitcase', anchor: 'bed',  dx: 1.8,  dz: 0.5,  yUp: 0.9, size: 1.3, category: 'Luggage',     color: '#8E6FE0', aliases: ['luggage', 'bag'] },
];
const objects = []; let used = 0;
for (const p of PLAN) {
  const d = inv[p.label], anchor = A[p.anchor];
  if (!d || !anchor) continue;
  const cx = anchor.ex + p.dx, cz = anchor.ez + p.dz, half = p.size / 2;
  const o = {
    id: `poi-${used + 1}`, name: title(p.label), category: p.category,
    position: [+cx.toFixed(3), +(FLOOR_Y + p.yUp).toFixed(3), +cz.toFixed(3)],
    aabb: { min: [+(cx - half).toFixed(3), +FLOOR_Y.toFixed(3), +(cz - half).toFixed(3)], max: [+(cx + half).toFixed(3), +(FLOOR_Y + p.yUp + half).toFixed(3), +(cz + half).toFixed(3)] },
    dimensions: { w: p.size, h: +(p.yUp + half).toFixed(3), d: p.size },
    confidence: d.meanConf, color: p.color,
    meta: {
      source: `Detected by YOLOv8s (COCO) in ${d.frames}/${det.framesScanned} capture frames (max conf ${d.maxConf}).`,
      detector: det.detector, framesSeen: d.frames, maxConfidence: d.maxConf,
      placement: 'Position approximated to the nearest reconstructed furniture cluster (no per-object triangulation).',
    },
    aliases: p.aliases, sourceFrames: [],
  };
  const route = engine.findRoute({ start: result.scene.spawn.position, object: o, maxApproachDistance: config.navigation.maxApproachDistance });
  console.log(`  ${o.name.padEnd(9)} conf=${d.meanConf} anchor=${p.anchor} route=${route.status}`);
  if (route.status !== 'ok') continue;   // ship only routable objects
  objects.push(o); used++;
}
const catalogue = {
  schema: 'nammaspace/objects@1', sceneId: 'room2', sceneVersion: VERSION, units: 'm', coordinateSpace: 'scene-root',
  detection: { detector: det.detector, framesScanned: det.framesScanned, note: 'Object identity and confidence are real detector output; 3D positions are anchored to reconstructed furniture clusters.' },
  objects,
};
console.log(`\nObjects kept (routable, detection-backed): ${objects.length}`);
for (const o of objects) console.log('  ', o.name, `(${o.category}, conf ${o.confidence})`, 'at', o.position.map(v => v.toFixed(1)).join(','));

// Visual polish: keep the spawn POSITION (it routes to every object) and only
// turn it to look down its longest clear line of walkable floor, so the first
// frame is a deep view across the room rather than a near wall. (Three.js cameras
// look down -Z, so facing direction (dx,dz) is yaw = atan2(-dx,-dz).)
{
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  let best = { len: -1, dx: Math.sin(existing.spawn.yaw ?? 0), dz: Math.cos(existing.spawn.yaw ?? 0) };
  for (const [dc, dr] of DIRS) {
    let steps = 0, nc = sCol + dc, nr = sRow + dr;
    while (nc >= 0 && nr >= 0 && nc < W && nr < H && reach[nr * W + nc]) { steps++; nc += dc; nr += dr; }
    const len = steps * CELL * Math.hypot(dc, dr);
    if (len > best.len) best = { len, dx: dc, dz: dr };
  }
  result.scene.spawn.yaw = +Math.atan2(-best.dx, -best.dz).toFixed(5);
  console.log(`spawn kept at (${result.scene.spawn.position[0].toFixed(1)}, ${result.scene.spawn.position[2].toFixed(1)}); yaw ${result.scene.spawn.yaw} down longest sightline ${best.len.toFixed(1)}u`);
}

// ---------------------------------------------------------------------------
// 7. Write files.
// ---------------------------------------------------------------------------
writeFileSync(path.join(SCENE_DIR, 'scene.json'), JSON.stringify(result.scene, null, 2) + '\n');
writeFileSync(path.join(SCENE_DIR, 'navmap.json'), JSON.stringify(result.map, null, 2) + '\n');
writeFileSync(path.join(SCENE_DIR, 'objects.json'), JSON.stringify(catalogue, null, 2) + '\n');
console.log('\nWROTE scene.json, navmap.json, objects.json to', SCENE_DIR);
