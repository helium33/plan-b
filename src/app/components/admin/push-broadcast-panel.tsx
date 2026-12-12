/**
 * Send a notification to every device that turned them on.
 *
 * For the shop's own news — new stock, a promotion, a holiday closing. New
 * frames are announced on their own (see `netlify/lib/push-core.mts`); this
 * is for everything else. The server checks the sender is a catalogue admin
 * from their signed-in token, so this form is courtesy, not the lock.
 */
import { useState } from 'react';
import { Loader2, Megaphone } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Button } from '@/app/components/ui/button';
import { auth } from '@/lib/firebase-staff';
import { broadcastNotice } from '@/lib/push';

export function PushBroadcastPanel() {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async () => {
    const user = auth.currentUser;
    if (!user || !title.trim()) return;
    setBusy(true);
    try {
      const { sent } = await broadcastNotice(await user.getIdToken(), {
        title: title.trim(),
        body: message.trim(),
      });
      toast.success(t('notify.broadcast.sent', { count: sent }));
      setTitle('');
      setMessage('');
    } catch {
      toast.error(t('notify.broadcast.failed'));
    } finally {
      setBusy(false);
    }
  };

  const field =
    'w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <section className="mb-5 rounded-2xl border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <Megaphone className="mt-0.5 h-5 w-5 shrink-0 text-primary" strokeWidth={2} aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-myanmar text-sm font-semibold text-foreground">{t('notify.broadcast.title')}</p>
          <p className="mt-0.5 font-myanmar text-[0.8rem] text-muted-foreground">{t('notify.broadcast.body')}</p>
        </div>
      </div>

      <form
        className="mt-3 space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label className="block">
          <span className="mb-1 block font-myanmar text-[0.75rem] font-medium text-muted-foreground">
            {t('notify.broadcast.titleLabel')}
          </span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required className={field} />
        </label>
        <label className="block">
          <span className="mb-1 block font-myanmar text-[0.75rem] font-medium text-muted-foreground">
            {t('notify.broadcast.messageLabel')}
          </span>
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={240} rows={2} className={field} />
        </label>
        <Button type="submit" className="min-h-11" disabled={busy || !title.trim()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Megaphone className="h-4 w-4" aria-hidden="true" />}
          <span className="font-myanmar">{t('notify.broadcast.send')}</span>
        </Button>
      </form>
    </section>
  );
}
