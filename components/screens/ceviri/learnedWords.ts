// Shared Çeviri data helpers. Keep this file IDENTICAL to the web copy
// (ahmet-web/src/pages/ceviri/learnedWords.ts): both apps normalize the same synced lists,
// so any difference would make them rewrite each other's data.

export type TranslationDir = 'en2tr' | 'tr2en';

/**
 * Stored learned word (@CeviriScreen:learnedWords).
 * Convention: `originalWord` is the SOURCE text the user typed (English for en2tr, Turkish for
 * tr2en) and `translatedWord` the translation. Review fields are optional; unknown fields are kept.
 */
export interface LearnedWord {
  id: string;
  originalWord: string;
  translatedWord: string;
  direction: TranslationDir;
  createdAt: number;
  reviewCount?: number;
  correctCount?: number;
  lastReviewedAt?: number;
  lastResult?: 'known' | 'unknown';
  [extra: string]: unknown;
}

/** Stored recent search (@CeviriScreen:recentSearches); `result` is optional (newer clients). */
export interface RecentSearch {
  id: string;
  query: string;
  direction: TranslationDir;
  createdAt: number;
  result?: string;
  [extra: string]: unknown;
}

export const RECENT_SEARCHES_LIMIT = 12;

const TURKISH_CHARS = /[çğıöşüİı]/i;
// Letters / letter groups that (almost) never occur in Turkish words.
const ENGLISH_SIGNALS = /[qwx]|th|sh|ch|ph|ck|ee|oo|ea|ou|tion|ing\b/i;
const TURKISH_WORD_HINTS = [' ve ', ' bir ', ' için ', ' değil ', ' çok ', ' ile ', ' bu ', ' ne '];
const ENGLISH_WORD_HINTS = [' the ', ' and ', ' is ', ' are ', ' you ', ' of ', ' to ', ' what ', ' with '];

const lower = (text: string) => text.toLocaleLowerCase('tr-TR');

export const looksTurkish = (text: string) => TURKISH_CHARS.test(text);
export const looksEnglish = (text: string) => !looksTurkish(text) && ENGLISH_SIGNALS.test(text);

/**
 * Best-effort source language guess while typing. Returns null when unsure, so callers only
 * switch the direction on a clear signal.
 */
export const guessDirection = (text: string): TranslationDir | null => {
  const trimmed = text.trim();
  if (trimmed.length < 2) return null;
  const padded = ` ${lower(trimmed)} `;
  const trHits = TURKISH_WORD_HINTS.reduce((acc, word) => (padded.includes(word) ? acc + 1 : acc), 0);
  const enHits = ENGLISH_WORD_HINTS.reduce((acc, word) => (padded.includes(word) ? acc + 1 : acc), 0);
  if (looksTurkish(trimmed) || trHits > enHits) return 'tr2en';
  if (enHits > trHits || looksEnglish(trimmed)) return 'en2tr';
  return null;
};

/** Always returns a direction (used for OCR / handoff text): Turkish signals → tr2en, else en2tr. */
export const detectDirectionFromText = (text: string): TranslationDir => guessDirection(text) ?? 'en2tr';

export const getEnglishSide = (item: Pick<LearnedWord, 'originalWord' | 'translatedWord' | 'direction'>) =>
  item.direction === 'tr2en' ? item.translatedWord : item.originalWord;
export const getTurkishSide = (item: Pick<LearnedWord, 'originalWord' | 'translatedWord' | 'direction'>) =>
  item.direction === 'tr2en' ? item.originalWord : item.translatedWord;

const sameText = (a: unknown, b: unknown) =>
  typeof a === 'string' && typeof b === 'string' && lower(a.trim()) === lower(b.trim());

export const isSameLearnedPair = (
  item: Pick<LearnedWord, 'originalWord' | 'translatedWord' | 'direction'>,
  original: string,
  translated: string,
  direction: TranslationDir
) => item.direction === direction && sameText(item.originalWord, original) && sameText(item.translatedWord, translated);

/**
 * Older web builds stored TR→EN words reversed (English in `originalWord`). A tr2en entry is
 * swapped only on a clear signal: the translation looks Turkish, or the "original" looks English
 * while the translation does not. The rule is idempotent (a swapped entry never matches again).
 */
const isReversedTr2En = (originalWord: string, translatedWord: string) => {
  if (looksTurkish(originalWord)) return false;
  if (looksTurkish(translatedWord)) return true;
  return looksEnglish(originalWord) && !looksEnglish(translatedWord);
};

const asCount = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);

