// Only the Worker owns the POS credential. Storefront reads always use the
// caller's ID token, so the storefront's orderManager rules still apply.
const api = 'https://firestore.googleapis.com/v1/';
const root = project => 'projects/' + project + '/databases/(default)/documents';
export const STORE = 'sneaker-c6766';
export const POS = 'form-data-get';

export class CreditError extends Error {
  constructor(code, status = 409, detail = '') {
    super(code);
    this.status = status;
    this.detail = detail;
  }
}

function decode(value) {
  if (value.mapValue) return fields(value.mapValue);
  if (value.arrayValue) return (value.arrayValue.values ?? []).map(decode);
  if (value.integerValue !== undefined) return Number(value.integerValue);
  return value.stringValue ?? value.booleanValue ?? value.doubleValue ?? value.timestampValue ?? null;
}

function fields(doc) {
  return Object.fromEntries(Object.entries(doc.fields ?? {}).map(([k, v]) => [k, decode(v)]));
}

function encode(value) {
  if (value === null) return { nullValue: null };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (Number.isFinite(value)) return Number.isSafeInteger(value)
    ? { integerValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  if (typeof value !== 'object') throw new CreditError('INVALID');
  return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)])) } };
}

export async function readOrder(id, token) {
  const path = root(STORE) + '/webOrders/' + id;
  const res = await fetch(api + path, {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'manual', signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new CreditError('ORDER_ACCESS', res.status >= 500 ? 503 : 403);
  const doc = await res.json();
  if (doc.name !== path) throw new CreditError('ORDER_ACCESS', 403);
  return fields(doc);
}

export function posDatabase(token) {
  const base = root(POS);
  async function call(suffix, data) {
    const response = await fetch(api + base + suffix, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(data), redirect: 'manual', signal: AbortSignal.timeout(8000),
    });
    if (response.status === 409 || response.status === 412) throw new CreditError('CHANGED');
    if (response.status === 403) throw new CreditError('POS_ACCESS', 503);
    if (!response.ok) throw new CreditError('UNAVAILABLE', 503);
    return response.json();
  }
  let transaction;
  return {
    async get(paths, mask) {
      if (!paths.length) return new Map();
      const results = await call(':batchGet', {
        documents: paths.map(p => base + '/' + p), transaction,
        mask: mask ? { fieldPaths: mask } : undefined,
      });
      const found = new Map();
      const unseen = new Set(paths);
      for (const { found: doc, missing } of results) {
        const path = (doc?.name ?? missing)?.slice(base.length + 1);
        if (path) unseen.delete(path);
        if (doc) found.set(path, { ...fields(doc), id: path.split('/').pop() });
      }
      if (unseen.size) throw new CreditError('UNAVAILABLE', 503);
      return found;
    },
    async query(collectionId, fieldPath, match, select) {
      const rows = await call(':runQuery', { transaction, structuredQuery: {
        from: [{ collectionId }],
        where: { fieldFilter: { field: { fieldPath }, op: Array.isArray(match) ? 'IN' : 'EQUAL', value: encode(match) } },
        select: select && { fields: select.map(fieldPath => ({ fieldPath })) },
      } });
      if (!Array.isArray(rows) || rows.some(r => r.error)) throw new CreditError('UNAVAILABLE', 503);
      return rows.filter(r => r.document).map(({ document }) => ({
        ...fields(document), id: document.name.split('/').pop(),
      }));
    },
    async shops() {
      const rows = await call(':runQuery', { structuredQuery: {
        from: [{ collectionId: 'shops' }],
        select: { fields: ['code', 'name', 'nameMM', 'township', 'active', 'credit.outstanding']
          .map(fieldPath => ({ fieldPath })) },
      } });
      if (!Array.isArray(rows) || rows.some(r => r.error)) throw new CreditError('UNAVAILABLE', 503);
      return rows.filter(r => r.document).map(r => fields(r.document));
    },
    // A single pair of projected queries for the public catalogue. Never
    // look up a product per visitor or fetch product costs and tier prices.
    async catalogue() {
      const read = async (collectionId, select, allDescendants = false, readTime) => {
        const rows = await call(':runQuery', { readTime, structuredQuery: {
          from: [{ collectionId, allDescendants }],
          select: { fields: select.map(fieldPath => ({ fieldPath })) },
        } });
        if (!Array.isArray(rows) || rows.some(r => r.error)) throw new CreditError('UNAVAILABLE', 503);
        return {
          readTime: rows.at(-1)?.readTime,
          docs: rows.filter(r => r.document).map(({ document: d }) => ({
            path: d.name.slice(base.length + 1), created: Date.parse(d.createTime), data: fields(d),
          })),
        };
      };
      const products = await read('products', ['modelNo', 'brand', 'category', 'active', 'gender', 'line',
        'material', 'shape', 'size.lens', 'size.bridge', 'size.temple', 'pricing.STANDARD']);
      const variants = await read('variants', ['colorCode', 'colorName', 'hex', 'stock.`LOC-MAIN`', 'reserved', 'active'],
        true, products.readTime);
      return { products: products.docs, variants: variants.docs };
    },
    async transact(work) {
      transaction = (await call(':beginTransaction', { options: { readWrite: {} } })).transaction;
      if (!transaction) throw new CreditError('UNAVAILABLE', 503);
      try {
        const { result, mutations } = await work();
        if (mutations) {
          const writes = mutations.map(({ path, values, mask, increment }) => ({
            update: { name: base + '/' + path, fields: encode(values).mapValue.fields },
            currentDocument: { exists: !!mask },
            updateMask: mask && { fieldPaths: mask },
            updateTransforms: increment && Object.entries(increment).map(([fieldPath, n]) =>
              ({ fieldPath, increment: encode(n) })),
          }));
          await call(':commit', { transaction, writes });
          transaction = undefined;
        }
        return result;
      } finally {
        if (transaction) await call(':rollback', { transaction }).catch(() => {});
        transaction = undefined;
      }
    },
  };
}
