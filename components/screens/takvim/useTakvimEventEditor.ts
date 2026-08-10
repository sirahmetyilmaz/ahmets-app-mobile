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

  const buildCustomRecurrenceValue = useCallback(() => {
    if (!parsedEventDate) return undefined;
    const interval = Math.max(1, Number(customRecurrenceInterval) || 1);
    const dateObject = parseDateKey(parsedEventDate) || new Date();
    const weekdayCode = getRRuleWeekdayCode(parsedEventDate);
    const freqMap: Record<RecurrenceUnit, 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'> = {
      day: 'DAILY',
      week: 'WEEKLY',
      month: 'MONTHLY',
      year: 'YEARLY',
    };

    const json: NonNullable<CustomEvent['recurrence']>['json'] = {
      freq: freqMap[customRecurrenceUnit],
      interval,
    };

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
      const weekdays = sortRecurrenceWeekdays(customRecurrenceWeekdays.length ? customRecurrenceWeekdays : [weekdayCode]);
      json.byDay = weekdays;
      labelBase = `${labelBase} ${weekdays.map(getRecurrenceWeekdayLabel).join(', ')}`;
    }

    if (customRecurrenceUnit === 'month') {
      if (customRecurrenceMonthMode === 'nthWeekday') {
        json.byDay = [weekdayCode];
        json.bySetPos = getNthWeekdayOfMonth(parsedEventDate);
        labelBase = `${labelBase} ${tx('•', '•')} ${getMonthlyWeekOrderLabel(getNthWeekdayOfMonth(parsedEventDate), language)} ${getRecurrenceWeekdayLabel(weekdayCode)}`;
      } else {
        json.byMonthDay = dateObject.getDate();
        labelBase = `${labelBase} ${tx('•', '•')} ${tx('ayın', 'day')} ${dateObject.getDate()}. ${tx('günü', 'of month')}`;
      }
    }

    if (customRecurrenceUnit === 'year') {
      json.byMonth = dateObject.getMonth() + 1;
      json.byMonthDay = dateObject.getDate();
      labelBase = `${labelBase} ${tx('•', '•')} ${formatShortCalendarDate(parsedEventDate, language)}`;
    }

    if (customRecurrenceEndMode === 'until' && parsedCustomRecurrenceUntil) {
      json.until = `${parsedCustomRecurrenceUntil.replaceAll('-', '')}T235900Z`;
      labelBase = `${labelBase} ${tx('•', '•')} ${tx('şu tarihe kadar', 'until')} ${formatShortCalendarDate(parsedCustomRecurrenceUntil, language)}`;
    }

    if (customRecurrenceEndMode === 'count') {
      json.count = Math.max(1, Number(customRecurrenceCount) || 1);
      labelBase = `${labelBase} ${tx('•', '•')} ${json.count} ${tx('tekrar', 'repeats')}`;
    }

    return {
      label: labelBase,
      rrule: buildRRuleString(json),
      json,
      exdates: eventRecurrenceExdates,
    };
  }, [customRecurrenceCount, customRecurrenceEndMode, customRecurrenceInterval, customRecurrenceMonthMode, customRecurrenceUnit, customRecurrenceWeekdays, eventRecurrenceExdates, getRecurrenceWeekdayLabel, language, parsedCustomRecurrenceUntil, parsedEventDate, tx]);

  const currentEventRecurrence = useMemo(() => {
    if (!parsedEventDate || eventRecurrencePreset === 'none') return undefined;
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
      const json: NonNullable<CustomEvent['recurrence']>['json'] = { freq: 'MONTHLY', byDay: [weekdayCode], bySetPos: getNthWeekdayOfMonth(parsedEventDate) };
      return {
        label: `${tx('Her ayın', 'Every month')} ${getMonthlyWeekOrderLabel(getNthWeekdayOfMonth(parsedEventDate), language)} ${weekdayLabel}`,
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
  }, [buildCustomRecurrenceValue, eventRecurrenceExdates, eventRecurrencePreset, getRecurrenceWeekdayLabel, language, parsedEventDate, tx]);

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
    resetCustomRecurrenceState(baseDate);
    resetNotificationCustomState();
  }, [resetCustomRecurrenceState, resetNotificationCustomState]);
  const openCreateEventModal = useCallback(() => {
    if (!selectedDate) {
      Alert.alert(tx('Hata', 'Error'), tx('Önce takvimden bir gün seçin.', 'Please select a day first.'));
      return;
    }
    resetCustomEventModal(selectedDate);
    setModalVisible(true);
  }, [resetCustomEventModal, selectedDate, tx]);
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
    setEventRecurrenceExdates(recurrence?.exdates || recurrence?.exceptions || []);

    if (!recurrenceJson?.freq) {
      resetCustomRecurrenceState(normalized.date);
    } else {
      setCustomRecurrenceOpen(false);
      setCustomRecurrenceInterval(String(recurrenceJson.interval || 1));
      setCustomRecurrenceWeekdays(sortRecurrenceWeekdays(recurrenceJson.byDay || [weekdayCode]));
      setCustomRecurrenceMonthMode(recurrenceJson.bySetPos ? 'nthWeekday' : 'monthDay');
      if (recurrenceJson.until) {
        setCustomRecurrenceEndMode('until');
        setCustomRecurrenceUntilInput(formatCalendarDateInput(`${recurrenceJson.until.slice(0, 4)}-${recurrenceJson.until.slice(4, 6)}-${recurrenceJson.until.slice(6, 8)}`));
      } else if (recurrenceJson.count) {
        setCustomRecurrenceEndMode('count');
        setCustomRecurrenceCount(String(recurrenceJson.count));
        setCustomRecurrenceUntilInput('');
      } else {
        setCustomRecurrenceEndMode('never');
        setCustomRecurrenceUntilInput('');
        setCustomRecurrenceCount('1');
      }

      if (
        recurrenceJson.freq === 'DAILY'
        && !recurrenceJson.interval
        && !recurrenceJson.count
        && !recurrenceJson.until
      ) {
        setEventRecurrencePreset('daily');
      } else if (
        recurrenceJson.freq === 'WEEKLY'
        && !recurrenceJson.interval
        && JSON.stringify(sortRecurrenceWeekdays(recurrenceJson.byDay || [])) === JSON.stringify(['MO', 'TU', 'WE', 'TH', 'FR'])
      ) {
        setEventRecurrencePreset('weekdays');
      } else if (
        recurrenceJson.freq === 'WEEKLY'
        && !recurrenceJson.interval
        && JSON.stringify(sortRecurrenceWeekdays(recurrenceJson.byDay || [])) === JSON.stringify([weekdayCode])
      ) {
        setEventRecurrencePreset('weeklyCurrentDay');
      } else if (
        recurrenceJson.freq === 'MONTHLY'
        && !recurrenceJson.interval
        && recurrenceJson.bySetPos === getNthWeekdayOfMonth(normalized.date)
        && JSON.stringify(recurrenceJson.byDay || []) === JSON.stringify([weekdayCode])
      ) {
        setEventRecurrencePreset('monthlyFirstWeekday');
      } else if (
        recurrenceJson.freq === 'YEARLY'
        && !recurrenceJson.interval
        && recurrenceJson.byMonth === (parseDateKey(normalized.date)?.getMonth() || 0) + 1
        && recurrenceJson.byMonthDay === (parseDateKey(normalized.date)?.getDate() || 1)
      ) {
        setEventRecurrencePreset('yearlyDate');
      } else {
        setEventRecurrencePreset('custom');
      }

      setCustomRecurrenceUnit(
        recurrenceJson.freq === 'DAILY'
          ? 'day'
          : recurrenceJson.freq === 'WEEKLY'
            ? 'week'
            : recurrenceJson.freq === 'MONTHLY'
              ? 'month'
              : 'year'
      );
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

  useEffect(() => {
    setEventNotifications((prev) => (
      prev.length
        ? prev.map((notification) => (
          tempEventAllDay ? convertNotificationToAllDay(notification) : convertNotificationToTimed(notification)
        ))
        : [tempEventAllDay ? DEFAULT_ALL_DAY_NOTIFICATION : DEFAULT_TIMED_NOTIFICATION]
    ));
  }, [tempEventAllDay]);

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
    if (!found) return tx('Ki?isel', 'Personal');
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
    handleStartEditCustomEvent, reminderUnitLabel, formatReminderSummary, formatNotificationSummary,
    toggleCustomRecurrenceWeekday, addNotificationRow, removeNotificationRow, openNotificationCustomModal,
    applyNotificationPreset, applyNotificationCustomModal, getFixedEventTypeLabel, getFixedEventDisplayTitle,
    getUpcomingSourceLabel, getCollectionLabel, getCollectionColor
  };
}
