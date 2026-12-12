/**
 * Order on credit — the voucher page's way into the POS.
 *
 * Shown to accounts that may buy on credit: a shop for itself, a sales rep or
 * an admin for the shop they have chosen. Other buyers submit a request for manual review.
 *
 * ── Two taps, on purpose ───────────────────────────────────────────────────
 * This creates a debt. The first tap shows exactly what will be billed to
 * whom; the second commits it. A one-tap button a thumb can brush while
 * scrolling a voucher is not a button that should move money.
 *
 * ── The preview is a preview ───────────────────────────────────────────────
 * The figures here — available credit, the loyalty coupon, the due date — are
 * derived live from the same rules `handlePurchase` applies, so they agree.
 * But `handlePurchase` re-reads stock and credit at the moment of ordering,
 * and the database's rules check again as it commits; whatever it answers is
 * the truth, and its answer is what the buyer is shown.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CreditCard, Gift, Loader2, Store } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Button } from '@/app/components/ui/button';
import { ROUTES } from '@/app/config/navigation';
import { useRole } from '@/app/hooks/use-role';
import { useShopCredit } from '@/app/hooks/use-shop-credit';
import { useAuthStore } from '@/app/stores/auth-store';
import type { PurchaseInput } from '@/lib/pos/handle-purchase';
import { formatKyat } from '@/lib/format';
import { canPurchase, computeDueDate } from '@/lib/pos/credit';
import { handlePurchase, type PurchaseFailure } from '@/lib/pos/handle-purchase';
import { LOYALTY_DISCOUNT_PCT, loyaltyDiscount } from '@/lib/pos/loyalty';
import type { OrderTotals } from '@/lib/wholesale';

function failureMessage(t: TFunction, failure: PurchaseFailure): string {
  switch (failure.code) {
    case 'NOT_LINKED':
      return t('account.checkout.errors.NOT_LINKED', { code: failure.frameCode });
    case 'COLOUR_NOT_IN_POS':
      return t('account.checkout.errors.COLOUR_NOT_IN_POS', { code: failure.frameCode, colour: failure.cNumber });
    case 'OUT_OF_STOCK':
      return t('account.checkout.errors.OUT_OF_STOCK', {
        lines: failure.shortages
          .map((s) => `${s.modelNo} ${s.colorCode} (${s.available}/${s.requested})`)
          .join(', '),
      });
    case 'OVER_LIMIT':
      return t('account.checkout.errors.OVER_LIMIT', {
        projected: formatKyat(failure.projected ?? 0),
        limit: formatKyat(failure.limit ?? 0),
      });
    default:
      return t(`account.checkout.errors.${failure.code}`);
  }
}

export function CreditCheckout({ totals, note, delivery, complete, onBusy }: {
  totals: OrderTotals; note?: string; delivery: PurchaseInput['delivery'];
  complete: (id: string, amount: number, due: Date) => void;
  onBusy: (value: boolean) => void;
}) {
  const { t } = useTranslation();


  const user = useAuthStore((s) => s.user);
  const { role, ready, can, shopId, shopName } = useRole();
  const account = useShopCredit(shopId, role);


  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!ready || !user || !role || !can('purchase:credit') || totals.lines.length === 0) return null;

  // Staff with no shop chosen yet: say where to choose one.
  if (!shopId) {
    return (
      <section className="rounded-3xl border border-primary/30 bg-primary/5 p-4">
        <p className="flex items-center gap-2 text-sm font-bold text-foreground">
          <Store className="h-4 w-4 text-primary" strokeWidth={2.2} aria-hidden="true" />
          <span className="font-myanmar">{t('account.checkout.title')}</span>
        </p>
        <p className="mt-1 font-myanmar text-[0.8rem] text-muted-foreground">{t('account.checkout.chooseShopFirst')}</p>
        <Button asChild size="lg" variant="outline" className="mt-3 min-h-11 w-full">
          <Link to={ROUTES.credit}>{t('account.checkout.chooseShopAction')}</Link>
        </Button>
      </section>
    );
  }

  const loaded = account.status === 'ready' ? account : null;
  const subtotal = totals.subtotalKyat;
  const discount = loaded?.loyalty.couponAvailable ? loyaltyDiscount(subtotal) : 0;
  const total = subtotal - discount;
  const gate = loaded ? canPurchase(loaded.credit, total) : null;
  const dueDate = loaded ? computeDueDate(new Date(), 7) : null;
  const name = loaded?.shop.name ?? shopName ?? '';

  const place = async () => {
    setBusy(true);
    onBusy(true);
    const result = await handlePurchase({
      actor: { uid: user.uid, name: user.displayName ?? user.email, role },
      shopId,
      lines: totals.lines.map((line) => ({
        frame: line.frame,
        entries: line.entries.map((entry) => ({ cNumber: entry.variant.cNumber, qty: entry.qty })),
      })),
      note, delivery,
    });
    setBusy(false);
    onBusy(false);
    setConfirming(false);

    if (result.ok) {
      complete(result.voucherNo, result.grandTotal, result.dueDate);
      toast.success(t('account.checkout.placed', { voucherNo: result.voucherNo, amount: formatKyat(result.grandTotal) }));

    } else {
      if (import.meta.env.DEV && 'cause' in result) console.warn('[credit order]', result.cause);
      toast.error(failureMessage(t, result));
    }
  };

  return (
    <section className="rounded-3xl border-2 border-primary/40 bg-card p-4">
      <h2 className="flex items-center gap-2 text-[0.95rem] font-bold text-foreground">
        <CreditCard className="h-5 w-5 text-primary" strokeWidth={2.2} aria-hidden="true" />
        <span className="font-myanmar">{t('account.checkout.title')}</span>
      </h2>
      <p className="mt-0.5 truncate text-[0.78rem] text-muted-foreground">{name}</p>

      {account.status === 'loading' ? (
        <div className="grid place-items-center py-6" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      ) : !loaded ? (
        <p role="alert" className="mt-3 font-myanmar text-sm text-destructive">{t('account.loadFailed')}</p>
      ) : (
        <>
          <dl className="mt-3 space-y-1.5 text-[0.85rem]">
            <div className="flex justify-between gap-3">
              <dt className="font-myanmar text-muted-foreground">{t('account.checkout.subtotal')}</dt>
              <dd className="font-semibold tabular-nums text-foreground">{formatKyat(subtotal)}</dd>
            </div>
            {discount > 0 ? (
              <div className="flex justify-between gap-3 text-primary">
                <dt className="flex items-center gap-1.5 font-myanmar">
                  <Gift className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                  {t('account.checkout.coupon', { pct: LOYALTY_DISCOUNT_PCT })}
                </dt>
                <dd className="font-semibold tabular-nums">−{formatKyat(discount)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-3 border-t border-border pt-1.5">
              <dt className="font-myanmar font-bold text-foreground">{t('account.checkout.total')}</dt>
              <dd className="font-bold tabular-nums text-foreground">{formatKyat(total)}</dd>
            </div>
            {loaded.credit.creditLimit > 0 ? (
              <div className="flex justify-between gap-3">
                <dt className="font-myanmar text-muted-foreground">{t('account.checkout.availableAfter')}</dt>
                <dd className="tabular-nums text-foreground">
                  {formatKyat(Math.max(0, (loaded.credit.availableCredit ?? 0) - total))}
                </dd>
              </div>
            ) : null}
            {dueDate ? (
              <div className="flex justify-between gap-3">
                <dt className="font-myanmar text-muted-foreground">{t('account.checkout.dueBy')}</dt>
                <dd className="tabular-nums text-foreground">{dueDate.toISOString().slice(0, 10)}</dd>
              </div>
            ) : null}
          </dl>

          {gate && !gate.allowed ? (
            <p role="alert" className="mt-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-3 text-[0.8rem] text-foreground">
              <span className="font-myanmar">{failureMessage(t, { ok: false, ...gate })}</span>
            </p>
          ) : confirming ? (
            <div className="mt-4 space-y-2">
              <p className="font-myanmar text-[0.8rem] font-medium text-foreground">
                {t('account.checkout.confirmPrompt', { amount: formatKyat(total), shop: name })}
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="min-h-12 flex-1"
                  disabled={busy}
                  onClick={() => setConfirming(false)}
                >
                  {t('account.checkout.cancel')}
                </Button>
                <Button
                  type="button"
                  size="lg"
                  className="min-h-12 flex-[2] font-bold"
                  disabled={busy}
                  onClick={() => void place()}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                  <span className="font-myanmar">{t('account.checkout.confirm')}</span>
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              size="lg"
              className="mt-4 min-h-12 w-full text-base font-bold"
              onClick={() => setConfirming(true)}
            >
              <span className="font-myanmar">{t('account.checkout.place')}</span>
              <span className="tabular-nums">· {formatKyat(total)}</span>
            </Button>
          )}
        </>
      )}
    </section>
  );
}
