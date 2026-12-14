import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/app/hooks/use-auth';
import { posRequest, separatePos } from '@/app/components/order/pos-balance';
import { formatKyat } from '@/lib/format';

type Shop = { code: string; name: string; nameMM: string; township: string; outstanding: number | null };
type Directory = { shops: Shop[]; enabled: boolean };

export function usePosOwner() {
  const { user } = useAuth();
  return separatePos && user?.emailVerified && user.email?.toLowerCase() === 'kyawwinhtun564@gmail.com';
}

export function PreviewWarning() {
  return <p className="rounded-xl bg-muted p-3 text-sm leading-7" role="status">
    ကြိုကြည့်ရန်သာ ဖွင့်ထားပါတယ်။ ဘောက်ချာဖြတ်ရန် POS စာရင်းရေးခွင့်ပေးပြီး Cloudflare မှာ
    {' '}<b>POS_CREDIT_MODE</b> ကို <b>approve</b> ပြောင်းပါ။
  </p>;
}

export function PosShops({ onChoose, selected, disabled }: {
  onChoose?: (code: string) => void; selected?: string; disabled?: boolean;
}) {
  const owner = usePosOwner();
  const [directory, setDirectory] = useState<Directory>();
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [version, reload] = useState(0);
  const [owing, setOwing] = useState(false);
  useEffect(() => {
    if (!owner) return;
    let active = true;
    setError('');
    setDirectory(undefined);
    posRequest<Directory>({ action: 'shops' }).then(value => {
      if (active) setDirectory(value);
    }).catch(e => { if (active) setError(e.message || 'UNAVAILABLE'); });
    return () => { active = false; };
  }, [version, owner]);
  if (!owner) return null;
  const shops = directory?.shops ?? [];
  const visible = shops.filter(s => (!owing || (s.outstanding ?? 0) > 0)
    && [s.name, s.nameMM, s.code, s.township].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <section className="space-y-3 rounded-xl border bg-card p-3 text-sm leading-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>POS · {onChoose ? 'ဆိုင်ရွေးရန်' : 'ဆိုင်အလိုက် အကြွေးစာရင်း'} {directory && '(' + shops.length + ')'}</strong>
        <button type="button" className="min-h-10 text-primary underline" disabled={disabled || (!directory && !error)}
          onClick={() => { onChoose?.(''); reload(v => v + 1); }}>ပြန်ယူမည်</button>
      </div>
      {error ? <p role="alert" className="text-destructive">POS ဆိုင်စာရင်း မရသေးပါ။ {error === 'SETUP'
        ? 'Cloudflare ရဲ့ POS_SERVICE_ACCOUNT ကို စစ်ပါ။' : error === 'POS_ACCESS'
          ? 'form-data-get ဖတ်ခွင့်ကို စစ်ပါ။' : 'ခဏနေရင် ပြန်စစ်ပါ။'}</p> :
        !directory ? <p role="status">ဆိုင်စာရင်း ရယူနေသည်…</p> : <>
          {!directory.enabled && <PreviewWarning />}
          <input type="search" aria-label="POS ဆိုင်ရှာရန်" placeholder="ဆိုင်အမည်၊ ကုဒ်၊ မြို့နယ်"
            disabled={disabled} value={search} onChange={e => { setSearch(e.target.value); onChoose?.(''); }}
            className="min-h-11 w-full rounded-xl border bg-background px-3" />
          {!onChoose && <div className="flex flex-wrap justify-between gap-2">
            <label><input type="checkbox" checked={owing} onChange={e => setOwing(e.target.checked)} /> အကြွေးကျန်သည့်ဆိုင်များသာ</label>
            <Link className="text-primary underline" to="/admin/orders">အော်ဒါ စစ်ဆေးရန်</Link>
          </div>}
          {!visible.length && <p>ဆိုင်မတွေ့ပါ။ POS တွင် ဆိုင်ဖွင့်ထားသလား စစ်ပါ။</p>}
          <ul className={onChoose ? 'max-h-52 divide-y overflow-y-auto' : 'max-h-[60vh] divide-y overflow-y-auto'}>
            {visible.map((shop, i) => {
              const row = <span className="flex flex-wrap items-center justify-between gap-1 py-2">
                <span className="min-w-0 break-words"><b>{shop.name} {shop.nameMM}</b>
                  <span className="block text-xs leading-6 text-muted-foreground">{shop.code} · {shop.township}</span></span>
                <span className="font-medium">{shop.outstanding === null ? 'စာရင်းစစ်ရန်' : 'ကျန် ' + formatKyat(shop.outstanding)}</span>
              </span>;
              return <li key={shop.code + '/' + i}>{onChoose ? <button type="button" disabled={disabled}
                className="w-full rounded-lg px-2 text-left aria-pressed:bg-primary/10 aria-pressed:text-primary"
                aria-pressed={selected === shop.code} onClick={() => onChoose(shop.code)}>{row}</button> : row}</li>;
            })}
          </ul>
        </>}
    </section>
  );
}
