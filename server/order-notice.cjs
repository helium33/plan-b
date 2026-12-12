// Keep personal details, transfer references and free text in the protected inbox.
exports.notice = (id, order, origin = 'https://plan-b-vision-b2b.netlify.app') => [
  'Plan B Vision · အော်ဒါအသစ် လက်ခံရရှိပါပြီ',
  id,
  order.paymentMethod === 'kpay' ? 'KPay · ငွေဝင်ကြောင်း စစ်ဆေးရန်'
    : order.paymentMethod === 'cod' ? 'ပစ္စည်းရောက်မှ ငွေရှင်းမည်'
    : order.paymentMethod === 'bank-transfer' ? 'ဘဏ်ငွေလွှဲ · ငွေဝင်ကြောင်း စစ်ဆေးရန်'
    : order.voucherId ? 'Credit စာရင်းဝင်ပြီး' : 'Credit ၇ ရက် လျှောက်ထားသည် · စာရင်းမဝင်သေးပါ',
  order.totalPieces + ' ခု · ' + order.subtotalKyat.toLocaleString('en-US') + ' ကျပ်',
  'အော်ဒါ အတည်ပြုရန် Voucher ထဲရှိ ဖုန်းနံပါတ်ကို ဆက်ပါ။',
  origin + '/admin/orders?order=' + encodeURIComponent(id),
].join('\n');
