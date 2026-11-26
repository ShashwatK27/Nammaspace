/**
 * Mock object data adapter.
 *
 * Provides a static catalogue of indoor objects positioned inside the room2
 * scene bounds (≈ [-7, -9, -10] to [14, 5, 6]). When real AI detection is
 * wired in later, only this module needs to change — the rest of the UI
 * consumes the same shape.
 *
 * Each object carries:
 *   id         — stable, URL-safe identifier
 *   name       — human label
 *   category   — coarse grouping for the explorer sidebar
 *   position   — [x, y, z] in scene coordinates (y-up)
 *   dimensions — { w, h, d } in scene units (approx.)
 *   meta       — key/value bag shown in the inspector
 *   color      — hex tint for the 3D marker
 */

const OBJECTS = [
  {
    id: 'desk-main',
    name: 'Study Desk',
    category: 'Furniture',
    position: [2.0, -2.5, -3.0],
    dimensions: { w: 1.4, h: 0.75, d: 0.7 },
    meta: { material: 'Engineered wood', condition: 'Good', notes: 'L-shaped, corner placement' },
    color: '#D4915A',
  },
  {
    id: 'chair-desk',
    name: 'Office Chair',
    category: 'Furniture',
    position: [1.2, -3.0, -2.4],
    dimensions: { w: 0.6, h: 1.1, d: 0.6 },
    meta: { material: 'Mesh + plastic', condition: 'Fair', notes: 'Swivel base, adjustable height' },
    color: '#4A6FA5',
  },
  {
    id: 'bookshelf-01',
    name: 'Bookshelf',
    category: 'Furniture',
    position: [5.5, -1.8, -4.5],
    dimensions: { w: 0.9, h: 1.8, d: 0.35 },
    meta: { material: 'Plywood', condition: 'Good', notes: '4 shelves, partially filled' },
    color: '#8B6F47',
  },
  {
    id: 'monitor-01',
    name: 'Monitor',
    category: 'Electronics',
    position: [2.4, -1.9, -3.2],
    dimensions: { w: 0.6, h: 0.4, d: 0.15 },
    meta: { material: 'Plastic + glass', condition: 'Good', notes: '24″ LED display' },
    color: '#2D3A4A',
  },
  {
    id: 'laptop-01',
    name: 'Laptop',
    category: 'Electronics',
    position: [1.6, -2.1, -3.4],
    dimensions: { w: 0.35, h: 0.02, d: 0.24 },
    meta: { material: 'Aluminium', condition: 'Good', notes: 'Open, connected to monitor' },
    color: '#7B8794',
  },
  {
    id: 'lamp-desk',
    name: 'Desk Lamp',
    category: 'Lighting',
    position: [3.1, -1.6, -3.0],
    dimensions: { w: 0.2, h: 0.45, d: 0.2 },
    meta: { material: 'Metal', condition: 'Good', notes: 'Adjustable arm, warm white' },
    color: '#E8B84B',
  },
  {
    id: 'bed-01',
    name: 'Bed',
    category: 'Furniture',
    position: [-3.0, -3.2, 1.5],
    dimensions: { w: 1.5, h: 0.55, d: 2.0 },
    meta: { material: 'Wood + foam mattress', condition: 'Good', notes: 'Single bed, headboard against wall' },
    color: '#A67B5B',
  },
  {
    id: 'wardrobe-01',
    name: 'Wardrobe',
    category: 'Furniture',
    position: [-5.0, -1.5, -1.0],
    dimensions: { w: 1.2, h: 2.0, d: 0.6 },
    meta: { material: 'Particle board', condition: 'Fair', notes: 'Double door, mirror on right' },
    color: '#6B5B4D',
  },
  {
    id: 'fan-ceiling',
    name: 'Ceiling Fan',
    category: 'Fixtures',
    position: [0.0, 1.5, -1.0],
    dimensions: { w: 1.2, h: 0.3, d: 1.2 },
    meta: { material: 'Metal + plastic', condition: 'Good', notes: '3-blade, with light kit' },
    color: '#E0E0E0',
  },
  {
    id: 'window-01',
    name: 'Window',
    category: 'Fixtures',
    position: [8.0, -0.5, -2.0],
    dimensions: { w: 1.5, h: 1.2, d: 0.1 },
    meta: { material: 'Aluminium + glass', condition: 'Good', notes: 'Sliding, east-facing, with curtain' },
    color: '#87CEEB',
  },
  {
    id: 'door-main',
    name: 'Room Door',
    category: 'Fixtures',
    position: [-6.5, -1.5, 2.5],
    dimensions: { w: 0.9, h: 2.1, d: 0.05 },
    meta: { material: 'Wood', condition: 'Good', notes: 'Hinged, opens inward' },
    color: '#8B6F47',
  },
  {
    id: 'ac-unit',
    name: 'Air Conditioner',
    category: 'Electronics',
    position: [4.0, 0.8, -6.0],
    dimensions: { w: 0.9, h: 0.3, d: 0.25 },
    meta: { material: 'Plastic', condition: 'Good', notes: 'Split unit, wall-mounted' },
    color: '#F5F5F5',
  },
];

/**
 * Retrieve the full catalogue. Returns a frozen copy so consumers can't
 * accidentally mutate the source of truth.
 */
export function getAllObjects() {
  return OBJECTS.map((o) => ({ ...o, position: [...o.position], dimensions: { ...o.dimensions }, meta: { ...o.meta } }));
}

/**
 * Retrieve one object by id.  Returns null when not found.
 */
export function getObjectById(id) {
  const o = OBJECTS.find((obj) => obj.id === id);
  if (!o) return null;
  return { ...o, position: [...o.position], dimensions: { ...o.dimensions }, meta: { ...o.meta } };
}

/**
 * Full-text search across name + category.  Case-insensitive substring match.
 */
export function searchObjects(query) {
  if (!query) return getAllObjects();
  const q = query.toLowerCase();
  return getAllObjects().filter(
    (o) => o.name.toLowerCase().includes(q) || o.category.toLowerCase().includes(q) || o.id.includes(q)
  );
}

/**
 * Distinct categories present in the catalogue, sorted alphabetically.
 */
export function getCategories() {
  return [...new Set(OBJECTS.map((o) => o.category))].sort();
}
