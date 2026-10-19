import { Platform } from 'react-native';

import { loadNotificationsModule, type CountdownItem, type NotificationsModule } from '@/components/screens/home/HomeScreenModel';

type TranslateFn = (tr: string, en: string) => string;

export const COUNTDOWN_NOTIFICATION_CHANNEL_ID = 'countdown_channel';

/**
 * Every identifier suffix the countdown scheduler has ever used (`${countdownId}-${suffix}`).
 * "start" is no longer scheduled but stays here so old ones are still cancelled.
 */
const COUNTDOWN_NOTIFICATION_SUFFIXES = ['start', 'end', '1min', '5min', '10min', '15min', '30min', '1hr', '2hr', '6hr', '12hr', '1day', '2day', '24hr', 'half'] as const;

// Prefixes owned by other schedulers. Never touched by the countdown code.
const FOREIGN_NOTIFICATION_PREFIXES = ['calendar-', 'learned_word_'];

let notificationPermissionPromptedThisSession = false;

// All countdown notification work runs one after another so a reconcile never races a create/delete.
let notificationQueue: Promise<unknown> = Promise.resolve();
const enqueue = <T,>(task: () => Promise<T>): Promise<T> => {
  const run = notificationQueue.then(task, task);
  notificationQueue = run.catch(() => undefined);
  return run;
};

type ReadyResult =
  | { notifications: NotificationsModule; status: 'granted' }
  | { notifications: null; status: 'denied' | 'unavailable' };

const prepareChannel = async (notifications: NotificationsModule) => {
  if (Platform.OS !== 'android') return;
  await notifications.setNotificationChannelAsync(COUNTDOWN_NOTIFICATION_CHANNEL_ID, {
    name: 'Geri Sayım Hatırlatmaları',
    importance: notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    sound: 'default',
  });
};

/**
 * Requests notification permission only when a countdown reminder is actually about to be scheduled.
 * `prompt: 'always'` = user action (creating/editing), `'once'` = background reconcile (once per session).
 */
const ensureCountdownNotificationsReady = async (prompt: 'always' | 'once'): Promise<ReadyResult> => {
  const notifications = await loadNotificationsModule();
  if (!notifications) return { notifications: null, status: 'unavailable' };
  try {
    const existing = await notifications.getPermissionsAsync();
    let finalStatus = existing.status;
    const mayPrompt = prompt === 'always' || !notificationPermissionPromptedThisSession;
    if (finalStatus !== 'granted' && existing.canAskAgain !== false && mayPrompt) {
      notificationPermissionPromptedThisSession = true;
      const requested = await notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }
    if (finalStatus !== 'granted') {
      console.log('Bildirim izni verilmedi.');
      return { notifications: null, status: 'denied' };
    }
    await prepareChannel(notifications);
    return { notifications, status: 'granted' };
  } catch (error) {
    console.error('Bildirim izni/kanalı hazırlanamadı:', error);
    return { notifications: null, status: 'unavailable' };
  }
};

