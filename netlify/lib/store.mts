/**
 * The `push` Blobs store. Production deploys share one global store; any other
 * deploy (a preview, a branch) gets its own, so a test subscription or a test
 * marker can never reach real subscribers.
 */
import { getDeployStore, getStore } from '@netlify/blobs';

import type { PushStore } from '../../server/push-core.mts';

export function pushStore(): PushStore {
  if (Netlify.context?.deploy?.context === 'production') {
    return getStore({ name: 'push', consistency: 'strong' });
  }
  return getDeployStore({ name: 'push' });
}

/**
 * The Firebase project the shop runs on — a public name, not a secret. The
 * site's `VITE_FIREBASE_PROJECT_ID` (the same value the web app is built
 * with) serves when no separate `FIREBASE_PROJECT_ID` is set.
 */
export function firebaseProject(): { projectId: string } | null {
  const projectId =
    Netlify.env.get('FIREBASE_PROJECT_ID') || Netlify.env.get('VITE_FIREBASE_PROJECT_ID');
  return projectId ? { projectId } : null;
}

export function pushContext() {
  return {
    store: pushStore(),
    project: firebaseProject(),
    envKey: Netlify.env.get('FIREBASE_SERVICE_ACCOUNT'),
  };
}
