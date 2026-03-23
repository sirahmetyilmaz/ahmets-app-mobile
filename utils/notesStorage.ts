import { getStorageJson, setStorageJson } from '@/utils/storage';

export const NOTES_ARRAY_KEY = '@AhmetApp:notesArray';
export const NOTES_TRASH_KEY = '@AhmetApp:notesTrash';
export const NOTES_TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface NoteItem {
  id: string;
  title?: string;
  content: string;
  createdAt: number;
  isPinned?: boolean;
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

export const normalizeNote = (note: Partial<NoteItem>): NoteItem => ({
  id: String(note.id || Date.now()),
  title: typeof note.title === 'string' && note.title.trim() ? note.title : undefined,
  content: typeof note.content === 'string' ? note.content : '',
  createdAt: resolveCreatedAt(note),
  isPinned: Boolean(note.isPinned),
});

const normalizeDeletedNote = (item: Partial<DeletedNoteItem> | null | undefined): DeletedNoteItem | null => {
  if (!item || typeof item !== 'object') return null;
  const rawNote = item.note as Partial<NoteItem> | undefined;
  if (!rawNote) return null;
  const deletedAt = typeof item.deletedAt === 'number' && !Number.isNaN(item.deletedAt) ? item.deletedAt : Date.now();
  return {
    id: typeof item.id === 'string' && item.id ? item.id : `${rawNote.id || 'note'}-${deletedAt}`,
    note: normalizeNote(rawNote),
    deletedAt,
  };
};

export const loadNotes = async (): Promise<NoteItem[]> => {
  const notes = await getStorageJson<Partial<NoteItem>[]>(NOTES_ARRAY_KEY, []);
  return Array.isArray(notes) ? notes.map(normalizeNote) : [];
};

export const saveNotes = async (notes: NoteItem[]): Promise<void> => {
  await setStorageJson(NOTES_ARRAY_KEY, notes);
};

export const loadTrash = async (): Promise<DeletedNoteItem[]> => {
  const trash = await getStorageJson<Array<Partial<DeletedNoteItem>>>(NOTES_TRASH_KEY, []);
  if (!Array.isArray(trash)) return [];
  return trash
    .map((item) => normalizeDeletedNote(item))
    .filter((item): item is DeletedNoteItem => item !== null);
};

export const saveTrash = async (trash: DeletedNoteItem[]): Promise<void> => {
  await setStorageJson(NOTES_TRASH_KEY, trash);
};

export const purgeExpiredTrash = async (trash: DeletedNoteItem[]): Promise<DeletedNoteItem[]> => {
  const now = Date.now();
  const filtered = trash.filter((item) => item.deletedAt + NOTES_TRASH_RETENTION_MS > now);
  if (filtered.length !== trash.length) {
    await saveTrash(filtered);
  }
  return filtered;
};
