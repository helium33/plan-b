/**
 * The notifications switch, on the account page.
 *
 * One card, worded for where this device actually stands: a switch when the
 * browser can take notifications, the Home Screen steps on an iPhone that has
 * not installed the app yet (Safari in a tab has no push at all), and the way
 * back when the person blocked them. An Install button appears wherever the
 * browser offers one.
 */
import { useEffect } from 'react';
import { Bell, BellOff, BellRing, Download, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Button } from '@/app/components/ui/button';
import { useInstallStore } from '@/app/stores/install-store';
import { usePushStore } from '@/app/stores/push-store';
import { isStandalone } from '@/lib/push';

export function NotificationsCard() {
  const { t, i18n } = useTranslation();
  const { status, busy, failed, refresh, enable, disable } = usePushStore();
  const installPrompt = useInstallStore((s) => s.prompt);
  const install = useInstallStore((s) => s.install);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const turnOn = async () => {
    if ((await enable(i18n.language)) === 'on') toast.success(t('notify.enabled'));
  };

  const Icon = status === 'on' ? BellRing : status === 'blocked' ? BellOff : Bell;

  return (
    <section className="rounded-2xl border border-border bg-card p-4 text-left">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
          <Icon className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-myanmar text-sm font-semibold text-foreground">{t('notify.title')}</h2>
          <p className="mt-0.5 font-myanmar text-[0.8rem] leading-relaxed text-muted-foreground">
            {status === 'on'
              ? t('notify.on')
              : status === 'blocked'
                ? t('notify.blocked')
                : status === 'unsupported'
                  ? t('notify.unsupported')
                  : status === 'needs-install'
                    ? t('notify.iosInstall')
                    : t('notify.body')}
          </p>
        </div>
      </div>

      {status === 'off' ? (
        <Button type="button" className="mt-3 min-h-11 w-full" disabled={busy} onClick={() => void turnOn()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Bell className="h-4 w-4" aria-hidden="true" />}
          <span className="font-myanmar">{t('notify.turnOn')}</span>
        </Button>
      ) : null}

      {status === 'on' ? (
        <Button type="button" variant="outline" className="mt-3 min-h-11 w-full" disabled={busy} onClick={() => void disable()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <BellOff className="h-4 w-4" aria-hidden="true" />}
          <span className="font-myanmar">{t('notify.turnOff')}</span>
        </Button>
      ) : null}

      {failed ? (
        <p role="alert" className="mt-2 font-myanmar text-[0.78rem] text-destructive">
          {t('notify.failed')}
        </p>
      ) : null}

      {installPrompt && !isStandalone() ? (
        <div className="mt-3 border-t border-border pt-3">
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => void install()}>
            <Download className="h-4 w-4" aria-hidden="true" />
            <span className="font-myanmar">{t('notify.install')}</span>
          </Button>
          <p className="mt-1.5 text-center font-myanmar text-[0.72rem] text-muted-foreground">{t('notify.installHint')}</p>
        </div>
      ) : null}
    </section>
  );
}
