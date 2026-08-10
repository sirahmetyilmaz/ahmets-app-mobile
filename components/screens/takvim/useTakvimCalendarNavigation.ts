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
  getEventOccurrenceSpansInWindow,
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
import { CALENDAR_COLLECTIONS, isCalendarCollectionId } from '@/utils/calendar/types';
import { transactManagedJsonValue } from '@/utils/cloudSync';
import { getStorageItem, setStorageItem, setStorageJson } from '@/utils/storage';
import { fetchWithWorkerAuth, GOOGLE_CALENDAR_API_URL } from '@/utils/workerApi';

import {
  CUSTOM_EVENTS_KEY, FIXED_ANNUAL_EVENTS_KEY, SPECIAL_EVENTS_KEY, BUILT_IN_SPECIAL_OVERRIDES_KEY,
  SPECIAL_EVENTS_DEFAULT_MERGE_KEY, SPECIAL_EVENTS_DEFAULT_MERGE_VERSION, NEW_DEFAULT_SPECIAL_SOURCE_IDS, TURKISH_HOLIDAYS_CALENDAR_ID,
  NotificationsModule, loadNotificationsModule, staticImportantDays, googleApiHolidayColor,
  fixedAnnualEventColor, customEventColor, formatCalendarDateInput, parseCalendarDateInput,
  formatHourMinuteInput, isValidHourMinute, parseEventTimeRange, getDefaultEndTime,
  RecurrencePreset, RecurrenceUnit, RecurrenceEndMode, MonthlyRecurrenceMode,
  NotificationCustomTimedUnit, NotificationCustomAllDayUnit, ManagedSpecialEvent, EditableManagedSpecialEvent,
  formatCalendarMonthDayInput, parseCalendarMonthDayInput, getAnnualSpecialDateForYear, getAnnualBuiltInSpecialSourceId,
  buildDefaultManagedSpecialEvents, upgradeManagedSpecialEventRules, mergeNewDefaultManagedSpecialEvents, RECURRENCE_PRESET_OPTIONS,
  CUSTOM_RECURRENCE_WEEKDAY_OPTIONS, DEFAULT_TIMED_NOTIFICATION, DEFAULT_ALL_DAY_NOTIFICATION, UNTITLED_EVENT_LABEL,
  getCalendarWeekdayLabel, getRRuleWeekdayCode, sortRecurrenceWeekdays, getMonthlyWeekOrderLabel,
  getNthWeekdayOfMonth, buildRRuleString, isTimedNotification, isAllDayNotification,
  buildTimedNotificationFromUnit, buildAllDayNotificationFromUnit, getTimedNotificationPresetValue, getAllDayNotificationPresetValue,
  buildTimedNotificationPreset, buildAllDayNotificationPreset, convertNotificationToAllDay, convertNotificationToTimed,
  RecurringSeriesActionMode, RecurringSeriesActionScope, uniqSortedIsoDates, buildDetachedOccurrenceEvent,
  buildRecurrenceWithExdates, getFiniteRecurringOccurrenceDates, buildSeriesBeforeRecurrence, buildSeriesFollowingRecurrence
} from '@/components/screens/takvim/TakvimScreenModel';

type TakvimCalendarNavigationParams = {
  selectedDate: string | null;
  setSelectedDate: React.Dispatch<React.SetStateAction<string | null>>;
  language: 'tr' | 'en';
};

