/*
 * Shared, platform-independent TTS logic.
 * Keep this file IDENTICAL in:
 *   ahmet-web/src/pages/tts/ttsCore.ts
 *   recto/components/screens/tts/ttsCore.ts
 *
 * Synced data contract (both apps):
 *  - '@TtsScreen:text'      string, the current text (kept for old clients).
 *  - '@TtsScreen:settings'  object { speed, lastPosition, voice?, voiceWeb?, voiceMobile?, ...unknown fields kept }.
 *                           lastPosition is an offset into the ORIGINAL '@TtsScreen:text' string.
 *                           voice = legacy field (web wrote a voice name, mobile a voice identifier); only used
 *                           when it matches a local voice. voiceWeb / voiceMobile = explicit per-platform choice.
 *  - '@TtsScreen:library'   { items: TtsLibraryItem[], bookmarks?: TtsBookmark[], activeId?: string, ...unknown kept }.
 */

// ---------------------------------------------------------------------------
// Speed
// ---------------------------------------------------------------------------

/** 0.5 – 2.0 in 0.1 steps; identical on web and mobile. */
export const TTS_SPEED_OPTIONS: readonly number[] = Array.from({ length: 16 }, (_, index) => Math.round((0.5 + index * 0.1) * 10) / 10);
export const DEFAULT_TTS_SPEED = 1;

/** Maps any stored value to the nearest supported speed (old clients used 0.25–2 / 0.05 steps). */
export const normalizeSpeed = (value: unknown): number => {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(numeric) || numeric <= 0) return DEFAULT_TTS_SPEED;
  let best = DEFAULT_TTS_SPEED;
  let bestDiff = Infinity;
  TTS_SPEED_OPTIONS.forEach((option) => {
    const diff = Math.abs(option - numeric);
    if (diff < bestDiff - 1e-9) {
      best = option;
      bestDiff = diff;
    }
  });
  return best;
};

export const formatSpeed = (value: number) => `${value.toFixed(1).replace('.', ',')}x`;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type TtsSettings = {
  speed: number;
  lastPosition: number;
  /** Legacy shared field. Never written by new clients. */
  voice?: string;
  voiceWeb?: string;
  voiceMobile?: string;
  [key: string]: unknown;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const normalizePosition = (value: unknown): number => {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.floor(numeric);
};

export const clampPosition = (position: number, textLength: number) =>
  Math.max(0, Math.min(Number.isFinite(position) ? Math.floor(position) : 0, Math.max(0, textLength)));

/** Accepts a JSON string or an already-parsed value. Unknown fields are preserved. */
export const parseTtsSettings = (raw: unknown): TtsSettings => {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  const source = isPlainObject(value) ? value : {};
  const result: TtsSettings = {
    ...source,
    speed: normalizeSpeed(source.speed),
    lastPosition: normalizePosition(source.lastPosition),
  };
  (['voice', 'voiceWeb', 'voiceMobile'] as const).forEach((field) => {
    const fieldValue = source[field];
    if (typeof fieldValue === 'string' && fieldValue.trim()) result[field] = fieldValue;
    else delete result[field];
  });
  return result;
};

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

const WHITESPACE = /\s/;
const isWhitespace = (char: string | undefined) => char !== undefined && WHITESPACE.test(char);
const SENTENCE_END = /[.!?…]/;
const CLOSING_MARKS = /["'”’»)\]]/;

export const countWords = (source: string) => {
  const trimmed = source.trim();
  return trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
};

/** Range of the word that contains (or follows) `index`. */
export const getWordRangeAt = (source: string, index: number): { start: number; end: number } | null => {
  if (!source || index < 0 || index >= source.length) return null;
  let start = index;
  while (start < source.length && isWhitespace(source[start])) start += 1;
  if (start >= source.length) return null;
  // Step back to the real word start when the index points into the middle of a word.
  while (start > 0 && !isWhitespace(source[start - 1]) && start > index - 64) start -= 1;
  let end = start;
  while (end < source.length && !isWhitespace(source[end])) end += 1;
  return { start, end };
};

/** Offsets where sentences (or lines) begin. Always sorted, unique. */
export const getSentenceStarts = (source: string): number[] => {
  const starts: number[] = [];
  let atStart = true;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '\n') {
      atStart = true;
      continue;
    }
    if (isWhitespace(char)) continue;
    if (atStart) {
      starts.push(index);
      atStart = false;
    }
    if (SENTENCE_END.test(char)) {
      let next = index + 1;
      while (next < source.length && (SENTENCE_END.test(source[next]) || CLOSING_MARKS.test(source[next]))) next += 1;
      if (next >= source.length || isWhitespace(source[next])) {
        atStart = true;
        index = next - 1;
      }
    }
  }
  return starts;
};

