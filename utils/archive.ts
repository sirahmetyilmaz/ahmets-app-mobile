import AsyncStorage from '@react-native-async-storage/async-storage';

import { getStorageJson, setStorageJson } from '@/utils/storage';

export const ARCHIVE_ITEMS_KEY = '@Archive:items';
export const COUNTDOWNS_ARRAY_KEY = '@HomeScreen:countdownsArray';
export const WEEKLY_CHECKLIST_KEY = '@HomeScreen:weeklyChecklist';
export const CUSTOM_EVENTS_KEY = '@TakvimScreen:customEvents';
export const NOTES_TRASH_KEY = '@AhmetApp:notesTrash';
export const KITAPLIK_BOOKS_KEY = '@Kitaplik:books';
export const SINEMA_LIST_KEY = '@Sinema:list';

export type ArchiveSource = 'goal' | 'checklist' | 'countdown' | 'calendar' | 'note' | 'book' | 'cinema';
export type ArchiveReason = 'deleted' | 'completed' | 'expired' | 'past' | 'trash';

export type ArchiveItem = {
  id: string;
  source: ArchiveSource;
  reason: ArchiveReason;
  title: string;
  description?: string;
  date?: string;
  endDate?: string;
  time?: string;
  endTime?: string;
  archivedAt: number;
  originalId: string;
  payload?: unknown;
};

const ARCHIVE_LIMIT = 1000;

type CountdownItem = {
  id: string;
  title: string;
  targetDate: string | Date;
};

type WeeklyChecklistItem = {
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
};

type CustomEvent = {
  id: string;
  date: string;
  endDate?: string;
  title?: string;
  description?: string;
  time?: string;
  endTime?: string;
  recurrence?: unknown;
};

type DeletedNoteItem = {
  id: string;
  deletedAt: number;
  note: { id: string; title?: string; content: string };
};

type BookItem = {
  id: string;
  title: string;
  author?: string;
  status: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
};

type CinemaItem = {
  id: string;
  title: string;
  category: string;
  year?: string;
  status: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
};

export const loadArchiveItems = async () => getStorageJson<ArchiveItem[]>(ARCHIVE_ITEMS_KEY, []);

export const saveArchiveItems = async (items: ArchiveItem[]) => {
  const normalized = [...items].sort((a, b) => b.archivedAt - a.archivedAt).slice(0, ARCHIVE_LIMIT);
  await setStorageJson(ARCHIVE_ITEMS_KEY, normalized);
};

export const appendArchiveItems = async (...items: ArchiveItem[]) => {
  if (items.length === 0) return;
  const current = await loadArchiveItems();
  const merged = [...items, ...current];
  const unique = Array.from(new Map(merged.map((item) => [item.id, item])).values());
  await saveArchiveItems(unique);
};

