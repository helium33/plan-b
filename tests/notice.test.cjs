const { test } = require('node:test');
const assert = require('node:assert/strict');
const { notice } = require('../netlify/lib/order-notice.cjs');
for (const [method, voucherId, status] of [
  ['cod', null, 'ပစ္စည်းရောက်မှ ငွေရှင်းမည်'],
  ['bank-transfer', null, 'ဘဏ်ငွေလွှဲ'],
  ['kpay', null, 'ငွေဝင်ကြောင်း စစ်ဆေးရန်'],
  ['credit', null, 'စာရင်းမဝင်သေးပါ'],
  ['credit', 'v1', 'စာရင်းဝင်ပြီး'],
]) {
  test(status, () => {
    const message = notice('PB-1', { paymentMethod: method, voucherId, totalPieces: 3,
      subtotalKyat: 35000, transferRef: 'PRIVATE', phone: 'PRIVATE', note: 'PRIVATE' });
    assert.ok(message.includes(status));
    assert.match(message, /35,000/);
    assert.match(message, /admin\/orders\?order=PB-1/);
    assert.doesNotMatch(message, /PRIVATE/);
  });
}
