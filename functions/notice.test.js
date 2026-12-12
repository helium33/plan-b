const { test } = require('node:test');
const assert = require('node:assert/strict');
const { notice } = require('./notice');
for (const [method, voucherId, status] of [
  ['kpay', null, 'ငွေဝင်ကြောင်း စစ်ဆေးရန်'],
  ['credit', null, 'စာရင်းမဝင်သေးပါ'],
  ['credit', 'v1', 'စာရင်းဝင်ပြီး · ၇ ရက်'],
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
