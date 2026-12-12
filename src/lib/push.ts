/**
 * Notifications, from the browser's side.
 *
 * The service worker (`public/sw.js`) shows what arrives; the functions under
 * `netlify/functions/push-*` decide what to send — a notice when new frames
 * are added, and announcements from the shop. This module only asks the
 * browser for permission, subscribes, and tells the server where to send.
 *
 * ── Where it works ─────────────────────────────────────────────────────────
 * Chrome and Firefox on Android and on a computer: in the browser, and in the
 * installed app. An iPhone or iPad: only once the site is added to the Home
 * Screen and opened from there (iOS 16.4 and later) — Safari in a tab has no
 * push at all, so the app says how to install instead of offering a switch
 * that cannot work.
 *
 * ── Whose device ───────────────────────────────────────────────────────────
 * Signed in, the subscription is sent with the account's ID token, and the
 * server records the device as that shop's (or that rep's): payment-due
 * reminders are addressed that way. Signing in or out re-sends it, so a phone
 * that changes hands stops getting the last account's reminders.
 */
import i18next from 'i18next';

export type PushStatus = 'unsupported' | 'needs-install' | 'blocked' | 'off' | 'on';

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIos(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    // iPadOS reports itself as a Mac; the touch screen gives it away.
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** Registers the worker. Called once at start-up, in production builds only. */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration()) ?? navigator.serviceWorker.register('/sw.js');
}

export async function readPushStatus(): Promise<PushStatus> {
  if (isIos() && !isStandalone()) return 'needs-install';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted') return 'off';
  const existing = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  return existing ? 'on' : 'off';
}

function keyBytes(base64url: string): Uint8Array {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function sameKey(current: ArrayBuffer | null, wanted: Uint8Array): boolean {
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return bytes.length === wanted.length && bytes.every((value, i) => value === wanted[i]);
}

/** The signed-in account's ID token, or `null` when nobody is signed in. */
async function currentIdToken(): Promise<string | null> {
  const { auth } = await import('@/lib/firebase-staff');
  return auth.currentUser ? auth.currentUser.getIdToken().catch(() => null) : null;
}

async function sendSubscription(subscription: PushSubscription, lang: string, welcome = false): Promise<void> {
  const token = await currentIdToken();
  const response = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ subscription: subscription.toJSON(), lang: lang === 'en' ? 'en' : 'my', welcome }),
  });
  if (!response.ok) throw new Error(`subscribe answered ${response.status}`);
}

/**
 * Asks for permission (must run inside a tap — Safari refuses otherwise),
 * subscribes, and registers the subscription with the server.
 */
export async function turnOnPush(lang: string): Promise<PushStatus> {
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'blocked';
  if (permission !== 'granted') return 'off';

  const reg = await registration();
  const keyResponse = await fetch('/api/push/key');
  if (!keyResponse.ok) throw new Error(`key answered ${keyResponse.status}`);
  const { publicKey } = (await keyResponse.json()) as { publicKey: string };
  const applicationServerKey = keyBytes(publicKey);

  let subscription = await reg.pushManager.getSubscription();
  // One made for a different server key would never receive anything.
  if (subscription && !sameKey(subscription.options.applicationServerKey, applicationServerKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: applicationServerKey as BufferSource,
  });

  // `welcome`: the server sends this device a first notice straight away.
  await sendSubscription(subscription, lang, true);
  return 'on';
}

export async function turnOffPush(): Promise<PushStatus> {
  const subscription = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (subscription) {
    await fetch('/api/push/subscribe', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    }).catch(() => undefined);
    await subscription.unsubscribe();
  }
  return 'off';
}

/** After a language switch: notices from now on come in the new language. */
export async function updatePushLanguage(lang: string): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  const subscription = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (subscription) await sendSubscription(subscription, lang).catch(() => undefined);
}

/**
 * Re-sends this device's subscription after a sign-in or sign-out, so the
 * server's record of whose device it is stays true. Quiet no-op when this
 * device has no subscription.
 */
export async function syncPushIdentity(): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  const subscription = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (subscription) await sendSubscription(subscription, i18next.language).catch(() => undefined);
}

/** The owner's controls for payment reminders. */
export type ReminderStatus = {
  configured: boolean;
  account: string | null;
  lastRun: { status: string; at?: string; shopNotices?: number; digests?: number; vouchers?: number } | null;
};

export async function reminderAdmin(
  idToken: string,
  request: { action: 'status' } | { action: 'key'; key: string } | { action: 'remove-key' } | { action: 'run' },
): Promise<any> {
  const response = await fetch('/api/push/reminders', {
    method: request.action === 'status' ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    ...(request.action === 'status' ? {} : { body: JSON.stringify(request) }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error ?? `answered ${response.status}`), { status: response.status });
  return body;
}

/**
 * Tells the server frames may have just been added, so subscribers hear now
 * rather than at the next scheduled check. Fire and forget: the server works
 * out what is actually new, and announces each frame once.
 */
export function announceNewFrames(): void {
  fetch('/api/push/check', { method: 'POST' }).catch(() => undefined);
}

/** An announcement to every subscriber. Catalogue admins only — the server checks. */
export async function broadcastNotice(
  idToken: string,
  notice: { title: string; body: string; url?: string },
): Promise<{ sent: number }> {
  const response = await fetch('/api/push/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify(notice),
  });
  if (!response.ok) throw new Error(`broadcast answered ${response.status}`);
  return (await response.json()) as { sent: number };
}
