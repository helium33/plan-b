import { useState } from 'react';
import { PosShops, PreviewWarning } from '@/app/components/admin/pos-shops';
import type { OrderHistoryDoc } from '@/lib/firestore/orders';
import { Button } from '@/app/components/ui/button';
import { formatKyat } from '@/lib/format';
import { dueDate, PosBalance, posRequest, type Balance } from './pos-balance';

type Draft = {
  enabled: boolean;
  fingerprint: string;
  preview: {
    code: string; name: string; phone: string; township: string; shopTerm: number;
    lines: { modelNo: string; colorCode: string; colorName: string; qty: number; unitPrice: number; available: number }[];
    total: number; pieces: number; dueAt: number; similar: string[];
  };
};

const reasons: Record<string, string> = {
  SETUP: 'POS မချိတ်ရသေးပါ။ Cloudflare Worker မှာ POS_SERVICE_ACCOUNT ကို စစ်ပါ။',
  POS_ACCESS: 'form-data-get မှာ plan-b-credit ရဲ့ ဖတ်ရေးခွင့်ကို စစ်ပါ။ Viewer နဲ့ ဘောက်ချာဖြတ်လို့ မရပါ။',
  FORBIDDEN: 'အော်ဒါ အတည်ပြုခွင့်ရှိသော Admin အကောင့်ဖြင့် ဝင်ပါ။',
  AUTH: 'အကောင့် ပြန်ဝင်ပါ။',
  ORDER_ACCESS: 'အော်ဒါဖတ်ခွင့်ကို စစ်ပါ။',
  RATE: 'တစ်မိနစ်ခန့် စောင့်ပြီး ပြန်စစ်ပါ။',
  SHOP: 'ဆိုင်ကုဒ်တူသည့် ဖွင့်ထားသောဆိုင် တစ်ဆိုင်တည်း ဖြစ်ရပါမည်။',
  LOCKED: 'ဆိုင်၏ Credit ကို ပိတ်ထားပါသည်။',
  LIMIT: 'ဆိုင်၏ Credit ပမာဏ ကျော်နေပါသည်။',
  TERM: 'ဆိုင်၏ အကြွေးသက်တမ်း ၇ ရက်အောက် ဖြစ်နေပါသည်။',
  OUTSTANDING: 'ယခင်ဘောက်ချာ လက်ကျန်ကို POS မှာ အရင်စစ်ပါ။',
  MODEL: 'POS မှာ မော်ဒယ် မရှိပါ သို့မဟုတ် ထပ်နေပါသည်။',
  COLOUR: 'POS အရောင်ကုဒ် မကိုက်ညီပါ။',
  STOCK: 'LOC-MAIN မှာ ရောင်းနိုင်သည့် Stock မလုံလောက်ပါ။',
  PRICE: 'အော်ဒါဈေးနှင့် POS ပုံမှန်ဈေး မတူပါ။',
  INVALID: 'အော်ဒါ အမျိုးအစား၊ အရေအတွက်နှင့် ဈေးနှုန်းကို ပြန်စစ်ပါ။',
  TOO_LARGE: 'အရောင်လိုင်း ၂၄၀ ကျော်နေပါသည်။',
  CHANGED: 'စာရင်း ပြောင်းသွားပါသည်။ ဘောက်ချာရှိမရှိ အရင်ပြန်စစ်ပါ။',
  RECONCILE: 'POS စာရင်းကို တိုက်စစ်ရန် လိုပါသည်။',
  PAYMENT: 'ငွေဝင်ကြောင်း စစ်ဆေးအတည်ပြုပါ။',
  VOID_REASON: 'ပယ်ဖျက်ရသည့်အကြောင်းနှင့် ပစ္စည်းမပို့ရသေးကြောင်း အတည်ပြုပါ။',
  REFUND: 'ရရှိထားသည့်ငွေ ပြန်အမ်းပြီးကြောင်း အတည်ပြုပါ။',
  DISABLED: 'ဘောက်ချာဖြတ်ခွင့် မဖွင့်ထားပါ။',
};

function message(error: string) {
  const [kind, ...detail] = error.split(' · ');
  return reasons[kind] ? [reasons[kind], ...detail].join(' · ') : 'POS အခြေအနေကို မစစ်နိုင်ပါ။ ဘောက်ချာ ထပ်မဖြတ်မီ စာရင်းပြန်စစ်ပါ။';
}

