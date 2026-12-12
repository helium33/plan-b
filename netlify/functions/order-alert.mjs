import { getStore } from '@netlify/blobs';
import notices from '../lib/order-notice.cjs';

const reply = status => new Response(null, { status });
const owner = 'kyawwinhtun564@gmail.com';

async function post(send, url, body, headers = {}) {
  const res = await send(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5500),
  });
  if (!res.ok) throw new Error('Delivery rejected');
  return res.json();
}

// Accept only identifiers. Firestore authenticates the buyer's ID token and
// enforces owner-only history reads. Reviewed history is paired with webOrders.
export async function deliver(request, env, send, store) {
  if (request.method !== 'POST') return reply(405);
  const auth = request.headers.get('authorization');
  if (!/^Bearer [\w.-]+$/.test(auth ?? '')) return reply(401);
  const { uid, id } = await request.json().catch(() => null) ?? {};
  if (typeof uid !== 'string' || !/^[\w-]{1,128}$/.test(uid)
    || typeof id !== 'string' || !/^[A-Za-z0-9-]{6,50}$/.test(id)) return reply(400);
  const project = env.VITE_FIREBASE_PROJECT_ID || 'sneaker-c6766';
  if (!/^[a-z0-9-]+$/.test(project)) return reply(503);
  const path = 'projects/' + project + '/databases/(default)/documents/users/' + uid + '/orders/' + id;
  const res = await send('https://firestore.googleapis.com/v1/' + path, {
    headers: { Authorization: auth }, signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return reply(res.status >= 500 ? 503 : 403);
  const { fields: f, name } = await res.json();
  const age = Date.now() - Date.parse(f?.submittedAt?.timestampValue);
  const order = {
    paymentMethod: f?.paymentMethod?.stringValue, voucherId: f?.voucherId?.stringValue,
    totalPieces: Number(f?.totalPieces?.integerValue), subtotalKyat: Number(f?.subtotalKyat?.integerValue),
  };
  if (name !== path || f?.uid?.stringValue !== uid || f?.review?.stringValue !== 'new'
    || !Number.isFinite(age) || age < -60000 || age > 900000
    || !['credit', 'kpay', 'bank-transfer', 'cod'].includes(order.paymentMethod)
    || ![order.totalPieces, order.subtotalKyat].every(n => Number.isSafeInteger(n) && n > 0)) return reply(403);

  const text = notices.notice(id, order);
  const tasks = [];
  async function once(channel, action) {
    const key = [project, id, channel].join('/');
    const claim = await store.set(key, 'sending', { onlyIfNew: true });
    if (!claim.modified) return;
    try {
      await action();
    } catch {
      await store.delete(key);
      throw new Error('Delivery failed');
    }
    await store.set(key, 'sent');
  }
  if (env.RESEND_API_KEY) tasks.push(once('email', async () => {
    const result = await post(send, 'https://api.resend.com/emails', {
      from: env.ORDER_EMAIL_FROM || 'Plan B Vision <onboarding@resend.dev>',
      to: [owner], subject: 'Plan B · အော်ဒါအသစ် လက်ခံရရှိပါပြီ · ' + id, text,
    }, { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Idempotency-Key': project + '-' + id });
    if (!result.id) throw new Error('Email rejected');
  }));
  if (env.ORDER_TELEGRAM_TOKEN && /^\d+$/.test(env.ORDER_TELEGRAM_CHAT_ID || '')) {
    tasks.push(once('telegram', async () => {
      const result = await post(send, 'https://api.telegram.org/bot' + env.ORDER_TELEGRAM_TOKEN + '/sendMessage',
        { chat_id: env.ORDER_TELEGRAM_CHAT_ID, text, protect_content: true });
      if (!result.ok) throw new Error('Telegram rejected');
    }));
  }
  if (!tasks.length) return reply(503);
  const outcomes = await Promise.allSettled(tasks);
  return reply(outcomes.some(r => r.status === 'rejected') ? 502 : 204);
}

export default async request => {
  try {
    return await deliver(request, process.env, fetch, getStore('order-alerts'));
  } catch {
    return reply(503);
  }
};

export const config = {
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip'] },
};
