import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';

import { getStorageItem } from '@/utils/storage';
import {
  addDaysToDateKey,
  formatShortCalendarDate,
  getEventOccurrenceSpansInWindow,
  normalizeCustomEvent,
} from '@/utils/calendar/dateUtils';
import type { CustomEvent, EventNotification } from '@/utils/calendar/types';

type NotificationsModule = typeof import('expo-notifications');

const CUSTOM_EVENTS_KEY = '@TakvimScreen:customEvents';
const CALENDAR_NOTIFICATION_CHANNEL_ID = 'calendar_channel';
const CALENDAR_EVENT_REMINDER_PREFIX = 'calendar-event-reminder-';

const loadNotificationsModule = async (): Promise<NotificationsModule | null> => {
  if (isRunningInExpoGo()) return null;
  return import('expo-notifications');
};

const ensureCalendarNotificationsReady = async () => {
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
      name: 'Takvim Hatırlatmaları',
      importance: notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      sound: 'default',
    });
  }

  return { notifications, granted: finalStatus === 'granted' } as const;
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

const getAllDayNotificationBaseDate = (occurrenceStart: string, atTime: string) => {
  const [year, month, day] = occurrenceStart.split('-').map(Number);
  const base = new Date(year, (month || 1) - 1, day || 1, 9, 0, 0, 0);
  if (/^([01]\d|2[0-3]):([0-5]\d)$/.test(atTime)) {
    const [hour, minute] = atTime.split(':').map(Number);
    base.setHours(hour, minute, 0, 0);
  }
  return base;
};

export const syncCalendarEventReminderNotifications = async (language: 'tr' | 'en' = 'tr') => {
  const notificationSetup = await ensureCalendarNotificationsReady();
  const notifications = notificationSetup.notifications;
  if (!notifications || !notificationSetup.granted) return false;

  const storedEventsString = await getStorageItem(CUSTOM_EVENTS_KEY);
  const parsedEvents = storedEventsString ? (JSON.parse(storedEventsString) as CustomEvent[]) : [];
  const customEvents = parsedEvents.map(normalizeCustomEvent).filter((item) => item.title);

  try {
    const scheduled = await notifications.getAllScheduledNotificationsAsync();
    const staleIds = scheduled
      .map((item: any) => String(item?.identifier || ''))
      .filter((identifier) => identifier.startsWith(CALENDAR_EVENT_REMINDER_PREFIX));

    for (const staleId of staleIds) {
      try {
        await notifications.cancelScheduledNotificationAsync(staleId);
      } catch {
        // ignore stale cancel errors
      }
    }
  } catch (cleanupError) {
    console.log('Eski etkinlik hatırlatmaları temizlenemedi:', cleanupError);
  }

  const todayString = new Date().toISOString().slice(0, 10);
  const reminderWindowStart = addDaysToDateKey(todayString, -3);
  const reminderWindowEnd = addDaysToDateKey(todayString, 60);
  const nowMs = Date.now();

  for (const event of customEvents) {
    const eventNotificationsList = (event.notifications || []).filter((item) => {
      if ('offsetMinutes' in item) return Number.isFinite(item.offsetMinutes);
      return Number.isFinite(item.daysBefore) && typeof item.atTime === 'string';
    });
    if (!eventNotificationsList.length) continue;

    const spans = getEventOccurrenceSpansInWindow(event, reminderWindowStart, reminderWindowEnd, 800);
    for (let spanIndex = 0; spanIndex < spans.length; spanIndex += 1) {
      const span = spans[spanIndex];
      const eventStart = getEventStartDateTime(event, span.start);

      for (let notificationIndex = 0; notificationIndex < eventNotificationsList.length; notificationIndex += 1) {
        const notification = eventNotificationsList[notificationIndex];
        const triggerDate = isTimedNotification(notification)
          ? new Date(eventStart.getTime() + notification.offsetMinutes * 60 * 1000)
          : (() => {
            const allDayBase = getAllDayNotificationBaseDate(span.start, notification.atTime);
            return new Date(allDayBase.getTime() - (notification.daysBefore * 24 * 60 * 60 * 1000));
          })();

        if (triggerDate.getTime() <= nowMs) continue;

        const identifier = `${CALENDAR_EVENT_REMINDER_PREFIX}${event.id}-${span.start}-${notificationIndex}`;
        const bodyTime = event.allDay
          ? (language === 'en' ? 'All day' : 'Tüm gün')
          : event.time
            ? `${language === 'en' ? 'Time' : 'Saat'}: ${event.time}${event.endTime ? `-${event.endTime}` : ''}`
            : (language === 'en' ? 'Time not set' : 'Saat belirtilmedi');
        const bodyDate = formatShortCalendarDate(span.start, language);
        const body = `${event.title} • ${bodyDate} • ${bodyTime}`;

        try {
          await notifications.scheduleNotificationAsync({
            content: {
              title: language === 'en' ? '⏰ Event reminder' : '⏰ Etkinlik Hatırlatması',
              body,
              sound: 'default',
              ...(Platform.OS === 'android' && { channelId: CALENDAR_NOTIFICATION_CHANNEL_ID }),
            },
            identifier,
            trigger: {
              type: 'date',
              date: triggerDate,
            } as any,
          });
        } catch (eventReminderError) {
          console.error(`Etkinlik hatırlatması planlama hatası (${identifier}):`, eventReminderError);
        }
      }
    }
  }

  return true;
};
