/*
 * The web app's service worker: notifications, and nothing else.
 *
 * ── Push ───────────────────────────────────────────────────────────────────
 * The functions in server/push-* send a small JSON notice
 * ({ title, body, url, tag }). It is shown as a notification, and a tap opens
 * the app at `url` — focusing a window that is already open rather than
 * starting a second one.
 *
 * ── No offline cache ───────────────────────────────────────────────────────
 * This worker has no fetch handler: every request goes to the network as if
 * it were not here. Prices and stock change by the hour, and a cached
 * catalogue would be a wrong catalogue.
 *
 * ── Retiring the POS's old cache ───────────────────────────────────────────
 * Before it served this app, this address hosted the POS, whose own worker
 * (also /sw.js) cached the POS for offline use. Browsers that visited then
 * install this file in its place; on activation it deletes every cache it
 * finds and, if there were any, reloads open tabs once so they load this app
 * from the network instead of the cached POS.
 */
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
      await self.clients.claim();
      if (keys.length > 0) {
        const windows = await self.clients.matchAll({ type: 'window' });
        for (const client of windows) client.navigate(client.url);
      }
    })(),
  );
});

self.addEventListener('push', (event) => {
  let notice = {};
  try {
    notice = event.data ? event.data.json() : {};
  } catch {
    notice = { body: event.data ? event.data.text() : '' };
  }

  if (notice.url === '/order?messages=1') {
    event.waitUntil(self.clients.matchAll({ type: 'window' }).then(windows => {
      for (const client of windows) client.postMessage({ type: 'order-status' });
    }));
  }
  event.waitUntil(
    self.registration.showNotification(notice.title || 'Plan B Vision', {
      body: notice.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: notice.tag || undefined,
      renotify: Boolean(notice.tag),
      lang: 'my',
      data: { url: typeof notice.url === 'string' && notice.url.startsWith('/') ? notice.url : '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          await client.focus();
          if ('navigate' in client) await client.navigate(url);
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
