/**
 * POST /api/push/check — announce any frames created since the last check.
 *
 * The web app calls this right after it adds frames (an upload, or the POS
 * catalogue sync), so buyers hear within seconds; `push-new-frames` runs the
 * same check on a schedule in case that call never happened. Anyone may call
 * it: it only ever announces a frame once, and only frames that exist.
 */
import { json, type PushContext } from './push-api.mts';

import { checkNewFrames, fetchRecentFrames } from './push-core.mts';

export default async (req: Request, { store, project }: PushContext) => {
  if (!project) return json({ error: 'not configured' }, 500);

  const report = await checkNewFrames(store, () =>
    fetchRecentFrames(project.projectId),
  );
  return json({ status: report.status });
};
