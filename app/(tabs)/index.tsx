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
import { collapseBuiltInSpecialDaysForList, resolveBuiltInSpecialDaysForYears } from '@/utils/builtInSpecialDays';
import { getEventOccurrenceSpansInWindow, normalizeCustomEvent } from '@/utils/calendar/dateUtils';
import { CALENDAR_COLLECTIONS, isCalendarCollectionId, type CalendarCollectionId, type CustomEvent } from '@/utils/calendar/types';
import { getStorageItem, setStorageJson } from '@/utils/storage';
import { fetchWithWorkerAuth, GOOGLE_CALENDAR_API_URL, WEATHER_API_URL as WORKER_WEATHER_API_URL } from '@/utils/workerApi';
// AsyncStorage Anahtarları
const GOAL_KEY = '@HomeScreen:goal';
const WEEKLY_CHECKLIST_KEY = '@HomeScreen:weeklyChecklist';
const CHECKLIST_EXPANDED_KEY = '@HomeScreen:checklistExpanded';
const COUNTDOWNS_ARRAY_KEY = '@HomeScreen:countdownsArray';
const CUSTOM_EVENTS_KEY = '@TakvimScreen:customEvents';
const FIXED_ANNUAL_EVENTS_KEY = '@TakvimScreen:fixedAnnualEvents';
const SPECIAL_EVENTS_KEY = '@TakvimScreen:specialEvents';
const BUILT_IN_SPECIAL_OVERRIDES_KEY = '@TakvimScreen:builtInSpecialOverrides';

interface CountdownItem {
  id: string;
  title: string;
  targetDate: Date;
  remainingTimeText?: string;
}

interface GoalItem {
  id: string;
  text: string;
  isPinned: boolean;
  createdAt: number; // Eklenme zamanı sıralama için
}

