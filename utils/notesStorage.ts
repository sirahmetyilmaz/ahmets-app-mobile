import { getStorageItem, getStorageJson, notifyCloudDataUpdated, setStorageJson } from '@/utils/storage';

export const NOTES_ARRAY_KEY = '@AhmetApp:notesArray';
export const NOTES_TRASH_KEY = '@AhmetApp:notesTrash';
export const NOTES_TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface NoteItem {
  id: string;
  title?: string;
  content: string;
  createdAt: number;
  isPinned?: boolean;
  /** Last content edit (set by both apps when a note is saved). */
  updatedAt?: number;
  /** Optional colour label id (see components/screens/notes/noteUtils.ts). */
  color?: string;
}

export interface DeletedNoteItem {
  id: string;
  note: NoteItem;
  deletedAt: number;
}

export const resolveCreatedAt = (note: Partial<NoteItem>) => {
  if (typeof note.createdAt === 'number' && !Number.isNaN(note.createdAt)) {
    return note.createdAt;
  }
  const parsedFromId = Number(note.id);
  if (!Number.isNaN(parsedFromId) && parsedFromId > 0) {
    return parsedFromId;
  }
  return Date.now();
};

/**
 * Normalizes the core fields and keeps every other field (updatedAt, color, fields written by
 * newer app versions) untouched, so loading and saving a note never drops data.
 */
export const normalizeNote = (note: Partial<NoteItem>, index?: number): NoteItem => {
  const normalized: NoteItem = {
    ...(note && typeof note === 'object' ? note : {}),
    // Existing ids never change; a stored note without one gets a stable id from its list position
    // (instead of a new random one on every load).
    id: String(note.id || (typeof index === 'number' ? `legacy-${index}` : Date.now())),
    title: typeof note.title === 'string' && note.title.trim() ? note.title : undefined,
    content: typeof note.content === 'string' ? note.content : '',
    createdAt: resolveCreatedAt(note),
    isPinned: Boolean(note.isPinned),
  };
  if (normalized.title === undefined) delete normalized.title;
  return normalized;
};

const normalizeDeletedNote = (item: Partial<DeletedNoteItem> | null | undefined): DeletedNoteItem | null => {
  if (!item || typeof item !== 'object') return null;
  const rawNote = item.note as Partial<NoteItem> | undefined;
  if (!rawNote || typeof rawNote !== 'object') return null;
  const deletedAt = typeof item.deletedAt === 'number' && !Number.isNaN(item.deletedAt) ? item.deletedAt : Date.now();
  const note = normalizeNote(rawNote);
  return {
    ...item,
    // Same fallback scheme as the web app.
    id: typeof item.id === 'string' && item.id ? item.id : `trash-${note.id}-${deletedAt}`,
    note,
    deletedAt,
  };
};

export const loadNotes = async (): Promise<NoteItem[]> => {
  const notes = await getStorageJson<Partial<NoteItem>[]>(NOTES_ARRAY_KEY, []);
  if (!Array.isArray(notes)) return [];
  // index = position in the stored list (before skipping invalid entries), for stable fallback ids.
  return notes
    .map((note, index) => (Boolean(note) && typeof note === 'object' ? normalizeNote(note, index) : null))
    .filter((note): note is NoteItem => note !== null);
};

/**
 * True when the stored notes list may be rewritten from loadNotes(): missing/empty or a real list.
 * A value that exists but is not a readable list would otherwise be replaced by a list built from [].
 */
export const isNotesListWritable = async (): Promise<boolean> => {
  try {
    const raw = await getStorageItem(NOTES_ARRAY_KEY);
    if (raw === null || raw.trim() === '') return true;
    const parsed: unknown = JSON.parse(raw);
    return parsed === null || Array.isArray(parsed);
  } catch {
    return false;
  }
};

export const saveNotes = async (notes: NoteItem[]): Promise<void> => {
  await setStorageJson(NOTES_ARRAY_KEY, notes);
};

export const loadTrash = async (): Promise<DeletedNoteItem[]> => {
  const trash = await getStorageJson<Partial<DeletedNoteItem>[]>(NOTES_TRASH_KEY, []);
  if (!Array.isArray(trash)) return [];
  return trash
    .map((item) => normalizeDeletedNote(item))
    .filter((item): item is DeletedNoteItem => item !== null);
};

export const saveTrash = async (trash: DeletedNoteItem[]): Promise<void> => {
  await setStorageJson(NOTES_TRASH_KEY, trash);
};

// In-app change notifications (e.g. an undo from the note editor refreshes the open list screen).
type NotesChangeListener = () => void;
const notesChangeListeners = new Set<NotesChangeListener>();

export const subscribeNotesChanged = (listener: NotesChangeListener): (() => void) => {
  notesChangeListeners.add(listener);
  return () => {
    notesChangeListeners.delete(listener);
  };
};

export const notifyNotesChanged = () => {
  notesChangeListeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      console.error('Not değişikliği dinleyicisi hatası:', error);
    }
  });
};

/**
 * Moves a trashed note back into the notes list (used by "Geri al", the trash list and the archive).
 * Reads storage fresh, so it never works on stale screen state. Keeps the original id (unless another
 * note took it) and the pin state — same rule as the web app. Returns the restored note, or null if
 * the trash item is gone.
 */
export const restoreNoteFromTrash = async (
  trashId: string,
  options?: { keepPinned?: boolean },
): Promise<NoteItem | null> => {
  // Never rebuild an unreadable notes list from [] (that would wipe it).
  if (!(await isNotesListWritable())) return null;
  const [notes, trash] = await Promise.all([loadNotes(), loadTrash()]);
  const trashItem = trash.find((item) => item.id === trashId);
  if (!trashItem) return null;
  const restoredNote = normalizeNote({
    ...trashItem.note,
    id: notes.some((note) => note.id === trashItem.note.id) ? `${Date.now()}` : trashItem.note.id,
    isPinned: options?.keepPinned === false ? false : trashItem.note.isPinned,
  });
  await saveNotes([restoredNote, ...notes]);
  await saveTrash(trash.filter((item) => item.id !== trashId));
  notifyNotesChanged();
  // Other mounted screens (archive, home) refresh as well.
  notifyCloudDataUpdated([NOTES_ARRAY_KEY, NOTES_TRASH_KEY]);
  return restoredNote;
};

export const purgeExpiredTrash = async (trash: DeletedNoteItem[]): Promise<DeletedNoteItem[]> => {
  const now = Date.now();
  const filtered = trash.filter((item) => item.deletedAt + NOTES_TRASH_RETENTION_MS > now);
  if (filtered.length !== trash.length) {
    await saveTrash(filtered);
  }
  return filtered;
};