const mergeDuplicate = (kept: LearnedWord, duplicate: LearnedWord): LearnedWord => {
  const merged: LearnedWord = { ...duplicate, ...kept };
  const reviewCount = Math.max(asCount(kept.reviewCount) ?? 0, asCount(duplicate.reviewCount) ?? 0);
  const correctCount = Math.max(asCount(kept.correctCount) ?? 0, asCount(duplicate.correctCount) ?? 0);
  if (kept.reviewCount !== undefined || duplicate.reviewCount !== undefined) merged.reviewCount = reviewCount;
  if (kept.correctCount !== undefined || duplicate.correctCount !== undefined) merged.correctCount = correctCount;
  const keptReviewed = asCount(kept.lastReviewedAt) ?? 0;
  const duplicateReviewed = asCount(duplicate.lastReviewedAt) ?? 0;
  if (duplicateReviewed > keptReviewed) {
    merged.lastReviewedAt = duplicateReviewed;
    if (duplicate.lastResult !== undefined) merged.lastResult = duplicate.lastResult;
  }
  const createdCandidates = [kept.createdAt, duplicate.createdAt].filter((value) => typeof value === 'number' && value > 0);
  if (createdCandidates.length > 0) merged.createdAt = Math.min(...createdCandidates);
  return merged;
};

/**
 * Normalizes a stored learned-word list: fills missing required fields, fixes reversed TR→EN
 * entries and merges exact duplicates (same direction + same words, case-insensitive).
 * Unknown fields are preserved. `changed` is true when the stored copy should be rewritten.
 */
export const normalizeLearnedWords = (raw: unknown): { words: LearnedWord[]; changed: boolean } => {
  if (!Array.isArray(raw)) return { words: [], changed: false };
  let changed = false;
  const result: LearnedWord[] = [];
  const indexByKey = new Map<string, number>();
  raw.forEach((entry, position) => {
    if (!entry || typeof entry !== 'object') {
      changed = true;
      return;
    }
    const source = entry as Record<string, unknown>;
    const hasOriginal = typeof source.originalWord === 'string' && source.originalWord.trim() !== '';
    const hasTranslated = typeof source.translatedWord === 'string' && source.translatedWord.trim() !== '';
    if (!hasOriginal && !hasTranslated) {
      changed = true;
      return;
    }
    const item: LearnedWord = { ...(source as LearnedWord) };
    if (typeof item.originalWord !== 'string') {
      item.originalWord = '';
      changed = true;
    }
    if (typeof item.translatedWord !== 'string') {
      item.translatedWord = '';
      changed = true;
    }
    if (item.direction !== 'en2tr' && item.direction !== 'tr2en') {
      item.direction = looksTurkish(item.originalWord) ? 'tr2en' : 'en2tr';
      changed = true;
    }
    if (typeof item.id !== 'string' || !item.id) {
      item.id = `lw-${typeof item.createdAt === 'number' ? item.createdAt : 0}-${position}-${item.originalWord}`;
      changed = true;
    }
    if (typeof item.createdAt !== 'number' || !Number.isFinite(item.createdAt)) {
      item.createdAt = 0;
      changed = true;
    }
    if (item.direction === 'tr2en' && isReversedTr2En(item.originalWord, item.translatedWord)) {
      const original = item.originalWord;
      item.originalWord = item.translatedWord;
      item.translatedWord = original;
      changed = true;
    }
    const key = `${item.direction}|${lower(item.originalWord.trim())}|${lower(item.translatedWord.trim())}`;
    const existingIndex = indexByKey.get(key);
    if (existingIndex !== undefined) {
      result[existingIndex] = mergeDuplicate(result[existingIndex], item);
      changed = true;
      return;
    }
    indexByKey.set(key, result.length);
    result.push(item);
  });
  // Ids must stay unique (they are React keys and undo targets).
  const seenIds = new Set<string>();
  result.forEach((item, index) => {
    if (seenIds.has(item.id)) {
      result[index] = { ...item, id: `${item.id}-${index}` };
      changed = true;
    }
    seenIds.add(result[index].id);
  });
  return { words: result, changed };
};

/** Keeps valid recent searches (unknown fields preserved) and caps the list. */
export const normalizeRecentSearches = (raw: unknown): { items: RecentSearch[]; changed: boolean } => {
  if (!Array.isArray(raw)) return { items: [], changed: false };
  const items = raw.filter(
    (entry): entry is RecentSearch =>
      Boolean(entry) &&
      typeof entry === 'object' &&
      typeof (entry as RecentSearch).query === 'string' &&
      (entry as RecentSearch).query.trim() !== '' &&
      ((entry as RecentSearch).direction === 'en2tr' || (entry as RecentSearch).direction === 'tr2en')
  ).map((entry, index) => (typeof entry.id === 'string' && entry.id ? entry : { ...entry, id: `rs-${index}-${entry.query}` }));
  const capped = items.slice(0, RECENT_SEARCHES_LIMIT);
  return { items: capped, changed: capped.length !== raw.length || capped.some((item, index) => item !== raw[index]) };
};

