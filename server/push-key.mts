/**
 * GET /api/push/key — the public half of the VAPID key, which a browser needs
 * to subscribe. The pair is made on the first call and kept in server storage.
 */
import { json, type PushContext } from './push-api.mts';

import { getVapid } from './push-core.mts';

export default async (req: Request, { store }: PushContext) => {
  const { publicKey } = await getVapid(store);
  return json({ publicKey });
};