const scheduleForCountdown = async (countdown: CountdownItem, notifications: NotificationsModule, tx: TranslateFn) => {
  const { id, title, targetDate } = countdown;
  const targetTime = new Date(targetDate).getTime();
  if (!Number.isFinite(targetTime)) return;
  const now = Date.now();
  const initialDuration = targetTime - now;

  const formatShortDuration = (ms: number): string => {
    if (ms <= 0) return tx('0dk', '0m');
    let totalSeconds = Math.floor(ms / 1000);
    if (totalSeconds < 1) return tx('<1sn', '<1s');
    const d = Math.floor(totalSeconds / 86400); totalSeconds %= 86400;
    const h = Math.floor(totalSeconds / 3600); totalSeconds %= 3600;
    const m = Math.floor(totalSeconds / 60); const s = totalSeconds % 60;
    const p: string[] = [];
    if (d > 0) p.push(`${d}${tx('g', 'd')}`);
    if (h > 0) p.push(`${h}${tx('s', 'h')}`);
    if (m > 0 && d === 0) p.push(`${m}${tx('dk', 'm')}`);
    if (s > 0 && d === 0 && h === 0) p.push(`${s}${tx('sn', 's')}`);
    if (p.length === 0) {
      if (m > 0) return `${m}${tx('dk', 'm')}`;
      return `${Math.max(1, Math.floor(ms / 1000))}${tx('sn', 's')}`;
    }
    return p.join(' ');
  };

  const L = {
    twoDays: tx('2 gün', '2 days'),
    oneDay: tx('1 gün', '1 day'),
    hours24: tx('24 saat', '24 hours'),
    hours12: tx('12 saat', '12 hours'),
    hours6: tx('6 saat', '6 hours'),
    hours2: tx('2 saat', '2 hours'),
    hour1: tx('1 saat', '1 hour'),
    min30: tx('30 dakika', '30 minutes'),
    min15: tx('15 dakika', '15 minutes'),
    min10: tx('10 dakika', '10 minutes'),
    min5: tx('5 dakika', '5 minutes'),
    min1: tx('1 dakika', '1 minute'),
  };

  const alwaysSchedule = [{ timeBefore: 0, label: tx('bitti', 'over'), identifierSuffix: 'end' }];
  let intermediate: { timeBefore: number; label: string; identifierSuffix: string }[] = [];
  const ONE_MINUTE_MS = 60000, FIVE_MINUTES_MS = 300000, TEN_MINUTES_MS = 600000, FIFTEEN_MINUTES_MS = 900000;
  const THIRTY_MINUTES_MS = 1800000, ONE_HOUR_MS = 3600000, TWO_HOURS_MS = 7200000, SIX_HOURS_MS = 21600000;
  const TWELVE_HOURS_MS = 43200000, ONE_DAY_MS = 86400000, TWO_DAYS_MS = 172800000;
  const halfTimeMs = initialDuration / 2;
  const halfTimeNotification = { timeBefore: halfTimeMs, label: `${tx('yarı zaman', 'half time')} (${formatShortDuration(halfTimeMs)})`, identifierSuffix: 'half' };

  if (initialDuration > TWO_DAYS_MS) {
    intermediate = [
      { timeBefore: TWO_DAYS_MS, label: L.twoDays, identifierSuffix: '2day' }, { timeBefore: ONE_DAY_MS, label: L.oneDay, identifierSuffix: '1day' },
      { timeBefore: TWELVE_HOURS_MS, label: L.hours12, identifierSuffix: '12hr' }, { timeBefore: SIX_HOURS_MS, label: L.hours6, identifierSuffix: '6hr' },
      { timeBefore: ONE_HOUR_MS, label: L.hour1, identifierSuffix: '1hr' }, { timeBefore: THIRTY_MINUTES_MS, label: L.min30, identifierSuffix: '30min' },
    ];
  } else if (initialDuration > ONE_DAY_MS) {
    intermediate = [
      { timeBefore: ONE_DAY_MS, label: L.hours24, identifierSuffix: '24hr' }, { timeBefore: TWELVE_HOURS_MS, label: L.hours12, identifierSuffix: '12hr' },
      { timeBefore: SIX_HOURS_MS, label: L.hours6, identifierSuffix: '6hr' }, { timeBefore: ONE_HOUR_MS, label: L.hour1, identifierSuffix: '1hr' },
      { timeBefore: THIRTY_MINUTES_MS, label: L.min30, identifierSuffix: '30min' }, { timeBefore: TEN_MINUTES_MS, label: L.min10, identifierSuffix: '10min' },
    ];
  } else if (initialDuration > SIX_HOURS_MS) {
    intermediate = [
      { timeBefore: TWO_HOURS_MS, label: L.hours2, identifierSuffix: '2hr' }, { timeBefore: ONE_HOUR_MS, label: L.hour1, identifierSuffix: '1hr' },
      { timeBefore: THIRTY_MINUTES_MS, label: L.min30, identifierSuffix: '30min' }, { timeBefore: TEN_MINUTES_MS, label: L.min10, identifierSuffix: '10min' },
    ];
    if (halfTimeMs > TEN_MINUTES_MS && halfTimeMs < initialDuration * 0.95 && halfTimeMs >= ONE_MINUTE_MS) intermediate.push(halfTimeNotification);
  } else if (initialDuration > TWO_HOURS_MS) {
    intermediate = [
      { timeBefore: ONE_HOUR_MS, label: L.hour1, identifierSuffix: '1hr' }, { timeBefore: THIRTY_MINUTES_MS, label: L.min30, identifierSuffix: '30min' },
      { timeBefore: TEN_MINUTES_MS, label: L.min10, identifierSuffix: '10min' }, { timeBefore: FIVE_MINUTES_MS, label: L.min5, identifierSuffix: '5min' },
    ];
    if (halfTimeMs > FIVE_MINUTES_MS && halfTimeMs < initialDuration * 0.95 && halfTimeMs >= ONE_MINUTE_MS) intermediate.push(halfTimeNotification);
  } else if (initialDuration > ONE_HOUR_MS) {
    intermediate = [
      { timeBefore: THIRTY_MINUTES_MS, label: L.min30, identifierSuffix: '30min' }, { timeBefore: FIFTEEN_MINUTES_MS, label: L.min15, identifierSuffix: '15min' },
      { timeBefore: FIVE_MINUTES_MS, label: L.min5, identifierSuffix: '5min' }, { timeBefore: ONE_MINUTE_MS, label: L.min1, identifierSuffix: '1min' },
    ];
  } else if (initialDuration > THIRTY_MINUTES_MS) {
    intermediate = [
      { timeBefore: FIFTEEN_MINUTES_MS, label: L.min15, identifierSuffix: '15min' }, { timeBefore: FIVE_MINUTES_MS, label: L.min5, identifierSuffix: '5min' },
      { timeBefore: ONE_MINUTE_MS, label: L.min1, identifierSuffix: '1min' },
    ];
  } else if (initialDuration > FIVE_MINUTES_MS) {
    intermediate = [{ timeBefore: FIVE_MINUTES_MS, label: L.min5, identifierSuffix: '5min' }, { timeBefore: ONE_MINUTE_MS, label: L.min1, identifierSuffix: '1min' }];
  } else if (initialDuration >= ONE_MINUTE_MS) {
    intermediate = [{ timeBefore: ONE_MINUTE_MS, label: L.min1, identifierSuffix: '1min' }];
  }

  intermediate = intermediate
    .filter((n) => n.timeBefore < initialDuration && n.timeBefore >= ONE_MINUTE_MS)
    .sort((a, b) => b.timeBefore - a.timeBefore)
    .filter((notification, index, self) => index === self.findIndex((n) => n.identifierSuffix === notification.identifierSuffix));

  for (const { timeBefore, label, identifierSuffix } of [...alwaysSchedule, ...intermediate]) {
    if (Number.isNaN(timeBefore) || (timeBefore < 1000 && timeBefore !== 0)) continue;
    const triggerTime = targetTime - timeBefore;
    if (triggerTime <= now) continue;
    const bodyText = identifierSuffix === 'end'
      ? tx(`"${title}" geri sayımı bitti!`, `"${title}" countdown is over!`)
      : tx(`"${title}" için son ${label} kaldı!`, `${label} remaining for "${title}"!`);
    try {
      await notifications.scheduleNotificationAsync({
        content: {
          title: tx(`Geri Sayım: ${title}`, `Countdown: ${title}`),
          body: bodyText,
          sound: 'default',
          data: { countdownId: id, screen: 'home' },
        },
        identifier: `${id}-${identifierSuffix}`,
        // expo-notifications 0.32 reads the Android channel from the trigger (not from the content).
        trigger: {
          type: 'date',
          date: new Date(triggerTime),
          ...(Platform.OS === 'android' ? { channelId: COUNTDOWN_NOTIFICATION_CHANNEL_ID } : {}),
        } as any,
      });
    } catch (e) {
      console.error(`Bildirim planlama hatası (${title} - ${label}):`, e);
    }
  }
};

