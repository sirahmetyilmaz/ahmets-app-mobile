import AsyncStorage from '@react-native-async-storage/async-storage';
import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';

import { resolveBuiltInSpecialDayForSourceId, resolveBuiltInSpecialDaysForYears } from '@/utils/builtInSpecialDays';
import {
  addDaysToDateKey,
  formatShortCalendarDate,
  getEventOccurrenceSpansInWindow,
  getLocalDateString,
  isCustomEventActiveOnDate,
  normalizeCustomEvent,
  resolveFixedAnnualDateForYear,
} from '@/utils/calendar/dateUtils';
import { dedupeManagedSpecialEvents } from '@/utils/calendar/dedupeSpecialEvents';
import type { CustomEvent, EventNotification, FixedAnnualEvent } from '@/utils/calendar/types';
import { isCalendarCollectionId } from '@/utils/calendar/types';
import { loadCalendarUiPrefs, type CalendarLayerPrefs } from '@/utils/calendar/uiPrefs';
import { getStorageItem } from '@/utils/storage';

type NotificationsModule = typeof import('expo-notifications');
type AppLanguage = 'tr' | 'en';

const CUSTOM_EVENTS_KEY = '@TakvimScreen:customEvents';
const FIXED_ANNUAL_EVENTS_KEY = '@TakvimScreen:fixedAnnualEvents';
const SPECIAL_EVENTS_KEY = '@TakvimScreen:specialEvents';
const LANGUAGE_KEY = '@Settings:language';

/** The single Android channel for every calendar notification (reminders + daily digests). */
export const CALENDAR_NOTIFICATION_CHANNEL_ID = 'calendar_reminders_channel';
/** Older builds created this second channel from the background sync; it is removed once. */
const LEGACY_CALENDAR_CHANNEL_IDS = ['calendar_channel'];

const CALENDAR_EVENT_REMINDER_PREFIX = 'calendar-event-reminder-';
const CALENDAR_DIGEST_PREFIX = 'calendar-digest-';
/** Identifiers used by older builds for the nightly digests (00:00:05 / 12:00:05). */
const LEGACY_DIGEST_PREFIXES = ['calendar-today-', 'calendar-tomorrow-'];
const OWNED_IDENTIFIER_PREFIXES = [CALENDAR_EVENT_REMINDER_PREFIX, CALENDAR_DIGEST_PREFIX, ...LEGACY_DIGEST_PREFIXES];

/** Morning and midday digest times (local). */
const DIGEST_TIMES: ReadonlyArray<{ hour: number; minute: number }> = [
  { hour: 8, minute: 30 },
  { hour: 12, minute: 0 },
];
/**
 * Event reminders per platform. iOS keeps only 64 pending notifications per app and Android ~500
 * alarms; the rest is left for the daily digests, countdown and learned-word reminders.
 */
const MAX_EVENT_REMINDERS = Platform.OS === 'ios' ? 40 : 200;
/** Device-local (never synced): hash of the last applied plan, to skip identical re-schedules. */
const CALENDAR_PLAN_HASH_KEY = '@TakvimScreen:notificationPlanHash';
/** Device-local (never synced): last fetched official holiday titles, for background digests. */
const CALENDAR_HOLIDAY_CACHE_KEY = '@TakvimScreen:digestHolidayTitles';

type ManagedSpecialEventLike = {
  sourceId: string;
  title: string;
  date: string;
  endDate?: string;
  source: 'Özel Gün' | 'Hafta';
  usesBuiltInRule?: boolean;
};

export type CalendarNotificationSyncInput = {
  language?: AppLanguage;
  customEvents?: CustomEvent[];
  fixedAnnualEvents?: FixedAnnualEvent[];
  managedSpecialEvents?: ManagedSpecialEventLike[];
  layers?: CalendarLayerPrefs;
};

// Holiday titles fetched by the calendar screen; also kept device-locally so background refreshes
// (cloud sync, app start without the calendar screen) still list holidays in the digest.
let cachedHolidayTitlesByDate: Record<string, string[]> = {};
let holidayCacheLoaded = false;
let holidayCacheLoad: Promise<void> | null = null;

const sanitizeHolidayTitles = (value: unknown) => {
  const result: Record<string, string[]> = {};
  if (!value || typeof value !== 'object') return result;
  Object.entries(value as Record<string, unknown>).forEach(([dateKey, titles]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Array.isArray(titles)) return;
    const safeTitles = titles.filter((title): title is string => typeof title === 'string' && Boolean(title.trim()));
    if (safeTitles.length) result[dateKey] = safeTitles;
  });
  return result;
};

