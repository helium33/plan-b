import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { publicCatalogue, cachedCatalogue } from '../server/pos-catalogue.mjs';

const mergeBundle = await build({
  entryPoints: ['src/lib/pos/remote-catalogue.ts'], write: false, bundle: true, format: 'esm',
  external: ['@/lib/firebase-staff'],
});
const { mergeCatalogue, fetchCatalogue } = await import('data:text/javascript;base64,' + Buffer.from(mergeBundle.outputFiles[0].contents).toString('base64'));

const product = { path: 'products/P1', created: 1234, data: {
  modelNo: 'Y6641', category: 'FRAME', pricing: { STANDARD: 18000, VIP: 11111 },
  costing: { actualCost: 777 }, ownerName: 'private', bundle: { caseProductId: 'secret' },
} };
const variant = { path: 'products/P1/variants/C1', data: { colorCode: 'C1', colorName: 'Black',
  stock: { 'LOC-MAIN': 7, 'LOC-OTHER': 99 }, reserved: 2, barcode: 'private', hex: '#222222' } };

test('Only active frames, standard prices and sellable LOC-MAIN units reach the public feed', () => {
  const data = publicCatalogue({
    products: [
      product, { ...product, path: 'products/P2', data: { ...product.data, category: 'CASE' } },
      { ...product, path: 'products/P3', data: { ...product.data, active: false } },
    ],
    variants: [variant, { path: 'products/P1/variants/C2', data: { stock: { 'LOC-MAIN': 2 }, reserved: 9 } },
      { ...variant, path: 'other/P1/variants/C1' }, { ...variant, path: 'products/P1/variants/wrong' }],
  });
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].price, 18000);
  assert.deepEqual(data.items[0].variants.map(v => v.available), [5, 0]);
  assert.doesNotMatch(JSON.stringify(data), /costing|actualCost|VIP|11111|LOC-OTHER|private|secret|barcode/);
  const [item] = mergeCatalogue([], data);
  assert.equal(item.frameCode, 'Y6641');
  assert.deepEqual(item.variants.map(v => [v.cNumber, v.inStock, v.onHand]), [['C1', true, 5], ['C2', false, 0]]);
  assert.equal(item.published, true);
  assert.equal(item.variants[0].images.length, 0);
});

test('Existing website IDs, photos and unpublished choices survive a live price and stock change', () => {
  const data = publicCatalogue({ products: [product], variants: [variant] });
  const [initial] = mergeCatalogue([], data);
  const existing = { ...initial, id: 'my-upload', frameCode: 'y-6641', name: 'Custom name',
    posProductId: undefined, fromPos: false, published: false, wholesalePrice: 1,
    variants: [{ ...initial.variants[0], cNumber: 'c1', images: ['front.jpg'], videos: ['side.mp4'] }] };
  const combined = mergeCatalogue([existing], data);
  assert.equal(combined.length, 1);
  const [result] = combined;
  assert.equal(result.id, existing.id);
  assert.equal(result.published, false);
  assert.equal(result.wholesalePrice, 18000);
  assert.equal(result.name, 'Custom name');
  assert.deepEqual(result.variants[0].images, ['front.jpg']);
  assert.deepEqual(result.variants[0].videos, ['side.mp4']);
  const renamed = publicCatalogue({ products: [{ ...product, data: { ...product.data, modelNo: 'Y0001' } }], variants: [] });
  assert.equal(mergeCatalogue([result], renamed)[0].id, existing.id);
  assert.equal(mergeCatalogue([result], renamed)[0].frameCode, 'Y0001');
  assert.equal(mergeCatalogue([result], { items: [] }).length, 0);
  assert.deepEqual(mergeCatalogue([existing], null), [existing]);
});

test('Duplicate model numbers are not combined into a misleading price or quantity', () => {
  const data = publicCatalogue({ products: [product, { ...product, path: 'products/P2' }], variants: [variant] });
  assert.deepEqual(data.items, []);
  assert.equal(data.skipped, 1);
});