function CancelSale({ id, bill, onResult, refresh }: {
  id: string; bill: Balance; onResult: (bill: Balance, pending?: boolean) => void; refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState(false);
  const [unshipped, setUnshipped] = useState(false);
  const [error, setError] = useState('');
  const ready = unshipped && reason.trim() && (!bill.paid || refund);
  async function cancel() {
    if (!ready || busy || !window.confirm(bill.voucherNo + ' ကို ပယ်ဖျက်ပြီး Stock ပြန်ထည့်မှာ သေချာပါသလား။')) return;
    setBusy(true);
    setError('');
    try {
      const result = await posRequest<{ posted: Balance; messagePending?: boolean }>({
        action: 'void', id, confirmed: true, voucherNo: bill.voucherNo, unshipped, reason: reason.trim(),
        expectedPaid: bill.paid, expectedDue: bill.due, refundConfirmed: refund,
      });
      onResult(result.posted, result.messagePending);
    } catch (e) {
      setError(message((e as Error).message));
      setRefund(false);
      setUnshipped(false);
      refresh();
    } finally { setBusy(false); }
  }
  if (!open) return <Button variant="outline" type="button" className="min-h-11 text-destructive"
    onClick={() => setOpen(true)}>POS ဘောက်ချာ ပယ်ဖျက်ရန်</Button>;
  return <div className="space-y-3 rounded-xl border border-destructive/40 p-3">
    <strong>ပယ်ဖျက်လျှင် Stock ပြန်တိုးပြီး ကျန်ငွေ {formatKyat(bill.due)} လျော့ပါမည်။</strong>
    <textarea className="block w-full rounded-lg border bg-background p-2" placeholder="ပယ်ဖျက်ရသည့် အကြောင်းရင်း"
      aria-label="ပယ်ဖျက်ရသည့် အကြောင်းရင်း" value={reason} maxLength={240} onChange={e => setReason(e.target.value)} />
    <label className="flex gap-2"><input type="checkbox" checked={unshipped} onChange={e => setUnshipped(e.target.checked)} />
      ပစ္စည်းမပို့ရသေးပါ။ Stock သီးသန့် ပြန်မထည့်ရသေးပါ။</label>
    {bill.paid > 0 && <label className="flex gap-2 font-bold text-destructive">
      <input type="checkbox" checked={refund} onChange={e => setRefund(e.target.checked)} />
      {formatKyat(bill.paid)} ကို ဝယ်သူထံ ပြန်အမ်းပြီးပါပြီ။ ဒီခလုတ်က ငွေပြန်လွှဲပေးခြင်း မရှိပါ။</label>}
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" disabled={!ready || busy} variant="destructive" onClick={cancel}>ပယ်ဖျက်မည်</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>မပယ်ဖျက်တော့ပါ</Button>
    </div>
  </div>;
}

export function ApproveOrder({ order, bill, loading, enabled, problem, messagePending, onResult, refresh }: {
  order: OrderHistoryDoc; bill?: Balance; loading: boolean; enabled: boolean; problem?: string;
  messagePending?: boolean; onResult: (bill: Balance, pending?: boolean) => void; refresh: () => void;
}) {
  const { id, paymentMethod } = order;
  const credit = paymentMethod === 'credit';
  const cod = paymentMethod === 'cod';
  const prepaid = !credit && !cod;
  const [code, setCode] = useState('');
  const [draft, setDraft] = useState<Draft>();
  const [confirmed, setConfirmed] = useState(false);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const review = draft?.preview;
  const choose = (code: string) => {
    setCode(code); setDraft(undefined); setConfirmed(false); setVerified(false); setError('');
  };
  async function run(approve: boolean) {
    if (busy || !code || (approve && (!draft?.enabled || !confirmed || (prepaid && !verified)))) return;
    setBusy(true);
    setError('');
    try {
      const result = await posRequest<Draft | { posted: Balance; messagePending?: boolean }>({
        action: approve ? 'approve' : 'preview', id, code,
        ...(approve && { fingerprint: draft?.fingerprint, confirmed, paymentVerified: verified }),
      });
      if ('posted' in result) onResult(result.posted, result.messagePending);
      else setDraft(result);
    } catch (e) {
      setError(message((e as Error).message));
      setDraft(undefined);
      if (approve) refresh();
    } finally {
      setBusy(false); setConfirmed(false); setVerified(false);
    }
  }
  return (
    <section className="space-y-3 rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{credit ? 'Credit ၇ ရက်' : cod ? 'COD · ပစ္စည်းပို့ချိန် ငွေကောက်ရန်' : 'ငွေလွှဲ'} · POS</strong>
        <button className="min-h-10 underline" type="button" disabled={busy} onClick={() => { choose(''); refresh(); }}>ပြန်စစ်ရန်</button>
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {messagePending && <p role="alert">POS စာရင်းဝင်ပြီးပါပြီ။ ဝယ်သူဆီ စာပို့ဖို့ ပြန်စစ်ရန် နှိပ်ပါ။</p>}
      {bill ? <>
        {bill.status !== 'VOID' && <p className="font-bold text-primary">Admin မှ စစ်ဆေးပြီးပါပြီ။ POS ဘောက်ချာ ဖြတ်ပြီးပါပြီ။</p>}
        <PosBalance bill={bill} />
        {bill.status !== 'VOID' && (enabled
          ? <CancelSale key={bill.paid + '/' + bill.due} id={id} bill={bill} onResult={onResult} refresh={refresh} />
          : <PreviewWarning />)}
      </> : problem ? <p role="alert">{message(problem)}</p> : loading ? <p>ဘောက်ချာ ရှိမရှိ စစ်နေပါသည်…</p> : <>
        <p>ဝယ်သူဖြည့်ထားသည့်ဆိုင် · <b>{order.shopName}</b>။ <a className="underline" href="https://plan-b-vision-pos.netlify.app/vouchers"
          target="_blank" rel="noreferrer">POS မှာ ဘောက်ချာ ဖြတ်ပြီးသားရှိမရှိ စစ်ပါ။</a></p>
        {!review && <>
          <PosShops selected={code} onChoose={choose} disabled={busy} />
          <label className="block">POS ဆိုင်ကုဒ်
            <input className="block min-h-11 w-full rounded-lg border bg-background px-3" autoCapitalize="characters"
              value={code} maxLength={64} disabled={busy} placeholder="SH-ABCDE" onChange={e => choose(e.target.value.trim())} />
          </label>
          <Button type="button" className="h-auto min-h-11 w-full whitespace-normal leading-6" variant="outline" disabled={busy || !code} onClick={() => run(false)}>
            {busy ? 'စစ်ဆေးနေပါသည်…' : 'ဆိုင်၊ ပစ္စည်းနှင့် ဈေးနှုန်း စစ်မည်'}
          </Button>
        </>}
        {review && draft && <>
          <button className="underline" type="button" disabled={busy} onClick={() => choose('')}>ဆိုင် ပြန်ရွေးရန်</button>
          <p className="font-bold">{review.name} · {review.code}</p>
          <p>{review.township} · {review.phone}</p>
          <ul className="divide-y">{review.lines.map(line => <li key={line.modelNo + '/' + line.colorCode} className="py-2">
            <b>{line.modelNo} · {line.colorCode} {line.colorName}</b> · Stock {line.available}
            <p>{formatKyat(line.unitPrice)} × {line.qty} = {formatKyat(line.qty * line.unitPrice)}</p>
          </li>)}</ul>
          <p className="font-semibold">{review.pieces} ခု · POS ပုံမှန်ဈေး {formatKyat(review.total)}</p>
          {credit && <p>ဒီအော်ဒါအတွက် Credit ၇ ရက် · {dueDate(review.dueAt)} အထိ</p>}
          {review.similar.length > 0 && <p role="alert" className="font-bold text-destructive">
            တူညီသောငွေပမာဏဖြင့် ဘောက်ချာရှိသည်။ အော်ဒါတူလျှင် ထပ်မဖြတ်ပါနှင့်။ {review.similar.join(', ')}
          </p>}
          {!draft.enabled && <PreviewWarning />}
          <label className="flex gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0" checked={confirmed}
            disabled={busy || !draft.enabled} onChange={e => setConfirmed(e.target.checked)} />
            ဆိုင်၊ ပစ္စည်း၊ ဈေးနှုန်း စစ်ပြီးပါပြီ။ ဒီအော်ဒါအတွက် ဘောက်ချာ မဖြတ်ရသေးပါ။
          </label>
          {prepaid && <label className="flex gap-3 font-semibold"><input type="checkbox" className="mt-1 size-5 shrink-0"
            checked={verified} disabled={busy || !draft.enabled} onChange={e => setVerified(e.target.checked)} />
            {order.bank || 'KPay'} မှာ {formatKyat(review.total)} ငွေဝင်ကြောင်း စစ်ပြီးပါပြီ။</label>}
          <p>Stock လျော့ပြီး {credit ? 'ဆိုင်အကြွေး တိုးပါမည်။' : cod ? 'ပို့ချိန် ငွေကောက်ရန် စာရင်းဝင်ပါမည်။' : 'ငွေကျေပြီးအဖြစ် မှတ်ပါမည်။'} ဝယ်သူထံ အတည်ပြုစာ ပို့ပါမည်။</p>
          <Button type="button" className="h-auto min-h-12 w-full whitespace-normal leading-6"
            disabled={!draft.enabled || !confirmed || busy || (prepaid && !verified)} onClick={() => run(true)}>
            {busy ? 'ဘောက်ချာ ဖြတ်နေသည်…' : 'စစ်ဆေးပြီး · POS ဘောက်ချာဖြတ်မည်'}
          </Button>
        </>}
      </>}
    </section>
  );
}
