import * as THREE from 'three';
import { normalizeMap, gridToWorld } from './navMap.js';

/** Geometry comes from exactly the same synthetic grid used by routing. */
export async function buildNavigationFixture(config, baseUrl) {
  if (config.id !== 'navigation-test-room' || config.syntheticNavigationFixture !== true) {
    throw new Error('Synthetic navigation geometry is restricted to navigation-test-room');
  }
  const response = await fetch(baseUrl + config.assets.navmap);
  if (!response.ok) throw new Error('Synthetic fixture map unavailable');
  const map = normalizeMap(await response.json(), { allowSynthetic: true, allowSceneUnits: true });
  if (!map.synthetic || map.sceneId !== config.id) throw new Error('Fixture scene/map mismatch');
  const group = new THREE.Group();
  group.name = 'synthetic-navigation-geometry';
  const width = map.size[0] * map.cellSize, depth = map.size[1] * map.cellSize;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({ color: 0x8a9aab, roughness: 1, side: THREE.DoubleSide }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(map.origin[0] + width / 2, map.floorY, map.origin[1] + depth / 2);
  group.add(floor);
  for (let row = 0; row < map.size[1]; row++) for (let col = 0; col < map.size[0]; col++) {
    const value = map.grid[row * map.size[0] + col];
    if (value === 0) continue;
    const [x, , z] = gridToWorld(map, col, row);
    const desk = x >= 6 && x <= 7 && z >= 3.5 && z <= 4.5;
    const height = value === 2 ? 0.04 : desk ? 1.2 : 2.4;
    const box = new THREE.Mesh(new THREE.BoxGeometry(map.cellSize, height, map.cellSize),
      new THREE.MeshStandardMaterial({ color: value === 2 ? 0xe7b45a : desk ? 0x98643e : 0x3d4b60, roughness: 1 }));
    box.position.set(x, map.floorY + height / 2, z);
    group.add(box);
  }
  group.add(new THREE.HemisphereLight(0xffffff, 0x364158, 2));
  const light = new THREE.DirectionalLight(0xffffff, 2);
  light.position.set(3, 7, 4); group.add(light);
  return group;
}
