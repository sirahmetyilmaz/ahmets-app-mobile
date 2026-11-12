import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { isRunningInExpoGo } from 'expo';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, Dimensions, Keyboard, LogBox, PanResponder, Platform, Text, View } from 'react-native';
import { DateData, LocaleConfig } from 'react-native-calendars';

import { AppIconButton } from '@/components/ui/AppIconButton';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { firebaseEnabled } from '@/firebaseConfig';
import { appendArchiveItems, createArchiveItem } from '@/utils/archive';
import { collapseBuiltInSpecialDaysForList, resolveBuiltInSpecialDayForSourceId, resolveBuiltInSpecialDaysForYears } from '@/utils/builtInSpecialDays';
import {
  addDaysToDateKey,
  buildMonthGridDateKeys,
  formatShortCalendarDate,
  getDayDifference,
  getEventOccurrenceSpansInWindow,
  getRawRecurrenceStartsThrough,
  getLocalDateString,
  isCustomEventActiveOnDate,
  normalizeCustomEvent,
  parseDateKey,
  parseTimeToMinutes
} from '@/utils/calendar/dateUtils';
import type {
  CalendarCollectionId,
  CalendarVisualMode,
  CustomEvent,
  CustomMarking,
  EventNotification,
  EventReminder,
  FixedAnnualEvent,
  ImportantDayMarking,
  ReminderUnit,
} from '@/utils/calendar/types';
import { dedupeManagedSpecialEvents } from '@/utils/calendar/dedupeSpecialEvents';
import { CALENDAR_COLLECTIONS, isCalendarCollectionId } from '@/utils/calendar/types';
import { transactManagedJsonValue } from '@/utils/cloudSync';
import { getStorageItem, setStorageItem, setStorageJson } from '@/utils/storage';
import { fetchWithWorkerAuth, GOOGLE_CALENDAR_API_URL } from '@/utils/workerApi';
// Türkçe Takvim Ayarları
LocaleConfig.locales['tr'] = {
  monthNames: ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'],
  monthNamesShort: ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'],
  dayNames: ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'],
  dayNamesShort: ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'],
  today: 'Bugün'
};
LocaleConfig.defaultLocale = 'tr';
LocaleConfig.locales['en'] = {
  monthNames: ['January','February','March','April','May','June','July','August','September','October','November','December'],
  monthNamesShort: ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],
  dayNames: ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'],
  dayNamesShort: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],
  today: 'Today'
};

// AsyncStorage Anahtarı
export const CUSTOM_EVENTS_KEY = '@TakvimScreen:customEvents';
export const FIXED_ANNUAL_EVENTS_KEY = '@TakvimScreen:fixedAnnualEvents';
export const SPECIAL_EVENTS_KEY = '@TakvimScreen:specialEvents';
export const BUILT_IN_SPECIAL_OVERRIDES_KEY = '@TakvimScreen:builtInSpecialOverrides';
export const SPECIAL_EVENTS_DEFAULT_MERGE_KEY = '@TakvimScreen:specialEventsDefaultMergeVersion';
export const SPECIAL_EVENTS_DEFAULT_MERGE_VERSION = '2026-08-10-dynamic-special-days';
export const NEW_DEFAULT_SPECIAL_SOURCE_IDS = new Set(['turkculuk-gunu']);

export const TURKISH_HOLIDAYS_CALENDAR_ID = 'tr.turkish#holiday@group.v.calendar.google.com';
export type NotificationsModule = typeof import('expo-notifications');

export const loadNotificationsModule = async (): Promise<NotificationsModule | null> => {
  if (isRunningInExpoGo()) return null;
  return import('expo-notifications');
};

export const staticImportantDays: Record<string, ImportantDayMarking> = {  // Örnek: '2024-12-25': { dots: [{ color: 'blue', selectedDotColor: 'white' }], marked: true, label: 'Özel Bir Gün' },
};

export const googleApiHolidayColor = 'purple';
export const fixedAnnualEventColor = '#FFC107';
export const customEventColor = '#007AFF';