interface WeeklyChecklistItem {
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

interface FixedAnnualEvent {
  id: string;
  month: string; // "01" - "12"
  day: string;   // "01" - "31"
  title: string;
  type?: 'birthday' | 'myBirthday' | 'other'; // Tipi ekledik
}

interface UpcomingMonthlyEvent {
  id: string;
  date: string;
  endDate?: string;
  title: string;
  source: string;
  collectionId?: CalendarCollectionId;
  recurring?: boolean;
}

type UpcomingEventFilter = 'Hepsi' | string;

const UPCOMING_FILTER_ORDER: UpcomingEventFilter[] = ['Hepsi', 'Kişisel', 'Google', 'Özel Gün', 'Hafta'];

interface TodaySpecialEvent {
  id: string;
  date: string;
  title: string;
}

type ManagedSpecialEvent = {
  sourceId: string;
  title: string;
  date: string;
  endDate?: string;
  source: 'Özel Gün' | 'Hafta';
  updatedAt: number;
};

const getAnnualSpecialDateForYear = (date: string, year: number) => {
  const [, month, day] = date.split('-');
  return `${year}-${month || '01'}-${day || '01'}`;
};

const getAnnualBuiltInSpecialSourceId = (id: string, date: string) => {
  const yearToken = `-${date.slice(0, 4)}`;
  const yearIndex = id.indexOf(yearToken);
  return yearIndex >= 0 ? id.slice(0, yearIndex) : id;
};

const buildDefaultManagedSpecialEvents = (): ManagedSpecialEvent[] => {
  const seedYear = new Date().getFullYear();
  return collapseBuiltInSpecialDaysForList(resolveBuiltInSpecialDaysForYears([seedYear])).map((event) => ({
    sourceId: getAnnualBuiltInSpecialSourceId(event.id, event.date),
    title: event.title,
    date: getAnnualSpecialDateForYear(event.date, 0),
    endDate: event.endDate ? getAnnualSpecialDateForYear(event.endDate, 0) : undefined,
    source: event.source,
    updatedAt: Date.now(),
  }));
};

const loadManagedSpecialEventsFromStorage = async () => {
  try {
    const stored = await getStorageItem(SPECIAL_EVENTS_KEY);
    if (stored !== null) {
      const parsed = JSON.parse(stored);
      return Array.isArray(parsed) ? parsed as ManagedSpecialEvent[] : [];
    }
    const legacy = await getStorageItem(BUILT_IN_SPECIAL_OVERRIDES_KEY);
    if (legacy) {
      const parsedLegacy = JSON.parse(legacy);
      return Array.isArray(parsedLegacy) ? parsedLegacy as ManagedSpecialEvent[] : buildDefaultManagedSpecialEvents();
    }
  } catch {
    // Fall back to the seeded list if the managed list is malformed.
  }
  return buildDefaultManagedSpecialEvents();
};

const expandManagedSpecialEventsForYears = (events: ManagedSpecialEvent[], years: number[]) =>
  events.flatMap((event) => years.map((year) => ({
    id: `special-${event.sourceId}-${year}`,
    date: getAnnualSpecialDateForYear(event.date, year),
    endDate: event.endDate ? getAnnualSpecialDateForYear(event.endDate, year) : undefined,
    title: event.title,
    source: event.source,
  })));

// HAVA DURUMU API
const WEATHER_API_KEY = String(process.env.EXPO_PUBLIC_WEATHER_API_KEY || '').trim();
const WEATHER_API_URL = (lat: number, lon: number, lang: 'tr' | 'en') => `https://api.openweathermap.org/data/3.0/onecall?lat=${lat}&lon=${lon}&appid=${WEATHER_API_KEY}&units=metric&lang=${lang}&exclude=minutely,daily,alerts`;
// Google Calendar API Ayarları
const GOOGLE_CALENDAR_API_KEY_INDEX: string = String(process.env.EXPO_PUBLIC_GOOGLE_CALENDAR_API_KEY || '').trim();
const TURKISH_HOLIDAYS_CALENDAR_ID_INDEX = 'tr.turkish#holiday@group.v.calendar.google.com';
type NotificationsModule = typeof import('expo-notifications');

const loadNotificationsModule = async (): Promise<NotificationsModule | null> => {
  if (isRunningInExpoGo()) return null;
  return import('expo-notifications');
};

interface HourlyForecastItem {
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

interface WeatherData {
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

const weatherCodeToDescription = (code: number) => {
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

const weatherCodeToIcon = (code: number) => {
  if ([0].includes(code)) return '01d';
  if ([1, 2].includes(code)) return '02d';
  if ([3].includes(code)) return '03d';
  if ([45, 48].includes(code)) return '50d';
  if ([61, 63, 65, 80, 81, 82].includes(code)) return '10d';
  if ([71, 73, 75, 77].includes(code)) return '13d';
  if ([95, 96, 99].includes(code)) return '11d';
  return '04d';
};


const BIRTHDAY_KEY = '@Settings:birthday';

const formatDateTime = (timestamp?: number) => {
  if (!timestamp) return 'Oluşturulma tarihi bilinmiyor';
  return new Date(timestamp).toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const normalizeChecklistCategory = (value?: string | null) => {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ');
};

const normalizeChecklistDurationMinutes = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const normalized = Math.round(value);
  return normalized > 0 ? normalized : null;
};

const normalizeChecklistNote = (value: unknown) => {
  if (typeof value !== 'string') return '';
  return value.trim();
};

const CHECKLIST_DURATION_PRESETS = [
  { id: '1-day', labelTr: '1 gün', labelEn: '1 day', minutes: 24 * 60 },
  { id: '2-day', labelTr: '2 gün', labelEn: '2 days', minutes: 2 * 24 * 60 },
  { id: '3-day', labelTr: '3 gün', labelEn: '3 days', minutes: 3 * 24 * 60 },
  { id: '1-week', labelTr: '1 hafta', labelEn: '1 week', minutes: 7 * 24 * 60 },
  { id: '2-week', labelTr: '2 hafta', labelEn: '2 weeks', minutes: 14 * 24 * 60 },
  { id: '1-month', labelTr: '1 ay', labelEn: '1 month', minutes: 30 * 24 * 60 },
] as const;

const getChecklistDurationPresetMinutes = (presetId?: string | null) =>
  CHECKLIST_DURATION_PRESETS.find((preset) => preset.id === presetId)?.minutes ?? null;

const getChecklistDurationPresetId = (durationMinutes?: number | null) =>
  CHECKLIST_DURATION_PRESETS.find((preset) => preset.minutes === durationMinutes)?.id ?? '';

const formatChecklistDuration = (durationMinutes?: number | null) => {
  if (!durationMinutes || durationMinutes <= 0) return '';
  const preset = CHECKLIST_DURATION_PRESETS.find((item) => item.minutes === durationMinutes);
  if (preset) return preset.labelTr;
  const days = Math.floor(durationMinutes / (24 * 60));
  if (days > 0) return `${days} gün`;
  const hours = Math.floor(durationMinutes / 60);
  if (hours > 0) return `${hours} saat`;
  return `${durationMinutes} dk`;
};

const formatChecklistRemainingTime = (item: WeeklyChecklistItem, language: 'tr' | 'en') => {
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

const CHECKLIST_CATEGORY_TONES = [
  { backgroundColor: '#1D324D', borderColor: '#5A92D6', textColor: '#E4F0FF', activeBackgroundColor: '#21446D', activeBorderColor: '#84B9FF' },
  { backgroundColor: '#243924', borderColor: '#58A56A', textColor: '#DBFBE3', activeBackgroundColor: '#2C5031', activeBorderColor: '#7BD68F' },
  { backgroundColor: '#463221', borderColor: '#C8944D', textColor: '#FFEAD2', activeBackgroundColor: '#5B4129', activeBorderColor: '#F2B76B' },
  { backgroundColor: '#3F263F', borderColor: '#B777C6', textColor: '#F9E1FF', activeBackgroundColor: '#55305C', activeBorderColor: '#D99AE8' },
  { backgroundColor: '#2D3446', borderColor: '#7F94C7', textColor: '#E3EBFF', activeBackgroundColor: '#37415B', activeBorderColor: '#A1B5F2' },
  { backgroundColor: '#3C2828', borderColor: '#CA7272', textColor: '#FFE1E1', activeBackgroundColor: '#553232', activeBorderColor: '#F29A9A' },
] as const;

const getChecklistCategoryTone = (category?: string) => {
  const normalized = normalizeChecklistCategory(category);
  if (!normalized) return CHECKLIST_CATEGORY_TONES[0];
  const hash = Array.from(normalized).reduce((total, char) => total + char.charCodeAt(0), 0);
  return CHECKLIST_CATEGORY_TONES[hash % CHECKLIST_CATEGORY_TONES.length];
};

const getTomorrowStart = (timestamp = Date.now()) => {
  const tomorrow = new Date(timestamp);
  tomorrow.setHours(0, 0, 0, 0);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return tomorrow.getTime();
};

const getDayEnd = (mode: 'today' | 'tomorrow', timestamp = Date.now()) => {
  const date = new Date(timestamp);
  date.setHours(23, 59, 59, 999);
  if (mode === 'tomorrow') {
    date.setDate(date.getDate() + 1);
  }
  return date.getTime();
};

const isChecklistItemDeferred = (item: WeeklyChecklistItem, now = Date.now()) =>
  !item.done && (item.dateOverrideMode === 'tomorrow' || (typeof item.deferredUntil === 'number' && item.deferredUntil > now));

const clearChecklistDateOverride = (item: WeeklyChecklistItem): WeeklyChecklistItem => ({
  ...item,
  createdAt: typeof item.dateOverrideOriginalCreatedAt === 'number' ? item.dateOverrideOriginalCreatedAt : item.createdAt,
  deferredUntil: undefined,
  dateOverrideOriginalCreatedAt: undefined,
  dateOverrideMode: undefined,
  focusToday: false,
});

const applyChecklistDateOverride = (item: WeeklyChecklistItem, mode: 'today' | 'tomorrow', now = Date.now()): WeeklyChecklistItem => {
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

const formatChecklistHistoryTime = (timestamp: number, language: 'tr' | 'en') => {
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  return new Date(timestamp).toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const normalizeGoalItem = (goal: unknown, index: number): GoalItem | null => {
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

const normalizeChecklistItem = (item: Partial<WeeklyChecklistItem> | null | undefined, index: number): WeeklyChecklistItem | null => {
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

const sortChecklistByCompletion = (items: WeeklyChecklistItem[]) => items
  .map((item, index) => ({ item, index }))
  .sort((left, right) => {
    if (left.item.done === right.item.done) return left.index - right.index;
    return left.item.done ? 1 : -1;
  })
  .map(({ item }) => item);

const toggleChecklistItemWithRestore = (items: WeeklyChecklistItem[], id: string) => {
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

const mergeGoalsIntoChecklist = (checklist: WeeklyChecklistItem[], goals: GoalItem[]) => {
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

const isChecklistItemOverdue = (item: WeeklyChecklistItem, now = Date.now()) => {
  if (item.done) return false;
  if (!item.durationMinutes || !item.createdAt) return false;
  return item.createdAt + item.durationMinutes * 60 * 1000 < now;
};

const getSeasonInfo = (language: 'tr' | 'en', date = new Date()) => {
  const month = date.getMonth() + 1;
  if (month === 12 || month <= 2) return { season: language === 'en' ? 'Winter' : 'Kış', icon: 'snow-outline' as const };
  if (month >= 3 && month <= 5) return { season: language === 'en' ? 'Spring' : 'İlkbahar', icon: 'leaf-outline' as const };
  if (month >= 6 && month <= 8) return { season: language === 'en' ? 'Summer' : 'Yaz', icon: 'sunny-outline' as const };
  return { season: language === 'en' ? 'Autumn' : 'Sonbahar', icon: 'partly-sunny-outline' as const };
};

const getUpcomingCollectionLabel = (collectionId: CalendarCollectionId, language: 'tr' | 'en') => {
  const found = CALENDAR_COLLECTIONS.find((item) => item.id === collectionId) || CALENDAR_COLLECTIONS[0];
  return language === 'en' ? found.labelEn : found.labelTr;
};

const getUpcomingCollectionColors = (collectionId: CalendarCollectionId) => {
  const color = CALENDAR_COLLECTIONS.find((item) => item.id === collectionId)?.color || '#3B82F6';
  return {
    borderColor: `${color}66`,
    backgroundColor: `${color}1A`,
    textColor: color,
  };
};

const formatEventDateLabel = (startDate: string, language: 'tr' | 'en', endDate?: string) => {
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

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

const addDays = (date: Date, days: number) => {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
};

const getDayDifference = (fromDateKey: string, toDateKey: string) => {
  const from = new Date(`${fromDateKey}T00:00:00`);
  const to = new Date(`${toDateKey}T00:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  return Math.round((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
};

const getUpcomingWindowLabel = (todayKey: string, eventDateKey: string, language: 'tr' | 'en') => {
  const diff = getDayDifference(todayKey, eventDateKey);
  if (diff === null) return language === 'en' ? 'Upcoming' : 'Yakında';
  if (diff <= 7) return language === 'en' ? 'This week' : 'Bu hafta';
  if (diff <= 14) return language === 'en' ? 'Next week' : 'Gelecek hafta';
  if (diff <= 21) return language === 'en' ? 'In 2-3 weeks' : '2-3 hafta içinde';
  return language === 'en' ? 'Later this month' : 'Ay bitmeden';
};

const getUpcomingSourceLabel = (source: UpcomingMonthlyEvent['source'], language: 'tr' | 'en') => {
  if (source === 'Google') return 'Google';
  if (source === 'Kişisel') return language === 'en' ? 'Personal' : 'Kişisel';
  if (source === 'Özel Gün') return language === 'en' ? 'Special Day' : 'Özel Gün';
  return source;
};

const getUpcomingFilterLabel = (filter: UpcomingEventFilter, language: 'tr' | 'en') => {
  if (filter === 'Hepsi') return language === 'en' ? 'All' : 'Hepsi';
  return getUpcomingSourceLabel(filter, language);
};

export default function HomeScreen() {
  const { tx, language } = useLanguage();
  const { user, isGuest, loading: authLoading } = useAuth();
  const isFocused = useIsFocused();
  const todayDateKey = useMemo(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  }, []);
  const [birthday, setBirthday] = useState<FixedAnnualEvent | null>(null);

  // const hardcodedAnnualSpecialEvents: FixedAnnualEvent[] = [
  //   { id: 'hardcoded-birthday-07-15', month: '07', day: '15', title: 'Doğum Günüm' }
  // ];

  const userName = "Ahmet";
  const [greeting, setGreeting] = useState('');
  const [goals, setGoals] = useState<GoalItem[]>([]); // Hedefler artık GoalItem objeleri olacak
  const [tempGoal, setTempGoal] = useState('');
  const [weeklyChecklist, setWeeklyChecklist] = useState<WeeklyChecklistItem[]>([]);
  const [tempChecklistItem, setTempChecklistItem] = useState('');
  const [tempChecklistCategory, setTempChecklistCategory] = useState('');
  const [tempChecklistNote, setTempChecklistNote] = useState('');
  const [tempChecklistFocusToday, setTempChecklistFocusToday] = useState(false);
  const [tempChecklistDurationPreset, setTempChecklistDurationPreset] = useState('1-week');
  const [editingChecklistId, setEditingChecklistId] = useState<string | null>(null);
  const [activeChecklistScope, setActiveChecklistScope] = useState<'all' | 'today'>('all');
  const [activeChecklistCategoryFilter, setActiveChecklistCategoryFilter] = useState<'all' | string>('all');
  const [isChecklistExpanded, setIsChecklistExpanded] = useState(true);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [outingStartTime, setOutingStartTime] = useState('16:00');
  const [outingEndTime, setOutingEndTime] = useState('21:00');
  const [countdowns, setCountdowns] = useState<CountdownItem[]>([]);
  const [countdownModalVisible, setCountdownModalVisible] = useState(false);
  const [tempCountdownTitle, setTempCountdownTitle] = useState('');
  const [tempCountdownDateObj, setTempCountdownDateObj] = useState<Date>(new Date());
  const [tempCountdownTime, setTempCountdownTime] = useState('12:00');
  const [isDateTimePickerVisible, setDateTimePickerVisible] = useState(false);
  const [dateTimePickerMode, setDateTimePickerMode] = useState<'date' | 'time'>('date');
  const [todaysSpecialEvents, setTodaysSpecialEvents] = useState<TodaySpecialEvent[]>([]);
  const [upcomingMonthlyEvents, setUpcomingMonthlyEvents] = useState<UpcomingMonthlyEvent[]>([]);
  const [activeUpcomingFilter, setActiveUpcomingFilter] = useState<UpcomingEventFilter>('Hepsi');
  const getOutfitSuggestionRef = useRef<(temp?: string, description?: string, feelsLike?: number, windSpeed?: number, humidity?: number, rainProbability?: number) => string>(() => '');

  useEffect(() => {
    const loadChecklistExpandedState = async () => {
      const storedValue = await getStorageItem(CHECKLIST_EXPANDED_KEY);
      if (storedValue === 'false') {
        setIsChecklistExpanded(false);
        return;
      }
      if (storedValue === 'true') {
        setIsChecklistExpanded(true);
      }
    };

    void loadChecklistExpandedState();
  }, []);

  const availableUpcomingFilters = useMemo<UpcomingEventFilter[]>(() => {
    const available = new Set<UpcomingEventFilter>(['Hepsi']);
    upcomingMonthlyEvents.forEach((event) => {
      available.add(event.source);
    });
    return UPCOMING_FILTER_ORDER.filter((filter) => available.has(filter));
  }, [upcomingMonthlyEvents]);

  useEffect(() => {
    if (activeUpcomingFilter !== 'Hepsi' && !availableUpcomingFilters.includes(activeUpcomingFilter)) {
      setActiveUpcomingFilter('Hepsi');
    }
  }, [activeUpcomingFilter, availableUpcomingFilters]);

  const filteredUpcomingMonthlyEvents = useMemo(() => {
    if (activeUpcomingFilter === 'Hepsi') return upcomingMonthlyEvents;
    return upcomingMonthlyEvents.filter((event) => event.source === activeUpcomingFilter);
  }, [activeUpcomingFilter, upcomingMonthlyEvents]);

  useEffect(() => {
    const loadBirthday = async () => {
      try {
        const storedBirthday = await getStorageItem(BIRTHDAY_KEY);
        if (storedBirthday) {
          setBirthday(JSON.parse(storedBirthday));
        }
      } catch (e) {
        console.error('Doğum günü yüklenirken hata:', e);
      }
    };
    loadBirthday();
  }, [isFocused]);

  const COUNTDOWN_NOTIFICATION_CHANNEL_ID = 'countdown_channel';

  useEffect(() => {
    const initializeNotifications = async () => {
      const notifications = await loadNotificationsModule();
      if (!notifications) return;
      const { status: existingStatus } = await notifications.getPermissionsAsync();
      let finalStatus = existingStatus;
      if (existingStatus !== 'granted') {
        const { status } = await notifications.requestPermissionsAsync();
        finalStatus = status;
      }
      if (finalStatus !== 'granted') {
        console.log('Bildirim izni verilmedi.');
      } else {
        console.log('Bildirim izni verildi.');
        if (Platform.OS === 'android') {
          await notifications.setNotificationChannelAsync(COUNTDOWN_NOTIFICATION_CHANNEL_ID, {
            name: 'Geri Sayım Hatırlatmaları',
            importance: notifications.AndroidImportance.MAX,
            vibrationPattern: [0, 250, 250, 250],
            sound: 'default',
          });
          console.log('Android geri sayım bildirim kanalı ayarlandı.');
        }
      }
      notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldPlaySound: true,
          shouldSetBadge: false,
          shouldShowBanner: true,
          shouldShowList: true,
        }),
      });
    };
    initializeNotifications();
  }, []);

  useEffect(() => {
    const updateGreeting = () => {
      const hour = new Date().getHours();
      let mainGreeting = "";
      let subGreeting = "";
      if (hour >= 5 && hour < 10) { mainGreeting = tx('Günaydın', 'Good morning'); subGreeting = tx('Umarım günün harika geçer!', 'Hope your day goes great!'); }
      else if (hour >= 10 && hour < 14) { mainGreeting = tx('Tünaydın', 'Good afternoon'); subGreeting = tx('Enerjini yüksek tut, harika bir gün seni bekliyor.', 'Keep your energy high, a great day is ahead.'); }
      else if (hour >= 14 && hour < 18) { mainGreeting = tx('İyi günler', 'Have a good day'); subGreeting = tx('Umarım günün şu ana kadar keyifli geçmiştir.', 'Hope your day has been pleasant so far.'); }
      else if (hour >= 18 && hour < 24) { mainGreeting = tx('İyi akşamlar', 'Good evening'); subGreeting = tx('Günün yorgunluğunu atma zamanı.', 'Time to unwind from the day.'); }
      else { mainGreeting = tx('İyi geceler', 'Good night'); subGreeting = tx('Tatlı rüyalar, yarın yeni bir gün.', 'Sweet dreams, tomorrow is a new day.'); }
      setGreeting(`${mainGreeting} ${userName}!\n${subGreeting}`);
    };
    updateGreeting();
    const timer = setInterval(() => {
      updateGreeting();
    }, 60 * 1000);
    return () => clearInterval(timer);
  }, [userName, tx]);

  useEffect(() => {
    const loadGoals = async () => {
      const storedGoalsString = await getStorageItem(GOAL_KEY);
      if (storedGoalsString) {
        try {
          const parsedGoals = JSON.parse(storedGoalsString);
          if (Array.isArray(parsedGoals)) {
            // Eski string[] formatından GoalItem[] formatına geçiş
            const migratedGoals: GoalItem[] = parsedGoals
              .map((goal, index) => normalizeGoalItem(goal, index))
              .filter((item): item is GoalItem => item !== null);
            setGoals(migratedGoals);
            // Eğer migrasyon yapıldıysa, yeni formatı kaydet
            if (migratedGoals.some(g => typeof g.text === 'string' && !g.createdAt)) {
                 await setStorageJson(GOAL_KEY, migratedGoals);
            }
          } else if (typeof parsedGoals === 'string') { // Çok eski tekil string hedefi GoalItem dizisine dönüştür
            const singleGoalItem: GoalItem = { id: `single-${Date.now()}`, text: parsedGoals, isPinned: false, createdAt: Date.now() };
            setGoals([singleGoalItem]);
            await setStorageJson(GOAL_KEY, [singleGoalItem]);
          }
        } catch (e) {
          console.error("Hedefler parse edilirken hata:", e);
          // Eğer parse hatası olursa ve okunan veri string ise, onu tek elemanlı GoalItem dizisi yap
          if (typeof storedGoalsString === 'string') {
             const singleGoalItemOnError: GoalItem = { id: `error-${Date.now()}`, text: storedGoalsString, isPinned: false, createdAt: Date.now() };
             setGoals([singleGoalItemOnError]);
             await setStorageJson(GOAL_KEY, [singleGoalItemOnError]);
          }
        }
      }
    };
    loadGoals();
  }, [isFocused]); // Ekran odaklandığında hedefleri yeniden yükle (başka bir sekmede değişiklik olursa diye)

  useEffect(() => {
    const loadWeeklyChecklist = async () => {
      const storedChecklistString = await getStorageItem(WEEKLY_CHECKLIST_KEY);
      if (!storedChecklistString) return;
      try {
        const parsed = JSON.parse(storedChecklistString);
        if (Array.isArray(parsed)) {
          const normalized = sortChecklistByCompletion(parsed
            .map((item, index) => normalizeChecklistItem(item, index))
            .filter((item): item is WeeklyChecklistItem => item !== null && item.text.length > 0));
          setWeeklyChecklist(normalized);
        }
      } catch (error) {
        console.error('Haftalık checklist yüklenirken hata:', error);
      }
    };
    loadWeeklyChecklist();
  }, [isFocused]);

  useEffect(() => {
    if (goals.length === 0) return;
    const merged = sortChecklistByCompletion(mergeGoalsIntoChecklist(weeklyChecklist, goals));
    if (merged.length === weeklyChecklist.length) return;
    setWeeklyChecklist(merged);
    setGoals([]);
    void setStorageJson(WEEKLY_CHECKLIST_KEY, merged);
    void setStorageJson(GOAL_KEY, []);
  }, [goals, weeklyChecklist]);

  const handleAddGoal = async () => {
    if (tempGoal.trim() === '') {
      Alert.alert(tx('Uyarı', 'Warning'), tx('Hedef alanı boş bırakılamaz.', 'The goal field cannot be empty.'));
      return;
    }
    const newGoal: GoalItem = {
      id: Date.now().toString(),
      text: tempGoal.trim(),
      isPinned: false,
      createdAt: Date.now()
    };
    const updatedGoals = [...goals, newGoal];
    setGoals(updatedGoals);
    await setStorageJson(GOAL_KEY, updatedGoals);
    setTempGoal(''); // Input alanını temizle
  };

  const handleDeleteGoal = async (idToDelete: string) => {
    const targetGoal = goals.find(goal => goal.id === idToDelete);
    const updatedGoals = goals.filter(goal => goal.id !== idToDelete);
    setGoals(updatedGoals);
    await setStorageJson(GOAL_KEY, updatedGoals);
    if (targetGoal) {
      await appendArchiveItems(createArchiveItem({
        source: 'goal',
        reason: 'deleted',
        title: targetGoal.text,
        originalId: targetGoal.id,
        payload: targetGoal,
      }));
    }
    Alert.alert(tx('Başarılı', 'Success'), tx('Hedef silindi!', 'Goal deleted!'));
  };

  const handleAddChecklistItem = async () => {
    const text = tempChecklistItem.trim();
    if (!text) return;
    const durationMinutes = getChecklistDurationPresetMinutes(tempChecklistDurationPreset);
    const note = normalizeChecklistNote(tempChecklistNote);
    const updated = sortChecklistByCompletion(editingChecklistId
      ? weeklyChecklist.map((item) => (
        item.id === editingChecklistId
          ? {
            ...item,
            text,
            category: normalizeChecklistCategory(tempChecklistCategory),
            note,
            focusToday: tempChecklistFocusToday,
            durationMinutes,
          }
          : item
      ))
      : [{
        id: `checklist-${Date.now()}`,
        text,
        done: false,
        category: normalizeChecklistCategory(tempChecklistCategory),
        note,
        focusToday: tempChecklistFocusToday,
        durationMinutes,
        createdAt: Date.now(),
      }, ...weeklyChecklist]);
    setWeeklyChecklist(updated);
    setTempChecklistItem('');
    setTempChecklistCategory('');
    setTempChecklistNote('');
    setTempChecklistFocusToday(false);
    setTempChecklistDurationPreset('1-week');
    setEditingChecklistId(null);
    await setStorageJson(WEEKLY_CHECKLIST_KEY, updated);
  };

  const handleToggleChecklistItem = async (id: string) => {
    const updated = toggleChecklistItemWithRestore(weeklyChecklist, id);
    setWeeklyChecklist(updated);
    await setStorageJson(WEEKLY_CHECKLIST_KEY, updated);
  };

  const handleDeleteChecklistItem = async (id: string) => {
    const targetItem = weeklyChecklist.find((item) => item.id === id);
    const updated = weeklyChecklist.filter((item) => item.id !== id);
    setWeeklyChecklist(updated);
    await setStorageJson(WEEKLY_CHECKLIST_KEY, updated);
    if (targetItem) {
      await appendArchiveItems(createArchiveItem({
        source: 'checklist',
        reason: targetItem.done ? 'completed' : 'deleted',
        title: targetItem.text,
        originalId: targetItem.id,
        payload: targetItem,
      }));
    }
    if (editingChecklistId === id) {
      setEditingChecklistId(null);
      setTempChecklistItem('');
      setTempChecklistCategory('');
      setTempChecklistNote('');
      setTempChecklistFocusToday(false);
      setTempChecklistDurationPreset('1-week');
    }
  };

  const handleStartEditChecklistItem = (item: WeeklyChecklistItem) => {
    setEditingChecklistId(item.id);
    setTempChecklistItem(item.text);
    setTempChecklistCategory(item.category || '');
    setTempChecklistNote(item.note || '');
    setTempChecklistFocusToday(Boolean(item.focusToday));
    setTempChecklistDurationPreset(getChecklistDurationPresetId(item.durationMinutes) || '1-week');
  };

  const handleCancelEditChecklistItem = () => {
    setEditingChecklistId(null);
    setTempChecklistItem('');
    setTempChecklistCategory('');
    setTempChecklistNote('');
    setTempChecklistFocusToday(false);
    setTempChecklistDurationPreset('1-week');
  };

  const handleToggleChecklistTodayFocus = async (id: string) => {
    const updated = weeklyChecklist.map((item) => (
      item.id === id
        ? (item.durationMinutes
          ? (item.dateOverrideMode === 'today' ? clearChecklistDateOverride(item) : applyChecklistDateOverride(item, 'today'))
          : { ...item, focusToday: !item.focusToday })
        : item
    ));
    setWeeklyChecklist(updated);
    await setStorageJson(WEEKLY_CHECKLIST_KEY, updated);
  };

  const handleDeferChecklistItem = async (id: string) => {
    const updated = weeklyChecklist.map((item) => (
      item.id === id
        ? (item.durationMinutes
          ? (item.dateOverrideMode === 'tomorrow' ? clearChecklistDateOverride(item) : applyChecklistDateOverride(item, 'tomorrow'))
          : { ...item, deferredUntil: isChecklistItemDeferred(item) ? undefined : getTomorrowStart() })
        : item
    ));
    setWeeklyChecklist(updated);
    await setStorageJson(WEEKLY_CHECKLIST_KEY, updated);
  };

  const handleDeleteChecklistCategory = async (category: string) => {
    const normalized = normalizeChecklistCategory(category);
    if (!normalized) return;
    const updated = weeklyChecklist.map((item) => (
      normalizeChecklistCategory(item.category) === normalized
        ? { ...item, category: '' }
        : item
    ));
    setWeeklyChecklist(updated);
    if (normalizeChecklistCategory(tempChecklistCategory) === normalized) {
      setTempChecklistCategory('');
    }
    if (activeChecklistCategoryFilter === normalized) {
      setActiveChecklistCategoryFilter('all');
    }
    await setStorageJson(WEEKLY_CHECKLIST_KEY, updated);
  };

  useEffect(() => {
    const fetchWeather = async () => {
      if (authLoading) return;
      if (WORKER_WEATHER_API_URL && (!user || isGuest)) {
        setLocationError('Hava durumu iÃ§in oturum aÃ§Ä±k olmalÄ±.');
        return;
      }
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationError('Konum izni reddedildi. Hava durumu alınamıyor.');
        Alert.alert(
          tx('İzin Gerekli', 'Permission Required'),
          tx('Hava durumu bilgisi için konum izni vermeniz gerekmektedir.', 'Location permission is required for weather information.'),
        );
        return;
      }
      try {
        let location = await Location.getCurrentPositionAsync({});
        const { latitude, longitude } = location.coords;

        let cityName = "Bilinmeyen Şehir";
        let districtName = "";
        let neighborhoodName = "";
        try {
            const reverseGeocode = await Location.reverseGeocodeAsync({ latitude, longitude });
            if (reverseGeocode.length > 0) {
                const address = reverseGeocode[0] as any;
                cityName = address.city || address.subregion || address.district || address.region || "Bilinmeyen Şehir";
                districtName = address.district || address.subregion || '';
                neighborhoodName = address.name || address.street || '';
            }
        } catch (e) {
            console.warn("Reverse geocoding failed:", e);
        }

        if (!WORKER_WEATHER_API_URL && !WEATHER_API_KEY) {
          throw new Error('Hava durumu için Worker URL veya OpenWeather anahtarı gerekli.');
        }

        let data: any;
        if (WORKER_WEATHER_API_URL) {
          const params = new URLSearchParams({
            lat: String(latitude),
            lon: String(longitude),
            city: cityName,
          });
          if (districtName) params.set('district', districtName);
          if (neighborhoodName) params.set('neighborhood', neighborhoodName);
          const response = await fetchWithWorkerAuth(`${WORKER_WEATHER_API_URL}?${params.toString()}`);
          const payload = await response.json().catch(() => null);
          if (!response.ok || !payload?.weatherPayload || !payload?.openMeteoPayload) {
            throw new Error(String(payload?.message || 'Hava durumu verisi alınamadı.'));
          }
          const weatherPayload = payload.weatherPayload;
          const openMeteoPayload = payload.openMeteoPayload;
          const times: string[] = Array.isArray(openMeteoPayload?.hourly?.time) ? openMeteoPayload.hourly.time : [];
          const temperatures: number[] = Array.isArray(openMeteoPayload?.hourly?.temperature_2m) ? openMeteoPayload.hourly.temperature_2m : [];
          const feelsArray: number[] = Array.isArray(openMeteoPayload?.hourly?.apparent_temperature) ? openMeteoPayload.hourly.apparent_temperature : [];
          const humidityArray: number[] = Array.isArray(openMeteoPayload?.hourly?.relative_humidity_2m) ? openMeteoPayload.hourly.relative_humidity_2m : [];
          const rainArray: number[] = Array.isArray(openMeteoPayload?.hourly?.precipitation_probability) ? openMeteoPayload.hourly.precipitation_probability : [];
          const windArray: number[] = Array.isArray(openMeteoPayload?.hourly?.wind_speed_10m) ? openMeteoPayload.hourly.wind_speed_10m : [];
          const codeArray: number[] = Array.isArray(openMeteoPayload?.hourly?.weather_code) ? openMeteoPayload.hourly.weather_code : [];
          const currentHourStart = new Date();
          currentHourStart.setMinutes(0, 0, 0);
          const windowStart = currentHourStart.getTime();
          const windowEnd = windowStart + 24 * 60 * 60 * 1000;
          data = {
            current: {
              temp: Number(weatherPayload?.main?.temp || 0),
              feels_like: Number(weatherPayload?.main?.feels_like || 0),
              wind_speed: Number(weatherPayload?.wind?.speed || 0),
              humidity: Number(weatherPayload?.main?.humidity || 0),
              weather: weatherPayload?.weather || [],
            },
            hourly: times
              .map((time, index) => ({ time, index }))
              .filter((row) => {
                const ts = new Date(row.time).getTime();
                return ts >= windowStart && ts < windowEnd;
              })
              .map(({ time, index }) => {
                const temp = Number(temperatures[index] || 0);
                const code = Number(codeArray[index] || 0);
                return {
                  dt: Math.floor(new Date(time).getTime() / 1000),
                  temp,
                  feels_like: Number(feelsArray[index] || temp),
                  wind_speed: Number(windArray[index] || 0) / 3.6,
                  humidity: Number(humidityArray[index] || 0),
                  pop: Number(rainArray[index] || 0) / 100,
                  weather: [{ description: weatherCodeToDescription(code), icon: weatherCodeToIcon(code) }],
                };
              }),
          };
        } else {
          const response = await fetch(WEATHER_API_URL(latitude, longitude, language));
          if (!response.ok) { throw new Error('Hava durumu verisi alınamadı. API anahtarınızı veya One Call API 3.0 aboneliğinizi kontrol edin.'); }
          data = await response.json();
        }

        if (data && data.current && data.hourly) { // One Call API yanıt yapısını kontrol et
          const current = data.current;
          const currentWeatherData = {
            temp: `${Math.round(current.temp)}°C`,
            description: current.weather[0].description,
            icon: current.weather[0].icon,
            feelsLike: Number(current.feels_like || current.temp || 0),
            windSpeed: Number(current.wind_speed || 0),
            humidity: Number(current.humidity || 0),
            rainProbability: Number(data.hourly?.[0]?.pop || 0),
          };

          const hourlyData: HourlyForecastItem[] = data.hourly // 'data.list' yerine 'data.hourly' kullanılmalı
            .slice(0, 24) // Sonraki 24 saatlik tahmini al (One Call API 48 saatlik verir)
            .map((item: any) => {
              const itemDate = new Date(item.dt * 1000);
              const tempStr = `${Math.round(item.temp)}°C`; // Doğrudan item.temp kullanılır
              const descStr = item.weather[0].description;
              const feelsLike = Number(item.feels_like || item.temp || 0);
              const windSpeed = Number(item.wind_speed || 0);
              const humidity = Number(item.humidity || 0);
              const rainProbability = Number(item.pop || 0);
              return {
                dt: item.dt,
                time: `${String(itemDate.getHours()).padStart(2, '0')}:${String(itemDate.getMinutes()).padStart(2, '0')}`,
                temp: tempStr,
                description: descStr,
                icon: item.weather[0].icon,
                feelsLike,
                windSpeed,
                humidity,
                rainProbability,
                outfitSuggestion: getOutfitSuggestionRef.current(tempStr, descStr, feelsLike, windSpeed, humidity, rainProbability),
              };
            });
          setWeather({ city: cityName, current: currentWeatherData, hourly: hourlyData });
          setLocationError(null);
        } else {
          // Eski API (data/2.5/forecast) yanıtı veya beklenmedik bir yapı gelirse buraya düşebilir.
          // Ancak WEATHER_API_URL değiştiği için data.current ve data.hourly beklenir.
          // Eğer bu alanlar yoksa, API yanıtı hatalıdır veya anahtar OneCall API için geçerli değildir.
          console.error("Beklenmedik API yanıt yapısı veya One Call API hatası:", data);
          throw new Error(
            data.message && typeof data.message === 'string' && data.message.toLowerCase().includes("api key") ?
            `API Anahtar Hatası: ${data.message}. Lütfen One Call API 3.0 için anahtarınızı kontrol edin.` :
            'Hava durumu tahmin verisi formatı beklenenden farklı veya API anahtarı geçersiz.');
        }
      } catch (error: any) {
        console.error("Hava durumu hatası:", error);
        const rawMessage = String(error?.message || '');
        if (rawMessage.toLowerCase().includes('network request failed') || rawMessage.toLowerCase().includes('failed to fetch')) {
          setLocationError('İnternet bağlantısı yok. Hava durumu bilgisi alınamadı.');
        } else {
          setLocationError(rawMessage || 'Hava durumu bilgisi alınırken bir hata oluştu.');
        }
        setWeather(null);
      }
    };
    fetchWeather();
  }, [authLoading, isGuest, language, user?.uid]);

  const getOutfitSuggestion = useCallback((
    temp: string | undefined,
    description: string | undefined,
    feelsLike?: number,
    windSpeed?: number,
    humidity?: number,
    rainProbability?: number
  ): string => {
    if (temp === undefined || description === undefined) { return tx("Öneri yapılamıyor.", "Suggestion unavailable."); }
    const tempValue = parseFloat(temp.replace('°C', ''));
    const effectiveTemp = Number.isFinite(feelsLike) ? Number(feelsLike) : tempValue;
    const springBand = effectiveTemp >= 10 && effectiveTemp <= 22;
    let suggestion = "";
    if (effectiveTemp < 0) { suggestion = tx("Çok soğuk. Termal içlik + kalın kazak + kışlık mont, bere ve eldiven.", "Very cold. Wear thermal base layer, thick sweater, winter coat, beanie and gloves."); }
    else if (effectiveTemp < 8) { suggestion = tx("Soğuk. Kalın üst + mont, kapalı ayakkabı tercih et.", "Cold. Prefer thick top with coat and closed shoes."); }
    else if (effectiveTemp < 13) { suggestion = tx("Serin. Uzun kollu + hırka/ince mont iyi olur.", "Cool. Long sleeves with cardigan/light jacket is good."); }
    else if (effectiveTemp < 18) { suggestion = springBand ? tx("Bahar geçişi. Katmanlı giyin: tişört + gömlek/hırka + ince ceket.", "Spring transition. Layer up: t-shirt + shirt/cardigan + light jacket.") : tx("Ilık. İnce üst + hafif dış katman yeterli.", "Mild. A light top and outer layer are enough."); }
    else if (effectiveTemp < 24) { suggestion = springBand ? tx("Bahar ılıklığı. İnce üst + çıkarılabilir bir katman taşı.", "Warm spring weather. Wear a light top and carry a removable layer.") : tx("Rahat. İnce üst ve hafif pantolon uygun.", "Comfortable. A light top with lightweight pants works well."); }
    else { suggestion = tx("Sıcak. Nefes alan ince kumaşlar tercih et.", "Hot. Prefer breathable lightweight fabrics."); }
    const lowerDescription = description.toLowerCase();
    const rainRisk = Number(rainProbability || 0);
    if (lowerDescription.includes('yağmur') || lowerDescription.includes('çise') || lowerDescription.includes('rain') || rainRisk >= 0.35) { suggestion += ` ${tx("Yağış ihtimali var: şemsiye veya su geçirmez ince ceket ekle.", "There is rain risk: add an umbrella or water-resistant light jacket.")}`; }
    else if (lowerDescription.includes('kar') || lowerDescription.includes('snow')) { suggestion += ` ${tx("Su geçirmez kışlık giysi ve bot kullan.", "Use waterproof winter clothes and boots.")}`; }
    if (lowerDescription.includes('güneş') || lowerDescription.includes('açık') || lowerDescription.includes('clear') || lowerDescription.includes('sun')) { suggestion += ` ${tx("Güneş gözlüğü faydalı olur.", "Sunglasses will help.")}`; }
    if (lowerDescription.includes('rüzgar') || lowerDescription.includes('fırtına') || lowerDescription.includes('wind') || Number(windSpeed || 0) >= 7) { suggestion += ` ${tx("Rüzgar için ince ama koruyucu dış katman ekle.", "Add a light but protective outer layer for wind.")}`; }
    if (Number(humidity || 0) >= 75 && effectiveTemp >= 16) { suggestion += ` ${tx("Nem yüksek: terletmeyen, nefes alan kumaş seç.", "Humidity is high: choose breathable, sweat-friendly fabrics.")}`; }
    if (springBand) { suggestion += ` ${tx("Bahar için en güvenlisi: çıkarması kolay katmanlı kombin.", "Best for spring: easy-to-remove layered outfit.")}`; }
    return suggestion;
  }, [tx]);
  useEffect(() => {
    getOutfitSuggestionRef.current = getOutfitSuggestion;
  }, [getOutfitSuggestion]);

  const getWeatherIconName = (iconCode: string): keyof typeof Ionicons.glyphMap => {
    const mapping: { [key: string]: keyof typeof Ionicons.glyphMap } = {
      '01d': 'sunny-outline', '01n': 'moon-outline', '02d': 'partly-sunny-outline',
      '02n': 'cloudy-night-outline', '03d': 'cloud-outline', '03n': 'cloud-outline',
      '04d': 'cloudy-outline', '04n': 'cloudy-outline', '09d': 'rainy-outline',
      '09n': 'rainy-outline', '10d': 'rainy-outline', '10n': 'rainy-outline',
      '11d': 'thunderstorm-outline', '11n': 'thunderstorm-outline',
      '13d': 'snow-outline', '13n': 'snow-outline', '50d': 'reorder-three-outline',
      '50n': 'reorder-three-outline',
    };
    return mapping[iconCode] || 'help-circle-outline';
  };

  const normalizeHourMinute = (value: string) => value.trim().replace('.', ':');
  const formatHourMinuteInput = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    if (digits.length <= 2) return digits;
    return `${digits.slice(0, 2)}:${digits.slice(2)}`;
  };
  const isValidHourMinute = (value: string) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(value);
  const toMinutes = (value: string) => {
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
  };

  const outingPlanSuggestion = useMemo(() => {
    if (!weather?.hourly?.length) return tx('Saat aralığı için öneri hazırlanıyor...', 'Preparing advice for the time range...');
    const start = normalizeHourMinute(outingStartTime);
    const end = normalizeHourMinute(outingEndTime);
    if (!isValidHourMinute(start) || !isValidHourMinute(end)) {
      return tx('Saatleri SS:DD formatında girin. Örn: 16:00 - 21:00', 'Enter times in HH:MM format. Example: 16:00 - 21:00');
    }

    const findClosestForecast = (targetMinutes: number) => {
      return weather.hourly.reduce((closest, item) => {
        const currentDiff = Math.abs(toMinutes(item.time) - targetMinutes);
        const closestDiff = Math.abs(toMinutes(closest.time) - targetMinutes);
        return currentDiff < closestDiff ? item : closest;
      }, weather.hourly[0]);
    };

    const startForecast = findClosestForecast(toMinutes(start));
    const endForecast = findClosestForecast(toMinutes(end));
    const startFeel = Math.round(startForecast.feelsLike);
    const endFeel = Math.round(endForecast.feelsLike);
    const feelDelta = endFeel - startFeel;
    const rainRiskMax = Math.max(startForecast.rainProbability, endForecast.rainProbability);
    const windRiskMax = Math.max(startForecast.windSpeed, endForecast.windSpeed);
    const shouldCarryLayer = feelDelta <= -3 || startFeel - endFeel >= 3 || windRiskMax >= 7;
    const shouldCarryUmbrella = rainRiskMax >= 0.35;

    let advice = tx(`${start} için hissedilen ${startFeel}°C, ${end} için ${endFeel}°C.`, `Feels like ${startFeel}°C at ${start}, ${endFeel}°C at ${end}.`);
    if (shouldCarryLayer) {
      advice += ` ${tx('Dönüşte serinleme ihtimali var, yanına hırka/ince ceket al.', 'It may get cooler on return, bring a cardigan/light jacket.')}`;
    } else if (feelDelta >= 3) {
      advice += ` ${tx('Dönüş daha ılık, katmanları çıkarabileceğin bir kombin yap.', 'Return time is warmer, wear removable layers.')}`;
    } else {
      advice += ` ${tx('Sıcaklık farkı düşük, tek ana katman yeterli.', 'Low temperature difference, one main layer is enough.')}`;
    }
    if (shouldCarryUmbrella) {
      advice += ` ${tx('Yağış riski için kompakt şemsiye ekle.', 'Carry a compact umbrella for rain risk.')}`;
    }
    if (windRiskMax >= 7) {
      advice += ` ${tx('Rüzgar güçlü olabilir, dış katmanı rüzgar kesen seç.', 'Wind may be strong, choose a windproof outer layer.')}`;
    }
    return advice;
  }, [outingEndTime, outingStartTime, weather, tx]);

  const calculateAllCountdowns = useCallback(() => {
    setCountdowns(prevCountdowns =>
      prevCountdowns.map(cd => {
        const now = new Date().getTime();
        const distance = new Date(cd.targetDate).getTime() - now;
        if (distance < 0) { return { ...cd, remainingTimeText: tx("Süre doldu!", "Time is up!") }; }
        const days = Math.floor(distance / (1000 * 60 * 60 * 24));
        const hours = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((distance % (1000 * 60)) / 1000);
        return { ...cd, remainingTimeText: `${days}${tx('g', 'd')} ${hours}${tx('s', 'h')} ${minutes}${tx('d', 'm')} ${seconds}${tx('sn', 's')}` };
      })
    );
  }, [tx]);

  useEffect(() => {
    const loadCountdowns = async () => {
      const storedCountdownsString = await getStorageItem(COUNTDOWNS_ARRAY_KEY);
      if (storedCountdownsString) {
        const storedCountdowns: CountdownItem[] = JSON.parse(storedCountdownsString).map((cd: any) => ({
          ...cd, targetDate: new Date(cd.targetDate),
        }));
        setCountdowns(storedCountdowns);
      }
    };
    loadCountdowns();
  }, []);

  useEffect(() => {
    if (countdowns.length > 0) {
      calculateAllCountdowns();
      const interval = setInterval(calculateAllCountdowns, 1000);
      return () => clearInterval(interval);
    }
  }, [countdowns.length, calculateAllCountdowns]);

  const loadTodaysEvents = useCallback(async () => {
    const today = new Date();
    const todayYYYYMMDD = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const todayMonth = String(today.getMonth() + 1).padStart(2, '0');
    const todayDay = String(today.getDate()).padStart(2, '0');
    let specialEvents: TodaySpecialEvent[] = [];
    try {
      const storedCustomEventsString = await getStorageItem(CUSTOM_EVENTS_KEY);
      if (storedCustomEventsString) {
        const customEvents: CustomEvent[] = JSON.parse(storedCustomEventsString).map(normalizeCustomEvent);
        customEvents.forEach((event) => {
          const spans = getEventOccurrenceSpansInWindow(event, todayYYYYMMDD, todayYYYYMMDD, 60);
          if (!spans.length) return;
          specialEvents.push({
            id: `custom-${event.id}-${spans[0].start}`,
            date: spans[0].start,
            title: event.title || 'Başlıksız',
          });
        });
      }

      // Türkçe isimlere uygun ek getiren yardımcı fonksiyon
      const getTurkishSuffix = (name: string): string => {
        const vowels = 'aeıioöuü';
        const lastChar = name.slice(-1).toLowerCase();
        
        if (vowels.includes(lastChar)) {
            // Sesli ile bitiyorsa
            const lastVowel = name.split('').reverse().find(char => vowels.includes(char.toLowerCase()))?.toLowerCase();
            if (!lastVowel) return 'nin';
            if ('aıou'.includes(lastVowel)) return 'nın';
            return 'nin';
        } else {
            // Sessiz ile bitiyorsa
            const lastVowel = name.split('').reverse().find(char => vowels.includes(char.toLowerCase()))?.toLowerCase();
            if (!lastVowel) return 'in';
            if ('aı'.includes(lastVowel)) return 'ın';
            if ('ei'.includes(lastVowel)) return 'in';
            if ('ou'.includes(lastVowel)) return 'un';
            if ('öü'.includes(lastVowel)) return 'ün';
            return 'in';
        }
      };

      const storedFixedEventsString = await getStorageItem(FIXED_ANNUAL_EVENTS_KEY);
      if (birthday && birthday.month === todayMonth && birthday.day === todayDay) {
        specialEvents.push({ id: `birthday-${birthday.id}`, date: todayYYYYMMDD, title: birthday.title });
      }

      const managedSpecialEvents = await loadManagedSpecialEventsFromStorage();
      expandManagedSpecialEventsForYears(managedSpecialEvents, [today.getFullYear()])
        .filter((event) => event.date <= todayYYYYMMDD && (event.endDate || event.date) >= todayYYYYMMDD)
        .forEach((event) => {
          specialEvents.push({ id: `builtin-${event.id}`, date: event.date, title: event.title });
        });

      if (GOOGLE_CALENDAR_API_URL || GOOGLE_CALENDAR_API_KEY_INDEX) {
        if (GOOGLE_CALENDAR_API_URL && (authLoading || !user || isGuest)) {
          setTodaysSpecialEvents(Array.from(new Map(specialEvents.map((event) => [`${event.date}-${event.title}`, event])).values()));
          return;
        }
        const todayStart = new Date(today.setHours(0, 0, 0, 0)).toISOString();
        const todayEnd = new Date(today.setHours(23, 59, 59, 999)).toISOString();
        const url = GOOGLE_CALENDAR_API_URL
          ? `${GOOGLE_CALENDAR_API_URL}?calendarId=${encodeURIComponent(TURKISH_HOLIDAYS_CALENDAR_ID_INDEX)}&timeMin=${encodeURIComponent(todayStart)}&timeMax=${encodeURIComponent(todayEnd)}`
          : `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(TURKISH_HOLIDAYS_CALENDAR_ID_INDEX)}/events?key=${GOOGLE_CALENDAR_API_KEY_INDEX}&timeMin=${todayStart}&timeMax=${todayEnd}&singleEvents=true&orderBy=startTime&maxResults=10`;
        try {
          const response = await fetchWithWorkerAuth(url);
          if (response.ok) {
            const data = await response.json();
            if (data.items) {
              const todayDateObj = new Date(todayYYYYMMDD);
              data.items.forEach((event: any) => {
                const eventStartDate = event.start?.date;
                const eventEndDate = event.end?.date;
                if (event.summary && eventStartDate) {
                  if (eventEndDate && new Date(eventEndDate) <= todayDateObj) { return; }
                  specialEvents.push({ id: `google-${eventStartDate}-${String(event.summary)}`, date: eventStartDate, title: event.summary });
                }
              });
            }
          } else { console.error('Anasayfa Google Calendar API hatası:', response.status); }
        } catch (apiError) { console.error('Anasayfa Google Calendar tatilleri çekilirken hata:', apiError); }
      } else { console.warn("Anasayfa: Google Calendar API Anahtarı girilmemiş."); }
    } catch (e) { console.error("Anasayfa için özel etkinlikler yüklenirken hata:", e); }
    setTodaysSpecialEvents(Array.from(new Map(specialEvents.map((event) => [`${event.date}-${event.title}`, event])).values()));
  }, [authLoading, birthday, isGuest, language, tx, user?.uid]);

  const loadUpcomingMonthlyEvents = useCallback(async () => {
    const today = startOfDay(new Date());
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const todayStr = `${year}-${month}-${String(today.getDate()).padStart(2, '0')}`;
    const rangeEndDate = addDays(today, 30);
    const rangeEndStr = `${rangeEndDate.getFullYear()}-${String(rangeEndDate.getMonth() + 1).padStart(2, '0')}-${String(rangeEndDate.getDate()).padStart(2, '0')}`;
    const nextEvents: UpcomingMonthlyEvent[] = [];

    try {
      const storedCustomEventsString = await getStorageItem(CUSTOM_EVENTS_KEY);
      if (storedCustomEventsString) {
        const customEvents: CustomEvent[] = JSON.parse(storedCustomEventsString);
        customEvents
          .filter((event) => event.date > todayStr && event.date <= rangeEndStr)
          .forEach((event) => {
            nextEvents.push({ id: `custom-${event.id}`, date: event.date, title: event.title, source: 'Kişisel' });
          });
      }

      if (storedCustomEventsString) {
        const normalizedCustomEvents: CustomEvent[] = JSON.parse(storedCustomEventsString).map(normalizeCustomEvent);
        normalizedCustomEvents.forEach((event) => {
          const nextDate = event.recurrence?.json
            ? getEventOccurrenceSpansInWindow(event, todayStr, rangeEndStr, 120)[0]?.start
            : event.date;
          if (!nextDate || nextDate < todayStr || nextDate > rangeEndStr) return;
          nextEvents.push({
            id: `custom-${event.id}`,
            date: nextDate,
            title: event.title,
            source: 'Kişisel',
            collectionId: isCalendarCollectionId(event.collectionId) ? event.collectionId : 'personal',
            recurring: Boolean(event.recurrence?.json),
          });
        });
      }
      if (storedCustomEventsString) {
        const normalizedCustomEvents: CustomEvent[] = JSON.parse(storedCustomEventsString).map(normalizeCustomEvent);
        normalizedCustomEvents.forEach((event) => {
          const nextDate = event.recurrence?.json
            ? getEventOccurrenceSpansInWindow(event, todayStr, rangeEndStr, 120)[0]?.start
            : event.date;
          if (!nextDate || nextDate < todayStr || nextDate > rangeEndStr) return;
          nextEvents.push({
            id: `custom-${event.id}`,
            date: nextDate,
            title: event.title,
            source: 'Kişisel',
            collectionId: isCalendarCollectionId(event.collectionId) ? event.collectionId : 'personal',
            recurring: Boolean(event.recurrence?.json),
          });
        });
      }
      const storedFixedEventsString = await getStorageItem(FIXED_ANNUAL_EVENTS_KEY);
      if (storedFixedEventsString) {
        const fixedAnnualEvents: FixedAnnualEvent[] = JSON.parse(storedFixedEventsString);
        fixedAnnualEvents.forEach((event) => {
          const eventDate = `${year}-${event.month.padStart(2, '0')}-${event.day.padStart(2, '0')}`;
          if (eventDate > todayStr && eventDate <= rangeEndStr) {
            nextEvents.push({ id: `fixed-${event.id}`, date: eventDate, title: event.title, source: 'Kişisel' });
          }
        });
      }

      if (
        birthday &&
        `${year}-${birthday.month.padStart(2, '0')}-${birthday.day.padStart(2, '0')}` > todayStr &&
        `${year}-${birthday.month.padStart(2, '0')}-${birthday.day.padStart(2, '0')}` <= rangeEndStr
      ) {
        nextEvents.push({
          id: `birthday-${birthday.id}`,
          date: `${year}-${birthday.month.padStart(2, '0')}-${birthday.day.padStart(2, '0')}`,
          title: birthday.title,
          source: 'Kişisel',
        });
      }

      const managedSpecialEvents = await loadManagedSpecialEventsFromStorage();
      expandManagedSpecialEventsForYears(managedSpecialEvents, [year, year + 1])
        .filter((event) => event.date <= rangeEndStr && (event.endDate || event.date) > todayStr)
        .forEach((event) => {
          nextEvents.push({
            id: `builtin-${event.id}`,
            date: event.date,
            endDate: event.endDate,
            title: event.title,
            source: event.source,
          });
        });

      if (GOOGLE_CALENDAR_API_URL || GOOGLE_CALENDAR_API_KEY_INDEX) {
        if (GOOGLE_CALENDAR_API_URL && (authLoading || !user || isGuest)) {
          const uniqueSorted = Array.from(
            new Map(
              nextEvents
                .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
                .map((event) => [event.id, event])
            ).values()
          );
          setUpcomingMonthlyEvents(uniqueSorted);
          return;
        }
        const rangeStart = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
        const rangeEnd = new Date(rangeEndDate.getFullYear(), rangeEndDate.getMonth(), rangeEndDate.getDate(), 23, 59, 59, 999);
        const monthUrl = GOOGLE_CALENDAR_API_URL
          ? `${GOOGLE_CALENDAR_API_URL}?calendarId=${encodeURIComponent(TURKISH_HOLIDAYS_CALENDAR_ID_INDEX)}&timeMin=${encodeURIComponent(rangeStart.toISOString())}&timeMax=${encodeURIComponent(rangeEnd.toISOString())}`
          : `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(TURKISH_HOLIDAYS_CALENDAR_ID_INDEX)}/events?key=${GOOGLE_CALENDAR_API_KEY_INDEX}&timeMin=${rangeStart.toISOString()}&timeMax=${rangeEnd.toISOString()}&singleEvents=true&orderBy=startTime&maxResults=120`;
        try {
          const response = await fetchWithWorkerAuth(monthUrl);
          if (response.ok) {
            const data = await response.json();
            if (Array.isArray(data.items)) {
              data.items.forEach((event: any) => {
                const startDate = typeof event?.start?.date === 'string'
                  ? event.start.date
                  : typeof event?.start?.dateTime === 'string'
                    ? event.start.dateTime.substring(0, 10)
                    : null;
                if (!startDate || !event?.summary) return;
                if (startDate > todayStr && startDate <= rangeEndStr) {
                  nextEvents.push({
                    id: `google-${startDate}-${String(event.summary)}`,
                    date: startDate,
                    title: String(event.summary),
                    source: 'Google',
                  });
                }
              });
            }
          } else {
            console.error('Bu ay etkinlikleri için Google Calendar API hatası:', response.status);
          }
        } catch (apiError) {
          console.error('Bu ay Google özel günleri çekilirken hata:', apiError);
        }
      }
    } catch (error) {
      console.error('Bu ay yaklaşan etkinlikler yüklenirken hata:', error);
    }

    const uniqueSorted = Array.from(
      new Map(
        nextEvents
          .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
          .map((event) => [event.id, event])
      ).values()
    );
    setUpcomingMonthlyEvents(uniqueSorted);
  }, [authLoading, birthday, isGuest, user?.uid]);

  useFocusEffect(
    useCallback(() => {
      if (authLoading) return;
      loadTodaysEvents();
      loadUpcomingMonthlyEvents();
      // Hedefleri de yeniden yükleyebiliriz, eğer başka bir yerden değiştirildiyse
      // loadGoals(); // Zaten isFocused bağımlılığı ile yukarıda var
    }, [authLoading, loadTodaysEvents, loadUpcomingMonthlyEvents])
  );

  const handleTogglePinGoal = async (idToPin: string) => {
    const updatedGoals = goals.map(goal => goal.id === idToPin ? { ...goal, isPinned: !goal.isPinned } : goal);
    setGoals(updatedGoals);
    await setStorageJson(GOAL_KEY, updatedGoals);
  };

  const scheduleCountdownNotifications = async (countdown: CountdownItem) => {
    const notifications = await loadNotificationsModule();
    if (!notifications) return;
    const { id, title, targetDate } = countdown;
    const targetTime = new Date(targetDate).getTime();
    const now = Date.now();
    const initialDuration = targetTime - now;

    const formatShortDuration = (ms: number): string => {
      if (ms <= 0) return "0d"; let totalSeconds = Math.floor(ms / 1000); if (totalSeconds < 1) return "<1sn";
      const d = Math.floor(totalSeconds / 86400); totalSeconds %= 86400;
      const h = Math.floor(totalSeconds / 3600); totalSeconds %= 3600;
      const m = Math.floor(totalSeconds / 60); const s = totalSeconds % 60;
      let p: string[] = []; if (d > 0) p.push(`${d}g`); if (h > 0) p.push(`${h}s`);
      if (m > 0 && d === 0) p.push(`${m}d`); if (s > 0 && d === 0 && h === 0) p.push(`${s}sn`);
      if (p.length === 0) { if (m > 0) return `${m}d`; return `${Math.max(1, Math.floor(ms/1000))}sn`; }
      return p.join(' ');
    };

    const alwaysSchedule = [{ timeBefore: 0, label: "bitti", identifierSuffix: "end" }];
    let intermediateNotificationsToSchedule: { timeBefore: number; label: string; identifierSuffix: string }[] = [];
    const ONE_MINUTE_MS = 60000, FIVE_MINUTES_MS = 300000, TEN_MINUTES_MS = 600000, FIFTEEN_MINUTES_MS = 900000;
    const THIRTY_MINUTES_MS = 1800000, ONE_HOUR_MS = 3600000, TWO_HOURS_MS = 7200000, SIX_HOURS_MS = 21600000;
    const TWELVE_HOURS_MS = 43200000, ONE_DAY_MS = 86400000, TWO_DAYS_MS = 172800000;
    const halfTimeMs = initialDuration / 2;
    const halfTimeNotification = { timeBefore: halfTimeMs, label: `yarı zaman (${formatShortDuration(halfTimeMs)})`, identifierSuffix: 'half' };

    if (initialDuration > TWO_DAYS_MS) {
        intermediateNotificationsToSchedule = [
            { timeBefore: TWO_DAYS_MS, label: "2 gün", identifierSuffix: "2day" }, { timeBefore: ONE_DAY_MS, label: "1 gün", identifierSuffix: "1day" },
            { timeBefore: TWELVE_HOURS_MS, label: "12 saat", identifierSuffix: "12hr" }, { timeBefore: SIX_HOURS_MS, label: "6 saat", identifierSuffix: "6hr" },
            { timeBefore: ONE_HOUR_MS, label: "1 saat", identifierSuffix: "1hr" }, { timeBefore: THIRTY_MINUTES_MS, label: "30 dakika", identifierSuffix: "30min" },
        ];
    } else if (initialDuration > ONE_DAY_MS) {
        intermediateNotificationsToSchedule = [
            { timeBefore: ONE_DAY_MS, label: "24 saat", identifierSuffix: "24hr" }, { timeBefore: TWELVE_HOURS_MS, label: "12 saat", identifierSuffix: "12hr" },
            { timeBefore: SIX_HOURS_MS, label: "6 saat", identifierSuffix: "6hr" }, { timeBefore: ONE_HOUR_MS, label: "1 saat", identifierSuffix: "1hr" },
            { timeBefore: THIRTY_MINUTES_MS, label: "30 dakika", identifierSuffix: "30min" }, { timeBefore: TEN_MINUTES_MS, label: "10 dakika", identifierSuffix: "10min" },
        ];
    } else if (initialDuration > SIX_HOURS_MS) {
        intermediateNotificationsToSchedule = [
            { timeBefore: TWO_HOURS_MS, label: "2 saat", identifierSuffix: "2hr" }, { timeBefore: ONE_HOUR_MS, label: "1 saat", identifierSuffix: "1hr" },
            { timeBefore: THIRTY_MINUTES_MS, label: "30 dakika", identifierSuffix: "30min" }, { timeBefore: TEN_MINUTES_MS, label: "10 dakika", identifierSuffix: "10min" },
        ];
        if (halfTimeMs > TEN_MINUTES_MS && halfTimeMs < initialDuration * 0.95 && halfTimeMs >= ONE_MINUTE_MS) intermediateNotificationsToSchedule.push(halfTimeNotification);
    } else if (initialDuration > TWO_HOURS_MS) {
        intermediateNotificationsToSchedule = [
            { timeBefore: ONE_HOUR_MS, label: "1 saat", identifierSuffix: "1hr" }, { timeBefore: THIRTY_MINUTES_MS, label: "30 dakika", identifierSuffix: "30min" },
            { timeBefore: TEN_MINUTES_MS, label: "10 dakika", identifierSuffix: "10min" }, { timeBefore: FIVE_MINUTES_MS, label: "5 dakika", identifierSuffix: "5min" },
        ];
        if (halfTimeMs > FIVE_MINUTES_MS && halfTimeMs < initialDuration * 0.95 && halfTimeMs >= ONE_MINUTE_MS) intermediateNotificationsToSchedule.push(halfTimeNotification);
    } else if (initialDuration > ONE_HOUR_MS) {
        intermediateNotificationsToSchedule = [
            { timeBefore: THIRTY_MINUTES_MS, label: "30 dakika", identifierSuffix: "30min" }, { timeBefore: FIFTEEN_MINUTES_MS, label: "15 dakika", identifierSuffix: "15min" },
            { timeBefore: FIVE_MINUTES_MS, label: "5 dakika", identifierSuffix: "5min" }, { timeBefore: ONE_MINUTE_MS, label: "1 dakika", identifierSuffix: "1min" },
        ];
    } else if (initialDuration > THIRTY_MINUTES_MS) {
        intermediateNotificationsToSchedule = [
            { timeBefore: FIFTEEN_MINUTES_MS, label: "15 dakika", identifierSuffix: "15min" }, { timeBefore: FIVE_MINUTES_MS, label: "5 dakika", identifierSuffix: "5min" },
            { timeBefore: ONE_MINUTE_MS, label: "1 dakika", identifierSuffix: "1min" },
        ];
    } else if (initialDuration > FIVE_MINUTES_MS) {
        intermediateNotificationsToSchedule = [ { timeBefore: FIVE_MINUTES_MS, label: "5 dakika", identifierSuffix: "5min" }, { timeBefore: ONE_MINUTE_MS, label: "1 dakika", identifierSuffix: "1min" }];
    } else {
        if (initialDuration >= ONE_MINUTE_MS) { intermediateNotificationsToSchedule = [{ timeBefore: ONE_MINUTE_MS, label: "1 dakika", identifierSuffix: "1min" }]; }
        else { intermediateNotificationsToSchedule = []; }
    }

    intermediateNotificationsToSchedule = intermediateNotificationsToSchedule
        .filter(n => n.timeBefore < initialDuration && n.timeBefore >= ONE_MINUTE_MS)
        .sort((a, b) => b.timeBefore - a.timeBefore)
        .filter((notification, index, self) => index === self.findIndex((n) => n.identifierSuffix === notification.identifierSuffix));

    const allNotificationsToSchedule = [...alwaysSchedule, ...intermediateNotificationsToSchedule];

    for (const { timeBefore, label, identifierSuffix } of allNotificationsToSchedule) {
      if (isNaN(timeBefore) || (timeBefore < 1000 && timeBefore !== 0)) {
          if (timeBefore !== 0) { console.log(`Geçersiz timeBefore (${timeBefore}ms) atlandı: ${title} - ${label}`); }
          continue;
      }
      const triggerTime = targetTime - timeBefore;
      if (triggerTime > now) {
        const notificationId = `${id}-${identifierSuffix}`;
        let bodyText = (identifierSuffix === "end")
          ? tx(`"${title}" geri sayımı bitti!`, `"${title}" countdown is over!`)
          : tx(`"${title}" için son ${label} kaldı!`, `${label} remaining for "${title}"!`);
        try {
          await notifications.scheduleNotificationAsync({
            content: { title: tx(`Geri Sayım: ${title}`, `Countdown: ${title}`), body: bodyText, sound: 'default', data: { countdownId: id }, ...(Platform.OS === 'android' && { channelId: COUNTDOWN_NOTIFICATION_CHANNEL_ID }) },
            identifier: notificationId,
            trigger: { type: 'date', date: new Date(triggerTime) } as any,
          });
          console.log(`Bildirim planlandı: ${title} (${label}) -> ${new Date(triggerTime)}`);
        } catch (e) { console.error(`Bildirim planlama hatası (${title} - ${label}):`, e); }
      } else { console.log(`Bildirim zamanı geçmiş: ${title} (${label})`); }
    }
  };

  const cancelCountdownNotifications = async (countdownId: string) => {
    const notifications = await loadNotificationsModule();
    if (!notifications) return;
    const suffixes = ["start", "end", "1min", "5min", "10min", "15min", "30min", "1hr", "2hr", "6hr", "12hr", "1day", "2day", "24hr", "half"];
    for (const suffix of suffixes) {
      await notifications.cancelScheduledNotificationAsync(`${countdownId}-${suffix}`);
      console.log(`İptal edilen bildirim: ${countdownId}-${suffix}`);
    }
  };

  const handleSetCountdown = async () => {
    const countdownTitle = tempCountdownTitle.trim() === '' ? tx("Yeni Geri Sayım", "New Countdown") : tempCountdownTitle.trim();
    if (!tempCountdownDateObj) { Alert.alert(tx("Hata", "Error"), tx("Lütfen geçerli bir tarih ve saat girin.", "Please enter a valid date and time.")); return; }
    const targetDate = new Date(tempCountdownDateObj.valueOf());
    if (targetDate.getTime() <= new Date().getTime()) { Alert.alert(tx("Hata", "Error"), tx("Geçmiş bir tarih için geri sayım ayarlanamaz.", "Cannot set a countdown for a past date.")); return; }
    const newCountdown: CountdownItem = { id: Date.now().toString(), title: countdownTitle, targetDate: targetDate };
    const updatedCountdowns = [...countdowns, newCountdown];
    setCountdowns(updatedCountdowns);
    await setStorageJson(COUNTDOWNS_ARRAY_KEY, updatedCountdowns);
    const notifications = await loadNotificationsModule();
    if (notifications) {
      try {
        await notifications.scheduleNotificationAsync({
            content: { title: tx(`Geri Sayım Başladı: ${newCountdown.title}`, `Countdown Started: ${newCountdown.title}`), body: tx(`"${newCountdown.title}" için geri sayım başladı! Hedef: ${newCountdown.targetDate.toLocaleString('tr-TR')}`, `Countdown for "${newCountdown.title}" started! Target: ${newCountdown.targetDate.toLocaleString(language === 'en' ? 'en-US' : 'tr-TR')}`), sound: 'default', data: { countdownId: newCountdown.id }, ...(Platform.OS === 'android' && { channelId: COUNTDOWN_NOTIFICATION_CHANNEL_ID }) },
            identifier: `${newCountdown.id}-start`,
            trigger: { type: 'date', date: new Date(Date.now() + 2000) } as any,
        });
      } catch (e) { console.error("Başlangıç bildirimi planlama hatası:", e); }
    }
    await scheduleCountdownNotifications(newCountdown);
    setCountdownModalVisible(false);
    setTempCountdownTitle('');
    const now = new Date();
    setTempCountdownDateObj(now);
    setTempCountdownTime(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
  };

  const handleDeleteCountdown = async (idToDelete: string) => {
    Alert.alert(tx("Geri Sayımı Sil", "Delete Countdown"), tx("Bu geri sayımı silmek istediğinizden emin misiniz?", "Are you sure you want to delete this countdown?"), [
      { text: tx("İptal", "Cancel"), style: "cancel" },
      { text: tx("Sil", "Delete"), onPress: async () => {
          const targetCountdown = countdowns.find(cd => cd.id === idToDelete);
          await cancelCountdownNotifications(idToDelete);
          const updatedCountdowns = countdowns.filter(cd => cd.id !== idToDelete);
          setCountdowns(updatedCountdowns);
          await setStorageJson(COUNTDOWNS_ARRAY_KEY, updatedCountdowns);
          if (targetCountdown) {
            await appendArchiveItems(createArchiveItem({
              source: 'countdown',
              reason: 'deleted',
              title: targetCountdown.title,
              originalId: targetCountdown.id,
              date: targetCountdown.targetDate.toISOString().slice(0, 10),
              payload: targetCountdown,
            }));
          }
      }, style: "destructive" }
    ]);
  };

  const handleConfirmDateTime = (selectedDateValue: Date) => {
    if (dateTimePickerMode === 'date') {
      const newSelectedDate = new Date(selectedDateValue.valueOf());
      const currentHour = tempCountdownDateObj.getHours();
      const currentMinute = tempCountdownDateObj.getMinutes();
      newSelectedDate.setHours(currentHour, currentMinute, 0, 0);
      setTempCountdownDateObj(newSelectedDate);
    } else if (dateTimePickerMode === 'time') {
      const newTimeFromPicker = selectedDateValue; // Saat seçiciden gelen saat/dakika bilgisi (tarih kısmı bugünün tarihi olabilir)
      const originalDateObject = tempCountdownDateObj; // Üzerinde çalışılan mevcut tarih ve (eski) saat

      const originalHour = originalDateObject.getHours();
      const originalMinute = originalDateObject.getMinutes();

      const newHour = newTimeFromPicker.getHours();
      const newMinute = newTimeFromPicker.getMinutes();

      // Yeni saati, üzerinde çalışılan tarihe uygula
      const prospectiveTargetDate = new Date(originalDateObject.valueOf());
      prospectiveTargetDate.setHours(newHour, newMinute, 0, 0);

      // Eğer yeni seçilen saat, aynı gün için önceki saatten daha erkense, tarihi bir gün ileri al
      if (newHour < originalHour || (newHour === originalHour && newMinute < originalMinute)) {
        prospectiveTargetDate.setDate(prospectiveTargetDate.getDate() + 1);
      }

      setTempCountdownDateObj(prospectiveTargetDate);

      // Görüntülenen saat metnini güncelle
      const hoursStr = String(newHour).padStart(2, '0');
      const minutesStr = String(newMinute).padStart(2, '0');
      setTempCountdownTime(`${hoursStr}:${minutesStr}`);
    }
    setDateTimePickerVisible(false);
  };

  const hideDateTimePicker = () => setDateTimePickerVisible(false);
  const formatDateForDisplay = (date: Date) => `${String(date.getDate()).padStart(2, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${date.getFullYear()}`;
  const openDatePicker = () => { setDateTimePickerMode('date'); setDateTimePickerVisible(true); };
  const openTimePicker = () => { setDateTimePickerMode('time'); setDateTimePickerVisible(true); };

  // Pinlenmiş hedefleri üste alacak şekilde sırala
  const sortedGoals = React.useMemo(() => {
    return [...goals].sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      // Eğer ikisi de pinli veya ikisi de pinli değilse, eklenme zamanına göre sırala (yeniler üste)
      if (a.isPinned === b.isPinned) {
        return b.createdAt - a.createdAt;
      }
      return 0;
    });
  }, [goals]);
  const checklistCategories = React.useMemo(
    () => Array.from(new Set(weeklyChecklist.map((item) => normalizeChecklistCategory(item.category)).filter(Boolean))),
    [weeklyChecklist]
  );
  const todayFocusedChecklist = React.useMemo(
    () => weeklyChecklist.filter((item) => !item.done && item.focusToday && !isChecklistItemDeferred(item)),
    [weeklyChecklist]
  );
  const completedChecklistHistory = React.useMemo(
    () => weeklyChecklist
      .filter((item) => item.done && item.completedAt)
      .sort((left, right) => (right.completedAt || 0) - (left.completedAt || 0))
      .slice(0, 5),
    [weeklyChecklist]
  );
  const scopeFilteredChecklist = React.useMemo(
    () => activeChecklistScope === 'today'
      ? weeklyChecklist.filter((item) => !item.done && item.focusToday && !isChecklistItemDeferred(item))
      : weeklyChecklist,
    [activeChecklistScope, weeklyChecklist]
  );
  const filteredChecklist = React.useMemo(
    () => activeChecklistCategoryFilter === 'all'
      ? scopeFilteredChecklist
      : scopeFilteredChecklist.filter((item) => normalizeChecklistCategory(item.category) === activeChecklistCategoryFilter),
    [activeChecklistCategoryFilter, scopeFilteredChecklist]
  );
  const collapsedChecklistSource = React.useMemo(
    () => filteredChecklist.filter((item) => !item.done),
    [filteredChecklist]
  );
  const collapsedChecklistPreview = React.useMemo(
    () => collapsedChecklistSource.slice(0, 4),
    [collapsedChecklistSource]
  );
  const visibleChecklist = isChecklistExpanded ? filteredChecklist : collapsedChecklistPreview;
  const hiddenChecklistCount = Math.max(collapsedChecklistSource.length - visibleChecklist.length, 0);
  const totalChecklistDuration = React.useMemo(
    () => weeklyChecklist.reduce((total, item) => total + (item.durationMinutes || 0), 0),
    [weeklyChecklist]
  );
  const pendingChecklistDuration = React.useMemo(
    () => weeklyChecklist.filter((item) => !item.done).reduce((total, item) => total + (item.durationMinutes || 0), 0),
    [weeklyChecklist]
  );
  const deferredChecklistCount = React.useMemo(
    () => weeklyChecklist.filter((item) => isChecklistItemDeferred(item)).length,
    [weeklyChecklist]
  );
  const handleMoveChecklistItem = async (itemId: string, direction: 'up' | 'down') => {
    const currentIndex = weeklyChecklist.findIndex((item) => item.id === itemId);
    if (currentIndex < 0) return;
    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= weeklyChecklist.length) return;
    const updated = [...weeklyChecklist];
    const [moved] = updated.splice(currentIndex, 1);
    updated.splice(targetIndex, 0, moved);
    const sorted = sortChecklistByCompletion(updated);
    setWeeklyChecklist(sorted);
    await setStorageJson(WEEKLY_CHECKLIST_KEY, sorted);
  };
  const handleChecklistExpandedToggle = async () => {
    const nextValue = !isChecklistExpanded;
    setIsChecklistExpanded(nextValue);
    await setStorageJson(CHECKLIST_EXPANDED_KEY, nextValue);
  };
  return (
    <AppScreen contentStyle={styles.screenContent}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.inner}>
          <AppHeader title={tx('Anasayfa', 'Home')} icon="home-outline" />
          <Image
            source={require('../../assets/images/icon.png')}
            style={styles.mainAppIcon}
          />
          <Text style={styles.greetingText}>{greeting}</Text>

          {todaysSpecialEvents.length > 0 && (
            <AppCard style={styles.sectionContainer}>
              <Text style={styles.sectionTitle}>{tx('Bugüne Özel', 'Special for Today')}</Text>
              {todaysSpecialEvents.map((event) => (
                <View key={event.id} style={styles.infoBox}>
                  <Ionicons name="sparkles" size={20} color="#FFD700" />
                  <Text style={styles.infoText}>{`${formatEventDateLabel(event.date, language)} • ${event.title}`}</Text>
                </View>
              ))}
            </AppCard>
          )}

          <AppCard style={styles.sectionContainer}>
            <Text style={styles.sectionTitle}>{tx('30 Gün İçindeki Etkinlikler', 'Events in the Next 30 Days')}</Text>
            <Text style={styles.upcomingEventsHint}>
              {upcomingMonthlyEvents.length > 0
                ? tx('Tüm 30 gün burada kronolojik olarak durur. Sağa kaydırarak hepsini görebilirsin.', 'The full 30-day timeline is here. Swipe horizontally to see all events.')
                : tx('Bu alanda önümüzdeki 30 günün tamamı görünür.', 'This area shows the full next 30 days.')}
            </Text>
            {availableUpcomingFilters.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.upcomingFiltersRow}
                style={styles.upcomingFiltersScroll}
              >
                {availableUpcomingFilters.map((filter) => {
                  const isActive = activeUpcomingFilter === filter;
                  return (
                    <Text
                      key={filter}
                      onPress={() => setActiveUpcomingFilter(filter)}
                      style={[styles.upcomingFilterChip, isActive ? styles.upcomingFilterChipActive : null]}
                    >
                      {getUpcomingFilterLabel(filter, language)}
                    </Text>
                  );
                })}
              </ScrollView>
            ) : null}
            {upcomingMonthlyEvents.length > 0 ? (
              filteredUpcomingMonthlyEvents.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.upcomingEventsScrollContent}
                >
                  {filteredUpcomingMonthlyEvents.map((event) => (
                    <View key={event.id} style={styles.upcomingEventCard}>
                      <View style={styles.upcomingEventCardTop}>
                        <View style={styles.upcomingEventDatePill}>
                          <Ionicons name="calendar-number-outline" size={16} color="#B8D4FF" />
                          <Text style={styles.upcomingEventDateText}>{formatEventDateLabel(event.date, language, event.endDate)}</Text>
                        </View>
                        <Text style={styles.upcomingEventWindowLabel}>{getUpcomingWindowLabel(todayDateKey, event.date, language)}</Text>
                      </View>
                      <Text style={styles.upcomingEventTitle} numberOfLines={3}>
                        {event.title}
                      </Text>
                      <View style={styles.upcomingEventFooter}>
                        {event.collectionId ? (
                          <View
                            style={[
                              styles.upcomingEventCollectionBadge,
                              getUpcomingCollectionColors(event.collectionId),
                            ]}
                          >
                            <Text style={[styles.upcomingEventCollectionText, { color: getUpcomingCollectionColors(event.collectionId).textColor }]}>
                              {getUpcomingCollectionLabel(event.collectionId, language)}
                            </Text>
                          </View>
                        ) : null}
                        <Text
                          style={[
                            styles.eventSourceBadge,
                            styles.upcomingEventSourceBadge,
                            event.collectionId ? styles.upcomingHiddenBadge : null,
                            event.source === 'Google'
                              ? styles.eventSourceGoogle
                              : event.source === 'Özel Gün'
                                ? styles.eventSourceSpecialDay
                                : event.source === 'Hafta'
                                  ? styles.eventSourceSpecialWeek
                                  : styles.eventSourcePersonal,
                          ]}
                        >
                          {getUpcomingSourceLabel(event.source, language)}
                        </Text>
                        {event.recurring ? (
                          <Text style={[styles.eventSourceBadge, styles.upcomingRecurringBadge]}>
                            {tx('Yinelenen', 'Recurring')}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  ))}
                </ScrollView>
              ) : (
                <View style={styles.upcomingEmptyState}>
                  <Ionicons name="funnel-outline" size={18} color="#8FD0FF" />
                  <Text style={styles.upcomingEmptyStateText}>
                    {tx('Bu etikette gösterilecek etkinlik yok.', 'There are no events for this filter.')}
                  </Text>
                </View>
              )
            ) : (
              <Text style={styles.infoText}>{tx('Önümüzdeki 30 gün için etkinlik görünmüyor.', 'No events in the next 30 days.')}</Text>
            )}
          </AppCard>

          <View style={styles.hiddenLegacySection}>
            <AppCard style={styles.sectionContainer}>
            <Text style={styles.sectionTitle}>{tx("Bugünün/Bu Haftanın Hedefi", "Today's/This Week's Goal")}</Text>
            <AppInput style={styles.goalInput} placeholder={tx('Yeni bir hedef yaz...', 'Write a new goal...')} value={tempGoal} onChangeText={setTempGoal} />
            <AppButton title={tx('Hedef Ekle', 'Add Goal')} onPress={handleAddGoal} style={styles.saveGoalButton} />

            {goals.length > 0 ? (
              <View style={styles.goalsListContainer}>
                {sortedGoals.map((goalItem) => (
                  <View key={goalItem.id} style={styles.goalListItem}>
                    <AppIconButton
                      onPress={() => handleTogglePinGoal(goalItem.id)}
                      style={styles.flagPinButton}
                      icon={(
                        <Ionicons
                          name={goalItem.isPinned ? "flag" : "flag-outline"}
                          size={22}
                          color={goalItem.isPinned ? "#007AFF" : "#00CF57"}
                        />
                      )}
                    />
                    <View style={styles.goalTextContainer}>
                      <Text style={styles.goalText}>{goalItem.text}</Text>
                      <Text style={styles.goalCreatedAtText}>{tx('Oluşturulma', 'Created')}: {formatDateTime(goalItem.createdAt)}</Text>
                    </View>
                    <AppIconButton
                      onPress={() => handleDeleteGoal(goalItem.id)}
                      style={styles.deleteGoalButton}
                      icon={<Ionicons name="trash-outline" size={22} color="#ff3b30" />}
                    />
                  </View>
                ))}
              </View>
            ) : null}
          </AppCard>

          <AppCard style={styles.sectionContainer}>
            <Text style={styles.sectionTitle}>{tx('Haftalık Checklist', 'Weekly Checklist')}</Text>
            <AppInput style={styles.goalInput} placeholder={tx('Haftalık bir madde ekle...', 'Add a weekly item...')} value={tempChecklistItem} onChangeText={setTempChecklistItem} />
            <AppButton title={tx('Checklist Maddesi Ekle', 'Add Checklist Item')} onPress={handleAddChecklistItem} style={styles.saveGoalButton} />
            {weeklyChecklist.length > 0 ? (
              <View style={styles.goalsListContainer}>
                {weeklyChecklist.map((item) => (
                  <View key={item.id} style={styles.checklistItem}>
                    <AppIconButton
                      onPress={() => handleToggleChecklistItem(item.id)}
                      style={styles.checklistToggleButton}
                      icon={<Ionicons name={item.done ? "checkmark-circle" : "ellipse-outline"} size={20} color={item.done ? "#34C759" : "#A0A0A0"} />}
                    />
                    <View style={styles.goalTextContainer}>
                      <Text style={[styles.checklistText, item.done ? styles.checklistDoneText : null]}>{item.text}</Text>
                    </View>
                    <AppIconButton
                      onPress={() => handleDeleteChecklistItem(item.id)}
                      style={styles.deleteGoalButton}
                      icon={<Ionicons name="trash-outline" size={22} color="#ff3b30" />}
                    />
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.infoText}>{tx('Henüz checklist maddesi yok.', 'No checklist items yet.')}</Text>
            )}
            </AppCard>
          </View>

          <AppCard style={styles.sectionContainer}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, styles.sectionHeaderTitle]}>{tx('Checklist', 'Checklist')}</Text>
              <Pressable style={styles.sectionToggleButton} onPress={() => { void handleChecklistExpandedToggle(); }}>
                <Text style={styles.sectionToggleButtonText}>{isChecklistExpanded ? tx('Daralt', 'Collapse') : tx('Aç', 'Open')}</Text>
              </Pressable>
            </View>
            {isChecklistExpanded ? (
              <>
                <View style={styles.checklistComposerCard}>
                  <AppInput style={[styles.goalInput, styles.checklistPrimaryInput]} placeholder={tx('Checklist maddesi...', 'Checklist item...')} value={tempChecklistItem} onChangeText={setTempChecklistItem} />
                  <View style={styles.checklistComposerRow}>
                    <AppInput style={[styles.goalInput, styles.checklistCategoryInput]} placeholder={tx('Kategori', 'Category')} value={tempChecklistCategory} onChangeText={setTempChecklistCategory} />
                    <AppButton title={editingChecklistId ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} onPress={handleAddChecklistItem} style={styles.checklistQuickAddButton} />
                  </View>
                  <AppInput
                    style={[styles.goalInput, styles.checklistNoteInput]}
                    placeholder={tx('Not (opsiyonel)', 'Note (optional)')}
                    value={tempChecklistNote}
                    onChangeText={setTempChecklistNote}
                    multiline
                    numberOfLines={3}
                    textAlignVertical="top"
                  />
                  <View style={styles.checklistComposerOptionRow}>
                    <Pressable
                      style={[styles.checklistOptionChip, tempChecklistFocusToday ? styles.checklistOptionChipActive : null]}
                      onPress={() => setTempChecklistFocusToday((current) => !current)}
                    >
                      <Ionicons name="sunny-outline" size={14} color={tempChecklistFocusToday ? '#EAF4FF' : '#9FB0CA'} />
                      <Text style={[styles.checklistOptionChipText, tempChecklistFocusToday ? styles.checklistOptionChipTextActive : null]}>
                        {tx('Bugün odağı', 'Today focus')}
                      </Text>
                    </Pressable>
                  </View>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.checklistDurationScroll} contentContainerStyle={styles.checklistDurationRow}>
                  {CHECKLIST_DURATION_PRESETS.map((preset) => {
                    const isActive = tempChecklistDurationPreset === preset.id;
                    return (
                      <Pressable key={preset.id} style={[styles.checklistDurationPresetChip, isActive ? styles.checklistDurationPresetChipActive : null]} onPress={() => setTempChecklistDurationPreset((current) => current === preset.id ? '' : preset.id)}>
                        <Text style={[styles.checklistDurationPresetText, isActive ? styles.checklistDurationPresetTextActive : null]}>{language === 'en' ? preset.labelEn : preset.labelTr}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                {editingChecklistId ? (
                  <AppButton title={tx('Düzenlemeyi İptal Et', 'Cancel Editing')} variant="secondary" onPress={handleCancelEditChecklistItem} style={styles.checklistCancelButton} />
                ) : null}
              </>
            ) : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.checklistCategoriesScroll} contentContainerStyle={styles.checklistCategoriesRow}>
              <Pressable style={[styles.checklistFilterChip, activeChecklistCategoryFilter === 'all' ? styles.checklistFilterChipActive : null]} onPress={() => setActiveChecklistCategoryFilter('all')}>
                <Text style={[styles.checklistFilterChipText, activeChecklistCategoryFilter === 'all' ? styles.checklistFilterChipTextActive : null]}>{tx('Tümü', 'All')}</Text>
              </Pressable>
              <Pressable style={[styles.checklistFilterChip, activeChecklistScope === 'today' ? styles.checklistFilterChipActive : null]} onPress={() => setActiveChecklistScope((current) => current === 'today' ? 'all' : 'today')}>
                <Text style={[styles.checklistFilterChipText, activeChecklistScope === 'today' ? styles.checklistFilterChipTextActive : null]}>{tx('Bugün', 'Today')}</Text>
              </Pressable>
              {checklistCategories.map((category) => {
                const isActive = activeChecklistCategoryFilter === category;
                const tone = getChecklistCategoryTone(category);
                return (
                  <View key={`filter-${category}`} style={[styles.checklistCategoryChip, {
                    backgroundColor: isActive ? tone.activeBackgroundColor : tone.backgroundColor,
                    borderColor: isActive ? tone.activeBorderColor : tone.borderColor,
                  }]}>
                    <Pressable style={styles.checklistCategoryLabelButton} onPress={() => setActiveChecklistCategoryFilter((current) => current === category ? 'all' : category)}>
                      <Text style={[styles.checklistCategoryChipText, { color: isActive ? tone.textColor : '#D6E3FA' }]}>{category}</Text>
                    </Pressable>
                    <Pressable style={[styles.checklistCategoryDeleteButton, { backgroundColor: isActive ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.08)' }]} onPress={() => { void handleDeleteChecklistCategory(category); }}>
                      <Ionicons name="close" size={14} color={isActive ? tone.textColor : '#B7C2D6'} />
                    </Pressable>
                  </View>
                );
              })}
            </ScrollView>
            {todayFocusedChecklist.length > 0 ? (
              <View style={styles.checklistTodayPanel}>
                <View style={styles.checklistTodayPanelHeader}>
                  <View style={styles.checklistTodayPanelTitleWrap}>
                    <View style={styles.checklistTodayPanelIcon}>
                      <Ionicons name="sunny-outline" size={16} color="#FFE7A3" />
                    </View>
                    <View style={styles.goalTextContainer}>
                      <Text style={styles.checklistTodayPanelTitle}>{tx('Bugün modu', 'Today mode')}</Text>
                      <Text style={styles.checklistTodayPanelSubtitle}>{tx('Sadece bugün odaklanacakların', 'Only what you want to focus on today')}</Text>
                    </View>
                  </View>
                  <Text style={styles.checklistTodayPanelCount}>{tx(`${todayFocusedChecklist.length} odak`, `${todayFocusedChecklist.length} focus`)}</Text>
                </View>
                <View style={styles.checklistTodayStatsRow}>
                  <View style={styles.checklistTodayStatCard}>
                    <Text style={styles.checklistTodayStatValue}>{todayFocusedChecklist.length}</Text>
                    <Text style={styles.checklistTodayStatLabel}>{tx('Bugün odak', 'Today focus')}</Text>
                  </View>
                  <View style={styles.checklistTodayStatCard}>
                    <Text style={styles.checklistTodayStatValue}>{deferredChecklistCount}</Text>
                    <Text style={styles.checklistTodayStatLabel}>{tx('Yarına taşınan', 'Deferred')}</Text>
                  </View>
                </View>
                {todayFocusedChecklist.slice(0, 5).map((item) => (
                  <View key={`today-${item.id}`} style={styles.checklistTodayPanelItemRow}>
                    <View style={styles.checklistTodayPanelBullet} />
                    <Text style={styles.checklistTodayPanelItem}>{item.text}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            {visibleChecklist.length > 0 ? (
              <View style={styles.checklistListContainer}>
                {visibleChecklist.map((item) => {
                  const absoluteIndex = weeklyChecklist.findIndex((entry) => entry.id === item.id);
                  const isFirst = absoluteIndex === 0;
                  const isLast = absoluteIndex === weeklyChecklist.length - 1;
                  const categoryTone = item.category ? getChecklistCategoryTone(item.category) : null;
                  return (
                  <View key={item.id} style={[styles.checklistDraggableItem, isChecklistItemOverdue(item) ? styles.checklistOverdueItem : null]}>
                    <View style={styles.checklistMoveButtons}>
                      <Pressable onPress={() => { void handleMoveChecklistItem(item.id, 'up'); }} disabled={isFirst} style={[styles.checklistMoveButton, isFirst ? styles.checklistMoveButtonDisabled : null]}>
                        <Ionicons name="chevron-up" size={18} color={isFirst ? '#5B6472' : '#8FB9FF'} />
                      </Pressable>
                      <Pressable onPress={() => { void handleMoveChecklistItem(item.id, 'down'); }} disabled={isLast} style={[styles.checklistMoveButton, isLast ? styles.checklistMoveButtonDisabled : null]}>
                        <Ionicons name="chevron-down" size={18} color={isLast ? '#5B6472' : '#8FB9FF'} />
                      </Pressable>
                    </View>
                    <AppIconButton
                      onPress={() => handleToggleChecklistItem(item.id)}
                      style={styles.checklistToggleButton}
                      icon={<Ionicons name={item.done ? "checkmark-circle" : "ellipse-outline"} size={20} color={item.done ? "#34C759" : "#A0A0A0"} />}
                    />
                    <View style={styles.goalTextContainer}>
                      <Text style={[styles.checklistText, item.done ? styles.checklistDoneText : null]}>{item.text}</Text>
                      {item.note ? <Text style={styles.checklistNoteText}>{item.note}</Text> : null}
                      <View style={styles.checklistMetaRow}>
                        {item.category ? <Text style={[styles.checklistMetaChip, categoryTone ? { backgroundColor: categoryTone.backgroundColor, color: categoryTone.textColor } : null]}>{item.category}</Text> : null}
                        {item.durationMinutes ? <Text style={[styles.checklistMetaChip, styles.checklistDurationChip]}>{formatChecklistDuration(item.durationMinutes)}</Text> : null}
                        {item.durationMinutes ? <Text style={[styles.checklistMetaChip, styles.checklistRemainingChip]}>{formatChecklistRemainingTime(item, language)}</Text> : null}
                        {item.focusToday && !item.done ? <Text style={[styles.checklistMetaChip, styles.checklistTodayChip]}>{tx('Bugün', 'Today')}</Text> : null}
                        {isChecklistItemDeferred(item) ? <Text style={[styles.checklistMetaChip, styles.checklistDeferredChip]}>{tx('Yarına taşındı', 'Moved to tomorrow')}</Text> : null}
                        {isChecklistItemOverdue(item) ? <Text style={[styles.checklistMetaChip, styles.checklistOverdueChip]}>{tx('Süre aşıldı', 'Overdue')}</Text> : null}
                      </View>
                      {!item.done ? (
                        <View style={styles.checklistInlineActionRow}>
                          <Pressable style={[styles.checklistInlineActionChip, item.focusToday ? styles.checklistInlineActionChipActive : null]} onPress={() => { void handleToggleChecklistTodayFocus(item.id); }}>
                            <Ionicons name={item.durationMinutes && item.dateOverrideMode === 'today' ? "return-up-back-outline" : "sunny-outline"} size={13} color={item.focusToday ? '#EAF4FF' : '#9FB0CA'} />
                            <Text style={[styles.checklistInlineActionText, item.focusToday ? styles.checklistInlineActionTextActive : null]}>
                              {item.durationMinutes && item.dateOverrideMode === 'today' ? tx('Geri al', 'Undo') : tx('Bugün', 'Today')}
                            </Text>
                          </Pressable>
                          <Pressable style={[styles.checklistInlineActionChip, isChecklistItemDeferred(item) ? styles.checklistInlineActionChipActive : null]} onPress={() => { void handleDeferChecklistItem(item.id); }}>
                            <Ionicons name={isChecklistItemDeferred(item) ? "return-up-back-outline" : "arrow-undo-outline"} size={13} color={isChecklistItemDeferred(item) ? '#EAF4FF' : '#9FB0CA'} />
                            <Text style={[styles.checklistInlineActionText, isChecklistItemDeferred(item) ? styles.checklistInlineActionTextActive : null]}>
                              {isChecklistItemDeferred(item) ? tx('Geri al', 'Undo') : tx('Yarına taşı', 'Move to tomorrow')}
                            </Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                    <AppIconButton
                      onPress={() => handleStartEditChecklistItem(item)}
                      style={styles.checklistEditButton}
                      icon={<Ionicons name="create-outline" size={20} color="#8FB9FF" />}
                    />
                    <AppIconButton
                      onPress={() => handleDeleteChecklistItem(item.id)}
                      style={styles.deleteGoalButton}
                      icon={<Ionicons name="trash-outline" size={22} color="#ff3b30" />}
                    />
                  </View>
                  );
                })}
              </View>
            ) : (
              <Text style={styles.infoText}>
                {isChecklistExpanded
                  ? (activeChecklistScope === 'today'
                    ? tx('Bugün odağına eklenmiş checklist maddesi yok.', 'No checklist items in today focus.')
                    : (activeChecklistCategoryFilter === 'all' ? tx('Henüz checklist maddesi yok.', 'No checklist items yet.') : tx('Bu kategoride checklist maddesi yok.', 'No checklist items in this category.')))
                  : tx('Tamamlanmamış checklist maddesi yok.', 'No incomplete checklist items.')}
              </Text>
            )}
            {hiddenChecklistCount > 0 ? (
              <Text style={styles.checklistCollapsedHintText}>
                {tx(`+${hiddenChecklistCount} madde daha gizli`, `+${hiddenChecklistCount} more items hidden`)}
              </Text>
            ) : null}
            {completedChecklistHistory.length > 0 ? (
              <View style={styles.checklistHistoryCard}>
                <View style={styles.checklistHistoryHeader}>
                  <View style={styles.checklistHistoryTitleWrap}>
                    <View style={styles.checklistHistoryIcon}>
                      <Ionicons name="time-outline" size={15} color="#A9C7FF" />
                    </View>
                    <View>
                      <Text style={styles.checklistHistoryTitle}>{tx('Checklist geçmişi', 'Checklist history')}</Text>
                      <Text style={styles.checklistHistorySubtitle}>{tx('Son tamamlanan maddeler', 'Recently completed items')}</Text>
                    </View>
                  </View>
                  <Text style={styles.checklistHistoryCount}>{completedChecklistHistory.length}</Text>
                </View>
                {completedChecklistHistory.map((item) => (
                  <View key={`history-${item.id}`} style={styles.checklistHistoryItem}>
                    <View style={styles.checklistHistoryCheck}>
                      <Ionicons name="checkmark" size={12} color="#DDFBE8" />
                    </View>
                    <View style={styles.goalTextContainer}>
                      <Text style={styles.checklistHistoryItemTitle}>{item.text}</Text>
                      <Text style={styles.checklistHistoryItemMeta}>{formatChecklistHistoryTime(item.completedAt || item.createdAt || Date.now(), language)}</Text>
                    </View>
                    {item.category ? (
                      <Text style={[styles.checklistMetaChip, {
                        backgroundColor: getChecklistCategoryTone(item.category).backgroundColor,
                        color: getChecklistCategoryTone(item.category).textColor,
                      }]}
                      >
                        {item.category}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}
            {isChecklistExpanded ? (
              <>
                <Text style={styles.checklistHintText}>{tx('Bugün odağı, not, kategori ve yarına taşıma ile checklisti daha rahat yönetebilirsin.', 'Manage your checklist with today focus, notes, categories, and move-to-tomorrow actions.')}</Text>
                <View style={styles.checklistSummaryRow}>
                  <Text style={styles.checklistSummaryText}>{tx('Kategori', 'Categories')}: {checklistCategories.length}</Text>
                  <Text style={styles.checklistSummaryText}>{tx('Toplam süre', 'Total duration')}: {totalChecklistDuration > 0 ? formatChecklistDuration(totalChecklistDuration) : '--'}</Text>
                  <Text style={styles.checklistSummaryText}>{tx('Kalan süre', 'Remaining duration')}: {pendingChecklistDuration > 0 ? formatChecklistDuration(pendingChecklistDuration) : '--'}</Text>
                </View>
              </>
            ) : null}
          </AppCard>

          <AppCard style={styles.sectionContainer}>
            <Text style={styles.sectionTitle}>{tx('Hava Durumu', 'Weather')}</Text>
            {locationError && <Text style={styles.errorText}>{locationError}</Text>}
            <View style={styles.infoBox}>
              <Ionicons name={getSeasonInfo(language).icon} size={24} color="#007AFF" />
              <Text style={styles.infoText}>{tx('Şu an', 'Current season')}: {getSeasonInfo(language).season}</Text>
            </View>
            {weather && weather.current && (
              <View>
                <View style={styles.infoBox}><Ionicons name={getWeatherIconName(weather.current.icon)} size={24} color="#007AFF" /><Text style={styles.infoText}>{tx('Şu Anda', 'Now')}: {weather.city}, {weather.current.temp}, {weather.current.description}</Text></View>
                <View style={styles.infoBox}><Ionicons name="thermometer-outline" size={24} color="#007AFF" /><Text style={styles.infoText}>{tx('Hissedilen', 'Feels like')}: {Math.round(weather.current.feelsLike)}°C • {tx('Nem', 'Humidity')}: %{weather.current.humidity} • {tx('Rüzgar', 'Wind')}: {weather.current.windSpeed.toFixed(1)} {tx('m/sn', 'm/s')}</Text></View>
                <View style={styles.infoBox}><Ionicons name="shirt-outline" size={24} color="#007AFF" /><Text style={styles.infoText}>{getOutfitSuggestion(weather.current.temp, weather.current.description, weather.current.feelsLike, weather.current.windSpeed, weather.current.humidity, weather.current.rainProbability)}</Text></View>
                <View style={styles.outingPlannerBox}>
                  <Text style={styles.outingPlannerTitle}>{tx('Dışarı Çıkış Planı', 'Outing Plan')}</Text>
                  <View style={styles.outingInputsRow}>
                    <AppInput
                      style={styles.outingInput}
                      placeholder={tx('Çıkış (16:00)', 'Go out (16:00)')}
                      value={outingStartTime}
                      onChangeText={(value) => setOutingStartTime(formatHourMinuteInput(value))}
                    />
                    <AppInput
                      style={styles.outingInput}
                      placeholder={tx('Dönüş (21:00)', 'Return (21:00)')}
                      value={outingEndTime}
                      onChangeText={(value) => setOutingEndTime(formatHourMinuteInput(value))}
                    />
                  </View>
                  <View style={styles.outingAdviceRow}>
                    <Ionicons name="walk-outline" size={18} color="#7EB6FF" />
                    <Text style={styles.outingAdviceText}>{outingPlanSuggestion}</Text>
                  </View>
                </View>
              </View>
            )}
            {weather && weather.hourly && weather.hourly.length > 0 && (
              <View style={styles.hourlyForecastContainer}>
                <Text style={styles.hourlyForecastTitle}>{tx('Saatlik Tahminler', 'Hourly Forecast')}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  {weather.hourly.map((item) => (
                    <View key={item.dt} style={styles.hourlyItem}>
                      <Text style={styles.hourlyTime}>{item.time}</Text>
                      <Ionicons name={getWeatherIconName(item.icon)} size={28} color="#FFFFFF" style={styles.hourlyIcon} />
                      <Text style={styles.hourlyTemp}>{item.temp}</Text>
                      <Text style={styles.hourlyDescription} numberOfLines={2}>{item.description}</Text>
                      <View style={styles.hourlyOutfitBox}><Ionicons name="shirt-outline" size={18} color="#00CF57" /><Text style={styles.hourlyOutfitSuggestion} numberOfLines={3}>{item.outfitSuggestion}</Text></View>
                    </View>
                  ))}
                </ScrollView>
              </View>
            )}
            {!weather && !locationError && (<View style={styles.infoBox}><Text style={styles.infoText}>{tx('Hava durumu yükleniyor...', 'Weather is loading...')}</Text></View>)}
          </AppCard>

          <AppCard style={styles.sectionContainer}>
            <Text style={styles.sectionTitle}>{tx('Geri Sayım', 'Countdown')}</Text>
            {countdowns.length > 0 ? (
              countdowns.map(cd => (
                <View key={cd.id} style={styles.countdownItemContainer}>
                  <View style={styles.countdownInfo}><Text style={styles.countdownTitle}>{cd.title}</Text><Text style={styles.countdownDisplay}>{cd.remainingTimeText || tx('Hesaplanıyor...', 'Calculating...')}</Text></View>
                  <AppIconButton onPress={() => handleDeleteCountdown(cd.id)} style={styles.deleteCountdownButton} icon={<Ionicons name="trash-outline" size={24} color="#ff3b30" />} />
                </View>
              ))
            ) : (<Text style={styles.infoText}>{tx('Geri sayım ayarlanmamış.', 'No countdown set.')}</Text>)}
            <AppButton title={tx('Yeni Geri Sayım Ekle', 'Add New Countdown')} style={styles.setCountdownButton} onPress={() => {
              const now = new Date();
              setTempCountdownTitle('');
              setTempCountdownDateObj(now);
              setTempCountdownTime(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
              setCountdownModalVisible(true);
            }} />
          </AppCard>
          <Text style={styles.instructions}>{tx('Kullanmaya başlamak için alttaki sekmelerden birini seçin.', 'Select one of the tabs below to get started.')}</Text>
        </View>
      </ScrollView>

      <Modal animationType="slide" transparent={true} visible={countdownModalVisible} onRequestClose={() => setCountdownModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalView}>
            <Text style={styles.modalTitle}>{tx('Geri Sayım Ayarla', 'Set Countdown')}</Text>
            <AppInput style={styles.modalInput} placeholder={tx('Geri Sayım Başlığı', 'Countdown Title')} value={tempCountdownTitle} onChangeText={setTempCountdownTitle} />
            <AppButton variant="secondary" title={formatDateForDisplay(tempCountdownDateObj)} onPress={openDatePicker} style={styles.datePickerButton} />
            <AppButton variant="secondary" title={tempCountdownTime || tx("Saat Seç (SS:DD)", "Select Time (HH:MM)")} onPress={openTimePicker} style={styles.timePickerButton} />
            <View style={styles.modalButtonContainer}>
              <AppButton title={tx('İptal', 'Cancel')} variant="danger" onPress={() => setCountdownModalVisible(false)} style={styles.modalButtonHalf} />
              <AppButton title={tx('Ayarla', 'Set')} onPress={handleSetCountdown} style={styles.modalButtonHalf} />
            </View>
          </View>
        </View>
      </Modal>

      <DateTimePickerModal isVisible={isDateTimePickerVisible} mode={dateTimePickerMode} date={tempCountdownDateObj} onConfirm={handleConfirmDateTime} onCancel={hideDateTimePicker} minimumDate={dateTimePickerMode === 'date' ? new Date() : undefined} is24Hour={true} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    paddingHorizontal: 0,
    paddingTop: 0,
  },
  container: { flex: 1, backgroundColor: '#000000', justifyContent: 'center' },
  scrollContent: { flexGrow: 1, justifyContent: 'center' },
  inner: { padding: 24, alignItems: 'center' },
  mainAppIcon: {
    width: 120,
    height: 120,
    marginBottom: -30,
    resizeMode: 'contain',
  },
  greetingText: { fontSize: 26, fontWeight: '600', color: '#FFFFFF', textAlign: 'center', marginBottom: 30 },
  hiddenLegacySection: { display: 'none' },
  sectionContainer: { width: '100%', backgroundColor: '#1C1C1E', borderRadius: 10, padding: 20, marginBottom: 25 },
  sectionTitle: { fontSize: 20, fontWeight: 'bold', color: '#007AFF', marginBottom: 15 },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 12,
  },
  sectionHeaderTitle: {
    marginBottom: 0,
  },
  sectionToggleButton: {
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#343844',
    backgroundColor: '#252528',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionToggleButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B7C2D6',
  },
  goalInput: { backgroundColor: '#2C2C2E', color: '#FFFFFF', paddingHorizontal: 15, paddingVertical: 12, borderRadius: 8, fontSize: 16, marginBottom: 10 },
  saveGoalButton: { backgroundColor: '#007AFF', paddingVertical: 10, borderRadius: 8, alignItems: 'center', marginTop: 5, marginBottom: 10 },
  infoBox: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  infoText: { fontSize: 16, color: '#E0E0E0', marginLeft: 10, flexShrink: 1 },
  upcomingEventsHint: {
    fontSize: 13,
    color: '#9AA7BD',
    marginTop: -4,
    marginBottom: 14,
    lineHeight: 18,
  },
  upcomingFiltersScroll: {
    marginBottom: 12,
  },
  upcomingFiltersRow: {
    paddingRight: 8,
  },
  upcomingFilterChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#252528',
    borderWidth: 1,
    borderColor: '#343844',
    color: '#B7C2D6',
    fontSize: 13,
    fontWeight: '700',
    marginRight: 8,
    overflow: 'hidden',
  },
  upcomingFilterChipActive: {
    backgroundColor: '#1D324D',
    borderColor: '#5A92D6',
    color: '#E4F0FF',
  },
  upcomingEventsScrollContent: {
    paddingRight: 8,
  },
  upcomingEventCard: {
    width: 228,
    minHeight: 172,
    marginRight: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#252528',
    borderWidth: 1,
    borderColor: '#31343A',
  },
  upcomingEventCardTop: {
    gap: 10,
    marginBottom: 12,
  },
  upcomingEventDatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#1D324D',
  },
  upcomingEventDateText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D9E9FF',
  },
  upcomingEventWindowLabel: {
    alignSelf: 'flex-start',
    fontSize: 11,
    fontWeight: '700',
    color: '#8FD0FF',
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  upcomingEventTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#F5F7FB',
    lineHeight: 22,
    flex: 1,
  },
  upcomingEventFooter: {
    marginTop: 14,
    flexDirection: 'row',
    justifyContent: 'flex-start',
    flexWrap: 'wrap',
    gap: 8,
  },
  upcomingEmptyState: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: '#252528',
    borderWidth: 1,
    borderColor: '#31343A',
  },
  upcomingEmptyStateText: {
    color: '#C3D3EA',
    fontSize: 14,
    flex: 1,
    lineHeight: 20,
  },
  upcomingEventSourceBadge: {
    marginLeft: 0,
    alignSelf: 'flex-start',
  },
  upcomingHiddenBadge: {
    display: 'none',
  },
  upcomingEventCollectionBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  upcomingEventCollectionText: {
    fontSize: 11,
    fontWeight: '700',
  },
  upcomingRecurringBadge: {
    marginLeft: 0,
    alignSelf: 'flex-start',
    backgroundColor: '#1E2F47',
    color: '#A5B4FC',
  },
  eventSourceBadge: {
    marginLeft: 8,
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    overflow: 'hidden',
  },
  eventSourceGoogle: {
    backgroundColor: '#172A46',
    color: '#93C5FD',
  },
  eventSourcePersonal: {
    backgroundColor: '#281447',
    color: '#DDD6FE',
  },
  eventSourceSpecialDay: {
    backgroundColor: '#4B1832',
    color: '#F9A8D4',
  },
  eventSourceSpecialWeek: {
    backgroundColor: '#083344',
    color: '#7DD3FC',
  },
  errorText: { fontSize: 14, color: '#ff3b30', marginLeft: 10, marginTop: 5 },
  countdownItemContainer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#2C2C2E', padding: 15, borderRadius: 8, marginBottom: 10 },
  countdownInfo: { flex: 1 },
  countdownTitle: { fontSize: 17, fontWeight: '600', color: '#FFFFFF' },
  countdownDisplay: { fontSize: 22, fontWeight: 'bold', color: '#00CF57', textAlign: 'center', marginVertical: 10 },
  setCountdownButton: { backgroundColor: '#007AFF', paddingVertical: 12, borderRadius: 8, alignItems: 'center', marginTop: 10 },
  instructions: { fontSize: 15, color: '#999', textAlign: 'center', marginTop: 40 },
  modalOverlay: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0, 0, 0, 0.7)' },
  modalView: { margin: 20, backgroundColor: '#1C1C1E', borderRadius: 20, padding: 25, alignItems: 'stretch', shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.25, shadowRadius: 4, elevation: 5, width: '90%' },
  modalTitle: { fontSize: 22, fontWeight: 'bold', color: '#FFFFFF', marginBottom: 20, textAlign: 'center' },
  modalInput: { height: 50, backgroundColor: '#2C2C2E', color: '#FFFFFF', paddingHorizontal: 15, borderRadius: 10, fontSize: 16, marginBottom: 15 },
  modalButtonContainer: { flexDirection: 'row', gap: 10, marginTop: 20 },
  modalButtonHalf: { flex: 1 },
  datePickerButton: { height: 50, backgroundColor: '#2C2C2E', borderRadius: 10, justifyContent: 'center', paddingHorizontal: 15, marginBottom: 15 },
  timePickerButton: { height: 50, backgroundColor: '#2C2C2E', borderRadius: 10, justifyContent: 'center', paddingHorizontal: 15, marginBottom: 15 },
  dateTimePickerButtonText: { fontSize: 16, color: '#FFFFFF' },
  deleteCountdownButton: { paddingLeft: 10 },
  hourlyForecastContainer: { marginTop: 20 },
  hourlyForecastTitle: { fontSize: 18, fontWeight: '600', color: '#FFFFFF', marginBottom: 10 },
  hourlyItem: { backgroundColor: '#2C2C2E', borderRadius: 10, padding: 12, marginRight: 10, alignItems: 'center', width: 130, minHeight: 220 },
  hourlyTime: { fontSize: 16, fontWeight: 'bold', color: '#FFFFFF' },
  hourlyIcon: { marginVertical: 8 },
  hourlyTemp: { fontSize: 18, fontWeight: '600', color: '#FFFFFF' },
  hourlyDescription: { fontSize: 13, color: '#b0b0b0', textAlign: 'center', marginTop: 4, minHeight: 30 },
  hourlyOutfitBox: { marginTop: 'auto', alignItems: 'center' },
  hourlyOutfitSuggestion: { fontSize: 12, color: '#00CF57', textAlign: 'center', marginTop: 5 },
  outingPlannerBox: {
    marginTop: 12,
    backgroundColor: '#252528',
    borderRadius: 8,
    padding: 10,
  },
  outingPlannerTitle: {
    color: '#8FB9FF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 8,
  },
  outingInputsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  outingInput: {
    flex: 1,
    height: 42,
    backgroundColor: '#2C2C2E',
    color: '#FFFFFF',
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  outingAdviceRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 8,
  },
  outingAdviceText: {
    color: '#DDE9FF',
    fontSize: 13,
    marginLeft: 8,
    flex: 1,
  },
  goalsListContainer: {
    marginTop: 15,
  },
  checklistListContainer: {
    marginTop: 10,
  },
  checklistComposerCard: {
    backgroundColor: '#18191C',
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
  },
  checklistComposerRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  checklistComposerOptionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  checklistPrimaryInput: {
    marginBottom: 8,
    paddingVertical: 10,
  },
  checklistCategoryInput: {
    flex: 1,
    marginBottom: 0,
    paddingVertical: 10,
  },
  checklistQuickAddButton: {
    minWidth: 88,
    paddingVertical: 10,
    marginTop: 0,
    marginBottom: 0,
  },
  checklistNoteInput: {
    marginTop: 8,
    minHeight: 76,
    paddingTop: 12,
  },
  checklistOptionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#20252D',
    borderWidth: 1,
    borderColor: '#364152',
  },
  checklistOptionChipActive: {
    backgroundColor: '#22405E',
    borderColor: '#7DB7FF',
  },
  checklistOptionChipText: {
    color: '#9FB0CA',
    fontSize: 12,
    fontWeight: '700',
  },
  checklistOptionChipTextActive: {
    color: '#EAF4FF',
  },
  checklistCategoryPresetScroll: {
    marginBottom: 10,
  },
  checklistCategoryPresetRow: {
    paddingRight: 8,
  },
  checklistPresetChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#252528',
    borderWidth: 1,
    borderColor: '#343844',
    marginRight: 8,
  },
  checklistPresetChipActive: {
    backgroundColor: '#1D324D',
    borderColor: '#5A92D6',
  },
  checklistPresetChipText: {
    color: '#B7C2D6',
    fontSize: 13,
    fontWeight: '700',
  },
  checklistPresetChipTextActive: {
    color: '#E4F0FF',
  },
  goalListItem: {
    flexDirection: 'row',
    alignItems: 'flex-start', // Uzun metinler için daha iyi
    backgroundColor: '#2C2C2E',
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
  },
  goalText: {
    fontSize: 16,
    color: '#E0E0E0',
  },
  checklistDoneText: {
    textDecorationLine: 'line-through',
    color: '#7FA38A',
  },
  checklistItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2C2C2E',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 8,
  },
  checklistText: {
    fontSize: 15,
    color: '#E0E0E0',
    lineHeight: 20,
  },
  checklistToggleButton: {
    marginRight: 8,
    padding: 0,
  },
  checklistCategoriesScroll: {
    marginBottom: 10,
  },
  checklistDurationScroll: {
    marginBottom: 10,
  },
  checklistCategoriesRow: {
    paddingRight: 8,
  },
  checklistDurationRow: {
    paddingRight: 8,
  },
  checklistDurationPresetChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#252528',
    borderWidth: 1,
    borderColor: '#343844',
    marginRight: 8,
  },
  checklistDurationPresetChipActive: {
    backgroundColor: '#193526',
    borderColor: '#3FA767',
  },
  checklistDurationPresetText: {
    color: '#B7C2D6',
    fontSize: 13,
    fontWeight: '700',
  },
  checklistDurationPresetTextActive: {
    color: '#DDFBE8',
  },
  checklistCategoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#252528',
    borderWidth: 1,
    borderColor: '#343844',
    marginRight: 8,
  },
  checklistCategoryChipActive: {
    backgroundColor: '#1D324D',
    borderColor: '#5A92D6',
  },
  checklistCategoryLabelButton: {
    paddingRight: 6,
  },
  checklistCategoryDeleteButton: {
    width: 20,
    height: 20,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#30343C',
  },
  checklistCategoryChipText: {
    color: '#B7C2D6',
    fontSize: 13,
    fontWeight: '700',
  },
  checklistCategoryChipTextActive: {
    color: '#E4F0FF',
  },
  checklistFilterChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#252528',
    borderWidth: 1,
    borderColor: '#343844',
    marginRight: 8,
  },
  checklistFilterChipActive: {
    backgroundColor: '#213047',
    borderColor: '#6AA4F8',
  },
  checklistFilterChipText: {
    color: '#B7C2D6',
    fontSize: 13,
    fontWeight: '700',
  },
  checklistFilterChipTextActive: {
    color: '#E6F0FF',
  },
  checklistTodayPanel: {
    backgroundColor: '#141C28',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#2B405B',
    padding: 14,
    marginBottom: 12,
  },
  checklistTodayPanelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
    gap: 10,
  },
  checklistTodayPanelTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  checklistTodayPanelIcon: {
    width: 34,
    height: 34,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#3C341A',
    borderWidth: 1,
    borderColor: '#72652B',
  },
  checklistTodayPanelTitle: {
    color: '#F4F8FF',
    fontSize: 15,
    fontWeight: '800',
  },
  checklistTodayPanelSubtitle: {
    marginTop: 2,
    color: '#92A7C6',
    fontSize: 12,
  },
  checklistTodayPanelCount: {
    color: '#DDEBFF',
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#1F3048',
    overflow: 'hidden',
  },
  checklistTodayStatsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  checklistTodayStatCard: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#1A2432',
    borderWidth: 1,
    borderColor: '#27364A',
  },
  checklistTodayStatValue: {
    color: '#F4F8FF',
    fontSize: 18,
    fontWeight: '800',
  },
  checklistTodayStatLabel: {
    marginTop: 4,
    color: '#8FA5C4',
    fontSize: 11,
    fontWeight: '700',
  },
  checklistTodayPanelItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: '#1A2432',
    borderWidth: 1,
    borderColor: '#243347',
    marginTop: 6,
  },
  checklistTodayPanelBullet: {
    width: 8,
    height: 8,
    borderRadius: 999,
    backgroundColor: '#FFD770',
  },
  checklistTodayPanelItem: {
    color: '#D5E3F8',
    fontSize: 13,
    lineHeight: 20,
    flex: 1,
  },
  checklistCancelButton: {
    marginTop: -2,
    marginBottom: 10,
  },
  checklistDraggableItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#232427',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginBottom: 7,
  },
  checklistDraggableItemActive: {
    backgroundColor: '#323238',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  checklistOverdueItem: {
    borderWidth: 1,
    borderColor: '#8F3A3A',
    backgroundColor: '#3A2326',
  },
  checklistMoveButtons: {
    marginRight: 4,
    gap: 4,
  },
  checklistMoveButton: {
    width: 28,
    height: 22,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#252A33',
  },
  checklistMoveButtonDisabled: {
    backgroundColor: '#1A1E24',
  },
  checklistEditButton: {
    padding: 0,
    marginLeft: 4,
  },
  checklistMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  checklistNoteText: {
    color: '#A4B6D1',
    fontSize: 13,
    lineHeight: 18,
    marginTop: 4,
    backgroundColor: '#1B212C',
    borderWidth: 1,
    borderColor: '#273243',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  checklistMetaChip: {
    backgroundColor: '#1D324D',
    color: '#D9E9FF',
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  checklistDurationChip: {
    backgroundColor: '#1C3A2A',
    color: '#B8F5D0',
  },
  checklistRemainingChip: {
    backgroundColor: '#1D324D',
    color: '#D9E9FF',
  },
  checklistTodayChip: {
    backgroundColor: '#3D3A1E',
    color: '#FFF2B3',
  },
  checklistDeferredChip: {
    backgroundColor: '#2D3446',
    color: '#D7E4FF',
  },
  checklistOverdueChip: {
    backgroundColor: '#6A1E24',
    color: '#FFD5D8',
  },
  checklistInlineActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  checklistInlineActionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#1B212A',
    borderWidth: 1,
    borderColor: '#303B4A',
  },
  checklistInlineActionChipActive: {
    backgroundColor: '#22405E',
    borderColor: '#7DB7FF',
  },
  checklistInlineActionText: {
    color: '#9FB0CA',
    fontSize: 12,
    fontWeight: '700',
  },
  checklistInlineActionTextActive: {
    color: '#EAF4FF',
  },
  checklistHintText: {
    fontSize: 13,
    color: '#9AA7BD',
    lineHeight: 19,
    marginTop: 10,
  },
  checklistCollapsedHintText: {
    fontSize: 12,
    color: '#7F8CA3',
    lineHeight: 18,
    marginTop: 10,
  },
  checklistSummaryRow: {
    marginTop: 12,
    gap: 6,
  },
  checklistSummaryText: {
    color: '#D7E1F1',
    fontSize: 13,
    fontWeight: '600',
  },
  checklistHistoryCard: {
    marginTop: 12,
    padding: 14,
    borderRadius: 18,
    backgroundColor: '#151A22',
    borderWidth: 1,
    borderColor: '#283241',
    gap: 8,
  },
  checklistHistoryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
    gap: 10,
  },
  checklistHistoryTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  checklistHistoryIcon: {
    width: 30,
    height: 30,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1E2940',
    borderWidth: 1,
    borderColor: '#31425E',
  },
  checklistHistoryTitle: {
    color: '#F4F8FF',
    fontSize: 14,
    fontWeight: '800',
  },
  checklistHistorySubtitle: {
    marginTop: 2,
    color: '#8EA1BF',
    fontSize: 12,
  },
  checklistHistoryCount: {
    minWidth: 28,
    textAlign: 'center',
    color: '#E7EEF9',
    fontSize: 12,
    fontWeight: '800',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#202A38',
    overflow: 'hidden',
  },
  checklistHistoryItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: '#1A202A',
    borderWidth: 1,
    borderColor: '#252F3C',
  },
  checklistHistoryCheck: {
    width: 24,
    height: 24,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1E3D2D',
    borderWidth: 1,
    borderColor: '#33664A',
  },
  checklistHistoryItemTitle: {
    color: '#E7EEF9',
    fontSize: 13,
    fontWeight: '700',
  },
  checklistHistoryItemMeta: {
    color: '#8EA1BF',
    fontSize: 12,
    marginTop: 2,
  },
  goalTextContainer: {
    flex: 1,
  },
  goalCreatedAtText: {
    color: '#A0A0A0',
    fontSize: 12,
    marginTop: 6,
  },
  deleteGoalButton: {
    marginLeft: 'auto', // Sağa yaslamak için
    padding: 0,
  },
  flagPinButton: {
    marginRight: 6,
    padding: 0,
  },
});

