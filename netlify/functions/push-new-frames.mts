/**
 * Every ten minutes: the same check as /api/push/check, for frames that were
 * added without the app getting to call it (a closed tab, a dropped signal).
 */
import type { Config } from '@netlify/functions';

import { checkNewFrames, fetchRecentFrames } from '../../server/push-core.mts';
import { firebaseProject, pushStore } from '../lib/store.mts';

export default async () => {
  const project = firebaseProject();
  if (!project) {
    console.error('[push-new-frames] FIREBASE_PROJECT_ID is not set');
    return;
  }
  const report = await checkNewFrames(pushStore(), () =>
    fetchRecentFrames(project.projectId),
  );
  console.log('[push-new-frames]', JSON.stringify(report));
};

export const config: Config = { schedule: '*/10 * * * *' };
