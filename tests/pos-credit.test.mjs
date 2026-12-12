import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creditAction } from '../server/pos-credit.mjs';
import { posDatabase } from '../server/pos-firestore.mjs';

const id = 'PBW-AA23-1320796890-3506978123';
const admin = { sub: 'owner', email: 'kyawwinhtun564@gmail.com', email_verified: true };
const buyer = { sub: 'buyer' };
const now = Date.parse('2026-12-11T18:00:00Z'); // 00:30 Dec 12 in Yangon
const preview = { action: 'preview', id, code: 'SH-123' };
const approve = draft => ({ ...preview, action: 'approve', confirmed: true, fingerprint: draft.fingerprint });
const status = { action: 'balances', ids: [id] };

function fixture() {
  const order = {
    paymentMethod: 'credit', review: 'called', uid: buyer.sub, submittedAt: '2026-12-11T17:00:00Z',
    totalPieces: 3, subtotalKyat: 54000, lines: [
      { frameCode: 'Y6641', unitPriceKyat: 18000, totalPieces: 3, subtotalKyat: 54000,
        colours: [{ cNumber: 'C1', qty: 1 }, { cNumber: 'C1', qty: 2 }] },
    ],
  };
  const shop = { id: 's1', name: 'Example Optical', code: 'SH-123', active: true, creditLimit: 90000,
    creditTermDays: 14, credit: { outstanding: 0 } };
  const product = { id: 'f1', modelNo: 'Y6641', pricing: { STANDARD: 18000 }, category: 'FRAME' };
  const variant = { colorCode: 'C1', stock: { 'LOC-MAIN': 5 } };
  const docs = new Map([['products/f1/variants/C1', variant]]);
  const shopBills = [], writes = [];
  const db = {
    async get(paths) { return new Map(paths.filter(p => docs.has(p)).map(p => [p, docs.get(p)])); },
    async query(col, field, match) {
      if (col === 'shops') return match === shop.code ? [shop] : [];
      if (col === 'products') return match.includes(product.modelNo) ? [product] : [];
      if (col === 'vouchers') return shopBills;
      assert.fail(col);
    },
    async transact(work) {
      const { mutations, result } = await work();
      for (const m of mutations ?? []) {
        writes.push(m);
        if (!m.mask) docs.set(m.path, JSON.parse(JSON.stringify(m.values)));
      }
      return result;
    },
  };
  const run = (request, claims = admin, enabled = true) => creditAction({
    db, request, claims, loadOrder: async () => order, enabled, now,
  });
  return { run, writes, docs, order, shop, product, variant, shopBills };
}

test('Only the verified store owner can preview or approve a pending credit request', async () => {
  const { run, order, writes } = fixture();
  for (const user of [buyer, { ...admin, email_verified: false }, { ...buyer, role: 'ADMIN' }]) {
    await assert.rejects(run(preview, user), /FORBIDDEN/);
    await assert.rejects(run(approve({}), user), /FORBIDDEN/);
  }
  const draft = await run(preview, admin, false);
  assert.equal(draft.enabled, false);
  await assert.rejects(run(approve(draft), admin, false), /DISABLED/);
  await assert.rejects(run({ ...approve(draft), confirmed: false }), /DISABLED/);
  await assert.rejects(run({ ...preview, id: '../secret' }), /INVALID/);
  await assert.rejects(run({ ...preview, code: 'BAD' }), /SHOP/);
  order.paymentMethod = 'kpay';
  await assert.rejects(run(preview), /INVALID/);
  order.paymentMethod = 'credit';
  order.voucherId = 'old';
  await assert.rejects(run(preview), /INVALID/);
  assert.equal(writes.length, 0);
});

