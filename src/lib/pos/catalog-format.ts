import type { DocumentData } from 'firebase/firestore';
import type { FrameCategory, FrameMaterial, FrameShape, StockStatus } from '@/lib/attributes';
import { MAIN_LOCATION } from '@/lib/pos/schema';

export const POS_SOURCE = 'POS';
const LOW_STOCK_AT = 10;

/* ── POS → catalogue vocabulary ────────────────────────────────────────────── */

function category(gender: unknown): FrameCategory {
  switch (String(gender ?? '').toUpperCase()) {
    case 'MEN':
    case 'MALE':
      return 'Male';
    case 'WOMEN':
    case 'FEMALE':
      return 'Female';
    case 'KIDS':
      return 'Kids';
    default:
      return 'Unisex';
  }
}

function material(value: unknown, line: unknown): FrameMaterial {
  const text = `${value ?? ''} ${line ?? ''}`.toUpperCase();
  if (text.includes('COMBO')) return 'Combo';
  if (text.includes('TITAN') || text.includes('TIT')) return 'Titanium';
  if (text.includes('TR90') || text.includes('TR-90')) return 'TR90';
  if (text.includes('ACETATE') || text.includes('ကော်')) return 'Acetate';
  return 'Metal';
}

function shape(value: unknown): FrameShape {
  switch (String(value ?? '').toUpperCase()) {
    case 'ROUND':
      return 'Round';
    case 'SQUARE':
      return 'Square';
    case 'AVIATOR':
      return 'Aviator';
    case 'CAT_EYE':
    case 'CAT-EYE':
      return 'Cat-Eye';
    case 'GEOMETRIC':
      return 'Geometric';
    default:
      return 'Rectangle';
  }
}

function stockStatus(pieces: number): StockStatus {
  if (pieces <= 0) return 'pre-order';
  return pieces <= LOW_STOCK_AT ? 'low-stock' : 'in-stock';
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const str = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * One catalogue entry from one POS product. Photos already attached to a
 * colour of an earlier copy are carried over, matched by C-number.
 */
export function frameFromProduct(
  product: DocumentData,
  variants: DocumentData[],
  previous: DocumentData | null,
) {
  const previousImages = new Map<string, { images: string[]; videos: string[] }>();
  for (const v of (previous?.variants as DocumentData[] | undefined) ?? []) {
    previousImages.set(str(v.cNumber).trim().toUpperCase(), {
      images: Array.isArray(v.images) ? v.images : [],
      videos: Array.isArray(v.videos) ? v.videos : [],
    });
  }

  const colours = variants
    .map((v) => {
      const code = str(v.colorCode) || str(v.id);
      const onHand = num((v.stock as Record<string, unknown> | undefined)?.[MAIN_LOCATION]);
      const media = previousImages.get(code.toUpperCase());
      return {
        cNumber: code,
        colorName: str(v.colorName) || code,
        swatch: str(v.hex) || '#9ca3af',
        images: media?.images ?? [],
        videos: media?.videos ?? [],
        inStock: onHand > 0,
        onHand,
      };
    })
    .sort((a, b) => a.cNumber.localeCompare(b.cNumber, undefined, { numeric: true }));

  const pieces = colours.reduce((sum, c) => sum + c.onHand, 0);
  const size = (product.size ?? {}) as Record<string, unknown>;
  const pricing = (product.pricing ?? {}) as Record<string, unknown>;

  return {
    brand: str(product.brand) || 'Plan B',
    frameCode: str(product.modelNo),
    name: str(previous?.name),
    wholesalePrice: num(pricing.STANDARD),
    category: category(product.gender),
    material: material(product.material, product.line),
    shape: shape(product.shape),
    stockStatus: stockStatus(pieces),
    dimensions: {
      lensWidth: num(size.lens),
      bridge: num(size.bridge),
      templeLength: num(size.temple),
    },
    weightGrams: null,
    variants: colours,
    description: str(previous?.description),
    includesCase: Boolean((product.bundle as Record<string, unknown> | null)?.caseProductId),
    bestSeller: previous?.bestSeller === true,
    createdAtMs: num(previous?.createdAtMs) || Date.now(),
    published: previous ? previous.published !== false : true,
    source: POS_SOURCE,
    posProductId: String(product.id ?? ''),
  };
}
