/**
 * Whether this device gets notifications, shared by everything that shows or
 * changes it: the switch on the account page and the one-time prompt.
 *
 * Not persisted — the truth is the browser's own permission and subscription,
 * re-read with `refresh()`. Storing a copy is how an app ends up saying "on"
 * after the person blocked it in their phone's settings.
 */
import { create } from 'zustand';

import { readPushStatus, turnOffPush, turnOnPush, type PushStatus } from '@/lib/push';

interface PushState {
  status: PushStatus | 'loading';
  busy: boolean;
  failed: boolean;
  refresh: () => Promise<void>;
  enable: (lang: string) => Promise<PushStatus | null>;
  disable: () => Promise<void>;
}

export const usePushStore = create<PushState>()((set) => ({
  status: 'loading',
  busy: false,
  failed: false,

  refresh: async () => {
    set({ status: await readPushStatus().catch(() => 'unsupported' as const) });
  },

  enable: async (lang) => {
    set({ busy: true, failed: false });
    try {
      const status = await turnOnPush(lang);
      set({ status, busy: false });
      return status;
    } catch {
      set({ busy: false, failed: true });
      return null;
    }
  },

  disable: async () => {
    set({ busy: true, failed: false });
    try {
      set({ status: await turnOffPush(), busy: false });
    } catch {
      set({ busy: false, failed: true });
    }
  },
}));