const RECENT_PREFIX_WINDOW_MS = 2 * 60 * 1000;

/**
 * Adds a search to the front of the list. Same query+direction entries are replaced, and recent
 * entries that were just a typed prefix of this query ("kit" → "kitap") are dropped.
 * Returns the same array when nothing changes.
 */
export const addRecentSearch = (
  prev: RecentSearch[],
  query: string,
  direction: TranslationDir,
  options: { result?: string; explicit?: boolean; now?: number } = {}
): RecentSearch[] => {
  const { result, explicit = false, now = Date.now() } = options;
  const text = query.trim();
  if (!text) return prev;
  const normalized = lower(text);
  const first = prev[0];
  if (first && first.direction === direction && lower(first.query) === normalized && (!result || first.result === result)) {
    return prev;
  }
  // Automatic saves: deleting back to a prefix of a just-saved search does not add the prefix.
  const extendsRecent = !explicit && prev.some(
    (item) =>
      item.direction === direction &&
      now - (item.createdAt || 0) < RECENT_PREFIX_WINDOW_MS &&
      lower(item.query).startsWith(normalized) &&
      lower(item.query) !== normalized
  );
  if (extendsRecent) return prev;
  const previousSame = prev.find((item) => item.direction === direction && lower(item.query) === normalized);
  const filtered = prev.filter((item) => {
    if (item.direction !== direction) return true;
    const itemQuery = lower(item.query);
    if (itemQuery === normalized) return false;
    const isTypedPrefix = normalized.startsWith(itemQuery) && now - (item.createdAt || 0) < RECENT_PREFIX_WINDOW_MS;
    return !isTypedPrefix;
  });
  const entry: RecentSearch = {
    ...(previousSame || {}),
    id: `${direction}-${now}`,
    query: text,
    direction,
    createdAt: now,
  };
  const trimmedResult = typeof result === 'string' ? result.trim() : '';
  if (trimmedResult) entry.result = trimmedResult.slice(0, 500);
  return [entry, ...filtered].slice(0, RECENT_SEARCHES_LIMIT);
};

export type LearnedSort = 'newest' | 'oldest' | 'alpha' | 'hardest';

/** Lower = harder: never-known and often-missed words come first. */
const difficultyScore = (item: LearnedWord) => {
  const reviews = asCount(item.reviewCount) ?? 0;
  const correct = asCount(item.correctCount) ?? 0;
  if (reviews === 0) return 0.5;
  const ratio = correct / reviews;
  return item.lastResult === 'unknown' ? ratio - 1 : ratio;
};

export const sortLearnedWords = (items: LearnedWord[], sort: LearnedSort): LearnedWord[] => {
  const copy = [...items];
  if (sort === 'newest') return copy.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (sort === 'oldest') return copy.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  if (sort === 'alpha') return copy.sort((a, b) => a.originalWord.localeCompare(b.originalWord, 'tr-TR'));
  return copy.sort((a, b) => difficultyScore(a) - difficultyScore(b) || (b.createdAt || 0) - (a.createdAt || 0));
};

export const filterLearnedWords = (items: LearnedWord[], query: string) => {
  const needle = lower(query.trim());
  if (!needle) return items;
  return items.filter((item) => lower(item.originalWord).includes(needle) || lower(item.translatedWord).includes(needle));
};

const shuffle = <T,>(items: T[]): T[] => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

/** Quiz deck: missed words first, then never-reviewed ones, then the rest (each group shuffled). */
export const buildQuizDeck = (items: LearnedWord[], limit = 20): LearnedWord[] => {
  const usable = items.filter((item) => item.originalWord.trim() && item.translatedWord.trim());
  const missed = usable.filter((item) => item.lastResult === 'unknown');
  const fresh = usable.filter((item) => item.lastResult !== 'unknown' && !(asCount(item.reviewCount) ?? 0));
  const rest = usable.filter((item) => item.lastResult !== 'unknown' && (asCount(item.reviewCount) ?? 0) > 0);
  const restSorted = shuffle(rest).sort((a, b) => difficultyScore(a) - difficultyScore(b));
  return [...shuffle(missed), ...shuffle(fresh), ...restSorted].slice(0, Math.max(1, limit));
};

/** Applies one quiz answer to a learned word (only the optional review fields change). */
export const applyQuizAnswer = (item: LearnedWord, known: boolean, now = Date.now()): LearnedWord => ({
  ...item,
  reviewCount: (asCount(item.reviewCount) ?? 0) + 1,
  correctCount: (asCount(item.correctCount) ?? 0) + (known ? 1 : 0),
  lastReviewedAt: now,
  lastResult: known ? 'known' : 'unknown',
});

export const speechLanguageFor = (isEnglish: boolean) => (isEnglish ? 'en-US' : 'tr-TR');
