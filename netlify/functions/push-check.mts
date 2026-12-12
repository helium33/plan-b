/**
 * POST /api/push/check — announce any frames created since the last check.
 *
 * The web app calls this right after it adds frames (an upload, or the POS
 * catalogue sync), so buyers hear within seconds; `push-new-frames` runs the
 * same check on a schedule in case that call never happened. Anyone may call
 * it: it only ever announces a frame once, and only frames that exist.
 */
import type { Config } from '@netlify/functions';

import { checkNewFrames, fetchRecentFrames } from '../lib/push-core.mts';
import { firebaseProject, json, pushStore } from '../lib/store.mts';

export default async () => {
  const project = firebaseProject();
  if (!project) return json({ error: 'not configured' }, 500);

  const report = await checkNewFrames(pushStore(), () =>
    fetchRecentFrames(project.projectId),
  );
  return json({ status: report.status });
};

export const config: Config = { path: '/api/push/check', method: 'POST' };
