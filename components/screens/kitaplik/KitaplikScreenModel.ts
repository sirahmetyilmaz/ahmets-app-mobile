/*
 * Kitaplık data rules and shared logic. Keep IDENTICAL to the web app
 * (ahmet-web: src/app/shared.tsx book helpers + src/pages/kitaplik/bookCore.ts) so both apps
 * interpret every stored field the same way.
 * - The normalizer never deletes user data: unknown fields are kept, dates are kept for every status.
 * - Only an explicit status change clears dates (the UI offers "Geri al").
 * - The single legacy inference both apps share: an "Okuyorum" book without a start date gets "now".
 *   "Okudum" books never get invented dates (imports keep whatever dates they had).
 */

export const BOOKS_STORAGE_KEY = '@Kitaplik:books';
export const BOOK_GOAL_STORAGE_KEY = '@Kitaplik:goal';
/** Device-only (not synced): remembered filters/sort. */
export const BOOK_UI_PREFS_KEY = '@Kitaplik:uiPrefs';
export const BOOKS_PAGE_SIZE = 16;
export const STORAGE_WRITE_DELAY_MS = 120;

export type BookStatus = 'Okuyacağım' | 'Okuyorum' | 'Okudum';
export type StatusFilter = 'Tümü' | BookStatus;
export type CoverLanguage = 'all' | 'tur' | 'eng';

export interface BookItem {
  id: string;
  title: string;
  author?: string;
  category: string;
  publisher?: string;
  status: BookStatus;
  coverUrl?: string;
  personalRating?: number;
  isFavorite?: boolean;
  wouldRevisit?: boolean;
  /** Written by both apps; must never be dropped. */
  note?: string;
  /** Optional, filled from Google Books / Open Library when available. */
  pageCount?: number;
  /** Optional last page read; read it only through readBookCurrentPage (validates). */
  currentPage?: unknown;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

export const BOOK_STATUSES: BookStatus[] = ['Okuyacağım', 'Okuyorum', 'Okudum'];
export const STATUS_FILTERS: StatusFilter[] = ['Tümü', ...BOOK_STATUSES];

export const getBookStatusLabel = (status: BookStatus, tx: (tr: string, en: string) => string) =>
  tx(status, status === 'Okuyacağım' ? 'To Read' : status === 'Okuyorum' ? 'Reading' : 'Read');

/* ------------------------------------------------------------------ */
/* Normalization                                                       */
/* ------------------------------------------------------------------ */

/** Fixes text that was stored with a broken UTF-8 → Latin-1 round trip by an old build. */
export const repairLegacyMojibake = (value: string) =>
  value
    .replace(/ÄŸ/g, 'ğ')
    .replace(/Ä±/g, 'ı')
    .replace(/Ä°/g, 'İ')
    .replace(/ÅŸ/g, 'ş')
    .replace(/ÅŽ/g, 'Ş')
    .replace(/Ã¼/g, 'ü')
    .replace(/Ãœ/g, 'Ü')
    .replace(/Ã¶/g, 'ö')
    .replace(/Ã–/g, 'Ö')
    .replace(/Ã§/g, 'ç')
    .replace(/Ã‡/g, 'Ç');

/** Recognizes a status word (TR/EN, with or without Turkish characters); null when it is not one. */
export const parseKnownBookStatus = (value?: unknown): BookStatus | null => {
  if (typeof value !== 'string') return null;
  const normalized = repairLegacyMojibake(value).trim().toLocaleLowerCase('tr-TR');
  if (!normalized) return null;
  if (['okuyacağım', 'okuyacagim', 'okunacak', 'to read', 'to-read', 'want to read'].includes(normalized)) return 'Okuyacağım';
  if (['okuyorum', 'okunuyor', 'reading', 'currently reading'].includes(normalized)) return 'Okuyorum';
  if (['okudum', 'okundu', 'read', 'finished'].includes(normalized)) return 'Okudum';
  return null;
};

export const normalizeStatus = (status?: unknown): BookStatus => parseKnownBookStatus(status) || 'Okuyacağım';

/** One decimal, 0 < rating ≤ 10 (same rule as the web app: 8.1 stays 8.1). */
export const normalizePersonalRating = (value: unknown) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const normalized = Number(value.toFixed(1));
    return normalized > 0 && normalized <= 10 ? normalized : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const numeric = Number(trimmed.replace(',', '.'));
    if (!Number.isFinite(numeric)) return undefined;
    const normalized = Number(numeric.toFixed(1));
    return normalized > 0 && normalized <= 10 ? normalized : undefined;
  }
  return undefined;
};

