import { publishApproval } from './approval-messages.mjs';
import { voidSale } from './pos-void.mjs';
import { verifyIdToken } from './push-core.mts';
import { accessToken, parseServiceAccount, yangonDay } from './reminders.mts';
import { json } from './push-api.mts';
import { STORE, POS, CreditError, posDatabase, readOrder } from './pos-firestore.mjs';

const owner = 'kyawwinhtun564@gmail.com';
const location = 'LOC-MAIN';
const prepaid = method => method === 'kpay' || method === 'bank-transfer';
const day = 86400000;
const orderId = id => typeof id === 'string' && /^PBW-[A-Z0-9]{4}-[0-9]{1,10}-[0-9]{1,10}$/.test(id);
const positive = n => Number.isSafeInteger(n) && n > 0;
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
const linkPath = id => 'planBWebOrders/' + id;
const voucherPath = id => 'vouchers/WEB-' + id;

function check(ok, code = 'INVALID', detail = '') {
  if (!ok) throw new CreditError(code, 409, detail);
}

// The server-only link is created in the POS transaction. A client-created
// voucher, an arbitrary voucher number or an email match cannot grant access.
async function balances(db, ids, buyerUid, events) {
  const links = await db.get(ids.map(linkPath));
  const mine = ids.filter(id => {
    const link = links.get(linkPath(id));
    return link && link.store === STORE && (buyerUid === null || link.buyerUid === buyerUid);
  });
  const vouchers = await db.get(mine.map(voucherPath), [
    'voucherNo', 'webOrderId', 'shopId', 'status', 'grandTotal', 'paidAmount', 'creditedAmount', 'balanceDue', 'dueDate', 'voidedAt', 'refundedAmount',
  ]);
  return Object.fromEntries(mine.map(id => {
    const link = links.get(linkPath(id));
    const v = vouchers.get(voucherPath(id));
    check(v && v.shopId === link.shopId && v.webOrderId === id && v.voucherNo === link.voucherNo
      && v.grandTotal === link.total && positive(v.grandTotal)
      && [v.paidAmount, v.balanceDue, v.creditedAmount ?? 0].every(nonnegative)
      && (v.status === 'VOID' || v.paidAmount + v.balanceDue + (v.creditedAmount ?? 0) === v.grandTotal)
      && ['ISSUED', 'OVERDUE', 'PARTIAL', 'PAID', 'VOID'].includes(v.status)
      && Number.isFinite(Date.parse(v.dueDate)), 'RECONCILE');
    if (events && (v.status === 'VOID' ? v.voidedAt : link.approvalMessage)) {
      events.set(id, { ...link, approvalMessage: true, voidedAt: v.status === 'VOID' ? v.voidedAt : undefined });
    }
    return [id, { ...(v.status === 'VOID' && { refunded: v.refundedAmount ?? 0 }), voucherNo: v.voucherNo, status: v.status, paid: v.paidAmount, due: v.balanceDue,
      credited: v.creditedAmount ?? 0, dueAt: Date.parse(v.dueDate), total: v.grandTotal }];
  }));
}

// Line arrays in web orders come from the buyer. Validate every quantity,
// merge repeated colours and require the POS standard price before posting.
function checkedLines(order) {
  check(Array.isArray(order.lines) && order.lines.length > 0 && order.lines.length <= 240);
  const models = new Map();
  let total = 0, pieces = 0, entries = 0;
  for (const line of order.lines) {
    const model = line?.frameCode;
    check(typeof model === 'string' && model.trim() && model.length <= 100 && positive(line.unitPriceKyat)
      && Array.isArray(line.colours) && line.colours.length > 0);
    const item = models.get(model) ?? { model, price: line.unitPriceKyat, colours: new Map() };
    check(item.price === line.unitPriceKyat);
    let count = 0;
    for (const colour of line.colours) {
      const code = colour?.cNumber;
      check(typeof code === 'string' && code.trim() && code.length <= 60 && !code.includes('/')
        && code !== '.' && code !== '..' && !/^__.*__$/.test(code) && positive(colour.qty));
      check(++entries <= 240, 'TOO_LARGE');
      count += colour.qty;
      item.colours.set(code, (item.colours.get(code) ?? 0) + colour.qty);
    }
    check(count === line.totalPieces && line.subtotalKyat === count * item.price);
    pieces += count;
    total += line.subtotalKyat;
    models.set(model, item);
  }
  check(positive(total) && total === order.subtotalKyat && positive(pieces) && pieces === order.totalPieces);
  return [...models.values()];
}

