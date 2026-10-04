/**
 * GET /api/push/key — the public half of the VAPID key, which a browser needs
 * to subscribe. The pair is made on the first call and kept in Blobs.
 */
import type { Config } from '@netlify/functions';

import { getVapid } from '../lib/push-core.mts';
import { json, pushStore } from '../lib/store.mts';

export default async () => {
  const { publicKey } = await getVapid(pushStore());
  return json({ publicKey });
};

export const config: Config = { path: '/api/push/key', method: 'GET' };
