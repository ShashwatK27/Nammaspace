import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { compileFloorPlan } from './build-map.mjs';
import { NavigationEngine } from '../../viewer/src/navigation/navigationCore.js';

const plan = JSON.parse(await readFile(new URL('../examples/synthetic-floorplan.json', import.meta.url), 'utf8'));
const map = compileFloorPlan(plan);
const nav = new NavigationEngine(map, { allowSynthetic: true });
const start = [1.125, 0, 3.125];
const object = { id: 'synthetic-desk', marker: [6.5, 0.7, 4], aabb: { min: [6, 0, 3.5], max: [7, 1.2, 4.5] } };
const route = nav.findRoute({ start, object });
const noRoute = nav.findRoute({ start, goal: [6.625, 0, 1.125] });
const tunnelMoveAllowed = nav.canMove([3.125, 0, 1.125], [5.125, 0, 1.125]);
if (route.status !== 'ok' || noRoute.status !== 'unreachable' || tunnelMoveAllowed !== false) throw new Error('Demo acceptance failed');
for (let i = 1; i < route.waypoints.length; i++) if (!nav.canMove(route.waypoints[i - 1], route.waypoints[i])) throw new Error('Invalid route segment');
const report = { synthetic: true, warning: 'Invented test layout; not a verified map of the captured room.', start, object, route, disconnectedDestination: noRoute, wallTunnellingMoveAllowed: tunnelMoveAllowed };
const outDir = new URL('../generated/', import.meta.url);
await mkdir(outDir, { recursive: true });
await writeFile(new URL('synthetic-navmap.json', outDir), JSON.stringify(map, null, 2) + '\n');
await writeFile(new URL('demo-results.json', outDir), JSON.stringify(report, null, 2) + '\n');

// Exact schematic: every displayed cell comes directly from the tested grid.
const unit = 22, left = 36, top = 105, [cols, rows] = map.size;
const xy = (p) => [left + p[0] / map.cellSize * unit, top + p[2] / map.cellSize * unit];
let cells = '';
for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
  const state = plan.rows[row][col], color = { '#': '#465469', '.': '#edf3f6', '?': '#e4b95f' }[state];
  cells += `<rect x="${left + col * unit}" y="${top + row * unit}" width="${unit}" height="${unit}" fill="${color}" stroke="#c9d3dc" stroke-width="0.5"/>`;
}
const path = route.waypoints.map((p) => xy(p).join(',')).join(' ');
const s = xy(start), a = xy(route.approachPoint), marker = xy(object.marker), unreachable = xy([6.625, 0, 1.125]);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="780" height="650" viewBox="0 0 780 650">
<rect width="780" height="650" fill="#fff"/>
<g font-family="Arial, sans-serif" fill="#162436">
<text x="36" y="34" font-size="23" font-weight="bold">NammaSpace: navigation core test</text>
<text x="36" y="59" font-size="14" fill="#865112">SYNTHETIC LAYOUT — not the captured room</text>
<text x="36" y="82" font-size="13">Free floor · dark obstacles · amber unknown cells (blocked)</text>
${cells}
<polyline points="${path}" fill="none" stroke="#027eab" stroke-width="4" stroke-linejoin="round"/>
<circle cx="${s[0]}" cy="${s[1]}" r="7" fill="#006f53"/><text x="${s[0] - 18}" y="${s[1] + 24}" font-size="12">Start</text>
<circle cx="${a[0]}" cy="${a[1]}" r="7" fill="#027eab"/>
<text x="${a[0] - 65}" y="${a[1] - 15}" font-size="12" fill="#024b68">Reachable approach</text>
<circle cx="${marker[0]}" cy="${marker[1]}" r="5" fill="#fff"/>
<text x="${marker[0] - 14}" y="${marker[1] + 23}" font-size="12" fill="#fff">Desk</text>
<path d="M ${unreachable[0] - 6} ${unreachable[1] - 6} l 12 12 m -12 0 l 12 -12" stroke="#c53535" stroke-width="3"/>
<text x="${unreachable[0] - 37}" y="${unreachable[1] + 29}" font-size="11" fill="#a42b2b">Unreachable</text>
<text x="36" y="578" font-size="14">Route: ${route.distance.toFixed(2)} m · player diameter: 0.50 m · grid cell: 0.25 m</text>
<text x="36" y="603" font-size="13">Checked: doorway passage, furniture clearance, disconnected area, wall tunnelling.</text>
<text x="36" y="627" font-size="12" fill="#536478">Evidence for algorithm behaviour only. Real-room alignment and frontend integration remain pending.</text>
</g></svg>`;
await writeFile(new URL('navigation-demo.svg', outDir), svg);
console.log(JSON.stringify({ synthetic: true, route: route.status, distanceMetres: route.distance, disconnected: noRoute.status, wallTunnellingMoveAllowed: tunnelMoveAllowed, outputs: 'navigation/generated/' }, null, 2));