async function review(db, id, order, code, now) {
  const models = checkedLines(order);
  const paymentMethod = order.paymentMethod;
  const termDays = paymentMethod === 'credit' ? 7 : paymentMethod === 'cod' ? 3 : 0;
  const paid = prepaid(paymentMethod) ? order.subtotalKyat : 0;
  const shops = await db.query('shops', 'code', code);
  check(shops.length === 1 && shops[0].active === true && shops[0].name, 'SHOP');
  const shop = shops[0];
  const credit = shop.credit ?? {};
  check(!credit.manualHold && !credit.lockedUntilPaid && credit.status !== 'LOCKED', 'LOCKED');
  check(nonnegative(shop.creditLimit ?? 0) && nonnegative(credit.outstanding ?? 0), 'RECONCILE');
  check(paid || !shop.creditLimit || order.subtotalKyat <= shop.creditLimit, 'LIMIT');
  check(positive(shop.creditTermDays ?? 14) && (shop.creditTermDays ?? 14) >= termDays, 'TERM');
  const bills = await db.query('vouchers', 'shopId', shop.id,
    ['type', 'status', 'balanceDue', 'voucherNo', 'grandTotal', 'issueDate']);
  const unpaid = bills.filter(v => v.type !== 'CONSIGNMENT' && !['DRAFT', 'VOID'].includes(v.status) && v.balanceDue !== 0);
  const previous = credit.outstanding ?? 0;
  if (!paid) check(!previous && !unpaid.length, 'OUTSTANDING');
  else check(unpaid.every(v => positive(v.balanceDue)) &&
    unpaid.reduce((sum, v) => sum + v.balanceDue, 0) === previous, 'RECONCILE');

  const products = [];
  for (let i = 0; i < models.length; i += 30) {
    products.push(...await db.query('products', 'modelNo', models.slice(i, i + 30).map(m => m.model)));
  }
  const lines = [];
  for (const { model, price, colours } of models) {
    const matches = products.filter(p => p.modelNo === model);
    const p = matches[0];
    check(matches.length === 1 && p.active !== false && p.category === 'FRAME', 'MODEL', model);
    const list = p.pricing?.STANDARD;
    check(positive(list) && price === list, 'PRICE', model + ' · POS ' + (positive(list) ? list : '—'));
    for (const [colorCode, qty] of colours) {
      lines.push({ productId: p.id, modelNo: model, colorCode, qty, unitPrice: list,
        path: 'products/' + p.id + '/variants/' + colorCode });
    }
  }
  const variants = await db.get(lines.map(l => l.path));
  for (const line of lines) {
    const v = variants.get(line.path);
    const label = line.modelNo + ' ' + line.colorCode;
    check(v && v.colorCode === line.colorCode && v.active !== false, 'COLOUR', label);
    const stock = v.stock?.[location];
    check(nonnegative(stock) && nonnegative(v.reserved ?? 0) && stock - (v.reserved ?? 0) >= line.qty, 'STOCK', label);
    line.available = stock - (v.reserved ?? 0);
    line.colorName = v.colorName || line.colorCode;
  }
  // Credit is due in seven Yangon days. COD is due on delivery within three.
  const dueAt = (yangonDay(now) + termDays) * day - 6.5 * 3600000;
  const summary = {
    id, shopId: shop.id, code: shop.code, name: shop.name, township: shop.township ?? '',
    phone: shop.phone ?? '', shopTerm: shop.creditTermDays ?? 14, dueAt, lines,
    total: order.subtotalKyat, pieces: order.totalPieces, paymentMethod, termDays, paid, previous,
    similar: bills.filter(v => v.status !== 'VOID' && v.grandTotal === order.subtotalKyat
      && Date.parse(v.issueDate) >= Date.parse(order.submittedAt) - day).map(v => v.voucherNo).sort(),
  };
  const bytes = new TextEncoder().encode(JSON.stringify([summary, order.uid, order.submittedAt, shop.salesRepId]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return { shop, summary, fingerprint: btoa(String.fromCharCode(...new Uint8Array(digest))) };
}

function postVoucher({ shop, summary }, uid, actor, now) {
  const { id, total, pieces, dueAt, lines, paid, paymentMethod, termDays, previous } = summary;
  const due = total - paid;
  const status = paid ? 'PAID' : 'ISSUED';
  const refId = 'WEB-' + id;
  const voucherNo = 'VN-' + refId;
  const at = new Date(now);
  const clientAt = at.toISOString();
  const voucher = {
    voucherNo, shopId: shop.id, shopName: shop.name, township: shop.township ?? '',
    salesRepId: shop.salesRepId ?? null, type: 'SALE', status, channel: 'WEB', paymentMethod,
    webOrderId: id, issueDate: at, dueDate: new Date(dueAt), termDays, locationId: location,
    items: lines.map(({ productId, modelNo, colorCode, colorName, qty, unitPrice }) => ({
      productId, modelNo, colorCode, colorName, qty, unitPrice, listPrice: unitPrice,
      lineTotal: unitPrice * qty, tierApplied: 'STANDARD', discountPct: 0,
      unitCost: null, bundleUnitCost: null, bundled: null,
    })),
    bundlesPending: true, subtotal: total, grandTotal: total, discount: 0, discountReason: null,
    paidAmount: paid, paymentAtIssue: paid, balanceDue: due, previousBalance: previous, newBalance: previous + due,
    ...(paid && { settledAt: at }),
    createdBy: actor, createdByName: 'Plan B Web Admin', createdByRole: 'ADMIN',
    issuedOffline: false, overrideRef: null, clientAt, createdAt: at, updatedAt: at,
  };
  const link = { store: STORE, buyerUid: uid, voucherNo, shopId: shop.id, total, at: clientAt, paymentMethod, approvalMessage: true };
  const mutations = [
    { path: linkPath(id), values: { ...link, at } },
    { path: voucherPath(id), values: voucher },
    { path: 'shops/' + shop.id, values: {
      credit: { recalcAt: at, lastWebVoucherId: refId }, stats: { lastPurchaseAt: at },
    }, mask: ['credit.recalcAt', 'credit.lastWebVoucherId', 'stats.lastPurchaseAt'],
    increment: { 'credit.outstanding': due, 'stats.lifetimeSales': total, 'stats.voucherCount': 1 } },
    { path: 'shops/' + shop.id + '/ledger/' + refId, values: {
      at, clientAt, type: 'VOUCHER', channel: 'WEB', refId, refNo: voucherNo, debit: total,
      credit: paid, balanceAfter: previous + due, note: pieces + ' pcs · ' + id,
    } },
    { path: 'auditLogs/' + refId, values: {
      actorId: actor, actorName: 'Plan B Web Admin', actorRole: 'ADMIN', action: 'VOUCHER_CREATE',
      entity: 'vouchers', entityId: refId, before: null, at, clientAt, reason: null,
      after: { voucherNo, shopId: shop.id, grandTotal: total, channel: 'WEB', webOrderId: id },
    } },
  ];
  if (paid) {
    mutations.push({ path: 'payments/' + refId, values: {
      shopId: shop.id, shopName: shop.name, township: shop.township ?? '', receiptNo: 'RC-' + refId,
      amount: paid, appliedAmount: paid, unappliedAmount: 0, method: paymentMethod === 'kpay' ? 'KBZ_PAY' : 'BANK_TRANSFER',
      allocations: [{ voucherId: refId, voucherNo, amount: paid, balanceAfter: 0, daysOverdue: 0 }],
      onTime: true, receivedAt: at, createdAt: at, clientAt, receivedBy: actor, receivedByName: 'Plan B Web Admin',
      channel: 'WEB', note: 'Paid at issue · ' + voucherNo,
    } });
  }
  lines.forEach(({ path, productId, modelNo, colorCode, qty }, i) => {
    mutations.push(
      { path, values: { lastSaleRef: refId }, mask: ['lastSaleRef'], increment: { ['stock.`' + location + '`']: -qty } },
      { path: 'inventoryMoves/' + refId + '-' + i, values: {
        at, clientAt, type: 'SALE', reason: 'SALE', channel: 'WEB', productId, modelNo, colorCode,
        qty: -qty, fromLocationId: location, toLocationId: null, refType: 'VOUCHER',
        refId, refNo: voucherNo, byUserId: actor,
      } },
    );
  });
  return { link, result: { posted: { voucherNo, status, total, paid, credited: 0, due, dueAt } }, mutations };
}

// Only the verified owner sees the directory. No arbitrary collection reads.
async function directory(db, enabled) {
  const shops = (await db.shops()).filter(s => s.active === true && typeof s.name === 'string' && s.name.trim()
    && typeof s.code === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s.code))
    .map(s => ({ code: s.code, name: s.name, nameMM: typeof s.nameMM === 'string' ? s.nameMM : '',
      township: typeof s.township === 'string' ? s.township : '',
      outstanding: nonnegative(s.credit?.outstanding ?? 0) ? s.credit?.outstanding ?? 0 : null }));
  return { shops, enabled };
}

export async function creditAction({ db, request, claims, loadOrder, enabled, now = Date.now(), notify }) {
  const { action, id, ids, code, fingerprint, confirmed } = request;
  const admin = claims.email_verified === true && claims.email === owner;
  const events = new Map();
  // A failure after commit cannot make a successful sale look unpaid. The
  // next balance check retries the durable message using the same order ID.
  async function finish(result) {
    if (notify) {
      const reports = await Promise.allSettled([...events].map(([ref, link]) => notify(link, ref)));
      if (reports.some(r => r.status === 'rejected')) result.messagePending = true;
    }
    return result;
  }
  if (action === 'balances') {
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every(orderId)) {
      throw new CreditError('INVALID', 400);
    }
    return finish({ balances: await balances(db, [...new Set(ids)], admin ? null : claims.sub, events) });
  }
  if (!admin) throw new CreditError('FORBIDDEN', 403);
  if (action === 'shops') return directory(db, enabled);
  if (!orderId(id) || !['preview', 'approve', 'void'].includes(action)) throw new CreditError('INVALID', 400);
  if (action !== 'preview' && (!enabled || confirmed !== true)) throw new CreditError('DISABLED', 403);
  if (action !== 'void' && (typeof code !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(code))) {
    throw new CreditError('INVALID', 400);
  }
  const order = await loadOrder(id);
  const paid = prepaid(order.paymentMethod);
  check(!order.voucherId && !order.dueAtMs && !order.discount && typeof order.uid === 'string' && order.uid
    && Number.isFinite(Date.parse(order.submittedAt))
    && (paid ? ['new', 'seen', 'paid'].includes(order.review)
      && (order.paymentMethod === 'kpay' ? typeof order.transferRef === 'string' && order.transferRef.trim().length >= 4
        : ['CB', 'AYA', 'KBZ'].includes(order.bank))
      : ['credit', 'cod'].includes(order.paymentMethod) && ['new', 'seen', 'called'].includes(order.review)));
  const actor = STORE + ':' + claims.sub;
  if (action === 'void') {
    const result = await db.transact(async () => {
      const reversal = await voidSale(db, request, order, actor, now);
      events.set(id, reversal.link);
      return reversal;
    });
    return finish({ ...result, enabled });
  }
  if (action === 'approve' && paid && request.paymentVerified !== true) throw new CreditError('PAYMENT', 409);
  async function prepare() {
    const posted = (await balances(db, [id], null, events))[id];
    if (posted) return { result: { posted } };
    const draft = await review(db, id, order, code, now);
    if (action === 'preview') return { result: { preview: draft.summary, fingerprint: draft.fingerprint, enabled } };
    check(draft.fingerprint === fingerprint, 'CHANGED');
    const sale = postVoucher(draft, order.uid, actor, now);
    events.set(id, sale.link);
    return sale;
  }
  const result = action === 'approve' ? await db.transact(prepare) : (await prepare()).result;
  return finish(result);
}

