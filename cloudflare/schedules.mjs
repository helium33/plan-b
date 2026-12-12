// Optional separate Worker. Cloudflare Pages has no cron trigger of its own.
import { openStore } from './store.mjs';
import { checkNewFrames, fetchRecentFrames } from '../server/push-core.mts';
import { runDailyReminders } from '../server/reminders.mts';

export default {
  async scheduled(event, env) {
    const project = env.VITE_FIREBASE_PROJECT_ID;
    if (!project || !env.PLAN_B) throw new Error('Set the Pages project ID and matching D1 binding');
    const store = await openStore(env.PLAN_B);
    if (event.cron === '30 2 * * *') {
      await runDailyReminders(store, project, env.FIREBASE_SERVICE_ACCOUNT);
    } else if (event.cron === '*/10 * * * *') {
      await checkNewFrames(store, () => fetchRecentFrames(project));
    }
  },
};