export const createArchiveItem = (input: {
  source: ArchiveSource;
  reason: ArchiveReason;
  title: string;
  originalId: string;
  description?: string;
  date?: string;
  endDate?: string;
  time?: string;
  endTime?: string;
  payload?: unknown;
}): ArchiveItem => ({
  id: `archive-${input.source}-${input.reason}-${input.originalId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  archivedAt: Date.now(),
  ...input,
});

export const getArchiveReasonLabel = (reason: ArchiveReason) => {
  if (reason === 'deleted') return 'Silinen';
  if (reason === 'completed') return 'Tamamlanan';
  if (reason === 'expired') return 'Süresi Geçen';
  if (reason === 'trash') return 'Çöp Kutusu';
  return 'Geçmiş';
};

export const getArchiveSourceLabel = (source: ArchiveSource) => {
  if (source === 'goal') return 'Hedef';
  if (source === 'checklist') return 'Checklist';
  if (source === 'countdown') return 'Geri Sayım';
  if (source === 'calendar') return 'Takvim';
  if (source === 'note') return 'Not';
  if (source === 'book') return 'Kitaplık';
  return 'Sinema';
};

/** Where each archive source lives in the app (used by "Kaynağa git"). */
export const ARCHIVE_SOURCE_ROUTES = {
  goal: '/(tabs)',
  checklist: '/(tabs)',
  countdown: '/(tabs)',
  calendar: '/(tabs)/takvim',
  note: '/(tabs)/notdefteri',
  book: '/tools/kitaplik',
  cinema: '/tools/sinema',
} as const satisfies Record<ArchiveSource, string>;

/** Device-local (not synced) auto-cleanup setting for stored archive entries: 0 = off. */
const ARCHIVE_AUTO_CLEANUP_LOCAL_KEY = '@ArsivLocal:autoCleanupDays';
export const ARCHIVE_AUTO_CLEANUP_OPTIONS = [0, 90, 180] as const;
export type ArchiveAutoCleanupDays = (typeof ARCHIVE_AUTO_CLEANUP_OPTIONS)[number];

export const readArchiveAutoCleanupDays = async (): Promise<ArchiveAutoCleanupDays> => {
  try {
    const value = Number((await AsyncStorage.getItem(ARCHIVE_AUTO_CLEANUP_LOCAL_KEY)) || 0);
    return value === 90 || value === 180 ? value : 0;
  } catch {
    return 0;
  }
};

/** Device-local (not synced) time of the last automatic cleanup run; it runs at most once a day. */
const ARCHIVE_AUTO_CLEANUP_LAST_RUN_LOCAL_KEY = '@ArsivLocal:autoCleanupLastRunAt';
const ARCHIVE_AUTO_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const shouldRunArchiveAutoCleanup = async (now = Date.now()): Promise<boolean> => {
  try {
    const last = Number((await AsyncStorage.getItem(ARCHIVE_AUTO_CLEANUP_LAST_RUN_LOCAL_KEY)) || 0);
    return !Number.isFinite(last) || last <= 0 || last > now || now - last >= ARCHIVE_AUTO_CLEANUP_INTERVAL_MS;
  } catch {
    return false;
  }
};

export const markArchiveAutoCleanupRun = async (now = Date.now()) => {
  try {
    await AsyncStorage.setItem(ARCHIVE_AUTO_CLEANUP_LAST_RUN_LOCAL_KEY, String(now));
  } catch {
    // Optional bookkeeping.
  }
};

export const writeArchiveAutoCleanupDays = async (days: ArchiveAutoCleanupDays) => {
  try {
    if (days) await AsyncStorage.setItem(ARCHIVE_AUTO_CLEANUP_LOCAL_KEY, String(days));
    else await AsyncStorage.removeItem(ARCHIVE_AUTO_CLEANUP_LOCAL_KEY);
  } catch {
    // Optional preference.
  }
};

const readStoredArchiveList = async () => {
  const current = await loadArchiveItems();
  return Array.isArray(current) ? current : [];
};

/** Removes stored entries by id (re-reads storage first, so newer entries are never lost). Returns what was removed. */
export const removeStoredArchiveItems = async (ids: ReadonlySet<string>): Promise<ArchiveItem[]> => {
  if (!ids.size) return [];
  const current = await readStoredArchiveList();
  const removed = current.filter((item) => ids.has(item.id));
  if (!removed.length) return [];
  await saveArchiveItems(current.filter((item) => !ids.has(item.id)));
  return removed;
};

/** Removes stored entries older than `days`; returns the removed entries (for undo). */
export const pruneStoredArchiveItems = async (days: number): Promise<ArchiveItem[]> => {
  if (!days) return [];
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const current = await readStoredArchiveList();
  const ids = new Set(current.filter((item) => typeof item.archivedAt === 'number' && item.archivedAt < cutoff).map((item) => item.id));
  return removeStoredArchiveItems(ids);
};

/** Puts previously removed entries back (re-reads storage first). */
export const reinsertStoredArchiveItems = async (items: ArchiveItem[]) => {
  if (!items.length) return;
  const current = await readStoredArchiveList();
  const currentIds = new Set(current.map((item) => item.id));
  await saveArchiveItems([...current, ...items.filter((item) => !currentIds.has(item.id))]);
};

/** yyyy-MM-dd in the device's local time zone (toISOString would give the UTC date). */
const toLocalDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const NOTE_TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const asArray = <T,>(value: unknown): T[] =>
  Array.isArray(value) ? (value.filter((entry) => entry && typeof entry === 'object') as T[]) : [];

export const buildDynamicArchiveItems = async () => {
  const now = Date.now();
  const todayKey = toLocalDateKey(new Date());
  const countdowns = asArray<CountdownItem>(await getStorageJson<unknown>(COUNTDOWNS_ARRAY_KEY, []));
  const checklist = asArray<WeeklyChecklistItem>(await getStorageJson<unknown>(WEEKLY_CHECKLIST_KEY, []));
  // Only notes still inside the 30-day trash window (older ones are purged by Not Defteri).
  const notesTrash = asArray<DeletedNoteItem>(await getStorageJson<unknown>(NOTES_TRASH_KEY, []))
    .filter((item) => item.note && typeof item.note === 'object' && typeof item.deletedAt === 'number' && item.deletedAt + NOTE_TRASH_RETENTION_MS > now);
  const books = asArray<BookItem>(await getStorageJson<unknown>(KITAPLIK_BOOKS_KEY, []));
  const cinemaItems = asArray<CinemaItem>(await getStorageJson<unknown>(SINEMA_LIST_KEY, []));
  const customEvents = asArray<CustomEvent>(await getStorageJson<unknown>(CUSTOM_EVENTS_KEY, []));

  const completedChecklistItems: ArchiveItem[] = checklist
    .filter((item) => item.done)
    .map((item) => ({
      id: `dynamic-checklist-completed-${item.id}`,
      source: 'checklist',
      reason: 'completed',
      title: item.text,
      archivedAt: item.completedAt || item.createdAt || now,
      originalId: item.id,
      payload: item,
    }));

  const expiredCountdowns: ArchiveItem[] = countdowns
    .filter((item) => new Date(item.targetDate).getTime() <= now)
    .map((item) => ({
      id: `dynamic-expired-countdown-${item.id}`,
      source: 'countdown',
      reason: 'expired',
      title: item.title,
      date: toLocalDateKey(new Date(item.targetDate)),
      archivedAt: new Date(item.targetDate).getTime(),
      originalId: item.id,
      payload: item,
    }));

  const trashedNotes: ArchiveItem[] = notesTrash.map((item) => ({
    id: `dynamic-note-trash-${item.id}`,
    source: 'note',
    reason: 'trash',
    title: item.note.title || 'Başlıksız Not',
    description: typeof item.note.content === 'string' ? item.note.content : undefined,
    archivedAt: item.deletedAt,
    originalId: item.note.id,
    payload: item,
  }));

  const completedBooks: ArchiveItem[] = books
    .filter((item) => item.status === 'Okudum')
    .map((item) => ({
      id: `dynamic-book-completed-${item.id}`,
      source: 'book',
      reason: 'completed',
      title: item.title,
      description: item.author,
      archivedAt: item.finishedAt || item.startedAt || item.createdAt,
      originalId: item.id,
      payload: item,
    }));

  const watchedItems: ArchiveItem[] = cinemaItems
    .filter((item) => item.status === 'İzledim')
    .map((item) => ({
      id: `dynamic-cinema-completed-${item.id}`,
      source: 'cinema',
      reason: 'completed',
      title: item.title,
      description: `${item.category}${item.year ? ` • ${item.year}` : ''}`,
      archivedAt: item.finishedAt || item.startedAt || item.createdAt,
      originalId: item.id,
      payload: item,
    }));

  const pastEvents: ArchiveItem[] = customEvents
    .filter((item) => !item.recurrence)
    .filter((item) => (item.endDate || item.date) < todayKey)
    .map((item) => ({
      id: `dynamic-calendar-past-${item.id}`,
      source: 'calendar',
      reason: 'past',
      title: item.title || 'Başlıksız',
      description: item.description,
      date: item.date,
      endDate: item.endDate,
      time: item.time,
      endTime: item.endTime,
      archivedAt: new Date(`${item.endDate || item.date}T23:59:59`).getTime(),
      originalId: item.id,
      payload: item,
    }));

  return [...completedChecklistItems, ...expiredCountdowns, ...trashedNotes, ...completedBooks, ...watchedItems, ...pastEvents].sort((a, b) => b.archivedAt - a.archivedAt);
};
