import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { collection, doc, documentId, where, limit, onSnapshot, orderBy, query, writeBatch } from 'firebase/firestore';
import { toast } from 'sonner';
import { Button } from '@/app/components/ui/button';
import { db } from '@/lib/firebase';
import { normalizeOrder, type OrderHistoryDoc } from '@/lib/firestore/orders';
import { ApproveOrder } from '@/app/components/order/approve-credit';
import { isWebOrder, usePosBalances, type Balance } from '@/app/components/order/pos-balance';
import { formatKyat } from '@/lib/format';

type InboxOrder = OrderHistoryDoc & { uid: string; received: string };

function Voucher({ order }: { order: InboxOrder }) {
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const remote = isWebOrder(order);
  const status = usePosBalances(open && remote ? [order.id] : []);
  const [posted, setPosted] = useState<Balance>();
  const [pending, setPending] = useState(false);
  const bill = posted ?? status.balances?.[order.id];
  const refresh = () => { setPosted(undefined); setPending(false); status.refresh(); };
  const paid = order.paymentMethod === 'kpay' || order.paymentMethod === 'bank-transfer';
  async function update(review: 'seen' | 'paid' | 'called') {
    if (review !== 'seen' && !window.confirm(paid ? 'ဘဏ် တွင် ငွေဝင်ကြောင်း စစ်ပြီး အော်ဒါအတည်ပြုမှာ သေချာပါသလား။' : 'ဝယ်သူကို ဖုန်းဆက်ပြီးပါပြီလား။')) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);

      batch.update(doc(db, 'webOrders', order.id), { review });
      batch.update(doc(db, 'users', order.uid, 'orders', order.id), { review });
      await batch.commit();
    } catch {
      toast.error('အတည်ပြုချက် မသိမ်းနိုင်ပါ။ ပြန်စစ်ပါ။');
    } finally {
      setSaving(false);
    }
  }
  return (
    <article className="space-y-3 rounded-2xl border bg-card p-4 text-sm leading-7 [overflow-wrap:anywhere]">
      <header className="flex flex-wrap justify-between gap-2">
        <strong>{order.id} · {order.shopName}</strong>
        <time>{order.received}</time>
      </header>
      <p>{order.totalPieces} ခု · {formatKyat(order.subtotalKyat)} · {order.review === 'new' ? 'မကြည့်ရသေးပါ' : 'ကြည့်ပြီးပါပြီ'}</p>
      {remote && <p className="font-semibold text-primary">
        {bill ? bill.status === 'VOID' ? 'POS ဘောက်ချာ ပယ်ဖျက်ပြီး' : 'စစ်ဆေးပြီး · ' + bill.voucherNo :
          order.paymentMethod === 'credit' ? 'Credit ၇ ရက်' : paid ? 'ငွေလွှဲ' : 'COD'}
      </p>}
      <Button className="h-auto min-h-11 max-w-full whitespace-normal leading-6" variant="outline" disabled={saving} aria-expanded={open} onClick={() => {
        if (!open && order.review === 'new') void update('seen');
        if (!open) { setPosted(undefined); setPending(false); }
        setOpen(!open);
      }}>{open ? 'ဘောက်ချာပိတ်ရန်' : remote ? 'အော်ဒါကြည့်ရန် · POS စစ်ဆေးရန်' : 'အော်ဒါကြည့်ရန်'}</Button>
      {open && <>
      <p>{order.contactName} · {order.mainPhone} · {order.location}<br />ပို့ရန် · {order.shipTo}</p>
      <a className="block rounded-xl bg-primary p-3 text-center font-semibold text-primary-foreground" href={'tel:' + order.phone}>
        အော်ဒါ အတည်ပြုရန် {order.phone} ကို ဖုန်းဆက်ပါ
      </a>
      <ul className="divide-y">
        {order.lines.map((line, i) => <li key={i} className="py-2">
          <strong>{line.frameCode} · {line.name}</strong>
          <p>{line.colours.map(c => c.cNumber + ' × ' + c.qty).join(' · ')}</p>
          {formatKyat(line.unitPriceKyat)} × {line.totalPieces} = {formatKyat(line.subtotalKyat)}
        </li>)}
      </ul>
      {order.discount ? <p>လျှော့ငွေ {formatKyat(order.discount)}</p> : null}
      <strong>စုစုပေါင်း {order.totalPieces} ခု · {formatKyat(order.subtotalKyat)}</strong>
      {order.note && <p className="whitespace-pre-wrap">မှတ်ချက် · {order.note}</p>}
      {remote && paid && <p>{order.bank || 'KPay · ငွေလွှဲအမှတ် ' + order.transferRef}</p>}
      {remote ? <ApproveOrder order={order} bill={bill} loading={!status.balances} enabled={status.enabled}
        refresh={refresh} messagePending={pending || status.messagePending} problem={status.error}
        onResult={(bill, missed) => { setPosted(bill); setPending(!!missed); }} /> : <p>{order.paymentMethod === 'cod' ? 'ပစ္စည်းရောက်မှ ငွေရှင်းမည်'
        : paid ? order.bank || 'KPay · ငွေလွှဲအမှတ် ' + order.transferRef
        : order.voucherId ? 'Credit စာရင်းဝင်ပြီး · ' + order.billedShop + ' · ပေးချေရန် ' + new Date(order.dueAtMs!).toLocaleDateString('en-GB')
        : 'Credit ၇ ရက် လျှောက်ထားသည်။ POS စာရင်းမဝင်သေးပါ။'}</p>}
      {remote && (paid || bill) ? null : order.review === 'new' || order.review === 'seen' ? <>
        <p>ဈေးနှုန်း၊ အရေအတွက်နှင့် ငွေဝင်မှတ်တမ်းကို တိုက်စစ်ပါ။</p>
        <Button disabled={saving} onClick={() => void update(paid ? 'paid' : 'called')}>{paid ? 'ငွေဝင်ကြောင်း အတည်ပြုမည်' : 'ဖုန်းဆက်ပြီးပါပြီ'}</Button>
      </> : <p>{paid ? 'ငွေလက်ခံပြီး' : 'ဖုန်းဆက်ပြီး'}</p>}
      </>}
    </article>
  );
}

