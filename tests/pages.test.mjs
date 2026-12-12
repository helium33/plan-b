import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

const site = 'https://plan-b-test.pages.dev';
const { outputFiles } = await build({
  entryPoints: ['cloudflare/worker.mjs'], write: false, target: 'es2022', format: 'esm', bundle: true,
  define: { __FIREBASE_PROJECT_ID__: JSON.stringify('test-project') },
});

async function start(t, hasDB = true) {
  const sent = [];
  const mf = new Miniflare({
    modules: true, script: outputFiles[0].text, compatibilityDate: '2026-03-01',
    d1Databases: hasDB ? ['PLAN_B'] : [],
    bindings: { RESEND_API_KEY: 'mock', ORDER_TELEGRAM_TOKEN: 'mock', ORDER_TELEGRAM_CHAT_ID: '123' },
    async outboundService(request) {
      const { hostname, pathname } = new URL(request.url);
      if (hostname === 'firestore.googleapis.com') {
        assert.match(pathname, /^\/v1\/projects\/test-project\//);
        if (request.headers.get('Authorization') !== 'Bearer valid') return new Response(null, { status: 403 });
        return Response.json({ name: pathname.slice(4), fields: {
          uid: { stringValue: 'buyer' }, review: { stringValue: 'new' },
          submittedAt: { timestampValue: new Date().toISOString() },
          paymentMethod: { stringValue: 'cod' }, totalPieces: { integerValue: '2' },
          subtotalKyat: { integerValue: '33000' },
        } });
      }
      if (hostname === 'fcm.googleapis.com') {
        sent.push({ encoding: request.headers.get('content-encoding'), size: (await request.arrayBuffer()).byteLength });
        return new Response(null, { status: 201 });
      }
      assert.ok(['api.resend.com', 'api.telegram.org'].includes(hostname));
      sent.push(await request.json());
      return Response.json({ id: 'test', ok: true });
    },
  });
  t.after(() => mf.dispose());
  const req = (path, options) => mf.dispatchFetch(site + '/api/' + path, options);
  const order = (token = 'valid') => req('order-alert', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, Origin: site },
    body: JSON.stringify({ uid: 'buyer', id: 'PBW-abc123' }),
  });
  return { req, order, sent };
}

test('Pages verifies the buyer, deduplicates simultaneous sends and links to this store', async t => {
  const { order, sent, req } = await start(t);
  assert.equal((await req('order-alert')).status, 405);
  assert.equal((await order('bad')).status, 403);
  const replies = await Promise.all([order(), order()]);
  assert.deepEqual(replies.map(r => r.status), [204, 204]);
  assert.equal(sent.length, 2);
  assert.ok(sent.every(m => m.text.includes(site + '/admin/orders?order=PBW-abc123')));
  assert.equal(sent.filter(m => m.to).length, 1);
  assert.equal(sent.filter(m => m.chat_id === '123').length, 1);
});

test('Pages push subscription uses a stable VAPID key and encrypts the welcome', async t => {
  const { req, sent } = await start(t);
  const keys = await Promise.all([req('push/key'), req('push/key')]);
  const key = await keys[0].json();
  assert.match(key.publicKey, /^[A-Za-z0-9_-]{87}$/);
  assert.deepEqual(await keys[1].json(), key);
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/test',
    keys: { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
      auth: randomBytes(16).toString('base64url') },
  };
  const res = await req('push/subscribe', { method: 'POST', body: JSON.stringify({ subscription, welcome: true }) });
  assert.deepEqual(await res.json(), { ok: true, welcomed: true });
  assert.equal(sent[0].encoding, 'aes128gcm');
  assert.ok(sent[0].size > 100);
  assert.equal((await req('push/subscribe', { method: 'DELETE', body: JSON.stringify(subscription) })).status, 200);
  assert.equal((await req('push/broadcast', { method: 'POST' })).status, 401);
  assert.equal((await req('push/reminders')).status, 401);
});

test('Missing D1 cannot silently send duplicate alerts', async t => {
  const { order, sent } = await start(t, false);
  assert.equal((await order()).status, 503);
  assert.equal(sent.length, 0);
});

test('Cloudflare POS route is POST only, same-origin, authenticated and disabled without a POS key', async t => {
  const { req } = await start(t);
  assert.equal((await req('pos-credit')).status, 405);
  assert.equal((await req('pos-credit', { method: 'POST' })).status, 401);
  const headers = { Authorization: 'Bearer fake' };
  assert.equal((await req('pos-credit', { method: 'POST', headers: { ...headers, Origin: 'https://elsewhere.test' } })).status, 403);
  const result = await req('pos-credit', { method: 'POST', headers });
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), { error: 'SETUP' });
});

test('Workers can read orders and POS documents without following redirects or mixing credentials', async t => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { readOrder, posDatabase } from './server/pos-firestore.mjs';
        export default { async fetch() {
          const order = await readOrder('PBW-AA23-1-2', 'owner');
          const links = await posDatabase('pos').get(['planBWebOrders/PBW-AA23-1-2']);
          return Response.json({ uid: order.uid, found: links.size });
        } };
      `,
    },
    write: false, target: 'es2022', format: 'esm', bundle: true,
  });
  const mf = new Miniflare({
    modules: true, script: outputFiles[0].text, compatibilityDate: '2026-03-01',
    async outboundService(request) {
      const { hostname, pathname } = new URL(request.url);
      assert.equal(hostname, 'firestore.googleapis.com');
      if (request.method === 'GET') {
        assert.match(pathname, /^\/v1\/projects\/sneaker-c6766\//);
        assert.equal(request.headers.get('Authorization'), 'Bearer owner');
        return Response.json({ name: pathname.slice(4), fields: { uid: { stringValue: 'buyer' } } });
      }
      assert.match(pathname, /^\/v1\/projects\/form-data-get\//);
      assert.equal(request.headers.get('Authorization'), 'Bearer pos');
      const { documents } = await request.json();
      return Response.json([{ missing: documents[0] }]);
    },
  });
  t.after(() => mf.dispose());
  assert.deepEqual(await (await mf.dispatchFetch(site)).json(), { uid: 'buyer', found: 0 });
});
