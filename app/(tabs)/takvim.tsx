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
import { styles } from '../../components/screens/takvim/TakvimScreenStyles';
import { TakvimScreenView } from '../../components/screens/takvim/TakvimScreenView';
import { TakvimEventRow } from '../../components/screens/takvim/TakvimEventRow';
import { useTakvimEventEditor } from '../../components/screens/takvim/useTakvimEventEditor';
import { useTakvimCalendarNavigation } from '../../components/screens/takvim/useTakvimCalendarNavigation';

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
import type { DisplayEvent } from '@/components/screens/takvim/TakvimScreenModel';
export default function TakvimScreen() {
  const { language, tx } = useLanguage();
  const { user, isGuest, loading: authLoading } = useAuth();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [customEvents, setCustomEvents] = useState<CustomEvent[]>([]);
  const [fetchedHolidays, setFetchedHolidays] = useState<Record<string, ImportantDayMarking>>({});
  const [isLoadingHolidays, setIsLoadingHolidays] = useState(false);
  const [fixedAnnualEvents, setFixedAnnualEvents] = useState<FixedAnnualEvent[]>([]);
  const [managedSpecialEvents, setManagedSpecialEvents] = useState<ManagedSpecialEvent[]>([]);
  const [calendarMutationPending, setCalendarMutationPending] = useState(false);
  const [calendarMutationStatus, setCalendarMutationStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const initialDataLoaded = useRef(false);
  const [isDataReadyForNotificationCheck, setIsDataReadyForNotificationCheck] = useState(false);

  const [activeCollectionFilter, setActiveCollectionFilter] = useState<CalendarCollectionId | 'all'>('all');
  const [showDayTools, setShowDayTools] = useState(false);

  const {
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
  } = useTakvimEventEditor({ selectedDate, setSelectedDate, language, tx });
  const {
    currentCalendarViewDate, setCurrentCalendarViewDate, topCalendarMenuOpen, setTopCalendarMenuOpen,
    isCalendarExpanded, setIsCalendarExpanded, calendarVisualMode, setCalendarVisualMode,
    CALENDAR_COLLAPSED_HEIGHT, CALENDAR_WEEK_HEIGHT, CALENDAR_DAY_HEIGHT, CALENDAR_EXPANDED_HEIGHT,
    calendarHeightAnim, calendarElasticAnim, calendarHeightValueRef, calendarPanStartHeightRef,
    calendarGestureAxisRef, animateCalendarHeight, calendarListRef, syncCalendarViewDate,
    jumpToToday, currentMonthLabel, calendarViewportWidth, setCalendarViewportWidth,
    activeDateKey, weekDateKeys, moveSelectedDateBy, yearMiniMonths,
    setCalendarExpandedSmooth, toggleCalendarExpanded, handleCalendarLayout, applyCalendarVisualMode,
    getGestureAxis, calendarHandlePanResponder
  } = useTakvimCalendarNavigation({ selectedDate, setSelectedDate, language });


  useEffect(() => {
    LocaleConfig.defaultLocale = language;
  }, [language]);

  useEffect(() => {
    if (!calendarMutationStatus) return undefined;
    const timer = setTimeout(() => setCalendarMutationStatus(null), 3200);
    return () => clearTimeout(timer);
  }, [calendarMutationStatus]);




  useFocusEffect(
    useCallback(() => {
      const today = getLocalDateString();
      setCurrentCalendarViewDate((prev) => (prev === today ? prev : today));
      setSelectedDate((prev) => (prev === today ? prev : today));
    }, [])
  );

  const CALENDAR_NOTIFICATION_CHANNEL_ID = 'calendar_reminders_channel';

  const ensureCalendarNotificationsReady = useCallback(async () => {
    const notifications = await loadNotificationsModule();
    if (!notifications) return { notifications: null, granted: false };

    const { status: existingStatus } = await notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const permissionResponse = await notifications.requestPermissionsAsync();
      finalStatus = permissionResponse.status;
    }

    if (finalStatus !== 'granted') {
      console.log('Takvim bildirim izni verilmedi.');
      return { notifications, granted: false };
    }

    if (Platform.OS === 'android') {
      await notifications.setNotificationChannelAsync(CALENDAR_NOTIFICATION_CHANNEL_ID, {
        name: tx('Takvim Hatırlatmaları', 'Calendar reminders'),
        importance: notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        sound: 'default',
      });
    }

    return { notifications, granted: true };
  }, [CALENDAR_NOTIFICATION_CHANNEL_ID, tx]);

  useEffect(() => {
    const blockedMessage = 'VirtualizedList: You have a large list that is slow to update';

    LogBox.ignoreLogs([blockedMessage]);

    const originalWarn = console.warn;
    const originalLog = console.log;

    const shouldBlock = (args: unknown[]) => {
      const first = typeof args?.[0] === 'string' ? args[0] : '';
      return first.includes(blockedMessage);
    };

    console.warn = (...args: unknown[]) => {
      if (shouldBlock(args)) return;
      originalWarn(...args);
    };

    console.log = (...args: unknown[]) => {
      if (shouldBlock(args)) return;
      originalLog(...args);
    };

    return () => {
      console.warn = originalWarn;
      console.log = originalLog;
    };
  }, []);

  useEffect(() => {
    const setupNotificationChannel = async () => {
      await ensureCalendarNotificationsReady();
    };
    setupNotificationChannel();
  }, [ensureCalendarNotificationsReady]);
  useEffect(() => {
    const loadAllDataFromStorage = async () => {
      try {
        const storedEventsString = await getStorageItem(CUSTOM_EVENTS_KEY);
        if (storedEventsString) {
          const storedEvents: CustomEvent[] = JSON.parse(storedEventsString);
          setCustomEvents(storedEvents.map(normalizeCustomEvent).filter((item) => item.title));
        }
      } catch (e) {
        console.error('Tek seferlik etkinlikler y?klenirken hata:', e);
      }
      try {
        const storedFixedEventsString = await getStorageItem(FIXED_ANNUAL_EVENTS_KEY);
        if (storedFixedEventsString) {
          setFixedAnnualEvents(JSON.parse(storedFixedEventsString));
        }
      } catch (e) {
        console.error('Sabit yıllık etkinlikler yüklenirken hata:', e);
      }
      try {
        const shouldMergeNewDefaults = await getStorageItem(SPECIAL_EVENTS_DEFAULT_MERGE_KEY) !== SPECIAL_EVENTS_DEFAULT_MERGE_VERSION;
        const storedSpecialEventsString = await getStorageItem(SPECIAL_EVENTS_KEY);
        if (storedSpecialEventsString !== null) {
          const parsed = JSON.parse(storedSpecialEventsString);
          const storedEvents = Array.isArray(parsed) ? parsed as ManagedSpecialEvent[] : [];
          const events = upgradeManagedSpecialEventRules(storedEvents);
          const nextEvents = shouldMergeNewDefaults ? mergeNewDefaultManagedSpecialEvents(events) : events;
          if (shouldMergeNewDefaults || JSON.stringify(events) !== JSON.stringify(storedEvents)) {
            await setStorageJson(SPECIAL_EVENTS_KEY, nextEvents);
            await setStorageItem(SPECIAL_EVENTS_DEFAULT_MERGE_KEY, SPECIAL_EVENTS_DEFAULT_MERGE_VERSION);
          }
          setManagedSpecialEvents(nextEvents);
        } else {
          const legacyOverridesString = await getStorageItem(BUILT_IN_SPECIAL_OVERRIDES_KEY);
          if (legacyOverridesString) {
            const legacyParsed = JSON.parse(legacyOverridesString);
            const events = Array.isArray(legacyParsed)
              ? upgradeManagedSpecialEventRules(legacyParsed as ManagedSpecialEvent[])
              : buildDefaultManagedSpecialEvents();
            const nextEvents = shouldMergeNewDefaults ? mergeNewDefaultManagedSpecialEvents(events) : events;
            if (shouldMergeNewDefaults) {
              await setStorageJson(SPECIAL_EVENTS_KEY, nextEvents);
              await setStorageItem(SPECIAL_EVENTS_DEFAULT_MERGE_KEY, SPECIAL_EVENTS_DEFAULT_MERGE_VERSION);
            }
            setManagedSpecialEvents(nextEvents);
          } else {
            setManagedSpecialEvents(buildDefaultManagedSpecialEvents());
          }
        }
      } catch (e) {
        console.error('Özel gün ve haftalar yüklenirken hata:', e);
        setManagedSpecialEvents(buildDefaultManagedSpecialEvents());
      } finally {
        initialDataLoaded.current = true;
        setIsDataReadyForNotificationCheck(true); 
      }
    };
    loadAllDataFromStorage();
  }, []);

  useEffect(() => {
    if (!initialDataLoaded.current) return;
    const saveEvents = async () => {
      try {
        await setStorageJson(CUSTOM_EVENTS_KEY, customEvents);
      } catch (e) {
        console.error('Etkinlikler kaydedilirken hata olu?tu:', e);
      }
    };
    saveEvents();
  }, [customEvents]);

  useEffect(() => {
    if (!initialDataLoaded.current) return;
    const saveFixedAnnualEvents = async () => {
      try {
        await setStorageJson(FIXED_ANNUAL_EVENTS_KEY, fixedAnnualEvents);
      } catch (e) {
        console.error('Sabit yıllık etkinlikler kaydedilirken hata:', e);
      }
    };
    saveFixedAnnualEvents();
  }, [fixedAnnualEvents]);

  useEffect(() => {
    if (!initialDataLoaded.current) return;
    const saveManagedSpecialEvents = async () => {
      try {
        await setStorageJson(SPECIAL_EVENTS_KEY, managedSpecialEvents);
      } catch (e) {
        console.error('Özel gün ve haftalar kaydedilirken hata:', e);
      }
    };
    saveManagedSpecialEvents();
  }, [managedSpecialEvents]);

  const persistCustomEvents = useCallback(async (updater: (events: CustomEvent[]) => CustomEvent[]) => {
    if (user?.uid && firebaseEnabled) {
      const nextEvents = await transactManagedJsonValue<CustomEvent[]>(
        user.uid,
        '@TakvimScreen:customEvents',
        customEvents,
        updater,
      );
      const normalizedNextEvents = nextEvents.map(normalizeCustomEvent).filter((item) => item.title);
      setCustomEvents(normalizedNextEvents);
      return normalizedNextEvents;
    }

    let nextEvents: CustomEvent[] = [];
    setCustomEvents((prev) => {
      nextEvents = updater(prev);
      return nextEvents.map(normalizeCustomEvent).filter((item) => item.title);
    });
    return nextEvents.map(normalizeCustomEvent).filter((item) => item.title);
  }, [customEvents, user?.uid]);

  const persistFixedAnnualEvents = useCallback(async (updater: (events: FixedAnnualEvent[]) => FixedAnnualEvent[]) => {
    if (user?.uid && firebaseEnabled) {
      const nextEvents = await transactManagedJsonValue<FixedAnnualEvent[]>(
        user.uid,
        '@TakvimScreen:fixedAnnualEvents',
        fixedAnnualEvents,
        updater,
      );
      setFixedAnnualEvents(nextEvents);
      return nextEvents;
    }

    let nextEvents: FixedAnnualEvent[] = [];
    setFixedAnnualEvents((prev) => {
      nextEvents = updater(prev);
      return nextEvents;
    });
    return nextEvents;
  }, [fixedAnnualEvents, user?.uid]);

  const persistManagedSpecialEvents = useCallback(async (updater: (events: ManagedSpecialEvent[]) => ManagedSpecialEvent[]) => {
    if (user?.uid && firebaseEnabled) {
      const nextEvents = await transactManagedJsonValue<ManagedSpecialEvent[]>(
        user.uid,
        SPECIAL_EVENTS_KEY,
        managedSpecialEvents,
        updater,
      );
      setManagedSpecialEvents(nextEvents);
      return nextEvents;
    }

    let nextEvents: ManagedSpecialEvent[] = [];
    setManagedSpecialEvents((prev) => {
      nextEvents = updater(prev);
      return nextEvents;
    });
    return nextEvents;
  }, [managedSpecialEvents, user?.uid]);

  const runCalendarMutation = useCallback(async (
    action: () => Promise<void>,
    successMessage: string,
    errorMessage: string,
  ) => {
    if (calendarMutationPending) return false;
    setCalendarMutationPending(true);
    setCalendarMutationStatus(null);
    try {
      await action();
      setCalendarMutationStatus({ type: 'success', message: successMessage });
      return true;
    } catch (error) {
      console.error(error);
      setCalendarMutationStatus({ type: 'error', message: errorMessage });
      Alert.alert(tx('Hata', 'Error'), errorMessage);
      return false;
    } finally {
      setCalendarMutationPending(false);
    }
  }, [calendarMutationPending, tx]);

  const startNewSpecialEvent = useCallback(() => {
    setSpecialEditSourceId(null);
    setSpecialEditSource('Özel Gün');
    setSpecialEditTitle('');
    setSpecialEditDateInput(selectedDate ? formatCalendarMonthDayInput(selectedDate) : '');
    setSpecialEditEndDateInput('');
    setSpecialManagerOpen(true);
  }, [selectedDate]);

  const startEditSpecialEvent = useCallback((event: EditableManagedSpecialEvent) => {
    setSpecialEditSourceId(event.sourceId);
    setSpecialEditSource(event.source);
    setSpecialEditTitle(event.title);
    setSpecialEditDateInput(formatCalendarMonthDayInput(event.date));
    setSpecialEditEndDateInput(event.endDate ? formatCalendarMonthDayInput(event.endDate) : '');
    setSpecialManagerOpen(true);
  }, []);

  const handleSaveSpecialEvent = useCallback(async () => {
    const parsedDate = parseCalendarMonthDayInput(specialEditDateInput);
    const parsedEndDate = parseCalendarMonthDayInput(specialEditEndDateInput);
    if (!parsedDate || (specialEditEndDateInput.trim() && !parsedEndDate)) {
      setCalendarMutationStatus({ type: 'error', message: tx('Özel gün tarihini kontrol et.', 'Check the special date.') });
      return;
    }
    if (parsedEndDate && parsedEndDate.key < parsedDate.key) {
      setCalendarMutationStatus({ type: 'error', message: tx('Bitiş tarihi başlangıçtan önce olamaz.', 'End date cannot be before start date.') });
      return;
    }
    const title = specialEditTitle.trim();
    if (!title) {
      setCalendarMutationStatus({ type: 'error', message: tx('Başlık boş olamaz.', 'Title cannot be empty.') });
      return;
    }

    await runCalendarMutation(async () => {
      const sourceId = specialEditSourceId || `custom-special-${Date.now()}`;
      await persistManagedSpecialEvents((prev) => [
        {
          sourceId,
          title,
          date: `0000-${parsedDate.month}-${parsedDate.day}`,
          endDate: parsedEndDate && parsedEndDate.key > parsedDate.key ? `0000-${parsedEndDate.month}-${parsedEndDate.day}` : undefined,
          source: specialEditSource,
          updatedAt: Date.now(),
        },
        ...prev.filter((item) => item.sourceId !== sourceId),
      ]);
      setSpecialEditSourceId(null);
      setSpecialEditTitle('');
      setSpecialEditDateInput('');
      setSpecialEditEndDateInput('');
    }, specialEditSourceId ? tx('Özel gün / hafta güncellendi.', 'Special day / week updated.') : tx('Yeni özel gün / hafta eklendi.', 'New special day / week added.'), tx('Özel gün / hafta kaydedilemedi.', 'Special day / week could not be saved.'));
  }, [persistManagedSpecialEvents, runCalendarMutation, specialEditDateInput, specialEditEndDateInput, specialEditSource, specialEditSourceId, specialEditTitle, tx]);

  const handleDeleteSpecialEvent = useCallback(async (sourceId: string) => {
    await runCalendarMutation(async () => {
      await persistManagedSpecialEvents((prev) => prev.filter((item) => item.sourceId !== sourceId));
      if (specialEditSourceId === sourceId) {
        setSpecialEditSourceId(null);
        setSpecialEditTitle('');
      }
    }, tx('Özel gün / hafta silindi.', 'Special day / week deleted.'), tx('Özel gün / hafta silinemedi.', 'Special day / week could not be deleted.'));
  }, [persistManagedSpecialEvents, runCalendarMutation, specialEditSourceId, tx]);

  const closeSeriesActionDialog = useCallback(() => {
    setSeriesActionState(null);
  }, []);

  const openRecurringSeriesAction = useCallback((mode: RecurringSeriesActionMode, eventId: string, occurrenceDate: string) => {
    setSeriesActionState({ mode, eventId, occurrenceDate });
  }, []);

  const applyRecurringSeriesScope = useCallback(async (scope: RecurringSeriesActionScope) => {
    if (!seriesActionState) return;
    const sourceEvent = customEvents.find((event) => event.id === seriesActionState.eventId);
    if (!sourceEvent?.recurrence?.json) {
      closeSeriesActionDialog();
      return;
    }

    const { mode, occurrenceDate } = seriesActionState;

    if (mode === 'edit') {
      if (scope === 'all') {
        closeSeriesActionDialog();
        handleStartEditCustomEvent(sourceEvent);
        return;
      }

      if (scope === 'single') {
        const detachedEvent = buildDetachedOccurrenceEvent(sourceEvent, occurrenceDate);
        const nextExdates = uniqSortedIsoDates([...(sourceEvent.recurrence.exdates || []), occurrenceDate]);
        await persistCustomEvents((prev) => [
          detachedEvent,
          ...prev.map((event) => (
            event.id === sourceEvent.id
              ? { ...event, recurrence: buildRecurrenceWithExdates(event.date, event.recurrence?.json || sourceEvent.recurrence!.json!, nextExdates) }
              : event
          )),
        ]);
        closeSeriesActionDialog();
        handleStartEditCustomEvent(detachedEvent);
        return;
      }

      if (occurrenceDate <= sourceEvent.date) {
        closeSeriesActionDialog();
        handleStartEditCustomEvent(sourceEvent);
        return;
      }

      const leadingRecurrence = buildSeriesBeforeRecurrence(sourceEvent, occurrenceDate);
      const followingRecurrence = buildSeriesFollowingRecurrence(sourceEvent, occurrenceDate);
      if (!followingRecurrence) {
        closeSeriesActionDialog();
        handleStartEditCustomEvent(sourceEvent);
        return;
      }

      const splitEvent: CustomEvent = {
        ...sourceEvent,
        id: `event-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        date: occurrenceDate,
        recurrence: followingRecurrence,
      };

      await persistCustomEvents((prev) => {
        const next = prev
          .map((event) => (event.id === sourceEvent.id ? { ...event, recurrence: leadingRecurrence || undefined } : event))
          .filter((event) => event.id !== sourceEvent.id || Boolean(leadingRecurrence));
        return [splitEvent, ...next];
      });
      closeSeriesActionDialog();
      handleStartEditCustomEvent(splitEvent);
      return;
    }

    if (scope === 'all') {
      await appendArchiveItems(createArchiveItem({
        source: 'calendar',
        reason: 'deleted',
        title: sourceEvent.title || 'Başlıksız',
        description: sourceEvent.description,
        originalId: sourceEvent.id,
        date: sourceEvent.date,
        endDate: sourceEvent.endDate,
        time: sourceEvent.time,
        endTime: sourceEvent.endTime,
        payload: sourceEvent,
      }));
      await persistCustomEvents((prev) => prev.filter((event) => event.id !== sourceEvent.id));
      closeSeriesActionDialog();
      return;
    }

    if (scope === 'single') {
      const nextExdates = uniqSortedIsoDates([...(sourceEvent.recurrence.exdates || []), occurrenceDate]);
      await persistCustomEvents((prev) => prev.map((event) => (
        event.id === sourceEvent.id
          ? { ...event, recurrence: buildRecurrenceWithExdates(event.date, event.recurrence?.json || sourceEvent.recurrence!.json!, nextExdates) }
          : event
      )));
      closeSeriesActionDialog();
      return;
    }

    if (occurrenceDate <= sourceEvent.date) {
      await persistCustomEvents((prev) => prev.filter((event) => event.id !== sourceEvent.id));
      closeSeriesActionDialog();
      return;
    }

    const leadingRecurrence = buildSeriesBeforeRecurrence(sourceEvent, occurrenceDate);
    if (!leadingRecurrence) {
      await persistCustomEvents((prev) => prev.filter((event) => event.id !== sourceEvent.id));
      closeSeriesActionDialog();
      return;
    }

    await persistCustomEvents((prev) => prev.map((event) => (
      event.id === sourceEvent.id ? { ...event, recurrence: leadingRecurrence } : event
    )));
    closeSeriesActionDialog();
  }, [closeSeriesActionDialog, customEvents, handleStartEditCustomEvent, persistCustomEvents, seriesActionState]);

  const handleRecurringSeriesScope = useCallback(async (scope: RecurringSeriesActionScope) => {
    if (!seriesActionState) return false;
    const successMessage = seriesActionState.mode === 'edit'
      ? (scope === 'single'
        ? tx('Bu etkinlik düzenleme panelinde açıldı.', 'This event opened in edit mode.')
        : scope === 'following'
          ? tx('Seri bu tarihten itibaren bölündü.', 'Series was split from this date.')
          : tx('Tüm seri düzenleme panelinde açıldı.', 'Entire series opened in edit mode.'))
      : (scope === 'single'
        ? tx('Bu tarih seriden kaldırıldı.', 'This occurrence was removed from the series.')
        : scope === 'following'
          ? tx('Bu tarih ve sonrası kaldırıldı.', 'This and following occurrences were removed.')
          : tx('Tüm seri kaldırıldı.', 'Entire series was removed.'));
    return runCalendarMutation(
      () => applyRecurringSeriesScope(scope),
      successMessage,
      seriesActionState.mode === 'edit'
        ? tx('Yinelenen etkinlik güncellenemedi.', 'Recurring event could not be updated.')
        : tx('Yinelenen etkinlik silinemedi.', 'Recurring event could not be deleted.')
    );
  }, [applyRecurringSeriesScope, runCalendarMutation, seriesActionState, tx]);

  useEffect(() => {
    const fetchHolidaysForTimeRange = async () => {
      if (authLoading) return;
      if (GOOGLE_CALENDAR_API_URL && (!user || isGuest)) {
        setIsLoadingHolidays(false);
        return;
      }
      if (!GOOGLE_CALENDAR_API_URL) {
        console.warn("Google Calendar Worker adresi tanımlı değil. Resmi tatiller çekilmeyecek.");
        setIsLoadingHolidays(false);
        return;
      }
      setIsLoadingHolidays(true);

      const today = new Date();
      const oneYearAgo = new Date();
      const oneYearLater = new Date();

      oneYearAgo.setFullYear(today.getFullYear() - 1);
      oneYearLater.setFullYear(today.getFullYear() + 1);

      const timeMin = oneYearAgo.toISOString();
      const timeMax = oneYearLater.toISOString();
      const url = `${GOOGLE_CALENDAR_API_URL}?calendarId=${encodeURIComponent(TURKISH_HOLIDAYS_CALENDAR_ID)}&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`;

      try {
        const response = await fetchWithWorkerAuth(url);
        if (!response.ok) {
          const errorData = await response.json().catch(() => ({ error: { message: 'Bilinmeyen API hatas?' } }));
          console.error('Google Calendar API hatas?:', response.status, errorData);
          throw new Error(`Google Calendar API iste?i ba?ar?s?z: ${response.status} ${errorData.error?.message || ''}`);
        }
        const data = await response.json();
        const holidays: Record<string, ImportantDayMarking> = {};
        if (data.items) {
          data.items.forEach((event: any) => {
            const eventDate = event.start.date; 
            if (eventDate && event.summary) {
              holidays[eventDate] = {
                dots: [{ color: googleApiHolidayColor, selectedDotColor: 'white' }],
                marked: true,
                label: event.summary, // Bu label, ImportantDayMarking i?in, takvim alt? liste i?in.
              };
            }
          });
        }
        setFetchedHolidays(holidays);
      } catch (error: any) {
        console.error('Google Calendar tatilleri ?ekilirken hata:', error);
        Alert.alert(tx('Tatil Yükleme Hatası', 'Holiday Loading Error'), tx('Resmi tatiller yüklenirken bir sorun oluştu. İnternet bağlantınızı kontrol edip tekrar deneyin.', 'An issue occurred while loading holidays. Check your internet connection and try again.'));
      } finally {
        setIsLoadingHolidays(false);
      }
    };
    fetchHolidaysForTimeRange();
  }, [authLoading, isGuest, tx, user]);

  const customEventsByDate = useMemo(() => {
    const grouped: Record<string, CustomEvent[]> = {};
    customEvents.forEach((event) => {
      if (!grouped[event.date]) grouped[event.date] = [];
      grouped[event.date].push(event);
    });
    return grouped;
  }, [customEvents]);

  const fixedAnnualEventsByMonthDay = useMemo(() => {
    const grouped: Record<string, FixedAnnualEvent[]> = {};
    fixedAnnualEvents.forEach((event) => {
      const key = `${event.month.padStart(2, '0')}-${event.day.padStart(2, '0')}`;
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(event);
    });
    return grouped;
  }, [fixedAnnualEvents]);

  const builtInSpecialEvents = useMemo<EditableManagedSpecialEvent[]>(() => {
    const currentYear = Number(currentCalendarViewDate.slice(0, 4)) || new Date().getFullYear();
    const years = [currentYear - 1, currentYear, currentYear + 1];
    return managedSpecialEvents
      .flatMap((event) => years.map((year) => {
        const builtInEvent = event.usesBuiltInRule ? resolveBuiltInSpecialDayForSourceId(event.sourceId, year) : null;
        return {
          id: `special-${event.sourceId}-${year}`,
          sourceId: event.sourceId,
          date: builtInEvent?.date || getAnnualSpecialDateForYear(event.date, year),
          endDate: builtInEvent?.endDate || (event.endDate ? getAnnualSpecialDateForYear(event.endDate, year) : undefined),
          title: event.title,
          source: event.source,
        };
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, language === 'en' ? 'en' : 'tr'));
  }, [currentCalendarViewDate, language, managedSpecialEvents]);

  const expandManagedSpecialEventToDates = useCallback((event: EditableManagedSpecialEvent) => {
    const rangeEnd = event.endDate && event.endDate >= event.date ? event.endDate : event.date;
    const dates: string[] = [];
    for (let cursor = event.date; cursor <= rangeEnd; cursor = addDaysToDateKey(cursor, 1)) {
      dates.push(cursor);
    }
    return dates;
  }, []);

  const builtInSpecialEventsByDate = useMemo(() => {
    const grouped: Record<string, { id: string; title: string; source: string }[]> = {};
    builtInSpecialEvents.forEach((event) => {
      expandManagedSpecialEventToDates(event).forEach((date) => {
        if (!grouped[date]) grouped[date] = [];
        grouped[date].push({ id: event.id, title: event.title, source: event.source });
      });
    });
    return grouped;
  }, [builtInSpecialEvents, expandManagedSpecialEventToDates]);

  const specialManagerEvents = useMemo(() => {
    const todayDateKey = getLocalDateString();
    const currentYear = Number(todayDateKey.slice(0, 4)) || new Date().getFullYear();
    const years = [currentYear, currentYear + 1];
    const map = new Map<string, EditableManagedSpecialEvent>();
    managedSpecialEvents.forEach((event) => {
      years.forEach((year) => {
        const builtInEvent = event.usesBuiltInRule ? resolveBuiltInSpecialDayForSourceId(event.sourceId, year) : null;
        const nextEvent: EditableManagedSpecialEvent = {
          id: `manager-${event.sourceId}-${year}`,
          sourceId: event.sourceId,
          date: builtInEvent?.date || getAnnualSpecialDateForYear(event.date, year),
          endDate: builtInEvent?.endDate || (event.endDate ? getAnnualSpecialDateForYear(event.endDate, year) : undefined),
          title: event.title,
          source: event.source,
        };
        const previous = map.get(event.sourceId);
        if (!previous || (previous.date < todayDateKey && nextEvent.date >= todayDateKey) || (nextEvent.date >= todayDateKey && nextEvent.date < previous.date)) {
          map.set(event.sourceId, nextEvent);
        }
      });
    });
    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, language === 'en' ? 'en' : 'tr'));
  }, [language, managedSpecialEvents]);

  const getCalendarPreviewLabel = useCallback((title: string) => title.trim(), []);

  const buildDatePreviewForDate = useCallback((dateString: string) => {
    const [, monthStr, dayStr] = dateString.split('-');
    const eventTitles: string[] = [];
    const badges: Array<{ text: string; color: string }> = [];

    if (staticImportantDays[dateString]?.label) {
      eventTitles.push(staticImportantDays[dateString].label);
      badges.push({ text: staticImportantDays[dateString].label, color: '#EC4899' });
    }
    if (fetchedHolidays[dateString]?.label && !eventTitles.includes(fetchedHolidays[dateString].label)) {
      eventTitles.push(fetchedHolidays[dateString].label);
      badges.push({ text: fetchedHolidays[dateString].label, color: '#A855F7' });
    }
    customEvents.forEach((event) => {
      if (!isCustomEventActiveOnDate(event, dateString)) return;
      const label = event.allDay
        ? `${tx('Tüm gün', 'All day')} • ${event.title}`
        : event.time
          ? `${event.time}${event.endTime ? `-${event.endTime}` : ''} • ${event.title}`
          : event.title;
      if (!eventTitles.includes(label)) eventTitles.push(label);
      badges.push({ text: label, color: getCollectionColor(event.collectionId) });
    });
    (fixedAnnualEventsByMonthDay[`${monthStr}-${dayStr}`] || []).forEach((event) => {
      if (!eventTitles.includes(event.title)) eventTitles.push(event.title);
      badges.push({ text: event.title, color: fixedAnnualEventColor });
    });
    (builtInSpecialEventsByDate[dateString] || []).forEach((event) => {
      if (!eventTitles.includes(event.title)) eventTitles.push(event.title);
      badges.push({ text: event.title, color: event.source === 'Hafta' ? '#2DD4BF' : '#EC4899' });
    });

    const seen = new Set<string>();
    return {
      eventTitles: Array.from(new Set(eventTitles)),
      badges: badges.filter((item) => {
        const key = `${item.text}-${item.color}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    };
  }, [builtInSpecialEventsByDate, customEvents, fetchedHolidays, fixedAnnualEventsByMonthDay, getCollectionColor, tx]);

  const visibleCalendarPreviewMap = useMemo(() => {
    const baseDate = parseDateKey(currentCalendarViewDate) || new Date();
    const startDate = new Date(baseDate.getFullYear(), baseDate.getMonth() - 1, 1);
    const endDate = new Date(baseDate.getFullYear(), baseDate.getMonth() + 2, 0);
    const previewMap: Record<string, { eventTitles: string[]; badges: Array<{ text: string; color: string }> }> = {};

    const startDateKey = getLocalDateString(startDate);
    const endDateKey = getLocalDateString(endDate);

    const appendPreviewItem = (dateKey: string, text: string, color: string) => {
      if (!previewMap[dateKey] || !text.trim()) return;
      if (!previewMap[dateKey].eventTitles.includes(text)) {
        previewMap[dateKey].eventTitles.push(text);
      }
      const existingBadge = previewMap[dateKey].badges.find((item) => item.text === text && item.color === color);
      if (!existingBadge) {
        previewMap[dateKey].badges.push({ text, color });
      }
    };

    for (let dateKey = startDateKey; dateKey <= endDateKey; dateKey = addDaysToDateKey(dateKey, 1)) {
      previewMap[dateKey] = { eventTitles: [], badges: [] };
    }

    Object.entries(staticImportantDays).forEach(([dateKey, entry]) => {
      if (!previewMap[dateKey] || !entry?.label) return;
      appendPreviewItem(dateKey, entry.label, '#EC4899');
    });

    Object.entries(fetchedHolidays).forEach(([dateKey, entry]) => {
      if (!previewMap[dateKey] || !entry?.label) return;
      appendPreviewItem(dateKey, entry.label, '#A855F7');
    });

    customEvents.forEach((event) => {
      const spans = getEventOccurrenceSpansInWindow(event, startDateKey, endDateKey, 800);
      const label = getCalendarPreviewLabel(event.title);
      spans.forEach((span) => {
        for (let dateKey = span.start; dateKey <= span.end; dateKey = addDaysToDateKey(dateKey, 1)) {
          appendPreviewItem(dateKey, label, getCollectionColor(event.collectionId));
        }
      });
    });

    Object.entries(fixedAnnualEventsByMonthDay).forEach(([monthDayKey, items]) => {
      Object.keys(previewMap).forEach((dateKey) => {
        const [, monthStr, dayStr] = dateKey.split('-');
        if (`${monthStr}-${dayStr}` !== monthDayKey) return;
        items.forEach((event) => {
          appendPreviewItem(dateKey, event.title, fixedAnnualEventColor);
        });
      });
    });

    Object.entries(builtInSpecialEventsByDate).forEach(([dateKey, items]) => {
      if (!previewMap[dateKey]) return;
      items.forEach((event) => {
        appendPreviewItem(dateKey, event.title, event.source === 'Hafta' ? '#2DD4BF' : '#EC4899');
      });
    });

    Object.keys(previewMap).forEach((dateKey) => {
      previewMap[dateKey] = {
        eventTitles: previewMap[dateKey].eventTitles.slice(0, 2),
        badges: previewMap[dateKey].badges.slice(0, 2),
      };
    });

    return previewMap;
  }, [
    builtInSpecialEventsByDate,
    currentCalendarViewDate,
    customEvents,
    fetchedHolidays,
    fixedAnnualEventsByMonthDay,
    getCalendarPreviewLabel,
    getCollectionColor,
    staticImportantDays,
  ]);

  const getVisiblePreviewEventsForDate = useCallback((dateString: string): string[] => (
    visibleCalendarPreviewMap[dateString]?.eventTitles || buildDatePreviewForDate(dateString).eventTitles
  ), [buildDatePreviewForDate, visibleCalendarPreviewMap]);

  const getVisiblePreviewBadgesForDate = useCallback((dateString: string): Array<{ text: string; color: string }> => (
    visibleCalendarPreviewMap[dateString]?.badges || buildDatePreviewForDate(dateString).badges
  ), [buildDatePreviewForDate, visibleCalendarPreviewMap]);

  const getEventsForDate = useCallback((dateString: string): string[] => {
    const [, monthStr, dayStr] = dateString.split('-');
    const eventTitles: string[] = [];

    // Statik önemli günler
    if (staticImportantDays[dateString]?.label) {
      eventTitles.push(staticImportantDays[dateString].label);
    }
    // API'den çekilen tatiller
    if (fetchedHolidays[dateString]?.label && !eventTitles.includes(fetchedHolidays[dateString].label)) {
      eventTitles.push(fetchedHolidays[dateString].label);
    }
    // Kullanıcının tek seferlik etkinlikleri
    customEvents.forEach((event) => {
      if (!isCustomEventActiveOnDate(event, dateString)) return;
      const label = event.allDay
        ? `${tx('Tüm gün', 'All day')} • ${event.title}`
        : event.time
          ? `${event.time}${event.endTime ? `-${event.endTime}` : ''} • ${event.title}`
          : event.title;
      if (!eventTitles.includes(label)) eventTitles.push(label);
    });
    (fixedAnnualEventsByMonthDay[`${monthStr}-${dayStr}`] || []).forEach((fa) => {
      if (!eventTitles.includes(fa.title)) eventTitles.push(fa.title);
    });
    (builtInSpecialEventsByDate[dateString] || []).forEach((event) => {
      if (!eventTitles.includes(event.title)) eventTitles.push(event.title);
    });

    return Array.from(new Set(eventTitles)); // Benzersiz ba?l?klar? d?nd?r
  }, [builtInSpecialEventsByDate, customEvents, fetchedHolidays, fixedAnnualEventsByMonthDay, tx]);

  const getEventBadgesForDate = useCallback((dateString: string): Array<{ text: string; color: string }> => {
    const [, monthStr, dayStr] = dateString.split('-');
    const badges: Array<{ text: string; color: string }> = [];

    if (staticImportantDays[dateString]?.label) {
      badges.push({ text: staticImportantDays[dateString].label, color: '#EC4899' });
    }

    if (fetchedHolidays[dateString]?.label) {
      badges.push({ text: fetchedHolidays[dateString].label, color: '#A855F7' });
    }

    customEvents.forEach((event) => {
      if (!isCustomEventActiveOnDate(event, dateString)) return;
      const label = event.allDay
        ? `${tx('Tüm gün', 'All day')} • ${event.title}`
        : event.time
          ? `${event.time}${event.endTime ? `-${event.endTime}` : ''} • ${event.title}`
          : event.title;
      badges.push({ text: label, color: getCollectionColor(event.collectionId) });
    });

    (fixedAnnualEventsByMonthDay[`${monthStr}-${dayStr}`] || []).forEach((event) => {
      badges.push({ text: event.title, color: fixedAnnualEventColor });
    });

    (builtInSpecialEventsByDate[dateString] || []).forEach((event) => {
      badges.push({ text: event.title, color: event.source === 'Hafta' ? '#2DD4BF' : '#EC4899' });
    });

    const seen = new Set<string>();
    return badges.filter((item) => {
      const key = `${item.text}-${item.color}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [builtInSpecialEventsByDate, customEvents, fetchedHolidays, fixedAnnualEventsByMonthDay, getCollectionColor, tx]);

  const scheduleDailyCalendarReminders = useCallback(async () => {
    const notificationSetup = await ensureCalendarNotificationsReady();
    const notifications = notificationSetup.notifications;
    if (!notifications || !notificationSetup.granted) return;
    const now = new Date();
    const todayDateObj = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tomorrowDateObj = new Date(todayDateObj);
    tomorrowDateObj.setDate(todayDateObj.getDate() + 1);

    const todayString = `${todayDateObj.getFullYear()}-${String(todayDateObj.getMonth() + 1).padStart(2, '0')}-${String(todayDateObj.getDate()).padStart(2, '0')}`;
    const tomorrowString = `${tomorrowDateObj.getFullYear()}-${String(tomorrowDateObj.getMonth() + 1).padStart(2, '0')}-${String(tomorrowDateObj.getDate()).padStart(2, '0')}`;

    const eventsToday = getEventsForDate(todayString);
    const eventsTomorrow = getEventsForDate(tomorrowString);

    const scheduleSingleNotification = async (
      baseDate: Date,
      eventTitles: string[],
      hour: number,
      minute: number,
      second: number,
      dateLabelForIdentifier: string // 'today' or 'tomorrow'
    ) => {
      const timeSuffix = `${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}`;
      const identifier = `calendar-${dateLabelForIdentifier}-${timeSuffix}`;

      try {
        await notifications.cancelScheduledNotificationAsync(identifier);
      } catch (cancelError) {
        console.log(`İptal edilecek bildirim bulunamadı (${identifier}) veya hata oluştu:`, cancelError);
      }

      if (eventTitles.length === 0) {
        return;
      }

      const targetDateTime = new Date(baseDate);
      targetDateTime.setHours(hour, minute, second, 0);

      if (targetDateTime.getTime() <= Date.now()) {
        return;
      }

      const title = dateLabelForIdentifier === 'today' ? tx('🔔 Bugünün Etkinlikleri', "🔔 Today's Events") : tx('🔔 Yarının Etkinlikleri', "🔔 Tomorrow's Events");
      const joined = eventTitles.join(', ');
      const body = joined.substring(0, 150) + (joined.length > 150 ? "..." : "");
      try {
        await notifications.scheduleNotificationAsync({
          content: {
            title,
            body,
            sound: 'default',
            ...(Platform.OS === 'android' && { channelId: CALENDAR_NOTIFICATION_CHANNEL_ID }),
          },
          identifier,
          trigger: {
            type: 'date',
            date: targetDateTime
          } as any,
        });
      } catch (e) {
        console.error(`Bildirim planlama hatası (${identifier}):`, e);
      }
    };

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

    try {
      const scheduled = await notifications.getAllScheduledNotificationsAsync();
      const staleIds = scheduled
        .map((item: any) => String(item?.identifier || ''))
        .filter((identifier) => identifier.startsWith('calendar-event-reminder-'));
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

          const identifier = `calendar-event-reminder-${event.id}-${span.start}-${notificationIndex}`;
          const bodyTime = event.allDay
            ? tx('Tüm gün', 'All day')
            : event.time
              ? `${tx('Saat', 'Time')}: ${event.time}`
              : tx('Saat belirtilmedi', 'Time not set');
          const bodyDate = formatShortCalendarDate(span.start, language);
          const body = `${event.title} • ${bodyDate} • ${bodyTime}`;

          try {
            await notifications.scheduleNotificationAsync({
              content: {
                title: tx('⏰ Etkinlik Hatırlatması', '⏰ Event reminder'),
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

    // Bugün için planla
    await scheduleSingleNotification(todayDateObj, eventsToday, 0, 0, 5, 'today'); // Gece yarısı
    await scheduleSingleNotification(todayDateObj, eventsToday, 12, 0, 5, 'today'); // Öğlen

    // Yarın için planla
    await scheduleSingleNotification(tomorrowDateObj, eventsTomorrow, 0, 0, 5, 'tomorrow'); // Gece yarısı
    await scheduleSingleNotification(tomorrowDateObj, eventsTomorrow, 12, 0, 5, 'tomorrow'); // Öğlen

  }, [CALENDAR_NOTIFICATION_CHANNEL_ID, customEvents, ensureCalendarNotificationsReady, getEventsForDate, language, tx]);

  useEffect(() => {
    if (isDataReadyForNotificationCheck) {
      scheduleDailyCalendarReminders();
    }
  }, [isDataReadyForNotificationCheck, scheduleDailyCalendarReminders]);

  useFocusEffect(
    useCallback(() => {
      if (isDataReadyForNotificationCheck) {
        void scheduleDailyCalendarReminders();
      }
      return undefined;
    }, [isDataReadyForNotificationCheck, scheduleDailyCalendarReminders])
  );

  useEffect(() => {
    if (!isDataReadyForNotificationCheck) return undefined;

    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5, 0);
    const delay = Math.max(1000, nextMidnight.getTime() - now.getTime());
    const timeout = setTimeout(() => {
      void scheduleDailyCalendarReminders();
    }, delay);

    return () => clearTimeout(timeout);
  }, [customEvents, isDataReadyForNotificationCheck, scheduleDailyCalendarReminders]);

  const markedDates = useMemo(() => {
    if (calendarVisualMode !== 'year') {
      if (!selectedDate) return {};
      return {
        [selectedDate]: {
          selected: true,
          selectedColor: '#007AFF',
          selectedTextColor: '#FFFFFF',
        },
      };
    }
    const newMarkedDates: Record<string, CustomMarking> = {};
    // selectedDate'e göre değil, her zaman mevcut yıla göre sabit yıllık etkinlikleri hesapla
    // Ancak takvimde gezinirken farklı yıllar gösterilebileceği için,
    // takvimin o an gösterdiği ayın yılını almak daha doğru olabilir.
    // Şimdilik basitlik adına mevcut yılı kullanalım veya selectedDate'in yılını.
    const currentYearToDisplay = parseInt(currentCalendarViewDate.substring(0, 4), 10);

    // 1. Statik önemli günleri ekle
    Object.keys(staticImportantDays).forEach(date => {
      const item = staticImportantDays[date];
      if (!newMarkedDates[date]) newMarkedDates[date] = { dots: [] };
      newMarkedDates[date].dots = [...(newMarkedDates[date].dots || []), ...item.dots.map(d => ({...d, key: `static-${date}-${d.color}`}))];
      newMarkedDates[date].marked = item.marked;
    });

    // 2. API'den çekilen tatilleri ekle
    Object.keys(fetchedHolidays).forEach(date => {
      const holiday = fetchedHolidays[date];
      if (!newMarkedDates[date]) newMarkedDates[date] = { dots: [] };
      if (!newMarkedDates[date].dots?.some(d => d.color === googleApiHolidayColor)) {
         newMarkedDates[date].dots = [...(newMarkedDates[date].dots || []), ...holiday.dots.map(d => ({...d, key: `holiday-${date}-${d.color}`}))];
      }
      newMarkedDates[date].marked = holiday.marked;
    });

    // 3. Kullanıcı etkinliklerini ekle
    customEvents.forEach(event => {
      const color = customEventColor;
      const yearStart = `${currentYearToDisplay}-01-01`;
      const yearEnd = `${currentYearToDisplay}-12-31`;
      const spans = getEventOccurrenceSpansInWindow(event, yearStart, yearEnd, 1200);

      spans.forEach((span) => {
        for (let dateKey = span.start; dateKey <= span.end; dateKey = addDaysToDateKey(dateKey, 1)) {
          if (dateKey < yearStart || dateKey > yearEnd) continue;
          if (!newMarkedDates[dateKey]) newMarkedDates[dateKey] = { dots: [] };
          if (!newMarkedDates[dateKey].dots?.some(d => d.key === `custom-${event.id}-${dateKey}`)) {
            newMarkedDates[dateKey].dots?.push({ key: `custom-${event.id}-${dateKey}`, color, selectedDotColor: 'white' });
          }
          newMarkedDates[dateKey].marked = true;
        }
      });
    });

    // 4. Sabit yıllık etkinlikler (gösterilen yıla göre)
    fixedAnnualEvents.forEach(faEvent => {
      const monthStr = faEvent.month.padStart(2, '0');
      const dayStr = faEvent.day.padStart(2, '0');
      const dateKey = `${currentYearToDisplay}-${monthStr}-${dayStr}`;
        try {
        // Tarihin geçerli olup olmadığını kontrol et (örn: 29 Şubat)
        const d = new Date(currentYearToDisplay, parseInt(faEvent.month) - 1, parseInt(faEvent.day));
        if (d.getFullYear() === currentYearToDisplay && (d.getMonth() + 1) === parseInt(faEvent.month) && d.getDate() === parseInt(faEvent.day)) {
          if (!newMarkedDates[dateKey]) newMarkedDates[dateKey] = { dots: [] };
          if (!newMarkedDates[dateKey].dots?.some(d => d.color === fixedAnnualEventColor && d.key === `fixed-${faEvent.id}`)) {
            newMarkedDates[dateKey].dots?.push({ key: `fixed-${faEvent.id}-${currentYearToDisplay}`, color: fixedAnnualEventColor, selectedDotColor: 'white' });
          }
          newMarkedDates[dateKey].marked = true;
        }
      } catch (e) { console.error('Sabit yıllık etkinlik için geçersiz tarih (işaretleme):', dateKey, e); }
    });

    // 5. Uygulama içine gömülü özel günler
    builtInSpecialEvents.forEach((event) => {
      const dateKey = event.date;
      if (!newMarkedDates[dateKey]) newMarkedDates[dateKey] = { dots: [] };
      const color = event.source === 'Hafta' ? '#2DD4BF' : '#EC4899';
      if (!newMarkedDates[dateKey].dots?.some((dot) => dot.key === `builtin-${event.id}`)) {
        newMarkedDates[dateKey].dots?.push({ key: `builtin-${event.id}`, color, selectedDotColor: '#ffffff' });
      }
      newMarkedDates[dateKey].marked = true;
    });

    // 6. Seçili tarihi işaretle
    if (selectedDate) {
      newMarkedDates[selectedDate] = {
        ...(newMarkedDates[selectedDate] || { dots: [] }),
        selected: true,
        selectedColor: '#007AFF',
        selectedTextColor: '#FFFFFF',
      };
    }
    // console.log("Calculated Marked Dates:", JSON.stringify(newMarkedDates)); // DEBUG: Sonuca bakmak için
    return newMarkedDates;
  }, [builtInSpecialEvents, calendarVisualMode, customEvents, selectedDate, fetchedHolidays, fixedAnnualEvents, currentCalendarViewDate]);

  const onDayPress = useCallback((day: DateData) => {
    setSelectedDate((prev) => (prev === day.dateString ? prev : day.dateString));
    syncCalendarViewDate(day.dateString);
  }, [syncCalendarViewDate]);



  const handleDeleteEvent = useCallback((idToDelete: string) => {
    Alert.alert('Etkinliği Sil','Bu etkinliği silmek istediğinizden emin misiniz?',
      [{ text: 'İptal', style: 'cancel' },{ text: 'Sil', onPress: () => setCustomEvents(prev => prev.filter(event => event.id !== idToDelete)), style: 'destructive' }],
      { cancelable: true }
    );
  }, []);

  const [editingEventId, setEditingEventId] = useState<string | null>(null);

  const handleEditFixedAnnualEvent = useCallback((event: FixedAnnualEvent) => {
    setEditingEventId(event.id);
    setTempFixedEventTitle(event.title);
    setTempFixedEventMonth(event.month);
    setTempFixedEventDay(event.day);
    setTempFixedEventType(event.type || 'other');
    
    setManageFixedEventsModalVisible(false);
    setAddFixedEventModalVisible(true);
  }, []);

  const handleAddFixedAnnualEvent = async () => {
    Keyboard.dismiss();
    const month = parseInt(tempFixedEventMonth, 10);
    const day = parseInt(tempFixedEventDay, 10);

    if (tempFixedEventTitle.trim() === '') { Alert.alert(tx('Hata', 'Error'), tx('L?tfen etkinlik i?in bir ba?l?k girin.', 'Please enter a title for the event.')); return; }
    if (isNaN(month) || month < 1 || month > 12) { Alert.alert(tx('Hata', 'Error'), tx('L?tfen ge?erli bir ay girin (1-12).', 'Please enter a valid month (1-12).')); return; }
    if (isNaN(day) || day < 1 || day > 31) { Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir gün girin (1-31).', 'Please enter a valid day (1-31).')); return; }
    
    try {
        const daysInMonth = new Date(new Date().getFullYear(), month, 0).getDate(); 
        if (day > daysInMonth) { Alert.alert(tx('Hata', 'Error'), tx(`Girilen ay için geçersiz gün. Bu ay en fazla ${daysInMonth} gün olabilir.`, `Invalid day for entered month. Maximum is ${daysInMonth} days.`)); return; }
    } catch {
        Alert.alert(tx('Hata', 'Error'), tx('Ay veya gün için geçersiz bir değer girdiniz.', 'You entered an invalid month/day value.')); return;
    }
    if (tempFixedEventType === 'myBirthday') {
      const existingMyBirthday = fixedAnnualEvents.some((event) => event.type === 'myBirthday' && event.id !== editingEventId);
      if (existingMyBirthday) {
        Alert.alert(tx('Uyarı', 'Warning'), tx('Kendi doğum gününüz zaten ekli. Önce mevcut kaydı düzenleyin veya silin.', 'Your own birthday already exists. Edit or delete the current one first.'));
        return;
      }
    }

    let updatedEvents;
    if (editingEventId) {
        // D?zenleme modu
        updatedEvents = fixedAnnualEvents.map(event => 
            event.id === editingEventId 
            ? { 
                ...event, 
                month: tempFixedEventMonth.padStart(2, '0'), 
                day: tempFixedEventDay.padStart(2, '0'), 
                title: tempFixedEventTitle,
                type: tempFixedEventType
              } 
            : event
        );
    } else {
        // Yeni ekleme modu
        const newEvent: FixedAnnualEvent = {
            id: Date.now().toString(),
            month: tempFixedEventMonth.padStart(2, '0'),
            day: tempFixedEventDay.padStart(2, '0'),
            title: tempFixedEventTitle.trim(),
            type: tempFixedEventType, // Tipi kaydet
        };
        updatedEvents = [...fixedAnnualEvents, newEvent];
    }

    setFixedAnnualEvents(updatedEvents);
    await setStorageJson(FIXED_ANNUAL_EVENTS_KEY, updatedEvents); // De?i?iklikleri kaydet

    setAddFixedEventModalVisible(false);
    setEditingEventId(null); // Modu s?f?rla
    setTempFixedEventTitle('');
    setTempFixedEventMonth('');
    setTempFixedEventDay('');
  };

  const handleDeleteFixedAnnualEvent = useCallback((idToDelete: string) => {
     Alert.alert('Sabit Etkinliği Sil', 'Bu sabit yıllık etkinliği silmek istediğinizden emin misiniz?',
      [{ text: 'İptal', style: 'cancel' },{ text: 'Sil', onPress: () => setFixedAnnualEvents(prev => prev.filter(event => event.id !== idToDelete)), style: 'destructive' }],
      { cancelable: true }
    );
  }, []);

  const handleSaveCustomEvent = useCallback(async () => {
    Keyboard.dismiss();
    const targetDate = parseCalendarDateInput(tempEventDateInput);
    if (!targetDate) {
      Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir tarih girin. Örnek: 23.03.2026', 'Please enter a valid date. Example: 23.03.2026'));
      return;
    }

    if (!selectedDate && !targetDate) {
      Alert.alert(tx('Hata', 'Error'), tx('Önce takvimden bir gün seçin.', 'Please select a day first.'));
      return;
    }

    const title = tempEventTitle.trim();
    const normalizedTitle = title || UNTITLED_EVENT_LABEL;
    const normalizedEndDate = tempEventAllDay
      ? (parsedEventEndDate && parsedEventEndDate >= targetDate ? parsedEventEndDate : targetDate)
      : undefined;

    if (tempEventAllDay && parsedEventEndDate && parsedEventEndDate < targetDate) {
      Alert.alert(tx('Hata', 'Error'), tx('Bitiş tarihi başlangıç tarihinden önce olamaz.', 'End date cannot be earlier than start date.'));
      return;
    }

    const normalizedStartTime = tempEventAllDay ? undefined : normalizeOptionalTime(tempEventStartTime);
    const normalizedEndTime = tempEventAllDay ? undefined : normalizeOptionalTime(tempEventEndTime);
    if (!tempEventAllDay && (!normalizedStartTime || !normalizedEndTime)) {
      Alert.alert(tx('Hata', 'Error'), tx('Başlangıç ve bitiş saatlerini girin.', 'Please enter both start and end times.'));
      return;
    }

    if (!tempEventAllDay && (normalizedStartTime === null || normalizedEndTime === null)) {
      Alert.alert(tx('Hata', 'Error'), tx('Saat formatı geçersiz. Örnek: 09:30', 'Invalid time format. Example: 09:30'));
      return;
    }

    if (!tempEventAllDay && normalizedStartTime && normalizedEndTime && normalizedStartTime > normalizedEndTime) {
      Alert.alert(tx('Hata', 'Error'), tx('Bitiş saati başlangıç saatinden önce olamaz.', 'End time cannot be earlier than start time.'));
      return;
    }

    if (notificationCustomOpen) {
      Alert.alert(tx('Uyarı', 'Warning'), tx('Önce açık bildirim penceresini tamamlayın.', 'Finish the open notification sheet first.'));
      return;
    }

    const nextEvent: CustomEvent = {
      id: editingCustomEventId || Date.now().toString(),
      date: targetDate,
      endDate: tempEventAllDay && normalizedEndDate && normalizedEndDate > targetDate ? normalizedEndDate : undefined,
      title: normalizedTitle,
      description: tempEventDescription.trim() || undefined,
      allDay: tempEventAllDay,
      time: tempEventAllDay ? undefined : normalizedStartTime || undefined,
      endTime: tempEventAllDay ? undefined : normalizedEndTime || undefined,
      collectionId: tempEventCollectionId,
      notifications: eventNotifications.length ? eventNotifications : undefined,
      recurrence: currentEventRecurrence,
    };

    const success = await runCalendarMutation(
      async () => {
        await persistCustomEvents((prev) => (
          editingCustomEventId
            ? prev.map((event) => (event.id === editingCustomEventId ? { ...event, ...nextEvent } : event))
            : [...prev, nextEvent]
        ));
      },
      editingCustomEventId ? tx('Etkinlik güncellendi.', 'Event updated.') : tx('Etkinlik eklendi.', 'Event added.'),
      editingCustomEventId ? tx('Etkinlik güncellenemedi.', 'Event could not be updated.') : tx('Etkinlik eklenemedi.', 'Event could not be added.'),
    );

    if (success) {
      setSelectedDate(targetDate);
      syncCalendarViewDate(targetDate);
      resetCustomEventModal(targetDate);
    }
  }, [currentEventRecurrence, editingCustomEventId, eventNotifications, notificationCustomOpen, parsedEventEndDate, persistCustomEvents, resetCustomEventModal, runCalendarMutation, selectedDate, syncCalendarViewDate, tempEventAllDay, tempEventCollectionId, tempEventDateInput, tempEventDescription, tempEventEndDateInput, tempEventEndTime, tempEventStartTime, tempEventTitle, tx]);

  const handleDeleteEventManaged = useCallback((idToDelete: string) => {
    Alert.alert('Etkinliği Sil', 'Bu etkinliği silmek istediğinizden emin misiniz?',
      [{
        text: 'İptal',
        style: 'cancel',
      }, {
        text: 'Sil',
        onPress: async () => {
          const target = customEvents.find((event) => event.id === idToDelete);
          await runCalendarMutation(
            async () => {
              if (target) {
                await appendArchiveItems(createArchiveItem({
                  source: 'calendar',
                  reason: 'deleted',
                  title: target.title || 'Başlıksız',
                  description: target.description,
                  originalId: target.id,
                  date: target.date,
                  endDate: target.endDate,
                  time: target.time,
                  endTime: target.endTime,
                  payload: target,
                }));
              }
              await persistCustomEvents((prev) => prev.filter((event) => event.id !== idToDelete));
            },
            tx('Etkinlik silindi.', 'Event deleted.'),
            tx('Etkinlik silinemedi.', 'Event could not be deleted.'),
          );
        },
        style: 'destructive',
      }],
      { cancelable: true }
    );
  }, [persistCustomEvents, runCalendarMutation, tx]);

  const handleAddFixedAnnualEventManaged = useCallback(async () => {
    Keyboard.dismiss();
    const month = parseInt(tempFixedEventMonth, 10);
    const day = parseInt(tempFixedEventDay, 10);

    if (tempFixedEventTitle.trim() === '') {
      Alert.alert(tx('Hata', 'Error'), tx('Lütfen etkinlik için bir başlık girin.', 'Please enter a title for the event.'));
      return;
    }
    if (isNaN(month) || month < 1 || month > 12) {
      Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir ay girin (1-12).', 'Please enter a valid month (1-12).'));
      return;
    }
    if (isNaN(day) || day < 1 || day > 31) {
      Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir gün girin (1-31).', 'Please enter a valid day (1-31).'));
      return;
    }

    try {
      const daysInMonth = new Date(new Date().getFullYear(), month, 0).getDate();
      if (day > daysInMonth) {
        Alert.alert(tx('Hata', 'Error'), tx(`Girilen ay i?in ge?ersiz g?n. Bu ay en fazla ${daysInMonth} g?n olabilir.`, `Invalid day for entered month. Maximum is ${daysInMonth} days.`));
        return;
      }
    } catch {
      Alert.alert(tx('Hata', 'Error'), tx('Ay veya gün için geçersiz bir değer girdiniz.', 'You entered an invalid month/day value.'));
      return;
    }

    if (tempFixedEventType === 'myBirthday') {
      const existingMyBirthday = fixedAnnualEvents.some((event) => event.type === 'myBirthday' && event.id !== editingEventId);
      if (existingMyBirthday) {
        Alert.alert(tx('Uyarı', 'Warning'), tx('Kendi doğum gününüz zaten ekli. Önce mevcut kaydı düzenleyin veya silin.', 'Your own birthday already exists. Edit or delete the current one first.'));
        return;
      }
    }

    const updatedEvents = editingEventId
      ? fixedAnnualEvents.map((event) => (
        event.id === editingEventId
          ? {
            ...event,
            month: tempFixedEventMonth.padStart(2, '0'),
            day: tempFixedEventDay.padStart(2, '0'),
            title: tempFixedEventTitle.trim(),
            type: tempFixedEventType,
          }
          : event
      ))
      : [
        ...fixedAnnualEvents,
        {
          id: Date.now().toString(),
          month: tempFixedEventMonth.padStart(2, '0'),
          day: tempFixedEventDay.padStart(2, '0'),
          title: tempFixedEventTitle.trim(),
          type: tempFixedEventType,
        } as FixedAnnualEvent,
      ];

    const success = await runCalendarMutation(
      async () => {
        await persistFixedAnnualEvents(() => updatedEvents);
      },
      editingEventId ? tx('Sabit tarih güncellendi.', 'Fixed date updated.') : tx('Sabit tarih eklendi.', 'Fixed date added.'),
      editingEventId ? tx('Sabit tarih güncellenemedi.', 'Fixed date could not be updated.') : tx('Sabit tarih eklenemedi.', 'Fixed date could not be added.'),
    );
    if (!success) return;

    setAddFixedEventModalVisible(false);
    setEditingEventId(null);
    setTempFixedEventTitle('');
    setTempFixedEventMonth('');
    setTempFixedEventDay('');
  }, [editingEventId, fixedAnnualEvents, persistFixedAnnualEvents, runCalendarMutation, tempFixedEventDay, tempFixedEventMonth, tempFixedEventTitle, tempFixedEventType, tx]);

  const handleDeleteFixedAnnualEventManaged = useCallback((idToDelete: string) => {
    Alert.alert('Sabit Etkinliği Sil', 'Bu sabit yıllık etkinliği silmek istediğinizden emin misiniz?',
      [{
        text: 'İptal',
        style: 'cancel',
      }, {
        text: 'Sil',
        onPress: async () => {
          const target = fixedAnnualEvents.find((event) => event.id === idToDelete);
          await runCalendarMutation(
            async () => {
              if (target) {
                await appendArchiveItems(createArchiveItem({
                  source: 'calendar',
                  reason: 'deleted',
                  title: target.title || 'Başlıksız',
                  originalId: target.id,
                  date: `****-${target.month}-${target.day}`,
                  payload: target,
                }));
              }
              await persistFixedAnnualEvents((prev) => prev.filter((event) => event.id !== idToDelete));
            },
            tx('Sabit tarih silindi.', 'Fixed date deleted.'),
            tx('Sabit tarih silinemedi.', 'Fixed date could not be deleted.'),
          );
        },
        style: 'destructive',
      }],
      { cancelable: true }
    );
  }, [persistFixedAnnualEvents, runCalendarMutation, tx]);

  const allEventsForSelectedDate = useMemo((): DisplayEvent[] => {
    if (!selectedDate) return [];
    
    let events: DisplayEvent[] = [];
    // selectedDate YYYY-MM-DD formatında.
    // Yıl, ay, gün bilgilerini buradan alıyoruz.
    // Sabit yıllık etkinlikler için bu yıl, ay, gün kullanılacak.
    const [, month, day] = selectedDate.split('-');

    // Static important days (from staticImportantDays object)
    if (staticImportantDays[selectedDate]?.label) {
      events.push({
        id: 'static-' + selectedDate,
        date: selectedDate,
        title: staticImportantDays[selectedDate].label,
        type: 'official',
        allDay: true,
        isImportant: true
      });
    }
    // Fetched holidays (from Google Calendar API)
    if (fetchedHolidays[selectedDate]?.label && !events.some(e => e.title === fetchedHolidays[selectedDate].label)) {
      events.push({
        id: 'fetched-' + selectedDate,
        date: selectedDate,
        title: fetchedHolidays[selectedDate].label,
        type: 'official',
        allDay: true,
        isImportant: true
      });
    }
    // Custom one-time events
    customEvents.filter(event => isCustomEventActiveOnDate(event, selectedDate)).forEach(event => {
      events.push({ ...event, type: 'custom' });
    });
    // User-defined fixed annual events
    fixedAnnualEvents.filter(fa => fa.month === month && fa.day === day).forEach(fa => {
      events.push({
        id: fa.id,
        title: fa.title,
        date: selectedDate, // Add current date context
        type: 'fixedAnnual',
        allDay: true,
        originalMonth: fa.month,
        originalDay: fa.day,
        annualType: fa.type || 'other',
      });
    });
    (builtInSpecialEventsByDate[selectedDate] || []).forEach((event) => {
      events.push({
        id: event.id,
        date: selectedDate,
        title: event.title,
        type: 'builtInSpecial',
        allDay: true,
        source: event.source,
        isImportant: true,
      });
    });
    
    const filteredEvents = activeCollectionFilter === 'all'
      ? events
      : events.filter((event) => event.type !== 'custom' || (isCalendarCollectionId(event.collectionId) ? event.collectionId : 'personal') === activeCollectionFilter);

    return filteredEvents
      .slice()
      .sort((a, b) => {
        const aAllDayRank = a.allDay ? 0 : 1;
        const bAllDayRank = b.allDay ? 0 : 1;
        if (aAllDayRank !== bAllDayRank) return aAllDayRank - bAllDayRank;
        const timeCmp = (a.time || '').localeCompare(b.time || '');
        if (timeCmp !== 0) return timeCmp;
        return a.title.localeCompare(b.title, language === 'en' ? 'en' : 'tr');
      });
  }, [activeCollectionFilter, selectedDate, builtInSpecialEventsByDate, fetchedHolidays, customEvents, fixedAnnualEvents, language]);

  const selectedDayAllDayCount = useMemo(
    () => allEventsForSelectedDate.filter((event) => Boolean(event.allDay)).length,
    [allEventsForSelectedDate]
  );
  const selectedDayTimedCount = useMemo(
    () => allEventsForSelectedDate.filter((event) => !event.allDay).length,
    [allEventsForSelectedDate]
  );

  const selectedDayAllDayEvents = useMemo(
    () => allEventsForSelectedDate.filter((event) => Boolean(event.allDay)),
    [allEventsForSelectedDate]
  );

  const selectedDayTimelineEvents = useMemo(() => {
    return allEventsForSelectedDate
      .filter((event) => !event.allDay)
      .map((event) => {
        const startMinutes = parseTimeToMinutes(event.time) ?? 9 * 60;
        const endMinutes = parseTimeToMinutes(event.endTime) ?? Math.min(startMinutes + 60, 24 * 60 - 1);
        return {
          id: `${event.type}-${event.id}-${event.time || 'na'}`,
          title: event.type === 'fixedAnnual' ? getFixedEventDisplayTitle(event.title, event.annualType) : event.title,
          startMinutes,
          endMinutes: Math.max(startMinutes + 15, endMinutes),
          sourceType: event.type,
          collectionId: event.collectionId,
        };
      })
      .sort((a, b) => a.startMinutes - b.startMinutes || a.title.localeCompare(b.title, language === 'en' ? 'en' : 'tr'));
  }, [allEventsForSelectedDate, getFixedEventDisplayTitle, language]);

  const dayTimelineHourSlots = useMemo(() => Array.from({ length: 24 }).map((_, hour) => hour), []);

  const allDatesList = useMemo(() => {
    return [
      ...customEvents.map((event) => ({
        id: event.id,
        kind: 'custom' as const,
        date: event.date,
        title: event.title,
        description: event.description,
        time: event.time || '',
        allDay: Boolean(event.allDay),
        endDate: event.endDate,
        endTime: event.endTime || '',
        reminders: event.reminders,
        notifications: event.notifications,
        recurrence: event.recurrence,
        collectionId: isCalendarCollectionId(event.collectionId) ? event.collectionId : 'personal',
      })),
      ...fixedAnnualEvents.map((event) => ({
        id: event.id,
        kind: 'fixed' as const,
        date: `${new Date().getFullYear()}-${event.month.padStart(2, '0')}-${event.day.padStart(2, '0')}`,
        title: getFixedEventDisplayTitle(event.title, event.type),
        fixedMonth: event.month,
        fixedDay: event.day,
        fixedType: event.type || 'other',
      })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, language === 'en' ? 'en' : 'tr'));
  }, [customEvents, fixedAnnualEvents, formatReminderSummary, getFixedEventDisplayTitle, language]);

  const renderEventItem = useCallback(({ item }: { item: DisplayEvent }) => (
    <TakvimEventRow
      item={item}
      selectedDate={selectedDate}
      language={language}
      tx={tx}
      getUpcomingSourceLabel={getUpcomingSourceLabel}
      getCollectionColor={getCollectionColor}
      getCollectionLabel={getCollectionLabel}
      getFixedEventDisplayTitle={getFixedEventDisplayTitle}
      getFixedEventTypeLabel={getFixedEventTypeLabel}
      formatNotificationSummary={formatNotificationSummary}
      formatReminderSummary={formatReminderSummary}
      openRecurringSeriesAction={openRecurringSeriesAction}
      handleStartEditCustomEvent={handleStartEditCustomEvent}
      handleDeleteEventManaged={handleDeleteEventManaged}
      handleEditFixedAnnualEvent={handleEditFixedAnnualEvent}
      handleDeleteFixedAnnualEventManaged={handleDeleteFixedAnnualEventManaged}
    />
  ), [formatNotificationSummary, formatReminderSummary, getCollectionColor, getCollectionLabel, getFixedEventDisplayTitle, getFixedEventTypeLabel, getUpcomingSourceLabel, handleDeleteEventManaged, handleDeleteFixedAnnualEventManaged, handleEditFixedAnnualEvent, handleStartEditCustomEvent, language, openRecurringSeriesAction, selectedDate, tx]);

  const handleMonthChange = useCallback((month: DateData) => {
    setCurrentCalendarViewDate((prev) => (prev.slice(0, 7) === month.dateString.slice(0, 7) ? prev : month.dateString));
  }, []);

  const upcomingEvents = useMemo(() => {
    const todayStr = getLocalDateString();
    const endDateKey = addDaysToDateKey(todayStr, 45);
    const list: { id: string; date: string; endDate?: string; title: string; description?: string; time?: string; allDay?: boolean; source: 'custom' | 'fixed' | 'official'; reminders?: EventReminder[]; notifications?: EventNotification[]; collectionId?: CalendarCollectionId }[] = [];

    customEvents.forEach((event) => {
      const spans = getEventOccurrenceSpansInWindow(event, todayStr, endDateKey, 500);
      spans.forEach((span, index) => {
        list.push({
          id: `custom-${event.id}-${span.start}-${index}`,
          date: span.start,
          endDate: span.end !== span.start ? span.end : undefined,
          title: event.title,
          description: event.description,
          time: event.time,
          allDay: Boolean(event.allDay),
          source: 'custom',
          reminders: event.reminders,
          notifications: event.notifications,
          collectionId: isCalendarCollectionId(event.collectionId) ? event.collectionId : 'personal',
        });
      });
    });

    const currentYear = Number(todayStr.slice(0, 4));
    [currentYear, currentYear + 1].forEach((year) => {
      fixedAnnualEvents.forEach((event) => {
        const date = `${year}-${event.month.padStart(2, '0')}-${event.day.padStart(2, '0')}`;
        const d = new Date(year, Number(event.month) - 1, Number(event.day));
        if (d.getFullYear() !== year || d.getMonth() + 1 !== Number(event.month) || d.getDate() !== Number(event.day)) return;
        if (date >= todayStr && date <= endDateKey) {
          list.push({ id: `fixed-${event.id}-${year}`, date, title: getFixedEventDisplayTitle(event.title, event.type), allDay: true, source: 'fixed' });
        }
      });
    });

    Object.entries(fetchedHolidays).forEach(([date, item]) => {
      if (date >= todayStr && date <= endDateKey) {
        list.push({ id: `official-${date}`, date, title: item.label, allDay: true, source: 'official' });
      }
    });

    collapseBuiltInSpecialDaysForList(builtInSpecialEvents).forEach((event) => {
      if (event.date <= endDateKey && (event.endDate || event.date) >= todayStr) {
        list.push({ id: `builtin-${event.id}`, date: event.date, endDate: event.endDate, title: event.title, allDay: true, source: 'official' });
      }
    });

    const filteredList = activeCollectionFilter === 'all'
      ? list
      : list.filter((event) => event.source !== 'custom' || (isCalendarCollectionId(event.collectionId) ? event.collectionId : 'personal') === activeCollectionFilter);

    return filteredList
      .sort((a, b) => {
        const dateCmp = a.date.localeCompare(b.date);
        if (dateCmp !== 0) return dateCmp;
        const aAllDayRank = a.allDay ? 0 : 1;
        const bAllDayRank = b.allDay ? 0 : 1;
        if (aAllDayRank !== bAllDayRank) return aAllDayRank - bAllDayRank;
        const timeCmp = (a.time || '').localeCompare(b.time || '');
        if (timeCmp !== 0) return timeCmp;
        return a.title.localeCompare(b.title, language === 'en' ? 'en' : 'tr');
      })
      .slice(0, 45);
  }, [activeCollectionFilter, builtInSpecialEvents, customEvents, fetchedHolidays, fixedAnnualEvents, getFixedEventDisplayTitle, language]);

  const calendarTheme = useMemo(() => ({
    backgroundColor: '#000000',
    calendarBackground: '#000000',
    textSectionTitleColor: '#b6c1cd',
    selectedDayBackgroundColor: '#007AFF',
    selectedDayTextColor: '#ffffff',
    todayTextColor: '#59A5FF',
    dayTextColor: '#DCE7F5',
    textDisabledColor: '#7B8A9D',
    selectedDotColor: '#ffffff',
    arrowColor: '#007AFF',
    disabledArrowColor: '#444',
    monthTextColor: '#FFFFFF',
    indicatorColor: '#007AFF',
    textDayFontWeight: '300' as const,
    textMonthFontWeight: 'bold' as const,
    textDayHeaderFontWeight: '300' as const,
    textDayFontSize: 16,
    textMonthFontSize: 18,
    textDayHeaderFontSize: 14,
  }), []);
  return (
    <TakvimScreenView
      {...{
        activeCollectionFilter,
        activeDateKey,
        addFixedEventModalVisible,
        addNotificationRow,
        allDatesList,
        allEventsForSelectedDate,
        applyCalendarVisualMode,
        applyNotificationCustomModal,
        applyNotificationPreset,
        calendarElasticAnim,
        calendarHandlePanResponder,
        calendarHeightAnim,
        calendarListRef,
        calendarMonthModeHeight: CALENDAR_COLLAPSED_HEIGHT,
        calendarMutationPending,
        calendarMutationStatus,
        calendarTheme,
        calendarViewportWidth,
        calendarVisualMode,
        calendarWeekModeHeight: CALENDAR_WEEK_HEIGHT,
        closeSeriesActionDialog,
        currentCalendarViewDate,
        currentEventRecurrence,
        currentMonthLabel,
        customMonthlyDayLabel,
        customMonthlyNthWeekdayLabel,
        customRecurrenceCount,
        customRecurrenceEndMode,
        customRecurrenceInterval,
        customRecurrenceMonthMode,
        customRecurrenceOpen,
        customRecurrenceUntilInput,
        customRecurrenceUnit,
        customRecurrenceWeekdays,
        datesArchiveModalVisible,
        dayTimelineHourSlots,
        editingCustomEventId,
        eventNotifications,
        eventRecurrencePreset,
        fixedAnnualEvents,
        formatReminderSummary,
        getCollectionLabel,
        getEventBadgesForDate: getVisiblePreviewBadgesForDate,
        getEventsForDate: getVisiblePreviewEventsForDate,
        getFixedEventTypeLabel,
        getNotificationSummaryLabel,
        handleAddFixedAnnualEvent: handleAddFixedAnnualEventManaged,
        handleCalendarLayout,
        handleDeleteEvent: handleDeleteEventManaged,
        handleDeleteFixedAnnualEvent: handleDeleteFixedAnnualEventManaged,
        handleDeleteSpecialEvent,
        handleEditFixedAnnualEvent,
        handleMonthChange,
        handleRecurringSeriesScope,
        handleSaveCustomEvent,
        handleSaveSpecialEvent,
        handleStartEditCustomEvent,
        isCalendarExpanded,
        isLoadingHolidays,
        jumpToToday,
        language,
        manageFixedEventsModalVisible,
        markedDates,
        modalVisible,
        moveSelectedDateBy,
        notificationCustomAllDayAmount,
        notificationCustomAllDayTime,
        notificationCustomAllDayUnit,
        notificationCustomOpen,
        notificationCustomTimedAmount,
        notificationCustomTimedUnit,
        onDayPress,
        openCreateEventModal,
        openNotificationCustomModal,
        renderEventItem,
        removeNotificationRow,
        resetNotificationCustomState,
        seriesActionState,
        selectedDate,
        selectedDayAllDayCount,
        selectedDayAllDayEvents,
        selectedDayTimedCount,
        selectedDayTimelineEvents,
        setActiveCollectionFilter,
        setAddFixedEventModalVisible,
        setCurrentCalendarViewDate: syncCalendarViewDate,
        setCustomRecurrenceCount,
        setCustomRecurrenceEndMode,
        setCustomRecurrenceInterval,
        setCustomRecurrenceMonthMode,
        setCustomRecurrenceOpen,
        setCustomRecurrenceUntilInput,
        setCustomRecurrenceUnit,
        setDatesArchiveModalVisible,
        setEditingEventId,
        setEventRecurrencePreset,
        setExpandedSpecialManager,
        setManageFixedEventsModalVisible,
        setModalVisible,
        setNotificationCustomAllDayAmount,
        setNotificationCustomAllDayTime,
        setNotificationCustomAllDayUnit,
        setNotificationCustomOpen,
        setNotificationCustomTimedAmount,
        setNotificationCustomTimedUnit,
        setSelectedDate,
        setShowDayTools,
        setTempEventAllDay,
        setTempEventCollectionId,
        setTempEventDateInput,
        setTempEventEndDateInput,
        setTempEventDescription,
        setTempEventEndTime,
        setTempEventStartTime,
        setTempEventTitle,
        setTempFixedEventDay,
        setTempFixedEventMonth,
        setTempFixedEventTitle,
        setTempFixedEventType,
        setTopCalendarMenuOpen,
        setSpecialEditDateInput,
        setSpecialEditEndDateInput,
        setSpecialEditSource,
        setSpecialEditTitle,
        setSpecialManagerOpen,
        showDayTools,
        specialEditDateInput,
        specialEditEndDateInput,
        specialEditSource,
        specialEditSourceId,
        specialEditTitle,
        specialManagerEvents,
        specialManagerOpen,
        expandedSpecialManager,
        startEditSpecialEvent,
        startNewSpecialEvent,
        tempEventAllDay,
        tempEventCollectionId,
        tempEventDateInput,
        tempEventDateWeekday,
        tempEventDescription,
        tempEventEndDateInput,
        tempEventEndDateWeekday,
        tempEventEndTime,
        tempEventStartTime,
        tempEventTitle,
        tempFixedEventDay,
        tempFixedEventMonth,
        tempFixedEventTitle,
        tempFixedEventType,
        toggleCalendarExpanded,
        toggleCustomRecurrenceWeekday,
        topCalendarMenuOpen,
        tx,
        weekDateKeys,
        yearMiniMonths,
      }}
    />
  );
}


