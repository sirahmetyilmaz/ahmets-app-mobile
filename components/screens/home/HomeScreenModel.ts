import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { isRunningInExpoGo } from 'expo';
import * as Location from 'expo-location';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import DateTimePickerModal from "react-native-modal-datetime-picker";

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { appendArchiveItems, createArchiveItem } from '@/utils/archive';
import { collapseBuiltInSpecialDaysForList, resolveBuiltInSpecialDayForSourceId, resolveBuiltInSpecialDaysForYears } from '@/utils/builtInSpecialDays';
import { getEventOccurrenceSpansInWindow, normalizeCustomEvent } from '@/utils/calendar/dateUtils';
import { CALENDAR_COLLECTIONS, isCalendarCollectionId, type CalendarCollectionId, type CustomEvent } from '@/utils/calendar/types';
import { getStorageItem, setStorageItem, setStorageJson } from '@/utils/storage';
import { fetchWithWorkerAuth, GOOGLE_CALENDAR_API_URL, WEATHER_API_URL as WORKER_WEATHER_API_URL } from '@/utils/workerApi';
// AsyncStorage Anahtarları
export const GOAL_KEY = '@HomeScreen:goal';
export const WEEKLY_CHECKLIST_KEY = '@HomeScreen:weeklyChecklist';
export const CHECKLIST_EXPANDED_KEY = '@HomeScreen:checklistExpanded';
export const COUNTDOWNS_ARRAY_KEY = '@HomeScreen:countdownsArray';
export const CUSTOM_EVENTS_KEY = '@TakvimScreen:customEvents';
export const FIXED_ANNUAL_EVENTS_KEY = '@TakvimScreen:fixedAnnualEvents';
export const SPECIAL_EVENTS_KEY = '@TakvimScreen:specialEvents';
export const BUILT_IN_SPECIAL_OVERRIDES_KEY = '@TakvimScreen:builtInSpecialOverrides';
export const SPECIAL_EVENTS_DEFAULT_MERGE_KEY = '@TakvimScreen:specialEventsDefaultMergeVersion';
export const SPECIAL_EVENTS_DEFAULT_MERGE_VERSION = '2026-08-10-dynamic-special-days';
export const NEW_DEFAULT_SPECIAL_SOURCE_IDS = new Set(['turkculuk-gunu']);
export const HOME_USER_NAME_KEY = '@HomeScreen:userName';

export interface CountdownItem {
  id: string;
  title: string;
  targetDate: Date;
  remainingTimeText?: string;
}

export interface GoalItem {
  id: string;
  text: string;
  isPinned: boolean;
  createdAt: number; // Eklenme zamanı sıralama için
}

export interface WeeklyChecklistItem {
  id: string;
  text: string;
  done: boolean;
  category?: string;
  note?: string;
  focusToday?: boolean;
  durationMinutes?: number | null;
  createdAt?: number;
  completedAt?: number;
  deferredUntil?: number;
  dateOverrideOriginalCreatedAt?: number;
  dateOverrideMode?: 'today' | 'tomorrow';
  restorePendingIndex?: number;
  migratedFromGoalId?: string;
}

export interface FixedAnnualEvent {
  id: string;
  month: string; // "01" - "12"
  day: string;   // "01" - "31"
  title: string;
  type?: 'birthday' | 'myBirthday' | 'other'; // Tipi ekledik
}

export interface UpcomingMonthlyEvent {
  id: string;
  date: string;
  endDate?: string;
  title: string;
  source: string;
  collectionId?: CalendarCollectionId;
  recurring?: boolean;
}

export type UpcomingEventFilter = 'Hepsi' | string;

export const UPCOMING_FILTER_ORDER: UpcomingEventFilter[] = ['Hepsi', 'Kişisel', 'Google', 'Özel Gün', 'Hafta'];

export interface TodaySpecialEvent {
  id: string;
  date: string;
  title: string;
}

