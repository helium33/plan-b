// Only Web Crypto and fetch so Netlify and Pages can send identical payloads.
import { buildPushPayload, type PushSubscription as BrowserSubscription } from '@block65/webcrypto-web-push';
import { base64url } from 'jose';

export type PushSubscription = Pick<BrowserSubscription, 'endpoint' | 'keys'>;

export async function generateVAPIDKeys() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { d } = await crypto.subtle.exportKey('jwk', keys.privateKey);
  if (!d) throw new Error('No private key');
  const raw = await crypto.subtle.exportKey('raw', keys.publicKey);
  return { publicKey: base64url.encode(new Uint8Array(raw)), privateKey: d };
}

export async function sendNotification(
  subscription: PushSubscription,
  data: string,
  options: {
    vapidDetails: { subject: string; publicKey: string; privateKey: string };
    TTL: number;
    urgency: 'high' | 'normal';
  },
) {
  const payload = await buildPushPayload(
    { data, options: { ttl: options.TTL, urgency: options.urgency } },
    { ...subscription, expirationTime: null },
    options.vapidDetails,
  );
  const response = await fetch(subscription.endpoint, { ...payload, redirect: 'manual' });
  if (!response.ok) throw Object.assign(new Error('Push rejected'), { statusCode: response.status });
}