const ensureHolidayCacheLoaded = () => {
  if (holidayCacheLoaded) return Promise.resolve();
  if (!holidayCacheLoad) {
    holidayCacheLoad = (async () => {
      try {
        const raw = await AsyncStorage.getItem(CALENDAR_HOLIDAY_CACHE_KEY);
        // The screen may have provided fresher titles while this was loading.
        if (!holidayCacheLoaded && raw) cachedHolidayTitlesByDate = sanitizeHolidayTitles(JSON.parse(raw));
      } catch {
        // no cache yet
      } finally {
        holidayCacheLoaded = true;
      }
    })();
  }
  return holidayCacheLoad;
};

export const setCalendarDigestHolidayTitles = (titlesByDate: Record<string, string[]>) => {
  // The screen starts with an empty map before its first fetch: keep the cached titles until then.
  if (!titlesByDate || !Object.keys(titlesByDate).length) return;
  cachedHolidayTitlesByDate = sanitizeHolidayTitles(titlesByDate);
  holidayCacheLoaded = true;
  const today = getLocalDateString();
  const from = addDaysToDateKey(today, -7);
  const to = addDaysToDateKey(today, 400);
  const persisted: Record<string, string[]> = {};
  Object.entries(cachedHolidayTitlesByDate).forEach(([dateKey, titles]) => {
    if (dateKey >= from && dateKey <= to) persisted[dateKey] = titles;
  });
  void AsyncStorage.setItem(CALENDAR_HOLIDAY_CACHE_KEY, JSON.stringify(persisted)).catch(() => undefined);
};

const loadNotificationsModule = async (): Promise<NotificationsModule | null> => {
  if (isRunningInExpoGo()) return null;
  return import('expo-notifications');
};

let legacyChannelsRemoved = false;

const ensureCalendarNotificationsReady = async (language: AppLanguage) => {
  const notifications = await loadNotificationsModule();
  if (!notifications) return { notifications: null, granted: false } as const;

  const { status: existingStatus } = await notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  if (existingStatus !== 'granted') {
    const permissionResponse = await notifications.requestPermissionsAsync();
    finalStatus = permissionResponse.status;
  }

  if (finalStatus === 'granted' && Platform.OS === 'android') {
    await notifications.setNotificationChannelAsync(CALENDAR_NOTIFICATION_CHANNEL_ID, {
      name: language === 'en' ? 'Calendar reminders' : 'Takvim Hatırlatmaları',
      importance: notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      sound: 'default',
    });
  }

  return { notifications, granted: finalStatus === 'granted' } as const;
};

