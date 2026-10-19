import AsyncStorage from '@react-native-async-storage/async-storage';

import type { NoteItem } from '@/utils/notesStorage';

import { toPlainPreview } from './noteMarkdown';

type Language = string;
const isEn = (language: Language) => language === 'en';
const localeOf = (language: Language) => (isEn(language) ? 'en-US' : 'tr-TR');

/** Same ids and order as the web app (src/pages/notes/noteUtils.ts). */
export const NOTE_COLORS = [
  { id: 'red', tr: 'Kırmızı', en: 'Red', hex: '#F87171' },
  { id: 'orange', tr: 'Turuncu', en: 'Orange', hex: '#FB923C' },
  { id: 'yellow', tr: 'Sarı', en: 'Yellow', hex: '#FACC15' },
  { id: 'green', tr: 'Yeşil', en: 'Green', hex: '#4ADE80' },
  { id: 'blue', tr: 'Mavi', en: 'Blue', hex: '#60A5FA' },
  { id: 'purple', tr: 'Mor', en: 'Purple', hex: '#C084FC' },
] as const;

export const getNoteColorHex = (color: unknown) =>
  typeof color === 'string' ? NOTE_COLORS.find((entry) => entry.id === color)?.hex : undefined;

export type NoteSortMode = 'updated' | 'created' | 'title';

export const NOTE_SORT_OPTIONS: { id: NoteSortMode; tr: string; en: string }[] = [
  { id: 'updated', tr: 'Son düzenlenen', en: 'Last edited' },
  { id: 'created', tr: 'Oluşturma', en: 'Created' },
  { id: 'title', tr: 'Başlık', en: 'Title' },
];

// Device-local keys (not synced). AsyncStorage is used directly so they never enter the sync engine.
const SORT_KEY = '@NotDefteriLocal:sort';
const NEW_NOTE_DRAFT_KEY = '@NotDefteriLocal:newNoteDraft';

export const loadNoteSortMode = async (): Promise<NoteSortMode> => {
  try {
    const value = await AsyncStorage.getItem(SORT_KEY);
    return value === 'created' || value === 'title' || value === 'updated' ? value : 'updated';
  } catch {
    return 'updated';
  }
};

export const saveNoteSortMode = async (mode: NoteSortMode) => {
  try {
    await AsyncStorage.setItem(SORT_KEY, mode);
  } catch {
    // Optional preference.
  }
};

export type NewNoteDraft = { title: string; content: string; isPinned: boolean; color?: string; savedAt: number };

