/**
 * POST /api/push/broadcast — an announcement from the shop to every subscriber.
 *
 *   Authorization: Bearer <Firebase ID token>
 *   { "title": "...", "body": "...", "url": "/optional/path" }
 *
 * Allowed for the same people who may edit the catalogue (`isCatalogueAdmin`
 * in firestore.rules). The token is verified here against Google's published
 * keys; nothing about the sender is taken on trust from the request body.
 */
import type { Config } from '@netlify/functions';

import { isCatalogueAdmin, sendToAll, verifyIdToken } from '../lib/push-core.mts';
import { firebaseProject, json, pushStore } from '../lib/store.mts';

export default async (req: Request) => {
  const project = firebaseProject();
  if (!project) return json({ error: 'not configured' }, 500);

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'sign in first' }, 401);

  let claims: Record<string, any>;
  try {
    claims = await verifyIdToken(token, project.projectId);
  } catch {
    return json({ error: 'sign in again' }, 401);
  }
  if (!(await isCatalogueAdmin(claims, token, project.projectId))) {
    return json({ error: 'admins only' }, 403);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'expected JSON' }, 400);
  }
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const text = typeof body?.body === 'string' ? body.body.trim() : '';
  const url = typeof body?.url === 'string' && /^\/(?!\/)/.test(body.url) ? body.url : '/';
  if (!title || title.length > 80 || text.length > 240) return json({ error: 'title 1–80, message up to 240' }, 400);

  const delivery = await sendToAll(pushStore(), () => ({
    title,
    body: text,
    url,
    tag: `announcement-${Date.now()}`,
  }));
  return json({ ok: true, ...delivery });
};

export const config: Config = { path: '/api/push/broadcast', method: 'POST' };