export const normalizeCoverUrl = (value?: unknown) => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replace(/^[`"']+|[`"']+$/g, '').trim();
  if (!trimmed || trimmed === 'N/A' || !/^https?:\/\//i.test(trimmed)) return undefined;
  return trimmed.replace(/^http:\/\//i, 'https://');
};

export const normalizeDate = (value?: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);

export const normalizeBookPageCount = (value: unknown) => {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim()) : NaN;
  if (!Number.isFinite(numeric)) return undefined;
  const rounded = Math.round(numeric);
  return rounded > 0 && rounded <= 100000 ? rounded : undefined;
};

/**
 * `index` is the book's position in the stored list. A book without a usable id then gets the same
 * deterministic fallback id on every device and in the web app (`legacy-${index}-${title}`), so two
 * readers never invent different ids for the same record.
 */
export const normalizeBook = (input: unknown, index?: number): BookItem | null => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const book = input as Partial<BookItem> & Record<string, unknown>;
  const title = typeof book.title === 'string' ? book.title.trim() : '';
  if (!title) return null;
  const status = normalizeStatus(book.status);
  const startedAt = normalizeDate(book.startedAt);
  const finishedAt = normalizeDate(book.finishedAt);
  const rawId: unknown = book.id;
  return {
    // Unknown / newer fields (from the web app or a later version) are always kept.
    ...book,
    id: typeof rawId === 'string' && rawId
      ? rawId
      : typeof rawId === 'number' && Number.isFinite(rawId)
        ? String(rawId)
        : typeof index === 'number'
          ? `legacy-${index}-${String(book.title).trim()}`
          : `${Date.now()}-${Math.random()}`,
    title,
    author: typeof book.author === 'string' ? book.author.trim() || undefined : undefined,
    category: typeof book.category === 'string' && book.category.trim() ? repairLegacyMojibake(book.category.trim()) : 'Genel',
    publisher: typeof book.publisher === 'string' ? book.publisher.trim() || undefined : undefined,
    status,
    coverUrl: normalizeCoverUrl(book.coverUrl),
    // Kept regardless of status so a status change never destroys the user's rating.
    personalRating: normalizePersonalRating(book.personalRating),
    isFavorite: Boolean(book.isFavorite),
    wouldRevisit: Boolean(book.wouldRevisit),
    note: typeof book.note === 'string' ? book.note.trim() || undefined : undefined,
    pageCount: normalizeBookPageCount(book.pageCount),
    createdAt: normalizeDate(book.createdAt) || Date.now(),
    startedAt: status === 'Okuyorum' && !startedAt ? Date.now() : startedAt,
    finishedAt,
  };
};

export const normalizeBookList = (raw: unknown): BookItem[] =>
  (Array.isArray(raw) ? raw : []).map((item, index) => normalizeBook(item, index)).filter((item): item is BookItem => item !== null);

/* ------------------------------------------------------------------ */
/* Categories                                                          */
/* ------------------------------------------------------------------ */

/** One preset list for both apps. Any custom category is still accepted and kept as typed. */
export const BOOK_CATEGORY_PRESETS = [
  'Roman & Edebiyat',
  'Türk Edebiyatı',
  'Klasikler',
  'Bilim Kurgu & Fantastik',
  'Polisiye',
  'Tarih & Arşiv',
  'Siyaset & Sosyoloji',
  'Felsefe & Düşünce',
  'Psikoloji & Gelişim',
  'Bilim & Popüler Bilim',
  'Biyografi & Anı',
  'Sanat & Kültür',
  'Şiir',
  'İş & Ekonomi',
  'Çocuk & Gençlik',
  'Seyahatname',
] as const;

export const normalizeCategoryKey = (value: string) =>
  value
    .toLocaleLowerCase('tr-TR')
    .replace(/&/g, ' ve ')
    .replace(/[^a-z0-9çğıöşü\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const CATEGORY_ALIASES: [string, string[]][] = [
  ['Roman & Edebiyat', ['roman', 'romanlar', 'kurgu', 'edebiyat', 'roman ve edebiyat', 'novel', 'novels', 'fiction', 'literature', 'literary fiction', 'novels literature', 'dünya edebiyatı']],
  ['Türk Edebiyatı', ['türk edebiyatı', 'turk edebiyati', 'turkish literature', 'turkish fiction']],
  ['Klasikler', ['klasik', 'klasikler', 'classic', 'classics', 'classic literature', 'dünya klasikleri']],
  ['Bilim Kurgu & Fantastik', ['bilim kurgu', 'bilimkurgu', 'fantastik', 'fantasy', 'science fiction', 'sci fi', 'science fiction fantasy', 'distopya', 'dystopia']],
  ['Polisiye', ['polisiye', 'gerilim', 'macera', 'mystery', 'crime', 'thriller', 'thrillers', 'detective', 'detective and mystery stories', 'suspense', 'cinayet']],
  ['Tarih & Arşiv', ['tarih', 'history', 'tarih ve arşiv', 'history archives', 'arşiv', 'osmanlı tarihi']],
  ['Siyaset & Sosyoloji', ['siyaset', 'sosyoloji', 'politika', 'politics', 'sociology', 'political science', 'social science', 'politics sociology', 'toplum']],
  ['Felsefe & Düşünce', ['felsefe', 'düşünce', 'philosophy', 'philosophy thought']],
  ['Psikoloji & Gelişim', ['psikoloji', 'kişisel gelişim', 'kişisel', 'gelişim', 'self help', 'self-help', 'psychology', 'psychology self development']],
  ['Bilim & Popüler Bilim', ['bilim', 'popüler bilim', 'science', 'popular science', 'science popular science', 'doğa', 'nature']],
  ['Biyografi & Anı', ['biyografi', 'anı', 'otobiyografi', 'biography', 'biography autobiography', 'autobiography', 'memoir', 'biography memoir']],
  ['Sanat & Kültür', ['sanat', 'kültür', 'art', 'arts', 'culture', 'art culture', 'music', 'müzik', 'sinema']],
  ['Şiir', ['şiir', 'siir', 'poetry', 'poems']],
  ['İş & Ekonomi', ['iş', 'is', 'ekonomi', 'girişimcilik', 'business', 'economics', 'business economics', 'entrepreneurship', 'finans', 'finance', 'yönetim', 'management']],
  ['Çocuk & Gençlik', ['çocuk', 'gençlik', 'children', 'youth', 'children youth', 'juvenile fiction', 'juvenile nonfiction', 'young adult fiction', 'young adult']],
  ['Seyahatname', ['seyahat', 'seyahatname', 'gezi', 'travel', 'travelogue']],
];

const CATEGORY_INDEX = (() => {
  const index = new Map<string, string>();
  BOOK_CATEGORY_PRESETS.forEach((preset) => index.set(normalizeCategoryKey(preset), preset));
  CATEGORY_ALIASES.forEach(([preset, aliases]) => aliases.forEach((alias) => {
    const key = normalizeCategoryKey(alias);
    if (key && !index.has(key)) index.set(key, preset);
  }));
  return index;
})();

/** Maps a single category token to its preset (e.g. "Roman" → "Roman & Edebiyat"); custom ones stay as typed. */
export const canonicalBookCategory = (token: string) => {
  const trimmed = token.trim();
  if (!trimmed) return '';
  return CATEGORY_INDEX.get(normalizeCategoryKey(trimmed)) || trimmed;
};

export const splitCategoryTokens = (value?: string) =>
  (value || '')
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);

/** Filter keys of a book: its category tokens mapped onto the shared presets, without duplicates. */
export const getBookCategoryKeys = (category?: string) => {
  const keys: string[] = [];
  splitCategoryTokens(category).forEach((token) => {
    const canonical = canonicalBookCategory(token);
    if (canonical && !keys.some((key) => key.toLocaleLowerCase('tr-TR') === canonical.toLocaleLowerCase('tr-TR'))) keys.push(canonical);
  });
  return keys;
};

export const bookMatchesCategory = (book: Pick<BookItem, 'category'>, filter: string) => {
  const target = filter.toLocaleLowerCase('tr-TR');
  return getBookCategoryKeys(book.category).some((key) => key.toLocaleLowerCase('tr-TR') === target);
};

/** Adds/removes a preset in a "A / B" category value (used by the form's quick chips). */
export const toggleCategoryToken = (value: string, token: string) => {
  const tokens = splitCategoryTokens(value).filter((item) => normalizeCategoryKey(item) !== normalizeCategoryKey('Genel'));
  const targetKey = canonicalBookCategory(token).toLocaleLowerCase('tr-TR');
  const hasToken = tokens.some((item) => canonicalBookCategory(item).toLocaleLowerCase('tr-TR') === targetKey);
  const next = hasToken
    ? tokens.filter((item) => canonicalBookCategory(item).toLocaleLowerCase('tr-TR') !== targetKey)
    : [...tokens, token];
  return next.join(' / ');
};

export const categoryHasToken = (value: string, token: string) => {
  const targetKey = canonicalBookCategory(token).toLocaleLowerCase('tr-TR');
  return splitCategoryTokens(value).some((item) => canonicalBookCategory(item).toLocaleLowerCase('tr-TR') === targetKey);
};

/** Turns API categories/subjects ("Fiction / Science Fiction / General") into our presets. */
export const mapApiCategories = (values: (string | undefined)[]) => {
  const result: string[] = [];
  values.forEach((value) => {
    (value || '').split(/\s*[/,]\s*/).forEach((part) => {
      const key = normalizeCategoryKey(part);
      const preset = key ? CATEGORY_INDEX.get(key) : undefined;
      if (preset && !result.includes(preset)) result.push(preset);
    });
  });
  return result.slice(0, 2).join(' / ') || undefined;
};

/* ------------------------------------------------------------------ */
/* Status & date rules (explicit user actions only)                    */
/* ------------------------------------------------------------------ */

export const applyBookStatus = (book: BookItem, status: BookStatus, now = Date.now()): BookItem => {
  if (book.status === status) return book;
  if (status === 'Okuyacağım') return { ...book, status, startedAt: undefined, finishedAt: undefined };
  if (status === 'Okuyorum') return { ...book, status, startedAt: book.startedAt || now, finishedAt: undefined };
  return { ...book, status, finishedAt: book.finishedAt || now };
};

/** Setting a start date makes a to-read book "Okuyorum"; setting a finish date makes it "Okudum". */
export const setBookDate = (book: BookItem, field: 'startedAt' | 'finishedAt', value: number): BookItem => {
  if (field === 'startedAt') {
    return {
      ...book,
      startedAt: value,
      finishedAt: book.finishedAt && book.finishedAt < value ? value : book.finishedAt,
      status: book.status === 'Okuyacağım' ? 'Okuyorum' : book.status,
    };
  }
  return {
    ...book,
    finishedAt: value,
    startedAt: book.startedAt && value < book.startedAt ? value : book.startedAt,
    status: 'Okudum',
  };
};

/** Clearing the start of a "reading" book makes it to-read; clearing the finish of a read book reopens it. */
export const clearBookDate = (book: BookItem, field: 'startedAt' | 'finishedAt'): BookItem => {
  if (field === 'startedAt') {
    return { ...book, startedAt: undefined, status: book.status === 'Okuyorum' ? 'Okuyacağım' : book.status };
  }
  return {
    ...book,
    finishedAt: undefined,
    status: book.status === 'Okudum' ? (book.startedAt ? 'Okuyorum' : 'Okuyacağım') : book.status,
  };
};

export const bookDatesDropped = (before: Pick<BookItem, 'startedAt' | 'finishedAt'>, after: Pick<BookItem, 'startedAt' | 'finishedAt'>) =>
  Boolean((before.startedAt && !after.startedAt) || (before.finishedAt && !after.finishedAt));

export const getNextStatus = (status: BookStatus): BookStatus => BOOK_STATUSES[(BOOK_STATUSES.indexOf(status) + 1) % BOOK_STATUSES.length];

export const bookIdentityKey = (title?: string, author?: string) =>
  `${(title || '').trim().toLocaleLowerCase('tr-TR')}|${(author || '').trim().toLocaleLowerCase('tr-TR')}`;

/** Form-side version of the same rules (the form keeps dates as timestamps). */
export type BookFormDates = { status: BookStatus; startedAt?: number; finishedAt?: number };

export const applyStatusToFormDates = (form: BookFormDates, status: BookStatus, now = Date.now()): BookFormDates => {
  if (form.status === status) return form;
  if (status === 'Okuyacağım') return { status, startedAt: undefined, finishedAt: undefined };
  if (status === 'Okuyorum') return { status, startedAt: form.startedAt || now, finishedAt: undefined };
  return { status, startedAt: form.startedAt, finishedAt: form.finishedAt || now };
};

export const setFormDate = (form: BookFormDates, field: 'startedAt' | 'finishedAt', value: number | undefined): BookFormDates => {
  if (field === 'startedAt') {
    if (!value) return { ...form, startedAt: undefined, status: form.status === 'Okuyorum' ? 'Okuyacağım' : form.status };
    return { ...form, startedAt: value, finishedAt: form.finishedAt && form.finishedAt < value ? value : form.finishedAt, status: form.status === 'Okuyacağım' ? 'Okuyorum' : form.status };
  }
  if (!value) return { ...form, finishedAt: undefined, status: form.status === 'Okudum' ? (form.startedAt ? 'Okuyorum' : 'Okuyacağım') : form.status };
  return { ...form, finishedAt: value, startedAt: form.startedAt && value < form.startedAt ? value : form.startedAt, status: 'Okudum' };
};

/* ------------------------------------------------------------------ */
/* Text import / export                                                */
/* ------------------------------------------------------------------ */

const isUrlToken = (value: string) => /^https?:\/\//i.test(value.replace(/^[`"']+/, ''));
const EMPTY_TOKENS = new Set(['-', '–', '—', 'yok', 'n/a']);

const isHeaderLine = (parts: string[]) => {
  const first = normalizeCategoryKey(parts[0] || '');
  const second = normalizeCategoryKey(parts[1] || '');
  return ['kitap', 'kitap adı', 'kitap adi', 'book', 'book title', 'title'].includes(first)
    && ['yazar', 'author', ''].includes(second);
};

/**
 * Parses one bulk line. Accepts both apps' formats:
 * web    `Kitap | Yazar | Kategori | Yayınevi | Durum | KapakURL | Not`
 * mobile `Kitap | Yazar | Tür | Yayınevi | URL` (also its "-" placeholders and header line).
 * From the 4th column on, a status word is the status and an http(s) link is the cover.
 */
export const parseBulkBookLine = (rawLine: string): Partial<BookItem> | null => {
  const line = rawLine.trim();
  if (!line || line.startsWith('#') || /^(her satır|each line)\s*:/i.test(line)) return null;
  const separator = /[|\t]/.test(line) ? /\s*[|\t]\s*/ : /\s*;\s*/;
  const parts = line.split(separator).map((part) => {
    const trimmed = part.trim();
    return EMPTY_TOKENS.has(trimmed.toLocaleLowerCase('tr-TR')) ? '' : trimmed;
  });
  if (!parts[0] || isHeaderLine(parts)) return null;
  const result: Partial<BookItem> = { title: parts[0] };
  if (parts[1]) result.author = parts[1];
  if (parts[2]) result.category = parts[2];
  const notes: string[] = [];
  parts.slice(3).forEach((part, offset) => {
    if (!part) return;
    const index = offset + 3;
    const status = parseKnownBookStatus(part);
    if (status && !result.status) {
      result.status = status;
      return;
    }
    if (isUrlToken(part) && !result.coverUrl) {
      result.coverUrl = part;
      return;
    }
    if (index === 3 && !result.publisher) {
      result.publisher = part;
      return;
    }
    notes.push(part);
  });
  if (notes.length) result.note = notes.join(' | ');
  return result;
};

export type BulkParseResult = { items: Partial<BookItem>[]; skippedLines: number };

export const parseBulkBookText = (text: string): BulkParseResult => {
  let skippedLines = 0;
  const items: Partial<BookItem>[] = [];
  text.split(/\r?\n/).forEach((line) => {
    if (!line.trim()) return;
    const parsed = parseBulkBookLine(line);
    if (parsed) items.push(parsed);
    else if (!/^\s*(#|her satır|each line)/i.test(line)) skippedLines += 1;
  });
  return { items, skippedLines };
};

const cleanTextField = (value?: string) => (value || '').replace(/\s*\r?\n\s*/g, ' ').replace(/\|/g, '/').trim();

/** Same 7-column format both apps import. Lossless backups use the JSON export. */
export const formatBooksAsText = (books: BookItem[]) =>
  books
    .map((book) => [book.title, book.author, book.category, book.publisher, book.status, book.coverUrl, book.note].map(cleanTextField).join(' | '))
    .join('\n');

/* ------------------------------------------------------------------ */
/* JSON import / export                                                */
/* ------------------------------------------------------------------ */

export const BOOKS_JSON_TYPE = 'kitaplik-books';

export const buildBooksJsonExport = (books: BookItem[]) =>
  JSON.stringify({ type: BOOKS_JSON_TYPE, version: 1, exportedAt: new Date().toISOString(), count: books.length, books }, null, 2);

/** Returns the raw book entries of a JSON export (or a plain array), or null when the text is not JSON. */
export const parseBooksJson = (text: string): Partial<BookItem>[] | null => {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { books?: unknown }).books)
        ? (parsed as { books: unknown[] }).books
        : null;
    if (!list) return null;
    return list.filter((item): item is Partial<BookItem> => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
  } catch {
    return null;
  }
};

const isEmptyValue = (value: unknown) => value === undefined || value === null || value === '';

/** Fills only the fields the local book does not have; local values always win. */
const fillMissingFields = (local: BookItem, incoming: BookItem): BookItem => {
  const merged: Record<string, unknown> = { ...local };
  Object.entries(incoming).forEach(([key, value]) => {
    if (key === 'id') return;
    if (isEmptyValue(merged[key]) && !isEmptyValue(value)) merged[key] = value;
  });
  if (local.category === 'Genel' && incoming.category && incoming.category !== 'Genel') merged.category = incoming.category;
  return normalizeBook(merged) || local;
};

export type BookMergeResult = { next: BookItem[]; added: number; merged: number; skipped: number };

/**
 * Merges imported books into the list: same id (or same title + author) → fill missing fields
 * of the existing entry; otherwise the book is added. Never duplicates, never overwrites local data.
 */
export const mergeImportedBooks = (current: BookItem[], incomingRaw: Partial<BookItem>[], options: { keepIds: boolean; defaultStatus?: BookStatus }): BookMergeResult => {
  const next = [...current];
  const indexById = new Map(next.map((book, index) => [book.id, index]));
  const indexByKey = new Map(next.map((book, index) => [bookIdentityKey(book.title, book.author), index]));
  const added: BookItem[] = [];
  let merged = 0;
  let skipped = 0;
  const now = Date.now();
  incomingRaw.forEach((raw, position) => {
    const candidate = normalizeBook({
      ...raw,
      id: options.keepIds && typeof raw.id === 'string' && raw.id ? raw.id : `${now}-${position}-${Math.random().toString(36).slice(2, 8)}`,
      status: raw.status ? raw.status : options.defaultStatus,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now - position,
    });
    if (!candidate) {
      skipped += 1;
      return;
    }
    const key = bookIdentityKey(candidate.title, candidate.author);
    const existingIndex = indexById.get(candidate.id) ?? indexByKey.get(key);
    if (existingIndex !== undefined) {
      const local = next[existingIndex];
      const combined = fillMissingFields(local, candidate);
      if (JSON.stringify(combined) !== JSON.stringify(local)) {
        next[existingIndex] = combined;
        merged += 1;
      } else {
        skipped += 1;
      }
      return;
    }
    if (added.some((book) => book.id === candidate.id || bookIdentityKey(book.title, book.author) === key)) {
      skipped += 1;
      return;
    }
    added.push(candidate);
  });
  return { next: [...added, ...next], added: added.length, merged, skipped };
};

/* ------------------------------------------------------------------ */
/* Yearly reading goal ('@Kitaplik:goal' → { goals: { [year]: number } }) */
/* ------------------------------------------------------------------ */

export type BookGoalState = { goals: Record<string, number> } & Record<string, unknown>;

export const parseBookGoalState = (raw: unknown): BookGoalState => {
  const base = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const goalsRaw = base.goals && typeof base.goals === 'object' && !Array.isArray(base.goals) ? (base.goals as Record<string, unknown>) : {};
  const goals: Record<string, number> = {};
  Object.entries(goalsRaw).forEach(([year, value]) => {
    const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    if (/^\d{4}$/.test(year) && Number.isFinite(numeric) && numeric >= 1 && numeric <= 10000) goals[year] = Math.round(numeric);
  });
  return { ...base, goals };
};

export const getGoalForYear = (state: BookGoalState, year: number) => state.goals[String(year)];

/** Returns a new state with the year's goal set (or removed when `value` is undefined); other fields are kept. */
export const withGoalForYear = (state: BookGoalState, year: number, value: number | undefined): BookGoalState => {
  const goals = { ...state.goals };
  if (value === undefined) delete goals[String(year)];
  else goals[String(year)] = Math.max(1, Math.min(10000, Math.round(value)));
  return { ...state, goals };
};

/* ------------------------------------------------------------------ */
/* Stats                                                               */
/* ------------------------------------------------------------------ */

export const isFinishedInYear = (book: BookItem, year: number) =>
  book.status === 'Okudum' && Boolean(book.finishedAt) && new Date(book.finishedAt as number).getFullYear() === year;

export const computeBookStats = (books: BookItem[], now = new Date()) => {
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const byStatus: Record<BookStatus, number> = { 'Okuyacağım': 0, Okuyorum: 0, Okudum: 0 };
  const categoryTotals = new Map<string, number>();
  let readThisYear = 0;
  let readThisMonth = 0;
  let ratingSum = 0;
  let ratingCount = 0;
  books.forEach((book) => {
    byStatus[book.status] = (byStatus[book.status] || 0) + 1;
    if (isFinishedInYear(book, currentYear)) {
      readThisYear += 1;
      if (new Date(book.finishedAt as number).getMonth() === currentMonth) readThisMonth += 1;
    }
    if (book.personalRating) {
      ratingSum += book.personalRating;
      ratingCount += 1;
    }
    getBookCategoryKeys(book.category).forEach((key) => categoryTotals.set(key, (categoryTotals.get(key) || 0) + 1));
  });
  const topCategories = Array.from(categoryTotals.entries())
    .filter(([name]) => name !== 'Genel')
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr'))
    .slice(0, 3)
    .map(([name]) => name);
  return {
    currentYear,
    byStatus,
    readThisYear,
    readThisMonth,
    averageRating: ratingCount ? (ratingSum / ratingCount).toFixed(1) : null,
    ratingCount,
    topCategories,
  };
};

export type BookStats = ReturnType<typeof computeBookStats>;

/** Goal pace: how many books should be finished by today for an even pace. */
export const getGoalPace = (goal: number, done: number, now = new Date()) => {
  const start = new Date(now.getFullYear(), 0, 1).getTime();
  const end = new Date(now.getFullYear() + 1, 0, 1).getTime();
  const expected = Math.floor((goal * (now.getTime() - start)) / (end - start));
  return { expected, diff: done - expected, remaining: Math.max(0, goal - done), percent: Math.min(100, Math.round((done / goal) * 100)) };
};

/* ------------------------------------------------------------------ */
/* Reading progress — KEEP IDENTICAL to web bookCore.ts                */
/* ------------------------------------------------------------------ */

/**
 * Optional `currentPage` (the last page read). It is only read through readBookCurrentPage
 * (whole number 1–100000; anything else counts as "not set" and is left untouched until the user
 * sets a new value). It is never set automatically, and a status change never clears it.
 */
export const BOOK_MAX_PAGE = 100000;
export const BOOK_QUICK_PAGE_STEP = 10;
const BOOK_DAY_MS = 24 * 60 * 60 * 1000;

export const normalizeBookCurrentPage = (value: unknown): number | undefined => {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d{1,6}\s*$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(numeric) && numeric >= 1 && numeric <= BOOK_MAX_PAGE ? numeric : undefined;
};

export const readBookCurrentPage = (book: unknown): number | undefined =>
  (book && typeof book === 'object' ? normalizeBookCurrentPage((book as { currentPage?: unknown }).currentPage) : undefined);

export type BookReadingProgress = {
  currentPage?: number;
  pageCount?: number;
  /** 0–100, only when the page count is known. */
  percent?: number;
  /** Average pace since startedAt (at least one day is counted). */
  pagesPerDay?: number;
  /** At the current pace; only with a page count and a start date. */
  estimatedFinishAt?: number;
  /** currentPage reached the page count. */
  reachedEnd: boolean;
};

export const getBookReadingProgress = (book: BookItem, now = Date.now()): BookReadingProgress => {
  const currentPage = readBookCurrentPage(book);
  const pageCount = normalizeBookPageCount(book.pageCount);
  if (!currentPage) return { pageCount, reachedEnd: false };
  const percent = pageCount ? Math.min(100, Math.round((currentPage / pageCount) * 100)) : undefined;
  const reachedEnd = Boolean(pageCount && currentPage >= pageCount);
  let pagesPerDay: number | undefined;
  let estimatedFinishAt: number | undefined;
  if (book.startedAt && book.startedAt <= now) {
    const days = Math.max(1, (now - book.startedAt) / BOOK_DAY_MS);
    pagesPerDay = currentPage / days;
    if (pageCount && !reachedEnd && pagesPerDay > 0) {
      const remainingDays = Math.ceil((pageCount - currentPage) / pagesPerDay);
      if (remainingDays <= 3650) estimatedFinishAt = now + remainingDays * BOOK_DAY_MS;
    }
  }
  return { currentPage, pageCount, percent, pagesPerDay, estimatedFinishAt, reachedEnd };
};

/**
 * Sets the current page (undefined clears it). The page is capped at the page count. A page on a
 * to-read book starts it ("Okuyorum", start date today unless set). Other fields are kept.
 */
export const applyBookCurrentPage = (book: BookItem, page: number | undefined, now = Date.now()): BookItem => {
  if (page === undefined) {
    if ((book as { currentPage?: unknown }).currentPage === undefined) return book;
    return { ...book, currentPage: undefined } as BookItem;
  }
  const valid = normalizeBookCurrentPage(page);
  if (!valid) return book;
  const pageCount = normalizeBookPageCount(book.pageCount);
  const capped = pageCount ? Math.min(valid, pageCount) : valid;
  const base = book.status === 'Okuyacağım' ? applyBookStatus(book, 'Okuyorum', now) : book;
  return { ...base, currentPage: capped } as BookItem;
};

/** "+10 sayfa": adds to the current page (from 0 when not set), capped at the page count. */
export const addBookPages = (book: BookItem, delta: number, now = Date.now()): BookItem =>
  applyBookCurrentPage(book, Math.min(BOOK_MAX_PAGE, (readBookCurrentPage(book) || 0) + delta), now);

/* ------------------------------------------------------------------ */
/* Sorting / search / prefs                                            */
/* ------------------------------------------------------------------ */

export type SortMode = 'newest' | 'oldest' | 'title' | 'author' | 'personalDesc' | 'favoriteFirst' | 'rereadFirst' | 'finishedDesc';
export const SORT_MODES: SortMode[] = ['newest', 'oldest', 'title', 'author', 'personalDesc', 'finishedDesc', 'favoriteFirst', 'rereadFirst'];

export const getSortLabel = (mode: SortMode, tx: (tr: string, en: string) => string) => {
  if (mode === 'oldest') return tx('İlk eklenen', 'Oldest');
  if (mode === 'title') return tx('Ada göre', 'By title');
  if (mode === 'author') return tx('Yazara göre', 'By author');
  if (mode === 'personalDesc') return tx('Puanım', 'My rating');
  if (mode === 'finishedDesc') return tx('Son bitirilen', 'Recently finished');
  if (mode === 'favoriteFirst') return tx('Favoriler önce', 'Favorites first');
  if (mode === 'rereadFirst') return tx('Tekrar okurum önce', 'Read again first');
  return tx('Yeni eklenen', 'Newest');
};

export const sortBooks = (books: BookItem[], sortBy: SortMode) => [...books].sort((a, b) => {
  if (sortBy === 'oldest') return a.createdAt - b.createdAt;
  if (sortBy === 'title') return a.title.localeCompare(b.title, 'tr');
  if (sortBy === 'author') return (a.author || '').localeCompare(b.author || '', 'tr') || a.title.localeCompare(b.title, 'tr');
  if (sortBy === 'personalDesc') return Number(b.personalRating || 0) - Number(a.personalRating || 0) || (b.createdAt - a.createdAt);
  if (sortBy === 'finishedDesc') return Number(b.finishedAt || 0) - Number(a.finishedAt || 0) || (b.createdAt - a.createdAt);
  if (sortBy === 'favoriteFirst') return Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)) || (b.createdAt - a.createdAt);
  if (sortBy === 'rereadFirst') return Number(Boolean(b.wouldRevisit)) - Number(Boolean(a.wouldRevisit)) || (b.createdAt - a.createdAt);
  return b.createdAt - a.createdAt;
});

