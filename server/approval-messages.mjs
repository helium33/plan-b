import { sendOne } from './push-core.mts';

// The recipient comes from the immutable POS link, never from request JSON or
// a shop name. Push contains no order details on a shared phone's lock screen.
export async function pushApproval(store, uid, id, cancelled = false, send = sendOne) {
  const { blobs } = await store.list({ prefix: 'subs/' });
  const notice = {
    title: cancelled ? 'Plan B Vision · အော်ဒါ ပယ်ဖျက်ပြီးပါပြီ' : 'Plan B Vision · Admin မှ စစ်ဆေးပြီးပါပြီ',
    body: cancelled ? 'အသေးစိတ်ကို စာတိုက်ပုံးမှာ ကြည့်နိုင်ပါတယ်။' : 'ပစ္စည်းကို ၃ ရက်အတွင်း လာပို့ပေးပါမယ်။',
    url: '/order?messages=1', tag: 'order-approved-' + id,
  };
  const devices = await Promise.all(blobs.map(({ key }) => store.get(key)));
  await Promise.allSettled(devices.filter(d => d?.uid === uid && d.subscription)
    .map(d => send(store, d.subscription, notice)));
}

// The POS link and voucher commit together. Re-reading a confirmed link can
// repair a missed inbox write after a timeout, without posting a second sale.
export async function publishApproval(store, link, id, background) {
  if (!link.approvalMessage || !link.buyerUid || !Number.isFinite(Date.parse(link.at))) return;
  const message = {
    id, voucherNo: link.voucherNo, method: link.paymentMethod, cancelled: !!link.voidedAt, at: Date.parse(link.voidedAt || link.at),
  };
  const first = await store.saveApproval(link.buyerUid, message);
  if (first) {
    const push = pushApproval(store, link.buyerUid, id, message.cancelled).catch(() => {});
    if (background) background(push);
    else await push;
  }
}
