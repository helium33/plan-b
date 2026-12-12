import { env } from '@/lib/env';

// A failed notification must never cause the buyer to place the order again.
export async function notifyOrder(id: string, uid: string) {
  if (env.useSampleCatalogue || env.useEmulators) return;
  try {
    const { auth } = await import('@/lib/firebase-staff');
    if (auth.currentUser?.uid !== uid) return;
    const token = await auth.currentUser.getIdToken();
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch(import.meta.env.VITE_ORDER_ALERT_PATH ?? '/.netlify/functions/order-alert', {
        method: 'POST', keepalive: true,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, uid }),
      });
      if (response.status !== 502) break;
    }
  } catch {
    // The Firestore admin inbox already holds the order, even while offline.
  }
}