const cancelForCountdownId = async (notifications: NotificationsModule, countdownId: string) => {
  for (const suffix of COUNTDOWN_NOTIFICATION_SUFFIXES) {
    try {
      await notifications.cancelScheduledNotificationAsync(`${countdownId}-${suffix}`);
    } catch {
      // not scheduled
    }
  }
};

/** Cancels every reminder of one countdown (only `${id}-${suffix}` identifiers). */
export const cancelCountdownNotifications = (countdownId: string) => enqueue(async () => {
  const notifications = await loadNotificationsModule();
  if (!notifications) return;
  await cancelForCountdownId(notifications, countdownId);
});

/**
 * (Re)schedules a countdown's reminders after a user action (create / edit / undo-delete).
 * Returns the permission status so the caller can show a hint.
 */
export const scheduleCountdownNotifications = (countdown: CountdownItem, tx: TranslateFn, options: { replaceExisting?: boolean } = {}) => enqueue(async () => {
  if (new Date(countdown.targetDate).getTime() <= Date.now()) return 'granted' as const;
  const ready = await ensureCountdownNotificationsReady('always');
  if (!ready.notifications) return ready.status;
  if (options.replaceExisting) await cancelForCountdownId(ready.notifications, countdown.id);
  await scheduleForCountdown(countdown, ready.notifications, tx);
  return 'granted' as const;
});