export const bookMatchesSearch = (book: BookItem, query: string) => {
  const q = query.trim().toLocaleLowerCase('tr-TR');
  if (!q) return true;
  return [book.title, book.author, book.category, book.publisher, book.note].filter(Boolean).join(' ').toLocaleLowerCase('tr-TR').includes(q);
};

export type KitaplikUiPrefs = {
  statusFilter?: StatusFilter;
  categoryFilter?: string;
  sortBy?: SortMode;
  coverLanguage?: CoverLanguage;
  discoverSubject?: string;
};

export const parseUiPrefs = (raw: unknown): KitaplikUiPrefs => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const value = raw as Record<string, unknown>;
  const prefs: KitaplikUiPrefs = {};
  if (STATUS_FILTERS.includes(value.statusFilter as StatusFilter)) prefs.statusFilter = value.statusFilter as StatusFilter;
  if (typeof value.categoryFilter === 'string' && value.categoryFilter.trim()) prefs.categoryFilter = value.categoryFilter;
  if (SORT_MODES.includes(value.sortBy as SortMode)) prefs.sortBy = value.sortBy as SortMode;
  if (value.coverLanguage === 'all' || value.coverLanguage === 'tur' || value.coverLanguage === 'eng') prefs.coverLanguage = value.coverLanguage;
  if (typeof value.discoverSubject === 'string') prefs.discoverSubject = value.discoverSubject;
  return prefs;
};

