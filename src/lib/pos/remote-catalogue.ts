import { frameFromProduct } from './catalog-format';
import type { FrameDoc } from '@/lib/product';

type PublicProduct = {
  id: string;
  modelNo: string;
  brand: string;
  price: number;
  createdAtMs: number;
  variants: { code: string; name: string; hex: string; available: number }[];
};

export type CatalogueSnapshot = {
  items: PublicProduct[];
  skipped: number;
  fetchedAt: number;
  refreshAt: number;
  stale?: boolean;
};

// The catalogue and cart can mount together. Share a read in this tab and
// allow another visitor's first import to finish before showing an error.
let pending: Promise<CatalogueSnapshot> | undefined;
export function fetchCatalogue(force = false): Promise<CatalogueSnapshot> {
  if (force) return requestCatalogue(true);
  pending ??= requestCatalogue(false).finally(() => { pending = undefined; });
  return pending;
}

async function requestCatalogue(force: boolean): Promise<CatalogueSnapshot> {
  const headers = new Headers();
  if (force) {
    const { auth } = await import('@/lib/firebase-staff');
    if (!auth.currentUser) throw new Error('OWNER');
    headers.set('Authorization', 'Bearer ' + await auth.currentUser.getIdToken());
  }
  const signal = AbortSignal.timeout(24000);
  for (let delay = 1000; ; delay *= 2) {
    const response = await fetch('/api/pos-catalogue', {
      method: force ? 'POST' : 'GET', headers, redirect: 'error', cache: 'no-store', signal,
    });
    const result = await response.json();
    if (!force && result.error === 'BUSY' && delay <= 8000) {
      await new Promise(resolve => setTimeout(resolve, delay));
      continue;
    }
    if (!response.ok || !Array.isArray(result.items)) throw new Error(result.error || 'UNAVAILABLE');
    return result;
  }
}

const modelKey = (s: string) => s.trim().toUpperCase().replace(/[\s-]+/g, '');
const colourKey = (s: string) => s.trim().toUpperCase();

// Keep the POS identity stable even for model renames, mixed case and
// non-Latin document IDs. Never turn a product ID into a Firestore path.
function remoteId(id: string) {
  const bytes = new TextEncoder().encode(id);
  return 'pb-pos-' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function overlay(product: PublicProduct, existing?: FrameDoc): FrameDoc {
  const old = new Map(existing?.variants.map(v => [colourKey(v.cNumber), v]));
  const values = frameFromProduct({ ...product, pricing: { STANDARD: product.price } },
    product.variants.map(v => ({
      colorCode: v.code, colorName: v.name || old.get(colourKey(v.code))?.colorName,
      hex: v.hex || old.get(colourKey(v.code))?.swatch, stock: { 'LOC-MAIN': v.available },
    })), existing ?? null);
  const { source: _source, ...frame } = values;
  return {
    ...frame,
    ...existing,
    id: existing?.id ?? remoteId(product.id),
    fromPos: true,
    posProductId: product.id,
    frameCode: product.modelNo,
    brand: product.brand || existing?.brand || frame.brand,
    wholesalePrice: product.price,
    variants: frame.variants.map(v => ({ ...v, inStock: product.price > 0 && v.inStock })),
    stockStatus: frame.stockStatus,
    createdAtMs: existing?.createdAtMs || product.createdAtMs,
  };
}

// The storefront owns visibility, media and order IDs. The POS owns price,
// colours and quantities. Neither Firestore project is written by this merge.
export function mergeCatalogue(website: FrameDoc[], snapshot: CatalogueSnapshot | null): FrameDoc[] {
  if (!snapshot) return website;
  const byId = new Map(snapshot.items.map(item => [item.id, item]));
  const byModel = new Map<string, PublicProduct | null>();
  for (const item of snapshot.items) {
    const key = modelKey(item.modelNo);
    byModel.set(key, byModel.has(key) ? null : item);
  }
  const consumed = new Set<string>();
  const combined: FrameDoc[] = [];
  for (const frame of website) {
    const item = frame.posProductId ? byId.get(frame.posProductId) : byModel.get(modelKey(frame.frameCode));
    if (item) {
      consumed.add(item.id);
      combined.push(overlay(item, frame));
    } else if (!frame.posProductId && !frame.fromPos) {
      combined.push(frame);
    }
  }
  for (const item of snapshot.items) {
    if (!consumed.has(item.id)) combined.push(overlay(item));
  }
  return combined.sort((a, b) => b.createdAtMs - a.createdAtMs);
}
