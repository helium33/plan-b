import { verifyIdToken } from './push-core.mts';
import { parseServiceAccount, accessToken } from './reminders.mts';
import { CreditError, STORE, POS, posDatabase } from './pos-firestore.mjs';
import { json } from './push-api.mts';

const text = value => typeof value === 'string' ? value.trim() : '';
const quantity = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const minute = 60000;

// Whitelist fields again after the query projection. No raw Firestore map,
// customer, cost, other location, or special price ever enters the public cache.
export function publicCatalogue({ products, variants }, now = Date.now()) {
  const models = new Map();
  const duplicates = new Set();
  for (const { path, created, data: p } of products) {
    const match = /^products\/([^/]+)$/.exec(path);
    const modelNo = text(p.modelNo);
    if (!match || p.active === false || !modelNo || text(p.category).toUpperCase() !== 'FRAME') continue;
    const key = modelNo.toUpperCase();
    if (models.has(key)) duplicates.add(key);
    models.set(key, {
      id: match[1], modelNo, brand: text(p.brand), gender: text(p.gender), material: text(p.material),
      line: text(p.line), shape: text(p.shape), createdAtMs: quantity(created),
      size: { lens: quantity(p.size?.lens), bridge: quantity(p.size?.bridge), temple: quantity(p.size?.temple) },
      price: quantity(p.pricing?.STANDARD), variants: [],
    });
  }
  for (const key of duplicates) models.delete(key);
  const byId = new Map([...models.values()].map(item => [item.id, item]));
  for (const { path, data: v } of variants) {
    const match = /^products\/([^/]+)\/variants\/([^/]+)$/.exec(path);
    const product = match && byId.get(match[1]);
    if (!product || v.active === false) continue;
    const code = match[2];
    if (text(v.colorCode) && text(v.colorCode) !== code) continue;
    const available = Math.max(0, quantity(v.stock?.['LOC-MAIN']) - quantity(v.reserved));
    product.variants.push({
      code, name: text(v.colorName), hex: /^#[a-f0-9]{6}$/i.test(text(v.hex)) ? text(v.hex) : '', available,
    });
  }
  // Scale automatic full reads to the catalogue size on Firebase Spark.
  // The verified owner may refresh before expiry after changing the POS.
  const minutes = Math.max(5, Math.ceil((products.length + variants.length) * 1440 / 30000));
  return { items: [...byId.values()], skipped: duplicates.size, fetchedAt: now, refreshAt: now + minutes * minute };
}

// D1 shares the sanitized snapshot across all locations. Store chunks in one
// transaction so large catalogues do not exceed the D1 per-row limit.
export async function cachedCatalogue(db, load, force = false, now = Date.now()) {
  await db.prepare('CREATE TABLE IF NOT EXISTS pos_catalogue (part INTEGER PRIMARY KEY, value TEXT, expires INTEGER)').run();
  const read = async () => {
    const { results } = await db.prepare('SELECT value FROM pos_catalogue WHERE part >= 0 ORDER BY part').all();
    return results.length ? JSON.parse(results.map(row => row.value).join('')) : null;
  };
  const cached = await read();
  if (!force && cached?.refreshAt > now) return cached;
  // Prevent a rush of first visitors from spending the entire Firestore quota.
  const lock = await db.prepare(`INSERT INTO pos_catalogue (part,expires) VALUES(-1,?)
    ON CONFLICT(part) DO UPDATE SET expires=excluded.expires WHERE pos_catalogue.expires<=?`)
    .bind(now + 30000, now).run();
  if (!lock.meta.changes) {
    if (cached && !force) return { ...cached, stale: true };
    throw new CreditError('BUSY', 503);
  }
  try {
    const data = await load();
    const encoded = JSON.stringify(data);
    const statements = [db.prepare('DELETE FROM pos_catalogue WHERE part>=0')];
    for (let i = 0; i < encoded.length;) {
      let end = Math.min(encoded.length, i + 400000);
      if (end < encoded.length && /[\uD800-\uDBFF]/.test(encoded[end - 1])) end--;
      statements.push(db.prepare('INSERT INTO pos_catalogue (part,value) VALUES(?,?)').bind(i, encoded.slice(i, end)));
      i = end;
    }
    statements.push(db.prepare('DELETE FROM pos_catalogue WHERE part=-1'));
    await db.batch(statements);
    return data;
  } catch (error) {
    // Keep the short lease after failure to prevent repeated automatic retries.
    if (cached && !force) return { ...cached, stale: true };
    throw error;
  }
}

export async function handleCatalogue(request, project, env) {
  const force = request.method === 'POST';
  if (!force && request.method !== 'GET') return json({ error: 'METHOD' }, 405);
  if (request.headers.has('Origin') && request.headers.get('Origin') !== new URL(request.url).origin) {
    return json({ error: 'ORIGIN' }, 403);
  }
  if (project !== STORE || !env.PLAN_B) return json({ error: 'CONFIG' }, 503);
  if (force) {
    const token = request.headers.get('Authorization')?.match(/^Bearer ([\w.-]+)$/)?.[1];
    const claims = token && await verifyIdToken(token, STORE).catch(() => null);
    if (!claims || claims.email_verified !== true || claims.email !== 'kyawwinhtun564@gmail.com') {
      return json({ error: 'OWNER' }, 403);
    }
  }
  const key = parseServiceAccount(env.POS_SERVICE_ACCOUNT, POS);
  if (!key) return json({ error: 'SETUP' }, 503);
  try {
    const snapshot = await cachedCatalogue(env.PLAN_B, async () => {
      const token = await accessToken(key).catch(() => { throw new CreditError('KEY', 503); });
      return publicCatalogue(await posDatabase(token).catalogue());
    }, force);
    return json(snapshot);
  } catch (err) {
    return json({ error: err instanceof CreditError ? err.message : 'UNAVAILABLE' }, 503);
  }
}
