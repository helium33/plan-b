/**
 * Payment reminders: whether they are running, and the owner's controls.
 *
 * Reminders read the vouchers on the server, which takes a Google service-
 * account key. The owner makes a read-only one and chooses the file here; the
 * server checks it can actually read the vouchers before keeping it, and never
 * sends it back. Nothing about it passes through anyone's chat or email.
 */
import { useEffect, useRef, useState } from 'react';
import { BellRing, KeyRound, Loader2, Send, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Button } from '@/app/components/ui/button';
import { auth } from '@/lib/firebase-staff';
import { reminderAdmin, type ReminderStatus } from '@/lib/push';

export function PaymentRemindersPanel() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<ReminderStatus | null>(null);
  const [denied, setDenied] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [busy, setBusy] = useState<'key' | 'run' | 'remove' | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const call = async (request: Parameters<typeof reminderAdmin>[1]) => {
    const user = auth.currentUser;
    if (!user) throw Object.assign(new Error('signed out'), { status: 401 });
    return reminderAdmin(await user.getIdToken(), request);
  };

  useEffect(() => {
    call({ action: 'status' })
      .then(setStatus)
      .catch((error) => (error.status === 403 ? setDenied(true) : setUnreachable(true)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const uploadKey = async (picked: File | undefined) => {
    if (!picked) return;
    setBusy('key');
    try {
      setStatus(await call({ action: 'key', key: await picked.text() }));
      toast.success(t('notify.reminders.keySaved'));
    } catch (error) {
      toast.error(t((error as { status?: number }).status === 400 ? 'notify.reminders.keyRejected' : 'notify.reminders.failed'));
    } finally {
      setBusy(null);
      if (file.current) file.current.value = '';
    }
  };

  const runNow = async () => {
    setBusy('run');
    try {
      const run = await call({ action: 'run' });
      toast.success(t('notify.reminders.ran', { shops: run.shopNotices ?? 0, digests: run.digests ?? 0 }));
      setStatus(await call({ action: 'status' }));
    } catch {
      toast.error(t('notify.reminders.failed'));
    } finally {
      setBusy(null);
    }
  };

  const removeKey = async () => {
    setBusy('remove');
    try {
      setStatus(await call({ action: 'remove-key' }));
    } catch {
      toast.error(t('notify.reminders.failed'));
    } finally {
      setBusy(null);
    }
  };

  const last = status?.lastRun?.status === 'ran' && status.lastRun.at ? status.lastRun : null;
  const when = last
    ? new Intl.DateTimeFormat(i18n.language === 'my' ? 'my-MM' : 'en-GB', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        numberingSystem: 'latn',
      }).format(new Date(last.at!))
    : '';

  return (
    <section className="mb-5 rounded-2xl border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-primary" strokeWidth={2} aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-myanmar text-sm font-semibold text-foreground">{t('notify.reminders.title')}</p>
          <p className="mt-0.5 font-myanmar text-[0.8rem] leading-relaxed text-muted-foreground">
            {t('notify.reminders.body')}
          </p>
        </div>
      </div>

      {denied ? (
        <p className="mt-3 font-myanmar text-[0.8rem] text-muted-foreground">{t('notify.reminders.ownerOnly')}</p>
      ) : unreachable ? (
        <p role="alert" className="mt-3 font-myanmar text-[0.8rem] text-destructive">{t('notify.reminders.failed')}</p>
      ) : status === null ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t('common.loading')}
        </p>
      ) : (
        <>
          <p
            className={
              'mt-3 rounded-xl px-3 py-2 font-myanmar text-[0.8rem] font-semibold ' +
              (status.configured ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')
            }
          >
            {status.configured
              ? t('notify.reminders.on', { account: status.account ?? '' })
              : t('notify.reminders.off')}
          </p>
          {last ? (
            <p className="mt-1.5 font-myanmar text-[0.75rem] text-muted-foreground">
              {t('notify.reminders.lastRun', { when, shops: last.shopNotices ?? 0, digests: last.digests ?? 0 })}
            </p>
          ) : null}

          {!status.configured ? (
            <ol className="mt-3 list-decimal space-y-1 pl-5 font-myanmar text-[0.78rem] leading-relaxed text-foreground">
              <li>{t('notify.reminders.step1')}</li>
              <li>{t('notify.reminders.step2')}</li>
              <li>{t('notify.reminders.step3')}</li>
              <li>{t('notify.reminders.step4')}</li>
            </ol>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-2">
            <input
              ref={file}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => void uploadKey(event.target.files?.[0])}
            />
            <Button
              type="button"
              variant={status.configured ? 'outline' : 'default'}
              className="min-h-11"
              disabled={busy !== null}
              onClick={() => file.current?.click()}
            >
              {busy === 'key' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <KeyRound className="h-4 w-4" aria-hidden="true" />}
              <span className="font-myanmar">{t('notify.reminders.chooseKey')}</span>
            </Button>
            {status.configured ? (
              <>
                <Button type="button" className="min-h-11" disabled={busy !== null} onClick={() => void runNow()}>
                  {busy === 'run' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
                  <span className="font-myanmar">{t('notify.reminders.runNow')}</span>
                </Button>
                <Button type="button" variant="ghost" className="min-h-11" disabled={busy !== null} onClick={() => void removeKey()}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span className="font-myanmar">{t('notify.reminders.removeKey')}</span>
                </Button>
              </>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