export const formatDateTime = (timestamp?: number, locale = 'tr-TR') => {
  if (!timestamp) return '-';
  return new Date(timestamp).toLocaleString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const formatDateShort = (timestamp?: number, locale = 'tr-TR') => {
  if (!timestamp) return '';
  return new Date(timestamp).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
};

/* ------------------------------------------------------------------ */
/* Google Books / Open Library (called directly, like the web app)     */
/* ------------------------------------------------------------------ */

export type BookSuggestion = {
  id: string;
  title: string;
  author?: string;
  publisher?: string;
  category?: string;
  coverUrl?: string;
  pageCount?: number;
  year?: string;
  source: 'Google Books' | 'Open Library';
};

/** Subjects used by "Keşfet" for each preset (Google Books subject / Open Library subject). */
export const DISCOVER_SUBJECTS: Record<string, { google: string; openLibrary: string }> = {
  'Roman & Edebiyat': { google: 'fiction', openLibrary: 'fiction' },
  'Türk Edebiyatı': { google: 'turkish literature', openLibrary: 'turkish_literature' },
  Klasikler: { google: 'classic literature', openLibrary: 'classic_literature' },
  'Bilim Kurgu & Fantastik': { google: 'science fiction', openLibrary: 'science_fiction' },
  Polisiye: { google: 'detective and mystery stories', openLibrary: 'mystery' },
  'Tarih & Arşiv': { google: 'history', openLibrary: 'history' },
  'Siyaset & Sosyoloji': { google: 'political science', openLibrary: 'sociology' },
  'Felsefe & Düşünce': { google: 'philosophy', openLibrary: 'philosophy' },
  'Psikoloji & Gelişim': { google: 'psychology', openLibrary: 'psychology' },
  'Bilim & Popüler Bilim': { google: 'science', openLibrary: 'popular_science' },
  'Biyografi & Anı': { google: 'biography', openLibrary: 'biography' },
  'Sanat & Kültür': { google: 'art', openLibrary: 'art' },
  Şiir: { google: 'poetry', openLibrary: 'poetry' },
  'İş & Ekonomi': { google: 'business', openLibrary: 'business' },
  'Çocuk & Gençlik': { google: 'juvenile fiction', openLibrary: 'juvenile_fiction' },
  Seyahatname: { google: 'travel', openLibrary: 'travel' },
};

const secureUrl = (value?: string) => {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) return undefined;
  return value.trim().replace(/^http:\/\//i, 'https://');
};

const buildQuery = (params: Record<string, string | undefined>) =>
  Object.entries(params)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');

const fetchJson = async (url: string, signal?: AbortSignal) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as unknown;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
};

