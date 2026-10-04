/**
 * "Add to Home Screen", where the browser lets a page offer it.
 *
 * Chrome on Android and on a computer fires `beforeinstallprompt` once the
 * site qualifies; holding on to that event is what lets the app put its own
 * Install button on screen. Safari never fires it — an iPhone installs from
 * the Share menu, which the app can only describe. The listener is attached
 * when this module is first imported (from `main.tsx`), because the event may
 * fire before any React component exists to hear it.
 */
import { create } from 'zustand';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

interface InstallState {
  prompt: InstallPromptEvent | null;
  install: () => Promise<void>;
}

export const useInstallStore = create<InstallState>()((set, get) => ({
  prompt: null,
  install: async () => {
    const event = get().prompt;
    if (!event) return;
    await event.prompt();
    await event.userChoice.catch(() => undefined);
    // A prompt can be shown once; the browser fires a new one if it may ask again.
    set({ prompt: null });
  },
}));

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    useInstallStore.setState({ prompt: event as InstallPromptEvent });
  });
  window.addEventListener('appinstalled', () => useInstallStore.setState({ prompt: null }));
}
