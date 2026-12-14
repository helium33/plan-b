import { deliver } from '../server/order-alert.mjs';
import { handleCatalogue } from '../server/pos-catalogue.mjs';
import { handleCredit } from '../server/pos-credit.mjs';
import { json } from '../server/push-api.mts';
import key from '../server/push-key.mts';
import subscribe from '../server/push-subscribe.mts';
import broadcast from '../server/push-broadcast.mts';
import check from '../server/push-check.mts';
import reminders from '../server/push-reminders-admin.mts';
import { openStore } from './store.mjs';

const routes = new Map([
  ['GET /api/push/key', key],
  ['POST /api/push/subscribe', subscribe],
  ['DELETE /api/push/subscribe', subscribe],
  ['POST /api/push/broadcast', broadcast],
  ['POST /api/push/check', check],
  ['GET /api/push/reminders', reminders],
  ['POST /api/push/reminders', reminders],
]);

// Replaced at build time with the exact same public project ID that Vite used.
const projectId = __FIREBASE_PROJECT_ID__;

export default {
  async fetch(request, env, ctx) {
    const { pathname, origin } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (pathname === '/api/pos-catalogue') return handleCatalogue(request, projectId, env);
    const alert = pathname === '/api/order-alert';
    const credit = pathname === '/api/pos-credit';
    const handler = routes.get(request.method + ' ' + pathname);
    if ((alert || credit) && request.method !== 'POST') return json({ error: 'POST required' }, 405);
    if (!alert && !credit && !handler) return json({ error: 'unknown route' }, 404);
    if (request.headers.has('Origin') && request.headers.get('Origin') !== origin) {
      return json({ error: 'origin mismatch' }, 403);
    }
    if (alert && !request.headers.has('Authorization')) return new Response(null, { status: 401 });
    if (Number(request.headers.get('Content-Length')) > (alert ? 1024 : 16384)) {
      return json({ error: 'request too large' }, 413);
    }
    if (!env.PLAN_B) return json({ error: 'Missing PLAN_B D1 binding' }, 503);
    try {
      const store = await openStore(env.PLAN_B);
      if (credit) return await handleCredit(request, projectId, env, store, task => ctx.waitUntil(task));
      if (alert) {
        if (!await store.allowAlert(request.headers.get('CF-Connecting-IP') || 'local')) {
          return new Response(null, { status: 429 });
        }
        const site = env.ORDER_SITE_URL ? new URL(env.ORDER_SITE_URL).origin : origin;
        if (!site.startsWith('https://')) return json({ error: 'HTTPS site required' }, 503);
        return await deliver(request, {
          VITE_FIREBASE_PROJECT_ID: projectId,
          RESEND_API_KEY: env.RESEND_API_KEY,
          ORDER_EMAIL_FROM: env.ORDER_EMAIL_FROM,
          ORDER_TELEGRAM_TOKEN: env.ORDER_TELEGRAM_TOKEN,
          ORDER_TELEGRAM_CHAT_ID: env.ORDER_TELEGRAM_CHAT_ID,
        }, fetch, store, site);
      }
      return await handler(request, { store, project: { projectId }, envKey: env.FIREBASE_SERVICE_ACCOUNT });
    } catch {
      return json({ error: 'notification service unavailable' }, 503);
    }
  },
};
