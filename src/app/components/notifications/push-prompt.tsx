/**
 * Asks once, gently, whether this device wants notifications.
 *
 * A toast a few seconds after the catalogue is up — never over the splash or
 * the how-to video, and never on the first frame of a visit, when nobody yet
 * knows what they would be agreeing to. Its button is a tap, which Safari
 * insists a permission request comes from. Answered or dismissed, it does not
 * come back on this device; the switch on the account page is always there.
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ROUTES } from '@/app/config/navigation';
import { shouldShowWalkthrough, useOnboardingStore } from '@/app/stores/onboarding-store';
import { usePushStore } from '@/app/stores/push-store';

const ASKED_KEY = 'pbv-push-asked';
const DELAY_MS = 8_000;

function alreadyAsked(): boolean {
  try {
    return window.localStorage.getItem(ASKED_KEY) === '1';
  } catch {
    return true;
  }
}

function markAsked(): void {
  try {
    window.localStorage.setItem(ASKED_KEY, '1');
  } catch {
    /* Private mode: it will simply ask again next visit. */
  }
}

export function PushPrompt() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const status = usePushStore((s) => s.status);
  const refresh = usePushStore((s) => s.refresh);
  const enable = usePushStore((s) => s.enable);
  const onboarding = useOnboardingStore();
  const overlayOpen = shouldShowWalkthrough(onboarding) || !onboarding.splashDone;

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (overlayOpen || alreadyAsked()) return;
    if (status !== 'off' && status !== 'needs-install') return;

    const timer = window.setTimeout(() => {
      markAsked();
      if (status === 'needs-install') {
        toast(t('notify.promptInstall'), {
          duration: 15_000,
          action: { label: t('notify.promptHow'), onClick: () => navigate(ROUTES.signIn) },
        });
        return;
      }
      toast(t('notify.prompt'), {
        duration: 15_000,
        action: {
          label: t('notify.promptAction'),
          onClick: () => {
            void enable(i18n.language).then((result) => {
              if (result === 'on') toast.success(t('notify.enabled'));
            });
          },
        },
      });
    }, DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [status, overlayOpen, t, i18n.language, enable, navigate]);

  return null;
}
