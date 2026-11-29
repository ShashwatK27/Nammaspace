import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalizeMap, encodeGrid } from '../../viewer/src/navigation/navMap.js';

export function compileFloorPlan(plan, options = {}) {
  const rows = plan.rows;
  if (!Array.isArray(rows) || !rows.length || rows.some((r) => typeof r !== 'string' || !r.length || r.length !== rows[0].length || /[^.#?]/.test(r))) {
    throw new Error('rows must have equal-length strings containing only . (reviewed free), # (obstacle), ? (unknown)');
  }
  const grid = [...rows.join('')].map((c) => ({ '.': 0, '#': 1, '?': 2 })[c]);
  const { rows: unused, ...metadata } = plan;
  const map = {
    ...metadata, schema: 'nammaspace/navmap@1',
    size: [rows[0].length, rows.length], dimensions: [rows[0].length, rows.length],
    resolution: plan.cellSize, inflated: false, grid,
  };
  const checked = normalizeMap(map, { ...options, allowSynthetic: plan.synthetic === true });
  return { ...checked, grid: encodeGrid(checked.grid) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const [source, destination, flag] = process.argv.slice(2);
    if (flag && flag !== '--scene-units') throw new Error('Unknown option');
    if (!source || !destination) throw new Error('Usage: node navigation/tools/build-map.mjs floorplan.json navmap.json');
    const result = compileFloorPlan(JSON.parse(await readFile(source, 'utf8')), { allowSceneUnits: flag === '--scene-units' });
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, JSON.stringify(result, null, 2) + '\n');
    console.log(`${result.synthetic ? 'SYNTHETIC TEST MAP' : 'Reviewed map'}: ${result.sceneId}, ${result.size.join(' x ')} cells -> ${destination}`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