export const formatCalendarDateInput = (isoDate: string) => {
  const [year, month, day] = isoDate.split('-');
  if (!year || !month || !day) return '';
  return `${day}.${month}.${year}`;
};

export const parseCalendarDateInput = (value: string) => {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{2})[./-](\d{2})[./-](\d{4})$/);
  if (!match) return null;
  const [, day, month, year] = match;
  const normalized = `${year}-${month}-${day}`;
  const parsed = parseDateKey(normalized);
  if (!parsed) return null;
  const sameDay = parsed.getDate() === Number(day);
  const sameMonth = parsed.getMonth() + 1 === Number(month);
  const sameYear = parsed.getFullYear() === Number(year);
  return sameDay && sameMonth && sameYear ? normalized : null;
};

export const formatHourMinuteInput = (value: string) => {
  const digits = value.replace(/[^\d]/g, '').slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
};

export const isValidHourMinute = (value: string) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(value);

export const parseEventTimeRange = (value?: string) => {
  if (!value) return null;
  const trimmed = value.trim();
  const match = trimmed.match(/^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  const [, startHour, startMinute, endHour, endMinute] = match;
  return {
    start: `${startHour}:${startMinute}`,
    end: `${endHour}:${endMinute}`,
  };
};

export const getDefaultEndTime = (start?: string) => {
  const fallback = '10:00';
  if (!start || !isValidHourMinute(start)) return fallback;
  const [hour, minute] = start.split(':').map(Number);
  const date = new Date(2000, 0, 1, hour, minute);
  date.setHours(date.getHours() + 1);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

export type RecurrencePreset = 'none' | 'daily' | 'weeklyCurrentDay' | 'monthlyFirstWeekday' | 'yearlyDate' | 'weekdays' | 'custom';
export type RecurrenceUnit = 'day' | 'week' | 'month' | 'year';
export type RecurrenceEndMode = 'never' | 'until' | 'count';
export type MonthlyRecurrenceMode = 'monthDay' | 'nthWeekday';
export type NotificationCustomTimedUnit = 'minute' | 'hour' | 'day' | 'week';
export type NotificationCustomAllDayUnit = 'day' | 'week';

export type ManagedSpecialEvent = {
  sourceId: string;
  title: string;
  date: string;
  endDate?: string;
  source: 'Özel Gün' | 'Hafta';
  updatedAt: number;
  usesBuiltInRule?: boolean;
};

export type EditableManagedSpecialEvent = {
  id: string;
  sourceId: string;
  date: string;
  endDate?: string;
  title: string;
  source: 'Özel Gün' | 'Hafta';
};

export const formatCalendarMonthDayInput = (isoDate: string) => {
  const [, month, day] = isoDate.split('-');
  if (!month || !day) return '';
  return `${day}.${month}`;
};

export const parseCalendarMonthDayInput = (value: string) => {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{2})[./-](\d{2})(?:[./-]\d{4})?$/);
  if (!match) return null;
  const [, day, month] = match;
  const parsed = new Date(`2024-${month}-${day}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  const sameDay = parsed.getDate() === Number(day);
  const sameMonth = parsed.getMonth() + 1 === Number(month);
  return sameDay && sameMonth ? { month, day, key: `${month}-${day}` } : null;
};

export const getAnnualSpecialDateForYear = (date: string, year: number) => {
  const [, month, day] = date.split('-');
  return `${year}-${month || '01'}-${day || '01'}`;
};

export const getAnnualBuiltInSpecialSourceId = (id: string, date: string) => {
  const yearToken = `-${date.slice(0, 4)}`;
  const yearIndex = id.indexOf(yearToken);
  return yearIndex >= 0 ? id.slice(0, yearIndex) : id;
};

export const buildDefaultManagedSpecialEvents = (): ManagedSpecialEvent[] => {
  const seedYear = new Date().getFullYear();
  return collapseBuiltInSpecialDaysForList(resolveBuiltInSpecialDaysForYears([seedYear])).map((event) => ({
    sourceId: getAnnualBuiltInSpecialSourceId(event.id, event.date),
    title: event.title,
    date: getAnnualSpecialDateForYear(event.date, 0),
    endDate: event.endDate ? getAnnualSpecialDateForYear(event.endDate, 0) : undefined,
    source: event.source,
    updatedAt: Date.now(),
    usesBuiltInRule: true,
  }));
};

export const upgradeManagedSpecialEventRules = (events: ManagedSpecialEvent[]): ManagedSpecialEvent[] => {
  const seedYear = new Date().getFullYear();
  // Drop duplicate copies left by older sync merges.
  return dedupeManagedSpecialEvents(events).map((event) => {
    if (typeof event.usesBuiltInRule === 'boolean') return event;
    const builtInEvent = resolveBuiltInSpecialDayForSourceId(event.sourceId, seedYear);
    if (!builtInEvent || builtInEvent.title !== event.title) return event;
    const expectedDate = getAnnualSpecialDateForYear(builtInEvent.date, 0);
    const expectedEndDate = builtInEvent.endDate ? getAnnualSpecialDateForYear(builtInEvent.endDate, 0) : undefined;
    if (event.date !== expectedDate || event.endDate !== expectedEndDate) return event;
    return { ...event, usesBuiltInRule: true };
  });
};

export const mergeNewDefaultManagedSpecialEvents = (events: ManagedSpecialEvent[]): ManagedSpecialEvent[] => {
  const nextEvents = [...events];
  const existingSourceIds = new Set(nextEvents.map((event) => event.sourceId));
  buildDefaultManagedSpecialEvents()
    .filter((event) => NEW_DEFAULT_SPECIAL_SOURCE_IDS.has(event.sourceId))
    .forEach((event) => {
      if (existingSourceIds.has(event.sourceId)) return;
      existingSourceIds.add(event.sourceId);
      nextEvents.push(event);
    });
  return nextEvents;
};

export const RECURRENCE_PRESET_OPTIONS: Array<{ value: RecurrencePreset; labelTr: string; labelEn: string }> = [
  { value: 'none', labelTr: 'Tekrarlanmaz', labelEn: 'Does not repeat' },
  { value: 'daily', labelTr: 'Her gün', labelEn: 'Every day' },
  { value: 'weeklyCurrentDay', labelTr: 'Her hafta seçilen gün', labelEn: 'Every selected weekday' },
  { value: 'monthlyFirstWeekday', labelTr: 'Her ayın ilk haftası', labelEn: 'Monthly, first weekday' },
  { value: 'yearlyDate', labelTr: 'Her yıl aynı tarih', labelEn: 'Yearly same date' },
  { value: 'weekdays', labelTr: 'Hafta içi her gün', labelEn: 'Every weekday' },
  { value: 'custom', labelTr: 'Özel...', labelEn: 'Custom...' },
];

export const CUSTOM_RECURRENCE_WEEKDAY_OPTIONS = [
  { code: 'MO', shortLabelTr: 'Pt', shortLabelEn: 'M', fullLabelTr: 'Pazartesi', fullLabelEn: 'Monday' },
  { code: 'TU', shortLabelTr: 'Sa', shortLabelEn: 'T', fullLabelTr: 'Salı', fullLabelEn: 'Tuesday' },
  { code: 'WE', shortLabelTr: 'Ça', shortLabelEn: 'W', fullLabelTr: 'Çarşamba', fullLabelEn: 'Wednesday' },
  { code: 'TH', shortLabelTr: 'Pe', shortLabelEn: 'T', fullLabelTr: 'Perşembe', fullLabelEn: 'Thursday' },
  { code: 'FR', shortLabelTr: 'Cu', shortLabelEn: 'F', fullLabelTr: 'Cuma', fullLabelEn: 'Friday' },
  { code: 'SA', shortLabelTr: 'Ct', shortLabelEn: 'S', fullLabelTr: 'Cumartesi', fullLabelEn: 'Saturday' },
  { code: 'SU', shortLabelTr: 'Pz', shortLabelEn: 'S', fullLabelTr: 'Pazar', fullLabelEn: 'Sunday' },
] as const;

export const DEFAULT_TIMED_NOTIFICATION: Extract<EventNotification, { offsetMinutes: number }> = { type: 'notification', offsetMinutes: -10 };
export const DEFAULT_ALL_DAY_NOTIFICATION: Extract<EventNotification, { daysBefore: number; atTime: string }> = { type: 'notification', daysBefore: 1, atTime: '17:00' };
export const UNTITLED_EVENT_LABEL = 'Başlıksız';

export const getCalendarWeekdayLabel = (dateKey: string, language: 'tr' | 'en') => {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return '';
  return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'tr-TR', { weekday: 'long' }).format(parsed);
};

export const getRRuleWeekdayCode = (dateKey: string) => {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return 'MO';
  const codes = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
  return codes[parsed.getDay()] || 'MO';
};

export const sortRecurrenceWeekdays = (weekdayCodes: string[]) =>
  CUSTOM_RECURRENCE_WEEKDAY_OPTIONS.map((option) => option.code).filter((code) => weekdayCodes.includes(code));

export const getMonthlyWeekOrderLabel = (weekOrder: number, language: 'tr' | 'en') => {
  if (language === 'en') {
    if (weekOrder === 1) return 'first';
    if (weekOrder === 2) return 'second';
    if (weekOrder === 3) return 'third';
    if (weekOrder === 4) return 'fourth';
    return 'fifth';
  }
  if (weekOrder === 1) return 'ilk';
  if (weekOrder === 2) return 'ikinci';
  if (weekOrder === 3) return 'üçüncü';
  if (weekOrder === 4) return 'dördüncü';
  return 'beşinci';
};

export const getNthWeekdayOfMonth = (dateKey: string) => {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return 1;
  return Math.ceil(parsed.getDate() / 7);
};

export const buildRRuleString = (json: NonNullable<NonNullable<CustomEvent['recurrence']>['json']>) => {
  const parts = [`FREQ=${json.freq}`];
  if (json.interval && json.interval > 1) parts.push(`INTERVAL=${json.interval}`);
  if (json.byDay?.length) parts.push(`BYDAY=${json.byDay.join(',')}`);
  if (typeof json.bySetPos === 'number') parts.push(`BYSETPOS=${json.bySetPos}`);
  if (typeof json.byMonth === 'number') parts.push(`BYMONTH=${json.byMonth}`);
  if (typeof json.byMonthDay === 'number') parts.push(`BYMONTHDAY=${json.byMonthDay}`);
  if (json.until) parts.push(`UNTIL=${json.until}`);
  if (typeof json.count === 'number') parts.push(`COUNT=${json.count}`);
  return `RRULE:${parts.join(';')}`;
};

export const isTimedNotification = (notification: EventNotification): notification is Extract<EventNotification, { offsetMinutes: number }> =>
  typeof (notification as { offsetMinutes?: number }).offsetMinutes === 'number';

export const isAllDayNotification = (notification: EventNotification): notification is Extract<EventNotification, { daysBefore: number; atTime: string }> =>
  typeof (notification as { daysBefore?: number }).daysBefore === 'number' && typeof (notification as { atTime?: string }).atTime === 'string';

export const buildTimedNotificationFromUnit = (amount: number, unit: NotificationCustomTimedUnit): EventNotification => {
  const multiplier = unit === 'minute' ? 1 : unit === 'hour' ? 60 : unit === 'day' ? 1440 : 10080;
  return { type: 'notification', offsetMinutes: -Math.max(0, amount) * multiplier };
};

export const buildAllDayNotificationFromUnit = (amount: number, unit: NotificationCustomAllDayUnit, atTime: string): EventNotification => {
  // "9" or "25:00" can't be scheduled: never store it, fall back to 09:00 (same rule as the web app).
  const formattedTime = formatHourMinuteInput(atTime);
  return {
    type: 'notification',
    daysBefore: Math.max(0, amount) * (unit === 'week' ? 7 : 1),
    atTime: isValidHourMinute(formattedTime) ? formattedTime : '09:00',
  };
};

export const getTimedNotificationPresetValue = (notification: EventNotification) => {
  if (!isTimedNotification(notification)) return '10m';
  if (notification.offsetMinutes === 0) return 'at-start';
  if (notification.offsetMinutes === -5) return '5m';
  if (notification.offsetMinutes === -10) return '10m';
  if (notification.offsetMinutes === -15) return '15m';
  if (notification.offsetMinutes === -30) return '30m';
  if (notification.offsetMinutes === -60) return '1h';
  if (notification.offsetMinutes === -1440) return '1d';
  return 'custom';
};

export const getAllDayNotificationPresetValue = (notification: EventNotification) => {
  if (!isAllDayNotification(notification)) return 'same-day-09';
  if (notification.daysBefore === 0 && notification.atTime === '09:00') return 'same-day-09';
  if (notification.daysBefore === 1 && notification.atTime === '17:00') return '1-day-17';
  if (notification.daysBefore === 1 && notification.atTime === '09:00') return '1-day-09';
  if (notification.daysBefore === 7 && notification.atTime === '09:00') return '1-week-09';
  return 'custom';
};

export const buildTimedNotificationPreset = (value: string): EventNotification => {
  if (value === 'at-start') return { type: 'notification', offsetMinutes: 0 };
  if (value === '5m') return { type: 'notification', offsetMinutes: -5 };
  if (value === '10m') return { type: 'notification', offsetMinutes: -10 };
  if (value === '15m') return { type: 'notification', offsetMinutes: -15 };
  if (value === '30m') return { type: 'notification', offsetMinutes: -30 };
  if (value === '1h') return { type: 'notification', offsetMinutes: -60 };
  if (value === '1d') return { type: 'notification', offsetMinutes: -1440 };
  return DEFAULT_TIMED_NOTIFICATION;
};

export const buildAllDayNotificationPreset = (value: string): EventNotification => {
  if (value === 'same-day-09') return { type: 'notification', daysBefore: 0, atTime: '09:00' };
  if (value === '1-day-17') return { type: 'notification', daysBefore: 1, atTime: '17:00' };
  if (value === '1-day-09') return { type: 'notification', daysBefore: 1, atTime: '09:00' };
  if (value === '1-week-09') return { type: 'notification', daysBefore: 7, atTime: '09:00' };
  return DEFAULT_ALL_DAY_NOTIFICATION;
};

export const convertNotificationToAllDay = (notification: EventNotification): EventNotification => {
  if (isAllDayNotification(notification)) return notification;
  if (notification.offsetMinutes <= -10080) return { type: 'notification', daysBefore: 7, atTime: '09:00' };
  if (notification.offsetMinutes <= -1440) return { type: 'notification', daysBefore: 1, atTime: '09:00' };
  if (notification.offsetMinutes <= -60) return { type: 'notification', daysBefore: 1, atTime: '17:00' };
  return { type: 'notification', daysBefore: 0, atTime: '09:00' };
};

export const convertNotificationToTimed = (notification: EventNotification): EventNotification => {
  if (isTimedNotification(notification)) return notification;
  return DEFAULT_TIMED_NOTIFICATION;
};

export type RecurringSeriesActionMode = 'edit' | 'delete';
export type RecurringSeriesActionScope = 'single' | 'following' | 'all';

export const uniqSortedIsoDates = (dates: string[]) => Array.from(new Set(dates)).sort((a, b) => a.localeCompare(b));

/** End date of an occurrence: recurring events keep their per-occurrence span (endDate - date). */
export const getOccurrenceEndDate = (event: CustomEvent, occurrenceDate: string) => {
  if (!event.endDate || event.endDate <= event.date) return undefined;
  const spanDays = getDayDifference(event.date, event.endDate);
  return spanDays > 0 ? addDaysToDateKey(occurrenceDate, spanDays) : undefined;
};

export const buildDetachedOccurrenceEvent = (event: CustomEvent, occurrenceDate: string): CustomEvent => ({
  ...event,
  id: `event-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  date: occurrenceDate,
  endDate: getOccurrenceEndDate(event, occurrenceDate),
  recurrence: undefined,
});