test('D1 refresh is atomic across chunks, tolerates errors and can be explicitly refreshed', async t => {
  const mf = new Miniflare({ modules: true, script: 'export default {}', d1Databases: ['PLAN_B'] });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('PLAN_B');
  const data = { items: ['မြန်မာ'.repeat(85000)], refreshAt: 500 };
  assert.deepEqual(await cachedCatalogue(db, async () => data, false, 100), data);
  const fail = async () => { throw Error('temporary'); };
  assert.deepEqual(await cachedCatalogue(db, fail, false, 200), data);
  assert.equal((await cachedCatalogue(db, fail, false, 600)).stale, true);
  const newer = { items: ['new'], refreshAt: 100000 };
  assert.deepEqual(await cachedCatalogue(db, async () => newer, true, 40000), newer);
  assert.deepEqual(await cachedCatalogue(db, fail, false, 40001), newer);
});

test('Worker reads form-data-get via two projected queries, caches across visitors and rejects public forced refresh', async t => {
  const worker = await build({
    entryPoints: ['cloudflare/worker.mjs'], bundle: true, format: 'esm', write: false,
    target: 'es2022', define: { __FIREBASE_PROJECT_ID__: JSON.stringify('sneaker-c6766') },
  });
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = { type: 'service_account', client_email: 'mock@example.invalid', project_id: 'form-data-get',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const queries = [];
  const mf = new Miniflare({
    modules: true, script: worker.outputFiles[0].text, d1Databases: ['PLAN_B'], compatibilityDate: '2026-03-01',
    bindings: { POS_SERVICE_ACCOUNT: JSON.stringify(key), POS_CREDIT_MODE: 'preview' },
    async outboundService(request) {
      const url = new URL(request.url);
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'mock' });
      const root = 'projects/form-data-get/databases/(default)/documents';
      assert.equal(url.pathname, '/v1/' + root + ':runQuery');
      const raw = await request.json();
      queries.push(raw);
      const products = raw.structuredQuery.from[0].collectionId === 'products';
      const fields = products
        ? { modelNo: { stringValue: 'Y7' }, category: { stringValue: 'FRAME' },
            pricing: { mapValue: { fields: { STANDARD: { integerValue: '23000' } } } } }
        : { colorCode: { stringValue: 'C7' }, stock: { mapValue: { fields: { 'LOC-MAIN': { integerValue: '4' } } } } };
      return Response.json([{ readTime: '2026-12-12T12:00:00Z', document: {
        name: root + '/products/p' + (products ? '' : '/variants/C7'), fields,
      } }]);
    },
  });
  t.after(() => mf.dispose());
  const url = 'https://store.test/api/pos-catalogue';
  assert.equal((await mf.dispatchFetch(url, { method: 'POST' })).status, 403);
  const first = await (await mf.dispatchFetch(url)).json();
  assert.equal(first.items[0].price, 23000);
  assert.equal(first.items[0].variants[0].available, 4);
  assert.deepEqual(await (await mf.dispatchFetch(url)).json(), first);
  assert.equal(queries.length, 2);
  assert.equal(queries[1].structuredQuery.from[0].allDescendants, true);
  assert.equal(queries[1].readTime, '2026-12-12T12:00:00Z');
  assert.doesNotMatch(JSON.stringify(queries), /costing|VIP|actualCost/);
});

test('Concurrent cart and catalogue share a read and recover while another visitor populates D1', async t => {
  const snapshot = publicCatalogue({ products: [product], variants: [variant] });
  let attempts = 0;
  const request = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/pos-catalogue');
    assert.equal(init.method, 'GET');
    return ++attempts === 1
      ? Response.json({ error: 'BUSY' }, { status: 503 })
      : Response.json(snapshot);
  });
  const [cart, catalogue] = await Promise.all([fetchCatalogue(), fetchCatalogue()]);
  assert.equal(request.mock.callCount(), 2);
  assert.deepEqual(catalogue, snapshot);
  assert.equal(cart, catalogue);
  await fetchCatalogue();
  assert.equal(request.mock.callCount(), 3);
});
