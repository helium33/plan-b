import { verifyIdToken } from './push-core.mts';
import { accessToken, parseServiceAccount, yangonDay } from './reminders.mts';
import { json } from './push-api.mts';
import { STORE, POS, CreditError, posDatabase, readOrder } from './pos-firestore.mjs';

const owner = 'kyawwinhtun564@gmail.com';
const location = 'LOC-MAIN';
const termDays = 7;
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
async function balances(db, ids, buyerUid) {
  const links = await db.get(ids.map(linkPath));
  const mine = ids.filter(id => {
    const link = links.get(linkPath(id));
    return link && link.store === STORE && (buyerUid === null || link.buyerUid === buyerUid);
  });
  const vouchers = await db.get(mine.map(voucherPath), [
    'voucherNo', 'webOrderId', 'shopId', 'status', 'grandTotal', 'paidAmount', 'creditedAmount', 'balanceDue', 'dueDate',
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
    return [id, { voucherNo: v.voucherNo, status: v.status, paid: v.paidAmount, due: v.balanceDue,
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
  const shops = await db.query('shops', 'code', code);
  check(shops.length === 1 && shops[0].active === true && shops[0].name, 'SHOP');
  const shop = shops[0];
  const credit = shop.credit ?? {};
  check(!credit.manualHold && !credit.lockedUntilPaid && credit.status !== 'LOCKED', 'LOCKED');
  check(nonnegative(shop.creditLimit ?? 0) && nonnegative(credit.outstanding ?? 0), 'RECONCILE');
  check(!shop.creditLimit || order.subtotalKyat <= shop.creditLimit, 'LIMIT');
  check(positive(shop.creditTermDays ?? 14) && (shop.creditTermDays ?? 14) >= termDays, 'TERM');
  const bills = await db.query('vouchers', 'shopId', shop.id,
    ['type', 'status', 'balanceDue', 'voucherNo', 'grandTotal', 'issueDate']);
  check(!credit.outstanding && !bills.some(v => v.type !== 'CONSIGNMENT'
    && !['DRAFT', 'VOID'].includes(v.status) && v.balanceDue !== 0), 'OUTSTANDING');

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
  // Preserve the web shop's flat, non-discounted price and 7 Yangon days.
  const dueAt = (yangonDay(now) + termDays) * day - 6.5 * 3600000;
  const summary = {
    id, shopId: shop.id, code: shop.code, name: shop.name, township: shop.township ?? '',
    phone: shop.phone ?? '', shopTerm: shop.creditTermDays ?? 14, dueAt, lines,
    total: order.subtotalKyat, pieces: order.totalPieces,
    similar: bills.filter(v => v.status !== 'VOID' && v.grandTotal === order.subtotalKyat
      && Date.parse(v.issueDate) >= Date.parse(order.submittedAt) - day).map(v => v.voucherNo).sort(),
  };
  const bytes = new TextEncoder().encode(JSON.stringify([summary, order.uid, order.submittedAt, shop.salesRepId]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return { shop, summary, fingerprint: btoa(String.fromCharCode(...new Uint8Array(digest))) };
}

function postVoucher({ shop, summary }, uid, actor, now) {
  const { id, total, pieces, dueAt, lines } = summary;
  const refId = 'WEB-' + id;
  const voucherNo = 'VN-' + refId;
  const at = new Date(now);
  const clientAt = at.toISOString();
  const voucher = {
    voucherNo, shopId: shop.id, shopName: shop.name, township: shop.township ?? '',
    salesRepId: shop.salesRepId ?? null, type: 'SALE', status: 'ISSUED', channel: 'WEB',
    webOrderId: id, issueDate: at, dueDate: new Date(dueAt), termDays, locationId: location,
    items: lines.map(({ productId, modelNo, colorCode, colorName, qty, unitPrice }) => ({
      productId, modelNo, colorCode, colorName, qty, unitPrice, listPrice: unitPrice,
      lineTotal: unitPrice * qty, tierApplied: 'STANDARD', discountPct: 0,
      unitCost: null, bundleUnitCost: null, bundled: null,
    })),
    bundlesPending: true, subtotal: total, grandTotal: total, discount: 0, discountReason: null,
    paidAmount: 0, paymentAtIssue: 0, balanceDue: total, previousBalance: 0, newBalance: total,
    createdBy: actor, createdByName: 'Plan B Web Admin', createdByRole: 'ADMIN',
    issuedOffline: false, overrideRef: null, clientAt, createdAt: at, updatedAt: at,
  };
  const mutations = [
    { path: linkPath(id), values: { store: STORE, buyerUid: uid, voucherNo, shopId: shop.id, total, at } },
    { path: voucherPath(id), values: voucher },
    { path: 'shops/' + shop.id, values: {
      credit: { recalcAt: at, lastWebVoucherId: refId }, stats: { lastPurchaseAt: at },
    }, mask: ['credit.recalcAt', 'credit.lastWebVoucherId', 'stats.lastPurchaseAt'],
    increment: { 'credit.outstanding': total, 'stats.lifetimeSales': total, 'stats.voucherCount': 1 } },
    { path: 'shops/' + shop.id + '/ledger/' + refId, values: {
      at, clientAt, type: 'VOUCHER', channel: 'WEB', refId, refNo: voucherNo, debit: total,
      credit: 0, balanceAfter: total, note: pieces + ' pcs · ' + id,
    } },
    { path: 'auditLogs/' + refId, values: {
      actorId: actor, actorName: 'Plan B Web Admin', actorRole: 'ADMIN', action: 'VOUCHER_CREATE',
      entity: 'vouchers', entityId: refId, before: null, at, clientAt, reason: null,
      after: { voucherNo, shopId: shop.id, grandTotal: total, channel: 'WEB', webOrderId: id },
    } },
  ];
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
  return { result: { posted: { voucherNo, status: 'ISSUED', total, paid: 0, credited: 0, due: total, dueAt } }, mutations };
}

// Preview never starts a write. Approval re-reads the live POS data inside a
// transaction. A retry after a lost response can only return the linked sale.
export async function creditAction({ db, request, claims, loadOrder, enabled, now = Date.now() }) {
  const { action, id, ids, code, fingerprint, confirmed } = request;
  const admin = claims.email_verified === true && claims.email === owner;
  if (action === 'balances') {
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every(orderId)) {
      throw new CreditError('INVALID', 400);
    }
    return { balances: await balances(db, [...new Set(ids)], admin ? null : claims.sub) };
  }
  if (!admin) throw new CreditError('FORBIDDEN', 403);
  if (!orderId(id) || !['preview', 'approve'].includes(action)
    || typeof code !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(code)) throw new CreditError('INVALID', 400);
  if (action === 'approve' && (!enabled || confirmed !== true || typeof fingerprint !== 'string')) {
    throw new CreditError('DISABLED', 403);
  }
  const order = await loadOrder(id);
  check(order.paymentMethod === 'credit' && !order.voucherId && !order.dueAtMs && !order.discount
    && typeof order.uid === 'string' && order.uid && ['new', 'seen', 'called'].includes(order.review)
    && Number.isFinite(Date.parse(order.submittedAt)));
  async function prepare() {
    const posted = (await balances(db, [id], null))[id];
    if (posted) return { result: { posted } };
    const draft = await review(db, id, order, code, now);
    if (action === 'preview') return { result: { preview: draft.summary, fingerprint: draft.fingerprint, enabled } };
    check(draft.fingerprint === fingerprint, 'CHANGED');
    return postVoucher(draft, order.uid, STORE + ':' + claims.sub, now);
  }
  return action === 'approve' ? db.transact(prepare) : (await prepare()).result;
}

export async function handleCredit(request, project, env, store) {
  const auth = request.headers.get('Authorization')?.match(/^Bearer ([\w.-]+)$/);
  if (!auth) return json({ error: 'AUTH' }, 401);
  const key = project === STORE && parseServiceAccount(env.POS_SERVICE_ACCOUNT, POS);
  if (!key) return json({ error: 'SETUP' }, 503);
  try {
    const claims = await verifyIdToken(auth[1], STORE).catch(() => null);
    if (!claims) return json({ error: 'AUTH' }, 401);
    if (!await store.allowAlert('pos/' + claims.sub)) return json({ error: 'RATE' }, 429);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return json({ error: 'INVALID' }, 400);
    const db = posDatabase(await accessToken(key));
    return json(await creditAction({
      db, request: body, claims, loadOrder: id => readOrder(id, auth[1]), enabled: env.POS_CREDIT_MODE === 'approve',
    }));
  } catch (error) {
    return error instanceof CreditError
      ? json({ error: error.message, detail: error.detail }, error.status)
      : json({ error: 'UNAVAILABLE' }, 503);
  }
}
