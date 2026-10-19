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
import { canonicalizeRecurrenceJson } from '@/utils/calendar/normalize';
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

type EditorRecurrenceJson = NonNullable<NonNullable<CustomEvent['recurrence']>['json']>;

/** Recurrence controls of the editor (preset + custom sheet). */
type EditorRecurrenceForm = {
  preset: RecurrencePreset;
  interval: string;
  unit: RecurrenceUnit;
  weekdays: string[];
  monthMode: MonthlyRecurrenceMode;
  endMode: RecurrenceEndMode;
  untilInput: string;
  count: string;
};

/** Rule (json only) the editor saves for a form state; currentEventRecurrence uses the same function. */
const buildEditorRecurrenceJson = (
  form: EditorRecurrenceForm,
  dateKey: string,
  loadedJson: EditorRecurrenceJson | null,
): EditorRecurrenceJson | undefined => {
  const dateObject = parseDateKey(dateKey) || new Date();
  const weekdayCode = getRRuleWeekdayCode(dateKey);
  if (form.preset === 'none') return undefined;
  if (form.preset === 'daily') return { freq: 'DAILY' };
  if (form.preset === 'weeklyCurrentDay') return { freq: 'WEEKLY', byDay: [weekdayCode] };
  // Same rule as the web preset: "first <weekday> of every month" (BYSETPOS=1).
  if (form.preset === 'monthlyFirstWeekday') return { freq: 'MONTHLY', byDay: [weekdayCode], bySetPos: 1 };
  if (form.preset === 'yearlyDate') return { freq: 'YEARLY', byMonth: dateObject.getMonth() + 1, byMonthDay: dateObject.getDate() };
  if (form.preset === 'weekdays') return { freq: 'WEEKLY', byDay: ['MO', 'TU', 'WE', 'TH', 'FR'] };

  const freqMap: Record<RecurrenceUnit, EditorRecurrenceJson['freq']> = { day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' };
  const json: EditorRecurrenceJson = { freq: freqMap[form.unit], interval: Math.max(1, Number(form.interval) || 1) };
  if (form.unit === 'week') {
    json.byDay = sortRecurrenceWeekdays(form.weekdays.length ? form.weekdays : [weekdayCode]);
  }
  if (form.unit === 'month') {
    if (form.monthMode === 'nthWeekday') {
      // Keep the loaded position (e.g. "first" from the web preset or "last" from an .ics import)
      // while the weekday is unchanged; otherwise use the date's own week of the month.
      const loadedSetPos = loadedJson?.freq === 'MONTHLY'
        && loadedJson.byDay?.[0] === weekdayCode
        && typeof loadedJson.bySetPos === 'number'
        && loadedJson.bySetPos !== 0
        ? loadedJson.bySetPos
        : undefined;
      json.byDay = [weekdayCode];
      json.bySetPos = loadedSetPos ?? getNthWeekdayOfMonth(dateKey);
    } else {
      json.byMonthDay = dateObject.getDate();
    }
  }
  if (form.unit === 'year') {
    json.byMonth = dateObject.getMonth() + 1;
    json.byMonthDay = dateObject.getDate();
  }
  const until = parseCalendarDateInput(form.untilInput);
  if (form.endMode === 'until' && until) json.until = `${until.replaceAll('-', '')}T235900Z`;
  if (form.endMode === 'count') json.count = Math.max(1, Number(form.count) || 1);
  return json;
};

const isSameEditorRecurrenceForm = (left: EditorRecurrenceForm, right: EditorRecurrenceForm) => JSON.stringify(left) === JSON.stringify(right);

type LoadedEditorRecurrence = {
  eventId: string;
  recurrence: NonNullable<CustomEvent['recurrence']>;
  form: EditorRecurrenceForm;
  /** false: saving through the form would rewrite this rule (e.g. an imported BYMONTH=5;BYDAY=2SU). */
  representable: boolean;
};

type TakvimEventEditorParams = {
  selectedDate: string | null;
  setSelectedDate: React.Dispatch<React.SetStateAction<string | null>>;
  language: 'tr' | 'en';
  tx: (tr: string, en: string) => string;
};

export function useTakvimEventEditor({ selectedDate, setSelectedDate, language, tx }: TakvimEventEditorParams) {
  const [manageFixedEventsModalVisible, setManageFixedEventsModalVisible] = useState(false);
  const [addFixedEventModalVisible, setAddFixedEventModalVisible] = useState(false);
  const [datesArchiveModalVisible, setDatesArchiveModalVisible] = useState(false);
  const [specialManagerOpen, setSpecialManagerOpen] = useState(false);
  const [expandedSpecialManager, setExpandedSpecialManager] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingCustomEventId, setEditingCustomEventId] = useState<string | null>(null);
  const [tempFixedEventTitle, setTempFixedEventTitle] = useState('');
  const [tempFixedEventMonth, setTempFixedEventMonth] = useState('');
  const [tempFixedEventDay, setTempFixedEventDay] = useState('');
  const [tempEventTitle, setTempEventTitle] = useState('');
  const [tempEventDescription, setTempEventDescription] = useState('');
  const [tempEventDateInput, setTempEventDateInput] = useState('');
  const [tempEventEndDateInput, setTempEventEndDateInput] = useState('');
  const [tempEventAllDay, setTempEventAllDay] = useState(true);
  const [tempEventStartTime, setTempEventStartTime] = useState('');
  const [tempEventEndTime, setTempEventEndTime] = useState('');
  const [tempEventCollectionId, setTempEventCollectionId] = useState<CalendarCollectionId>('personal');
  const [specialEditSourceId, setSpecialEditSourceId] = useState<string | null>(null);
  const [specialEditSource, setSpecialEditSource] = useState<'Özel Gün' | 'Hafta'>('Özel Gün');
  const [specialEditTitle, setSpecialEditTitle] = useState('');
  const [specialEditDateInput, setSpecialEditDateInput] = useState('');
  const [specialEditEndDateInput, setSpecialEditEndDateInput] = useState('');
  const [eventRecurrencePreset, setEventRecurrencePreset] = useState<RecurrencePreset>('none');
  const [eventNotifications, setEventNotifications] = useState<EventNotification[]>([]);
  const [eventRecurrenceExdates, setEventRecurrenceExdates] = useState<string[]>([]);
  const [customRecurrenceOpen, setCustomRecurrenceOpen] = useState(false);
  const [customRecurrenceInterval, setCustomRecurrenceInterval] = useState('1');
  const [customRecurrenceUnit, setCustomRecurrenceUnit] = useState<RecurrenceUnit>('week');
  const [customRecurrenceWeekdays, setCustomRecurrenceWeekdays] = useState<string[]>([]);
  const [customRecurrenceMonthMode, setCustomRecurrenceMonthMode] = useState<MonthlyRecurrenceMode>('monthDay');
  const [customRecurrenceEndMode, setCustomRecurrenceEndMode] = useState<RecurrenceEndMode>('never');
  const [customRecurrenceUntilInput, setCustomRecurrenceUntilInput] = useState('');
  const [customRecurrenceCount, setCustomRecurrenceCount] = useState('1');
  const [notificationCustomOpen, setNotificationCustomOpen] = useState(false);
  const [notificationCustomIndex, setNotificationCustomIndex] = useState<number | null>(null);
  const [notificationCustomTimedAmount, setNotificationCustomTimedAmount] = useState('10');
  const [notificationCustomTimedUnit, setNotificationCustomTimedUnit] = useState<NotificationCustomTimedUnit>('minute');
  const [notificationCustomAllDayAmount, setNotificationCustomAllDayAmount] = useState('1');
  const [notificationCustomAllDayUnit, setNotificationCustomAllDayUnit] = useState<NotificationCustomAllDayUnit>('day');
  const [notificationCustomAllDayTime, setNotificationCustomAllDayTime] = useState('17:00');
  const [seriesActionState, setSeriesActionState] = useState<{
    mode: RecurringSeriesActionMode;
    eventId: string;
    occurrenceDate: string;
  } | null>(null);

  const [tempFixedEventType, setTempFixedEventType] = useState<'birthday' | 'myBirthday' | 'other'>('other'); // State güncellendi
  // Recurrence rule of the event currently loaded in the editor (used to keep details the form can't show).
  const loadedRecurrenceJsonRef = useRef<NonNullable<CustomEvent['recurrence']>['json'] | null>(null);
  // Rule of the loaded event; saved unchanged while the form can't show it and its controls are untouched.
  const [loadedRecurrence, setLoadedRecurrence] = useState<LoadedEditorRecurrence | null>(null);

  const isValidTime = (value: string) => /^([01]\d|2[0-3])[:.]([0-5]\d)$/.test(value);
  const normalizeOptionalTime = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    return isValidTime(trimmed) ? trimmed.replace('.', ':') : null;
  };
  const parsedEventDate = useMemo(() => parseCalendarDateInput(tempEventDateInput), [tempEventDateInput]);
  const parsedEventEndDate = useMemo(() => parseCalendarDateInput(tempEventEndDateInput), [tempEventEndDateInput]);
  const parsedCustomRecurrenceUntil = useMemo(() => parseCalendarDateInput(customRecurrenceUntilInput), [customRecurrenceUntilInput]);

  const getNotificationSummaryLabel = useCallback((notification: EventNotification) => {
    if (isTimedNotification(notification)) {
      if (notification.offsetMinutes === 0) return tx('Etkinlik başladığında', 'When event starts');
      const absolute = Math.abs(notification.offsetMinutes);
      if (absolute % 10080 === 0) return `${absolute / 10080} ${tx('hafta önce', 'weeks before')}`;
      if (absolute % 1440 === 0) return `${absolute / 1440} ${tx('gün önce', 'days before')}`;
      if (absolute % 60 === 0) return `${absolute / 60} ${tx('saat önce', 'hours before')}`;
      return `${absolute} ${tx('dakika önce', 'minutes before')}`;
    }
    if (notification.daysBefore === 0) return `${tx('Aynı gün saat', 'Same day at')} ${notification.atTime}`;
    if (notification.daysBefore === 7) return `${tx('1 hafta önce saat', '1 week before at')} ${notification.atTime}`;
    return `${notification.daysBefore} ${tx('gün önce saat', 'days before at')} ${notification.atTime}`;
  }, [tx]);

  const getRecurrenceWeekdayLabel = useCallback((weekdayCode: string) => {
    const match = CUSTOM_RECURRENCE_WEEKDAY_OPTIONS.find((option) => option.code === weekdayCode);
    return language === 'en' ? (match?.fullLabelEn || 'Monday') : (match?.fullLabelTr || 'Pazartesi');
  }, [language]);

  const currentRecurrenceForm = useMemo<EditorRecurrenceForm>(() => ({
    preset: eventRecurrencePreset,
    interval: customRecurrenceInterval,
    unit: customRecurrenceUnit,
    weekdays: customRecurrenceWeekdays,
    monthMode: customRecurrenceMonthMode,
    endMode: customRecurrenceEndMode,
    untilInput: customRecurrenceUntilInput,
    count: customRecurrenceCount,
  }), [customRecurrenceCount, customRecurrenceEndMode, customRecurrenceInterval, customRecurrenceMonthMode, customRecurrenceUnit, customRecurrenceUntilInput, customRecurrenceWeekdays, eventRecurrencePreset]);

  const buildCustomRecurrenceValue = useCallback(() => {
    if (!parsedEventDate) return undefined;
    const json = buildEditorRecurrenceJson({ ...currentRecurrenceForm, preset: 'custom' }, parsedEventDate, loadedRecurrenceJsonRef.current || null);
    if (!json) return undefined;
    const interval = Math.max(1, json.interval || 1);
    const dateObject = parseDateKey(parsedEventDate) || new Date();
    const weekdayCode = getRRuleWeekdayCode(parsedEventDate);

    let labelBase = interval === 1
      ? tx(
        customRecurrenceUnit === 'day' ? 'Her gün' : customRecurrenceUnit === 'week' ? 'Her hafta' : customRecurrenceUnit === 'month' ? 'Her ay' : 'Her yıl',
        customRecurrenceUnit === 'day' ? 'Every day' : customRecurrenceUnit === 'week' ? 'Every week' : customRecurrenceUnit === 'month' ? 'Every month' : 'Every year'
      )
      : `${interval} ${tx(
        customRecurrenceUnit === 'day' ? 'günde bir' : customRecurrenceUnit === 'week' ? 'haftada bir' : customRecurrenceUnit === 'month' ? 'ayda bir' : 'yılda bir',
        customRecurrenceUnit === 'day' ? 'days' : customRecurrenceUnit === 'week' ? 'weeks' : customRecurrenceUnit === 'month' ? 'months' : 'years'
      )}`;

    if (customRecurrenceUnit === 'week') {
      labelBase = `${labelBase} ${(json.byDay || [weekdayCode]).map(getRecurrenceWeekdayLabel).join(', ')}`;
    }

    if (customRecurrenceUnit === 'month') {
      if (typeof json.bySetPos === 'number') {
        const setPos = json.bySetPos;
        const orderLabel = setPos < 0 ? tx('son', 'last') : getMonthlyWeekOrderLabel(setPos, language);
        labelBase = `${labelBase} ${tx('•', '•')} ${orderLabel} ${getRecurrenceWeekdayLabel(weekdayCode)}`;
      } else {
        labelBase = `${labelBase} ${tx('•', '•')} ${tx('ayın', 'day')} ${dateObject.getDate()}. ${tx('günü', 'of month')}`;
      }
    }

    if (customRecurrenceUnit === 'year') {
      labelBase = `${labelBase} ${tx('•', '•')} ${formatShortCalendarDate(parsedEventDate, language)}`;
    }

    if (json.until && parsedCustomRecurrenceUntil) {
      labelBase = `${labelBase} ${tx('•', '•')} ${tx('şu tarihe kadar', 'until')} ${formatShortCalendarDate(parsedCustomRecurrenceUntil, language)}`;
    }

    if (typeof json.count === 'number') {
      labelBase = `${labelBase} ${tx('•', '•')} ${json.count} ${tx('tekrar', 'repeats')}`;
    }

    return {
      label: labelBase,
      rrule: buildRRuleString(json),
      json,
      exdates: eventRecurrenceExdates,
    };
  }, [currentRecurrenceForm, customRecurrenceUnit, eventRecurrenceExdates, getRecurrenceWeekdayLabel, language, parsedCustomRecurrenceUntil, parsedEventDate, tx]);

  const currentEventRecurrence = useMemo(() => {
    if (!parsedEventDate || eventRecurrencePreset === 'none') return undefined;
    // An imported rule the form can't show is kept as it is until a recurrence control is changed.
    if (
      loadedRecurrence
      && !loadedRecurrence.representable
      && loadedRecurrence.eventId === editingCustomEventId
      && loadedRecurrence.recurrence.json
      && isSameEditorRecurrenceForm(currentRecurrenceForm, loadedRecurrence.form)
    ) {
      const original = loadedRecurrence.recurrence;
      const originalJson = original.json as EditorRecurrenceJson;
      return {
        label: original.label || '',
        rrule: original.rrule || buildRRuleString(originalJson),
        json: originalJson,
        exdates: eventRecurrenceExdates,
      };
    }
    const weekdayCode = getRRuleWeekdayCode(parsedEventDate);
    const weekdayLabel = getRecurrenceWeekdayLabel(weekdayCode);
    const dateObject = parseDateKey(parsedEventDate) || new Date();

    if (eventRecurrencePreset === 'daily') {
      const json: NonNullable<CustomEvent['recurrence']>['json'] = { freq: 'DAILY' };
      return { label: tx('Her gün', 'Every day'), rrule: buildRRuleString(json), json, exdates: eventRecurrenceExdates };
    }
    if (eventRecurrencePreset === 'weeklyCurrentDay') {
      const json: NonNullable<CustomEvent['recurrence']>['json'] = { freq: 'WEEKLY', byDay: [weekdayCode] };
      return { label: `${tx('Her hafta', 'Every week')} ${weekdayLabel}`, rrule: buildRRuleString(json), json, exdates: eventRecurrenceExdates };
    }
    if (eventRecurrencePreset === 'monthlyFirstWeekday') {
      // Same rule as the web preset: "first <weekday> of every month" (BYSETPOS=1).
      const json: NonNullable<CustomEvent['recurrence']>['json'] = { freq: 'MONTHLY', byDay: [weekdayCode], bySetPos: 1 };
      return {
        label: `${tx('Her ayın', 'Every month on the')} ${getMonthlyWeekOrderLabel(1, language)} ${weekdayLabel}`,
        rrule: buildRRuleString(json),
        json,
        exdates: eventRecurrenceExdates,
      };
    }
    if (eventRecurrencePreset === 'yearlyDate') {
      const json: NonNullable<CustomEvent['recurrence']>['json'] = { freq: 'YEARLY', byMonth: dateObject.getMonth() + 1, byMonthDay: dateObject.getDate() };
      return {
        label: `${tx('Her yıl', 'Every year')} ${formatShortCalendarDate(parsedEventDate, language)}`,
        rrule: buildRRuleString(json),
        json,
        exdates: eventRecurrenceExdates,
      };
    }
    if (eventRecurrencePreset === 'weekdays') {
      const json: NonNullable<CustomEvent['recurrence']>['json'] = { freq: 'WEEKLY', byDay: ['MO', 'TU', 'WE', 'TH', 'FR'] };
      return { label: tx('Hafta içi her gün', 'Every weekday'), rrule: buildRRuleString(json), json, exdates: eventRecurrenceExdates };
    }
    return buildCustomRecurrenceValue();
  }, [buildCustomRecurrenceValue, currentRecurrenceForm, editingCustomEventId, eventRecurrenceExdates, eventRecurrencePreset, getRecurrenceWeekdayLabel, language, loadedRecurrence, parsedEventDate, tx]);

  const tempEventDateWeekday = useMemo(
    () => (parsedEventDate ? getCalendarWeekdayLabel(parsedEventDate, language) : ''),
    [language, parsedEventDate]
  );
  const tempEventEndDateWeekday = useMemo(
    () => (parsedEventEndDate ? getCalendarWeekdayLabel(parsedEventEndDate, language) : ''),
    [language, parsedEventEndDate]
  );
  const customMonthlyDayLabel = useMemo(() => {
    if (!parsedEventDate) return tx('Her ayın seçilen günü', 'Every selected day of month');
    const dayNumber = parseDateKey(parsedEventDate)?.getDate() || 1;
    return tx(`Her ayın ${dayNumber}. günü`, `Every month on day ${dayNumber}`);
  }, [parsedEventDate, tx]);
  const customMonthlyNthWeekdayLabel = useMemo(() => {
    if (!parsedEventDate) return tx('Her ayın seçilen hafta içi günü', 'Every month on selected weekday');
    return tx(
      `Her ayın ${getMonthlyWeekOrderLabel(getNthWeekdayOfMonth(parsedEventDate), 'tr')} ${getRecurrenceWeekdayLabel(getRRuleWeekdayCode(parsedEventDate))}`,
      `Every month on the ${getMonthlyWeekOrderLabel(getNthWeekdayOfMonth(parsedEventDate), 'en')} ${getRecurrenceWeekdayLabel(getRRuleWeekdayCode(parsedEventDate))}`
    );
  }, [getRecurrenceWeekdayLabel, parsedEventDate, tx]);

  const resetCustomRecurrenceState = useCallback((baseDate?: string | null) => {
    const weekdayCode = baseDate ? getRRuleWeekdayCode(baseDate) : 'MO';
    setEventRecurrencePreset('none');
    setEventRecurrenceExdates([]);
    setCustomRecurrenceOpen(false);
    setCustomRecurrenceInterval('1');
    setCustomRecurrenceUnit('week');
    setCustomRecurrenceWeekdays([weekdayCode]);
    setCustomRecurrenceMonthMode('monthDay');
    setCustomRecurrenceEndMode('never');
    setCustomRecurrenceUntilInput('');
    setCustomRecurrenceCount('1');
  }, []);

  const resetNotificationCustomState = useCallback(() => {
    setNotificationCustomOpen(false);
    setNotificationCustomIndex(null);
    setNotificationCustomTimedAmount('10');
    setNotificationCustomTimedUnit('minute');
    setNotificationCustomAllDayAmount('1');
    setNotificationCustomAllDayUnit('day');
    setNotificationCustomAllDayTime('17:00');
  }, []);

  const resetCustomEventModal = useCallback((baseDate?: string | null) => {
    setModalVisible(false);
    setEditingCustomEventId(null);
    setTempEventTitle('');
    setTempEventDescription('');
    setTempEventDateInput(baseDate ? formatCalendarDateInput(baseDate) : '');
    setTempEventEndDateInput('');
    setTempEventAllDay(true);
    setTempEventStartTime('');
    setTempEventEndTime('');
    setTempEventCollectionId('personal');
    setEventNotifications([DEFAULT_ALL_DAY_NOTIFICATION]);
    loadedRecurrenceJsonRef.current = null;
    setLoadedRecurrence(null);
    resetCustomRecurrenceState(baseDate);
    resetNotificationCustomState();
  }, [resetCustomRecurrenceState, resetNotificationCustomState]);
  /** Opens a blank editor for `dateKey` (defaults to the selected day, then today). */
  const openCreateEventModal = useCallback((dateKey?: string, options?: { startTime?: string }) => {
    const baseDate = (typeof dateKey === 'string' && parseDateKey(dateKey) ? dateKey : null) || selectedDate || getLocalDateString();
    resetCustomEventModal(baseDate);
    if (options?.startTime && isValidHourMinute(options.startTime)) {
      // Opened from a timeline hour: start as a timed event at that hour.
      setTempEventAllDay(false);
      setTempEventStartTime(options.startTime);
      setTempEventEndTime(getDefaultEndTime(options.startTime));
      setEventNotifications([DEFAULT_TIMED_NOTIFICATION]);
    }
    setModalVisible(true);
  }, [resetCustomEventModal, selectedDate]);

  /**
   * Explicit all-day / timed switch from the form. Existing reminders are converted; nothing is
   * injected, so opening an event never adds a phantom default reminder.
   */
  const setEventAllDayMode = useCallback((nextAllDay: boolean) => {
    if (tempEventAllDay === nextAllDay) return;
    setTempEventAllDay(nextAllDay);
    setEventNotifications((prev) => prev.map((notification) => (
      nextAllDay ? convertNotificationToAllDay(notification) : convertNotificationToTimed(notification)
    )));
    if (!nextAllDay) {
      // The form shows 09:00/10:00 as defaults; keep the state in sync so the event can be saved.
      const nextStart = isValidHourMinute(tempEventStartTime) ? tempEventStartTime : '09:00';
      const nextEnd = isValidHourMinute(tempEventEndTime) && tempEventEndTime >= nextStart ? tempEventEndTime : getDefaultEndTime(nextStart);
      setTempEventStartTime(nextStart);
      setTempEventEndTime(nextEnd < nextStart ? '23:59' : nextEnd);
      // Multi-day spans are only offered for all-day events.
      setTempEventEndDateInput('');
    }
  }, [tempEventAllDay, tempEventEndTime, tempEventStartTime]);

  const handleStartEditCustomEvent = useCallback((event: CustomEvent) => {
    const normalized = normalizeCustomEvent(event);
    const parsedRange = parseEventTimeRange(normalized.time);
    const startTime = parsedRange?.start || normalized.time || '';
    const endTime = normalized.endTime || parsedRange?.end || getDefaultEndTime(startTime);
    const recurrence = normalized.recurrence;
    const recurrenceJson = recurrence?.json;
    const weekdayCode = getRRuleWeekdayCode(normalized.date);

    setSelectedDate(normalized.date);
    setEditingCustomEventId(normalized.id);
    setTempEventTitle(normalized.title || '');
    setTempEventDescription(normalized.description || '');
    setTempEventDateInput(formatCalendarDateInput(normalized.date));
    setTempEventEndDateInput(normalized.endDate ? formatCalendarDateInput(normalized.endDate) : '');
    setTempEventAllDay(Boolean(normalized.allDay));
    setTempEventStartTime(normalized.allDay ? '' : startTime);
    setTempEventEndTime(normalized.allDay ? '' : endTime);
    setTempEventCollectionId(isCalendarCollectionId(normalized.collectionId) ? normalized.collectionId : 'personal');
    setEventNotifications(normalized.notifications || []);
    loadedRecurrenceJsonRef.current = recurrenceJson?.freq ? { ...recurrenceJson } : null;

    if (!recurrenceJson?.freq) {
      resetCustomRecurrenceState(normalized.date);
      setLoadedRecurrence(null);
    } else {
      // Presets carry no end condition and interval 1; anything else must stay "custom" so
      // saving an edited (e.g. split) series never makes it endless.
      const isPlainRule = (Number(recurrenceJson.interval) || 1) <= 1 && !recurrenceJson.count && !recurrenceJson.until;
      const plainWeekdays = JSON.stringify(sortRecurrenceWeekdays(recurrenceJson.byDay || []));
      let preset: RecurrencePreset = 'custom';
      if (
        isPlainRule
        && recurrenceJson.freq === 'DAILY'
        && !recurrenceJson.byDay?.length
      ) {
        preset = 'daily';
      } else if (
        isPlainRule
        && recurrenceJson.freq === 'WEEKLY'
        && plainWeekdays === JSON.stringify(['MO', 'TU', 'WE', 'TH', 'FR'])
      ) {
        preset = 'weekdays';
      } else if (
        isPlainRule
        && recurrenceJson.freq === 'WEEKLY'
        && (plainWeekdays === JSON.stringify([weekdayCode]) || !recurrenceJson.byDay?.length)
      ) {
        preset = 'weeklyCurrentDay';
      } else if (
        isPlainRule
        && recurrenceJson.freq === 'MONTHLY'
        && recurrenceJson.bySetPos === 1
        && typeof recurrenceJson.byMonthDay !== 'number'
        && JSON.stringify(recurrenceJson.byDay || []) === JSON.stringify([weekdayCode])
      ) {
        preset = 'monthlyFirstWeekday';
      } else if (
        isPlainRule
        && recurrenceJson.freq === 'YEARLY'
        && !recurrenceJson.byDay?.length
        && recurrenceJson.byMonth === (parseDateKey(normalized.date)?.getMonth() || 0) + 1
        && recurrenceJson.byMonthDay === (parseDateKey(normalized.date)?.getDate() || 1)
      ) {
        preset = 'yearlyDate';
      }

      const form: EditorRecurrenceForm = {
        preset,
        interval: String(recurrenceJson.interval || 1),
        unit: recurrenceJson.freq === 'DAILY'
          ? 'day'
          : recurrenceJson.freq === 'WEEKLY'
            ? 'week'
            : recurrenceJson.freq === 'MONTHLY'
              ? 'month'
              : 'year',
        weekdays: sortRecurrenceWeekdays(recurrenceJson.byDay || [weekdayCode]),
        monthMode: recurrenceJson.bySetPos ? 'nthWeekday' : 'monthDay',
        endMode: recurrenceJson.until ? 'until' : recurrenceJson.count ? 'count' : 'never',
        untilInput: recurrenceJson.until
          ? formatCalendarDateInput(`${recurrenceJson.until.slice(0, 4)}-${recurrenceJson.until.slice(4, 6)}-${recurrenceJson.until.slice(6, 8)}`)
          : '',
        count: !recurrenceJson.until && recurrenceJson.count ? String(recurrenceJson.count) : '1',
      };

      setEventRecurrenceExdates(recurrence?.exdates || recurrence?.exceptions || []);
      setCustomRecurrenceOpen(false);
      setEventRecurrencePreset(form.preset);
      setCustomRecurrenceInterval(form.interval);
      setCustomRecurrenceUnit(form.unit);
      setCustomRecurrenceWeekdays(form.weekdays);
      setCustomRecurrenceMonthMode(form.monthMode);
      setCustomRecurrenceEndMode(form.endMode);
      setCustomRecurrenceUntilInput(form.untilInput);
      setCustomRecurrenceCount(form.count);

      const formJson = buildEditorRecurrenceJson(form, normalized.date, recurrenceJson);
      const representable = Boolean(formJson)
        && JSON.stringify(canonicalizeRecurrenceJson(formJson)) === JSON.stringify(canonicalizeRecurrenceJson(recurrenceJson));
      setLoadedRecurrence(recurrence ? { eventId: normalized.id, recurrence, form, representable } : null);
    }

    resetNotificationCustomState();
    setModalVisible(true);
  }, [resetCustomRecurrenceState, resetNotificationCustomState]);
  const reminderUnitLabel = useCallback((unit: ReminderUnit) => {
    if (unit === 'minute') return tx('dk', 'min');
    if (unit === 'hour') return tx('sa', 'hr');
    return tx('gün', 'day');
  }, [tx]);
  const formatReminderSummary = useCallback((reminders?: EventReminder[]) => {
    if (!reminders || reminders.length === 0) return tx('Hatırlatıcı yok', 'No reminder');
    return reminders
      .slice()
      .sort((a, b) => {
        const left = a.unit === 'day' ? a.amount * 24 * 60 : a.unit === 'hour' ? a.amount * 60 : a.amount;
        const right = b.unit === 'day' ? b.amount * 24 * 60 : b.unit === 'hour' ? b.amount * 60 : b.amount;
        return left - right;
      })
      .map((item) => `${item.amount} ${reminderUnitLabel(item.unit)} ${tx('önce', 'before')}`)
      .join(' • ');
  }, [reminderUnitLabel, tx]);
  const formatNotificationSummary = useCallback((notifications?: EventNotification[]) => {
    if (!notifications || notifications.length === 0) return tx('Hatırlatıcı yok', 'No reminder');
    return notifications
      .slice()
      .sort((a, b) => {
        const left = 'offsetMinutes' in a ? Math.abs(a.offsetMinutes) : a.daysBefore * 24 * 60;
        const right = 'offsetMinutes' in b ? Math.abs(b.offsetMinutes) : b.daysBefore * 24 * 60;
        return left - right;
      })
      .map((item) => {
        if ('offsetMinutes' in item) {
          const totalMinutes = Math.max(0, Math.abs(item.offsetMinutes));
          if (totalMinutes === 0) return tx('Etkinlik başladığında', 'When event starts');
          if (totalMinutes % 1440 === 0) return `${totalMinutes / 1440} ${tx('gün', 'day')} ${tx('önce', 'before')}`;
          if (totalMinutes % 60 === 0) return `${totalMinutes / 60} ${tx('sa', 'hr')} ${tx('önce', 'before')}`;
          return `${totalMinutes} ${tx('dk', 'min')} ${tx('önce', 'before')}`;
        }
        const dayLabel = item.daysBefore === 0
          ? tx('Aynı gün', 'Same day')
          : `${item.daysBefore} ${tx('gün', 'day')} ${tx('önce', 'before')}`;
        return `${dayLabel} ${tx('saat', 'at')} ${item.atTime}`;
      })
      .join(' • ');
  }, [tx]);

  // NOTE: there is intentionally no effect on `tempEventAllDay`; reminders are converted only by
  // setEventAllDayMode (explicit user toggle). An effect here injected a phantom default reminder
  // whenever an event opened in a different mode than the previous form state.

  const toggleCustomRecurrenceWeekday = useCallback((weekdayCode: string) => {
    setCustomRecurrenceWeekdays((prev) => {
      const next = prev.includes(weekdayCode)
        ? prev.filter((item) => item !== weekdayCode)
        : [...prev, weekdayCode];
      const fallback = parsedEventDate ? [getRRuleWeekdayCode(parsedEventDate)] : ['MO'];
      return sortRecurrenceWeekdays(next.length ? next : fallback);
    });
  }, [parsedEventDate]);

  const addNotificationRow = useCallback(() => {
    setEventNotifications((prev) => [...prev, tempEventAllDay ? DEFAULT_ALL_DAY_NOTIFICATION : DEFAULT_TIMED_NOTIFICATION]);
  }, [tempEventAllDay]);

  const removeNotificationRow = useCallback((index: number) => {
    setEventNotifications((prev) => prev.filter((_, itemIndex) => itemIndex !== index));
  }, []);

  const openNotificationCustomModal = useCallback((index: number) => {
    const current = eventNotifications[index] || (tempEventAllDay ? DEFAULT_ALL_DAY_NOTIFICATION : DEFAULT_TIMED_NOTIFICATION);
    setNotificationCustomIndex(index);
    if (tempEventAllDay) {
      const source: Extract<EventNotification, { daysBefore: number; atTime: string }> = isAllDayNotification(current)
        ? current
        : convertNotificationToAllDay(current) as Extract<EventNotification, { daysBefore: number; atTime: string }>;
      setNotificationCustomAllDayAmount(String(source.daysBefore === 0 ? 0 : source.daysBefore >= 7 && source.daysBefore % 7 === 0 ? source.daysBefore / 7 : source.daysBefore));
      setNotificationCustomAllDayUnit(source.daysBefore >= 7 && source.daysBefore % 7 === 0 ? 'week' : 'day');
      setNotificationCustomAllDayTime(source.atTime);
    } else {
      const source: Extract<EventNotification, { offsetMinutes: number }> = isTimedNotification(current)
        ? current
        : convertNotificationToTimed(current) as Extract<EventNotification, { offsetMinutes: number }>;
      const absolute = Math.abs(source.offsetMinutes);
      if (absolute % 10080 === 0 && absolute !== 0) {
        setNotificationCustomTimedAmount(String(absolute / 10080));
        setNotificationCustomTimedUnit('week');
      } else if (absolute % 1440 === 0 && absolute !== 0) {
        setNotificationCustomTimedAmount(String(absolute / 1440));
        setNotificationCustomTimedUnit('day');
      } else if (absolute % 60 === 0 && absolute !== 0) {
        setNotificationCustomTimedAmount(String(absolute / 60));
        setNotificationCustomTimedUnit('hour');
      } else {
        setNotificationCustomTimedAmount(String(absolute));
        setNotificationCustomTimedUnit('minute');
      }
    }
    setNotificationCustomOpen(true);
  }, [eventNotifications, tempEventAllDay]);

  const applyNotificationPreset = useCallback((index: number, value: string) => {
    if (value === 'custom') {
      openNotificationCustomModal(index);
      return;
    }
    setEventNotifications((prev) => prev.map((notification, itemIndex) => {
      if (itemIndex !== index) return notification;
      return tempEventAllDay ? buildAllDayNotificationPreset(value) : buildTimedNotificationPreset(value);
    }));
  }, [openNotificationCustomModal, tempEventAllDay]);

  const applyNotificationCustomModal = useCallback(() => {
    if (notificationCustomIndex === null) return;
    const nextNotification = tempEventAllDay
      ? buildAllDayNotificationFromUnit(Number(notificationCustomAllDayAmount) || 0, notificationCustomAllDayUnit, notificationCustomAllDayTime)
      : buildTimedNotificationFromUnit(Number(notificationCustomTimedAmount) || 0, notificationCustomTimedUnit);
    setEventNotifications((prev) => prev.map((notification, index) => (
      index === notificationCustomIndex ? nextNotification : notification
    )));
    resetNotificationCustomState();
  }, [notificationCustomAllDayAmount, notificationCustomAllDayTime, notificationCustomAllDayUnit, notificationCustomIndex, notificationCustomTimedAmount, notificationCustomTimedUnit, resetNotificationCustomState, tempEventAllDay]);

  const getFixedEventTypeLabel = useCallback((type?: 'birthday' | 'myBirthday' | 'other') => {
    if (type === 'birthday') return tx('Doğum Günü', 'Birthday');
    if (type === 'myBirthday') return tx('Kendi Doğum Günüm', 'My Birthday');
    return tx('Yıllık Sabit Tarih', 'Fixed Annual Date');
  }, [tx]);

  const getFixedEventDisplayTitle = useCallback((title: string, type?: 'birthday' | 'myBirthday' | 'other') => {
    if (type === 'myBirthday') return tx('Benim Doğum Günüm', 'My Birthday');
    return title;
  }, [tx]);

  const getUpcomingSourceLabel = useCallback((source: 'custom' | 'fixed' | 'official') => {
    if (source === 'custom') return tx('Normal', 'Normal');
    if (source === 'fixed') return tx('Sabit', 'Fixed');
    return tx('Özel / Resmi', 'Special / Official');
  }, [tx]);

  const getCollectionLabel = useCallback((collectionId?: CalendarCollectionId) => {
    const safeCollectionId: CalendarCollectionId = isCalendarCollectionId(collectionId) ? collectionId : 'personal';
    const found = CALENDAR_COLLECTIONS.find((item) => item.id === safeCollectionId);
    if (!found) return tx('Kişisel', 'Personal');
    return language === 'en' ? found.labelEn : found.labelTr;
  }, [language, tx]);

  const getCollectionColor = useCallback((collectionId?: CalendarCollectionId) => {
    const safeCollectionId: CalendarCollectionId = isCalendarCollectionId(collectionId) ? collectionId : 'personal';
    return CALENDAR_COLLECTIONS.find((item) => item.id === safeCollectionId)?.color || '#3B82F6';
  }, []);

  return {
    manageFixedEventsModalVisible, addFixedEventModalVisible, datesArchiveModalVisible, specialManagerOpen,
    expandedSpecialManager, modalVisible, editingCustomEventId, tempFixedEventTitle,
    tempFixedEventMonth, tempFixedEventDay, tempEventTitle, tempEventDescription,
    tempEventDateInput, tempEventEndDateInput, tempEventAllDay, tempEventStartTime,
    tempEventEndTime, tempEventCollectionId, specialEditSourceId, specialEditSource,
    specialEditTitle, specialEditDateInput, specialEditEndDateInput, eventRecurrencePreset,
    eventNotifications, eventRecurrenceExdates, customRecurrenceOpen, customRecurrenceInterval,
    customRecurrenceUnit, customRecurrenceWeekdays, customRecurrenceMonthMode, customRecurrenceEndMode,
    customRecurrenceUntilInput, customRecurrenceCount, notificationCustomOpen, notificationCustomIndex,
    notificationCustomTimedAmount, notificationCustomTimedUnit, notificationCustomAllDayAmount, notificationCustomAllDayUnit,
    notificationCustomAllDayTime, seriesActionState, tempFixedEventType, isValidTime,
    setManageFixedEventsModalVisible, setAddFixedEventModalVisible, setDatesArchiveModalVisible, setSpecialManagerOpen,
    setExpandedSpecialManager, setModalVisible, setEditingCustomEventId, setTempFixedEventTitle,
    setTempFixedEventMonth, setTempFixedEventDay, setTempEventTitle, setTempEventDescription,
    setTempEventDateInput, setTempEventEndDateInput, setTempEventAllDay, setTempEventStartTime,
    setTempEventEndTime, setTempEventCollectionId, setSpecialEditSourceId, setSpecialEditSource,
    setSpecialEditTitle, setSpecialEditDateInput, setSpecialEditEndDateInput, setEventRecurrencePreset,
    setEventNotifications, setEventRecurrenceExdates, setCustomRecurrenceOpen, setCustomRecurrenceInterval,
    setCustomRecurrenceUnit, setCustomRecurrenceWeekdays, setCustomRecurrenceMonthMode, setCustomRecurrenceEndMode,
    setCustomRecurrenceUntilInput, setCustomRecurrenceCount, setNotificationCustomOpen, setNotificationCustomIndex,
    setNotificationCustomTimedAmount, setNotificationCustomTimedUnit, setNotificationCustomAllDayAmount, setNotificationCustomAllDayUnit,
    setNotificationCustomAllDayTime, setSeriesActionState, setTempFixedEventType,
    normalizeOptionalTime, parsedEventDate, parsedEventEndDate, parsedCustomRecurrenceUntil,
    getNotificationSummaryLabel, getRecurrenceWeekdayLabel, buildCustomRecurrenceValue, currentEventRecurrence,
    tempEventDateWeekday, tempEventEndDateWeekday, customMonthlyDayLabel, customMonthlyNthWeekdayLabel,
    resetCustomRecurrenceState, resetNotificationCustomState, resetCustomEventModal, openCreateEventModal,
    setEventAllDayMode,
    handleStartEditCustomEvent, reminderUnitLabel, formatReminderSummary, formatNotificationSummary,
    toggleCustomRecurrenceWeekday, addNotificationRow, removeNotificationRow, openNotificationCustomModal,
    applyNotificationPreset, applyNotificationCustomModal, getFixedEventTypeLabel, getFixedEventDisplayTitle,
    getUpcomingSourceLabel, getCollectionLabel, getCollectionColor
  };
}
