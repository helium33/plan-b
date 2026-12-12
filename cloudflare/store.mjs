// One dedicated D1 database, bound as PLAN_B. Orders and credit stay in Firestore.
// D1 serializes the conditional insert, including when two edge locations race.
export async function openStore(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS plan_b_notifications (
    key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER
  )`).run();
  const records = new Map();

  return {
    async get(key) {
      if (records.has(key)) return records.get(key);
      const row = await db.prepare('SELECT value FROM plan_b_notifications WHERE key=?').bind(key).first();
      return row ? JSON.parse(row.value) : null;
    },
    async setJSON(key, value) {
      // Keep the first VAPID pair even if multiple devices enroll simultaneously.
      const mode = key === 'vapid' ? 'IGNORE' : 'REPLACE';
      await db.prepare(`INSERT OR ${mode} INTO plan_b_notifications (key,value) VALUES (?,?)`)
        .bind(key, JSON.stringify(value)).run();
      records.delete(key);
    },
    async delete(key) {
      await db.prepare('DELETE FROM plan_b_notifications WHERE key=?').bind(key).run();
      records.delete(key);
    },
    async list({ prefix }) {
      // Read subscriptions in one query instead of using a D1 subrequest per phone.
      const { results } = await db.prepare(
        'SELECT key,value FROM plan_b_notifications WHERE key GLOB ?',
      ).bind(prefix + '*').all();
      for (const row of results) records.set(row.key, JSON.parse(row.value));
      return { blobs: results.map(({ key }) => ({ key })) };
    },
    async set(key, value, { onlyIfNew } = {}) {
      const mode = onlyIfNew ? 'IGNORE' : 'REPLACE';
      const result = await db.prepare(
        `INSERT OR ${mode} INTO plan_b_notifications (key,value,expires) VALUES (?,?,unixepoch()+3600)`,
      ).bind(key, JSON.stringify(value)).run();
      return { modified: result.meta.changes === 1 };
    },
    async allowAlert(ip) {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip));
      const bucket = 'rate/' + btoa(String.fromCharCode(...new Uint8Array(hash))) + '/' + Math.floor(Date.now()/60000);
      const [, result] = await db.batch([
        db.prepare('DELETE FROM plan_b_notifications WHERE expires <= unixepoch()'),
        db.prepare(`INSERT INTO plan_b_notifications (key,value,expires) VALUES (?,1,unixepoch()+120)
          ON CONFLICT(key) DO UPDATE SET value=value+1 WHERE CAST(value AS INTEGER)<10`).bind(bucket),
      ]);
      return result.meta.changes === 1;
    },
  };
}
