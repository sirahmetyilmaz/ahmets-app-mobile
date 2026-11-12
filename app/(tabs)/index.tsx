import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, RefreshControl, ScrollView, View, type LayoutChangeEvent } from 'react-native';

import { ChecklistSection } from '@/components/screens/home/ChecklistSection';
import { CountdownSection, type CountdownDraft } from '@/components/screens/home/CountdownSection';
import { DailyPicks, type DailyPickKind } from '@/components/screens/home/DailyPicks';
import { DailySummaryCard } from '@/components/screens/home/DailySummaryCard';
import { HomeTopBlock } from '@/components/screens/home/HomeTopBlock';
import { styles } from '@/components/screens/home/HomeScreenStyles';
import { homeColors } from '@/components/screens/home/homeTheme';
import { TodaySummary, type ChecklistDraft, type TodaySummaryHandle } from '@/components/screens/home/TodaySummary';
import { UpcomingEvents } from '@/components/screens/home/UpcomingEvents';
import { WeatherSection, getWeatherIconName, type WeatherSource } from '@/components/screens/home/WeatherSection';
import { cancelCountdownNotifications, reconcileCountdownNotifications, scheduleCountdownNotifications } from '@/components/screens/home/countdownNotifications';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { appendArchiveItems, createArchiveItem, loadArchiveItems, saveArchiveItems } from '@/utils/archive';
import { getEventOccurrenceSpansInWindow, getLocalDateString, normalizeCustomEvent } from '@/utils/calendar/dateUtils';
import { isCalendarCollectionId, type CustomEvent } from '@/utils/calendar/types';
import { haptic } from '@/utils/haptics';
import { getStorageItem, setStorageItem, setStorageJson } from '@/utils/storage';
import { fetchWithWorkerAuth, GOOGLE_CALENDAR_API_URL, isWorkerAuthRequiredError, WEATHER_API_URL as WORKER_WEATHER_API_URL } from '@/utils/workerApi';
import {
  GOAL_KEY, WEEKLY_CHECKLIST_KEY, CHECKLIST_EXPANDED_KEY, COUNTDOWNS_ARRAY_KEY,
  CUSTOM_EVENTS_KEY, FIXED_ANNUAL_EVENTS_KEY, HOME_USER_NAME_KEY, BIRTHDAY_KEY,
  CountdownItem, GoalItem, WeeklyChecklistItem, FixedAnnualEvent,
  UpcomingMonthlyEvent, TodaySpecialEvent, TodaySpecialEventKind, HomeUiPrefs, HomeCollapsibleSection, ChecklistScope,
  loadManagedSpecialEventsFromStorage, expandManagedSpecialEventsForYears,
  TURKISH_HOLIDAYS_CALENDAR_ID_INDEX, HourlyForecastItem,
  WeatherData, weatherCodeToDescription, weatherCodeToIcon,
  normalizeChecklistCategory, normalizeChecklistNote,
  normalizeGoalItem, parseStoredChecklist, sortChecklistByCompletion,
  toggleChecklistItemWithRestore, toggleChecklistItemTodayFocus, toggleChecklistItemDeferred, reorderChecklistItems, applyChecklistEdit,
  mergeGoalsIntoChecklist, isChecklistItemOverdue, isChecklistItemFocusedToday, isChecklistScope,
  parseFixedAnnualEvents, getAnnualDateKey, startOfDay, addDays, toDateKey,
  loadHomeUiPrefs, saveHomeUiPrefs,
} from '@/components/screens/home/HomeScreenModel';

type TranslateFn = (tr: string, en: string) => string;
type SectionName = 'today' | 'countdown' | 'weather';

// Shared with the web app (raw string value).
const WEATHER_CITY_KEY = '@HomeScreen:weatherCity';
// Device-local preference only (not synced): use GPS location or the saved city.
const WEATHER_SOURCE_KEY = '@HomeScreen:weatherSource';
const DEFAULT_WEATHER_CITY = 'Istanbul';
const UNKNOWN_CITY_LABEL = 'Bilinmeyen Şehir';
const WEATHER_STALE_MS = 15 * 60 * 1000;
const GOOGLE_CALENDAR_CACHE_MS = 60 * 60 * 1000;
const DEFAULT_OUTING_START = '16:00';
const DEFAULT_OUTING_END = '21:00';

// Ask for location permission at most once per app session (no repeated prompts/alerts).
let locationPermissionPromptedThisSession = false;

// Holiday calendar responses change rarely: cache them for an hour instead of refetching on every focus.
const googleCalendarCache = new Map<string, { at: number; items: any[] }>();
const fetchGoogleCalendarItems = async (url: string, force: boolean): Promise<any[] | null> => {
  const cached = googleCalendarCache.get(url);
  if (!force && cached && Date.now() - cached.at < GOOGLE_CALENDAR_CACHE_MS) return cached.items;
  const response = await fetchWithWorkerAuth(url);
  if (!response.ok) {
    console.error('Anasayfa Google Calendar API hatası:', response.status);
    return null;
  }
  const data = await response.json();
  const items = Array.isArray(data?.items) ? data.items : [];
  googleCalendarCache.set(url, { at: Date.now(), items });
  if (googleCalendarCache.size > 8) {
    const oldestKey = googleCalendarCache.keys().next().value;
    if (oldestKey !== undefined) googleCalendarCache.delete(oldestKey);
  }
  return items;
};

const parseStoredWeatherCity = (raw: string | null) => {
  if (!raw) return '';
  let value = raw;
  if (raw.startsWith('"')) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed === 'string') value = parsed;
    } catch {
      // keep raw value
    }
  }
  return value.trim();
};

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

type DeviceCoordsResult =
  | { coords: { latitude: number; longitude: number } }
  | { coords: null; reason: 'permission' | 'unavailable' };

const resolveDeviceCoords = async (userInitiated: boolean): Promise<DeviceCoordsResult> => {
  try {
    const existing = await Location.getForegroundPermissionsAsync();
    let status = existing.status;
    if (status !== 'granted' && existing.canAskAgain !== false && (userInitiated || !locationPermissionPromptedThisSession)) {
      locationPermissionPromptedThisSession = true;
      const requested = await Location.requestForegroundPermissionsAsync();
      status = requested.status;
    }
    if (status !== 'granted') return { coords: null, reason: 'permission' };
    const position = await Location.getCurrentPositionAsync({});
    return { coords: { latitude: position.coords.latitude, longitude: position.coords.longitude } };
  } catch (error) {
    console.warn('Konum alınamadı:', error);
    return { coords: null, reason: 'unavailable' };
  }
};

const getGreetingPeriod = (hour: number) => {
  if (hour >= 5 && hour < 10) return 0;
  if (hour >= 10 && hour < 14) return 1;
  if (hour >= 14 && hour < 18) return 2;
  if (hour >= 18 && hour < 24) return 3;
  return 4;
};

const getGreetingTexts = (period: number, tx: TranslateFn) => {
  if (period === 0) return { main: tx('Günaydın', 'Good morning'), sub: tx('Umarım günün harika geçer!', 'Hope your day goes great!') };
  if (period === 1) return { main: tx('Tünaydın', 'Good afternoon'), sub: tx('Enerjini yüksek tut, harika bir gün seni bekliyor.', 'Keep your energy high, a great day is ahead.') };
  if (period === 2) return { main: tx('İyi günler', 'Have a good day'), sub: tx('Umarım günün şu ana kadar keyifli geçmiştir.', 'Hope your day has been pleasant so far.') };
  if (period === 3) return { main: tx('İyi akşamlar', 'Good evening'), sub: tx('Günün yorgunluğunu atma zamanı.', 'Time to unwind from the day.') };
  return { main: tx('İyi geceler', 'Good night'), sub: tx('Tatlı rüyalar, yarın yeni bir gün.', 'Sweet dreams, tomorrow is a new day.') };
};

