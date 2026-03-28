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

export const buildDynamicArchiveItems = async () => {
  const now = Date.now();
  const todayKey = new Date().toISOString().slice(0, 10);
  const countdowns = await getStorageJson<CountdownItem[]>(COUNTDOWNS_ARRAY_KEY, []);
  const checklist = await getStorageJson<WeeklyChecklistItem[]>(WEEKLY_CHECKLIST_KEY, []);
  const notesTrash = await getStorageJson<DeletedNoteItem[]>(NOTES_TRASH_KEY, []);
  const books = await getStorageJson<BookItem[]>(KITAPLIK_BOOKS_KEY, []);
  const cinemaItems = await getStorageJson<CinemaItem[]>(SINEMA_LIST_KEY, []);
  const customEvents = await getStorageJson<CustomEvent[]>(CUSTOM_EVENTS_KEY, []);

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
      date: new Date(item.targetDate).toISOString().slice(0, 10),
      archivedAt: new Date(item.targetDate).getTime(),
      originalId: item.id,
      payload: item,
    }));

  const trashedNotes: ArchiveItem[] = notesTrash.map((item) => ({
    id: `dynamic-note-trash-${item.id}`,
    source: 'note',
    reason: 'trash',
    title: item.note.title || 'Başlıksız Not',
    description: item.note.content,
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
