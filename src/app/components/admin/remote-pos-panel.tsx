import { RefreshCw, Store } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { useAuth } from '@/app/hooks/use-auth';
import type { useRemoteCatalogue } from '@/app/hooks/use-remote-catalogue';

const messages: Record<string, string> = {
  SETUP: 'Cloudflare Worker ရဲ့ POS_SERVICE_ACCOUNT မှာ form-data-get အတွက် JSON ကို စစ်ပါ။',
  KEY: 'POS သော့ဖြင့် Google ကို ချိတ်မရပါ။ JSON အပြည့်အစုံနဲ့ Key အလုပ်လုပ်သေးလား စစ်ပါ။',
  POS_ACCESS: 'form-data-get မှာ plan-b-credit ကို Cloud Datastore Viewer ဖတ်ခွင့်ပေးထားလား စစ်ပါ။',
  OWNER: 'အသစ်ပြန်ယူရန် ဆိုင်ပိုင်ရှင် အကောင့်ဖြင့် ဝင်ပါ။',
  CONFIG: 'Website Firebase project နဲ့ Cloudflare PLAN_B binding ကို စစ်ပါ။',
  BUSY: 'POS ပစ္စည်းစာရင်းကို ရယူနေပါသည်။ ခဏနေရင် ပြန်စစ်ပါ။',
  STALE: 'POS ကို ခဏတာ ချိတ်မရလို့ နောက်ဆုံးသိမ်းထားသည့် စာရင်းကို ပြထားပါသည်။',
};

export function RemotePosPanel({ snapshot, error, busy, refresh }: ReturnType<typeof useRemoteCatalogue>) {
  const { user } = useAuth();
  const owner = user?.emailVerified && user.email?.toLowerCase() === 'kyawwinhtun564@gmail.com';
  const stock = snapshot?.items.reduce((n, item) => n + item.variants.reduce((s, v) => s + v.available, 0), 0);
  return (
    <section className="mb-5 rounded-2xl border border-primary/20 bg-card p-4 text-sm leading-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><Store className="size-4" />POS · form-data-get</h2>
        <Button type="button" className="min-h-11" disabled={busy} onClick={() => void refresh(!!owner)}>
          <RefreshCw className={busy ? 'size-4 animate-spin' : 'size-4'} />
          {busy ? 'စာရင်းယူနေသည်…' : owner ? 'POS မှ အခု ပြန်ယူမည်' : 'ပြန်စစ်မည်'}
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 text-destructive">{messages[error] || 'POS စာရင်းကို မရသေးပါ။ အင်တာနက်နှင့် Worker ကို စစ်ပါ။'}</p>}
      {snapshot && <div role="status" className="mt-2">
        <strong>မော်ဒယ် {snapshot.items.length} မျိုး · LOC-MAIN လက်ကျန် {stock} ခု</strong>
        <p className="text-xs leading-6 text-muted-foreground">နောက်ဆုံး ရယူချိန် {new Date(snapshot.fetchedAt).toLocaleString('en-GB', { timeZone: 'Asia/Yangon' })} (မြန်မာစံတော်ချိန်)</p>
        {snapshot.items.length === 0 && <p>POS မှာ ဖွင့်ထားသည့် FRAME မော်ဒယ် မတွေ့ပါ။</p>}
        {snapshot.skipped > 0 && <p>မော်ဒယ်နံပါတ် ထပ်နေ၍ {snapshot.skipped} မျိုး ချန်ထားပါသည်။</p>}
      </div>}
      <p className="mt-2 text-xs leading-6">ဈေးနှုန်းနှင့် Stock ကို POS မှာ ပြင်ပါ။ ပုံမပါသေးလည်း Customer မြင်ရပါမည်။ ဒီမှာ ပုံထည့်ခြင်း၊ ဖျောက်ခြင်း လုပ်နိုင်ပါသည်။</p>
    </section>
  );
}
