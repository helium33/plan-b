import { CreditError, STORE } from './pos-firestore.mjs';

function requireMatch(ok, code = 'RECONCILE') {
  if (!ok) throw new CreditError(code, 409);
}
const safeId = value => typeof value === 'string' && value && !value.includes('/') && !['.', '..'].includes(value);
const amount = n => Number.isSafeInteger(n) && n >= 0;

// Never infer returns from the current catalogue. Undo exactly the movements
// written by this website and retain the original receipts for reconciliation.
export async function voidSale(db, request, order, actor, now) {
  const { id, reason, unshipped, refundConfirmed, expectedPaid, expectedDue, voucherNo } = request;
  const refId = 'WEB-' + id;
  const reverse = 'VOID-' + refId;
  const path = 'vouchers/' + refId;
  const linkPath = 'planBWebOrders/' + id;
  const records = await db.get([linkPath, path]);
  const link = records.get(linkPath);
  const sale = records.get(path);
  requireMatch(link && sale && link.store === STORE && link.buyerUid === order.uid && safeId(link.shopId)
    && link.voucherNo === voucherNo && sale.voucherNo === voucherNo && voucherNo === 'VN-' + refId
    && sale.webOrderId === id && sale.shopId === link.shopId && sale.type === 'SALE'
    && sale.channel === 'WEB' && sale.locationId === 'LOC-MAIN' && link.total === sale.grandTotal
    && link.total === order.subtotalKyat && amount(link.total) && link.total > 0);
  const { grandTotal: total, paidAmount: paid, balanceDue: due, items, shopId } = sale;
  const at = new Date(now);
  const clientAt = at.toISOString();
  const cancelled = sale.status === 'VOID';
  const refunded = cancelled ? sale.refundedAmount ?? 0 : paid;
  const result = { posted: { voucherNo, status: 'VOID', total, due: 0, paid: 0, credited: 0,
    refunded, dueAt: Date.parse(sale.dueDate) } };
  const event = { ...link, approvalMessage: !cancelled || !!sale.voidedAt, voidedAt: cancelled ? sale.voidedAt : clientAt };
  if (cancelled) return { result, link: event };
  requireMatch(unshipped === true && typeof reason === 'string' && reason.trim() && reason.length <= 240, 'VOID_REASON');
  requireMatch(['ISSUED', 'OVERDUE', 'PAID', 'PARTIAL'].includes(sale.status) && !sale.creditedAmount
    && !sale.refundedAmount && !sale.returnedAt && !sale.shippedAt && !sale.deliveredAt
    && sale.bundlesPending === true && Array.isArray(items) && items.length > 0 && items.length <= 240
    && amount(paid) && amount(due) && paid + due === total);
  requireMatch(paid === expectedPaid && due === expectedDue, 'CHANGED');
  requireMatch(!paid || refundConfirmed === true, 'REFUND');
  const shopPath = 'shops/' + shopId;
  const moves = items.map((_, i) => 'inventoryMoves/' + refId + '-' + i);
  const originals = await db.get([shopPath, ...moves]);
  const shop = originals.get(shopPath);
  const outstanding = shop?.credit?.outstanding ?? 0;
  requireMatch(shop && amount(outstanding) && outstanding >= due && shop.stats?.lifetimeSales >= total
    && shop.stats?.voucherCount >= 1);
  const edits = { status: 'VOID', voidedAt: at, voidedBy: actor, voidReason: reason.trim(),
    balanceDue: 0, paidAmount: 0, refundedAmount: paid, updatedAt: at };
  const mutations = [
    { path, values: edits, mask: Object.keys(edits) },
    { path: shopPath, values: { credit: { recalcAt: at } }, mask: ['credit.recalcAt'],
      increment: { 'credit.outstanding': -due, 'stats.lifetimeSales': -total, 'stats.voucherCount': -1 } },
    { path: shopPath + '/ledger/' + reverse, values: {
      at, clientAt, type: 'VOUCHER_VOID', channel: 'WEB', refId, refNo: voucherNo, debit: paid,
      credit: total, balanceAfter: outstanding - due, note: reason.trim(),
    } },
    { path: 'auditLogs/' + reverse, values: {
      at, clientAt, actorId: actor, actorRole: 'ADMIN', actorName: 'Plan B Web Admin',
      action: 'VOUCHER_VOID', entity: 'vouchers', entityId: refId, reason: reason.trim(),
      before: { status: sale.status, paidAmount: paid, balanceDue: due },
      after: { status: 'VOID', voucherNo, refundedAmount: paid, stockRestored: true },
    } },
  ];
  const seen = new Set();
  for (const [i, item] of items.entries()) {
    const move = originals.get(moves[i]);
    requireMatch(move && move.channel === 'WEB' && move.type === 'SALE' && move.refId === refId
      && move.fromLocationId === 'LOC-MAIN' && safeId(move.productId) && safeId(move.colorCode)
      && move.productId === item.productId && move.colorCode === item.colorCode
      && amount(item.qty) && item.qty > 0 && move.qty === -item.qty);
    const variant = 'products/' + item.productId + '/variants/' + item.colorCode;
    requireMatch(!seen.has(variant));
    seen.add(variant);
    mutations.push(
      { path: variant, values: { lastWebVoid: reverse }, mask: ['lastWebVoid'], increment: { 'stock.`LOC-MAIN`': item.qty } },
      { path: 'inventoryMoves/' + reverse + '-' + i, values: {
        at, clientAt, type: 'RETURN', reason: 'VOUCHER_VOID', channel: 'WEB', productId: item.productId,
        modelNo: item.modelNo, colorCode: item.colorCode, qty: item.qty, fromLocationId: null,
        toLocationId: 'LOC-MAIN', refType: 'VOUCHER', refId, refNo: voucherNo, byUserId: actor,
      } },
    );
  }
  if (paid) {
    // Mirror only this voucher's allocations, including part payments taken
    // in the POS. Never reduce a receipt allocated to a different voucher.
    const receipts = await db.query('payments', 'shopId', shopId,
      ['allocations', 'method', 'receivedBy', 'onTime', 'receiptNo']);
    let sum = 0, count = 0;
    for (const receipt of receipts) {
      const allocations = (receipt.allocations ?? []).filter(a => a.voucherId === refId);
      if (!allocations.length) continue;
      requireMatch(allocations.every(a => a.voucherNo === voucherNo && amount(a.amount) && a.amount > 0));
      const value = allocations.reduce((n, a) => n + a.amount, 0);
      sum += value;
      const key = reverse + '-' + count++;
      mutations.push({ path: 'payments/' + key, values: {
        type: 'REFUND', channel: 'WEB', shopId, shopName: sale.shopName, township: sale.township ?? '',
        receiptNo: 'RF-' + key, originalReceiptNo: receipt.receiptNo ?? null,
        amount: -value, appliedAmount: -value, unappliedAmount: 0, method: receipt.method,
        allocations: [{ voucherId: refId, voucherNo, amount: -value, balanceAfter: 0, daysOverdue: 0 }],
        receivedAt: at, createdAt: at, receivedBy: receipt.receivedBy ?? null, refundedBy: actor,
        onTime: receipt.onTime === true, clientAt, note: 'Refund confirmed · ' + voucherNo + ' · ' + reason.trim(),
      } });
    }
    requireMatch(sum === paid && mutations.length <= 500);
  }
  return { result, link: event, mutations };
}
