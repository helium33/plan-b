import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { notifyOrder } from '@/lib/order-alert';
import { env } from '@/lib/env';
import { formatKyat } from '@/lib/format';
import { Suspense, lazy, useEffect, useState, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ReceiptText, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { approvalText, useApproval } from '@/app/components/notifications/order-messages';
import { DispatchPanel } from '@/app/components/order/dispatch-panel';
import { OrderHistoryDrawer } from '@/app/components/order/order-history';
import { PrintableVoucher } from '@/app/components/order/printable-voucher';
import {
  BranchPicker,
  PaymentPicker,
  ShopDetailsForm,
} from '@/app/components/order/shop-details-form';
import { Button } from '@/app/components/ui/button';
import { ROUTES } from '@/app/config/navigation';
import { useAuth } from '@/app/hooks/use-auth';
import { useDocumentTitle } from '@/app/hooks/use-document-title';
import { useFrames } from '@/app/hooks/use-frames';
import { useRole } from '@/app/hooks/use-role';
import { draftPieceCount, selectedBranch, useOrderStore } from '@/app/stores/order-store';
import { buildTelegramUrl, buildViberUrl, orderReference, resolveShipTo } from '@/lib/dispatch';
import { saveOrder } from '@/lib/firestore/orders';
import { frameDisplayName } from '@/lib/product';
import { priceOrder } from '@/lib/wholesale';

/**
 * Ordering on credit, loaded only for accounts that can. It carries the POS
 * integration — stock lookups, the credit rules, the batch write — which a
 * buyer who sends orders over Telegram never runs and should not download.
 */
const CreditCheckout = lazy(() =>
  import('@/app/components/credit/credit-checkout').then((m) => ({ default: m.CreditCheckout })),
);

/* ── Page ──────────────────────────────────────────────────────────────────── */

export function OrderPage() {
  const { t } = useTranslation();
  useDocumentTitle(t('nav.order'));

  const { frames, failed } = useFrames();
  const { user } = useAuth();
  const { ready: roleReady, can } = useRole();

  const quantities = useOrderStore((s) => s.quantities);
  const shop = useOrderStore((s) => s.shop);
  const branches = useOrderStore((s) => s.branches);
  const shipToBranchId = useOrderStore((s) => s.shipToBranchId);
  const paymentMethod = useOrderStore((s) => s.paymentMethod);
  const bank = useOrderStore(s => s.bank);
  const clearAll = useOrderStore((s) => s.clearAll);

  const totals = useMemo(() => priceOrder(frames ?? [], quantities), [frames, quantities]);
  const branch = selectedBranch({ branches, shipToBranchId });

  /** The printable part of the page — everything the image/PDF export captures. */
  const voucherRef = useRef<HTMLDivElement>(null);

  const [verified, setVerified] = useState('');
  const [transfer, setTransfer] = useState('');
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<{ id: string; message: string; status: string; uid: string }>();
  const approval = useApproval(receipt?.id);
  const [review, setReview] = useState('');
  useEffect(() => {
    if (!receipt || receipt.uid !== user?.uid) return;
    return onSnapshot(doc(db, 'users', receipt.uid, 'orders', receipt.id),
      snap => setReview(snap.get('review') ?? ''), () => setReview(''));
  }, [receipt, user?.uid]);

  const phone = (branch?.phone.trim() || shop.phone).replace(/[()\s-]/g, '');
  const delivery = {
    shopName: shop.shopName.trim(), contactName: shop.contactName.trim(),
    phone, mainPhone: shop.phone, location: shop.location,
    shipTo: branch ? [branch.label, branch.city, branch.address].filter(Boolean).join(', ') : shop.location,
  };
  const credit = paymentMethod === 'credit';
  // The separate storefront must always send a request for owner approval,
  // even when the buyer happens to have a POS role on the storefront.
  const pos = credit && env.firebase.projectId !== 'sneaker-c6766' && can('purchase:credit');
  const validPhone = /^(09|\+959)\d{7,9}$/.test(phone);
  const overStock = totals.lines.flatMap(l => l.entries
    .filter(e => e.variant.onHand !== undefined && e.qty > e.variant.onHand)
    .map(e => l.frame.frameCode + ' ' + e.variant.cNumber + ' · Stock ' + e.variant.onHand));
  const ready = !overStock.length && roleReady && totals.totalPieces > 0 && totals.totalPieces === draftPieceCount(quantities)
    && delivery.shopName && delivery.contactName && (branch ? branch.address : shop.location).trim()
    && validPhone && verified === phone
    && (paymentMethod !== 'bank-transfer' || bank)
    && (paymentMethod !== 'kpay' || transfer.trim().length >= 4);

  useEffect(() => {
    if (receipt) window.scrollTo(0, 0);
  }, [receipt]);

  function complete(id: string, amount: number, due?: Date) {
    if (!user) return;
    void notifyOrder(id, user.uid);
    const status = due ? 'Credit စာရင်းထဲ ထည့်ပြီးပါပြီ။ ပေးချေရမည့်နေ့ ' + due.toLocaleDateString('en-GB')
      : credit ? 'Credit ၇ ရက် လျှောက်ထားပြီးပါပြီ။ Admin အတည်ပြုရန် စောင့်နေပါသည်။'
      : paymentMethod === 'cod' ? 'ပစ္စည်းရောက်မှ ငွေရှင်းပါ။'
      : paymentMethod === 'bank-transfer' ? 'ဘဏ်ငွေလွှဲမှုကို Admin စစ်ဆေးပါမည်။'
      : 'KPay ငွေလွှဲမှုကို Admin စစ်ဆေးအတည်ပြုပါမည်။';
    const message = ['Plan B • ' + id, delivery.shopName,
      ...totals.lines.map(l => l.frame.frameCode + ' ' + l.entries.map(e => e.variant.cNumber + '×' + e.qty).join(', ')),
      formatKyat(amount), status].join('\n');
    setReview('new');
    setReceipt({ id, message, status, uid: user.uid });
    clearAll();
    setTransfer('');
    setVerified('');
  }

  async function submit() {
    if (!user || !ready || busy || pos) return;
    setBusy(true);
    const id = orderReference(totals, shop) + '-' + crypto.getRandomValues(new Uint32Array(2)).join('-');
    try {
      await saveOrder(user.uid, {
        id, createdAtMs: Date.now(),
        lines: totals.lines.map((line) => ({
          frameId: line.frame.id,
          frameCode: line.frame.frameCode,
          name: frameDisplayName(line.frame),
          unitPriceKyat: line.frame.wholesalePrice,
          colours: line.entries.map((entry) => ({
            cNumber: entry.variant.cNumber,
            qty: entry.qty,
          })),
          totalPieces: line.totalPieces,
          subtotalKyat: line.subtotalKyat,
        })),
        totalPieces: totals.totalPieces,
        subtotalKyat: totals.subtotalKyat,
        ...delivery, paymentMethod, bank, transferRef: paymentMethod === 'kpay' ? transfer.trim() : '',
        note: shop.note, quantities,
      });
    } catch {
      toast.error('အော်ဒါ မတင်နိုင်ပါ။ ဘောက်ချာကို သိမ်းထားပါသည်။ ငွေထပ်မလွှဲဘဲ Hotline သို့ ဆက်သွယ်ပါ။');
      return;
    } finally {
      setBusy(false);
    }
    complete(id, totals.subtotalKyat);
  }

  // `quantities` is the source of truth for "is there a draft?", not `totals`:
  // until the catalogue loads there are no priced lines, and showing the empty
  // state then would tell a buyer their order had vanished.
  const hasDraft = Object.keys(quantities).length > 0;

  if (!hasDraft && receipt && receipt.uid === user?.uid) {
    const telegram = buildTelegramUrl(receipt.message);
    const viber = buildViberUrl(receipt.message);
    return (
      <section className="mx-auto my-8 max-w-lg space-y-4 rounded-3xl border bg-card p-6 text-sm leading-7">
        <h1 className="text-lg font-bold text-primary">အော်ဒါတင်ခြင်း ပြီးဆုံးပါပြီ</h1>
        <p>{receipt.id} · {approval ? approvalText(approval) : receipt.status}</p>
        {!approval && review && <p role="status" className="font-bold">{review === 'new' ? 'Admin မကြည့်ရသေးပါ' : 'Admin ကြည့်ပြီးပါပြီ'}</p>}
        {!approval?.cancelled && <p>{!approval && 'အတည်ပြုပြီး ၃ ရက်အတွင်း ပစ္စည်းပို့ပေးပါမည်။ '}ဝယ်ယူအားပေးမှုအတွက် Plan B မိသားစုမှ ကျေးဇူးတင်ပါသည်။</p>}
        <p>မေးမြန်းလိုပါက <a className="underline" href="tel:09777661886">Plan B Hotline 09777661886</a> သို့ ဆက်သွယ်ပါ။</p>
        <p>စာပို့ရန် Telegram တွင် Send ကိုနှိပ်ပါ။ Viber တွင် 09777661886 ကို ရွေးပို့ပါ။</p>
        <div className="flex gap-3">
          <Button asChild><a href={telegram.ok ? telegram.url : 'https://t.me/auravision2914_mm'}>Telegram</a></Button>
          <Button asChild variant="outline"><a href={viber.ok ? viber.url : 'viber://chat?number=%2B959777661886'}>Viber</a></Button>
        </div>
        <OrderHistoryDrawer />
        <Link className="block underline" to={ROUTES.catalog}>ပစ္စည်းများ ပြန်ကြည့်ရန်</Link>
      </section>
    );
  }

  if (!hasDraft) {
    return (
      <div className="px-4 py-16 text-center">
        <ReceiptText
          className="mx-auto h-9 w-9 text-muted-foreground"
          strokeWidth={1.4}
          aria-hidden="true"
        />
        <h1 className="mt-4 text-base font-semibold text-foreground">
          <span className="font-myanmar">{t('order.emptyTitle')}</span>
        </h1>
        <p className="mx-auto mt-1.5 max-w-xs text-sm leading-relaxed text-muted-foreground">
          {t('order.emptyBody')}
        </p>

        <Button asChild className="mt-6 min-h-11">
          <Link to={ROUTES.catalog}>
            <ArrowLeft className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            <span className="font-myanmar">{t('order.emptyAction')}</span>
          </Link>
        </Button>

        {/* Offered here too: an empty voucher is exactly where a returning buyer
            reaches for "the same as last time". */}
        <div className="mx-auto mt-3 max-w-xs">
          <OrderHistoryDrawer />
        </div>
      </div>
    );
  }

  return (
    // Capped narrower than the catalogue on purpose: a voucher is a document to
    // read down, and stretching it across a 1280px screen turns every line into
    // a label at one edge and a number at the other.
    <fieldset disabled={busy} className="mx-auto min-w-0 max-w-2xl space-y-3 px-4 py-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">
            <span className="font-myanmar">{t('order.title')}</span>
          </h1>
          <p className="mt-0.5 text-[0.72rem] text-muted-foreground" dir="ltr">
            {t('order.reference')}: {orderReference(totals, shop)}
          </p>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0 text-muted-foreground hover:text-destructive"
          onClick={() => {
            clearAll();
            toast.success(t('order.cleared'));
          }}
        >
          <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          {t('order.clearAll')}
        </Button>
      </header>

      <OrderHistoryDrawer />

      {overStock.length > 0 && <p role="alert" className="rounded-xl border p-3 text-sm leading-7 text-destructive">
        လက်ကျန်ထက် ပိုနေပါသည်။ အရေအတွက် ပြန်ပြင်ပါ။ {overStock.join(' / ')}
      </p>}
      {failed ? (
        <p
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-foreground"
        >
          {t('order.pricingUnavailable')}
        </p>
      ) : null}

      {/*
        `voucherRef` wraps only the printed document, not the editable fields
        below it. `PrintableVoucher` renders the shop's details as plain text
        from the very same store `ShopDetailsForm` writes to — the two are
        never out of sync, but only one of them belongs in an exported image.
        See the note at the top of `printable-voucher.tsx`.
      */}
      <div ref={voucherRef}>
        {frames === null ? (
          <p className="rounded-3xl border border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
            {t('common.loading')}
          </p>
        ) : totals.lines.length === 0 ? (
          <p className="rounded-3xl border border-destructive/30 bg-destructive/5 px-4 py-10 text-center text-sm text-foreground">
            {t('order.linesUnavailable')}
          </p>
        ) : (
          <PrintableVoucher
            totals={totals}
            shop={shop}
            shipTo={resolveShipTo(branch, shop, t('order.mainShop'))}
            reference={orderReference(totals, shop)}
            paymentMethod={paymentMethod}
            bank={bank}
          />
        )}
      </div>

      <ShopDetailsForm />
      <BranchPicker />
      <PaymentPicker />
      <section className="space-y-4 rounded-3xl border bg-card p-4 text-sm leading-7">
        <h2 className="text-base font-bold">အော်ဒါ အတည်ပြုရန် · {formatKyat(totals.subtotalKyat)}</h2>
        {paymentMethod === 'kpay' && (
          <div className="rounded-xl bg-muted p-3">
            {env.useSampleCatalogue && <strong className="text-destructive">စမ်းသပ်စနစ် ဖြစ်ပါသည်။ ငွေမလွှဲပါနှင့်။</strong>}
            <p>KPay · U Yan Naing Soe · <strong>09965381717</strong></p>
            <p>လက်ခံသူအမည် စစ်ပြီးမှ ငွေလွှဲပါ။ Admin က ငွေဝင်ကြောင်း စစ်ဆေးပါမည်။</p>
            <label>ငွေလွှဲမှတ်တမ်းအမှတ် (PIN / OTP မထည့်ပါနှင့်)
              <input className="block min-h-11 w-full rounded-lg border bg-background px-3" maxLength={60}
                value={transfer} onChange={e => setTransfer(e.target.value)} />
            </label>
          </div>
        )}
        <p>ဆိုင်အမည်၊ လက်ခံသူအမည်၊ ဖုန်းနှင့် ပို့ရမည့်လိပ်စာ ဖြည့်ပါ။ ၃ ရက်အတွင်း ပို့ပေးပါမည်။</p>
        {!validPhone && <p className="text-destructive">09 သို့မဟုတ် +959 ဖြင့် စသော ဖုန်းနံပါတ် ထည့်ပါ။</p>}
        <label className="flex items-center gap-3 rounded-xl border p-3">
          <input type="checkbox" className="size-5 shrink-0" disabled={!validPhone}
            checked={!!phone && verified === phone} onChange={e => setVerified(e.target.checked ? phone : '')} />
          {phone || '09…'} သည် အော်ဒါအတည်ပြုရန် ဆက်သွယ်နိုင်သော ဖုန်းနံပါတ်မှန်ပါသည်။
        </label>
        <p>အတည်ပြုပြီးလျှင် Admin ဆီ အော်ဒါပို့ပါမည်။ မေးမြန်းရန် <a className="underline" href="tel:09777661886">09777661886</a></p>
        {!user ? <Link to={ROUTES.signIn} className="underline">ဝယ်ယူရန် အကောင့်ဝင်ပါ</Link>
          : pos ? ready && <Suspense fallback={null}>
            <CreditCheckout totals={totals} note={shop.note} delivery={delivery} onBusy={setBusy} complete={complete} />
          </Suspense> : (
            <Button className="min-h-12 w-full" disabled={!ready || busy} onClick={submit}>
              {busy ? 'ပေးပို့နေပါသည်…' : 'သေချာပြီ၊ ဝယ်မယ်'}
            </Button>
          )}
      </section>
      <p className="px-2 text-xs leading-6">ဘောက်ချာ မျှဝေခြင်းဖြင့် အော်ဒါမတင်ရသေးပါ။ အပေါ်ရှိ အတည်ပြုခလုတ်ကို နှိပ်ပါ။</p>
      <DispatchPanel
        totals={totals}
        shop={shop}
        branch={branch}
        paymentMethod={paymentMethod}
        bank={bank}
        voucherRef={voucherRef}
      />
    </fieldset>
  );
}
