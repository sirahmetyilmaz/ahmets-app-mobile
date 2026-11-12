import { useFocusEffect, useNavigation } from '@react-navigation/native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, Keyboard, LogBox, Platform, Share } from 'react-native';

import { useSnackbar } from '@/components/ui/Snackbar';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { firebaseEnabled } from '@/firebaseConfig';
import { appendArchiveItems, createArchiveItem, loadArchiveItems, saveArchiveItems } from '@/utils/archive';
import { collapseBuiltInSpecialDaysForList, resolveBuiltInSpecialDayForSourceId } from '@/utils/builtInSpecialDays';
import {
  addDaysToDateKey,
  formatShortCalendarDate,
  getEventOccurrenceSpansInWindow,
  getLocalDateString,
  getNextOccurrenceSpan,
  isCustomEventActiveOnDate,
  normalizeCustomEvent,
  parseDateKey,
  parseTimeToMinutes,
  resolveFixedAnnualDateForYear,
} from '@/utils/calendar/dateUtils';
import { withEndDateSpanMarker } from '@/utils/calendar/normalize';
import { buildIcsCalendar, parseIcsCalendar, planIcsImport, type IcsImportPlan } from '@/utils/calendar/ics';
import { setCalendarDigestHolidayTitles, syncCalendarEventReminderNotifications } from '@/utils/calendar/notificationSync';
import type { CalendarCollectionId, CustomEvent, FixedAnnualEvent } from '@/utils/calendar/types';
import { CALENDAR_COLLECTIONS, isCalendarCollectionId } from '@/utils/calendar/types';
import { DEFAULT_CALENDAR_UI_PREFS, loadCalendarUiPrefs, saveCalendarUiPrefs, type CalendarLayerPrefs } from '@/utils/calendar/uiPrefs';
import { transactManagedJsonValue } from '@/utils/cloudSync';
import { getStorageItem, setStorageItem, setStorageJson } from '@/utils/storage';
import { fetchWithWorkerAuth, GOOGLE_CALENDAR_API_URL, isWorkerAuthRequiredError } from '@/utils/workerApi';
import { TakvimEventRow } from '../../components/screens/takvim/TakvimEventRow';
import { TakvimScreenView } from '../../components/screens/takvim/TakvimScreenView';
import { useTakvimCalendarNavigation } from '../../components/screens/takvim/useTakvimCalendarNavigation';
import { useTakvimEventEditor } from '../../components/screens/takvim/useTakvimEventEditor';
import { takvimColors, type AgendaRow, type CalendarDayItem, type CalendarTimelineBlock } from '../../components/screens/takvim/takvimTheme';

import {
  CUSTOM_EVENTS_KEY, FIXED_ANNUAL_EVENTS_KEY, SPECIAL_EVENTS_KEY, BUILT_IN_SPECIAL_OVERRIDES_KEY,
  SPECIAL_EVENTS_DEFAULT_MERGE_KEY, SPECIAL_EVENTS_DEFAULT_MERGE_VERSION, TURKISH_HOLIDAYS_CALENDAR_ID,
  parseCalendarDateInput, ManagedSpecialEvent, EditableManagedSpecialEvent,
  formatCalendarMonthDayInput, parseCalendarMonthDayInput, getAnnualSpecialDateForYear,
  buildDefaultManagedSpecialEvents, upgradeManagedSpecialEventRules, mergeNewDefaultManagedSpecialEvents,
  UNTITLED_EVENT_LABEL, RecurringSeriesActionMode, RecurringSeriesActionScope, uniqSortedIsoDates, buildDetachedOccurrenceEvent, getOccurrenceEndDate,
  buildRecurrenceWithExdates, buildSeriesBeforeRecurrence, buildSeriesFollowingRecurrence
} from '@/components/screens/takvim/TakvimScreenModel';
import type { DisplayEvent } from '@/components/screens/takvim/TakvimScreenModel';

type SeriesEditContext = {
  scope: 'single' | 'following';
  sourceEventId: string;
  occurrenceDate: string;
  draftId: string;
  /** The unsaved occurrence / split copy the editor was opened with. */
  baseEvent: CustomEvent;
};

/**
 * iOS can't present a modal (picker, share sheet, another RN Modal) while one is still being
 * dismissed: wait for the dismiss animation before the next one opens.
 */
const MODAL_HANDOFF_DELAY_MS = 350;
const waitForModalHandoff = () => (
  Platform.OS === 'ios' ? new Promise<void>((resolve) => setTimeout(resolve, MODAL_HANDOFF_DELAY_MS)) : Promise.resolve()
);
/** The .ics busy flag is released even if a native picker/share promise never settles. */
const ICS_BUSY_TIMEOUT_MS = 2 * 60 * 1000;

const HOLIDAY_RETRY_MS = 5 * 60 * 1000;

