/**
 * Every day at 09:00 in Yangon (02:30 UTC): payment-due reminders.
 * See `server/reminders.mts` for who hears what, and when.
 */
import type { Config } from '@netlify/functions';

import { runDailyReminders } from '../../server/reminders.mts';
import { firebaseProject, pushStore } from '../lib/store.mts';

export default async () => {
  const project = firebaseProject();
  if (!project) {
    console.error('[push-reminders] no Firebase project id');
    return;
  }
  const run = await runDailyReminders(
    pushStore(),
    project.projectId,
    Netlify.env.get('FIREBASE_SERVICE_ACCOUNT'),
  );
  console.log('[push-reminders]', JSON.stringify(run));
};

export const config: Config = { schedule: '30 2 * * *' };