type GoogleVolume = {
  id?: string;
  volumeInfo?: {
    title?: string;
    authors?: string[];
    categories?: string[];
    publishedDate?: string;
    publisher?: string;
    pageCount?: number;
    imageLinks?: { thumbnail?: string; smallThumbnail?: string };
  };
};

type OpenLibraryDoc = {
  key?: string;
  title?: string;
  author_name?: string[];
  cover_i?: number;
  first_publish_year?: number;
  publisher?: string[];
  subject?: string[];
  number_of_pages_median?: number;
};

const firstString = (value?: unknown) => (Array.isArray(value) ? value.find((item) => typeof item === 'string' && item.trim()) : undefined)?.trim();

export type BookSearchInput = { query?: string; subject?: string; language: CoverLanguage; offset?: number; signal?: AbortSignal };

export const searchGoogleBooks = async ({ query, subject, language, offset, signal }: BookSearchInput): Promise<BookSuggestion[]> => {
  const trimmed = (query || '').trim();
  const q = subject ? `subject:"${subject}"` : /^[\d-]{10,17}$/.test(trimmed) ? `isbn:${trimmed.replace(/-/g, '')}` : trimmed;
  const url = `https://www.googleapis.com/books/v1/volumes?${buildQuery({
    q,
    maxResults: '20',
    printType: 'books',
    langRestrict: language === 'all' ? undefined : language === 'tur' ? 'tr' : 'en',
    startIndex: offset ? String(offset) : undefined,
  })}`;
  const payload = await fetchJson(url, signal) as { items?: GoogleVolume[] };
  const items = Array.isArray(payload?.items) ? payload.items : [];
  return items
    .map((item): BookSuggestion | null => {
      const info = item?.volumeInfo;
      if (!info?.title) return null;
      return {
        id: `g-${item.id || info.title}`,
        title: String(info.title).trim(),
        author: firstString(info.authors),
        publisher: typeof info.publisher === 'string' ? info.publisher.trim() || undefined : undefined,
        category: mapApiCategories(Array.isArray(info.categories) ? info.categories : []),
        coverUrl: secureUrl(info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail),
        pageCount: normalizeBookPageCount(info.pageCount),
        year: typeof info.publishedDate === 'string' ? info.publishedDate.slice(0, 4) : undefined,
        source: 'Google Books',
      };
    })
    .filter((item): item is BookSuggestion => item !== null);
};

