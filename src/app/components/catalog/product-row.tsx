import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Expand, Minus, Plus, Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { FrameImage } from './frame-image';
import { FavouriteButton } from './frame-chrome';
import { ImageZoom } from './image-zoom';
import { ROUTES } from '@/app/config/navigation';
import { useAuth } from '@/app/hooks/use-auth';
import { useOrderStore } from '@/app/stores/order-store';
import { frameDisplayName, orderableVariants, primaryImage, type FrameDoc } from '@/lib/product';

export function ProductRow({ frame, eager, onBuy, hasCart }: {
  frame: FrameDoc;
  eager?: boolean;
  hasCart: boolean;
  onBuy: (frame: FrameDoc, code: string) => void;
}) {
  const { t } = useTranslation();
  const { isSignedIn } = useAuth();
  const [selection, select] = useState('');
  const [zoom, setZoom] = useState(false);
  const quantities = useOrderStore(s => s.quantities[frame.id]);
  const adjust = useOrderStore(s => s.adjustQty);
  const name = frameDisplayName(frame);
  const variants = orderableVariants(frame);
  const active = variants.find(v => v.cNumber === selection) ?? variants[0];
  const code = active?.cNumber ?? '';
  const qty = quantities?.[code] ?? 0;
  const pieces = Object.values(quantities ?? {}).reduce((sum, n) => sum + n, 0);
  const hero = active?.images[0] ?? primaryImage(frame);
  const images = [...new Set([...(active?.images ?? []), ...variants.flatMap(v => v.images)])];
  if (!images.length && hero) images.push(hero);
  const label = active && active.colorName !== code ? code + ' · ' + active.colorName : code;

  const colours = active && (
    <div role="group" aria-label={t('catalog.chooseColour')} className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
      {variants.map(v => (
        <button key={v.cNumber} type="button" aria-pressed={code === v.cNumber}
          onClick={e => {
            select(v.cNumber);
            const rail = e.currentTarget.parentElement;
            if (rail && rail.scrollWidth > rail.clientWidth) {
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }
          }}
          className="min-h-11 min-w-[38px] flex-1 rounded-xl border border-border px-1 text-sm font-bold tabular-nums aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground">
          {v.cNumber}
        </button>
      ))}
    </div>
  );

  return (
    <article className="overflow-hidden border-y border-border bg-card sm:rounded-3xl sm:border">
      <header className="flex min-h-12 items-center gap-2 px-3">
        <h2 className="min-w-0 truncate text-lg font-bold" dir="ltr">{frame.frameCode}</h2>
        {frame.bestSeller && <Star className="size-4 shrink-0 fill-primary text-primary" aria-label={t('catalog.bestSellerBadge')} />}
        <button type="button" disabled={!hero} onClick={() => setZoom(true)}
          className="ml-auto flex min-h-11 items-center gap-1.5 text-xs font-semibold text-primary">
          <Expand className="size-4" />{t('catalog.enlarge')}
        </button>
        <FavouriteButton frameId={frame.id} frameName={name} />
      </header>
      <button type="button" disabled={!hero} aria-label={t('catalog.zoom', { name })}
        onClick={() => setZoom(true)} className="block w-full cursor-zoom-in bg-white">
        <FrameImage src={hero} alt={name} eager={eager} className="block w-full object-contain"
          style={{ maxHeight: `max(128px, calc(100svh - ${hasCart ? 430 : 355}px - env(safe-area-inset-bottom)))` }} />
      </button>
      {zoom && <ImageZoom subject={{ images, label: name, caption: [frame.frameCode, code].filter(Boolean).join(' · ') }} controls={colours} onClose={() => setZoom(false)} />}
      {active ? (
        <div className="space-y-2 border-t border-border p-2.5">
          {colours}
          <div className="flex items-center gap-2">
            {isSignedIn ? <>
              <div className="flex items-center rounded-xl bg-muted">
                <button type="button" disabled={!qty} aria-label={t('catalog.decrease', { color: label })}
                  className="grid size-11 place-items-center disabled:opacity-30" onClick={() => adjust(frame.id, code, -1)}>
                  <Minus className="size-4" />
                </button>
                <span className="min-w-6 text-center font-bold tabular-nums" aria-live="polite">{qty}</span>
                <button type="button" aria-label={t('catalog.increase', { color: label })}
                  className="grid size-11 place-items-center" onClick={() => adjust(frame.id, code, 1)}>
                  <Plus className="size-4" />
                </button>
              </div>
              <button type="button" onClick={() => onBuy(frame, code)}
                className="min-h-11 flex-1 rounded-xl bg-primary px-2 text-sm font-bold text-primary-foreground">
                {code} · {t('catalog.buyNow')}{pieces > 0 && ` (${pieces})`}
              </button>
            </> : <>
              <span className="min-w-0 flex-1 truncate pl-1 text-sm font-semibold">{label}</span>
              <Link to={ROUTES.signIn} className="flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground">
                {t('catalog.signInToShop')}
              </Link>
            </>}
          </div>
        </div>
      ) : <p className="p-4 text-center">{t('catalog.noColors')}</p>}
    </article>
  );
}