/** "Back": restart the current sentence, or jump to the previous one when we are at its very beginning. */
export const findPreviousSentenceStart = (starts: number[], position: number): number => {
  if (!starts.length) return 0;
  let current = -1;
  for (let index = 0; index < starts.length; index += 1) {
    if (starts[index] <= position) current = index;
    else break;
  }
  if (current < 0) return starts[0];
  if (position - starts[current] > 3) return starts[current];
  return current > 0 ? starts[current - 1] : starts[0];
};

/** "Forward": the next sentence start after `position`, or null at the end. */
export const findNextSentenceStart = (starts: number[], position: number): number | null => {
  for (let index = 0; index < starts.length; index += 1) {
    if (starts[index] > position) return starts[index];
  }
  return null;
};

// ---------------------------------------------------------------------------
// Speech chunks with exact offsets into the ORIGINAL text
// ---------------------------------------------------------------------------

export type SpeechChunk = {
  /** Same length as source.slice(start, end): only exotic whitespace (tabs, NBSP, \r) is mapped to ' '. */
  text: string;
  start: number;
  end: number;
};

const findChunkBreak = (source: string, start: number, windowEnd: number, minEnd: number) => {
  let sentenceBreak = -1;
  let spaceBreak = -1;
  for (let index = windowEnd - 1; index >= minEnd; index -= 1) {
    const char = source[index];
    if (char === '\n') {
      sentenceBreak = index + 1;
      break;
    }
    if (isWhitespace(char)) {
      if (spaceBreak < 0) spaceBreak = index;
      // A whitespace right after a sentence end is the best break.
      let back = index - 1;
      while (back > start && CLOSING_MARKS.test(source[back])) back -= 1;
      if (back >= start && SENTENCE_END.test(source[back])) {
        sentenceBreak = index;
        break;
      }
    }
  }
  if (sentenceBreak > start) return sentenceBreak;
  if (spaceBreak > start) return spaceBreak;
  // No whitespace at all: hard cut, but never inside a surrogate pair.
  let hardEnd = windowEnd;
  const code = source.charCodeAt(hardEnd - 1);
  if (code >= 0xd800 && code <= 0xdbff && hardEnd - 1 > start) hardEnd -= 1;
  return hardEnd;
};

/**
 * Splits `source` from `startPosition` into speakable chunks (≤ maxLength), preferring sentence/line ends,
 * then whitespace. Every chunk carries exact [start, end) offsets so boundary events map 1:1 to the original text.
 */
export const buildSpeechChunks = (source: string, startPosition: number, maxLength: number): SpeechChunk[] => {
  const chunks: SpeechChunk[] = [];
  const length = source.length;
  const safeMax = Math.max(20, Math.floor(maxLength));
  let position = clampPosition(startPosition, length);
  let guard = 0;
  while (position < length && guard < 100000) {
    guard += 1;
    while (position < length && isWhitespace(source[position])) position += 1;
    if (position >= length) break;
    let end: number;
    if (length - position <= safeMax) {
      end = length;
    } else {
      end = findChunkBreak(source, position, position + safeMax, position + Math.floor(safeMax * 0.4));
    }
    if (end <= position) end = Math.min(length, position + safeMax);
    let trimmedEnd = end;
    while (trimmedEnd > position && isWhitespace(source[trimmedEnd - 1])) trimmedEnd -= 1;
    if (trimmedEnd > position) {
      chunks.push({ text: source.slice(position, trimmedEnd).replace(/[^\S\n]/g, ' '), start: position, end: trimmedEnd });
    }
    position = end;
  }
  return chunks;
};

// ---------------------------------------------------------------------------
// Reading view blocks (one block per line, words carry offsets)
// ---------------------------------------------------------------------------

export type TextSegment = { start: number; end: number; text: string; isWord: boolean };
export type TextBlock = { start: number; end: number; segments: TextSegment[] };

