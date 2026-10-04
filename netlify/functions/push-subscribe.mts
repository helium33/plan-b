/**
 * POST   /api/push/subscribe   { subscription, lang, welcome? }  — start notifications
 * DELETE /api/push/subscribe   { endpoint }            — stop them
 *
 * Only subscriptions at the browsers' own push services are accepted, so this
 * cannot be used to make our functions call arbitrary addresses.
 */
import type { Config } from '@netlify/functions';

import {
  parseSubscription,
  removeSubscription,
  saveSubscription,
  sendOne,
  welcomeNotice,
} from '../lib/push-core.mts';
import { json, pushStore } from '../lib/store.mts';

export default async (req: Request) => {
  if (Number(req.headers.get('content-length') ?? 0) > 4096) return json({ error: 'too large' }, 413);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'expected JSON' }, 400);
  }

  const store = pushStore();

  if (req.method === 'DELETE') {
    if (typeof body?.endpoint !== 'string') return json({ error: 'endpoint missing' }, 400);
    await removeSubscription(store, body.endpoint);
    return json({ ok: true });
  }

  const subscription = parseSubscription(body?.subscription);
  if (!subscription) return json({ error: 'not a push subscription' }, 400);

  const lang = body?.lang === 'en' ? 'en' : 'my';
  const result = await saveSubscription(store, subscription, lang);
  if (result !== 'saved') return json({ error: 'full' }, 503);

  // Switching on (not a language refresh): a first notice, straight to this
  // device only, so the person sees at once that it works.
  const welcomed = body?.welcome === true ? await sendOne(store, subscription, welcomeNotice(lang)) : false;
  return json({ ok: true, welcomed });
};

export const config: Config = { path: '/api/push/subscribe', method: ['POST', 'DELETE'] };