const safeParseArray = <T,>(raw: string | null): T[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

const isTimedNotification = (
  notification: EventNotification,
): notification is Extract<EventNotification, { offsetMinutes: number }> => 'offsetMinutes' in notification;

const getEventStartDateTime = (event: CustomEvent, occurrenceStart: string) => {
  const [year, month, day] = occurrenceStart.split('-').map(Number);
  const start = new Date(year, (month || 1) - 1, day || 1, 9, 0, 0, 0);
  if (event.time && /^([01]\d|2[0-3]):([0-5]\d)$/.test(event.time)) {
    const [hour, minute] = event.time.split(':').map(Number);
    start.setHours(hour, minute, 0, 0);
  }
  return start;
};

const getAllDayNotificationTrigger = (occurrenceStart: string, daysBefore: number, atTime: string) => {
  const [year, month, day] = occurrenceStart.split('-').map(Number);
  const base = new Date(year, (month || 1) - 1, (day || 1) - Math.max(0, daysBefore), 9, 0, 0, 0);
  if (/^([01]\d|2[0-3]):([0-5]\d)$/.test(atTime)) {
    const [hour, minute] = atTime.split(':').map(Number);
    base.setHours(hour, minute, 0, 0);
  }
  return base;
};

const getSpecialEventRangeForYear = (event: ManagedSpecialEventLike, year: number) => {
  const builtIn = event.usesBuiltInRule ? resolveBuiltInSpecialDayForSourceId(event.sourceId, year) : null;
  const withYear = (value: string) => {
    const [, month, day] = value.split('-');
    return `${year}-${month || '01'}-${day || '01'}`;
  };
  const start = builtIn?.date || withYear(event.date);
  const end = builtIn?.endDate || (event.endDate ? withYear(event.endDate) : undefined);
  return { start, end: end && end >= start ? end : start };
};

const buildDigestTitles = (
  dateKey: string,
  language: AppLanguage,
  customEvents: CustomEvent[],
  fixedAnnualEvents: FixedAnnualEvent[],
  managedSpecialEvents: ManagedSpecialEventLike[] | null,
  layers: CalendarLayerPrefs,
) => {
  const titles: string[] = [];
  const push = (title: string) => {
    const trimmed = title.trim();
    if (trimmed && !titles.includes(trimmed)) titles.push(trimmed);
  };
  const year = Number(dateKey.slice(0, 4));

  if (layers.holidays) (cachedHolidayTitlesByDate[dateKey] || []).forEach(push);

  customEvents.forEach((event) => {
    const collectionId = isCalendarCollectionId(event.collectionId) ? event.collectionId : 'personal';
    if (!layers.collections[collectionId]) return;
    if (!isCustomEventActiveOnDate(event, dateKey)) return;
    if (event.allDay) push(`${language === 'en' ? 'All day' : 'Tüm gün'} • ${event.title}`);
    else if (event.time) push(`${event.time}${event.endTime ? `-${event.endTime}` : ''} • ${event.title}`);
    else push(event.title);
  });

  if (layers.fixedDates) {
    fixedAnnualEvents.forEach((event) => {
      if (resolveFixedAnnualDateForYear(event.month, event.day, year) !== dateKey) return;
      push(event.type === 'myBirthday' ? (language === 'en' ? 'My Birthday' : 'Benim Doğum Günüm') : event.title);
    });
  }

  if (layers.specialDays || layers.specialWeeks) {
    if (managedSpecialEvents) {
      managedSpecialEvents.forEach((event) => {
        const isWeek = event.source === 'Hafta';
        if (isWeek ? !layers.specialWeeks : !layers.specialDays) return;
        const range = getSpecialEventRangeForYear(event, year);
        if (dateKey >= range.start && dateKey <= range.end) push(event.title);
      });
    } else {
      resolveBuiltInSpecialDaysForYears([year]).forEach((event) => {
        const isWeek = event.source === 'Hafta';
        if (isWeek ? !layers.specialWeeks : !layers.specialDays) return;
        if (event.date === dateKey) push(event.title);
      });
    }
  }

  return titles;
};

type PlannedCalendarNotification = {
  identifier: string;
  triggerMs: number;
  title: string;
  body: string;
  date: string;
};

/** Small stable string hash (djb2) of the plan; only used to detect "nothing changed". */
const hashPlan = (value: string) => {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  }
  return `${value.length}:${(hash >>> 0).toString(36)}`;
};

const readLastAppliedPlanHash = async () => {
  try {
    return await AsyncStorage.getItem(CALENDAR_PLAN_HASH_KEY);
  } catch {
    return null;
  }
};

const writeLastAppliedPlanHash = async (hash: string | null) => {
  try {
    if (hash) await AsyncStorage.setItem(CALENDAR_PLAN_HASH_KEY, hash);
    else await AsyncStorage.removeItem(CALENDAR_PLAN_HASH_KEY);
  } catch {
    // device-local optimisation only
  }
};