export const buildTextBlocks = (source: string): TextBlock[] => {
  const blocks: TextBlock[] = [];
  let lineStart = 0;
  const pushLine = (start: number, end: number) => {
    const segments: TextSegment[] = [];
    const line = source.slice(start, end);
    const pattern = /\S+|[^\S\n]+/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(line)) !== null) {
      const segmentStart = start + match.index;
      segments.push({ start: segmentStart, end: segmentStart + match[0].length, text: match[0], isWord: !/^\s/.test(match[0]) });
    }
    blocks.push({ start, end, segments });
  };
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '\n') {
      pushLine(lineStart, index);
      lineStart = index + 1;
    }
  }
  pushLine(lineStart, source.length);
  return blocks;
};

/** Index of the block containing `position` (binary search). */
export const findBlockIndex = (blocks: TextBlock[], position: number) => {
  let low = 0;
  let high = blocks.length - 1;
  let found = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (blocks[mid].start <= position) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
};

// ---------------------------------------------------------------------------
// Language & voices
// ---------------------------------------------------------------------------

export type TextLanguage = 'tr' | 'en' | null;

const TURKISH_ONLY_CHARS = /[çğıöşüÇĞİÖŞÜ]/g;
const TURKISH_HINT_WORDS = new Set(['ve', 'bir', 'bu', 'için', 'ile', 'da', 'de', 'çok', 'ne', 'gibi', 'daha', 'ama', 'olarak', 'kadar', 'değil', 'var', 'yok', 'ben', 'sen', 'biz', 'siz', 'mi', 'mı', 'şu', 'her', 'ki', 'en', 'olan', 'sonra']);
const ENGLISH_HINT_WORDS = new Set(['the', 'and', 'of', 'to', 'is', 'in', 'that', 'it', 'you', 'for', 'with', 'was', 'are', 'this', 'on', 'be', 'have', 'not', 'at', 'from', 'they', 'we', 'his', 'her', 'an', 'or', 'will', 'my', 'all', 'would']);

/** Rough language guess for voice defaults. Empty / unknown text returns null. */
export const detectTextLanguage = (source: string): TextLanguage => {
  const sample = source.slice(0, 6000);
  if (!/[A-Za-zÀ-ɏ]/.test(sample)) return null;
  const turkishChars = (sample.match(TURKISH_ONLY_CHARS) || []).length;
  const words = sample.toLocaleLowerCase('tr-TR').match(/[a-zçğıöşüâîû]+/g) || [];
  let turkishHits = 0;
  let englishHits = 0;
  words.forEach((word) => {
    if (TURKISH_HINT_WORDS.has(word)) turkishHits += 1;
    if (ENGLISH_HINT_WORDS.has(word)) englishHits += 1;
  });
  const turkishScore = turkishChars * 2 + turkishHits * 3;
  const englishScore = englishHits * 3;
  if (turkishScore === 0 && englishScore === 0) return null;
  if (turkishScore >= englishScore) return 'tr';
  return 'en';
};

export const normalizeLang = (lang: string | undefined | null) => String(lang || '').replace(/_/g, '-').toLowerCase();
export const langBase = (lang: string | undefined | null) => normalizeLang(lang).split('-')[0];

const LANGUAGE_LABELS: Record<string, string> = {
  tr: 'Türkçe', en: 'İngilizce', de: 'Almanca', fr: 'Fransızca', es: 'İspanyolca', it: 'İtalyanca', ru: 'Rusça', ar: 'Arapça',
  ja: 'Japonca', zh: 'Çince', ko: 'Korece', pt: 'Portekizce', nl: 'Felemenkçe', el: 'Yunanca', az: 'Azerice', fa: 'Farsça',
};
export const getLanguageLabel = (base: string) => LANGUAGE_LABELS[base] || base.toUpperCase();

export type VoiceOption = {
  /** Stable id (web: voiceURI || name, mobile: identifier). */
  id: string;
  name: string;
  lang: string;
  local?: boolean;
  /** Higher is better (mobile "Enhanced" = 1). */
  quality?: number;
  isDefault?: boolean;
};

export type ResolvedVoice = { voice: VoiceOption | null; source: 'preferred' | 'legacy' | 'auto' | 'none' };

const findVoiceById = (voices: VoiceOption[], id?: string) =>
  id ? voices.find((voice) => voice.id === id) || voices.find((voice) => voice.name === id) || null : null;