test('Review rechecks submitted quantities, POS prices, stock, existing debt and holds', async () => {
  for (const [change, code] of [
    [f => f.order.lines[0].colours[0].qty = -2, /INVALID/],
    [f => f.order.subtotalKyat = 1, /INVALID/],
    [f => f.order.lines[0].colours[0].cNumber = '../C1', /INVALID/],
    [f => f.product.pricing.STANDARD = 12000, /PRICE/],
    [f => f.product.modelNo = 'other', /MODEL/],
    [f => f.variant.colorCode = 'C3', /COLOUR/],
    [f => f.variant.reserved = 3, /STOCK/],
    [f => f.shop.credit.manualHold = true, /LOCKED/],
    [f => f.shop.creditLimit = 1000, /LIMIT/],
    [f => f.shop.credit.outstanding = 2000, /OUTSTANDING/],
    [f => f.shopBills.push({ type: 'SALE', status: 'PARTIAL', balanceDue: 1 }), /OUTSTANDING/],
    [f => f.shop.creditTermDays = 3, /TERM/],
    [f => f.shop.name = 'changed', /CHANGED/],
    [f => f.variant.stock['LOC-MAIN'] = 4, /CHANGED/],
  ]) {
    const f = fixture();
    const draft = await f.run(preview);
    change(f);
    await assert.rejects(f.run(approve(draft)), code);
    assert.equal(f.writes.length, 0);
  }
});

test('Approval posts one 7-day voucher and one merged stock movement, including after a lost reply', async () => {
  const { run, writes, docs } = fixture();
  const draft = await run(preview);
  assert.equal(writes.length, 0);
  assert.equal(draft.preview.lines[0].qty, 3);
  assert.equal(draft.preview.dueAt, Date.parse('2026-12-19T00:00:00+06:30'));
  const result = await run(approve(draft));
  assert.equal(result.posted.due, 54000);
  assert.deepEqual(await run(approve(draft)), result);
  assert.equal(writes.length, 7);
  const sale = docs.get('vouchers/WEB-' + id);
  assert.equal(sale.termDays, 7);
  assert.equal(sale.channel, 'WEB');
  assert.equal(sale.items[0].lineTotal, 54000);
  const change = path => writes.find(w => w.path === path);
  assert.deepEqual(Object.values(change('products/f1/variants/C1').increment), [-3]);
  assert.equal(change('shops/s1').increment['credit.outstanding'], 54000);
  assert.equal(change('inventoryMoves/WEB-' + id + '-0').values.qty, -3);
  assert.equal(change('shops/s1/ledger/WEB-' + id).values.debit, 54000);
  assert.equal(change('auditLogs/WEB-' + id).values.action, 'VOUCHER_CREATE');
});

test('Only the buyer and owner see the linked voucher, partial payment, settlement and void', async () => {
  const { run, docs } = fixture();
  await run(approve(await run(preview)));
  const v = docs.get('vouchers/WEB-' + id);
  Object.assign(v, { status: 'PARTIAL', paidAmount: 30000, balanceDue: 24000 });
  assert.deepEqual((await run(status, { sub: 'intruder' })).balances, {});
  const rows = (await run(status, buyer)).balances;
  assert.equal(rows[id].paid, 30000);
  assert.equal(rows[id].due, 24000);
  assert.equal(rows[id].shopId, undefined);
  assert.equal(rows[id].items, undefined);
  Object.assign(v, { status: 'PAID', paidAmount: 54000, balanceDue: 0 });
  assert.equal((await run(status, admin)).balances[id].due, 0);
  assert.equal((await run(status, buyer)).balances[id].status, 'PAID');
  v.status = 'VOID';
  assert.equal((await run(status, buyer)).balances[id].status, 'VOID');
  v.shopId = 'other';
  await assert.rejects(run(status, buyer), /RECONCILE/);
});

