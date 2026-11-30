import { mkdir, writeFile } from 'node:fs/promises';
import { compileFloorPlan } from './build-map.mjs';
import { createNavigationService } from '../../viewer/src/navigation/navigationService.js';
import { createViewerNavigationProvider, toViewerMap } from '../../viewer/src/navigation/viewerNavigationBridge.js';

const options = { allowSynthetic: true, allowSceneUnits: true };
const plan = {
  sceneId: 'synthetic-bridge-test', synthetic: true,
  units: 'scene-units', scaleVerified: false, coordinateSpace: 'scene-root',
  origin: [0, 0], rotation: 0, cellSize: 1, playerRadius: 0.2,
  floorY: 0, yRange: [0, 2],
  rows: ['...#...', '...#...', '.......', '...#...', '.?.#...'],
};
const map = compileFloorPlan(plan, options);
const service = createNavigationService(options); service.registerMap(map);
const provider = createViewerNavigationProvider(service);
const start = [1.5, 1.6, 1.5], approachPoint = [5.5, 0, 1.5];
const route = await provider.findRoute({ sceneId: plan.sceneId, start, destinationId: 'test-target', approachPoint });
const missing = await provider.findRoute({ sceneId: 'room2', start, destinationId: 'test-target', approachPoint });
const check = provider.getCollisionChecker(plan.sceneId);
const wallCrossingAllowed = check(start, approachPoint);
if (route.status !== 'success' || route.units !== 'scene-units' || missing.status !== 'unavailable' || wallCrossingAllowed) {
  throw new Error('Bridge demo acceptance failed');
}
for (let i = 1; i < route.waypoints.length; i++) {
  if (!check(route.waypoints[i - 1], route.waypoints[i])) throw new Error('Route crosses blocked space');
}
const out = new URL('../generated/', import.meta.url); await mkdir(out, { recursive: true });
const report = { synthetic: true, warning: 'Invented test layout. Not a map of room2.', route, wallCrossingAllowed, missingRealRoom: missing };
for (const [name, content] of Object.entries({
  'scene-units-navmap.json': map,
  'viewer-map.json': toViewerMap(map, options),
  'bridge-results.json': report,
})) await writeFile(new URL(name, out), JSON.stringify(content, null, 2) + '\n');

const size = 64, left = 40, top = 100;
let cells = '';
for (let row = 0; row < plan.rows.length; row++) for (let col = 0; col < plan.rows[0].length; col++) {
  const color = { '.': '#eef3f8', '#': '#3d4b60', '?': '#e7b45a' }[plan.rows[row][col]];
  cells += `<rect x="${left + col * size}" y="${top + row * size}" width="${size}" height="${size}" fill="${color}" stroke="#cbd5e1"/>`;
}
const xy = point => [left + point[0] * size, top + point[2] * size];
const startXY = xy(start), goalXY = xy(approachPoint);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="530" viewBox="0 0 560 530">
<rect width="560" height="530" fill="white"/>
<g font-family="Arial, sans-serif" fill="#17243a">
<text x="40" y="34" font-size="22" font-weight="bold">Navigation bridge demo</text>
<text x="40" y="60" font-size="14">Synthetic test layout; not room2. Distances are scene units.</text>
<text x="40" y="82" font-size="13">Dark: blocked. Amber: unknown and blocked.</text>
${cells}
<polyline points="${route.waypoints.map(p => xy(p).join(',')).join(' ')}" fill="none" stroke="#087db5" stroke-width="5" stroke-linejoin="round"/>
<circle cx="${startXY[0]}" cy="${startXY[1]}" r="7" fill="#08764f"/>
<text x="${startXY[0] - 16}" y="${startXY[1] - 15}" font-size="13">Start</text>
<circle cx="${goalXY[0]}" cy="${goalXY[1]}" r="7" fill="#c97409"/>
<text x="${goalXY[0] - 20}" y="${goalXY[1] - 15}" font-size="13">Target</text>
<text x="40" y="452" font-size="14">Route: ${route.distance.toFixed(2)} scene units. Straight wall crossing: blocked.</text>
<text x="40" y="477" font-size="13">Converted floor map validates against the viewer contract.</text>
<text x="40" y="502" font-size="13">Real-room calibration, occupancy review and browser checks remain.</text>
</g></svg>`;
await writeFile(new URL('bridge-demo.svg', out), svg);
console.log(JSON.stringify({ route: route.status, units: route.units, wallCrossingAllowed, missingRoom2: missing.status, outputs: 'navigation/generated/bridge-demo.svg and bridge-results.json' }, null, 2));