const safeParseArray = <T,>(raw: string | null): T[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

const normalizeEventList = (events: CustomEvent[]) => events
  .filter((item) => item && typeof item === 'object')
  .map(normalizeCustomEvent)
  .filter((item) => item.title);

const getSafeCollectionId = (collectionId?: CalendarCollectionId): CalendarCollectionId => (
  isCalendarCollectionId(collectionId) ? collectionId : 'personal'
);

const getCollectionColorValue = (collectionId?: CalendarCollectionId) => (
  CALENDAR_COLLECTIONS.find((item) => item.id === getSafeCollectionId(collectionId))?.color || '#8B5CF6'
);

const formatMinutesLabel = (minutes: number) => {
  const safe = Math.max(0, Math.min(24 * 60, minutes));
  if (safe >= 24 * 60) return '24:00';
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
};

export default function TakvimScreen() {
  const { language, tx } = useLanguage();
  const { user, isGuest, loading: authLoading } = useAuth();
  const { showSnackbar } = useSnackbar();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [customEvents, setCustomEvents] = useState<CustomEvent[]>([]);
  const [cloudReloadTick, setCloudReloadTick] = useState(0);
  useCloudDataReload([CUSTOM_EVENTS_KEY, FIXED_ANNUAL_EVENTS_KEY, SPECIAL_EVENTS_KEY], () => setCloudReloadTick((value) => value + 1));
  // Official holidays per date; several holidays can share a date.
  const [fetchedHolidays, setFetchedHolidays] = useState<Record<string, string[]>>({});
  const [fixedAnnualEvents, setFixedAnnualEvents] = useState<FixedAnnualEvent[]>([]);
  const [managedSpecialEvents, setManagedSpecialEvents] = useState<ManagedSpecialEvent[]>([]);
  const [calendarMutationPending, setCalendarMutationPending] = useState(false);
  const [calendarMutationStatus, setCalendarMutationStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [layerPrefs, setLayerPrefs] = useState<CalendarLayerPrefs>(DEFAULT_CALENDAR_UI_PREFS);
  const [agendaQuery, setAgendaQuery] = useState('');
  const [seriesEditContext, setSeriesEditContext] = useState<SeriesEditContext | null>(null);
  const [icsImportPreview, setIcsImportPreview] = useState<{ plan: IcsImportPlan; fileName: string } | null>(null);
  const [icsBusy, setIcsBusy] = useState(false);

  const initialDataLoaded = useRef(false);
  const [isDataReadyForNotificationCheck, setIsDataReadyForNotificationCheck] = useState(false);
  const mountedRef = useRef(true);
  const userIdRef = useRef<string | undefined>(user?.uid);
  userIdRef.current = user?.uid;

  const [activeCollectionFilter, setActiveCollectionFilter] = useState<CalendarCollectionId | 'all'>('all');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const editor = useTakvimEventEditor({ selectedDate, setSelectedDate, language, tx });
  const {
    setManageFixedEventsModalVisible, setAddFixedEventModalVisible, setSpecialManagerOpen,
    setModalVisible, editingCustomEventId, tempFixedEventTitle,
    tempFixedEventMonth, tempFixedEventDay, tempEventTitle, tempEventDescription,
    tempEventDateInput, tempEventAllDay, tempEventStartTime,
    tempEventEndTime, tempEventCollectionId, specialEditSourceId, specialEditSource,
    specialEditTitle, specialEditDateInput, specialEditEndDateInput,
    eventNotifications, notificationCustomOpen,
    seriesActionState, tempFixedEventType,
    setTempFixedEventTitle, setTempFixedEventMonth, setTempFixedEventDay,
    setSpecialEditSourceId, setSpecialEditSource, setSpecialEditTitle, setSpecialEditDateInput, setSpecialEditEndDateInput,
    setSeriesActionState, setTempFixedEventType,
    normalizeOptionalTime, parsedEventEndDate, currentEventRecurrence,
    resetCustomEventModal, handleStartEditCustomEvent,
    formatReminderSummary, formatNotificationSummary,
    getFixedEventTypeLabel, getFixedEventDisplayTitle,
    getUpcomingSourceLabel, getCollectionLabel, getCollectionColor,
  } = editor;
  const navigationState = useTakvimCalendarNavigation({ selectedDate, setSelectedDate, language });
  const {
    currentCalendarViewDate, setCurrentCalendarViewDate, topCalendarMenuOpen, setTopCalendarMenuOpen,
    calendarVisualMode, syncCalendarViewDate, jumpToToday, moveSelectedDateBy, applyCalendarVisualMode,
  } = navigationState;

  // Optional `date` route param (YYYY-MM-DD), e.g. from the Home screen's upcoming events.
  const { date: dateParamRaw } = useLocalSearchParams<{ date?: string }>();
  const dateParam = typeof dateParamRaw === 'string' && parseDateKey(dateParamRaw) ? dateParamRaw : null;
  const navigation = useNavigation();
  const pendingDateParamRef = useRef<{ date: string; at: number } | null>(null);
  useEffect(() => {
    if (!dateParam) return;
    pendingDateParamRef.current = { date: dateParam, at: Date.now() };
    setCurrentCalendarViewDate((prev) => (prev === dateParam ? prev : dateParam));
    setSelectedDate((prev) => (prev === dateParam ? prev : dateParam));
    // Consume the param so a later visit (e.g. via the tab bar) opens today again.
    (navigation as unknown as { setParams: (params: Record<string, unknown>) => void }).setParams({ date: undefined });
  }, [dateParam, navigation, setCurrentCalendarViewDate]);

  useFocusEffect(
    useCallback(() => {
      const pending = pendingDateParamRef.current;
      pendingDateParamRef.current = null;
      const target = pending && Date.now() - pending.at < 3000 ? pending.date : getLocalDateString();
      setCurrentCalendarViewDate((prev) => (prev === target ? prev : target));
      setSelectedDate((prev) => (prev === target ? prev : target));
    }, [setCurrentCalendarViewDate])
  );

  // Android back: close the top menu first. (Modals close through their own onRequestClose.)
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return undefined;
      if (!topCalendarMenuOpen) return undefined;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        setTopCalendarMenuOpen(false);
        return true;
      });
      return () => subscription.remove();
    }, [setTopCalendarMenuOpen, topCalendarMenuOpen])
  );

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

  // Device-local layer preferences (not synced).
  useEffect(() => {
    let active = true;
    void loadCalendarUiPrefs().then((prefs) => {
      if (active) setLayerPrefs(prefs);
    });
    return () => {
      active = false;
    };
  }, []);

  const updateLayerPrefs = useCallback((updater: (prev: CalendarLayerPrefs) => CalendarLayerPrefs) => {
    const next = updater(layerPrefs);
    setLayerPrefs(next);
    void saveCalendarUiPrefs(next);
  }, [layerPrefs]);

  // What each list looked like when it was last read from / written to storage. The save effects
  // below only write when the list really changed, so opening Takvim never writes (or syncs) them.
  // A stored value that cannot be read as a list is never overwritten (it may be recoverable).
  const savedListJsonRef = useRef<Record<string, string>>({});
  const unreadableListRef = useRef<Record<string, boolean>>({});
  const markListLoaded = (key: string, value: unknown) => {
    unreadableListRef.current[key] = false;
    savedListJsonRef.current[key] = JSON.stringify(value);
  };
  const persistListIfChanged = async (key: typeof CUSTOM_EVENTS_KEY | typeof FIXED_ANNUAL_EVENTS_KEY | typeof SPECIAL_EVENTS_KEY, value: unknown) => {
    if (unreadableListRef.current[key]) return;
    const json = JSON.stringify(value);
    if (savedListJsonRef.current[key] === json) return;
    await setStorageJson(key, value);
    savedListJsonRef.current[key] = json;
  };

  useEffect(() => {
    const loadAllDataFromStorage = async () => {
      try {
        const storedEventsString = await getStorageItem(CUSTOM_EVENTS_KEY);
        if (storedEventsString) {
          const storedEvents: unknown = JSON.parse(storedEventsString);
          if (!Array.isArray(storedEvents)) throw new Error('not a list');
          const normalized = normalizeEventList(storedEvents as CustomEvent[]);
          markListLoaded(CUSTOM_EVENTS_KEY, normalized);
          setCustomEvents(normalized);
        } else {
          markListLoaded(CUSTOM_EVENTS_KEY, []);
        }
      } catch (e) {
        unreadableListRef.current[CUSTOM_EVENTS_KEY] = true;
        console.error('Tek seferlik etkinlikler yüklenirken hata:', e);
      }
      try {
        const storedFixedEventsString = await getStorageItem(FIXED_ANNUAL_EVENTS_KEY);
        if (storedFixedEventsString) {
          const storedFixed: unknown = JSON.parse(storedFixedEventsString);
          if (!Array.isArray(storedFixed)) throw new Error('not a list');
          markListLoaded(FIXED_ANNUAL_EVENTS_KEY, storedFixed);
          setFixedAnnualEvents(storedFixed as FixedAnnualEvent[]);
        } else {
          markListLoaded(FIXED_ANNUAL_EVENTS_KEY, []);
        }
      } catch (e) {
        unreadableListRef.current[FIXED_ANNUAL_EVENTS_KEY] = true;
        console.error('Sabit yıllık etkinlikler yüklenirken hata:', e);
      }
      try {
        const shouldMergeNewDefaults = await getStorageItem(SPECIAL_EVENTS_DEFAULT_MERGE_KEY) !== SPECIAL_EVENTS_DEFAULT_MERGE_VERSION;
        const storedSpecialEventsString = await getStorageItem(SPECIAL_EVENTS_KEY);
        if (storedSpecialEventsString !== null) {
          const parsed: unknown = JSON.parse(storedSpecialEventsString);
          if (!Array.isArray(parsed)) throw new Error('not a list');
          const storedEvents = parsed as ManagedSpecialEvent[];
          const events = upgradeManagedSpecialEventRules(storedEvents);
          const nextEvents = shouldMergeNewDefaults ? mergeNewDefaultManagedSpecialEvents(events) : events;
          // One-off repair write (duplicate cleanup / rule upgrade / new defaults), only when needed.
          if (shouldMergeNewDefaults || JSON.stringify(events) !== JSON.stringify(storedEvents)) {
            await setStorageJson(SPECIAL_EVENTS_KEY, nextEvents);
            await setStorageItem(SPECIAL_EVENTS_DEFAULT_MERGE_KEY, SPECIAL_EVENTS_DEFAULT_MERGE_VERSION);
          }
          markListLoaded(SPECIAL_EVENTS_KEY, nextEvents);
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
              markListLoaded(SPECIAL_EVENTS_KEY, nextEvents);
            } else {
              // Shown from the legacy overrides; written only after a real change.
              markListLoaded(SPECIAL_EVENTS_KEY, nextEvents);
            }
            setManagedSpecialEvents(nextEvents);
          } else {
            // Defaults are shown, not stored, until the user changes something.
            const defaults = buildDefaultManagedSpecialEvents();
            markListLoaded(SPECIAL_EVENTS_KEY, defaults);
            setManagedSpecialEvents(defaults);
          }
        }
      } catch (e) {
        console.error('Özel gün ve haftalar yüklenirken hata:', e);
        // Stored but unreadable: show the defaults, never write over the stored value.
        unreadableListRef.current[SPECIAL_EVENTS_KEY] = true;
        setManagedSpecialEvents(buildDefaultManagedSpecialEvents());
      } finally {
        initialDataLoaded.current = true;
        setIsDataReadyForNotificationCheck(true);
      }
    };
    loadAllDataFromStorage();
  }, [cloudReloadTick]);

  useEffect(() => {
    if (!initialDataLoaded.current) return;
    persistListIfChanged(CUSTOM_EVENTS_KEY, customEvents).catch((e) => {
      console.error('Etkinlikler kaydedilirken hata oluştu:', e);
    });
    // persistListIfChanged only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customEvents]);

  useEffect(() => {
    if (!initialDataLoaded.current) return;
    persistListIfChanged(FIXED_ANNUAL_EVENTS_KEY, fixedAnnualEvents).catch((e) => {
      console.error('Sabit yıllık etkinlikler kaydedilirken hata:', e);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixedAnnualEvents]);

  useEffect(() => {
    if (!initialDataLoaded.current) return;
    persistListIfChanged(SPECIAL_EVENTS_KEY, managedSpecialEvents).catch((e) => {
      console.error('Özel gün ve haftalar kaydedilirken hata:', e);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managedSpecialEvents]);

  const persistCustomEvents = useCallback(async (updater: (events: CustomEvent[]) => CustomEvent[]) => {
    if (user?.uid && firebaseEnabled) {
      // The cloud copy is written in the canonical shape too (identical to the web normalizer), so
      // neither app has to rewrite it afterwards.
      const nextEvents = await transactManagedJsonValue<CustomEvent[]>(
        user.uid,
        '@TakvimScreen:customEvents',
        customEvents,
        (current) => normalizeEventList(updater(normalizeEventList(Array.isArray(current) ? current : []))),
      );
      const normalizedNextEvents = normalizeEventList(nextEvents);
      setCustomEvents(normalizedNextEvents);
      return normalizedNextEvents;
    }

    let nextEvents: CustomEvent[] = [];
    setCustomEvents((prev) => {
      nextEvents = updater(prev);
      return normalizeEventList(nextEvents);
    });
    return normalizeEventList(nextEvents);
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

  // Latest persist functions for callbacks that can outlive a render (snackbar undo actions).
  const persistCustomEventsRef = useRef(persistCustomEvents);
  persistCustomEventsRef.current = persistCustomEvents;
  const persistFixedAnnualEventsRef = useRef(persistFixedAnnualEvents);
  persistFixedAnnualEventsRef.current = persistFixedAnnualEvents;

  /**
   * Undo can run after the screen unmounted (the snackbar lives at the root). Then React state is
   * gone, so apply the change through the same persist path directly: the cloud transaction when
   * signed in, and always the local storage copy.
   */
  const applyDetachedUpdate = useCallback(async <T,>(
    key: typeof CUSTOM_EVENTS_KEY | typeof FIXED_ANNUAL_EVENTS_KEY,
    updater: (items: T[]) => T[],
  ) => {
    const local = safeParseArray<T>(await getStorageItem(key));
    const uid = userIdRef.current;
    const next = uid && firebaseEnabled
      ? await transactManagedJsonValue<T[]>(uid, key, local, updater)
      : updater(local);
    await setStorageJson(key, next);
  }, []);

  const updateCustomEventsAnywhere = useCallback(async (updater: (events: CustomEvent[]) => CustomEvent[]) => {
    if (mountedRef.current) {
      await persistCustomEventsRef.current(updater);
      return;
    }
    await applyDetachedUpdate<CustomEvent>(CUSTOM_EVENTS_KEY, updater);
  }, [applyDetachedUpdate]);

  const updateFixedEventsAnywhere = useCallback(async (updater: (events: FixedAnnualEvent[]) => FixedAnnualEvent[]) => {
    if (mountedRef.current) {
      await persistFixedAnnualEventsRef.current(updater);
      return;
    }
    await applyDetachedUpdate<FixedAnnualEvent>(FIXED_ANNUAL_EVENTS_KEY, updater);
  }, [applyDetachedUpdate]);

  const removeArchiveEntry = useCallback(async (archiveId?: string) => {
    if (!archiveId) return;
    try {
      const items = await loadArchiveItems();
      if (items.some((item) => item.id === archiveId)) {
        await saveArchiveItems(items.filter((item) => item.id !== archiveId));
      }
    } catch (error) {
      console.warn('Arşiv kaydı geri alınamadı:', error);
    }
  }, []);

  const runCalendarMutation = useCallback(async (
    action: () => Promise<void>,
    successMessage: string,
    errorMessage: string,
    options?: { silentSuccess?: boolean },
  ) => {
    if (calendarMutationPending) return false;
    setCalendarMutationPending(true);
    setCalendarMutationStatus(null);
    try {
      await action();
      setCalendarMutationStatus({ type: 'success', message: successMessage });
      if (!options?.silentSuccess) showSnackbar({ message: successMessage, tone: 'success' });
      return true;
    } catch (error) {
      console.error(error);
      setCalendarMutationStatus({ type: 'error', message: errorMessage });
      // An Alert stays visible above open modals (the snackbar would be hidden behind them).
      Alert.alert(tx('Hata', 'Error'), errorMessage);
      return false;
    } finally {
      setCalendarMutationPending(false);
    }
  }, [calendarMutationPending, showSnackbar, tx]);

  useEffect(() => {
    if (!calendarMutationStatus) return undefined;
    const timer = setTimeout(() => setCalendarMutationStatus(null), 3200);
    return () => clearTimeout(timer);
  }, [calendarMutationStatus]);

  /** Restores a snapshot of a custom event (replacing whatever is stored under its id). */
  const restoreCustomEventSnapshot = useCallback(async (snapshot: CustomEvent, archiveId?: string, removeIds: string[] = []) => {
    try {
      await updateCustomEventsAnywhere((prev) => [
        ...prev.filter((event) => event.id !== snapshot.id && !removeIds.includes(event.id)),
        snapshot,
      ]);
      await removeArchiveEntry(archiveId);
      showSnackbar({ message: tx('Etkinlik geri alındı.', 'Event restored.'), tone: 'success' });
    } catch (error) {
      console.error('Etkinlik geri alınamadı:', error);
      showSnackbar({ message: tx('Geri alma başarısız oldu.', 'Undo failed.'), tone: 'error' });
    }
  }, [removeArchiveEntry, showSnackbar, tx, updateCustomEventsAnywhere]);

  const archiveCustomEvent = useCallback(async (target: CustomEvent) => {
    const archiveItem = createArchiveItem({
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
    });
    await appendArchiveItems(archiveItem);
    return archiveItem.id;
  }, []);

  const startNewSpecialEvent = useCallback(() => {
    setSpecialEditSourceId(null);
    setSpecialEditSource('Özel Gün');
    setSpecialEditTitle('');
    setSpecialEditDateInput(selectedDate ? formatCalendarMonthDayInput(selectedDate) : '');
    setSpecialEditEndDateInput('');
    setSpecialManagerOpen(true);
  }, [selectedDate, setSpecialEditDateInput, setSpecialEditEndDateInput, setSpecialEditSource, setSpecialEditSourceId, setSpecialEditTitle, setSpecialManagerOpen]);

  const startEditSpecialEvent = useCallback((event: EditableManagedSpecialEvent) => {
    setSpecialEditSourceId(event.sourceId);
    setSpecialEditSource(event.source);
    setSpecialEditTitle(event.title);
    setSpecialEditDateInput(formatCalendarMonthDayInput(event.date));
    setSpecialEditEndDateInput(event.endDate ? formatCalendarMonthDayInput(event.endDate) : '');
    setSpecialManagerOpen(true);
  }, [setSpecialEditDateInput, setSpecialEditEndDateInput, setSpecialEditSource, setSpecialEditSourceId, setSpecialEditTitle, setSpecialManagerOpen]);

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
    }, specialEditSourceId ? tx('Özel gün / hafta güncellendi.', 'Special day / week updated.') : tx('Yeni özel gün / hafta eklendi.', 'New special day / week added.'), tx('Özel gün / hafta kaydedilemedi.', 'Special day / week could not be saved.'), { silentSuccess: true });
  }, [persistManagedSpecialEvents, runCalendarMutation, setSpecialEditDateInput, setSpecialEditEndDateInput, setSpecialEditSourceId, setSpecialEditTitle, specialEditDateInput, specialEditEndDateInput, specialEditSource, specialEditSourceId, specialEditTitle, tx]);

  const handleDeleteSpecialEvent = useCallback(async (sourceId: string) => {
    await runCalendarMutation(async () => {
      await persistManagedSpecialEvents((prev) => prev.filter((item) => item.sourceId !== sourceId));
      if (specialEditSourceId === sourceId) {
        setSpecialEditSourceId(null);
        setSpecialEditTitle('');
      }
    }, tx('Özel gün / hafta silindi.', 'Special day / week deleted.'), tx('Özel gün / hafta silinemedi.', 'Special day / week could not be deleted.'), { silentSuccess: true });
  }, [persistManagedSpecialEvents, runCalendarMutation, setSpecialEditSourceId, setSpecialEditTitle, specialEditSourceId, tx]);

  const closeSeriesActionDialog = useCallback(() => {
    setSeriesActionState(null);
  }, [setSeriesActionState]);

  const openRecurringSeriesAction = useCallback((mode: RecurringSeriesActionMode, eventId: string, occurrenceDate: string) => {
    setSeriesActionState({ mode, eventId, occurrenceDate });
  }, [setSeriesActionState]);

  const closeEventEditor = useCallback(() => {
    setModalVisible(false);
    // "Only this" / "this and following" edits are applied on save; cancelling leaves the series untouched.
    setSeriesEditContext(null);
  }, [setModalVisible]);

  const openEditorForEvent = useCallback((event: CustomEvent) => {
    setSeriesEditContext(null);
    handleStartEditCustomEvent(event);
  }, [handleStartEditCustomEvent]);

  const applyRecurringSeriesScope = useCallback(async (scope: RecurringSeriesActionScope) => {
    if (!seriesActionState) return;
    const sourceEvent = customEvents.find((event) => event.id === seriesActionState.eventId);
    if (!sourceEvent?.recurrence?.json) {
      closeSeriesActionDialog();
      return;
    }

    const { mode, occurrenceDate } = seriesActionState;

    if (mode === 'edit') {
      closeSeriesActionDialog();
      // The series dialog is a Modal too: let it finish closing before the editor Modal opens (iOS).
      await waitForModalHandoff();
      if (scope === 'all' || (scope === 'following' && occurrenceDate <= sourceEvent.date)) {
        openEditorForEvent(sourceEvent);
        return;
      }

      if (scope === 'single') {
        // Nothing is written until the user saves the form.
        const detachedEvent = buildDetachedOccurrenceEvent(sourceEvent, occurrenceDate);
        handleStartEditCustomEvent(detachedEvent);
        setSeriesEditContext({ scope: 'single', sourceEventId: sourceEvent.id, occurrenceDate, draftId: detachedEvent.id, baseEvent: detachedEvent });
        return;
      }

      const followingRecurrence = buildSeriesFollowingRecurrence(sourceEvent, occurrenceDate);
      if (!followingRecurrence) {
        openEditorForEvent(sourceEvent);
        return;
      }
      const splitEvent: CustomEvent = {
        ...sourceEvent,
        id: `event-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        date: occurrenceDate,
        endDate: getOccurrenceEndDate(sourceEvent, occurrenceDate),
        recurrence: followingRecurrence,
      };
      handleStartEditCustomEvent(splitEvent);
      setSeriesEditContext({ scope: 'following', sourceEventId: sourceEvent.id, occurrenceDate, draftId: splitEvent.id, baseEvent: splitEvent });
      return;
    }

    // Delete paths: archive the whole series snapshot so every variant can be undone.
    const snapshot = sourceEvent;
    let successMessage = '';

    if (scope === 'all' || (scope === 'following' && occurrenceDate <= sourceEvent.date)) {
      const archiveId = await archiveCustomEvent(sourceEvent);
      await persistCustomEvents((prev) => prev.filter((event) => event.id !== sourceEvent.id));
      closeSeriesActionDialog();
      successMessage = tx('Tüm seri silindi.', 'Entire series deleted.');
      showSnackbar({
        message: successMessage,
        tone: 'success',
        action: { label: tx('Geri al', 'Undo'), onAction: () => { void restoreCustomEventSnapshot(snapshot, archiveId); } },
      });
      return;
    }

    if (scope === 'single') {
      const archiveId = await archiveCustomEvent({ ...sourceEvent, date: occurrenceDate, endDate: getOccurrenceEndDate(sourceEvent, occurrenceDate), recurrence: undefined });
      await persistCustomEvents((prev) => prev.map((event) => {
        if (event.id !== sourceEvent.id || !event.recurrence?.json) return event;
        const nextExdates = uniqSortedIsoDates([...(event.recurrence.exdates || event.recurrence.exceptions || []), occurrenceDate]);
        return { ...event, recurrence: buildRecurrenceWithExdates(event.date, event.recurrence.json, nextExdates) };
      }));
      closeSeriesActionDialog();
      showSnackbar({
        message: tx('Bu tarih seriden kaldırıldı.', 'This occurrence was removed.'),
        tone: 'success',
        action: { label: tx('Geri al', 'Undo'), onAction: () => { void restoreCustomEventSnapshot(snapshot, archiveId); } },
      });
      return;
    }

    const archiveId = await archiveCustomEvent(sourceEvent);
    await persistCustomEvents((prev) => {
      const current = prev.find((event) => event.id === sourceEvent.id);
      if (!current) return prev;
      const leadingRecurrence = buildSeriesBeforeRecurrence(current, occurrenceDate);
      return leadingRecurrence
        ? prev.map((event) => (event.id === sourceEvent.id ? { ...event, recurrence: leadingRecurrence } : event))
        : prev.filter((event) => event.id !== sourceEvent.id);
    });
    closeSeriesActionDialog();
    showSnackbar({
      message: tx('Bu tarih ve sonrası kaldırıldı.', 'This and following occurrences were removed.'),
      tone: 'success',
      action: { label: tx('Geri al', 'Undo'), onAction: () => { void restoreCustomEventSnapshot(snapshot, archiveId); } },
    });
  }, [archiveCustomEvent, closeSeriesActionDialog, customEvents, handleStartEditCustomEvent, openEditorForEvent, persistCustomEvents, restoreCustomEventSnapshot, seriesActionState, showSnackbar, tx]);

  const handleRecurringSeriesScope = useCallback(async (scope: RecurringSeriesActionScope) => {
    if (!seriesActionState) return false;
    return runCalendarMutation(
      () => applyRecurringSeriesScope(scope),
      '',
      seriesActionState.mode === 'edit'
        ? tx('Yinelenen etkinlik açılamadı.', 'Recurring event could not be opened.')
        : tx('Yinelenen etkinlik silinemedi.', 'Recurring event could not be deleted.'),
      { silentSuccess: true },
    );
  }, [applyRecurringSeriesScope, runCalendarMutation, seriesActionState, tx]);

  // --- Official holidays (Google Calendar via the worker), fetched per viewed year ---
  const holidayYearStateRef = useRef<Record<number, { status: 'loading' | 'done' | 'failed'; at: number }>>({});
  const holidayFailureNotifiedRef = useRef(false);
  const holidayUserKey = user?.uid || (isGuest ? 'guest' : 'anon');
  const holidayUserKeyRef = useRef(holidayUserKey);

  useEffect(() => {
    if (holidayUserKeyRef.current === holidayUserKey) return;
    holidayUserKeyRef.current = holidayUserKey;
    holidayYearStateRef.current = {};
  }, [holidayUserKey]);

  useEffect(() => {
    if (authLoading || !GOOGLE_CALENDAR_API_URL) return;
    const today = new Date();
    const viewedYear = Number(currentCalendarViewDate.slice(0, 4)) || today.getFullYear();
    const years = Array.from(new Set([
      viewedYear,
      today.getFullYear(),
      ...(today.getMonth() >= 10 ? [today.getFullYear() + 1] : []),
    ]));
    const now = Date.now();

    years.forEach((year) => {
      const state = holidayYearStateRef.current[year];
      if (state && (state.status !== 'failed' || now - state.at < HOLIDAY_RETRY_MS)) return;
      holidayYearStateRef.current[year] = { status: 'loading', at: now };
      const timeMin = new Date(year, 0, 1).toISOString();
      const timeMax = new Date(year + 1, 0, 1).toISOString();
      const url = `${GOOGLE_CALENDAR_API_URL}?calendarId=${encodeURIComponent(TURKISH_HOLIDAYS_CALENDAR_ID)}&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`;

      void (async () => {
        try {
          const response = await fetchWithWorkerAuth(url);
          if (!response.ok) throw new Error(`Google Calendar API isteği başarısız: ${response.status}`);
          const data = await response.json();
          const byDate: Record<string, string[]> = {};
          (Array.isArray(data?.items) ? data.items : []).forEach((item: { summary?: string; start?: { date?: string }; end?: { date?: string } }) => {
            const startDate = item?.start?.date;
            const summary = String(item?.summary || '').trim();
            if (!startDate || !summary || !parseDateKey(startDate)) return;
            const endExclusive = item?.end?.date && parseDateKey(item.end.date) ? item.end.date : addDaysToDateKey(startDate, 1);
            let guard = 0;
            for (let cursor = startDate; cursor < endExclusive && guard < 14; cursor = addDaysToDateKey(cursor, 1)) {
              guard += 1;
              if (!byDate[cursor]) byDate[cursor] = [];
              if (!byDate[cursor].includes(summary)) byDate[cursor].push(summary);
            }
          });
          holidayYearStateRef.current[year] = { status: 'done', at: Date.now() };
          if (!mountedRef.current) return;
          setFetchedHolidays((prev) => {
            const next: Record<string, string[]> = {};
            Object.entries(prev).forEach(([dateKey, titles]) => {
              if (!dateKey.startsWith(`${year}-`)) next[dateKey] = titles;
            });
            Object.entries(byDate).forEach(([dateKey, titles]) => {
              next[dateKey] = titles;
            });
            return next;
          });
        } catch (error) {
          if (isWorkerAuthRequiredError(error)) {
            // Guests have no worker token: skip holidays quietly.
            holidayYearStateRef.current[year] = { status: 'done', at: Date.now() };
            return;
          }
          console.warn('Google Calendar tatilleri çekilemedi:', error);
          holidayYearStateRef.current[year] = { status: 'failed', at: Date.now() };
          if (!holidayFailureNotifiedRef.current && mountedRef.current) {
            holidayFailureNotifiedRef.current = true;
            showSnackbar({ message: tx('Resmi tatiller şu an yüklenemedi.', 'Official holidays could not be loaded right now.') });
          }
        }
      })();
    });
  }, [authLoading, currentCalendarViewDate, holidayUserKey, showSnackbar, tx]);

  useEffect(() => {
    setCalendarDigestHolidayTitles(fetchedHolidays);
  }, [fetchedHolidays]);

  // --- Derived calendar data ---
  const isCustomEventVisible = useCallback((event: CustomEvent) => {
    const collectionId = getSafeCollectionId(event.collectionId);
    if (!layerPrefs.collections[collectionId]) return false;
    return activeCollectionFilter === 'all' || activeCollectionFilter === collectionId;
  }, [activeCollectionFilter, layerPrefs.collections]);

  const builtInSpecialEvents = useMemo<EditableManagedSpecialEvent[]>(() => {
    const currentYear = Number(currentCalendarViewDate.slice(0, 4)) || new Date().getFullYear();
    const todayYear = new Date().getFullYear();
    const years = Array.from(new Set([currentYear - 1, currentYear, currentYear + 1, todayYear, todayYear + 1]));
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

  const isSpecialEventVisible = useCallback((source: string) => (
    source === 'Hafta' ? layerPrefs.specialWeeks : layerPrefs.specialDays
  ), [layerPrefs.specialDays, layerPrefs.specialWeeks]);

  const builtInSpecialEventsByDate = useMemo(() => {
    const grouped: Record<string, { id: string; title: string; source: string }[]> = {};
    builtInSpecialEvents.forEach((event) => {
      const rangeEnd = event.endDate && event.endDate >= event.date ? event.endDate : event.date;
      let guard = 0;
      for (let cursor = event.date; cursor <= rangeEnd && guard < 40; cursor = addDaysToDateKey(cursor, 1)) {
        guard += 1;
        if (!grouped[cursor]) grouped[cursor] = [];
        grouped[cursor].push({ id: event.id, title: event.title, source: event.source });
      }
    });
    return grouped;
  }, [builtInSpecialEvents]);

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

  const sortDayItems = useCallback((items: CalendarDayItem[]) => items.slice().sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    const timeCmp = (a.time || '').localeCompare(b.time || '');
    if (timeCmp !== 0) return timeCmp;
    return a.title.localeCompare(b.title, language === 'en' ? 'en' : 'tr');
  }), [language]);

  /** Visible items per date for the grid window (layers + collection filter applied). */
  const dayIndex = useMemo(() => {
    const base = parseDateKey(currentCalendarViewDate) || new Date();
    const windowStart = calendarVisualMode === 'year'
      ? `${base.getFullYear()}-01-01`
      : getLocalDateString(new Date(base.getFullYear(), base.getMonth() - 1, 1));
    const windowEnd = calendarVisualMode === 'year'
      ? `${base.getFullYear()}-12-31`
      : getLocalDateString(new Date(base.getFullYear(), base.getMonth() + 2, 0));
    const index: Record<string, CalendarDayItem[]> = {};
    const add = (dateKey: string, item: CalendarDayItem) => {
      if (dateKey < windowStart || dateKey > windowEnd) return;
      if (!index[dateKey]) index[dateKey] = [];
      if (!index[dateKey].some((existing) => existing.key === item.key)) index[dateKey].push(item);
    };

    if (layerPrefs.holidays) {
      Object.entries(fetchedHolidays).forEach(([dateKey, titles]) => {
        titles.forEach((title, titleIndex) => add(dateKey, {
          key: `holiday-${dateKey}-${titleIndex}`, kind: 'holiday', title, color: takvimColors.holiday, allDay: true,
        }));
      });
    }

    customEvents.forEach((event) => {
      if (!isCustomEventVisible(event)) return;
      const color = getCollectionColorValue(event.collectionId);
      getEventOccurrenceSpansInWindow(event, windowStart, windowEnd, 800).forEach((span) => {
        let guard = 0;
        for (let dateKey = span.start; dateKey <= span.end && guard < 400; dateKey = addDaysToDateKey(dateKey, 1)) {
          guard += 1;
          add(dateKey, {
            key: `custom-${event.id}-${span.start}`,
            kind: 'custom',
            title: event.title,
            color,
            allDay: Boolean(event.allDay) || !event.time,
            time: event.allDay ? undefined : event.time,
            endTime: event.allDay ? undefined : event.endTime,
            collectionId: getSafeCollectionId(event.collectionId),
            eventId: event.id,
            occurrenceStart: span.start,
          });
        }
      });
    });

    if (layerPrefs.fixedDates) {
      const startYear = Number(windowStart.slice(0, 4));
      const endYear = Number(windowEnd.slice(0, 4));
      for (let year = startYear; year <= endYear; year += 1) {
        fixedAnnualEvents.forEach((event) => {
          const dateKey = resolveFixedAnnualDateForYear(event.month, event.day, year);
          if (!dateKey) return;
          add(dateKey, {
            key: `fixed-${event.id}-${year}`, kind: 'fixed', title: getFixedEventDisplayTitle(event.title, event.type), color: takvimColors.fixed, allDay: true,
          });
        });
      }
    }

    Object.entries(builtInSpecialEventsByDate).forEach(([dateKey, items]) => {
      items.forEach((item) => {
        if (!isSpecialEventVisible(item.source)) return;
        const isWeek = item.source === 'Hafta';
        add(dateKey, {
          key: `special-${item.id}`, kind: isWeek ? 'specialWeek' : 'specialDay', title: item.title, color: isWeek ? takvimColors.specialWeek : takvimColors.specialDay, allDay: true,
        });
      });
    });

    Object.keys(index).forEach((dateKey) => {
      index[dateKey] = sortDayItems(index[dateKey]);
    });
    return index;
  }, [builtInSpecialEventsByDate, calendarVisualMode, currentCalendarViewDate, customEvents, fetchedHolidays, fixedAnnualEvents, getFixedEventDisplayTitle, isCustomEventVisible, isSpecialEventVisible, layerPrefs.fixedDates, layerPrefs.holidays, sortDayItems]);

  const onDayPress = useCallback((dateKey: string) => {
    if (!parseDateKey(dateKey)) return;
    setSelectedDate((prev) => (prev === dateKey ? prev : dateKey));
    syncCalendarViewDate(dateKey);
  }, [syncCalendarViewDate]);

  const shiftPeriod = useCallback((offset: number) => {
    if (calendarVisualMode === 'week') {
      const next = addDaysToDateKey(selectedDate || currentCalendarViewDate, offset * 7);
      setSelectedDate(next);
      syncCalendarViewDate(next);
      return;
    }
    if (calendarVisualMode === 'day') {
      moveSelectedDateBy(offset);
      return;
    }
    if (calendarVisualMode === 'year') {
      const year = (Number(currentCalendarViewDate.slice(0, 4)) || new Date().getFullYear()) + offset;
      syncCalendarViewDate(`${year}-01-01`);
      return;
    }
    const baseDate = parseDateKey(currentCalendarViewDate) || new Date();
    const anchorDate = parseDateKey(selectedDate || currentCalendarViewDate) || baseDate;
    const nextMonth = new Date(baseDate.getFullYear(), baseDate.getMonth() + offset, 1);
    const lastDay = new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0).getDate();
    const nextSelectedDate = new Date(nextMonth.getFullYear(), nextMonth.getMonth(), Math.min(anchorDate.getDate(), lastDay));
    syncCalendarViewDate(getLocalDateString(nextMonth));
    setSelectedDate(getLocalDateString(nextSelectedDate));
  }, [calendarVisualMode, currentCalendarViewDate, moveSelectedDateBy, selectedDate, syncCalendarViewDate]);

  const [editingEventId, setEditingEventId] = useState<string | null>(null);

  const handleEditFixedAnnualEvent = useCallback((event: FixedAnnualEvent) => {
    setEditingEventId(event.id);
    setTempFixedEventTitle(event.title);
    setTempFixedEventMonth(event.month);
    setTempFixedEventDay(event.day);
    setTempFixedEventType(event.type || 'other');

    setManageFixedEventsModalVisible(false);
    setAddFixedEventModalVisible(true);
  }, [setAddFixedEventModalVisible, setManageFixedEventsModalVisible, setTempFixedEventDay, setTempFixedEventMonth, setTempFixedEventTitle, setTempFixedEventType]);

  const handleSaveCustomEvent = useCallback(async () => {
    Keyboard.dismiss();
    const targetDate = parseCalendarDateInput(tempEventDateInput);
    if (!targetDate) {
      Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir tarih girin. Örnek: 23.03.2026', 'Please enter a valid date. Example: 23.03.2026'));
      return;
    }

    const title = tempEventTitle.trim();
    const normalizedTitle = title || UNTITLED_EVENT_LABEL;

    if (tempEventAllDay && parsedEventEndDate && parsedEventEndDate < targetDate) {
      Alert.alert(tx('Hata', 'Error'), tx('Bitiş tarihi başlangıç tarihinden önce olamaz.', 'End date cannot be earlier than start date.'));
      return;
    }
    const normalizedEndDate = tempEventAllDay && parsedEventEndDate && parsedEventEndDate > targetDate ? parsedEventEndDate : undefined;

    const normalizedStartTime = tempEventAllDay ? undefined : normalizeOptionalTime(tempEventStartTime || '09:00');
    const normalizedEndTime = tempEventAllDay ? undefined : normalizeOptionalTime(tempEventEndTime);
    if (!tempEventAllDay && (normalizedStartTime === null || normalizedEndTime === null)) {
      Alert.alert(tx('Hata', 'Error'), tx('Saat formatı geçersiz. Örnek: 09:30', 'Invalid time format. Example: 09:30'));
      return;
    }
    if (!tempEventAllDay && !normalizedStartTime) {
      Alert.alert(tx('Hata', 'Error'), tx('Başlangıç saatini seçin.', 'Please choose a start time.'));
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

    const formEvent: CustomEvent = {
      id: editingCustomEventId || Date.now().toString(),
      date: targetDate,
      endDate: normalizedEndDate,
      title: normalizedTitle,
      description: tempEventDescription.trim() || undefined,
      allDay: tempEventAllDay,
      time: tempEventAllDay ? undefined : normalizedStartTime || undefined,
      endTime: tempEventAllDay ? undefined : normalizedEndTime || undefined,
      collectionId: tempEventCollectionId,
      // A present array (even empty) is authoritative; the legacy copy is cleared so deleted
      // reminders can't come back.
      notifications: eventNotifications,
      reminders: undefined,
      recurrence: currentEventRecurrence,
    };

    const seriesContext = seriesEditContext && seriesEditContext.draftId === editingCustomEventId ? seriesEditContext : null;
    // "Only this" / "this and following" drafts keep every field the form doesn't show (isImportant,
    // unknown fields of newer builds, ...) from the occurrence they were opened from. On a recurring
    // event an endDate written by this editor is the per-occurrence span (marked for older data).
    const nextEvent = withEndDateSpanMarker<CustomEvent>(seriesContext ? { ...seriesContext.baseEvent, ...formEvent } : formEvent);

    const success = await runCalendarMutation(
      async () => {
        await persistCustomEvents((prev) => {
          if (seriesContext?.scope === 'single') {
            // Detach this occurrence: exclude its date from the series and add the edited copy.
            return [
              ...prev.map((event) => {
                if (event.id !== seriesContext.sourceEventId || !event.recurrence?.json) return event;
                const nextExdates = uniqSortedIsoDates([...(event.recurrence.exdates || event.recurrence.exceptions || []), seriesContext.occurrenceDate]);
                return { ...event, recurrence: buildRecurrenceWithExdates(event.date, event.recurrence.json, nextExdates) };
              }),
              nextEvent,
            ];
          }
          if (seriesContext?.scope === 'following') {
            // End the original series the day before and add the edited remainder as a new series.
            const source = prev.find((event) => event.id === seriesContext.sourceEventId);
            const leadingRecurrence = source ? buildSeriesBeforeRecurrence(source, seriesContext.occurrenceDate) : null;
            const rest = source
              ? (leadingRecurrence
                ? prev.map((event) => (event.id === source.id ? { ...event, recurrence: leadingRecurrence } : event))
                : prev.filter((event) => event.id !== source.id))
              : prev;
            return [...rest, nextEvent];
          }
          if (editingCustomEventId && prev.some((event) => event.id === editingCustomEventId)) {
            return prev.map((event) => (event.id === editingCustomEventId ? { ...event, ...nextEvent } : event));
          }
          return [...prev, nextEvent];
        });
      },
      editingCustomEventId ? tx('Etkinlik güncellendi.', 'Event updated.') : tx('Etkinlik eklendi.', 'Event added.'),
      editingCustomEventId ? tx('Etkinlik güncellenemedi.', 'Event could not be updated.') : tx('Etkinlik eklenemedi.', 'Event could not be added.'),
    );

    if (success) {
      setSeriesEditContext(null);
      setSelectedDate(targetDate);
      syncCalendarViewDate(targetDate);
      resetCustomEventModal(targetDate);
    }
  }, [currentEventRecurrence, editingCustomEventId, eventNotifications, normalizeOptionalTime, notificationCustomOpen, parsedEventEndDate, persistCustomEvents, resetCustomEventModal, runCalendarMutation, seriesEditContext, syncCalendarViewDate, tempEventAllDay, tempEventCollectionId, tempEventDateInput, tempEventDescription, tempEventEndTime, tempEventStartTime, tempEventTitle, tx]);

  /** Deletes a one-off event. From the main screen it is undoable; inside modals it asks first. */
  const handleDeleteEventManaged = useCallback((idToDelete: string, options?: { confirm?: boolean }) => {
    const target = customEvents.find((event) => event.id === idToDelete);
    if (!target) return;
    const performDelete = async () => {
      let archiveId: string | undefined;
      const success = await runCalendarMutation(
        async () => {
          archiveId = await archiveCustomEvent(target);
          await persistCustomEvents((prev) => prev.filter((event) => event.id !== idToDelete));
        },
        tx('Etkinlik silindi.', 'Event deleted.'),
        tx('Etkinlik silinemedi.', 'Event could not be deleted.'),
        { silentSuccess: true },
      );
      if (!success) return;
      showSnackbar({
        message: tx('Etkinlik silindi.', 'Event deleted.'),
        tone: 'success',
        action: { label: tx('Geri al', 'Undo'), onAction: () => { void restoreCustomEventSnapshot(target, archiveId); } },
      });
    };
    if (!options?.confirm) {
      void performDelete();
      return;
    }
    Alert.alert(tx('Etkinliği Sil', 'Delete Event'), tx('Bu etkinliği silmek istediğinizden emin misiniz?', 'Are you sure you want to delete this event?'),
      [
        { text: tx('İptal', 'Cancel'), style: 'cancel' },
        { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => { void performDelete(); } },
      ],
      { cancelable: true }
    );
  }, [archiveCustomEvent, customEvents, persistCustomEvents, restoreCustomEventSnapshot, runCalendarMutation, showSnackbar, tx]);

  /** Delete from the open editor: closes it first so the undo snackbar is visible. */
  const handleDeleteFromEditor = useCallback(() => {
    const eventId = editingCustomEventId;
    if (!eventId) return;
    const seriesContext = seriesEditContext && seriesEditContext.draftId === eventId ? seriesEditContext : null;
    closeEventEditor();
    // The series dialog is another Modal: open it only after the editor finished closing (iOS).
    const openSeriesDialogAfterHandoff = (sourceEventId: string, occurrenceDate: string) => {
      void waitForModalHandoff().then(() => {
        if (mountedRef.current) openRecurringSeriesAction('delete', sourceEventId, occurrenceDate);
      });
    };
    if (seriesContext) {
      // A not-yet-saved occurrence draft: deleting it means removing that occurrence from the series.
      openSeriesDialogAfterHandoff(seriesContext.sourceEventId, seriesContext.occurrenceDate);
      return;
    }
    const target = customEvents.find((event) => event.id === eventId);
    if (!target) return;
    if (target.recurrence?.json) {
      openSeriesDialogAfterHandoff(target.id, selectedDate && isCustomEventActiveOnDate(target, selectedDate) ? selectedDate : target.date);
      return;
    }
    handleDeleteEventManaged(eventId);
  }, [closeEventEditor, customEvents, editingCustomEventId, handleDeleteEventManaged, openRecurringSeriesAction, selectedDate, seriesEditContext]);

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

    // Validate against a leap year so 29 February can always be saved (shown on 28 Feb in other years).
    const daysInMonth = new Date(2024, month, 0).getDate();
    if (day > daysInMonth) {
      Alert.alert(tx('Hata', 'Error'), tx(`Girilen ay için geçersiz gün. Bu ay en fazla ${daysInMonth} gün olabilir.`, `Invalid day for entered month. Maximum is ${daysInMonth} days.`));
      return;
    }

    if (tempFixedEventType === 'myBirthday') {
      const existingMyBirthday = fixedAnnualEvents.some((event) => event.type === 'myBirthday' && event.id !== editingEventId);
      if (existingMyBirthday) {
        Alert.alert(tx('Uyarı', 'Warning'), tx('Kendi doğum gününüz zaten ekli. Önce mevcut kaydı düzenleyin veya silin.', 'Your own birthday already exists. Edit or delete the current one first.'));
        return;
      }
    }

    const nextFields = {
      month: String(month).padStart(2, '0'),
      day: String(day).padStart(2, '0'),
      title: tempFixedEventTitle.trim(),
      type: tempFixedEventType,
    };
    const newId = Date.now().toString();

    const success = await runCalendarMutation(
      async () => {
        // Map over the current (cloud) value instead of a list captured before the transaction.
        await persistFixedAnnualEvents((prev) => (
          editingEventId && prev.some((event) => event.id === editingEventId)
            ? prev.map((event) => (event.id === editingEventId ? { ...event, ...nextFields } : event))
            : [...prev, { id: editingEventId || newId, ...nextFields } as FixedAnnualEvent]
        ));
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
  }, [editingEventId, fixedAnnualEvents, persistFixedAnnualEvents, runCalendarMutation, setAddFixedEventModalVisible, setTempFixedEventDay, setTempFixedEventMonth, setTempFixedEventTitle, tempFixedEventDay, tempFixedEventMonth, tempFixedEventTitle, tempFixedEventType, tx]);

  const handleDeleteFixedAnnualEventManaged = useCallback((idToDelete: string, options?: { confirm?: boolean }) => {
    const target = fixedAnnualEvents.find((event) => event.id === idToDelete);
    if (!target) return;
    const performDelete = async () => {
      let archiveId: string | undefined;
      const success = await runCalendarMutation(
        async () => {
          const archiveItem = createArchiveItem({
            source: 'calendar',
            reason: 'deleted',
            title: target.title || 'Başlıksız',
            originalId: target.id,
            date: `****-${target.month}-${target.day}`,
            payload: target,
          });
          await appendArchiveItems(archiveItem);
          archiveId = archiveItem.id;
          await persistFixedAnnualEvents((prev) => prev.filter((event) => event.id !== idToDelete));
        },
        tx('Sabit tarih silindi.', 'Fixed date deleted.'),
        tx('Sabit tarih silinemedi.', 'Fixed date could not be deleted.'),
        { silentSuccess: true },
      );
      if (!success) return;
      showSnackbar({
        message: tx('Sabit tarih silindi.', 'Fixed date deleted.'),
        tone: 'success',
        action: {
          label: tx('Geri al', 'Undo'),
          onAction: () => {
            void (async () => {
              try {
                await updateFixedEventsAnywhere((prev) => [...prev.filter((event) => event.id !== target.id), target]);
                await removeArchiveEntry(archiveId);
              } catch (error) {
                console.error('Sabit tarih geri alınamadı:', error);
                showSnackbar({ message: tx('Geri alma başarısız oldu.', 'Undo failed.'), tone: 'error' });
              }
            })();
          },
        },
      });
    };
    if (!options?.confirm) {
      void performDelete();
      return;
    }
    Alert.alert(tx('Sabit Etkinliği Sil', 'Delete Fixed Event'), tx('Bu sabit yıllık etkinliği silmek istediğinizden emin misiniz?', 'Are you sure you want to delete this fixed annual event?'),
      [
        { text: tx('İptal', 'Cancel'), style: 'cancel' },
        { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => { void performDelete(); } },
      ],
      { cancelable: true }
    );
  }, [fixedAnnualEvents, persistFixedAnnualEvents, removeArchiveEntry, runCalendarMutation, showSnackbar, tx, updateFixedEventsAnywhere]);

  const allEventsForSelectedDate = useMemo((): DisplayEvent[] => {
    if (!selectedDate) return [];
    const events: DisplayEvent[] = [];
    const year = Number(selectedDate.slice(0, 4));

    if (layerPrefs.holidays) {
      (fetchedHolidays[selectedDate] || []).forEach((title, index) => {
        events.push({
          id: `fetched-${selectedDate}-${index}`,
          date: selectedDate,
          title,
          type: 'official',
          allDay: true,
          isImportant: true,
        });
      });
    }
    customEvents
      .filter((event) => isCustomEventVisible(event) && isCustomEventActiveOnDate(event, selectedDate))
      .forEach((event) => {
        events.push({ ...event, type: 'custom' });
      });
    if (layerPrefs.fixedDates) {
      fixedAnnualEvents
        .filter((fa) => resolveFixedAnnualDateForYear(fa.month, fa.day, year) === selectedDate)
        .forEach((fa) => {
          events.push({
            id: fa.id,
            title: fa.title,
            date: selectedDate,
            type: 'fixedAnnual',
            allDay: true,
            originalMonth: fa.month,
            originalDay: fa.day,
            annualType: fa.type || 'other',
          });
        });
    }
    (builtInSpecialEventsByDate[selectedDate] || []).forEach((event) => {
      if (!isSpecialEventVisible(event.source)) return;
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

    return events
      .slice()
      .sort((a, b) => {
        const aAllDayRank = a.allDay ? 0 : 1;
        const bAllDayRank = b.allDay ? 0 : 1;
        if (aAllDayRank !== bAllDayRank) return aAllDayRank - bAllDayRank;
        const timeCmp = (a.time || '').localeCompare(b.time || '');
        if (timeCmp !== 0) return timeCmp;
        return a.title.localeCompare(b.title, language === 'en' ? 'en' : 'tr');
      });
  }, [builtInSpecialEventsByDate, customEvents, fetchedHolidays, fixedAnnualEvents, isCustomEventVisible, isSpecialEventVisible, language, layerPrefs.fixedDates, layerPrefs.holidays, selectedDate]);

  const selectedDayAllDayEvents = useMemo(
    () => allEventsForSelectedDate.filter((event) => Boolean(event.allDay) || (event.type === 'custom' && !event.time)),
    [allEventsForSelectedDate]
  );

  /** Timed events of the selected day as positioned blocks (one block per event, overlaps side by side). */
  const selectedDayTimelineBlocks = useMemo((): CalendarTimelineBlock[] => {
    if (!selectedDate) return [];
    const blocks = allEventsForSelectedDate
      .filter((event) => event.type === 'custom' && !event.allDay && Boolean(event.time))
      .map((displayEvent) => {
        const source = customEvents.find((event) => event.id === displayEvent.id) || (displayEvent as unknown as CustomEvent);
        const span = getEventOccurrenceSpansInWindow(source, selectedDate, selectedDate, 1)[0];
        let startMinutes = parseTimeToMinutes(source.time) ?? 9 * 60;
        let endMinutes = parseTimeToMinutes(source.endTime) ?? startMinutes + 60;
        if (span && span.start < selectedDate) startMinutes = 0;
        if (span && span.end > selectedDate) endMinutes = 24 * 60;
        if (endMinutes <= startMinutes) endMinutes = Math.min(24 * 60, startMinutes + 30);
        return {
          key: `timeline-${source.id}-${span?.start || selectedDate}`,
          title: source.title,
          color: getCollectionColorValue(source.collectionId),
          startMinutes,
          endMinutes,
          column: 0,
          columnCount: 1,
          timeLabel: `${formatMinutesLabel(startMinutes)} – ${formatMinutesLabel(endMinutes)}`,
          event: source,
        };
      })
      .sort((a, b) => a.startMinutes - b.startMinutes || b.endMinutes - a.endMinutes);

    // Greedy column assignment inside each cluster of overlapping blocks.
    let cluster: CalendarTimelineBlock[] = [];
    let clusterEnd = -1;
    const columnsEnd: number[] = [];
    const flush = () => {
      const count = Math.max(1, ...cluster.map((block) => block.column + 1));
      cluster.forEach((block) => {
        block.columnCount = count;
      });
      cluster = [];
      columnsEnd.length = 0;
    };
    blocks.forEach((block) => {
      if (cluster.length && block.startMinutes >= clusterEnd) flush();
      let column = columnsEnd.findIndex((end) => end <= block.startMinutes);
      if (column === -1) {
        column = columnsEnd.length;
        columnsEnd.push(block.endMinutes);
      } else {
        columnsEnd[column] = block.endMinutes;
      }
      block.column = column;
      cluster.push(block);
      clusterEnd = Math.max(clusterEnd, block.endMinutes);
    });
    if (cluster.length) flush();
    return blocks;
  }, [allEventsForSelectedDate, customEvents, selectedDate]);

  const allDatesList = useMemo(() => {
    const currentYear = new Date().getFullYear();
    return [
      ...customEvents.map((event) => ({
        id: event.id,
        kind: 'custom' as const,
        date: event.date,
        title: event.title,
        rawTitle: event.title,
        description: event.description,
        time: event.time || '',
        allDay: Boolean(event.allDay),
        endDate: event.endDate,
        endTime: event.endTime || '',
        reminders: event.reminders,
        notifications: event.notifications,
        recurrence: event.recurrence,
        collectionId: getSafeCollectionId(event.collectionId),
        event,
      })),
      ...fixedAnnualEvents.map((event) => ({
        id: event.id,
        kind: 'fixed' as const,
        date: resolveFixedAnnualDateForYear(event.month, event.day, currentYear) || `${currentYear}-${String(event.month).padStart(2, '0')}-${String(event.day).padStart(2, '0')}`,
        title: getFixedEventDisplayTitle(event.title, event.type),
        // The stored title: editing must never save the display label ("Benim Doğum Günüm").
        rawTitle: event.title,
        fixedMonth: event.month,
        fixedDay: event.day,
        fixedType: event.type || 'other',
      })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, language === 'en' ? 'en' : 'tr'));
  }, [customEvents, fixedAnnualEvents, getFixedEventDisplayTitle, language]);

  const handleEditEventFromList = useCallback((event: CustomEvent, occurrenceDate?: string) => {
    if (event.recurrence?.json && occurrenceDate) {
      openRecurringSeriesAction('edit', event.id, occurrenceDate);
      return;
    }
    openEditorForEvent(event);
  }, [openEditorForEvent, openRecurringSeriesAction]);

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
      handleStartEditCustomEvent={openEditorForEvent}
      handleDeleteEventManaged={handleDeleteEventManaged}
      handleEditFixedAnnualEvent={handleEditFixedAnnualEvent}
      handleDeleteFixedAnnualEventManaged={handleDeleteFixedAnnualEventManaged}
    />
  ), [formatNotificationSummary, formatReminderSummary, getCollectionColor, getCollectionLabel, getFixedEventDisplayTitle, getFixedEventTypeLabel, getUpcomingSourceLabel, handleDeleteEventManaged, handleDeleteFixedAnnualEventManaged, handleEditFixedAnnualEvent, language, openEditorForEvent, openRecurringSeriesAction, selectedDate, tx]);

  // --- Agenda ("Yaklaşanlar") with search ---
  const agendaRows = useMemo((): AgendaRow[] => {
    if (calendarVisualMode !== 'agenda') return [];
    const todayKey = getLocalDateString();
    const tomorrowKey = addDaysToDateKey(todayKey, 1);
    const query = agendaQuery.trim().toLocaleLowerCase(language === 'en' ? 'en-US' : 'tr-TR');
    const matches = (...values: Array<string | undefined>) => !query || values.some((value) => (value || '').toLocaleLowerCase(language === 'en' ? 'en-US' : 'tr-TR').includes(query));
    const windowEnd = addDaysToDateKey(todayKey, 60);
    type AgendaItem = Extract<AgendaRow, { type: 'item' }>;
    const items: AgendaItem[] = [];
    const pastItems: AgendaItem[] = [];

    const getCustomTimeLabel = (event: CustomEvent) => (
      event.allDay || !event.time
        ? tx('Tüm gün', 'All day')
        : `${event.time}${event.endTime ? ` – ${event.endTime}` : ''}`
    );

    customEvents.forEach((event) => {
      if (!isCustomEventVisible(event) || !matches(event.title, event.description)) return;
      const color = getCollectionColorValue(event.collectionId);
      const eventEnd = event.endDate && event.endDate > event.date ? event.endDate : event.date;
      const spans = !query
        ? getEventOccurrenceSpansInWindow(event, todayKey, windowEnd, 120)
        : !event.recurrence?.json
          ? (eventEnd >= todayKey ? [{ start: event.date, end: eventEnd }] : [])
          : [getNextOccurrenceSpan(event, todayKey)].filter((span): span is { start: string; end: string } => Boolean(span));
      if (!spans.length && query) {
        pastItems.push({
          type: 'item', key: `past-${event.id}`, kind: 'custom', title: event.title, description: event.description,
          date: event.date, endDate: event.endDate, timeLabel: getCustomTimeLabel(event), color, ongoing: false, event,
        });
        return;
      }
      spans.forEach((span) => {
        items.push({
          type: 'item',
          key: `custom-${event.id}-${span.start}`,
          kind: 'custom',
          title: event.title,
          description: event.description,
          date: span.start,
          endDate: span.end !== span.start ? span.end : undefined,
          timeLabel: getCustomTimeLabel(event),
          color,
          ongoing: span.start < todayKey,
          event: { ...event },
        });
      });
    });

    if (layerPrefs.fixedDates) {
      const year = Number(todayKey.slice(0, 4));
      fixedAnnualEvents.forEach((event) => {
        const title = getFixedEventDisplayTitle(event.title, event.type);
        if (!matches(title, event.title)) return;
        const thisYear = resolveFixedAnnualDateForYear(event.month, event.day, year);
        const nextDate = thisYear && thisYear >= todayKey ? thisYear : resolveFixedAnnualDateForYear(event.month, event.day, year + 1);
        if (!nextDate || (!query && nextDate > windowEnd)) return;
        items.push({
          type: 'item', key: `fixed-${event.id}-${nextDate}`, kind: 'fixed', title, date: nextDate,
          timeLabel: getFixedEventTypeLabel(event.type), color: takvimColors.fixed, ongoing: false, fixed: event,
        });
      });
    }

    if (layerPrefs.holidays) {
      Object.entries(fetchedHolidays).forEach(([dateKey, titles]) => {
        if (dateKey < todayKey || (!query && dateKey > windowEnd)) return;
        titles.forEach((title, index) => {
          if (!matches(title)) return;
          items.push({
            type: 'item', key: `holiday-${dateKey}-${index}`, kind: 'holiday', title, date: dateKey,
            timeLabel: tx('Resmi tatil', 'Public holiday'), color: takvimColors.holiday, ongoing: false,
          });
        });
      });
    }

    collapseBuiltInSpecialDaysForList(builtInSpecialEvents.map((event) => ({ id: event.id, date: event.date, title: event.title, source: event.source })))
      .forEach((event) => {
        if (!isSpecialEventVisible(event.source) || !matches(event.title)) return;
        const end = event.endDate || event.date;
        if (end < todayKey || (!query && event.date > windowEnd)) return;
        const isWeek = event.source === 'Hafta';
        items.push({
          type: 'item', key: `special-${event.id}`, kind: isWeek ? 'specialWeek' : 'specialDay', title: event.title,
          date: event.date, endDate: event.endDate, timeLabel: isWeek ? tx('Özel hafta', 'Special week') : tx('Özel gün', 'Special day'),
          color: isWeek ? takvimColors.specialWeek : takvimColors.specialDay, ongoing: event.date < todayKey,
        });
      });

    const sortItems = (list: AgendaItem[]) => list.sort((a, b) => {
      const aDate = a.ongoing ? todayKey : a.date;
      const bDate = b.ongoing ? todayKey : b.date;
      const dateCmp = aDate.localeCompare(bDate);
      if (dateCmp !== 0) return dateCmp;
      const aAllDay = a.timeLabel.includes(':') ? 1 : 0;
      const bAllDay = b.timeLabel.includes(':') ? 1 : 0;
      if (aAllDay !== bAllDay) return aAllDay - bAllDay;
      const timeCmp = a.timeLabel.localeCompare(b.timeLabel);
      if (timeCmp !== 0) return timeCmp;
      return a.title.localeCompare(b.title, language === 'en' ? 'en' : 'tr');
    });

    const locale = language === 'en' ? 'en-US' : 'tr-TR';
    const getHeaderLabel = (item: AgendaItem) => {
      if (item.ongoing) return tx('Devam ediyor', 'Ongoing');
      if (item.date === todayKey) return tx('Bugün', 'Today');
      if (item.date === tomorrowKey) return tx('Yarın', 'Tomorrow');
      const parsed = parseDateKey(item.date);
      if (!parsed) return item.date;
      const sameYear = parsed.getFullYear() === new Date().getFullYear();
      return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', weekday: 'long', ...(sameYear ? {} : { year: 'numeric' }) }).format(parsed);
    };

    const rows: AgendaRow[] = [];
    let lastHeader = '';
    sortItems(items).slice(0, 250).forEach((item) => {
      const header = getHeaderLabel(item);
      if (header !== lastHeader) {
        rows.push({ type: 'header', key: `header-${header}-${item.date}`, label: header });
        lastHeader = header;
      }
      rows.push(item);
    });
    if (pastItems.length) {
      rows.push({ type: 'header', key: 'header-past', label: tx('Geçmiş', 'Past') });
      pastItems
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 30)
        .forEach((item) => rows.push({ ...item, timeLabel: `${formatShortCalendarDate(item.date, language)} • ${item.timeLabel}` }));
    }
    return rows;
  }, [agendaQuery, builtInSpecialEvents, calendarVisualMode, customEvents, fetchedHolidays, fixedAnnualEvents, getFixedEventDisplayTitle, getFixedEventTypeLabel, isCustomEventVisible, isSpecialEventVisible, language, layerPrefs.fixedDates, layerPrefs.holidays, tx]);

  // --- Notifications (reminders + morning/midday digest), one shared scheduler ---
  const scheduleCalendarNotifications = useCallback(() => (
    syncCalendarEventReminderNotifications({
      language,
      customEvents,
      fixedAnnualEvents,
      managedSpecialEvents,
      layers: layerPrefs,
    })
  ), [customEvents, fixedAnnualEvents, language, layerPrefs, managedSpecialEvents]);

  useEffect(() => {
    if (!isDataReadyForNotificationCheck) return undefined;
    const timer = setTimeout(() => {
      void scheduleCalendarNotifications();
    }, 800);
    return () => clearTimeout(timer);
  }, [isDataReadyForNotificationCheck, scheduleCalendarNotifications]);

  // Holidays arrive after the first plan: re-plan so today's / tomorrow's digest includes them
  // (the scheduler skips the run when the resulting plan did not change).
  const scheduleCalendarNotificationsRef = useRef(scheduleCalendarNotifications);
  scheduleCalendarNotificationsRef.current = scheduleCalendarNotifications;
  useEffect(() => {
    if (!isDataReadyForNotificationCheck || !Object.keys(fetchedHolidays).length) return undefined;
    const timer = setTimeout(() => {
      void scheduleCalendarNotificationsRef.current();
    }, 800);
    return () => clearTimeout(timer);
  }, [fetchedHolidays, isDataReadyForNotificationCheck]);

  useFocusEffect(
    useCallback(() => {
      if (isDataReadyForNotificationCheck) {
        void scheduleCalendarNotifications();
      }
      return undefined;
    }, [isDataReadyForNotificationCheck, scheduleCalendarNotifications])
  );

  useEffect(() => {
    if (!isDataReadyForNotificationCheck) return undefined;
    // Re-plan shortly after midnight so the new day's digest and reminders exist.
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5, 0);
    const delay = Math.max(1000, nextMidnight.getTime() - now.getTime());
    const timeout = setTimeout(() => {
      void scheduleCalendarNotifications();
    }, delay);
    return () => clearTimeout(timeout);
  }, [isDataReadyForNotificationCheck, scheduleCalendarNotifications]);

  // --- .ics export / import ---
  const icsBusyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const beginIcsBusy = useCallback(() => {
    setIcsBusy(true);
    if (icsBusyTimerRef.current) clearTimeout(icsBusyTimerRef.current);
    icsBusyTimerRef.current = setTimeout(() => {
      icsBusyTimerRef.current = null;
      if (mountedRef.current) setIcsBusy(false);
    }, ICS_BUSY_TIMEOUT_MS);
  }, []);
  const endIcsBusy = useCallback(() => {
    if (icsBusyTimerRef.current) {
      clearTimeout(icsBusyTimerRef.current);
      icsBusyTimerRef.current = null;
    }
    if (mountedRef.current) setIcsBusy(false);
  }, []);
  useEffect(() => () => {
    if (icsBusyTimerRef.current) clearTimeout(icsBusyTimerRef.current);
  }, []);

  const handleExportIcs = useCallback(async () => {
    if (icsBusy) return;
    setTopCalendarMenuOpen(false);
    const text = buildIcsCalendar(customEvents, fixedAnnualEvents);
    const baseName = `takvim-${getLocalDateString()}`;
    beginIcsBusy();
    try {
      // The menu sheet is a Modal: the share sheet / folder picker can't open while it is closing (iOS).
      await waitForModalHandoff();
      if (Platform.OS === 'android') {
        try {
          const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
          if (!permission.granted) return;
          const fileUri = await FileSystem.StorageAccessFramework.createFileAsync(permission.directoryUri, baseName, 'text/calendar');
          await FileSystem.writeAsStringAsync(fileUri, text, { encoding: FileSystem.EncodingType.UTF8 });
          showSnackbar({ message: tx(`${baseName}.ics kaydedildi.`, `${baseName}.ics saved.`), tone: 'success' });
          return;
        } catch (error) {
          console.warn('Dosyaya kaydedilemedi, paylaşım deneniyor:', error);
        }
      } else if (FileSystem.cacheDirectory) {
        const fileUri = `${FileSystem.cacheDirectory}${baseName}.ics`;
        await FileSystem.writeAsStringAsync(fileUri, text, { encoding: FileSystem.EncodingType.UTF8 });
        await Share.share({ url: fileUri, title: `${baseName}.ics` });
        return;
      }
      await Share.share({ title: `${baseName}.ics`, message: text });
    } catch (error) {
      console.error('Takvim dışa aktarılamadı:', error);
      showSnackbar({ message: tx('Takvim dışa aktarılamadı.', 'Calendar could not be exported.'), tone: 'error' });
    } finally {
      endIcsBusy();
    }
  }, [beginIcsBusy, customEvents, endIcsBusy, fixedAnnualEvents, icsBusy, setTopCalendarMenuOpen, showSnackbar, tx]);

  const handlePickIcsFile = useCallback(async () => {
    if (icsBusy) return;
    setTopCalendarMenuOpen(false);
    beginIcsBusy();
    try {
      // The menu sheet is a Modal: the document picker can't be presented while it is closing (iOS).
      await waitForModalHandoff();
      const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      // Guard memory: the whole file is read into a JS string. Real .ics exports are far smaller.
      const MAX_ICS_IMPORT_BYTES = 5 * 1024 * 1024;
      if (typeof asset.size === 'number' && asset.size > MAX_ICS_IMPORT_BYTES) {
        Alert.alert(
          tx('Dosya çok büyük', 'File too large'),
          tx(
            `Seçilen dosya ${(asset.size / 1048576).toFixed(1)} MB. Takvim (.ics) dosyası en fazla 5 MB olabilir.`,
            `The selected file is ${(asset.size / 1048576).toFixed(1)} MB. A calendar (.ics) file can be at most 5 MB.`,
          ),
        );
        return;
      }
      const text = await FileSystem.readAsStringAsync(asset.uri);
      if (!/BEGIN:VCALENDAR/i.test(text)) {
        Alert.alert(tx('Geçersiz dosya', 'Invalid file'), tx('Seçilen dosya bir .ics takvim dosyası değil.', 'The selected file is not an .ics calendar file.'));
        return;
      }
      const plan = planIcsImport(parseIcsCalendar(text), customEvents, fixedAnnualEvents);
      // The preview is a Modal: present it after the native picker finished dismissing (iOS).
      await waitForModalHandoff();
      if (!mountedRef.current) return;
      setIcsImportPreview({ plan, fileName: asset.name || 'takvim.ics' });
    } catch (error) {
      console.error('Takvim dosyası okunamadı:', error);
      Alert.alert(tx('Hata', 'Error'), tx('Dosya okunamadı.', 'The file could not be read.'));
    } finally {
      endIcsBusy();
    }
  }, [beginIcsBusy, customEvents, endIcsBusy, fixedAnnualEvents, icsBusy, setTopCalendarMenuOpen, tx]);

  const handleConfirmIcsImport = useCallback(async () => {
    const preview = icsImportPreview;
    if (!preview) return;
    const { plan } = preview;
    const importedEventIds = plan.newEvents.map((event) => event.id);
    const importedFixedIds = plan.newFixedEvents.map((event) => event.id);
    const success = await runCalendarMutation(
      async () => {
        if (plan.newEvents.length) {
          await persistCustomEvents((prev) => {
            const existingIds = new Set(prev.map((event) => event.id));
            return [...prev, ...plan.newEvents.filter((event) => !existingIds.has(event.id))];
          });
        }
        if (plan.newFixedEvents.length) {
          await persistFixedAnnualEvents((prev) => {
            const existingIds = new Set(prev.map((event) => event.id));
            return [...prev, ...plan.newFixedEvents.filter((event) => !existingIds.has(event.id))];
          });
        }
      },
      '',
      tx('İçe aktarma başarısız oldu.', 'Import failed.'),
      { silentSuccess: true },
    );
    setIcsImportPreview(null);
    if (!success) return;
    const total = plan.newEvents.length + plan.newFixedEvents.length;
    showSnackbar({
      message: tx(`${total} kayıt içe aktarıldı.`, `${total} item(s) imported.`),
      tone: 'success',
      action: total ? {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          void (async () => {
            try {
              if (importedEventIds.length) await updateCustomEventsAnywhere((prev) => prev.filter((event) => !importedEventIds.includes(event.id)));
              if (importedFixedIds.length) await updateFixedEventsAnywhere((prev) => prev.filter((event) => !importedFixedIds.includes(event.id)));
            } catch (error) {
              console.error('İçe aktarma geri alınamadı:', error);
              showSnackbar({ message: tx('Geri alma başarısız oldu.', 'Undo failed.'), tone: 'error' });
            }
          })();
        },
      } : undefined,
    });
  }, [icsImportPreview, persistCustomEvents, persistFixedAnnualEvents, runCalendarMutation, showSnackbar, tx, updateCustomEventsAnywhere, updateFixedEventsAnywhere]);

  const openFixedEventComposer = useCallback((type: 'birthday' | 'myBirthday' | 'other') => {
    setTopCalendarMenuOpen(false);
    setManageFixedEventsModalVisible(false);
    setEditingEventId(null);
    setTempFixedEventType(type);
    setTempFixedEventTitle(type === 'myBirthday' ? tx('Benim Doğum Günüm', 'My Birthday') : '');
    if (selectedDate) {
      setTempFixedEventDay(selectedDate.slice(8, 10));
      setTempFixedEventMonth(selectedDate.slice(5, 7));
    } else {
      setTempFixedEventDay('');
      setTempFixedEventMonth('');
    }
    setAddFixedEventModalVisible(true);
  }, [selectedDate, setAddFixedEventModalVisible, setManageFixedEventsModalVisible, setTempFixedEventDay, setTempFixedEventMonth, setTempFixedEventTitle, setTempFixedEventType, setTopCalendarMenuOpen, tx]);

  return (
    <TakvimScreenView
      {...editor}
      {...navigationState}
      activeCollectionFilter={activeCollectionFilter}
      agendaQuery={agendaQuery}
      agendaRows={agendaRows}
      allDatesList={allDatesList}
      allEventsForSelectedDate={allEventsForSelectedDate}
      applyCalendarVisualMode={applyCalendarVisualMode}
      calendarMutationPending={calendarMutationPending}
      calendarMutationStatus={calendarMutationStatus}
      closeEventEditor={closeEventEditor}
      closeSeriesActionDialog={closeSeriesActionDialog}
      dayIndex={dayIndex}
      editingFixedEventId={editingEventId}
      fixedAnnualEvents={fixedAnnualEvents}
      handleAddFixedAnnualEvent={handleAddFixedAnnualEventManaged}
      handleConfirmIcsImport={handleConfirmIcsImport}
      handleDeleteEvent={handleDeleteEventManaged}
      handleDeleteFixedAnnualEvent={handleDeleteFixedAnnualEventManaged}
      handleDeleteFromEditor={handleDeleteFromEditor}
      handleDeleteSpecialEvent={handleDeleteSpecialEvent}
      handleEditEventFromList={handleEditEventFromList}
      handleEditFixedAnnualEvent={handleEditFixedAnnualEvent}
      handleExportIcs={handleExportIcs}
      handlePickIcsFile={handlePickIcsFile}
      handleRecurringSeriesScope={handleRecurringSeriesScope}
      handleSaveCustomEvent={handleSaveCustomEvent}
      handleSaveSpecialEvent={handleSaveSpecialEvent}
      icsBusy={icsBusy}
      icsImportPreview={icsImportPreview}
      isSeriesOccurrenceDraft={Boolean(seriesEditContext && seriesEditContext.draftId === editingCustomEventId)}
      jumpToToday={jumpToToday}
      language={language}
      layerPrefs={layerPrefs}
      onDayPress={onDayPress}
      openEditorForEvent={openEditorForEvent}
      openFixedEventComposer={openFixedEventComposer}
      renderEventItem={renderEventItem}
      selectedDate={selectedDate}
      selectedDayAllDayEvents={selectedDayAllDayEvents}
      selectedDayTimelineBlocks={selectedDayTimelineBlocks}
      setActiveCollectionFilter={setActiveCollectionFilter}
      setAgendaQuery={setAgendaQuery}
      setEditingEventId={setEditingEventId}
      setIcsImportPreview={setIcsImportPreview}
      setSelectedDate={setSelectedDate}
      shiftPeriod={shiftPeriod}
      specialManagerEvents={specialManagerEvents}
      startEditSpecialEvent={startEditSpecialEvent}
      startNewSpecialEvent={startNewSpecialEvent}
      tx={tx}
      updateLayerPrefs={updateLayerPrefs}
    />
  );
}