export const searchOpenLibrary = async ({ query, subject, language, offset, signal }: BookSearchInput): Promise<BookSuggestion[]> => {
  const trimmed = (query || '').trim();
  const isIsbn = !subject && /^[\d-]{10,17}$/.test(trimmed);
  const url = `https://openlibrary.org/search.json?${buildQuery({
    limit: '20',
    fields: 'key,title,author_name,cover_i,first_publish_year,publisher,subject,number_of_pages_median',
    subject: subject || undefined,
    isbn: isIsbn ? trimmed.replace(/-/g, '') : undefined,
    q: !subject && !isIsbn ? trimmed : undefined,
    language: language === 'all' ? undefined : language,
    offset: offset ? String(offset) : undefined,
  })}`;
  const payload = await fetchJson(url, signal) as { docs?: OpenLibraryDoc[] };
  const docs = Array.isArray(payload?.docs) ? payload.docs : [];
  return docs
    .map((doc): BookSuggestion | null => {
      if (!doc?.title) return null;
      return {
        id: `o-${doc.key || doc.title}`,
        title: String(doc.title).trim(),
        author: firstString(doc.author_name),
        publisher: firstString(doc.publisher),
        category: mapApiCategories(Array.isArray(doc.subject) ? doc.subject.slice(0, 12) : []),
        coverUrl: typeof doc.cover_i === 'number' ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : undefined,
        pageCount: normalizeBookPageCount(doc.number_of_pages_median),
        year: typeof doc.first_publish_year === 'number' ? String(doc.first_publish_year) : undefined,
        source: 'Open Library',
      };
    })
    .filter((item): item is BookSuggestion => item !== null);
};

