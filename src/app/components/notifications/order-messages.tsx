import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Bell, CheckCircle2, CircleX } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/app/hooks/use-auth';
import { posRequest, separatePos } from '@/app/components/order/pos-balance';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle, DrawerTrigger } from '@/app/components/ui/drawer';
import { NotificationsCard } from './notifications-card';

type Message = { id: string; voucherNo: string; at: number; method: string; cancelled: boolean };
const Messages = createContext<{ rows: Message[]; unread: number; loading: boolean; error: boolean;
  open: boolean; toggle: (open: boolean) => void; refresh: () => void } | null>(null);

export function approvalText(row: Message) {
  return row.cancelled ? 'Admin မှ အော်ဒါကို ပယ်ဖျက်ပြီးပါပြီ။'
    : 'Admin မှ စစ်ဆေးပြီးပါပြီ။ ပစ္စည်းကို ၃ ရက်အတွင်း လာပို့ပေးပါမယ်။';
}

export function useApproval(id?: string) {
  return useContext(Messages)?.rows.find(row => row.id === id);
}

export function BuyerMessages({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!separatePos || !user) return children;
  return <Inbox key={user.uid} uid={user.uid}>{children}</Inbox>;
}

function Inbox({ uid, children }: { uid: string; children: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(params.get('messages') === '1');
  const [rows, setRows] = useState<Message[]>([]);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const storageKey = 'pb-message-read/' + uid;
  const [read, setRead] = useState(() => {
    try { return Number(localStorage.getItem(storageKey)) || 0; } catch { return 0; }
  });
  const shown = useRef(read);
  const refresh = () => setTick(n => n + 1);
  useEffect(() => {
    if (params.get('messages') !== '1') return;
    setOpen(true);
    const next = new URLSearchParams(params);
    next.delete('messages');
    setParams(next, { replace: true });
  }, [params, setParams]);
  useEffect(() => {
    const check = () => { if (!document.hidden) refresh(); };
    const pushed = (event: MessageEvent) => { if (event.data?.type === 'order-status') check(); };
    document.addEventListener('visibilitychange', check);
    navigator.serviceWorker?.addEventListener('message', pushed);
    const timer = window.setInterval(check, 30000);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      navigator.serviceWorker?.removeEventListener('message', pushed);
    };
  }, []);
  useEffect(() => {
    let running = true;
    posRequest<{ messages: Message[] }>({ action: 'messages' }, uid).then(({ messages }) => {
      if (!running) return;
      setRows(messages);
      setError(false);
      const latest = messages[0];
      if (latest && latest.at > shown.current) {
        shown.current = latest.at;
        window.dispatchEvent(new Event('plan-b-order-status'));
        if (!open) toast(approvalText(latest), { id: 'order-update', duration: 6500,
          action: { label: 'စာဖတ်ရန်', onClick: () => setOpen(true) } });
      }
    }).catch(() => { if (running) setError(true); }).finally(() => { if (running) setLoading(false); });
    return () => { running = false; };
  }, [uid, tick, open]);
  useEffect(() => () => { toast.dismiss('order-update'); }, []);
  useEffect(() => {
    if (!open || !rows.length || rows[0].at <= read) return;
    setRead(rows[0].at);
    try { localStorage.setItem(storageKey, String(rows[0].at)); } catch { /* Session only. */ }
  }, [open, rows, storageKey, read]);
  const unread = rows.filter(row => row.at > read).length;
  return <Messages.Provider value={{ rows, unread, loading, error, open, toggle: setOpen, refresh }}>{children}</Messages.Provider>;
}

export function MessageBell() {
  const inbox = useContext(Messages);
  if (!inbox) return null;
  const { rows, open, toggle, unread, loading, error, refresh } = inbox;
  return (
    <Drawer open={open} onOpenChange={toggle}>
      <DrawerTrigger asChild>
        <button type="button" aria-label={'အော်ဒါ စာတိုက်ပုံး · မဖတ်ရသေးသောစာ ' + unread}
          className="relative grid size-11 shrink-0 place-items-center rounded-full text-primary hover:bg-accent">
          <Bell className="size-5" />
          {!!unread && <span className="absolute right-0 top-0 min-w-5 rounded-full bg-destructive px-1 text-xs font-bold leading-5 text-white">{unread}</span>}
        </button>
      </DrawerTrigger>
      <DrawerContent className="max-h-[85dvh]">
        <DrawerHeader>
          <DrawerTitle>အော်ဒါ စာတိုက်ပုံး</DrawerTitle>
          <DrawerDescription>သင့်အော်ဒါများအတွက် Plan B Vision မှ အကြောင်းကြားစာများ</DrawerDescription>
        </DrawerHeader>
        <div className="mx-auto w-full max-w-lg space-y-3 overflow-y-auto px-4 pb-8 text-sm leading-7">
          {error ? <p role="alert">စာအသစ် မရနိုင်သေးပါ။ <button type="button" className="underline" onClick={refresh}>ပြန်စစ်ရန်</button></p> :
            loading ? <p>စာများ ဖွင့်နေပါသည်…</p> : !rows.length && <p>စာမရှိသေးပါ။ Admin စစ်ဆေးပြီးချိန်မှာ ဒီနေရာမှာ ပြပါမယ်။</p>}
          {rows.map(row => <article key={row.id} className="space-y-1 rounded-2xl border bg-card p-4">
            <p className="flex items-center gap-2 font-bold">{row.cancelled ? <CircleX className="size-5 text-destructive" /> :
              <CheckCircle2 className="size-5 text-primary" />}{row.id}</p>
            <p>{approvalText(row)}</p>
            {!row.cancelled && row.method === 'credit' && <p>Credit ၇ ရက် စာရင်းဝင်ပြီးပါပြီ။</p>}
            {!row.cancelled && row.method === 'cod' && <p>ပစ္စည်းရောက်ချိန် ငွေရှင်းပေးပါ။</p>}
            <p className="text-xs leading-6 text-muted-foreground">{row.voucherNo}<br />
              {new Date(row.at).toLocaleString('en-GB', { timeZone: 'Asia/Yangon' })}</p>
          </article>)}
          <NotificationsCard />
        </div>
      </DrawerContent>
    </Drawer>
  );
}
