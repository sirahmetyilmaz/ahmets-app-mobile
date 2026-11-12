import AsyncStorage from '@react-native-async-storage/async-storage';
import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';

import {
  REMINDERS_KEY,
  REMINDER_NOTIFICATION_PREFIX,
  normalizeRemindersState,
  nowMinutes,
  planReminderNotifications,
  todayKey,
  type RemindersState,
} from '@/components/screens/reminders/remindersCore';
import { getStorageItem } from '@/utils/storage';

// Local notifications for Su & İlaç. Only identifiers starting with REMINDER_NOTIFICATION_PREFIX
// ('reminder-') are ever cancelled here; calendar, countdown and word reminders are never touched.

type NotificationsModule = typeof import('expo-notifications');
type Lang = 'tr' | 'en';

export const REMINDER_NOTIFICATION_CHANNEL_ID = 'water_medicine_reminders_channel';
/** Device-local (never synced): hash of the last applied plan, to skip identical re-schedules. */
const PLAN_HASH_KEY = '@Reminders:notificationPlanHash';
/** iOS keeps only 64 pending notifications per app (calendar, countdowns and words share them). */
const MAX_PLANNED = Platform.OS === 'ios' ? 16 : 80;
const DATE_WINDOW_DAYS = Platform.OS === 'ios' ? 3 : 10;
const ROUTE = '/tools/hatirlaticilar';

export type ReminderSyncResult = 'scheduled' | 'denied' | 'unavailable' | 'error';

const loadNotificationsModule = async (): Promise<NotificationsModule | null> => {
  if (isRunningInExpoGo()) return null;
  try {
    return await import('expo-notifications');
  } catch {
    return null;
  }
};

const hashPlan = (value: string) => {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  return `${value.length}:${(hash >>> 0).toString(36)}`;
};

/** True when the plan needs notifications at all (any medicine reminder or the water reminder on). */
export const hasEnabledReminders = (state: RemindersState) =>
  state.water.reminder.enabled || state.medicines.some((medicine) => medicine.remind && !medicine.archived);

const runSync = async (state: RemindersState, lang: Lang, requestPermission: boolean): Promise<ReminderSyncResult> => {
  const notifications = await loadNotificationsModule();
  if (!notifications) return 'unavailable';

  // A one-time dose whose moment passed while planning (seconds-long race) cannot be scheduled; drop
  // it here so the planned ids match what is really scheduled (otherwise every later sync would
  // see a mismatch and cancel + re-create all reminders).
  const plan = planReminderNotifications(state, todayKey(), nowMinutes(), { lang, maxCount: MAX_PLANNED, dateWindowDays: DATE_WINDOW_DAYS })
    .filter((item) => {
      if (item.kind !== 'date') return true;
      const [year, month, day] = (item.date || todayKey()).split('-').map(Number);
      return new Date(year, month - 1, day, item.hour, item.minute, 0, 0).getTime() > Date.now();
    });

  let granted = false;
  try {
    const current = await notifications.getPermissionsAsync();
    granted = current.status === 'granted';
    // Permission is asked only when the user turns a reminder on (never on screen open / app start).
    if (!granted && requestPermission && plan.length) {
      const response = await notifications.requestPermissionsAsync();
      granted = response.status === 'granted';
    }
  } catch {
    granted = false;
  }

  let owned: string[] = [];
  try {
    const scheduled = await notifications.getAllScheduledNotificationsAsync();
    owned = scheduled
      .map((item: { identifier?: string }) => String(item?.identifier || ''))
      .filter((identifier) => identifier.startsWith(REMINDER_NOTIFICATION_PREFIX));
  } catch {
    return 'error';
  }

  // Without permission nothing new can be scheduled; still remove ours when nothing is wanted.
  if (!granted && plan.length) return 'denied';

  if (granted && plan.length && Platform.OS === 'android') {
    try {
      await notifications.setNotificationChannelAsync(REMINDER_NOTIFICATION_CHANNEL_ID, {
        name: lang === 'en' ? 'Water & medicine reminders' : 'Su ve ilaç hatırlatmaları',
        importance: notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        sound: 'default',
      });
    } catch {
      // the default channel is used instead
    }
  }

  const planHash = hashPlan(JSON.stringify({ v: 1, platform: Platform.OS, plan }));
  const plannedIds = new Set(plan.map((item) => item.id));
  if (owned.length === plannedIds.size && owned.every((identifier) => plannedIds.has(identifier))) {
    let lastHash: string | null = null;
    try {
      lastHash = await AsyncStorage.getItem(PLAN_HASH_KEY);
    } catch {
      lastHash = null;
    }
    if (lastHash === planHash) return 'scheduled';
  }

  try {
    await AsyncStorage.removeItem(PLAN_HASH_KEY);
  } catch {
    // device-local optimisation only
  }
  for (const identifier of owned) {
    try {
      await notifications.cancelScheduledNotificationAsync(identifier);
    } catch {
      // already gone
    }
  }

  const channel = Platform.OS === 'android' ? { channelId: REMINDER_NOTIFICATION_CHANNEL_ID } : {};
  let allScheduled = true;
  for (const item of plan) {
    let trigger: Parameters<NotificationsModule['scheduleNotificationAsync']>[0]['trigger'];
    if (item.kind === 'daily') {
      trigger = { type: notifications.SchedulableTriggerInputTypes.DAILY, hour: item.hour, minute: item.minute, ...channel };
    } else if (item.kind === 'weekly') {
      // expo weekday: 1 = Sunday … 7 = Saturday.
      trigger = { type: notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: (item.weekday ?? 0) + 1, hour: item.hour, minute: item.minute, ...channel };
    } else {
      const [year, month, day] = (item.date || todayKey()).split('-').map(Number);
      const date = new Date(year, month - 1, day, item.hour, item.minute, 0, 0);
      if (date.getTime() <= Date.now()) continue;
      trigger = { type: notifications.SchedulableTriggerInputTypes.DATE, date, ...channel };
    }
    try {
      await notifications.scheduleNotificationAsync({
        identifier: item.id,
        content: { title: item.title, body: item.body, sound: 'default', data: { route: ROUTE, type: 'water-medicine' } },
        trigger,
      });
    } catch (error) {
      allScheduled = false;
      console.warn(`Hatırlatıcı bildirimi planlanamadı (${item.id}):`, error);
    }
  }
  if (allScheduled) {
    try {
      await AsyncStorage.setItem(PLAN_HASH_KEY, planHash);
    } catch {
      // device-local optimisation only
    }
  }
  return 'scheduled';
};

