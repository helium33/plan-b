/**
 * The POS's frames, on the website — one catalogue for both.
 *
 * ── Why a copy, not a live read ────────────────────────────────────────────
 * POS `products` carry landed cost, so the shared rules keep them away from
 * shops and from the public (see `firestore.rules`). The website's catalogue
 * is public. So the owner's session copies what a buyer may see — model,
 * colours, sizes, the standard price, whether it is in stock — into `frames`,
 * and never the cost. It runs automatically whenever the owner opens the
 * catalogue, and from the button on Admin → Frames.
 *
 * ── What it touches, and what it leaves alone ──────────────────────────────
 *   - A POS frame with no catalogue entry gets one, marked `source: 'POS'`,
 *     and a `posLinks` entry so it can be ordered on credit.
 *   - An entry it created before is refreshed from the POS (price, colours,
 *     stock) — keeping any photos already added to its colours.
 *   - An entry uploaded through the website with the same model number is
 *     only linked. Its photos and wording are the shop's and are never
 *     overwritten. Editing a POS-made entry in the admin form keeps it POS-made
 *     (the save merges, so `source` survives): the photos, name and wording
 *     added there stay, and price, colours and stock keep following the POS.
 *   - Accessories (cases, cloths) are not frames and are skipped.
 */
import {
  collection,
  collectionGroup,
  doc,
  getDocs,
  serverTimestamp,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';

import { db } from '@/lib/firebase';
import { POS_LINKS_COLLECTION, normalizeModelNo } from '@/lib/pos/catalog-link';
import { POS } from '@/lib/pos/schema';
import { FRAMES_COLLECTION } from '@/lib/product';
import { frameFromProduct, POS_SOURCE } from '@/lib/pos/catalog-format';
import { announceNewFrames } from '@/lib/push';

/** Marks a catalogue entry this sync owns. */
export { POS_SOURCE };

/** Firestore's cap is 500 writes per batch; stay well under it. */
const WRITES_PER_BATCH = 400;

export type SyncReport = {
  /** New catalogue entries made from POS frames. */
  added: string[];
  /** POS-made entries refreshed because the POS changed. */
  updated: string[];
  /** Website-uploaded entries matched to their POS product. */
  linked: string[];
  /** Model numbers matching more than one entry — left for a person. */
  ambiguous: string[];
};

const str = (value: unknown) => (typeof value === 'string' ? value : '');
type ExistingFrame = { id: string; data: DocumentData };

/** Enough of an entry to tell whether a refresh would change anything. */
function signature(frame: DocumentData): string {
  return JSON.stringify([
    frame.brand,
    frame.frameCode,
    frame.wholesalePrice,
    frame.stockStatus,
    frame.material,
    frame.shape,
    frame.category,
    frame.includesCase,
    frame.dimensions,
    ((frame.variants as DocumentData[] | undefined) ?? []).map((v) => [
      v.cNumber,
      v.colorName,
      v.swatch,
      v.inStock,
      v.onHand,
      (v.images as unknown[] | undefined)?.length ?? 0,
    ]),
  ]);
}

/**
 * The catalogue id for a POS product's entry.
 *
 * From the product id, not from brand + model: the POS keeps two products
 * with the same model number apart (a different name, a different lens size),
 * and a brand + model slug would file both under one id — Burmese letters in a
 * name are dropped from a slug entirely, so "Soulmate" and "Soulmate သံ" would
 * collide — and one would silently overwrite the other on every sync.
 */
export function posFrameId(productId: string): string {
  return `pos-${productId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')}`;
}

type PlannedWrite =
  | { kind: 'frame'; id: string; data: DocumentData }
  | { kind: 'link'; frameId: string; productId: string; frameCode: string };

/**
 * Decides what a sync writes, without touching the database — so it can be
 * reasoned about (and tested) as plain data.
 *
 *   1. A POS-made entry is found by the product it was made from: its
 *      `posProductId`, or for entries older than that field, its `posLinks`.
 *   2. Otherwise, a website-uploaded entry with the same model number is the
 *      shop's own photo shoot of this frame, and is only linked. Two such
 *      entries is a question for a person, reported as ambiguous.
 *   3. Otherwise the frame is new, and gets an entry of its own.
 */
export function planCatalogueSync(input: {
  products: { id: string; data: DocumentData }[];
  variantsByProduct: Map<string, DocumentData[]>;
  frames: ExistingFrame[];
  links: Map<string, string>;
}): { writes: PlannedWrite[]; report: SyncReport } {
  const { products, variantsByProduct, frames, links } = input;

  const posMadeByProduct = new Map<string, ExistingFrame>();
  const uploadedByModel = new Map<string, ExistingFrame[]>();
  for (const frame of frames) {
    if (frame.data.source === POS_SOURCE) {
      const productId = str(frame.data.posProductId) || links.get(frame.id) || '';
      if (productId && !posMadeByProduct.has(productId)) posMadeByProduct.set(productId, frame);
      continue;
    }
    const key = normalizeModelNo(str(frame.data.frameCode));
    if (key) uploadedByModel.set(key, [...(uploadedByModel.get(key) ?? []), frame]);
  }

  const report: SyncReport = { added: [], updated: [], linked: [], ambiguous: [] };
  const writes: PlannedWrite[] = [];

  for (const product of products) {
    const data = product.data;
    if (data.active === false) continue;
    const kind = str(data.category).toUpperCase();
    if (kind && kind !== 'FRAME') continue;

    const modelNo = str(data.modelNo);
    const key = normalizeModelNo(modelNo);
    if (!key) continue;

    const link = (frameId: string): PlannedWrite => ({
      kind: 'link',
      frameId,
      productId: product.id,
      frameCode: modelNo,
    });

    const posMade = posMadeByProduct.get(product.id) ?? null;
    if (!posMade) {
      const uploaded = uploadedByModel.get(key) ?? [];
      if (uploaded.length > 1) {
        report.ambiguous.push(modelNo);
        continue;
      }
      // Uploaded through the website: the shop's own entry. Link, never touch.
      if (uploaded.length === 1) {
        if (links.get(uploaded[0].id) !== product.id) {
          writes.push(link(uploaded[0].id));
          report.linked.push(modelNo);
        }
        continue;
      }
    }

    const next = frameFromProduct(
      { ...data, id: product.id },
      variantsByProduct.get(product.id) ?? [],
      posMade?.data ?? null,
    );
    if (posMade && signature(posMade.data) === signature(next)) {
      if (links.get(posMade.id) !== product.id) writes.push(link(posMade.id));
      continue;
    }

    const frameId = posMade?.id ?? posFrameId(product.id);
    writes.push({ kind: 'frame', id: frameId, data: next });
    writes.push(link(frameId));
    (posMade ? report.updated : report.added).push(modelNo);
  }

  return { writes, report };
}

/**
 * Brings the website catalogue up to date with the POS.
 *
 * Needs an account the rules let read POS products: a POS `ADMIN`, or the
 * owner's bootstrap email. Anyone else is refused at the first read, which
 * rejects the promise — callers treat that as "nothing to sync from here".
 */
export async function syncCatalogueFromPos(): Promise<SyncReport> {
  const [productSnap, variantSnap, frameSnap, linkSnap] = await Promise.all([
    getDocs(collection(db, POS.products)),
    getDocs(collectionGroup(db, POS.variants)),
    getDocs(collection(db, FRAMES_COLLECTION)),
    getDocs(collection(db, POS_LINKS_COLLECTION)),
  ]);

  const variantsByProduct = new Map<string, DocumentData[]>();
  for (const v of variantSnap.docs) {
    const productId = v.ref.parent.parent?.id;
    if (!productId) continue;
    variantsByProduct.set(productId, [
      ...(variantsByProduct.get(productId) ?? []),
      { id: v.id, ...v.data() },
    ]);
  }

  const { writes, report } = planCatalogueSync({
    products: productSnap.docs.map((p) => ({ id: p.id, data: p.data() })),
    variantsByProduct,
    frames: frameSnap.docs.map((f) => ({ id: f.id, data: f.data() })),
    links: new Map(linkSnap.docs.map((l) => [l.id, str(l.get('productId'))])),
  });

  for (let i = 0; i < writes.length; i += WRITES_PER_BATCH) {
    const batch = writeBatch(db);
    for (const write of writes.slice(i, i + WRITES_PER_BATCH)) {
      if (write.kind === 'frame') {
        batch.set(doc(db, FRAMES_COLLECTION, write.id), {
          ...write.data,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, POS_LINKS_COLLECTION, write.frameId), {
          productId: write.productId,
          frameCode: write.frameCode,
          linkedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  }

  // Frames new to the catalogue: subscribers hear now, not at the next check.
  if (report.added.length > 0) announceNewFrames();

  return report;
}
