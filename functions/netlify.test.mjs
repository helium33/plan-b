import test from 'node:test';
import assert from 'node:assert/strict';
import { deliver } from '../netlify/functions/order-alert.mjs';

function setup() {
  const env = { RESEND_API_KEY: 'mock', ORDER_TELEGRAM_TOKEN: 'mock', ORDER_TELEGRAM_CHAT_ID: '123' };
  const fields = {
    uid: { stringValue: 'buyer' }, review: { stringValue: 'new' },
    submittedAt: { timestampValue: new Date().toISOString() },
    paymentMethod: { stringValue: 'kpay' }, totalPieces: { integerValue: '2' },
    subtotalKyat: { integerValue: '33000' },
  };
  const sent = [], keys = new Set();
  const store = {
    set(key) { const modified = !keys.has(key); keys.add(key); return { modified }; },
    delete(key) { keys.delete(key); },
  };
  const send = async (url, options) => {
    if (url.startsWith('https://firestore.googleapis.com/v1/')) {
      if (options.headers.Authorization !== 'Bearer valid') return new Response(null, { status: 403 });
      return Response.json({ name: url.split('/v1/')[1], fields });
    }
    sent.push(JSON.parse(options.body));
    return Response.json({ id: 'ok', ok: env.ORDER_TELEGRAM_TOKEN !== 'bad' });
  };
  const run = async (token = 'valid') => (await deliver(new Request('https://example.com', {
    method: 'POST', headers: { authorization: 'Bearer ' + token },
    body: JSON.stringify({ uid: 'buyer', id: 'PBW-1234', subtotalKyat: 1, to: 'fake' }),
  }), env, send, store)).status;
  return { fields, run, sent, env };
}

test('order contents come from Firestore and replay sends nothing', async () => {
  const { run, sent } = setup();
  assert.equal(await run(), 204);
  assert.equal(await run(), 204);
  assert.equal(sent.length, 2);
  assert.ok(sent.every(m => m.text.includes('33,000')));
  assert.deepEqual(sent.find(m => m.to).to, ['kyawwinhtun564@gmail.com']);
});
test('reject unauthorized, unpaired legacy and stale history', async () => {
  const { run, fields, sent } = setup();
  assert.equal(await run('invalid'), 403);
  fields.uid.stringValue = 'someoneElse';
  assert.equal(await run(), 403);
  fields.uid.stringValue = 'buyer';
  fields.submittedAt.timestampValue = new Date(0).toISOString();
  assert.equal(await run(), 403);
  fields.submittedAt.timestampValue = new Date().toISOString();
  delete fields.review;
  assert.equal(await run(), 403);
  assert.equal(sent.length, 0);
});
test('only a failed channel retries', async () => {
  const { run, sent, env } = setup();
  env.ORDER_TELEGRAM_TOKEN = 'bad';
  assert.equal(await run(), 502);
  env.ORDER_TELEGRAM_TOKEN = 'mock';
  assert.equal(await run(), 204);
  assert.equal(sent.filter(m => m.to).length, 1);
  assert.equal(sent.filter(m => m.chat_id).length, 2);
});
test('Resend is optional for Telegram', async () => {
  const { run, sent, env } = setup();
  delete env.RESEND_API_KEY;
  assert.equal(await run(), 204);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, '123');
});