export async function handleCredit(request, project, env, store, background) {
  const auth = request.headers.get('Authorization')?.match(/^Bearer ([\w.-]+)$/);
  if (!auth) return json({ error: 'AUTH' }, 401);
  const key = project === STORE && parseServiceAccount(env.POS_SERVICE_ACCOUNT, POS);
  if (!key) return json({ error: 'SETUP' }, 503);
  try {
    const claims = await verifyIdToken(auth[1], STORE).catch(() => null);
    if (!claims) return json({ error: 'AUTH' }, 401);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return json({ error: 'INVALID' }, 400);
    if (body.action === 'messages') return json({ messages: await store.approvals(claims.sub) });
    const isOwner = claims.email_verified === true && claims.email === owner;
    if (!isOwner && body.action !== 'balances') return json({ error: 'FORBIDDEN' }, 403);
    const scope = body.action === 'balances' ? 'status' : body.action === 'shops' ? 'shops' : 'pos';
    if (!await store.allowAlert(scope + '/' + claims.sub)) return json({ error: 'RATE' }, 429);
    const db = posDatabase(await accessToken(key));
    const enabled = env.POS_CREDIT_MODE === 'approve';
    const result = await creditAction({
      db, request: body, claims, loadOrder: id => readOrder(id, auth[1]), enabled,
      notify: (link, ref) => publishApproval(store, link, ref, background),
    });
    if (result.posted && ['approve', 'void'].includes(body.action)) {
      // Force the next catalogue read to reflect the committed stock movement.
      await env.PLAN_B.prepare('DELETE FROM pos_catalogue WHERE part >= 0').run().catch(() => {});
    }
    return json({ ...result, enabled: isOwner && enabled });
  } catch (error) {
    return error instanceof CreditError
      ? json({ error: error.message, detail: error.detail }, error.status)
      : json({ error: 'UNAVAILABLE' }, 503);
  }
}