export const buildRecurrenceWithExdates = (
  startDate: string,
  recurrenceJson: NonNullable<NonNullable<CustomEvent['recurrence']>['json']>,
  exdates: string[]
) => normalizeCustomEvent({
  id: 'recurrence-template',
  date: startDate,
  title: 'recurrence-template',
  recurrence: {
    json: recurrenceJson,
    exdates: exdates.length ? uniqSortedIsoDates(exdates) : undefined,
  },
} as CustomEvent).recurrence;

export const getFiniteRecurringOccurrenceDates = (event: CustomEvent) =>
  getEventOccurrenceSpansInWindow(event, event.date, addDaysToDateKey(event.date, 3650), 5000).map((span) => span.start);

/**
 * COUNT counts rule occurrences before EXDATE removal (RFC 5545), so splits must count raw
 * occurrences; otherwise every exdate would silently drop one occurrence from the series.
 */
const getRawCountedOccurrenceDates = (event: CustomEvent) => {
  const count = event.recurrence?.json?.count;
  if (typeof count !== 'number' || count <= 0) return [];
  return getRawRecurrenceStartsThrough(event, addDaysToDateKey(event.date, 36600), Math.min(5000, count));
};

export const buildSeriesBeforeRecurrence = (event: CustomEvent, splitDate: string) => {
  if (!event.recurrence?.json || splitDate <= event.date) return null;
  const previousDate = addDaysToDateKey(splitDate, -1);
  const previousExdates = (event.recurrence.exdates || event.recurrence.exceptions || []).filter((date) => date <= previousDate);

  if (typeof event.recurrence.json.count === 'number') {
    const beforeCount = getRawCountedOccurrenceDates(event).filter((date) => date < splitDate).length;
    if (beforeCount <= 0) return null;
    const nextJson = { ...event.recurrence.json, count: beforeCount };
    delete nextJson.until;
    return buildRecurrenceWithExdates(event.date, nextJson, previousExdates);
  }

  const nextJson = { ...event.recurrence.json, until: `${previousDate.replaceAll('-', '')}T235900Z` };
  delete nextJson.count;
  return buildRecurrenceWithExdates(event.date, nextJson, previousExdates);
};