const rankVoices = (voices: VoiceOption[]) =>
  [...voices].sort((left, right) =>
    (right.quality || 0) - (left.quality || 0)
    || Number(Boolean(right.local)) - Number(Boolean(left.local))
    || Number(Boolean(right.isDefault)) - Number(Boolean(left.isDefault))
    || left.name.localeCompare(right.name, 'tr'));

export const getVoicesForLanguage = (voices: VoiceOption[], base: string) =>
  rankVoices(voices.filter((voice) => langBase(voice.lang) === base));

/**
 * 1. explicit per-platform choice (if it still exists on this device)
 * 2. legacy `voice` only when it matches a local voice
 * 3. best voice for the text language (Turkish when unknown)
 */
export const resolveVoice = (
  voices: VoiceOption[],
  options: { preferredId?: string; legacyId?: string; textLanguage: TextLanguage },
): ResolvedVoice => {
  const preferred = findVoiceById(voices, options.preferredId);
  if (preferred) return { voice: preferred, source: 'preferred' };
  const legacy = findVoiceById(voices, options.legacyId);
  if (legacy) return { voice: legacy, source: 'legacy' };
  const wanted = options.textLanguage || 'tr';
  const sameLanguage = getVoicesForLanguage(voices, wanted);
  if (sameLanguage.length) return { voice: sameLanguage[0], source: 'auto' };
  const turkish = getVoicesForLanguage(voices, 'tr');
  if (turkish.length) return { voice: turkish[0], source: 'auto' };
  const fallback = voices.find((voice) => voice.isDefault) || null;
  return { voice: fallback, source: fallback ? 'auto' : 'none' };
};

export const getFallbackSpeechLang = (textLanguage: TextLanguage) => (textLanguage === 'en' ? 'en-US' : 'tr-TR');

export const getVoicePreviewText = (lang: string) =>
  langBase(lang) === 'tr'
    ? 'Merhaba, bu ses ile metinlerin okunacak.'
    : langBase(lang) === 'en'
      ? 'Hello, this voice will read your texts.'
      : 'Merhaba. Hello.';

// ---------------------------------------------------------------------------
// Library ('@TtsScreen:library')
// ---------------------------------------------------------------------------

export const TTS_LIBRARY_KEY = '@TtsScreen:library';
/** Synced documents are limited to ~900KB; warn early and refuse well before the limit. */
export const TTS_LIBRARY_WARN_BYTES = 300_000;
export const TTS_LIBRARY_MAX_BYTES = 850_000;
export const TTS_MAX_BOOKMARKS = 300;
/** Bookmarks of the current, not-yet-saved text. */
export const TTS_CURRENT_TEXT_ID = '__current__';
export const TTS_HANDOFF_KEY = '@Handoff:ttsText';
export const CEVIRI_HANDOFF_KEY = '@Handoff:ceviriText';

export type TtsLibraryItem = {
  id: string;
  title: string;
  text: string;
  lastPosition?: number;
  createdAt: number;
  updatedAt: number;
  [key: string]: unknown;
};

export type TtsBookmark = {
  id: string;
  /** Library item id, or TTS_CURRENT_TEXT_ID for the unsaved current text. */
  itemId: string;
  position: number;
  /** Text at `position` when created; used to re-locate the bookmark after edits. */
  snippet: string;
  createdAt: number;
  [key: string]: unknown;
};

export type TtsLibrary = {
  items: TtsLibraryItem[];
  bookmarks: TtsBookmark[];
  activeId?: string;
  [key: string]: unknown;
};

export const createEmptyLibrary = (): TtsLibrary => ({ items: [], bookmarks: [] });

const toTimestamp = (value: unknown, fallback: number) => {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
};

/**
 * Defensive parse. `ok: false` means the stored value exists but is unreadable: callers must NOT overwrite it.
 */
