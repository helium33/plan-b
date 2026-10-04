/**
 * Payment-due reminders, by push.
 *
 * ── Who hears what ─────────────────────────────────────────────────────────
 * A device subscribed while signed in to a SHOP account hears about that
 * shop's open vouchers: three days before the due date, the day before, on the
 * day, the day after it passes, and then once a week while it stays unpaid. A
 * SALES rep's device gets one collections digest for their shops on the days
 * any of those dates fall. Everyone else hears nothing here. Who a device
 * belongs to comes from the verified ID token it subscribed with — never from
 * anything the device merely says.
 *
 * ── Reading the vouchers ───────────────────────────────────────────────────
 * Vouchers are private, so this reads them with a Google service account: the
 * key an owner uploads from Admin → Credit (kept in Netlify Blobs), or the
 * `FIREBASE_SERVICE_ACCOUNT` environment variable. A key with only "Cloud
 * Datastore Viewer" is enough, and is the one to give it: it can read, and
 * nothing else.
 *
 * ── Days, in Yangon ────────────────────────────────────────────────────────
 * Due dates are calendar days in Myanmar time, as the POS counts them, so the
 * day arithmetic here is done in UTC+6:30, whatever the server's clock zone.
 */
import { createSign } from 'node:crypto';

import webpush from 'web-push';

import { VAPID_SUBJECT, getVapid, type Lang, type Notice, type PushStore } from './push-core.mts';

/* ── The service account ───────────────────────────────────────────────────── */

export type ServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
  private_key_id?: string;
};

const KEY_BLOB = 'secrets/service-account';

/** Accepts the JSON key file as downloaded from Google Cloud, or refuses it. */
export function parseServiceAccount(text: string, projectId: string): ServiceAccount | null {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    data?.type !== 'service_account' ||
    data.project_id !== projectId ||
    typeof data.client_email !== 'string' ||
    typeof data.private_key !== 'string' ||
    !data.private_key.includes('PRIVATE KEY')
  ) {
    return null;
  }
  return {
    project_id: data.project_id,
    client_email: data.client_email,
    private_key: data.private_key,
    private_key_id: typeof data.private_key_id === 'string' ? data.private_key_id : undefined,
  };
}

export async function loadServiceAccount(
  store: PushStore,
  projectId: string,
  fromEnv?: string,
): Promise<ServiceAccount | null> {
  const stored = (await store.get(KEY_BLOB, { type: 'json' })) as ServiceAccount | null;
  if (stored?.private_key) return stored;
  return fromEnv ? parseServiceAccount(fromEnv, projectId) : null;
}

export async function saveServiceAccount(store: PushStore, account: ServiceAccount): Promise<void> {
  await store.setJSON(KEY_BLOB, account);
}

export async function removeServiceAccount(store: PushStore): Promise<void> {
  await store.delete(KEY_BLOB);
}

/** An OAuth token for Firestore, from the service account's signed assertion. */
export async function accessToken(account: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned =
    part({ alg: 'RS256', typ: 'JWT', ...(account.private_key_id ? { kid: account.private_key_id } : {}) }) +
    '.' +
    part({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    });
  const signature = createSign('RSA-SHA256').update(unsigned).sign(account.private_key).toString('base64url');

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  if (!response.ok) throw new Error(`Google refused the key (${response.status})`);
  return ((await response.json()) as { access_token: string }).access_token;
}

/* ── Open vouchers ─────────────────────────────────────────────────────────── */

export type OpenVoucher = {
  id: string;
  voucherNo: string;
  shopId: string;
  shopName: string;
  salesRepId: string | null;
  balanceDue: number;
  dueMs: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const YANGON_OFFSET_MS = 6.5 * 60 * 60 * 1000;

/** The calendar day in Yangon, as a day number. */
export function yangonDay(ms: number): number {
  return Math.floor((ms + YANGON_OFFSET_MS) / DAY_MS);
}

function millis(field: any): number | null {
  if (!field) return null;
  if (typeof field.timestampValue === 'string') return Date.parse(field.timestampValue);
  if (field.integerValue !== undefined) return Number(field.integerValue);
  if (typeof field.doubleValue === 'number') return field.doubleValue;
  if (typeof field.stringValue === 'string') {
    const parsed = Date.parse(field.stringValue);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function number(field: any): number {
  const value = Number(field?.integerValue ?? field?.doubleValue ?? 0);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Every voucher with money still owed on it — the same test as the POS's
 * `isOpenReceivable`: a sale (not consignment), issued, part paid or overdue,
 * with a balance.
 */
export async function fetchOpenVouchers(
  projectId: string,
  token: string,
  base = 'https://firestore.googleapis.com',
): Promise<OpenVoucher[]> {
  const url = `${base}/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:runQuery`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'vouchers' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'status' },
            op: 'IN',
            value: {
              arrayValue: {
                values: [{ stringValue: 'ISSUED' }, { stringValue: 'PARTIAL' }, { stringValue: 'OVERDUE' }],
              },
            },
          },
        },
      },
    }),
  });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);

  const rows = (await response.json()) as { document?: { name: string; fields?: Record<string, any> } }[];
  const vouchers: OpenVoucher[] = [];
  for (const row of rows) {
    if (!row.document) continue;
    const f = row.document.fields ?? {};
    if (f.type?.stringValue === 'CONSIGNMENT') continue;
    const balanceDue = number(f.balanceDue);
    if (balanceDue <= 0) continue;

    const issueMs = millis(f.issueDate);
    const termDays = number(f.termDays) || 14;
    const dueMs = millis(f.dueDate) ?? (issueMs === null ? null : issueMs + termDays * DAY_MS);
    if (dueMs === null) continue;

    const id = row.document.name.split('/').pop() ?? '';
    vouchers.push({
      id,
      voucherNo: f.voucherNo?.stringValue || id,
      shopId: f.shopId?.stringValue ?? '',
      shopName: f.shopName?.stringValue ?? '',
      salesRepId: typeof f.salesRepId?.stringValue === 'string' ? f.salesRepId.stringValue : null,
      balanceDue,
      dueMs,
    });
  }
  return vouchers;
}

