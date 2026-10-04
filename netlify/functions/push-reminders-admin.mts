/**
 * /api/push/reminders — the owner's controls for payment reminders.
 *
 *   GET                                  whether a key is in place, the last run
 *   POST { action: 'key', key: "<JSON>" }   store the service-account key
 *   POST { action: 'remove-key' }        forget it
 *   POST { action: 'run' }               send today's reminders now
 *
 * Owner only (a POS ADMIN, or the owner's own address), from a verified
 * Firebase ID token. A key is checked against Google before it is kept, and
 * is never sent back out — only the account's email address is shown.
 */
import type { Config } from '@netlify/functions';

import { isOwner, verifyIdToken } from '../lib/push-core.mts';
import {
  accessToken,
  fetchOpenVouchers,
  parseServiceAccount,
  reminderStatus,
  removeServiceAccount,
  runDailyReminders,
  saveServiceAccount,
} from '../lib/reminders.mts';
import { firebaseProject, json, pushStore } from '../lib/store.mts';

export default async (req: Request) => {
  const project = firebaseProject();
  if (!project) return json({ error: 'not configured' }, 500);

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'sign in first' }, 401);
  try {
    if (!isOwner(await verifyIdToken(token, project.projectId))) return json({ error: 'owner only' }, 403);
  } catch {
    return json({ error: 'sign in again' }, 401);
  }

  const store = pushStore();
  const envKey = Netlify.env.get('FIREBASE_SERVICE_ACCOUNT');

  if (req.method === 'GET') return json(await reminderStatus(store, project.projectId, envKey));

  if (Number(req.headers.get('content-length') ?? 0) > 16_384) return json({ error: 'too large' }, 413);
  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'expected JSON' }, 400);
  }

  if (body?.action === 'key') {
    const account = parseServiceAccount(String(body.key ?? ''), project.projectId);
    if (!account) return json({ error: 'not a service-account key for this project' }, 400);
    try {
      // Proves the key can actually read vouchers before anything relies on it.
      await fetchOpenVouchers(project.projectId, await accessToken(account));
    } catch {
      return json({ error: 'this key cannot read the vouchers' }, 400);
    }
    await saveServiceAccount(store, account);
    return json(await reminderStatus(store, project.projectId, envKey));
  }

  if (body?.action === 'remove-key') {
    await removeServiceAccount(store);
    return json(await reminderStatus(store, project.projectId, envKey));
  }

  if (body?.action === 'run') {
    try {
      return json(await runDailyReminders(store, project.projectId, envKey));
    } catch {
      return json({ error: 'could not read the vouchers' }, 502);
    }
  }

  return json({ error: 'unknown action' }, 400);
};

export const config: Config = { path: '/api/push/reminders', method: ['GET', 'POST'] };
