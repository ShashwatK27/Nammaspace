import test from 'node:test';
import assert from 'node:assert/strict';
import { allowsMockObjects, isSafeCataloguePath, normalizeObjectCatalogue, loadSceneObjects } from '../src/data/sceneObjects.js';

const mockConfig = { id: 'placeholder-room', assets: { mesh: null, splat: null } };
const realConfig = { id: 'scene-001', assets: { splat: 'splat/scene.ksplat' } };
const request = (sceneId, config, fetchImpl) => loadSceneObjects({ sceneId, config, sceneUrl: `/scenes/${sceneId}/scene.json`, fetchImpl });

test('only the designated, asset-free placeholder can use mock objects', async () => {
  assert.equal(allowsMockObjects('placeholder-room', mockConfig), true);
  assert.equal(allowsMockObjects('room2', mockConfig), false);
  assert.equal(allowsMockObjects('placeholder-room', { ...mockConfig, assets: { mesh: 'model.glb' } }), false);
  assert.equal(allowsMockObjects('placeholder-room', { ...realConfig, id: 'placeholder-room' }), false);
  const dev = await request('placeholder-room', mockConfig, () => { throw Error('unexpected fetch'); });
  assert.equal(dev.source, 'mock');
  assert.equal(dev.objects.length, 12);
  const real = await request('room2', realConfig, () => { throw Error('unexpected fetch'); });
  assert.deepEqual(real.objects, []);
  assert.equal(real.source, 'none');
});

test('only valid configured catalogues load, and objects are normalized', async () => {
  const data = { objects: [
    { id: 'chair-1', label: 'Chair', position: [1, 2, 3], confidence: .92, dimensions: [1, 2, 3] },
    { id: 'chair-1', label: 'Duplicate', position: [1, 1, 1] },
    { id: 'bad-pos', label: 'bad', position: ['1', 2, 3] },
    { id: 'window-1', name: 'Window', centroid: { x: 2, y: 3, z: 4 } },
  ] };
  let url;
  const res = await request('room2', { ...realConfig, assets: { ...realConfig.assets, objects: 'objects.json' } }, async (u) => {
    url = u;
    return { ok: true, json: async () => data };
  });
  assert.equal(url, '/scenes/room2/objects.json');
  assert.equal(res.source, 'catalogue');
  assert.equal(res.objects.length, 2);
  assert.equal(res.objects[0].confidence, .92);
  assert.equal(res.objects[0].dimensions.h, 2);
  assert.equal(res.objects[1].dimensions, null);
  assert.deepEqual(res.objects[1].position, [2, 3, 4]);
});

test('invalid or missing real catalogues fail closed', async () => {
  const bad = await request('room2', { ...realConfig, assets: { objects: '../objects.json' } }, () => { throw Error('unexpected fetch'); });
  assert.deepEqual(bad.objects, []);
  assert.ok(bad.error);
  const missing = await request('room2', { ...realConfig, assets: { objects: 'objects.json' } }, async () => ({ok:false, status:404}));
  assert.deepEqual(missing.objects, []);
  assert.equal(missing.source, 'none');
  assert.throws(() => normalizeObjectCatalogue({ foo: 'bar' }));
  for (const unsafe of ['/absolute', '../traversal', 'https://example.com/a.json', 'a\\b', 'a?b']) {
    assert.equal(isSafeCataloguePath(unsafe), false, unsafe);
  }
});