export function OrderInbox({ compact = false }: { compact?: boolean }) {
  const [params] = useSearchParams();
  const selected = !compact && params.get('order');
  const [orders, setOrders] = useState<InboxOrder[]>();
  const [failed, setFailed] = useState(false);
  const [count, setCount] = useState(50);
  useEffect(() => {
    let initial = true;
    setOrders(undefined);
    setFailed(false);
    const inbox = collection(db, 'webOrders');
    const feed = selected && /^[A-Za-z0-9-]{6,50}$/.test(selected)
      ? query(inbox, where(documentId(), '==', selected))
      : query(inbox, orderBy('submittedAt', 'desc'), limit(count));
    return onSnapshot(feed, snap => {
      const rows = snap.docs.map(d => ({
        ...normalizeOrder(d.id, d.data()), uid: d.get('uid') as string,
        received: d.get('submittedAt')?.toDate().toLocaleString('en-GB'),
      }));
      if (!initial && snap.docChanges().some(c => c.type === 'added' && c.newIndex === 0)) {
        toast.success('အော်ဒါအသစ် လက်ခံရရှိပါပြီ', { description: rows[0].shopName + ' · ' + rows[0].phone });
      }
      initial = false;
      setOrders(rows);
    }, () => setFailed(true));
  }, [count, selected]);
  const pending = orders?.filter(o => o.review === 'new').length;
  return (
    <section className="my-4 space-y-4">
      <Link className="block rounded-xl bg-primary/10 p-4 font-bold text-primary" to="/admin/orders">
        {selected ? 'အော်ဒါအားလုံး ကြည့်ရန်' : pending ? 'အော်ဒါအသစ် လက်ခံရရှိပါပြီ (' + pending + ')' : 'အော်ဒါများ ကြည့်ရန်'}
      </Link>
      {!compact && (
        failed ? <p role="alert">အော်ဒါများ မဖတ်နိုင်ပါ။ Admin ခွင့်ပြုချက် စစ်ပါ။</p>
        : !orders ? <p>ဖွင့်နေပါသည်…</p> : !orders.length ? <p>အော်ဒါ မရှိသေးပါ။</p> : <>
          {orders.map(order => <Voucher key={order.id} order={order} />)}
          {orders.length === count && <Button onClick={() => setCount(count + 50)}>နောက်ထပ်ကြည့်ရန်</Button>}
        </>
      )}
    </section>
  );
}