/* ── Which days remind ─────────────────────────────────────────────────────── */

/**
 * The reminder a voucher earns today, if any: 3 and 1 days before, the due
 * day, the day after, then every seventh day late.
 */
export function milestone(daysUntilDue: number): string | null {
  if (daysUntilDue === 3 || daysUntilDue === 1) return `before-${daysUntilDue}`;
  if (daysUntilDue === 0) return 'today';
  const late = -daysUntilDue;
  if (late >= 1 && (late - 1) % 7 === 0) return `late-${late}`;
  return null;
}

function kyat(amount: number): string {
  return `${new Intl.NumberFormat('en-US').format(Math.round(amount))} MMK`;
}

function dayLabel(ms: number, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === 'my' ? 'my-MM' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Yangon',
    numberingSystem: 'latn',
  }).format(new Date(ms));
}

export function shopReminder(voucher: OpenVoucher, daysUntilDue: number, lang: Lang): Notice {
  const amount = kyat(voucher.balanceDue);
  const date = dayLabel(voucher.dueMs, lang);
  const base = { url: '/credit', tag: `due-${voucher.id}` };

  if (daysUntilDue > 0) {
    return lang === 'my'
      ? {
          ...base,
          title: `ငွေပေးချေရန် ${daysUntilDue} ရက် ကျန်ပါသည်`,
          body: `ဘောက်ချာ ${voucher.voucherNo} — ${amount} ကို ${date} နောက်ဆုံးထား ပေးချေပါ။`,
        }
      : {
          ...base,
          title: `Payment due in ${daysUntilDue} day${daysUntilDue === 1 ? '' : 's'}`,
          body: `Voucher ${voucher.voucherNo}: ${amount}, by ${date}.`,
        };
  }
  if (daysUntilDue === 0) {
    return lang === 'my'
      ? { ...base, title: 'ယနေ့ ပေးချေရမည့်ရက် ဖြစ်ပါသည်', body: `ဘောက်ချာ ${voucher.voucherNo} — ${amount}` }
      : { ...base, title: 'Payment due today', body: `Voucher ${voucher.voucherNo}: ${amount}.` };
  }
  const late = -daysUntilDue;
  return lang === 'my'
    ? {
        ...base,
        title: `ငွေပေးချေရန် ${late} ရက် နောက်ကျနေပါပြီ`,
        body: `ဘောက်ချာ ${voucher.voucherNo} — ${amount}။ ပေးချေပြီးမှ အကြွေးဖြင့် ထပ်မှာနိုင်ပါမည်။`,
      }
    : {
        ...base,
        title: `Payment ${late} day${late === 1 ? '' : 's'} late`,
        body: `Voucher ${voucher.voucherNo}: ${amount}. Credit orders resume once it is paid.`,
      };
}

type Due = { voucher: OpenVoucher; days: number };

export function repDigest(items: Due[], lang: Lang): Notice {
  const name = (due: Due) => due.voucher.shopName || due.voucher.shopId;
  const today = items.filter((d) => d.days === 0);
  const soon = items.filter((d) => d.days > 0);
  const late = items.filter((d) => d.days < 0);
  const list = (group: Due[]) =>
    group
      .slice(0, 2)
      .map((d) => `${name(d)} ${kyat(d.voucher.balanceDue)}`)
      .join(', ') + (group.length > 2 ? (lang === 'my' ? ` +${group.length - 2}` : ` +${group.length - 2} more`) : '');

  const parts: string[] = [];
  if (today.length) parts.push(`${lang === 'my' ? 'ယနေ့' : 'Today'}: ${list(today)}`);
  if (late.length) parts.push(`${lang === 'my' ? 'ရက်ကျော်' : 'Late'}: ${list(late)}`);
  if (soon.length) parts.push(`${lang === 'my' ? 'မကြာမီ' : 'Soon'}: ${list(soon)}`);

  return {
    title: lang === 'my' ? 'ငွေကောက်ခံရန် သတိပေးချက်' : 'Collections reminder',
    body: parts.join(' · '),
    url: '/credit',
    tag: 'collections',
  };
}

