/**
 * POST   /api/push/subscribe   { subscription, lang, welcome? }  — start notifications
 * DELETE /api/push/subscribe   { endpoint }            — stop them
 *
 * Only subscriptions at the browsers' own push services are accepted, so this
 * cannot be used to make our functions call arbitrary addresses. With an
 * `Authorization: Bearer <Firebase ID token>`, the device is recorded as that
 * account's, which is what payment reminders are addressed by.
 */
import type { Config } from '@netlify/functions';

import {
  parseSubscription,
  removeSubscription,
  saveSubscription,
  sendOne,
  verifyIdToken,
  welcomeNotice,
  type Identity,
} from '../lib/push-core.mts';
import { firebaseProject, json, pushStore } from '../lib/store.mts';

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

  // Signed in: the verified token says whose device this is, for payment
  // reminders. A token that does not verify is refused rather than ignored,
  // so a device never silently loses the reminders it was meant to get.
  let identity: Identity | null = null;
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (token) {
    const project = firebaseProject();
    if (!project) return json({ error: 'not configured' }, 500);
    try {
      const claims = await verifyIdToken(token, project.projectId);
      identity = {
        uid: claims.sub,
        role: typeof claims.role === 'string' ? claims.role : null,
        shopId: typeof claims.shopId === 'string' ? claims.shopId : null,
      };
    } catch {
      return json({ error: 'sign in again' }, 401);
    }
  }

  const lang = body?.lang === 'en' ? 'en' : 'my';
  const result = await saveSubscription(store, subscription, lang, identity);
  if (result !== 'saved') return json({ error: 'full' }, 503);

  // Switching on (not a language refresh): a first notice, straight to this
  // device only, so the person sees at once that it works.
  const welcomed = body?.welcome === true ? await sendOne(store, subscription, welcomeNotice(lang)) : false;
  return json({ ok: true, welcomed });
};

export const config: Config = { path: '/api/push/subscribe', method: ['POST', 'DELETE'] };