export function useTakvimCalendarNavigation({ selectedDate, setSelectedDate, language }: TakvimCalendarNavigationParams) {
  const [currentCalendarViewDate, setCurrentCalendarViewDate] = useState(getLocalDateString()); // Görüntülenen ay için YYYY-MM-DD
  const [topCalendarMenuOpen, setTopCalendarMenuOpen] = useState(false);
  const [isCalendarExpanded, setIsCalendarExpanded] = useState(false);
  const [calendarVisualMode, setCalendarVisualMode] = useState<CalendarVisualMode>('month');

  const CALENDAR_COLLAPSED_HEIGHT = 384;
  const CALENDAR_WEEK_HEIGHT = 104;
  const CALENDAR_DAY_HEIGHT = 116;
  const CALENDAR_EXPANDED_HEIGHT = 384;
  type CalendarGestureAxis = 'none' | 'horizontal' | 'vertical';
  const calendarHeightAnim = useRef(new Animated.Value(CALENDAR_COLLAPSED_HEIGHT)).current;
  const calendarElasticAnim = useRef(new Animated.Value(0)).current;
  const calendarHeightValueRef = useRef(CALENDAR_COLLAPSED_HEIGHT);
  const calendarPanStartHeightRef = useRef(CALENDAR_COLLAPSED_HEIGHT);
  const calendarGestureAxisRef = useRef<CalendarGestureAxis>('none');

  const animateCalendarHeight = useCallback((expanded: boolean) => {
    Animated.spring(calendarHeightAnim, {
      toValue: expanded ? CALENDAR_EXPANDED_HEIGHT : CALENDAR_COLLAPSED_HEIGHT,
      damping: 24,
      stiffness: 210,
      mass: 0.9,
      useNativeDriver: false,
    }).start();
  }, [calendarHeightAnim]);

  useEffect(() => {
    const listenerId = calendarHeightAnim.addListener(({ value }) => {
      calendarHeightValueRef.current = value;
    });
    return () => {
      calendarHeightAnim.removeListener(listenerId);
    };
  }, [calendarHeightAnim]);

  useEffect(() => {
    animateCalendarHeight(isCalendarExpanded);
  }, [animateCalendarHeight, isCalendarExpanded]);

  const calendarListRef = useRef<any>(null);

  const syncCalendarViewDate = useCallback((nextDateKey: string) => {
    setCurrentCalendarViewDate((prev) => (prev === nextDateKey ? prev : nextDateKey));

    if (calendarVisualMode !== 'month') return;
    const targetMonth = parseDateKey(nextDateKey);
    if (!targetMonth) return;

    requestAnimationFrame(() => {
      calendarListRef.current?.scrollToMonth?.(targetMonth);
    });
  }, [calendarVisualMode]);

  const jumpToToday = useCallback(() => {
    const today = getLocalDateString();
    setSelectedDate((prev) => (prev === today ? prev : today));
    syncCalendarViewDate(today);
  }, [syncCalendarViewDate]);

  const currentMonthLabel = useMemo(() => {
    const safeDate = parseDateKey(currentCalendarViewDate) || new Date();
    if (calendarVisualMode === 'year') return String(safeDate.getFullYear());
    const locale = language === 'en' ? 'en-US' : 'tr-TR';
    const label = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(safeDate);
    return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
  }, [calendarVisualMode, currentCalendarViewDate, language]);

  const [calendarViewportWidth, setCalendarViewportWidth] = useState(
    Math.max(280, Dimensions.get('window').width - (Platform.OS === 'ios' ? 36 : 40))
  );

  const activeDateKey = selectedDate || currentCalendarViewDate || getLocalDateString();

  const weekDateKeys = useMemo(() => {
    const parsed = parseDateKey(activeDateKey) || new Date();
    const jsWeekDay = parsed.getDay();
    const mondayBasedOffset = jsWeekDay === 0 ? -6 : 1 - jsWeekDay;
    const weekStart = new Date(parsed);
    weekStart.setDate(parsed.getDate() + mondayBasedOffset);
    return Array.from({ length: 7 }).map((_, index) => getLocalDateString(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + index)));
  }, [activeDateKey]);

  const moveSelectedDateBy = useCallback((days: number) => {
    const base = selectedDate || currentCalendarViewDate || getLocalDateString();
    const next = addDaysToDateKey(base, days);
    setSelectedDate((prev) => (prev === next ? prev : next));
    syncCalendarViewDate(next);
  }, [currentCalendarViewDate, selectedDate, syncCalendarViewDate]);

  const yearMiniMonths = useMemo(() => {
    const base = parseDateKey(currentCalendarViewDate) || new Date();
    const year = base.getFullYear();
    const locale = language === 'en' ? 'en-US' : 'tr-TR';
    return Array.from({ length: 12 }).map((_, monthIndex) => {
      const monthDate = new Date(year, monthIndex, 1);
      const monthLabel = new Intl.DateTimeFormat(locale, { month: 'long' }).format(monthDate);
      return {
        year,
        monthIndex,
        monthLabel: monthLabel.charAt(0).toLocaleUpperCase(locale) + monthLabel.slice(1),
        dateKey: getLocalDateString(monthDate),
        grid: buildMonthGridDateKeys(year, monthIndex),
      };
    });
  }, [currentCalendarViewDate, language]);

  const setCalendarExpandedSmooth = useCallback((nextValue: boolean) => {
    setIsCalendarExpanded((prev) => (prev === nextValue ? prev : nextValue));
    animateCalendarHeight(nextValue);
  }, [animateCalendarHeight]);

  const toggleCalendarExpanded = useCallback(() => {
    if (calendarVisualMode !== 'month') return;
    setCalendarExpandedSmooth(!isCalendarExpanded);
  }, [calendarVisualMode, isCalendarExpanded, setCalendarExpandedSmooth]);

  const handleCalendarLayout = useCallback((width: number) => {
    const safeWidth = Math.max(280, Math.floor(width));
    setCalendarViewportWidth((prev) => (Math.abs(prev - safeWidth) > 1 ? safeWidth : prev));
  }, []);

  useEffect(() => {
    if (calendarVisualMode !== 'month') return;
    const targetMonth = parseDateKey(currentCalendarViewDate);
    if (!targetMonth) return;
    const frame = requestAnimationFrame(() => {
      calendarListRef.current?.scrollToMonth?.(targetMonth);
    });
    return () => cancelAnimationFrame(frame);
  }, [calendarViewportWidth, calendarVisualMode]);

  const applyCalendarVisualMode = useCallback((mode: CalendarVisualMode) => {
    setCalendarVisualMode(mode);
    if (mode === 'year') {
      setCalendarExpandedSmooth(true);
      return;
    }
    if (mode === 'month') {
      setCalendarExpandedSmooth(false);
      return;
    }

    const compactTarget = mode === 'week' ? CALENDAR_WEEK_HEIGHT : CALENDAR_DAY_HEIGHT;
    setIsCalendarExpanded(false);
    Animated.spring(calendarHeightAnim, {
      toValue: compactTarget,
      damping: 25,
      stiffness: 200,
      mass: 0.9,
      useNativeDriver: false,
    }).start();
  }, [CALENDAR_DAY_HEIGHT, CALENDAR_WEEK_HEIGHT, calendarHeightAnim, setCalendarExpandedSmooth]);

  const getGestureAxis = useCallback((dx: number, dy: number): CalendarGestureAxis => {
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);
    if (absDx < 2 && absDy < 2) return 'none';
    if (absDy >= absDx * 0.85) return 'vertical';
    if (absDx > absDy * 1.1) return 'horizontal';
    return 'none';
  }, []);

  const calendarHandlePanResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onStartShouldSetPanResponderCapture: () => false,
    onMoveShouldSetPanResponder: (_evt, gestureState) => {
      if (calendarVisualMode !== 'month') return false;
      const axis = getGestureAxis(gestureState.dx, gestureState.dy);
      if (axis !== 'none') calendarGestureAxisRef.current = axis;
      return axis === 'vertical';
    },
    onMoveShouldSetPanResponderCapture: () => false,
    onPanResponderGrant: () => {
      calendarGestureAxisRef.current = 'vertical';
      calendarElasticAnim.stopAnimation();
    },
    onPanResponderMove: (_evt, gestureState) => {
      if (calendarGestureAxisRef.current !== 'vertical') return;
      if (gestureState.dy <= 0) {
        calendarElasticAnim.setValue(0);
        return;
      }

      const stretched = Math.min(40, gestureState.dy * 0.32);
      calendarElasticAnim.setValue(stretched);
    },
    onPanResponderTerminationRequest: () => true,
    onPanResponderRelease: () => {
      calendarGestureAxisRef.current = 'none';
      Animated.spring(calendarElasticAnim, {
        toValue: 0,
        damping: 16,
        stiffness: 220,
        mass: 0.7,
        useNativeDriver: false,
      }).start();
    },
    onPanResponderTerminate: () => {
      calendarGestureAxisRef.current = 'none';
      Animated.spring(calendarElasticAnim, {
        toValue: 0,
        damping: 16,
        stiffness: 220,
        mass: 0.7,
        useNativeDriver: false,
      }).start();
    },
    onPanResponderEnd: () => {
      calendarGestureAxisRef.current = 'none';
    },
  }), [calendarElasticAnim, calendarVisualMode, getGestureAxis]);

  // Ekran odaklandığında takvimi bugüne sıfırla

  return {
    currentCalendarViewDate, setCurrentCalendarViewDate, topCalendarMenuOpen, setTopCalendarMenuOpen,
    isCalendarExpanded, setIsCalendarExpanded, calendarVisualMode, setCalendarVisualMode,
    CALENDAR_COLLAPSED_HEIGHT, CALENDAR_WEEK_HEIGHT, CALENDAR_DAY_HEIGHT, CALENDAR_EXPANDED_HEIGHT,
    calendarHeightAnim, calendarElasticAnim, calendarHeightValueRef, calendarPanStartHeightRef,
    calendarGestureAxisRef, animateCalendarHeight, calendarListRef, syncCalendarViewDate,
    jumpToToday, currentMonthLabel, calendarViewportWidth, setCalendarViewportWidth,
    activeDateKey, weekDateKeys, moveSelectedDateBy, yearMiniMonths,
    setCalendarExpandedSmooth, toggleCalendarExpanded, handleCalendarLayout, applyCalendarVisualMode,
    getGestureAxis, calendarHandlePanResponder
  };
}