export const loadNewNoteDraft = async (): Promise<NewNoteDraft | null> => {
  try {
    const raw = await AsyncStorage.getItem(NEW_NOTE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NewNoteDraft> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const draft: NewNoteDraft = {
      title: typeof parsed.title === 'string' ? parsed.title : '',
      content: typeof parsed.content === 'string' ? parsed.content : '',
      isPinned: Boolean(parsed.isPinned),
      color: typeof parsed.color === 'string' ? parsed.color : undefined,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
    return draft.title.trim() || draft.content.trim() ? draft : null;
  } catch {
    return null;
  }
};

export const saveNewNoteDraft = async (draft: Omit<NewNoteDraft, 'savedAt'>) => {
  try {
    if (!draft.title.trim() && !draft.content.trim()) {
      await AsyncStorage.removeItem(NEW_NOTE_DRAFT_KEY);
      return;
    }
    await AsyncStorage.setItem(NEW_NOTE_DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch (error) {
    console.warn('Not taslağı kaydedilemedi:', error);
  }
};

export const clearNewNoteDraft = async () => {
  try {
    await AsyncStorage.removeItem(NEW_NOTE_DRAFT_KEY);
  } catch {
    // Nothing to clear.
  }
};

export const getNoteActivityAt = (note: NoteItem) =>
  typeof note.updatedAt === 'number' && Number.isFinite(note.updatedAt) ? Math.max(note.updatedAt, note.createdAt) : note.createdAt;

export const sortNotes = (notes: NoteItem[], mode: NoteSortMode) =>
  [...notes].sort((a, b) => {
    if (a.isPinned && !b.isPinned) return -1;
    if (!a.isPinned && b.isPinned) return 1;
    if (mode === 'title') {
      const byTitle = (a.title || a.content || '').localeCompare(b.title || b.content || '', 'tr', { sensitivity: 'base' });
      if (byTitle !== 0) return byTitle;
      return b.createdAt - a.createdAt;
    }
    if (mode === 'updated') return getNoteActivityAt(b) - getNoteActivityAt(a);
    return b.createdAt - a.createdAt;
  });

export const getNoteDisplayTitle = (note: Pick<NoteItem, 'title'>, language: Language) =>
  note.title?.trim() || (isEn(language) ? 'Untitled note' : 'Başlıksız not');

export const formatNoteDate = (timestamp: number, language: Language) =>
  new Date(timestamp).toLocaleString(localeOf(language), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** "az önce", "5 dk önce", "bugün 14:30", "dün 09:10" or a full date. */
export const formatRelativeTime = (timestamp: number, language: Language, now = Date.now()) => {
  const en = isEn(language);
  const diff = now - timestamp;
  if (diff < 0) return formatNoteDate(timestamp, language);
  if (diff < 60_000) return en ? 'just now' : 'az önce';
  if (diff < 3_600_000) {
    const minutes = Math.floor(diff / 60_000);
    return en ? `${minutes} min ago` : `${minutes} dk önce`;
  }
  const date = new Date(timestamp);
  const time = date.toLocaleTimeString(localeOf(language), { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === new Date(now).toDateString()) return en ? `today ${time}` : `bugün ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return en ? `yesterday ${time}` : `dün ${time}`;
  return date.toLocaleDateString(localeOf(language), { day: 'numeric', month: 'short', year: 'numeric' });
};

export const buildSingleNoteText = (note: Pick<NoteItem, 'title' | 'content'>) => {
  const title = note.title?.trim();
  const content = note.content.trim();
  return title ? (content ? `${title}\n\n${content}` : title) : content;
};

export const buildNotesExport = (notes: NoteItem[], format: 'md' | 'txt', language: Language) => {
  const en = isEn(language);
  const ordered = sortNotes(notes, 'updated');
  const exportedAt = formatNoteDate(Date.now(), language);
  const meta = (note: NoteItem) => [
    note.isPinned ? (en ? 'Pinned' : 'Sabit') : null,
    `${en ? 'Created' : 'Oluşturma'}: ${formatNoteDate(note.createdAt, language)}`,
    note.updatedAt ? `${en ? 'Edited' : 'Düzenleme'}: ${formatNoteDate(note.updatedAt, language)}` : null,
  ].filter(Boolean).join(' · ');
  const countLabel = en ? `${ordered.length} notes · Exported: ${exportedAt}` : `${ordered.length} not · Dışa aktarma: ${exportedAt}`;

  if (format === 'md') {
    const header = `# ${en ? 'My notes' : 'Notlarım'}\n\n_${countLabel}_\n`;
    const body = ordered
      .map((note) => `## ${getNoteDisplayTitle(note, language)}\n\n_${meta(note)}_\n\n${note.content.trim()}\n`)
      .join('\n---\n\n');
    return `${header}\n---\n\n${body}`;
  }
  const header = `${en ? 'MY NOTES' : 'NOTLARIM'}\n${countLabel}\n`;
  const body = ordered
    .map((note) => {
      const title = getNoteDisplayTitle(note, language);
      return `${title}\n${'='.repeat(Math.min(60, Math.max(3, title.length)))}\n${meta(note)}\n\n${toPlainPreview(note.content)}\n`;
    })
    .join(`\n${'-'.repeat(40)}\n\n`);
  return `${header}\n${'-'.repeat(40)}\n\n${body}`;
};

export const getNotesExportFileName = (extension: string) => {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return `notlar-${stamp}.${extension}`;
};