/** Returns the countdown id when a scheduled request belongs to the countdown scheduler, otherwise null. */
const getCountdownIdFromRequest = (identifier: string, data: unknown): string | null => {
  if (!identifier || FOREIGN_NOTIFICATION_PREFIXES.some((prefix) => identifier.startsWith(prefix))) return null;
  const suffix = COUNTDOWN_NOTIFICATION_SUFFIXES.find((candidate) => identifier.endsWith(`-${candidate}`));
  if (!suffix) return null;
  const countdownId = identifier.slice(0, identifier.length - suffix.length - 1);
  if (!countdownId) return null;
  const dataCountdownId = data && typeof data === 'object' ? (data as Record<string, unknown>).countdownId : undefined;
  if (typeof dataCountdownId === 'string') return dataCountdownId === countdownId ? countdownId : null;
  // Countdown ids are `${Date.now()}` on both the app and the web.
  return /^\d+$/.test(countdownId) ? countdownId : null;
};

const readTriggerTime = (trigger: unknown): number | null => {
  if (!trigger || typeof trigger !== 'object') return null;
  const record = trigger as Record<string, unknown>;
  for (const key of ['value', 'date', 'timestamp']) {
    const raw = record[key];
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (raw instanceof Date && Number.isFinite(raw.getTime())) return raw.getTime();
    if (typeof raw === 'string') {
      const parsed = new Date(raw).getTime();
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
};

/**
 * Brings the scheduled countdown reminders in line with the stored countdowns:
 * schedules missing reminders for future countdowns (e.g. created on the web or restored from the archive),
 * reschedules ones whose target moved, and cancels reminders of countdowns that no longer exist.
 * Only identifiers that belong to countdowns are touched.
 */
export const reconcileCountdownNotifications = (getCountdowns: () => CountdownItem[], tx: TranslateFn) => enqueue(async (): Promise<{ permissionDenied: boolean }> => {
  const notifications = await loadNotificationsModule();
  if (!notifications) return { permissionDenied: false };
  let scheduled: Awaited<ReturnType<NotificationsModule['getAllScheduledNotificationsAsync']>> = [];
  try {
    scheduled = await notifications.getAllScheduledNotificationsAsync();
  } catch (error) {
    console.warn('Planlı bildirimler okunamadı:', error);
    return { permissionDenied: false };
  }

  const countdowns = getCountdowns();
  const countdownById = new Map(countdowns.map((countdown) => [countdown.id, countdown]));
  const scheduledByCountdown = new Map<string, { identifier: string; trigger: unknown }[]>();
  scheduled.forEach((request) => {
    const countdownId = getCountdownIdFromRequest(String(request.identifier || ''), request.content?.data);
    if (!countdownId) return;
    const list = scheduledByCountdown.get(countdownId) || [];
    list.push({ identifier: request.identifier, trigger: request.trigger });
    scheduledByCountdown.set(countdownId, list);
  });

  // 1) Reminders of deleted countdowns.
  for (const [countdownId, requests] of scheduledByCountdown) {
    if (countdownById.has(countdownId)) continue;
    for (const request of requests) {
      try {
        await notifications.cancelScheduledNotificationAsync(request.identifier);
      } catch {
        // already gone
      }
    }
  }

  // 2) Missing (or outdated) reminders of future countdowns.
  const now = Date.now();
  const toSchedule: { countdown: CountdownItem; replace: boolean }[] = [];
  countdowns.forEach((countdown) => {
    const targetTime = new Date(countdown.targetDate).getTime();
    if (!Number.isFinite(targetTime) || targetTime <= now + 5000) return;
    const requests = scheduledByCountdown.get(countdown.id) || [];
    const endRequest = requests.find((request) => request.identifier === `${countdown.id}-end`);
    if (!endRequest) {
      toSchedule.push({ countdown, replace: requests.length > 0 });
      return;
    }
    const endTime = readTriggerTime(endRequest.trigger);
    if (endTime !== null && Math.abs(endTime - targetTime) > 60 * 1000) toSchedule.push({ countdown, replace: true });
  });
  if (toSchedule.length === 0) return { permissionDenied: false };

  const ready = await ensureCountdownNotificationsReady('once');
  if (!ready.notifications) return { permissionDenied: ready.status === 'denied' };
  for (const { countdown, replace } of toSchedule) {
    // The list may have changed while we waited for the permission dialog.
    const latest = getCountdowns().find((item) => item.id === countdown.id);
    if (!latest) continue;
    if (replace) await cancelForCountdownId(ready.notifications, latest.id);
    await scheduleForCountdown(latest, ready.notifications, tx);
  }
  return { permissionDenied: false };
});