export type ManagedSpecialEvent = {
  sourceId: string;
  title: string;
  date: string;
  endDate?: string;
  source: 'Özel Gün' | 'Hafta';
  updatedAt: number;
  usesBuiltInRule?: boolean;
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
  return events.map((event) => {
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

export const loadManagedSpecialEventsFromStorage = async () => {
  try {
    const shouldMergeNewDefaults = await getStorageItem(SPECIAL_EVENTS_DEFAULT_MERGE_KEY) !== SPECIAL_EVENTS_DEFAULT_MERGE_VERSION;
    const stored = await getStorageItem(SPECIAL_EVENTS_KEY);
    if (stored !== null) {
      const parsed = JSON.parse(stored);
      const storedEvents = Array.isArray(parsed) ? parsed as ManagedSpecialEvent[] : [];
      const events = upgradeManagedSpecialEventRules(storedEvents);
      if (!shouldMergeNewDefaults) {
        if (JSON.stringify(events) !== JSON.stringify(storedEvents)) {
          await setStorageJson(SPECIAL_EVENTS_KEY, events);
        }
        return events;
      }
      const mergedEvents = mergeNewDefaultManagedSpecialEvents(events);
      await setStorageJson(SPECIAL_EVENTS_KEY, mergedEvents);
      await setStorageItem(SPECIAL_EVENTS_DEFAULT_MERGE_KEY, SPECIAL_EVENTS_DEFAULT_MERGE_VERSION);
      return mergedEvents;
    }
    const legacy = await getStorageItem(BUILT_IN_SPECIAL_OVERRIDES_KEY);
    if (legacy) {
      const parsedLegacy = JSON.parse(legacy);
      const events = Array.isArray(parsedLegacy)
        ? upgradeManagedSpecialEventRules(parsedLegacy as ManagedSpecialEvent[])
        : buildDefaultManagedSpecialEvents();
      if (!shouldMergeNewDefaults) return events;
      const mergedEvents = mergeNewDefaultManagedSpecialEvents(events);
      await setStorageJson(SPECIAL_EVENTS_KEY, mergedEvents);
      await setStorageItem(SPECIAL_EVENTS_DEFAULT_MERGE_KEY, SPECIAL_EVENTS_DEFAULT_MERGE_VERSION);
      return mergedEvents;
    }
  } catch {
    // Fall back to the seeded list if the managed list is malformed.
  }
  return buildDefaultManagedSpecialEvents();
};

export const expandManagedSpecialEventsForYears = (events: ManagedSpecialEvent[], years: number[]) =>
  events.flatMap((event) => years.map((year) => {
    const builtInEvent = event.usesBuiltInRule ? resolveBuiltInSpecialDayForSourceId(event.sourceId, year) : null;
    return {
      id: `special-${event.sourceId}-${year}`,
      date: builtInEvent?.date || getAnnualSpecialDateForYear(event.date, year),
      endDate: builtInEvent?.endDate || (event.endDate ? getAnnualSpecialDateForYear(event.endDate, year) : undefined),
      title: event.title,
      source: event.source,
    };
  }));

export const TURKISH_HOLIDAYS_CALENDAR_ID_INDEX = 'tr.turkish#holiday@group.v.calendar.google.com';
export type NotificationsModule = typeof import('expo-notifications');

export const loadNotificationsModule = async (): Promise<NotificationsModule | null> => {
  if (isRunningInExpoGo()) return null;
  return import('expo-notifications');
};

export interface HourlyForecastItem {
  dt: number;
  time: string;
  temp: string;
  description: string;
  icon: string;
  feelsLike: number;
  windSpeed: number;
  humidity: number;
  rainProbability: number;
  outfitSuggestion: string;
}

export interface WeatherData {
  city: string;
  current: {
    temp: string;
    description: string;
    icon: string;
    feelsLike: number;
    windSpeed: number;
    humidity: number;
    rainProbability: number;
  } | null;
  hourly: HourlyForecastItem[];
}

export const weatherCodeToDescription = (code: number) => {
  if ([0].includes(code)) return 'Açık';
  if ([1, 2, 3].includes(code)) return 'Parçalı bulutlu';
  if ([45, 48].includes(code)) return 'Sisli';
  if ([51, 53, 55, 56, 57].includes(code)) return 'Çisenti';
  if ([61, 63, 65, 66, 67].includes(code)) return 'Yağmurlu';
  if ([71, 73, 75, 77].includes(code)) return 'Karlı';
  if ([80, 81, 82].includes(code)) return 'Sağanak';
  if ([95, 96, 99].includes(code)) return 'Fırtına';
  return 'Bulutlu';
};

export const weatherCodeToIcon = (code: number) => {
  if ([0].includes(code)) return '01d';
  if ([1, 2].includes(code)) return '02d';
  if ([3].includes(code)) return '03d';
  if ([45, 48].includes(code)) return '50d';
  if ([61, 63, 65, 80, 81, 82].includes(code)) return '10d';
  if ([71, 73, 75, 77].includes(code)) return '13d';
  if ([95, 96, 99].includes(code)) return '11d';
  return '04d';
};


export const BIRTHDAY_KEY = '@Settings:birthday';

export const formatDateTime = (timestamp?: number) => {
  if (!timestamp) return 'Oluşturulma tarihi bilinmiyor';
  return new Date(timestamp).toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const normalizeChecklistCategory = (value?: string | null) => {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ');
};

export const normalizeChecklistDurationMinutes = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const normalized = Math.round(value);
  return normalized > 0 ? normalized : null;
};

export const normalizeChecklistNote = (value: unknown) => {
  if (typeof value !== 'string') return '';
  return value.trim();
};

export const CHECKLIST_DURATION_PRESETS = [
  { id: '1-day', labelTr: '1 gün', labelEn: '1 day', minutes: 24 * 60 },
  { id: '2-day', labelTr: '2 gün', labelEn: '2 days', minutes: 2 * 24 * 60 },
  { id: '3-day', labelTr: '3 gün', labelEn: '3 days', minutes: 3 * 24 * 60 },
  { id: '1-week', labelTr: '1 hafta', labelEn: '1 week', minutes: 7 * 24 * 60 },
  { id: '2-week', labelTr: '2 hafta', labelEn: '2 weeks', minutes: 14 * 24 * 60 },
  { id: '1-month', labelTr: '1 ay', labelEn: '1 month', minutes: 30 * 24 * 60 },
] as const;

export const getChecklistDurationPresetMinutes = (presetId?: string | null) =>
  CHECKLIST_DURATION_PRESETS.find((preset) => preset.id === presetId)?.minutes ?? null;

export const getChecklistDurationPresetId = (durationMinutes?: number | null) =>
  CHECKLIST_DURATION_PRESETS.find((preset) => preset.minutes === durationMinutes)?.id ?? '';

export const formatChecklistDuration = (durationMinutes?: number | null) => {
  if (!durationMinutes || durationMinutes <= 0) return '';
  const preset = CHECKLIST_DURATION_PRESETS.find((item) => item.minutes === durationMinutes);
  if (preset) return preset.labelTr;
  const days = Math.floor(durationMinutes / (24 * 60));
  if (days > 0) return `${days} gün`;
  const hours = Math.floor(durationMinutes / 60);
  if (hours > 0) return `${hours} saat`;
  return `${durationMinutes} dk`;
};

export const formatChecklistRemainingTime = (item: WeeklyChecklistItem, language: 'tr' | 'en') => {
  if (!item.durationMinutes || !item.createdAt) return '';
  const dueAt = item.createdAt + item.durationMinutes * 60 * 1000;
  const diff = dueAt - Date.now();
  const absMinutes = Math.max(1, Math.ceil(Math.abs(diff) / (60 * 1000)));
  const dayMinutes = 24 * 60;
  const weekMinutes = 7 * dayMinutes;
  const monthMinutes = 30 * dayMinutes;
  const hourMinutes = 60;
  const units = language === 'en'
    ? [
        { size: monthMinutes, singular: 'month', plural: 'months' },
        { size: weekMinutes, singular: 'week', plural: 'weeks' },
        { size: dayMinutes, singular: 'day', plural: 'days' },
        { size: hourMinutes, singular: 'hour', plural: 'hours' },
        { size: 1, singular: 'minute', plural: 'minutes' },
      ]
    : [
        { size: monthMinutes, singular: 'ay', plural: 'ay' },
        { size: weekMinutes, singular: 'hafta', plural: 'hafta' },
        { size: dayMinutes, singular: 'gün', plural: 'gün' },
        { size: hourMinutes, singular: 'saat', plural: 'saat' },
        { size: 1, singular: 'dk', plural: 'dk' },
      ];

  let remaining = absMinutes;
  const parts: string[] = [];
  for (const unit of units) {
    if (remaining < unit.size) continue;
    const value = Math.floor(remaining / unit.size);
    remaining -= value * unit.size;
    parts.push(`${value} ${value === 1 ? unit.singular : unit.plural}`);
    if (parts.length === 3) break;
  }

  const label = parts.join(' ') || `1 ${language === 'en' ? 'minute' : 'dk'}`;

  if (diff >= 0) {
    return language === 'en' ? `${label} left` : `${label} kaldı`;
  }
  return language === 'en' ? `${label} overdue` : `${label} gecikti`;
};

export const CHECKLIST_CATEGORY_TONES = [
  { backgroundColor: '#1D324D', borderColor: '#5A92D6', textColor: '#E4F0FF', activeBackgroundColor: '#21446D', activeBorderColor: '#84B9FF' },
  { backgroundColor: '#243924', borderColor: '#58A56A', textColor: '#DBFBE3', activeBackgroundColor: '#2C5031', activeBorderColor: '#7BD68F' },
  { backgroundColor: '#463221', borderColor: '#C8944D', textColor: '#FFEAD2', activeBackgroundColor: '#5B4129', activeBorderColor: '#F2B76B' },
  { backgroundColor: '#3F263F', borderColor: '#B777C6', textColor: '#F9E1FF', activeBackgroundColor: '#55305C', activeBorderColor: '#D99AE8' },
  { backgroundColor: '#2D3446', borderColor: '#7F94C7', textColor: '#E3EBFF', activeBackgroundColor: '#37415B', activeBorderColor: '#A1B5F2' },
  { backgroundColor: '#3C2828', borderColor: '#CA7272', textColor: '#FFE1E1', activeBackgroundColor: '#553232', activeBorderColor: '#F29A9A' },
] as const;

export const getChecklistCategoryTone = (category?: string) => {
  const normalized = normalizeChecklistCategory(category);
  if (!normalized) return CHECKLIST_CATEGORY_TONES[0];
  const hash = Array.from(normalized).reduce((total, char) => total + char.charCodeAt(0), 0);
  return CHECKLIST_CATEGORY_TONES[hash % CHECKLIST_CATEGORY_TONES.length];
};

export const getTomorrowStart = (timestamp = Date.now()) => {
  const tomorrow = new Date(timestamp);
  tomorrow.setHours(0, 0, 0, 0);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return tomorrow.getTime();
};

export const getDayEnd = (mode: 'today' | 'tomorrow', timestamp = Date.now()) => {
  const date = new Date(timestamp);
  date.setHours(23, 59, 59, 999);
  if (mode === 'tomorrow') {
    date.setDate(date.getDate() + 1);
  }
  return date.getTime();
};

export const isChecklistItemDeferred = (item: WeeklyChecklistItem, now = Date.now()) =>
  !item.done && (item.dateOverrideMode === 'tomorrow' || (typeof item.deferredUntil === 'number' && item.deferredUntil > now));

export const clearChecklistDateOverride = (item: WeeklyChecklistItem): WeeklyChecklistItem => ({
  ...item,
  createdAt: typeof item.dateOverrideOriginalCreatedAt === 'number' ? item.dateOverrideOriginalCreatedAt : item.createdAt,
  deferredUntil: undefined,
  dateOverrideOriginalCreatedAt: undefined,
  dateOverrideMode: undefined,
  focusToday: false,
});

export const applyChecklistDateOverride = (item: WeeklyChecklistItem, mode: 'today' | 'tomorrow', now = Date.now()): WeeklyChecklistItem => {
  const dueAt = getDayEnd(mode, now);
  const durationMs = (item.durationMinutes || 0) * 60 * 1000;
  return {
    ...item,
    createdAt: dueAt - durationMs,
    deferredUntil: mode === 'tomorrow' ? getTomorrowStart(now) : undefined,
    dateOverrideOriginalCreatedAt: typeof item.dateOverrideOriginalCreatedAt === 'number' ? item.dateOverrideOriginalCreatedAt : item.createdAt,
    dateOverrideMode: mode,
    focusToday: mode === 'today',
  };
};

export const formatChecklistHistoryTime = (timestamp: number, language: 'tr' | 'en') => {
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  return new Date(timestamp).toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const normalizeGoalItem = (goal: unknown, index: number): GoalItem | null => {
  if (typeof goal === 'string') {
    const text = goal.trim();
    if (!text) return null;
    return {
      id: `goal-migrated-${index}-${text}`,
      text,
      isPinned: false,
      createdAt: Date.now() - index * 1000,
    };
  }
  const typed = goal as Partial<GoalItem> | null;
  if (!typed || typeof typed.text !== 'string' || !typed.text.trim()) return null;
  return {
    id: String(typed.id || `goal-${index}-${typed.text.trim()}`),
    text: typed.text.trim(),
    isPinned: Boolean(typed.isPinned),
    createdAt: typeof typed.createdAt === 'number' ? typed.createdAt : Date.now() - index * 1000,
  };
};

export const normalizeChecklistItem = (item: Partial<WeeklyChecklistItem> | null | undefined, index: number): WeeklyChecklistItem | null => {
  if (typeof item?.text !== 'string' || !item.text.trim()) return null;
  return {
    id: String(item.id || `checklist-${index}-${item.text.trim()}`),
    text: item.text.trim(),
    done: Boolean(item.done),
    category: normalizeChecklistCategory(item.category),
    note: normalizeChecklistNote(item.note),
    focusToday: Boolean(item.focusToday),
    durationMinutes: normalizeChecklistDurationMinutes(item.durationMinutes),
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now() - index * 1000,
    completedAt: typeof item.completedAt === 'number' ? item.completedAt : undefined,
    deferredUntil: typeof item.deferredUntil === 'number' ? item.deferredUntil : undefined,
    dateOverrideOriginalCreatedAt: typeof item.dateOverrideOriginalCreatedAt === 'number' ? item.dateOverrideOriginalCreatedAt : undefined,
    dateOverrideMode: item.dateOverrideMode === 'today' || item.dateOverrideMode === 'tomorrow' ? item.dateOverrideMode : undefined,
    restorePendingIndex: typeof item.restorePendingIndex === 'number' ? item.restorePendingIndex : undefined,
    migratedFromGoalId: typeof item.migratedFromGoalId === 'string' ? item.migratedFromGoalId : undefined,
  };
};

export const sortChecklistByCompletion = (items: WeeklyChecklistItem[]) => items
  .map((item, index) => ({ item, index }))
  .sort((left, right) => {
    if (left.item.done === right.item.done) return left.index - right.index;
    return left.item.done ? 1 : -1;
  })
  .map(({ item }) => item);

export const toggleChecklistItemWithRestore = (items: WeeklyChecklistItem[], id: string) => {
  const currentIndex = items.findIndex((item) => item.id === id);
  if (currentIndex < 0) return items;
  const currentItem = items[currentIndex];

  if (!currentItem.done) {
    const next = [...items];
    next[currentIndex] = {
      ...currentItem,
      done: true,
      completedAt: Date.now(),
      restorePendingIndex: currentIndex,
    };
    return sortChecklistByCompletion(next);
  }

  const restoredItem: WeeklyChecklistItem = {
    ...currentItem,
    done: false,
    completedAt: undefined,
    restorePendingIndex: undefined,
  };
  const remaining = items.filter((item) => item.id !== id);
  const pending = remaining.filter((item) => !item.done);
  const completed = remaining.filter((item) => item.done);
  const restoreIndex = typeof currentItem.restorePendingIndex === 'number' ? currentItem.restorePendingIndex : pending.length;
  const boundedIndex = Math.max(0, Math.min(restoreIndex, pending.length));
  const nextPending = [...pending];
  nextPending.splice(boundedIndex, 0, restoredItem);
  return [...nextPending, ...completed];
};

export const mergeGoalsIntoChecklist = (checklist: WeeklyChecklistItem[], goals: GoalItem[]) => {
  if (goals.length === 0) return checklist;
  const existingIds = new Set(checklist.map((item) => item.id));
  return [
    ...checklist,
    ...goals
      .map((goal) => ({
        id: `goal-migrated-${goal.id}`,
        text: goal.text.trim(),
        done: false,
        category: '',
        note: '',
        focusToday: false,
        durationMinutes: null,
        createdAt: goal.createdAt,
        migratedFromGoalId: goal.id,
      }))
      .filter((item) => item.text && !existingIds.has(item.id)),
  ];
};

export const isChecklistItemOverdue = (item: WeeklyChecklistItem, now = Date.now()) => {
  if (item.done) return false;
  if (!item.durationMinutes || !item.createdAt) return false;
  return item.createdAt + item.durationMinutes * 60 * 1000 < now;
};

export const getSeasonInfo = (language: 'tr' | 'en', date = new Date()) => {
  const month = date.getMonth() + 1;
  if (month === 12 || month <= 2) return { season: language === 'en' ? 'Winter' : 'Kış', icon: 'snow-outline' as const };
  if (month >= 3 && month <= 5) return { season: language === 'en' ? 'Spring' : 'İlkbahar', icon: 'leaf-outline' as const };
  if (month >= 6 && month <= 8) return { season: language === 'en' ? 'Summer' : 'Yaz', icon: 'sunny-outline' as const };
  return { season: language === 'en' ? 'Autumn' : 'Sonbahar', icon: 'partly-sunny-outline' as const };
};

export const getUpcomingCollectionLabel = (collectionId: CalendarCollectionId, language: 'tr' | 'en') => {
  const found = CALENDAR_COLLECTIONS.find((item) => item.id === collectionId) || CALENDAR_COLLECTIONS[0];
  return language === 'en' ? found.labelEn : found.labelTr;
};

export const getUpcomingCollectionColors = (collectionId: CalendarCollectionId) => {
  const color = CALENDAR_COLLECTIONS.find((item) => item.id === collectionId)?.color || '#3B82F6';
  return {
    borderColor: `${color}66`,
    backgroundColor: `${color}1A`,
    textColor: color,
  };
};

export const formatEventDateLabel = (startDate: string, language: 'tr' | 'en', endDate?: string) => {
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  const start = new Date(`${startDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return startDate;

  if (!endDate || endDate === startDate) {
    return start.toLocaleDateString(locale, { day: 'numeric', month: 'long' });
  }

  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(end.getTime())) {
    return start.toLocaleDateString(locale, { day: 'numeric', month: 'long' });
  }

  if (start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth()) {
    return `${start.getDate()}-${end.getDate()} ${end.toLocaleDateString(locale, { month: 'long' })}`;
  }

  return `${start.toLocaleDateString(locale, { day: 'numeric', month: 'long' })} - ${end.toLocaleDateString(locale, { day: 'numeric', month: 'long' })}`;
};

export const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

export const addDays = (date: Date, days: number) => {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
};

export const getDayDifference = (fromDateKey: string, toDateKey: string) => {
  const from = new Date(`${fromDateKey}T00:00:00`);
  const to = new Date(`${toDateKey}T00:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  return Math.round((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
};

export const getUpcomingWindowLabel = (todayKey: string, eventDateKey: string, language: 'tr' | 'en') => {
  const diff = getDayDifference(todayKey, eventDateKey);
  if (diff === null) return language === 'en' ? 'Upcoming' : 'Yakında';
  if (diff <= 7) return language === 'en' ? 'This week' : 'Bu hafta';
  if (diff <= 14) return language === 'en' ? 'Next week' : 'Gelecek hafta';
  if (diff <= 21) return language === 'en' ? 'In 2-3 weeks' : '2-3 hafta içinde';
  return language === 'en' ? 'Later this month' : 'Ay bitmeden';
};

export const getUpcomingSourceLabel = (source: UpcomingMonthlyEvent['source'], language: 'tr' | 'en') => {
  if (source === 'Google') return 'Google';
  if (source === 'Kişisel') return language === 'en' ? 'Personal' : 'Kişisel';
  if (source === 'Özel Gün') return language === 'en' ? 'Special Day' : 'Özel Gün';
  return source;
};

export const getUpcomingFilterLabel = (filter: UpcomingEventFilter, language: 'tr' | 'en') => {
  if (filter === 'Hepsi') return language === 'en' ? 'All' : 'Hepsi';
  return getUpcomingSourceLabel(filter, language);
};