// Serialized: a later call runs after the current one with the newest input.
let active: Promise<void> | null = null;
let queued: { state: RemindersState; lang: Lang; requestPermission: boolean; waiters: ((result: ReminderSyncResult) => void)[] } | null = null;

const drain = async () => {
  while (queued) {
    const job = queued;
    queued = null;
    let result: ReminderSyncResult = 'error';
    try {
      result = await runSync(job.state, job.lang, job.requestPermission);
    } catch (error) {
      console.warn('Hatırlatıcı bildirimleri planlanamadı:', error);
    }
    job.waiters.forEach((resolve) => resolve(result));
  }
};

/**
 * Brings the scheduled 'reminder-' notifications in line with `state`.
 * `requestPermission`: true only right after the user turned a reminder on.
 */
export const syncReminderNotifications = (state: RemindersState, lang: Lang, requestPermission = false): Promise<ReminderSyncResult> =>
  new Promise((resolve) => {
    const waiters = queued ? queued.waiters : [];
    waiters.push(resolve);
    queued = { state, lang, requestPermission: requestPermission || Boolean(queued?.requestPermission), waiters };
    startDrain();
  });

function startDrain() {
  if (active) return;
  active = drain().finally(() => {
    active = null;
    if (queued) startDrain();
  });
}

/**
 * Background re-plan from storage (e.g. at app start or after a cloud sync), so one-time
 * notifications of medicines with start/end dates stay current. Never asks for permission and
 * does nothing when the stored data is missing or unreadable.
 */
export const syncReminderNotificationsFromStorage = async (): Promise<ReminderSyncResult> => {
  let raw: string | null = null;
  try {
    raw = await getStorageItem(REMINDERS_KEY);
  } catch {
    return 'error';
  }
  let parsed: unknown = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    return 'error';
  }
  if (raw && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))) return 'error';
  let lang: Lang = 'tr';
  try {
    if ((await getStorageItem('@Settings:language')) === 'en') lang = 'en';
  } catch {
    // keep default
  }
  return syncReminderNotifications(normalizeRemindersState(parsed), lang, false);
};