test('Firestore commits conditionally in one POS transaction and rolls back on conflict', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    assert.ok(url.startsWith('https://firestore.googleapis.com/v1/projects/form-data-get/databases/(default)/documents:'));
    calls.push({ url, body });
    if (url.endsWith(':beginTransaction')) return Response.json({ transaction: 'tx' });
    if (url.endsWith(':commit')) return new Response(null, { status: 409 });
    return Response.json({});
  });
  await assert.rejects(posDatabase('mock').transact(async () => ({
    mutations: [
      { path: 'vouchers/WEB-' + id, values: { issued: new Date(now), amount: 12, items: [{ qty: 2 }] } },
      { path: 'shops/s1', values: { credit: { recalcAt: new Date(now) } }, mask: ['credit.recalcAt'], increment: { 'credit.outstanding': 12 } },
    ],
  })), /CHANGED/);
  const { transaction, writes } = calls[1].body;
  assert.equal(transaction, 'tx');
  assert.equal(writes[0].currentDocument.exists, false);
  assert.equal(writes[0].update.fields.amount.integerValue, '12');
  assert.equal(writes[0].update.fields.issued.timestampValue, new Date(now).toISOString());
  assert.equal(writes[1].currentDocument.exists, true);
  assert.equal(writes[1].updateTransforms[0].increment.integerValue, '12');
  assert.ok(calls[2].url.endsWith(':rollback'));
});

test('REST path uses separate projects, omits private data and includes the transaction on every recheck', async t => {
  const { readOrder } = await import('../server/pos-firestore.mjs');
  const root = 'projects/form-data-get/databases/(default)/documents';
  const path = 'projects/sneaker-c6766/databases/(default)/documents/webOrders/' + id;
  const string = stringValue => ({ stringValue });
  const int = n => ({ integerValue: String(n) });
  const map = fields => ({ mapValue: { fields } });
  const array = (...values) => ({ arrayValue: { values } });
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith(path)) {
      assert.equal(options.headers.Authorization, 'Bearer ownerToken');
      return Response.json({ name: path, fields: {
        paymentMethod: string('credit'), review: string('seen'), uid: string('buyer'), submittedAt: { timestampValue: new Date(now).toISOString() },
        totalPieces: int(2), subtotalKyat: int(36000), lines: array(map({
          frameCode: string('F123'), totalPieces: int(2), unitPriceKyat: int(18000), subtotalKyat: int(36000),
          colours: array(map({ cNumber: string('C1'), qty: int(2) })),
        })),
      } });
    }
    assert.ok(url.startsWith('https://firestore.googleapis.com/v1/' + root));
    assert.equal(options.headers.Authorization, 'Bearer posToken');
    const body = JSON.parse(options.body);
    if (url.endsWith(':beginTransaction')) return Response.json({ transaction: 'abc' });
    if (approving) assert.equal(body.transaction, 'abc');
    if (url.endsWith(':batchGet')) {
      return Response.json(body.documents.map(name => name.includes('/planBWebOrders/') ? { missing: name } : {
        found: { name, fields: { colorCode: string('C1'), stock: map({ 'LOC-MAIN': int(3) }) } },
      }));
    }
    if (url.endsWith(':runQuery')) {
      const q = body.structuredQuery;
      const col = q.from[0].collectionId;
      if (col === 'vouchers') return Response.json([{ readTime: new Date().toISOString() }]);
      const fields = col === 'shops'
        ? { name: string('Test shop'), code: string('SH-123'), active: { booleanValue: true } }
        : { modelNo: string('F123'), category: string('FRAME'), pricing: map({ STANDARD: int(18000) }), costing: map({ actualCost: int(5000) }) };
      return Response.json([{ document: { name: root + '/' + col + '/one', fields } }]);
    }
    assert.ok(url.endsWith(':commit'));
    writes.push(...body.writes);
    return Response.json({});
  });
  let approving = false;
  const run = request => creditAction({ db: posDatabase('posToken'), request, claims: admin, enabled: true, now,
    loadOrder: ref => readOrder(ref, 'ownerToken') });
  const draft = await run(preview);
  assert.ok(!JSON.stringify(draft).includes('actualCost'));
  assert.equal(writes.length, 0);
  approving = true;
  await run(approve(draft));
  assert.equal(writes.length, 7);
  assert.ok(writes.every(w => w.update.name.startsWith(root + '/')));
  const stock = writes.find(w => w.update.name.includes('/variants/'));
  assert.equal(stock.updateTransforms[0].fieldPath, 'stock.\u0060LOC-MAIN\u0060');
  assert.equal(stock.updateTransforms[0].increment.integerValue, '-2');
});