/** Merges results that are the same book (title + author), keeping the richest data. */
export const dedupeSuggestions = (rows: BookSuggestion[]) => {
  const byKey = new Map<string, BookSuggestion>();
  rows.forEach((row) => {
    const key = bookIdentityKey(row.title.replace(/\s+/g, ' '), row.author);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, row);
      return;
    }
    byKey.set(key, {
      ...existing,
      coverUrl: existing.coverUrl || row.coverUrl,
      pageCount: existing.pageCount || row.pageCount,
      publisher: existing.publisher || row.publisher,
      category: existing.category || row.category,
      year: existing.year || row.year,
    });
  });
  return Array.from(byKey.values()).sort((a, b) => Number(Boolean(b.coverUrl)) - Number(Boolean(a.coverUrl)));
};

/** Queries Google Books and Open Library together; one failing source does not fail the search. */
export const searchBookSuggestions = async (input: BookSearchInput) => {
  const [google, openLibrary] = await Promise.allSettled([searchGoogleBooks(input), searchOpenLibrary(input)]);
  if (google.status === 'rejected' && openLibrary.status === 'rejected') throw google.reason;
  const rows = [
    ...(google.status === 'fulfilled' ? google.value : []),
    ...(openLibrary.status === 'fulfilled' ? openLibrary.value : []),
  ];
  return dedupeSuggestions(rows).slice(0, 24);
};

/** "Keşfet": each source gets its own subject spelling. */
export const discoverBooks = async (subject: string, language: CoverLanguage, offset: number, signal?: AbortSignal) => {
  const mapping = DISCOVER_SUBJECTS[subject];
  if (!mapping) return [];
  const [google, openLibrary] = await Promise.allSettled([
    searchGoogleBooks({ subject: mapping.google, language, offset, signal }),
    searchOpenLibrary({ subject: mapping.openLibrary, language, offset, signal }),
  ]);
  if (google.status === 'rejected' && openLibrary.status === 'rejected') throw google.reason;
  return dedupeSuggestions([
    ...(google.status === 'fulfilled' ? google.value : []),
    ...(openLibrary.status === 'fulfilled' ? openLibrary.value : []),
  ]);
};