const runCalendarNotificationSync = async (input: CalendarNotificationSyncInput) => {
  let language: AppLanguage = input.language || 'tr';
  if (!input.language) {
    try {
      const storedLanguage = await getStorageItem(LANGUAGE_KEY);
      if (storedLanguage === 'en' || storedLanguage === 'tr') language = storedLanguage;
    } catch {
      // keep default
    }
  }
  const isEn = language === 'en';

  const notificationSetup = await ensureCalendarNotificationsReady(language);
  const notifications = notificationSetup.notifications;
  if (!notifications || !notificationSetup.granted) return false;

  const customEvents = (input.customEvents
    || safeParseArray<CustomEvent>(await getStorageItem(CUSTOM_EVENTS_KEY).catch(() => null)))
    .filter((item) => item && typeof item === 'object')
    .map(normalizeCustomEvent)
    .filter((item) => item.title);
  const fixedAnnualEvents = (input.fixedAnnualEvents
    || safeParseArray<FixedAnnualEvent>(await getStorageItem(FIXED_ANNUAL_EVENTS_KEY).catch(() => null)))
    .filter((item) => item && typeof item === 'object' && item.month && item.day);
  let managedSpecialEvents: ManagedSpecialEventLike[] | null = input.managedSpecialEvents || null;
  if (!managedSpecialEvents) {
    const rawSpecial = await getStorageItem(SPECIAL_EVENTS_KEY).catch(() => null);
    managedSpecialEvents = rawSpecial === null ? null : safeParseArray<ManagedSpecialEventLike>(rawSpecial);
  }
  // Never schedule the same special day twice (duplicates left by older sync merges).
  if (managedSpecialEvents) managedSpecialEvents = dedupeManagedSpecialEvents(managedSpecialEvents);
  const layers = input.layers || await loadCalendarUiPrefs();
  // Background runs (cloud sync, app start) have no screen data: use the last fetched holiday titles.
  await ensureHolidayCacheLoaded();

  if (!legacyChannelsRemoved && Platform.OS === 'android') {
    legacyChannelsRemoved = true;
    for (const channelId of LEGACY_CALENDAR_CHANNEL_IDS) {
      try {
        await notifications.deleteNotificationChannelAsync(channelId);
      } catch {
        // channel never existed
      }
    }
  }

  const todayKey = getLocalDateString();
  const nowMs = Date.now();

  // 1) Per-event reminders.
  const reminderWindowStart = addDaysToDateKey(todayKey, -3);
  const reminderWindowEnd = addDaysToDateKey(todayKey, 60);
  const pendingReminders: PlannedCalendarNotification[] = [];
  const reminderTitle = isEn ? '⏰ Event reminder' : '⏰ Etkinlik Hatırlatması';

  for (const event of customEvents) {
    const eventNotificationsList = (event.notifications || []).filter((item) => {
      if ('offsetMinutes' in item) return Number.isFinite(item.offsetMinutes);
      return Number.isFinite(item.daysBefore) && typeof item.atTime === 'string';
    });
    if (!eventNotificationsList.length) continue;

    const spans = getEventOccurrenceSpansInWindow(event, reminderWindowStart, reminderWindowEnd, 800);
    for (const span of spans) {
      const eventStart = getEventStartDateTime(event, span.start);
      eventNotificationsList.forEach((notification, notificationIndex) => {
        const triggerDate = isTimedNotification(notification)
          ? new Date(eventStart.getTime() + notification.offsetMinutes * 60 * 1000)
          : getAllDayNotificationTrigger(span.start, notification.daysBefore, notification.atTime);
        if (triggerDate.getTime() <= nowMs) return;

        const bodyTime = event.allDay
          ? (isEn ? 'All day' : 'Tüm gün')
          : event.time
            ? `${isEn ? 'Time' : 'Saat'}: ${event.time}${event.endTime ? `-${event.endTime}` : ''}`
            : (isEn ? 'Time not set' : 'Saat belirtilmedi');
        pendingReminders.push({
          identifier: `${CALENDAR_EVENT_REMINDER_PREFIX}${event.id}-${span.start}-${notificationIndex}`,
          triggerMs: triggerDate.getTime(),
          title: reminderTitle,
          body: `${event.title} • ${formatShortCalendarDate(span.start, language)} • ${bodyTime}`,
          date: span.start,
        });
      });
    }
  }

  // Earliest first; capped per platform so countdown and word reminders keep room
  // (iOS keeps at most 64 pending notifications per app, Android ~500 alarms).
  pendingReminders.sort((a, b) => a.triggerMs - b.triggerMs || a.identifier.localeCompare(b.identifier));
  const plannedReminders = pendingReminders.slice(0, MAX_EVENT_REMINDERS);

  // 2) Daily digests for today and tomorrow (morning + midday), in the user's language.
  const plannedDigests: PlannedCalendarNotification[] = [];
  const digestTitle = isEn ? "🔔 Today's events" : '🔔 Bugünün Etkinlikleri';
  for (const dayOffset of [0, 1]) {
    const dateKey = addDaysToDateKey(todayKey, dayOffset);
    const titles = buildDigestTitles(dateKey, language, customEvents, fixedAnnualEvents, managedSpecialEvents, layers);
    if (!titles.length) continue;
    const joined = titles.join(', ');
    const body = joined.length > 150 ? `${joined.substring(0, 150)}...` : joined;
    const [year, month, day] = dateKey.split('-').map(Number);

    for (const { hour, minute } of DIGEST_TIMES) {
      const triggerDate = new Date(year, (month || 1) - 1, day || 1, hour, minute, 0, 0);
      if (triggerDate.getTime() <= nowMs) continue;
      plannedDigests.push({
        identifier: `${CALENDAR_DIGEST_PREFIX}${dateKey}-${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}`,
        triggerMs: triggerDate.getTime(),
        title: digestTitle,
        body,
        date: dateKey,
      });
    }
  }

  const plan = [...plannedReminders, ...plannedDigests];
  const planHash = hashPlan(JSON.stringify({
    version: 1,
    platform: Platform.OS,
    channel: CALENDAR_NOTIFICATION_CHANNEL_ID,
    plan: plan.map((item) => [item.identifier, item.triggerMs, item.title, item.body, item.date]),
  }));

  // 3) Skip the cancel/re-schedule churn when exactly this plan is already scheduled.
  let ownedScheduledIds: string[] | null = null;
  try {
    const scheduled = await notifications.getAllScheduledNotificationsAsync();
    ownedScheduledIds = scheduled
      .map((item: { identifier?: string }) => String(item?.identifier || ''))
      .filter((identifier) => OWNED_IDENTIFIER_PREFIXES.some((prefix) => identifier.startsWith(prefix)));
  } catch (listError) {
    console.log('Planlı takvim bildirimleri okunamadı:', listError);
  }
  if (ownedScheduledIds) {
    const plannedIds = new Set(plan.map((item) => item.identifier));
    const sameIds = ownedScheduledIds.length === plannedIds.size && ownedScheduledIds.every((identifier) => plannedIds.has(identifier));
    if (sameIds && (await readLastAppliedPlanHash()) === planHash) return true;
  }

  // 4) Cancel everything this module owns (current and legacy identifiers), then schedule the plan.
  await writeLastAppliedPlanHash(null);
  for (const staleId of ownedScheduledIds || []) {
    try {
      await notifications.cancelScheduledNotificationAsync(staleId);
    } catch {
      // ignore stale cancel errors
    }
  }

  // expo-notifications 0.32 reads the Android channel from the trigger (not from the content).
  const channelTrigger = Platform.OS === 'android' ? { channelId: CALENDAR_NOTIFICATION_CHANNEL_ID } : {};
  let allScheduled = Boolean(ownedScheduledIds);
  for (const item of plan) {
    try {
      await notifications.scheduleNotificationAsync({
        content: {
          title: item.title,
          body: item.body,
          sound: 'default',
          data: { screen: 'takvim', date: item.date },
        },
        identifier: item.identifier,
        trigger: { type: notifications.SchedulableTriggerInputTypes.DATE, date: new Date(item.triggerMs), ...channelTrigger },
      });
    } catch (scheduleError) {
      allScheduled = false;
      console.error(`Takvim bildirimi planlama hatası (${item.identifier}):`, scheduleError);
    }
  }
  if (allScheduled) await writeLastAppliedPlanHash(planHash);

  return true;
};

