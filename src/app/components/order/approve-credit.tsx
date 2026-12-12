import { useState } from 'react';
import { Button } from '@/app/components/ui/button';
import { formatKyat } from '@/lib/format';
import { dueDate, PosBalance, posRequest, usePosBalances, type Balance } from './pos-balance';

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
  POS_ACCESS: 'POS ဖတ်ရေးခွင့်ကို စစ်ပါ။',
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
  DISABLED: 'ဘောက်ချာဖြတ်ခွင့် မဖွင့်ထားပါ။',
};

function message(error: string) {
  const [kind, ...detail] = error.split(' · ');
  return reasons[kind] ? [reasons[kind], ...detail].join(' · ') : 'POS အခြေအနေကို မစစ်နိုင်ပါ။ ဘောက်ချာ ထပ်မဖြတ်မီ စာရင်းပြန်စစ်ပါ။';
}

export function ApproveCredit({ id }: { id: string }) {
  const { balances, error, refresh } = usePosBalances([id]);
  const [code, setCode] = useState('');
  const [draft, setDraft] = useState<Draft>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const bill = balances?.[id];
  const review = draft?.preview;

  async function run(approve: boolean) {
    if (busy || !code || (approve && (!draft?.enabled || !confirmed))) return;
    setBusy(true);
    setProblem('');
    setConfirmed(false);
    setDraft(undefined);
    try {
      const result = await posRequest<Draft | { posted: Balance }>({
        action: approve ? 'approve' : 'preview', id, code,
        ...(approve && { fingerprint: draft?.fingerprint, confirmed }),
      });
      if ('posted' in result) refresh();
      else setDraft(result);
    } catch (e) {
      setProblem(message((e as Error).message));
      if (approve) refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>Credit ၇ ရက် · POS</strong>
        <button className="underline" type="button" disabled={busy} onClick={() => {
          setDraft(undefined); setProblem(''); setConfirmed(false); refresh();
        }}>ပြန်စစ်ရန်</button>
      </div>
      {bill ? <PosBalance bill={bill} /> : error ? <>
        <p role="alert">{message(error)}</p>
        {error === 'SETUP' && <p>ဆိုင်ကုဒ်၊ ပစ္စည်း၊ ဈေးနှုန်းနှင့် Stock တိုက်စစ်ရန် POS ချိတ်ဆက်ဖို့ လိုပါသည်။
          {' '}<a className="underline" href="https://plan-b-vision-pos.netlify.app/vouchers" target="_blank" rel="noreferrer">POS ဘောက်ချာများ ကြည့်ရန်</a>
        </p>}
      </> : !balances
        ? <p role="status">ဘောက်ချာ ရှိမရှိ စစ်နေပါသည်…</p> : <>
        <p>အတည်ပြုရန် စောင့်နေသည်။ <a className="underline" href="https://plan-b-vision-pos.netlify.app/vouchers"
          target="_blank" rel="noreferrer">POS မှာ ဘောက်ချာ ဖြတ်ပြီးသားရှိမရှိ စစ်ပါ။</a></p>
        <label className="block">POS ဆိုင်ကုဒ်
          <input className="block min-h-11 w-full rounded-lg border bg-background px-3"
            placeholder="SH-ABCDE" value={code} maxLength={64} disabled={busy} autoCapitalize="characters"
            onChange={e => { setCode(e.target.value.trim().toUpperCase()); setDraft(undefined); setConfirmed(false); setProblem(''); }} />
        </label>
        {!draft && <Button type="button" className="h-auto min-h-11 w-full whitespace-normal leading-6" variant="outline" disabled={busy || !code} onClick={() => run(false)}>
          {busy ? 'စစ်ဆေးနေပါသည်…' : 'ဆိုင်၊ ပစ္စည်းနှင့် ဈေးနှုန်း စစ်မည်'}
        </Button>}
        {problem && <p role="alert" className="text-destructive">{problem}</p>}
        {review && <>
          <p className="font-bold">{review.name} · {review.code}</p>
          <p>{review.township} · {review.phone}</p>
          <ul className="divide-y">{review.lines.map(line => <li key={line.modelNo + '/' + line.colorCode} className="py-2">
            <b>{line.modelNo} · {line.colorCode} {line.colorName}</b> · Stock {line.available}
            <p>{formatKyat(line.unitPrice)} × {line.qty} = {formatKyat(line.qty * line.unitPrice)}</p>
          </li>)}</ul>
          <p className="font-semibold">{review.pieces} ခု · POS ပုံမှန်ဈေး {formatKyat(review.total)}</p>
          <p>ဆိုင်သတ်မှတ်ချက် {review.shopTerm} ရက် · ဒီအော်ဒါအတွက် ၇ ရက် · {dueDate(review.dueAt)} အထိ</p>
          {review.similar.length > 0 && <p role="alert" className="font-bold text-destructive">
            တူညီသောငွေပမာဏဖြင့် ဘောက်ချာရှိသည်။ အော်ဒါတူလျှင် ထပ်မဖြတ်ပါနှင့်။ {review.similar.join(', ')}
          </p>}
          {draft.enabled ? <>
            <label className="flex gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0" checked={confirmed}
              onChange={e => setConfirmed(e.target.checked)} />
              ဆိုင်၊ ပစ္စည်း၊ ဈေးနှုန်း စစ်ပြီးပါပြီ။ ဒီအော်ဒါအတွက် ဘောက်ချာ မဖြတ်ရသေးကြောင်း အတည်ပြုပါသည်။
            </label>
            <p>အတည်ပြုလျှင် Stock လျော့ပြီး ဆိုင်အကြွေး တိုးပါမည်။</p>
            <Button className="h-auto min-h-12 w-full whitespace-normal leading-6" disabled={!confirmed || busy} onClick={() => run(true)}>
              အတည်ပြုပြီး POS ဘောက်ချာဖြတ်မည်
            </Button>
          </> : <p>ကြိုကြည့်ရန်သာ ဖွင့်ထားပါသည်။ POS စာရင်း မပြောင်းပါ။</p>}
        </>}
      </>}
    </section>
  );
}