/* ── The daily run ─────────────────────────────────────────────────────────── */

type Subscriber = {
  key: string;
  subscription: webpush.PushSubscription;
  lang: Lang;
  uid?: string | null;
  role?: string | null;
  shopId?: string | null;
};

export type ReminderReport = {
  vouchers: number;
  shopNotices: number;
  digests: number;
  removed: number;
  failed: number;
};

/**
 * Sends today's reminders. Running it twice on one day sends nothing new: each
 * voucher's reminder for a given day, and each rep's digest, is recorded in
 * Blobs once sent.
 */
export async function runReminders(
  store: PushStore,
  vouchers: OpenVoucher[],
  send: typeof webpush.sendNotification,
  subject: string,
  now = Date.now(),
): Promise<ReminderReport> {
  const report: ReminderReport = { vouchers: vouchers.length, shopNotices: 0, digests: 0, removed: 0, failed: 0 };
  const today = yangonDay(now);

  const due: Due[] = vouchers
    .map((voucher) => ({ voucher, days: yangonDay(voucher.dueMs) - today }))
    .filter((d) => milestone(d.days) !== null);
  if (due.length === 0) return report;

  const { blobs } = await store.list({ prefix: 'subs/' });
  const subscribers: Subscriber[] = [];
  for (const { key } of blobs) {
    const record = await store.get(key, { type: 'json' });
    if (record?.subscription && (record.shopId || record.role === 'SALES')) subscribers.push({ key, ...record });
  }
  if (subscribers.length === 0) return report;

  const vapid = await getVapid(store);
  const deliver = async (subscriber: Subscriber, notice: Notice): Promise<boolean> => {
    try {
      await send(subscriber.subscription, JSON.stringify(notice), {
        vapidDetails: { subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
        TTL: 12 * 60 * 60,
        urgency: 'high',
      });
      return true;
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await store.delete(subscriber.key);
        report.removed += 1;
      } else {
        report.failed += 1;
      }
      return false;
    }
  };

  // Shops: one notice per voucher that reached a reminder day.
  for (const item of due) {
    const mark = `reminded/${item.voucher.id}/${today}`;
    if (await store.get(mark, { type: 'json' })) continue;
    const devices = subscribers.filter((s) => s.role === 'SHOP' && s.shopId === item.voucher.shopId);
    if (devices.length === 0) continue;
    let delivered = false;
    for (const device of devices) {
      if (await deliver(device, shopReminder(item.voucher, item.days, device.lang))) delivered = true;
    }
    if (delivered) {
      report.shopNotices += 1;
      await store.setJSON(mark, { at: new Date(now).toISOString() });
    }
  }

  // Reps: one digest a day for their shops.
  const reps = subscribers.filter((s) => s.role === 'SALES' && s.uid);
  for (const uid of new Set(reps.map((s) => s.uid!))) {
    const mine = due.filter((d) => d.voucher.salesRepId === uid);
    if (mine.length === 0) continue;
    const mark = `digest/${uid}/${today}`;
    if (await store.get(mark, { type: 'json' })) continue;
    let delivered = false;
    for (const device of reps.filter((s) => s.uid === uid)) {
      if (await deliver(device, repDigest(mine, device.lang))) delivered = true;
    }
    if (delivered) {
      report.digests += 1;
      await store.setJSON(mark, { at: new Date(now).toISOString() });
    }
  }

  return report;
}

export type DailyRun =
  | { status: 'no-key' }
  | ({ status: 'ran'; at: string } & ReminderReport);

/** The whole job: key, token, open vouchers, today's reminders, a note of the run. */
export async function runDailyReminders(
  store: PushStore,
  projectId: string,
  envKey?: string,
  send: typeof webpush.sendNotification = webpush.sendNotification.bind(webpush),
): Promise<DailyRun> {
  const account = await loadServiceAccount(store, projectId, envKey);
  if (!account) return { status: 'no-key' };

  const vouchers = await fetchOpenVouchers(projectId, await accessToken(account));
  const report = await runReminders(store, vouchers, send, VAPID_SUBJECT);
  const run = { status: 'ran' as const, at: new Date().toISOString(), ...report };
  await store.setJSON('state/reminders', run);
  return run;
}

/** What the admin card shows: whether a key is in place, and the last run. */
export async function reminderStatus(
  store: PushStore,
  projectId: string,
  envKey?: string,
): Promise<{ configured: boolean; account: string | null; lastRun: DailyRun | null }> {
  const account = await loadServiceAccount(store, projectId, envKey);
  return {
    configured: account !== null,
    account: account?.client_email ?? null,
    lastRun: (await store.get('state/reminders', { type: 'json' })) as DailyRun | null,
  };
}