export const parseTtsLibrary = (raw: string | null | undefined): { library: TtsLibrary; ok: boolean } => {
  if (raw === null || raw === undefined || raw === '') return { library: createEmptyLibrary(), ok: true };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { library: createEmptyLibrary(), ok: false };
  }
  if (Array.isArray(parsed)) parsed = { items: parsed };
  if (!isPlainObject(parsed)) return { library: createEmptyLibrary(), ok: false };
  const now = Date.now();
  const seenIds = new Set<string>();
  const items: TtsLibraryItem[] = [];
  (Array.isArray(parsed.items) ? parsed.items : []).forEach((entry) => {
    if (!isPlainObject(entry)) return;
    const id = typeof entry.id === 'string' || typeof entry.id === 'number' ? String(entry.id) : '';
    const text = typeof entry.text === 'string' ? entry.text : '';
    if (!id || seenIds.has(id) || !text) return;
    seenIds.add(id);
    const createdAt = toTimestamp(entry.createdAt, now);
    items.push({
      ...entry,
      id,
      text,
      title: typeof entry.title === 'string' && entry.title.trim() ? entry.title : deriveTitle(text),
      lastPosition: clampPosition(normalizePosition(entry.lastPosition), text.length),
      createdAt,
      updatedAt: toTimestamp(entry.updatedAt, createdAt),
    });
  });
  const bookmarkIds = new Set<string>();
  const bookmarks: TtsBookmark[] = [];
  (Array.isArray(parsed.bookmarks) ? parsed.bookmarks : []).forEach((entry) => {
    if (!isPlainObject(entry)) return;
    const id = typeof entry.id === 'string' || typeof entry.id === 'number' ? String(entry.id) : '';
    const itemId = typeof entry.itemId === 'string' ? entry.itemId : '';
    if (!id || !itemId || bookmarkIds.has(id)) return;
    bookmarkIds.add(id);
    bookmarks.push({
      ...entry,
      id,
      itemId,
      position: normalizePosition(entry.position),
      snippet: typeof entry.snippet === 'string' ? entry.snippet.slice(0, 80) : '',
      createdAt: toTimestamp(entry.createdAt, now),
    });
  });
  const library: TtsLibrary = { ...parsed, items, bookmarks };
  if (typeof parsed.activeId === 'string' && seenIds.has(parsed.activeId)) library.activeId = parsed.activeId;
  else delete library.activeId;
  return { library, ok: true };
};

/** UTF-8 byte length (what the synced document limit counts). */
export const getUtf8ByteLength = (value: string) => {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
};

export const formatKilobytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

export const makeTtsId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const deriveTitle = (text: string) => {
  const firstLine = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).find(Boolean) || '';
  if (!firstLine) return 'Adsız metin';
  return firstLine.length > 60 ? `${firstLine.slice(0, 57).trimEnd()}…` : firstLine;
};

export const getActiveItem = (library: TtsLibrary) =>
  library.activeId ? library.items.find((item) => item.id === library.activeId) || null : null;

export const findItemByText = (library: TtsLibrary, text: string) =>
  text ? library.items.find((item) => item.text === text) || null : null;

/** Bookmarks of the current text belong to the active item when its text is unchanged. */
export const getBookmarkOwnerId = (library: TtsLibrary, text: string) => {
  const active = getActiveItem(library);
  if (active && active.text === text) return active.id;
  return TTS_CURRENT_TEXT_ID;
};

export const makeSnippet = (text: string, position: number) => text.slice(position, position + 40);

/** Current offset of a bookmark in `text`, or null when it can no longer be found. */
export const resolveBookmarkPosition = (text: string, bookmark: TtsBookmark): number | null => {
  if (!bookmark.snippet) return bookmark.position <= text.length ? bookmark.position : null;
  if (text.startsWith(bookmark.snippet, bookmark.position)) return bookmark.position;
  const before = text.lastIndexOf(bookmark.snippet, bookmark.position);
  const after = text.indexOf(bookmark.snippet, bookmark.position);
  if (before < 0 && after < 0) return null;
  if (before < 0) return after;
  if (after < 0) return before;
  return bookmark.position - before <= after - bookmark.position ? before : after;
};

/**
 * Always writes the same top-level keys (activeId: null when unset): the sync engine treats an object that
 * loses keys as "shrinking" and stores an extra backup version for it.
 */
export const serializeTtsLibrary = (library: TtsLibrary) => JSON.stringify({ ...library, activeId: library.activeId ?? null });

export const getLibrarySize = (library: TtsLibrary) => getUtf8ByteLength(serializeTtsLibrary(library));

export const getProgressPercent = (position: number, length: number) =>
  length > 0 ? Math.max(0, Math.min(100, Math.round((Math.min(position, length) / length) * 100))) : 0;

export const estimateListenMinutes = (words: number, speed: number) =>
  words === 0 ? 0 : Math.max(1, Math.round(words / 150 / (speed || 1)));