const parseBirthday = (raw: string | null): FixedAnnualEvent | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && typeof parsed.month === 'string' && typeof parsed.day === 'string' ? parsed as FixedAnnualEvent : null;
  } catch (e) {
    console.error('Doğum günü yüklenirken hata:', e);
    return null;
  }
};

const getArchiveDateKey = (date: Date) => {
  const time = new Date(date).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : undefined;
};

const removeArchiveItemsByIds = async (archiveIds: string[]) => {
  if (archiveIds.length === 0) return;
  try {
    const ids = new Set(archiveIds);
    const items = await loadArchiveItems();
    if (!items.some((item) => ids.has(item.id))) return;
    await saveArchiveItems(items.filter((item) => !ids.has(item.id)));
  } catch (error) {
    console.error('Arşiv kaydı geri alınamadı:', error);
  }
};

export default function HomeScreen() {
  const { tx, language } = useLanguage();
  const { user, isGuest, loading: authLoading } = useAuth();
  const { showSnackbar } = useSnackbar();
  const router = useRouter();
  const isFocused = useIsFocused();
  const hasSignedInUser = Boolean(user);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // --- "Today" (recomputed on focus, when the app becomes active and every minute, so it survives midnight) ---
  const [todayDateKey, setTodayDateKey] = useState(() => getLocalDateString());
  const refreshTodayDateKey = useCallback(() => setTodayDateKey(getLocalDateString()), []);
  useFocusEffect(useCallback(() => {
    refreshTodayDateKey();
  }, [refreshTodayDateKey]));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshTodayDateKey();
    });
    return () => subscription.remove();
  }, [refreshTodayDateKey]);

  const [userName, setUserName] = useState('Ahmet');
  const [greetingPeriod, setGreetingPeriod] = useState(() => getGreetingPeriod(new Date().getHours()));
  useEffect(() => {
    const tick = () => {
      // Both setters bail out when the value did not change, so this only re-renders on a real change.
      setGreetingPeriod(getGreetingPeriod(new Date().getHours()));
      refreshTodayDateKey();
    };
    tick();
    const timer = setInterval(tick, 60 * 1000);
    return () => clearInterval(timer);
  }, [refreshTodayDateKey]);

  // --- Device-local UI preferences ---
  const [uiPrefs, setUiPrefs] = useState<HomeUiPrefs>({});
  const uiPrefsRef = useRef<HomeUiPrefs>({});
  const uiPrefsLoadedRef = useRef(false);
  const uiPrefsDirtyRef = useRef(false);
  useEffect(() => {
    let active = true;
    void loadHomeUiPrefs().then((loaded) => {
      if (!active) return;
      const local = uiPrefsRef.current;
      const merged: HomeUiPrefs = {
        ...loaded,
        ...local,
        collapsed: { ...loaded.collapsed, ...local.collapsed },
        pickOffsets: { ...loaded.pickOffsets, ...local.pickOffsets },
      };
      uiPrefsRef.current = merged;
      uiPrefsLoadedRef.current = true;
      setUiPrefs(merged);
      if (uiPrefsDirtyRef.current) saveHomeUiPrefs(merged);
    });
    return () => {
      active = false;
    };
  }, []);
  const updateUiPrefs = useCallback((updater: (prev: HomeUiPrefs) => HomeUiPrefs) => {
    const next = updater(uiPrefsRef.current);
    uiPrefsRef.current = next;
    setUiPrefs(next);
    if (uiPrefsLoadedRef.current) saveHomeUiPrefs(next);
    else uiPrefsDirtyRef.current = true;
  }, []);
  const toggleCollapsed = useCallback((section: HomeCollapsibleSection) => {
    updateUiPrefs((prev) => ({
      ...prev,
      collapsed: { ...prev.collapsed, [section]: !(prev.collapsed?.[section] ?? true) },
    }));
  }, [updateUiPrefs]);
  const checklistScope: ChecklistScope = isChecklistScope(uiPrefs.checklistScope) ? uiPrefs.checklistScope : 'open';
  const historyCollapsed = uiPrefs.collapsed?.history ?? true;
  const expiredCollapsed = uiPrefs.collapsed?.expiredCountdowns ?? true;
  const plannerOpen = (uiPrefs.collapsed?.outingPlanner ?? true) === false;
  const outingStart = typeof uiPrefs.outingStart === 'string' ? uiPrefs.outingStart : DEFAULT_OUTING_START;
  const outingEnd = typeof uiPrefs.outingEnd === 'string' ? uiPrefs.outingEnd : DEFAULT_OUTING_END;

  const [birthdayRaw, setBirthdayRaw] = useState<string | null>(null);
  const birthday = useMemo(() => parseBirthday(birthdayRaw), [birthdayRaw]);
  const [goals, setGoals] = useState<GoalItem[]>([]); // Eski hedefler; yalnızca checklist'e taşımak için yüklenir
  const [weeklyChecklist, setWeeklyChecklist] = useState<WeeklyChecklistItem[]>([]);
  const [checklistLoaded, setChecklistLoaded] = useState(false);
  // Items ticked on this visit stay visible (struck through) in their lists until the tab is left.
  const [lingeringDone, setLingeringDone] = useState<Record<string, { focus: boolean; overdue: boolean }>>({});
  useFocusEffect(useCallback(() => () => setLingeringDone({}), []));
  const weeklyChecklistRef = useRef<WeeklyChecklistItem[]>([]);
  const [isChecklistExpanded, setIsChecklistExpanded] = useState(true);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [weatherSource, setWeatherSource] = useState<WeatherSource | null>(null);
  const [savedWeatherCity, setSavedWeatherCity] = useState(DEFAULT_WEATHER_CITY);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherUpdatedAt, setWeatherUpdatedAt] = useState<number | null>(null);
  const [weatherNotice, setWeatherNotice] = useState<string | null>(null);
  const [weatherAuthRequired, setWeatherAuthRequired] = useState(false);
  const weatherFetchIdRef = useRef(0);
  const weatherInFlightRef = useRef(false);
  const weatherUpdatedAtRef = useRef<number | null>(null);
  const weatherSourceRef = useRef<WeatherSource>('location');
  const [countdowns, setCountdowns] = useState<CountdownItem[]>([]);
  const countdownsRef = useRef<CountdownItem[]>([]);
  const [todaysSpecialEvents, setTodaysSpecialEvents] = useState<TodaySpecialEvent[]>([]);
  const [upcomingMonthlyEvents, setUpcomingMonthlyEvents] = useState<UpcomingMonthlyEvent[]>([]);
  const todayEventsRequestRef = useRef(0);
  const upcomingEventsRequestRef = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const [cloudReloadTick, setCloudReloadTick] = useState(0);
  useCloudDataReload([GOAL_KEY, WEEKLY_CHECKLIST_KEY, COUNTDOWNS_ARRAY_KEY], () => setCloudReloadTick((value) => value + 1));

  const scrollRef = useRef<ScrollView>(null);
  const todaySummaryRef = useRef<TodaySummaryHandle>(null);
  const sectionOffsetsRef = useRef<Record<SectionName, number>>({ today: 0, countdown: 0, weather: 0 });
  const handleSectionLayout = useCallback((section: SectionName) => (event: LayoutChangeEvent) => {
    sectionOffsetsRef.current[section] = event.nativeEvent.layout.y;
  }, []);
  const scrollToSection = useCallback((section: SectionName) => {
    scrollRef.current?.scrollTo({ y: Math.max(0, sectionOffsetsRef.current[section] - 8), animated: true });
  }, []);
  const onTodayLayout = useMemo(() => handleSectionLayout('today'), [handleSectionLayout]);
  const onCountdownLayout = useMemo(() => handleSectionLayout('countdown'), [handleSectionLayout]);
  const onWeatherLayout = useMemo(() => handleSectionLayout('weather'), [handleSectionLayout]);

  useFocusEffect(
    useCallback(() => {
      let isActive = true;
      const loadUserName = async () => {
        const storedName = await getStorageItem(HOME_USER_NAME_KEY);
        if (!isActive) return;
        setUserName(storedName || user?.displayName || 'Ahmet');
      };
      void loadUserName();
      return () => {
        isActive = false;
      };
    }, [user?.displayName]),
  );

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

  useEffect(() => {
    let active = true;
    const loadBirthday = async () => {
      try {
        const storedBirthday = await getStorageItem(BIRTHDAY_KEY);
        if (!active) return;
        // Only a changed value updates state (the events loaders depend on it).
        if (storedBirthday) setBirthdayRaw(storedBirthday);
      } catch (e) {
        console.error('Doğum günü yüklenirken hata:', e);
      }
    };
    void loadBirthday();
    return () => {
      active = false;
    };
  }, [isFocused]);

  // Bildirim işleyicisi app/_layout.tsx içinde kurulur; izin yalnızca geri sayım planlanırken istenir.

  useEffect(() => {
    weeklyChecklistRef.current = weeklyChecklist;
  }, [weeklyChecklist]);

  /** Single write path for the checklist: ref (for undo/handlers), state and storage stay in sync. */
  const commitChecklist = useCallback((next: WeeklyChecklistItem[]) => {
    weeklyChecklistRef.current = next;
    setWeeklyChecklist(next);
    void setStorageJson(WEEKLY_CHECKLIST_KEY, next);
  }, []);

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
  }, [isFocused, cloudReloadTick]); // Ekran odaklandığında veya buluttan yeni veri gelince hedefleri yeniden yükle

  useEffect(() => {
    let active = true;
    const loadWeeklyChecklist = async () => {
      const storedChecklistString = await getStorageItem(WEEKLY_CHECKLIST_KEY);
      if (!active) return;
      if (!storedChecklistString) {
        setChecklistLoaded(true);
        return;
      }
      const normalized = parseStoredChecklist(storedChecklistString);
      if (!normalized) {
        // Unreadable data: never let the goals migration overwrite it.
        console.error('Haftalık checklist yüklenirken hata: geçersiz veri');
        return;
      }
      weeklyChecklistRef.current = normalized;
      setWeeklyChecklist(normalized);
      setChecklistLoaded(true);
    };
    loadWeeklyChecklist();
    return () => {
      active = false;
    };
  }, [isFocused, cloudReloadTick]);

  useEffect(() => {
    // Wait until the stored checklist has loaded, or the merge would overwrite it with only the goals.
    if (goals.length === 0 || !checklistLoaded) return;
    const merged = sortChecklistByCompletion(mergeGoalsIntoChecklist(weeklyChecklistRef.current, goals));
    if (merged.length === weeklyChecklistRef.current.length) return;
    commitChecklist(merged);
    setGoals([]);
    void setStorageJson(GOAL_KEY, []);
  }, [checklistLoaded, commitChecklist, goals, weeklyChecklist]);

  // --- Checklist actions ---
  const handleSubmitChecklistItem = useCallback((draft: ChecklistDraft, editingId: string | null) => {
    const text = draft.text.trim();
    if (!text) return false;
    const current = weeklyChecklistRef.current;
    const note = normalizeChecklistNote(draft.note);
    const category = normalizeChecklistCategory(draft.category);
    const editingExists = Boolean(editingId) && current.some((item) => item.id === editingId);
    const updated = sortChecklistByCompletion(editingExists
      ? current.map((item) => (
        item.id === editingId
          // Same rules as the web app: unchanged duration/deadline/override stay exactly as they were.
          ? applyChecklistEdit(item, { text, category, note, durationMinutes: draft.durationMinutes, focusToday: draft.focusToday })
          : item
      ))
      // New item (or the edited item disappeared meanwhile, e.g. deleted on another device): keep the text as a new item.
      : [{
        id: `checklist-${Date.now()}`,
        text,
        done: false,
        category,
        note,
        focusToday: draft.focusToday,
        durationMinutes: draft.durationMinutes ?? null,
        createdAt: Date.now(),
      }, ...current]);
    commitChecklist(updated);
    haptic('light');
    return true;
  }, [commitChecklist]);

  /** Remembers which list a just-ticked item was in, so it stays there struck through (UI only, never stored). */
  const markLingering = useCallback((target: WeeklyChecklistItem) => {
    setLingeringDone((prev) => {
      const next = { ...prev };
      if (target.done) delete next[target.id];
      else next[target.id] = { focus: isChecklistItemFocusedToday(target), overdue: isChecklistItemOverdue(target) };
      return next;
    });
  }, []);

  const handleToggleChecklistItem = useCallback((id: string) => {
    const current = weeklyChecklistRef.current;
    const target = current.find((item) => item.id === id);
    if (!target) return;
    haptic(target.done ? 'light' : 'success');
    markLingering(target);
    commitChecklist(toggleChecklistItemWithRestore(current, id));
  }, [commitChecklist, markLingering]);

  const handleSwipeCompleteChecklistItem = useCallback((id: string) => {
    const current = weeklyChecklistRef.current;
    const target = current.find((item) => item.id === id);
    if (!target || target.done) return;
    haptic('success');
    markLingering(target);
    commitChecklist(toggleChecklistItemWithRestore(current, id));
    showSnackbar({
      message: tx(`"${target.text}" tamamlandı.`, `"${target.text}" completed.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          if (!isMountedRef.current) return;
          const latest = weeklyChecklistRef.current;
          if (!latest.find((item) => item.id === id)?.done) return;
          commitChecklist(toggleChecklistItemWithRestore(latest, id));
        },
      },
    });
  }, [commitChecklist, markLingering, showSnackbar, tx]);

  const restoreChecklistEntries = useCallback(async (entries: { item: WeeklyChecklistItem; index: number }[], archiveIds: string[]) => {
    // While mounted the ref is the newest truth; once the screen is gone, restore against what is stored.
    const base = isMountedRef.current
      ? weeklyChecklistRef.current
      : parseStoredChecklist(await getStorageItem(WEEKLY_CHECKLIST_KEY));
    if (!base) return;
    const missing = entries
      .filter((entry) => !base.some((item) => item.id === entry.item.id))
      .sort((left, right) => left.index - right.index);
    if (missing.length === 0) return;
    const restored = [...base];
    missing.forEach(({ item, index }) => restored.splice(Math.min(index, restored.length), 0, item));
    const sorted = sortChecklistByCompletion(restored);
    if (isMountedRef.current) commitChecklist(sorted);
    else await setStorageJson(WEEKLY_CHECKLIST_KEY, sorted);
    await removeArchiveItemsByIds(archiveIds);
  }, [commitChecklist]);

  const handleDeleteChecklistItem = useCallback(async (id: string) => {
    const current = weeklyChecklistRef.current;
    const originalIndex = current.findIndex((item) => item.id === id);
    if (originalIndex < 0) return;
    const targetItem = current[originalIndex];
    haptic('warning');
    commitChecklist(current.filter((item) => item.id !== id));
    todaySummaryRef.current?.cancelEditIfMatches(id);
    const archiveItem = createArchiveItem({
      source: 'checklist',
      reason: targetItem.done ? 'completed' : 'deleted',
      title: targetItem.text,
      originalId: targetItem.id,
      payload: targetItem,
    });
    try {
      await appendArchiveItems(archiveItem);
    } catch (error) {
      console.error('Checklist maddesi arşivlenemedi:', error);
    }
    showSnackbar({
      message: tx('Checklist maddesi silindi.', 'Checklist item deleted.'),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          void restoreChecklistEntries([{ item: targetItem, index: originalIndex }], [archiveItem.id]);
        },
      },
    });
  }, [commitChecklist, restoreChecklistEntries, showSnackbar, tx]);

  const handleArchiveCompletedChecklist = useCallback(async () => {
    const current = weeklyChecklistRef.current;
    const entries = current.map((item, index) => ({ item, index })).filter((entry) => entry.item.done);
    if (entries.length === 0) return;
    const archiveItems = entries.map(({ item }) => createArchiveItem({
      source: 'checklist',
      reason: 'completed',
      title: item.text,
      originalId: item.id,
      payload: item,
    }));
    commitChecklist(current.filter((item) => !item.done));
    try {
      await appendArchiveItems(...archiveItems);
    } catch (error) {
      console.error('Tamamlanan maddeler arşivlenemedi:', error);
    }
    showSnackbar({
      message: tx(`${entries.length} tamamlanan madde arşivlendi.`, `${entries.length} completed items archived.`),
      tone: 'success',
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          void restoreChecklistEntries(entries, archiveItems.map((item) => item.id));
        },
      },
    });
  }, [commitChecklist, restoreChecklistEntries, showSnackbar, tx]);

  const handleEditChecklistItem = useCallback((item: WeeklyChecklistItem) => {
    todaySummaryRef.current?.startEdit(item);
    scrollToSection('today');
  }, [scrollToSection]);

  const handleToggleChecklistTodayFocus = useCallback((id: string) => {
    haptic('light');
    commitChecklist(weeklyChecklistRef.current.map((item) => (item.id === id ? toggleChecklistItemTodayFocus(item) : item)));
  }, [commitChecklist]);

  const handleDeferChecklistItem = useCallback((id: string) => {
    haptic('light');
    commitChecklist(weeklyChecklistRef.current.map((item) => (item.id === id ? toggleChecklistItemDeferred(item) : item)));
  }, [commitChecklist]);

  const handleMoveChecklistItem = useCallback((id: string, neighborId: string) => {
    const current = weeklyChecklistRef.current;
    const moving = current.find((item) => item.id === id);
    const neighbor = current.find((item) => item.id === neighborId);
    // Never swap across the open/done boundary.
    if (!moving || !neighbor || moving.done || neighbor.done) return;
    haptic('light');
    commitChecklist(reorderChecklistItems(current, id, neighborId));
  }, [commitChecklist]);

  const handleDeleteChecklistCategory = useCallback((category: string) => {
    const normalized = normalizeChecklistCategory(category);
    if (!normalized) return;
    const previousCategoryById = new Map<string, string | undefined>();
    const updated = weeklyChecklistRef.current.map((item) => {
      if (normalizeChecklistCategory(item.category) !== normalized) return item;
      previousCategoryById.set(item.id, item.category);
      return { ...item, category: '' };
    });
    if (previousCategoryById.size === 0) return;
    haptic('warning');
    commitChecklist(updated);
    showSnackbar({
      message: tx(`"${normalized}" kategorisi kaldırıldı.`, `Category "${normalized}" removed.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          if (!isMountedRef.current) return;
          const current = weeklyChecklistRef.current;
          let changed = false;
          const restored = current.map((item) => {
            // Only restore items that are still uncategorized (don't override a newer choice).
            if (!previousCategoryById.has(item.id) || normalizeChecklistCategory(item.category)) return item;
            changed = true;
            return { ...item, category: previousCategoryById.get(item.id) };
          });
          if (!changed) return;
          commitChecklist(restored);
        },
      },
    });
  }, [commitChecklist, showSnackbar, tx]);

  const handleDeleteChecklistItemPress = useCallback((id: string) => {
    void handleDeleteChecklistItem(id);
  }, [handleDeleteChecklistItem]);
  const handleArchiveCompletedPress = useCallback(() => {
    void handleArchiveCompletedChecklist();
  }, [handleArchiveCompletedChecklist]);

  const handleChecklistExpandedToggle = useCallback(() => {
    const nextValue = !isChecklistExpanded;
    setIsChecklistExpanded(nextValue);
    void setStorageJson(CHECKLIST_EXPANDED_KEY, nextValue);
  }, [isChecklistExpanded]);

  const handleChecklistScopeChange = useCallback((scope: ChecklistScope) => {
    updateUiPrefs((prev) => ({ ...prev, checklistScope: scope }));
  }, [updateUiPrefs]);
  const handleToggleHistory = useCallback(() => toggleCollapsed('history'), [toggleCollapsed]);
  const handleToggleExpiredCountdowns = useCallback(() => toggleCollapsed('expiredCountdowns'), [toggleCollapsed]);
  const handleTogglePlanner = useCallback(() => toggleCollapsed('outingPlanner'), [toggleCollapsed]);
  const handleChangeOuting = useCallback((start: string, end: string) => {
    updateUiPrefs((prev) => ({ ...prev, outingStart: start, outingEnd: end }));
  }, [updateUiPrefs]);

  // --- Weather ---
  useEffect(() => {
    let active = true;
    const loadWeatherPreferences = async () => {
      let storedSource: string | null = null;
      try {
        storedSource = await AsyncStorage.getItem(WEATHER_SOURCE_KEY);
      } catch {
        // device-local preference; default to location
      }
      let storedCity = '';
      try {
        storedCity = parseStoredWeatherCity(await getStorageItem(WEATHER_CITY_KEY));
      } catch {
        // ignore; default city below
      }
      if (!active) return;
      const source: WeatherSource = storedSource === 'city' ? 'city' : 'location';
      weatherSourceRef.current = source;
      setSavedWeatherCity(storedCity || DEFAULT_WEATHER_CITY);
      setWeatherSource(source);
    };
    void loadWeatherPreferences();
    return () => {
      active = false;
    };
  }, []);

  const loadWeather = useCallback(async (source: WeatherSource, userInitiated = false) => {
    if (authLoading) return;
    const fetchId = weatherFetchIdRef.current + 1;
    weatherFetchIdRef.current = fetchId;
    const isLatestFetch = () => weatherFetchIdRef.current === fetchId;
    // Any newer call supersedes an older in-flight request.
    weatherInFlightRef.current = false;
    setWeatherLoading(false);
    if (!WORKER_WEATHER_API_URL) {
      setWeatherAuthRequired(false);
      setLocationError(tx('Hava durumu servisi bu sürümde tanımlı değil.', 'The weather service is not configured in this build.'));
      return;
    }
    if (!hasSignedInUser || isGuest) {
      setWeatherAuthRequired(true);
      setLocationError(null);
      setWeatherNotice(null);
      setWeather(null);
      return;
    }
    setWeatherAuthRequired(false);
    setWeatherLoading(true);
    weatherInFlightRef.current = true;
    try {
      let cityName = UNKNOWN_CITY_LABEL;
      let notice: string | null = null;
      const params = new URLSearchParams();
      const locationResult = source === 'location' ? await resolveDeviceCoords(userInitiated) : null;
      if (locationResult?.coords) {
        const { latitude, longitude } = locationResult.coords;
        let districtName = "";
        let neighborhoodName = "";
        try {
            const reverseGeocode = await Location.reverseGeocodeAsync({ latitude, longitude });
            if (reverseGeocode.length > 0) {
                const address = reverseGeocode[0] as any;
                cityName = address.city || address.subregion || address.district || address.region || UNKNOWN_CITY_LABEL;
                districtName = address.district || address.subregion || '';
                neighborhoodName = address.name || address.street || '';
            }
        } catch (e) {
            console.warn("Reverse geocoding failed:", e);
        }
        params.set('lat', String(latitude));
        params.set('lon', String(longitude));
        params.set('city', cityName);
        if (districtName) params.set('district', districtName);
        if (neighborhoodName) params.set('neighborhood', neighborhoodName);
      } else {
        // Manuel şehir (web ile aynı anahtar) veya konum izni yoksa yedek şehir.
        let storedCity = '';
        try {
          storedCity = parseStoredWeatherCity(await getStorageItem(WEATHER_CITY_KEY));
        } catch {
          // fall back to default city
        }
        cityName = storedCity || DEFAULT_WEATHER_CITY;
        params.set('city', cityName);
        if (locationResult && !locationResult.coords) {
          notice = locationResult.reason === 'permission'
            ? tx(`Konum izni yok; ${cityName} için gösteriliyor.`, `No location permission; showing ${cityName}.`)
            : tx(`Konum alınamadı; ${cityName} için gösteriliyor.`, `Could not get your location; showing ${cityName}.`);
        }
      }

      let data: any;
      {
          const response = await fetchWithWorkerAuth(`${WORKER_WEATHER_API_URL}?${params.toString()}`);
          const payload = await response.json().catch(() => null);
          if (!response.ok || !payload?.weatherPayload || !payload?.openMeteoPayload) {
            throw new Error(String(payload?.message || tx('Hava durumu verisi alınamadı.', 'Weather data could not be loaded.')));
          }
          if (!locationResult?.coords && typeof payload?.cityName === 'string' && payload.cityName.trim()) {
            cityName = payload.cityName.trim();
          }
          const weatherPayload = payload.weatherPayload;
          const openMeteoPayload = payload.openMeteoPayload;
          const openMeteoCurrent = openMeteoPayload?.current && typeof openMeteoPayload.current === 'object' ? openMeteoPayload.current : null;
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
          // Prefer Open-Meteo "current" values when the Worker provides them (wind is km/h there).
          const legacyWeatherList = Array.isArray(weatherPayload?.weather) ? weatherPayload.weather : [];
          const legacyIcon = String(legacyWeatherList[0]?.icon || '');
          const currentCode = isFiniteNumber(openMeteoCurrent?.weather_code) ? openMeteoCurrent.weather_code : null;
          const currentWeatherList = currentCode !== null
            ? [{
              description: weatherCodeToDescription(currentCode),
              icon: legacyIcon.endsWith('n') ? weatherCodeToIcon(currentCode).replace(/d$/, 'n') : weatherCodeToIcon(currentCode),
            }]
            : legacyWeatherList;
          data = {
            current: {
              temp: isFiniteNumber(openMeteoCurrent?.temperature_2m) ? openMeteoCurrent.temperature_2m : Number(weatherPayload?.main?.temp || 0),
              feels_like: isFiniteNumber(openMeteoCurrent?.apparent_temperature) ? openMeteoCurrent.apparent_temperature : Number(weatherPayload?.main?.feels_like || 0),
              wind_speed: isFiniteNumber(openMeteoCurrent?.wind_speed_10m) ? openMeteoCurrent.wind_speed_10m / 3.6 : Number(weatherPayload?.wind?.speed || 0),
              humidity: isFiniteNumber(openMeteoCurrent?.relative_humidity_2m) ? openMeteoCurrent.relative_humidity_2m : Number(weatherPayload?.main?.humidity || 0),
              pop: isFiniteNumber(openMeteoCurrent?.precipitation_probability) ? openMeteoCurrent.precipitation_probability / 100 : null,
              weather: currentWeatherList,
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
        }

        if (data && data.current && data.hourly) { // One Call API yanıt yapısını kontrol et
          const current = data.current;
          const currentWeatherData = {
            temp: `${Math.round(current.temp)}°C`,
            description: String(current.weather?.[0]?.description || ''),
            icon: String(current.weather?.[0]?.icon || ''),
            feelsLike: Number(current.feels_like || current.temp || 0),
            windSpeed: Number(current.wind_speed || 0),
            humidity: Number(current.humidity || 0),
            rainProbability: isFiniteNumber(current.pop) ? current.pop : Number(data.hourly?.[0]?.pop || 0),
          };

          const hourlyData: HourlyForecastItem[] = data.hourly
            .slice(0, 24) // Sonraki 24 saatlik tahmin
            .map((item: any) => {
              const itemDate = new Date(item.dt * 1000);
              return {
                dt: item.dt,
                time: `${String(itemDate.getHours()).padStart(2, '0')}:${String(itemDate.getMinutes()).padStart(2, '0')}`,
                temp: `${Math.round(item.temp)}°C`,
                description: item.weather[0].description,
                icon: item.weather[0].icon,
                feelsLike: Number(item.feels_like || item.temp || 0),
                windSpeed: Number(item.wind_speed || 0),
                humidity: Number(item.humidity || 0),
                rainProbability: Number(item.pop || 0),
              };
            });
          if (!isLatestFetch()) return;
          const displayCity = cityName === UNKNOWN_CITY_LABEL ? tx(UNKNOWN_CITY_LABEL, 'Unknown city') : cityName;
          setWeather({ city: displayCity, current: currentWeatherData, hourly: hourlyData });
          setLocationError(null);
          setWeatherNotice(notice);
          const fetchedAt = Date.now();
          weatherUpdatedAtRef.current = fetchedAt;
          setWeatherUpdatedAt(fetchedAt);
        } else {
          // Beklenmedik bir yanıt yapısı gelirse buraya düşer.
          console.error("Beklenmedik hava durumu yanıt yapısı:", data);
          throw new Error(tx('Hava durumu tahmin verisi beklenen biçimde alınamadı.', 'Weather forecast data was not in the expected format.'));
        }
    } catch (error: any) {
      if (!isLatestFetch()) return;
      if (isWorkerAuthRequiredError(error)) {
        setWeatherAuthRequired(true);
        setLocationError(null);
        setWeatherNotice(null);
        setWeather(null);
        return;
      }
      console.error("Hava durumu hatası:", error);
      const rawMessage = String(error?.message || '');
      if (rawMessage.toLowerCase().includes('network request failed') || rawMessage.toLowerCase().includes('failed to fetch')) {
        setLocationError(tx('İnternet bağlantısı yok. Hava durumu bilgisi alınamadı.', 'No internet connection. Weather could not be loaded.'));
      } else {
        setLocationError(rawMessage || tx('Hava durumu bilgisi alınırken bir hata oluştu.', 'An error occurred while loading the weather.'));
      }
      // Önceki başarılı veri varsa ekranda kalır; "Son güncelleme" saati eskiliğini gösterir.
    } finally {
      if (isLatestFetch()) {
        weatherInFlightRef.current = false;
        setWeatherLoading(false);
      }
    }
  }, [authLoading, hasSignedInUser, isGuest, tx]);

  const loadWeatherRef = useRef(loadWeather);
  useEffect(() => {
    loadWeatherRef.current = loadWeather;
  }, [loadWeather]);

  // İlk yükleme ve oturum/dil değişiminde yenile (konum izni oturum başına en fazla bir kez sorulur).
  const isWeatherSourceReady = weatherSource !== null;
  useEffect(() => {
    if (!isWeatherSourceReady) return;
    void loadWeather(weatherSourceRef.current);
  }, [isWeatherSourceReady, language, loadWeather]);

  const refreshWeatherIfStale = useCallback(() => {
    if (weatherInFlightRef.current) return;
    const lastFetchedAt = weatherUpdatedAtRef.current;
    if (lastFetchedAt && Date.now() - lastFetchedAt < WEATHER_STALE_MS) return;
    void loadWeatherRef.current(weatherSourceRef.current);
  }, []);

  useEffect(() => {
    if (!isWeatherSourceReady) return undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshWeatherIfStale();
    });
    return () => subscription.remove();
  }, [isWeatherSourceReady, refreshWeatherIfStale]);

  useEffect(() => {
    if (isFocused && isWeatherSourceReady && weatherUpdatedAtRef.current) refreshWeatherIfStale();
  }, [isFocused, isWeatherSourceReady, refreshWeatherIfStale]);

  const persistWeatherSource = useCallback((source: WeatherSource) => {
    weatherSourceRef.current = source;
    setWeatherSource(source);
    AsyncStorage.setItem(WEATHER_SOURCE_KEY, source).catch(() => undefined);
  }, []);

  const handleUseDeviceLocationForWeather = useCallback(() => {
    persistWeatherSource('location');
    void loadWeather('location', true);
  }, [loadWeather, persistWeatherSource]);

  const handleSaveWeatherCity = useCallback(async (cityInput: string) => {
    const city = cityInput.trim();
    if (!city) return;
    try {
      await setStorageItem(WEATHER_CITY_KEY, city);
    } catch (error) {
      console.error('Hava durumu şehri kaydedilemedi:', error);
    }
    setSavedWeatherCity(city);
    persistWeatherSource('city');
    void loadWeather('city');
  }, [loadWeather, persistWeatherSource]);

  const handleSaveWeatherCityPress = useCallback((city: string) => {
    void handleSaveWeatherCity(city);
  }, [handleSaveWeatherCity]);

  const handleRefreshWeather = useCallback(() => {
    if (weatherSource) void loadWeather(weatherSource);
  }, [loadWeather, weatherSource]);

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

  const outfitSuggestion = useMemo(() => {
    const current = weather?.current;
    if (!current) return null;
    return getOutfitSuggestion(current.temp, current.description, current.feelsLike, current.windSpeed, current.humidity, current.rainProbability);
  }, [getOutfitSuggestion, weather]);

  // --- Countdowns ---
  const commitCountdowns = useCallback((next: CountdownItem[]) => {
    countdownsRef.current = next;
    setCountdowns(next);
    void setStorageJson(COUNTDOWNS_ARRAY_KEY, next);
  }, []);

  const showNotificationHintOnce = useCallback(() => {
    if (!uiPrefsLoadedRef.current || uiPrefsRef.current.notificationHintShown) return;
    updateUiPrefs((prev) => ({ ...prev, notificationHintShown: true }));
    showSnackbar({
      message: tx(
        'Bildirim izni kapalı; geri sayım hatırlatmaları gönderilemiyor. İzni sistem ayarlarından açabilirsin.',
        'Notifications are off, so countdown reminders cannot be sent. You can enable them in system settings.',
      ),
      durationMs: 6500,
    });
  }, [showSnackbar, tx, updateUiPrefs]);

  const txRef = useRef(tx);
  useEffect(() => {
    txRef.current = tx;
  }, [tx]);

  useEffect(() => {
    if (!isFocused) return undefined;
    let active = true;
    const loadCountdowns = async () => {
      const storedCountdownsString = await getStorageItem(COUNTDOWNS_ARRAY_KEY);
      if (!active || !storedCountdownsString) return;
      try {
        const parsed = JSON.parse(storedCountdownsString);
        if (!Array.isArray(parsed)) return;
        const storedCountdowns: CountdownItem[] = parsed.map((cd: any) => ({
          ...cd, targetDate: new Date(cd.targetDate),
        }));
        countdownsRef.current = storedCountdowns;
        setCountdowns(storedCountdowns);
      } catch (error) {
        console.error('Geri sayımlar yüklenirken hata:', error);
        return;
      }
      // Bring scheduled reminders in line with the (possibly cloud-updated) list.
      const result = await reconcileCountdownNotifications(() => countdownsRef.current, txRef.current).catch((error) => {
        console.warn('Geri sayım bildirimleri eşitlenemedi:', error);
        return { permissionDenied: false };
      });
      if (active && result.permissionDenied) showNotificationHintOnce();
    };
    void loadCountdowns();
    return () => {
      active = false;
    };
  }, [cloudReloadTick, isFocused, showNotificationHintOnce]);

  const handleSaveCountdown = useCallback(async (draft: CountdownDraft) => {
    const targetDate = new Date(draft.targetDate.valueOf());
    if (Number.isNaN(targetDate.getTime())) {
      Alert.alert(tx("Hata", "Error"), tx("Lütfen geçerli bir tarih ve saat girin.", "Please enter a valid date and time."));
      return false;
    }
    if (targetDate.getTime() <= Date.now()) {
      Alert.alert(tx("Hata", "Error"), tx("Geçmiş bir tarih için geri sayım ayarlanamaz.", "Cannot set a countdown for a past date."));
      return false;
    }
    const current = countdownsRef.current;
    const existing = draft.id ? current.find((countdown) => countdown.id === draft.id) : undefined;
    const saved: CountdownItem = existing
      ? { ...existing, title: draft.title, targetDate }
      : { id: Date.now().toString(), title: draft.title, targetDate };
    commitCountdowns(existing
      ? current.map((countdown) => (countdown.id === saved.id ? saved : countdown))
      : [...current, saved]);
    haptic('light');
    // Permission is only requested here, when a reminder is really scheduled.
    const status = await scheduleCountdownNotifications(saved, tx, { replaceExisting: Boolean(existing) });
    if (status === 'denied') showNotificationHintOnce();
    return true;
  }, [commitCountdowns, showNotificationHintOnce, tx]);

  const removeCountdown = useCallback(async (id: string, reason: 'deleted' | 'expired') => {
    const current = countdownsRef.current;
    const originalIndex = current.findIndex((countdown) => countdown.id === id);
    if (originalIndex < 0) return;
    const target = current[originalIndex];
    haptic('warning');
    commitCountdowns(current.filter((countdown) => countdown.id !== id));
    void cancelCountdownNotifications(id);
    const archiveItem = createArchiveItem({
      source: 'countdown',
      reason,
      title: target.title,
      originalId: target.id,
      date: getArchiveDateKey(target.targetDate),
      payload: target,
    });
    try {
      await appendArchiveItems(archiveItem);
    } catch (error) {
      console.error('Geri sayım arşivlenemedi:', error);
    }
    showSnackbar({
      message: reason === 'expired'
        ? tx('Geri sayım arşivlendi.', 'Countdown archived.')
        : tx('Geri sayım silindi.', 'Countdown deleted.'),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          void (async () => {
            let storedBase: CountdownItem[] | null = null;
            if (!isMountedRef.current) {
              try {
                const parsed = JSON.parse((await getStorageItem(COUNTDOWNS_ARRAY_KEY)) || '[]');
                storedBase = Array.isArray(parsed) ? parsed.map((cd: any) => ({ ...cd, targetDate: new Date(cd.targetDate) })) : null;
              } catch {
                storedBase = null;
              }
            }
            const base = isMountedRef.current ? countdownsRef.current : storedBase;
            if (!base) return;
            if (base.some((countdown) => countdown.id === target.id)) return;
            const restored = [...base];
            restored.splice(Math.min(originalIndex, restored.length), 0, target);
            if (isMountedRef.current) commitCountdowns(restored);
            else await setStorageJson(COUNTDOWNS_ARRAY_KEY, restored);
            await removeArchiveItemsByIds([archiveItem.id]);
            await scheduleCountdownNotifications(target, txRef.current);
          })();
        },
      },
    });
  }, [commitCountdowns, showSnackbar, tx]);

  const handleDeleteCountdown = useCallback((id: string) => { void removeCountdown(id, 'deleted'); }, [removeCountdown]);
  const handleArchiveCountdown = useCallback((id: string) => { void removeCountdown(id, 'expired'); }, [removeCountdown]);

  // --- Events ---
  const loadTodaysEvents = useCallback(async (force = false) => {
    const requestId = todayEventsRequestRef.current + 1;
    todayEventsRequestRef.current = requestId;
    const today = new Date();
    const todayYYYYMMDD = toDateKey(today);
    const specialEvents: TodaySpecialEvent[] = [];
    const publish = () => {
      if (todayEventsRequestRef.current !== requestId) return;
      setTodaysSpecialEvents(Array.from(new Map(specialEvents.map((event) => [`${event.date}-${event.title}`, event])).values()));
    };
    try {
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
              title: event.title || tx('Başlıksız', 'Untitled'),
              kind: 'custom',
            });
          });
        }
      } catch (error) {
        console.error('Anasayfa: kişisel etkinlikler okunamadı:', error);
      }

      if (birthday && getAnnualDateKey(today.getFullYear(), birthday.month, birthday.day) === todayYYYYMMDD) {
        specialEvents.push({ id: `birthday-${birthday.id}`, date: todayYYYYMMDD, title: birthday.title, kind: 'myBirthday' });
      }

      // Sabit yıllık günler (doğum günleri vb.)
      parseFixedAnnualEvents(await getStorageItem(FIXED_ANNUAL_EVENTS_KEY)).forEach((event) => {
        if (getAnnualDateKey(today.getFullYear(), event.month, event.day) !== todayYYYYMMDD) return;
        const kind: TodaySpecialEventKind = event.type === 'myBirthday' ? 'myBirthday' : event.type === 'birthday' ? 'birthday' : 'annual';
        specialEvents.push({ id: `fixed-${event.id}`, date: todayYYYYMMDD, title: event.title, kind });
      });

      const managedSpecialEvents = await loadManagedSpecialEventsFromStorage();
      expandManagedSpecialEventsForYears(managedSpecialEvents, [today.getFullYear()])
        .filter((event) => event.date <= todayYYYYMMDD && (event.endDate || event.date) >= todayYYYYMMDD)
        .forEach((event) => {
          specialEvents.push({ id: `builtin-${event.id}`, date: event.date, title: event.title, kind: 'special' });
        });

      if (GOOGLE_CALENDAR_API_URL) {
        if (authLoading || !user || isGuest) {
          publish();
          return;
        }
        const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0).toISOString();
        const todayEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999).toISOString();
        const url = `${GOOGLE_CALENDAR_API_URL}?calendarId=${encodeURIComponent(TURKISH_HOLIDAYS_CALENDAR_ID_INDEX)}&timeMin=${encodeURIComponent(todayStart)}&timeMax=${encodeURIComponent(todayEnd)}`;
        try {
          const items = await fetchGoogleCalendarItems(url, force);
          if (items) {
            const todayDateObj = new Date(todayYYYYMMDD);
            items.forEach((event: any) => {
              const eventStartDate = event?.start?.date;
              const eventEndDate = event?.end?.date;
              if (event?.summary && eventStartDate) {
                if (eventEndDate && new Date(eventEndDate) <= todayDateObj) { return; }
                specialEvents.push({ id: `google-${eventStartDate}-${String(event.summary)}`, date: eventStartDate, title: event.summary, kind: 'google' });
              }
            });
          }
        } catch (apiError) { console.error('Anasayfa Google Calendar tatilleri çekilirken hata:', apiError); }
      } else { console.warn("Anasayfa: Google Calendar Worker adresi tanımlı değil."); }
    } catch (e) { console.error("Anasayfa için özel etkinlikler yüklenirken hata:", e); }
    publish();
    // todayDateKey: reload when the day changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, birthday, isGuest, language, tx, user, todayDateKey]);

  const loadUpcomingMonthlyEvents = useCallback(async (force = false) => {
    const requestId = upcomingEventsRequestRef.current + 1;
    upcomingEventsRequestRef.current = requestId;
    const today = startOfDay(new Date());
    const year = today.getFullYear();
    const todayStr = toDateKey(today);
    const tomorrowStr = toDateKey(addDays(today, 1));
    const rangeEndDate = addDays(today, 30);
    const rangeEndStr = toDateKey(rangeEndDate);
    const nextEvents: UpcomingMonthlyEvent[] = [];
    // "Upcoming" is strictly after today; today's items are shown in the "Bugün" card.
    const isInRange = (date: string | null | undefined): date is string => Boolean(date) && (date as string) > todayStr && (date as string) <= rangeEndStr;
    const publish = () => {
      if (upcomingEventsRequestRef.current !== requestId) return;
      const uniqueSorted = Array.from(
        new Map(
          nextEvents
            .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
            .map((event) => [event.id, event])
        ).values()
      );
      setUpcomingMonthlyEvents(uniqueSorted);
    };

    try {
      try {
        const storedCustomEventsString = await getStorageItem(CUSTOM_EVENTS_KEY);
        if (storedCustomEventsString) {
          const normalizedCustomEvents: CustomEvent[] = JSON.parse(storedCustomEventsString).map(normalizeCustomEvent);
          normalizedCustomEvents.forEach((event) => {
            const nextDate = event.recurrence?.json
              ? getEventOccurrenceSpansInWindow(event, tomorrowStr, rangeEndStr, 120).find((span) => span.start > todayStr)?.start
              : event.date;
            if (!isInRange(nextDate)) return;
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
      } catch (error) {
        console.error('Yaklaşan kişisel etkinlikler okunamadı:', error);
      }

      // Sabit yıllık günler ve doğum günü: yıl sonunu aşan 30 günlük pencere için bu yıl ve gelecek yıl.
      parseFixedAnnualEvents(await getStorageItem(FIXED_ANNUAL_EVENTS_KEY)).forEach((event) => {
        [year, year + 1].forEach((candidateYear) => {
          const eventDate = getAnnualDateKey(candidateYear, event.month, event.day);
          if (!isInRange(eventDate)) return;
          nextEvents.push({ id: `fixed-${event.id}`, date: eventDate, title: event.title, source: 'Kişisel' });
        });
      });

      if (birthday) {
        [year, year + 1].forEach((candidateYear) => {
          const birthdayDate = getAnnualDateKey(candidateYear, birthday.month, birthday.day);
          if (!isInRange(birthdayDate)) return;
          nextEvents.push({ id: `birthday-${birthday.id}`, date: birthdayDate, title: birthday.title, source: 'Kişisel' });
        });
      }

      const managedSpecialEvents = await loadManagedSpecialEventsFromStorage();
      expandManagedSpecialEventsForYears(managedSpecialEvents, [year, year + 1])
        .filter((event) => isInRange(event.date))
        .forEach((event) => {
          nextEvents.push({
            id: `builtin-${event.id}`,
            date: event.date,
            endDate: event.endDate,
            title: event.title,
            source: event.source,
          });
        });

      if (GOOGLE_CALENDAR_API_URL) {
        if (authLoading || !user || isGuest) {
          publish();
          return;
        }
        const rangeStart = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
        const rangeEnd = new Date(rangeEndDate.getFullYear(), rangeEndDate.getMonth(), rangeEndDate.getDate(), 23, 59, 59, 999);
        const monthUrl = `${GOOGLE_CALENDAR_API_URL}?calendarId=${encodeURIComponent(TURKISH_HOLIDAYS_CALENDAR_ID_INDEX)}&timeMin=${encodeURIComponent(rangeStart.toISOString())}&timeMax=${encodeURIComponent(rangeEnd.toISOString())}`;
        try {
          const items = await fetchGoogleCalendarItems(monthUrl, force);
          (items || []).forEach((event: any) => {
            const startDate = typeof event?.start?.date === 'string'
              ? event.start.date
              : typeof event?.start?.dateTime === 'string'
                ? event.start.dateTime.substring(0, 10)
                : null;
            if (!startDate || !event?.summary) return;
            if (isInRange(startDate)) {
              nextEvents.push({
                id: `google-${startDate}-${String(event.summary)}`,
                date: startDate,
                title: String(event.summary),
                source: 'Google',
              });
            }
          });
        } catch (apiError) {
          console.error('Bu ay Google özel günleri çekilirken hata:', apiError);
        }
      }
    } catch (error) {
      console.error('Bu ay yaklaşan etkinlikler yüklenirken hata:', error);
    }
    publish();
    // todayDateKey: reload when the day changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, birthday, isGuest, user, todayDateKey]);

  useFocusEffect(
    useCallback(() => {
      if (authLoading) return;
      void loadTodaysEvents();
      void loadUpcomingMonthlyEvents();
    }, [authLoading, loadTodaysEvents, loadUpcomingMonthlyEvents])
  );

  // --- Pull to refresh ---
  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    refreshTodayDateKey();
    try {
      await Promise.all([
        isWeatherSourceReady ? loadWeather(weatherSourceRef.current) : Promise.resolve(),
        authLoading ? Promise.resolve() : loadTodaysEvents(true),
        authLoading ? Promise.resolve() : loadUpcomingMonthlyEvents(true),
      ]);
    } catch (error) {
      console.warn('Yenileme hatası:', error);
    } finally {
      setCloudReloadTick((value) => value + 1);
      setRefreshing(false);
    }
  }, [authLoading, isWeatherSourceReady, loadTodaysEvents, loadUpcomingMonthlyEvents, loadWeather, refreshTodayDateKey]);

  // --- Navigation ---
  const handleOpenDate = useCallback((date: string) => {
    router.push({ pathname: '/(tabs)/takvim', params: { date } });
  }, [router]);
  const handleOpenLogin = useCallback(() => {
    router.push('/auth/login');
  }, [router]);
  const handleOpenPick = useCallback((kind: DailyPickKind) => {
    router.push(kind === 'movie' ? '/tools/sinema' : '/tools/kitaplik');
  }, [router]);
  const handleRerollPick = useCallback((kind: DailyPickKind, seed: string, nextOffset: number) => {
    haptic('light');
    updateUiPrefs((prev) => ({ ...prev, pickOffsets: { ...prev.pickOffsets, [kind]: { seed, offset: nextOffset } } }));
  }, [updateUiPrefs]);
  const handlePressWeatherChip = useCallback(() => scrollToSection('weather'), [scrollToSection]);
  const handlePressCountdownChip = useCallback(() => scrollToSection('countdown'), [scrollToSection]);

  // --- Derived view data (render-only) ---
  const checklistCategories = useMemo(
    () => Array.from(new Set(weeklyChecklist.map((item) => normalizeChecklistCategory(item.category)).filter(Boolean))),
    [weeklyChecklist],
  );
  const todayFocusItems = useMemo(
    () => weeklyChecklist.filter((item) => isChecklistItemFocusedToday(item) || Boolean(item.done && lingeringDone[item.id]?.focus)),
    // todayDateKey: deferred/overdue state depends on the day.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weeklyChecklist, todayDateKey, lingeringDone],
  );
  const overdueItems = useMemo(
    () => weeklyChecklist
      .filter((item) => isChecklistItemOverdue(item) || Boolean(item.done && lingeringDone[item.id]?.overdue))
      .sort((left, right) => ((left.createdAt || 0) + (left.durationMinutes || 0) * 60000) - ((right.createdAt || 0) + (right.durationMinutes || 0) * 60000)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weeklyChecklist, todayDateKey, lingeringDone],
  );
  const nearestCountdown = useMemo(() => {
    const now = Date.now();
    return countdowns
      .filter((countdown) => new Date(countdown.targetDate).getTime() > now)
      .sort((a, b) => new Date(a.targetDate).getTime() - new Date(b.targetDate).getTime())[0] || null;
  }, [countdowns]);
  const nearestCountdownChip = useMemo(
    () => (nearestCountdown ? { title: nearestCountdown.title, targetDate: nearestCountdown.targetDate } : null),
    [nearestCountdown],
  );
  const weatherChip = useMemo(() => (weather?.current
    ? { icon: getWeatherIconName(weather.current.icon), temp: weather.current.temp, city: weather.city }
    : null), [weather]);
  const greetingTexts = getGreetingTexts(greetingPeriod, tx);
  const isBirthdayToday = Boolean(birthday && getAnnualDateKey(Number(todayDateKey.slice(0, 4)), birthday.month, birthday.day) === todayDateKey)
    || todaysSpecialEvents.some((event) => event.kind === 'myBirthday');
  const dateLine = useMemo(() => {
    const date = new Date(`${todayDateKey}T12:00:00`);
    return Number.isNaN(date.getTime())
      ? todayDateKey
      : date.toLocaleDateString(language === 'en' ? 'en-US' : 'tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
  }, [language, todayDateKey]);

  return (
    <AppScreen contentStyle={styles.screenContent}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { void handleRefresh(); }}
            tintColor={homeColors.primary}
            colors={[homeColors.primary]}
            progressBackgroundColor={homeColors.surface}
          />
        )}
      >
        <View style={styles.inner}>
          <HomeTopBlock
            title={`${greetingTexts.main} ${userName}!`}
            dateLine={dateLine}
            subtitle={greetingTexts.sub}
            birthdayText={isBirthdayToday ? tx(`İyi ki doğdun ${userName}, bugün senin günün!`, `Happy birthday ${userName}, today is your day!`) : null}
            weatherChip={weatherChip}
            nearestCountdown={nearestCountdownChip}
            active={isFocused}
            tx={tx}
            onPressWeather={handlePressWeatherChip}
            onPressCountdown={handlePressCountdownChip}
          />

          <View onLayout={onTodayLayout}>
            <TodaySummary
              ref={todaySummaryRef}
              events={todaysSpecialEvents}
              focusItems={todayFocusItems}
              overdueItems={overdueItems}
              categories={checklistCategories}
              todayDateKey={todayDateKey}
              language={language}
              tx={tx}
              onSubmit={handleSubmitChecklistItem}
              onToggleDone={handleToggleChecklistItem}
              onEdit={handleEditChecklistItem}
              onOpenDate={handleOpenDate}
            />
          </View>

          {/* Same order as the web Anasayfa: daily summary, then the nearest events without scrolling far. */}
          <DailySummaryCard active={isFocused} language={language} tx={tx} />

          <UpcomingEvents
            events={upcomingMonthlyEvents}
            todayDateKey={todayDateKey}
            language={language}
            tx={tx}
            onOpenDate={handleOpenDate}
          />

          <ChecklistSection
            items={weeklyChecklist}
            language={language}
            tx={tx}
            scope={checklistScope}
            isExpanded={isChecklistExpanded}
            historyCollapsed={historyCollapsed}
            onScopeChange={handleChecklistScopeChange}
            onToggleExpanded={handleChecklistExpandedToggle}
            onToggleHistory={handleToggleHistory}
            onToggleDone={handleToggleChecklistItem}
            onSwipeComplete={handleSwipeCompleteChecklistItem}
            onToggleToday={handleToggleChecklistTodayFocus}
            onDefer={handleDeferChecklistItem}
            onDelete={handleDeleteChecklistItemPress}
            onEdit={handleEditChecklistItem}
            onMove={handleMoveChecklistItem}
            onDeleteCategory={handleDeleteChecklistCategory}
            onArchiveCompleted={handleArchiveCompletedPress}
            lingeringDone={lingeringDone}
          />

          <View onLayout={onCountdownLayout}>
            <CountdownSection
              countdowns={countdowns}
              active={isFocused}
              language={language}
              tx={tx}
              expiredCollapsed={expiredCollapsed}
              onToggleExpired={handleToggleExpiredCountdowns}
              onSave={handleSaveCountdown}
              onDelete={handleDeleteCountdown}
              onArchive={handleArchiveCountdown}
            />
          </View>

          <View onLayout={onWeatherLayout}>
            <WeatherSection
              weather={weather}
              loading={weatherLoading}
              error={locationError}
              notice={weatherNotice}
              authRequired={weatherAuthRequired}
              updatedAt={weatherUpdatedAt}
              source={weatherSource}
              savedCity={savedWeatherCity}
              outfitSuggestion={outfitSuggestion}
              outingStart={outingStart}
              outingEnd={outingEnd}
              plannerOpen={plannerOpen}
              language={language}
              tx={tx}
              onRefresh={handleRefreshWeather}
              onUseLocation={handleUseDeviceLocationForWeather}
              onSaveCity={handleSaveWeatherCityPress}
              onLogin={handleOpenLogin}
              onChangeOuting={handleChangeOuting}
              onTogglePlanner={handleTogglePlanner}
            />
          </View>

          <DailyPicks
            todayDateKey={todayDateKey}
            active={isFocused}
            reloadTick={cloudReloadTick}
            offsets={uiPrefs.pickOffsets}
            tx={tx}
            onReroll={handleRerollPick}
            onOpen={handleOpenPick}
          />
        </View>
      </ScrollView>
    </AppScreen>
  );
}