// Calls are serialized: a later call always runs after the current one finishes (with the newest
// input), so interleaved cancel/schedule passes can never leave stale or duplicate notifications.
let activeSync: Promise<boolean> | null = null;
let queuedInput: CalendarNotificationSyncInput | null = null;
let queuedWaiters: Array<(value: boolean) => void> = [];

const drainQueue = async (): Promise<boolean> => {
  let lastResult = false;
  while (queuedInput) {
    const input = queuedInput;
    const waiters = queuedWaiters;
    queuedInput = null;
    queuedWaiters = [];
    try {
      lastResult = await runCalendarNotificationSync(input);
    } catch (error) {
      console.error('Takvim bildirimleri planlanamadı:', error);
      lastResult = false;
    }
    waiters.forEach((resolve) => resolve(lastResult));
  }
  return lastResult;
};

/**
 * Re-schedules every calendar notification (event reminders + daily digests).
 * Accepts the language (legacy signature) or the current screen data; anything missing is read
 * from storage, so background callers (cloud sync) can call it without arguments.
 */
export const syncCalendarEventReminderNotifications = (
  input: AppLanguage | CalendarNotificationSyncInput = {},
): Promise<boolean> => {
  queuedInput = typeof input === 'string' ? { language: input } : input;
  const result = new Promise<boolean>((resolve) => {
    queuedWaiters.push(resolve);
  });
  startDrain();
  return result;
};

function startDrain() {
  if (activeSync) return;
  activeSync = drainQueue().finally(() => {
    activeSync = null;
    if (queuedInput) startDrain();
  });
}
