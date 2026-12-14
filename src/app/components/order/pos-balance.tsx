import { useEffect, useState } from 'react';
import { env } from '@/lib/env';
import { formatKyat } from '@/lib/format';
import { useAuth } from '@/app/hooks/use-auth';

export type Balance = {
  voucherNo: string;
  status: string;
  paid: number;
  due: number;
  credited: number;
  refunded?: number;
  dueAt: number;
  total: number;
};

const path = import.meta.env.VITE_POS_CREDIT_PATH;
export const separatePos = path === '/api/pos-credit' && env.firebase.projectId === 'sneaker-c6766'
  && !env.useSampleCatalogue && !env.useEmulators;

export function isWebOrder(order: { id: string; review?: string; paymentMethod: string; voucherId?: string }) {
  return separatePos && ['credit', 'cod', 'kpay', 'bank-transfer'].includes(order.paymentMethod) && !order.voucherId && !!order.review
    && /^PBW-[A-Z0-9]{4}-[0-9]{1,10}-[0-9]{1,10}$/.test(order.id);
}

export async function posRequest<T>(body: object, uid?: string): Promise<T> {
  const { auth } = await import('@/lib/firebase-staff');
  if (!separatePos || !auth.currentUser || (uid && uid !== auth.currentUser.uid)) throw new Error('AUTH');
  const token = await auth.currentUser.getIdToken();
  const reply = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(25000),
  });
  const result = await reply.json();
  if (!reply.ok) throw new Error((result.error || 'UNAVAILABLE') + (result.detail ? ' · ' + result.detail : ''));
  return result;
}

// Refresh when reopened or returning to the app. While a buyer is waiting,
// check for payments for five minutes, then leave refresh under their control.
export function usePosBalances(ids: string[], watch = false) {
  const { user } = useAuth();
  const key = user && ids.length ? user.uid + '/' + ids.join(',') : '';
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ key: string; data?: Record<string, Balance>; enabled?: boolean; error?: string; messagePending?: boolean }>();
  useEffect(() => {
    if (!key) {
      setState(undefined);
      return;
    }
    let cancelled = false;
    const refresh = () => { if (!document.hidden) setTick(n => n + 1); };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('plan-b-order-status', refresh);
    setState(previous => previous?.key === key && previous.data ? previous : { key });
    posRequest<{ balances: Record<string, Balance>; enabled: boolean; messagePending?: boolean }>({ action: 'balances', ids })
      .then(r => { if (!cancelled) setState({ key, data: r.balances, enabled: r.enabled, messagePending: r.messagePending }); })
      .catch(e => { if (!cancelled) setState({ key, error: e.message || 'UNAVAILABLE' }); });
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('plan-b-order-status', refresh);
    };
  }, [key, tick]);
  const waiting = !!state?.data && ids.some(id => {
    const bill = state.data?.[id];
    return !bill || (bill.status !== 'VOID' && bill.due > 0);
  });
  useEffect(() => {
    if (!watch || !key) return;
    const timer = window.setInterval(() => {
      if (waiting && !document.hidden) setTick(n => n + 1);
    }, 60000);
    const stop = window.setTimeout(() => window.clearInterval(timer), 301000);
    return () => { window.clearInterval(timer); window.clearTimeout(stop); };
  }, [watch, key, waiting]);
  return {
    enabled: state?.key === key && !!state.enabled,
    messagePending: state?.key === key && !!state.messagePending,
    balances: state?.key === key ? state.data : undefined,
    error: state?.key === key ? state.error : undefined,
    refresh: () => setTick(n => n + 1),
  };
}

export function dueDate(ms: number) {
  return new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Asia/Yangon' });
}

export function PosBalance({ bill }: { bill: Balance }) {
  return (
    <div role="status" className="my-2 space-y-1 rounded-xl bg-primary/5 p-3 leading-6">
      <p className="font-semibold">POS · {bill.voucherNo}</p>
      {bill.status === 'VOID' ? <p>ဘောက်ချာပယ်ဖျက်ထားပါသည်။ {!!bill.refunded && 'ပြန်အမ်းပြီး ' + formatKyat(bill.refunded)}</p> : <>
        <p>ချေပြီး {formatKyat(bill.paid)}{bill.credited > 0 && ' · ပြန်အမ်းငွေ ' + formatKyat(bill.credited)}</p>
        <p className="font-bold">{bill.due ? 'လက်ကျန် ' + formatKyat(bill.due) : 'ငွေကျေပြီးပါပြီ'}</p>
        {bill.due > 0 && <p>ပေးချေရမည့်နေ့ {dueDate(bill.dueAt)}</p>}
      </>}
    </div>
  );
}