export const buildSeriesFollowingRecurrence = (event: CustomEvent, splitDate: string) => {
  if (!event.recurrence?.json) return null;
  const nextExdates = (event.recurrence.exdates || event.recurrence.exceptions || []).filter((date) => date >= splitDate);

  if (typeof event.recurrence.json.count === 'number') {
    const remainingCount = getRawCountedOccurrenceDates(event).filter((date) => date >= splitDate).length;
    if (remainingCount <= 0) return null;
    const nextJson = { ...event.recurrence.json, count: remainingCount };
    delete nextJson.until;
    return buildRecurrenceWithExdates(splitDate, nextJson, nextExdates);
  }

  return buildRecurrenceWithExdates(splitDate, { ...event.recurrence.json }, nextExdates);
};

export type DisplayEvent = {
  id: string;
  date: string;
  title: string;
  type: 'official' | 'custom' | 'fixedAnnual' | 'builtInSpecial';
  time?: string;
  description?: string;
  allDay?: boolean;
  endDate?: string;
  endTime?: string;
  originalMonth?: string;
  originalDay?: string;
  annualType?: 'birthday' | 'myBirthday' | 'other';
  source?: string;
  reminders?: EventReminder[];
  notifications?: EventNotification[];
  recurrence?: CustomEvent['recurrence'];
  collectionId?: CalendarCollectionId;
  isImportant?: boolean;
};
