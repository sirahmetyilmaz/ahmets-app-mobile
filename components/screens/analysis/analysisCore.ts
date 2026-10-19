/*
 * Shared, platform-independent text analysis logic (Metin Analizi).
 * Keep this file IDENTICAL in:
 *   ahmet-web/src/pages/analysis/analysisCore.ts
 *   recto/components/screens/analysis/analysisCore.ts
 */

// Very common Turkish (and a few English) function words; skipped when "stopwords" are hidden.
export const METIN_STOPWORDS = new Set([
  've', 'ile', 'bir', 'bu', 'şu', 'o', 'da', 'de', 'ki', 'mi', 'mı', 'mu', 'mü', 'ama', 'fakat', 'için', 'gibi', 'çok',
  'daha', 'en', 'ne', 'ya', 'veya', 'hem', 'ise', 'diye', 'kadar', 'sonra', 'önce', 'olan', 'olarak', 'her', 'şey',
  'ben', 'sen', 'biz', 'siz', 'onlar', 'bana', 'sana', 'onu', 'bunu', 'şunu', 'beni', 'seni', 'var', 'yok', 'değil',
  'the', 'and', 'for', 'with', 'that', 'this', 'are', 'was', 'you', 'a', 'an', 'of', 'to', 'in', 'is', 'it', 'on',
]);

export const MIN_TOP_WORD_LENGTH = 3;
// Explicit letter ranges instead of \p{L}: Unicode property escapes are not guaranteed on Hermes (React Native).
const LETTERS = 'A-Za-z\\u00AA\\u00B5\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u0370-\\u03FF\\u0400-\\u052F\\u0531-\\u0587\\u05D0-\\u05EA\\u0620-\\u064A\\u0671-\\u06D3\\u0900-\\u097F\\u0E00-\\u0E7F\\u1E00-\\u1FFF\\u3040-\\u30FF\\u3400-\\u9FFF\\uAC00-\\uD7AF';
const LETTER = new RegExp(`[${LETTERS}]`);
const LETTER_OR_DIGIT = new RegExp(`[${LETTERS}0-9]`);
const NON_LETTERS = new RegExp(`[^${LETTERS}]`, 'g');
const DIGIT = /[0-9]/;
const WORD_PATTERN = new RegExp(`[${LETTERS}0-9]+(?:['’][${LETTERS}]+)?`, 'g');
const VOWELS = /[aeıioöuüâîû]/g;

export type SentenceRange = { start: number; end: number; text: string; words: number };

export type TextStats = {
  chars: number;
  charsNoSpaces: number;
  words: number;
  uniqueWords: number;
  sentences: number;
  paragraphs: number;
  lines: number;
  readingMinutes: number;
  /** Words per sentence. */
  avgSentenceWords: number;
  /** Letters per word. */
  avgWordLetters: number;
  syllables: number;
  /** Ateşman readability (0–100) or null when the text is too short. */
  readability: number | null;
  /** unique / total word forms, 0–100. */
  lexicalDiversity: number;
  longestSentence: SentenceRange | null;
};

/** Whitespace separated tokens that contain at least one letter or digit. */
export const countWords = (text: string) => {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter((token) => LETTER_OR_DIGIT.test(token)).length;
};

/** Paragraphs are separated by at least one blank (whitespace-only) line. Same on web and mobile. */
export const countParagraphs = (text: string) =>
  text.trim() ? text.trim().split(/\n[ \t]*\r?\n\s*/).filter((part) => part.trim()).length : 0;

export const countLines = (text: string) => (text ? text.split('\n').length : 0);

/**
 * Sentences end with . ! ? … (repeated marks count once, closing quotes allowed) followed by whitespace,
 * or at a blank line. A trailing fragment without punctuation also counts.
 */
export const getSentenceRanges = (text: string): SentenceRange[] => {
  const ranges: SentenceRange[] = [];
  const pattern = /[.!?…]+["'”’»)\]]*(?=\s|$)|\n[ \t]*\r?\n/g;
  let cursor = 0;
  const push = (start: number, end: number) => {
    let from = start;
    let to = end;
    while (from < to && /\s/.test(text[from])) from += 1;
    while (to > from && /\s/.test(text[to - 1])) to -= 1;
    if (to <= from) return;
    const sentence = text.slice(from, to);
    if (!LETTER_OR_DIGIT.test(sentence)) return;
    ranges.push({ start: from, end: to, text: sentence, words: countWords(sentence) });
  };
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const end = match[0].startsWith('\n') ? match.index : match.index + match[0].length;
    push(cursor, end);
    cursor = match.index + match[0].length;
  }
  push(cursor, text.length);
  return ranges;
};

export const countSyllables = (word: string) => {
  const vowels = (toLowerTr(word).match(VOWELS) || []).length;
  return Math.max(1, vowels);
};

/** Lower-cased (tr-TR) word forms; "Ankara'da" counts as "ankara". */
export const extractWordForms = (text: string) =>
  (toLowerTr(text).match(WORD_PATTERN) || []).map((raw) => raw.split(/['’]/)[0]);

export const ATESMAN_LEVELS = [
  { min: 90, label: 'Çok kolay', tone: 'great' },
  { min: 70, label: 'Kolay', tone: 'good' },
  { min: 50, label: 'Orta güçlükte', tone: 'mid' },
  { min: 30, label: 'Zor', tone: 'hard' },
  { min: -Infinity, label: 'Çok zor', tone: 'veryhard' },
] as const;

export type ReadabilityTone = (typeof ATESMAN_LEVELS)[number]['tone'];

export const getReadabilityLevel = (score: number) => ATESMAN_LEVELS.find((level) => score >= level.min) || ATESMAN_LEVELS[ATESMAN_LEVELS.length - 1];

export const MIN_WORDS_FOR_READABILITY = 10;

export const analyzeText = (text: string): TextStats => {
  const words = countWords(text);
  const sentenceRanges = getSentenceRanges(text);
  const forms = extractWordForms(text);
  const letterWords = forms.filter((form) => LETTER.test(form));
  const letters = letterWords.reduce((sum, form) => sum + form.replace(NON_LETTERS, '').length, 0);
  const syllables = letterWords.reduce((sum, form) => sum + countSyllables(form), 0);
  const uniqueForms = new Set(forms);
  const sentences = sentenceRanges.length;
  let readability: number | null = null;
  if (letterWords.length >= MIN_WORDS_FOR_READABILITY && sentences > 0) {
    const raw = 198.825 - 40.175 * (syllables / letterWords.length) - 2.61 * (letterWords.length / sentences);
    readability = Math.max(0, Math.min(100, Math.round(raw)));
  }
  const longestSentence = sentenceRanges.reduce<SentenceRange | null>(
    (longest, range) => (!longest || range.words > longest.words ? range : longest),
    null,
  );
  return {
    chars: text.length,
    charsNoSpaces: text.replace(/\s/g, '').length,
    words,
    uniqueWords: uniqueForms.size,
    sentences,
    paragraphs: countParagraphs(text),
    lines: countLines(text),
    readingMinutes: words === 0 ? 0 : Math.max(1, Math.round(words / 200)),
    avgSentenceWords: sentences ? Math.round((words / sentences) * 10) / 10 : 0,
    avgWordLetters: letterWords.length ? Math.round((letters / letterWords.length) * 10) / 10 : 0,
    syllables,
    readability,
    lexicalDiversity: forms.length ? Math.round((uniqueForms.size / forms.length) * 100) : 0,
    longestSentence,
  };
};

export type WordFrequency = { word: string; count: number; percent: number };

/** Full frequency table. Percent is relative to all word forms (so it does not change with the filters). */
export const getWordFrequencies = (text: string, options: { hideStopwords: boolean; minLength?: number }): WordFrequency[] => {
  const forms = extractWordForms(text);
  const counts = new Map<string, number>();
  const minLength = options.minLength ?? 1;
  forms.forEach((word) => {
    if (word.length < minLength || /^\d+$/.test(word)) return;
    if (options.hideStopwords && METIN_STOPWORDS.has(word)) return;
    counts.set(word, (counts.get(word) || 0) + 1);
  });
  const total = forms.length || 1;
  return Array.from(counts.entries())
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'tr'))
    .map(([word, count]) => ({ word, count, percent: Math.round((count / total) * 1000) / 10 }));
};

export const buildFrequencyCsv = (rows: WordFrequency[]) => {
  const escape = (value: string) => (/[",\n;]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const lines = ['sozcuk,adet,yuzde', ...rows.map((row) => `${escape(row.word)},${row.count},${row.percent.toFixed(1)}`)];
  return `﻿${lines.join('\n')}\n`;
};

// ---------------------------------------------------------------------------
// Text tools (Turkish-correct)
// ---------------------------------------------------------------------------

// Manual i/İ and ı/I mapping: locale-aware case conversion is not reliable on every JS engine (Hermes).
export const toUpperTr = (text: string) => text.replace(/i/g, 'İ').replace(/ı/g, 'I').toUpperCase();
export const toLowerTr = (text: string) => text.replace(/İ/g, 'i').replace(/I/g, 'ı').toLowerCase();

const capitalizeFirst = (word: string) => {
  const chars = Array.from(word);
  const firstLetter = chars.findIndex((char) => LETTER.test(char));
  if (firstLetter < 0) return word;
  chars[firstLetter] = toUpperTr(chars[firstLetter]);
  return chars.join('');
};

/** "bugün. yarın!" -> "Bugün. Yarın!" (everything else lower-cased). */
export const toSentenceCaseTr = (text: string) => {
  const lower = toLowerTr(text);
  let result = '';
  let capitalizeNext = true;
  for (const char of lower) {
    if (capitalizeNext && LETTER.test(char)) {
      result += toUpperTr(char);
      capitalizeNext = false;
      continue;
    }
    if (/[.!?…]/.test(char) || char === '\n') capitalizeNext = true;
    else if (capitalizeNext && DIGIT.test(char)) capitalizeNext = false;
    result += char;
  }
  return result;
};

const TITLE_SMALL_WORDS = new Set(['ve', 'ile', 'veya', 'ya', 'da', 'de', 'ki', 'mi', 'mı', 'mu', 'mü', 'ama', 'fakat']);

/** Every word capitalized (Turkish İ/ı correct); short conjunctions stay lower-case except at line start. */
export const toTitleCaseTr = (text: string) =>
  text.split('\n').map((line) => {
    let isFirst = true;
    return line.split(/(\s+)/).map((part) => {
      if (!part || /^\s+$/.test(part)) return part;
      const lower = toLowerTr(part);
      const bare = lower.replace(NON_LETTERS, '');
      if (!isFirst && TITLE_SMALL_WORDS.has(bare)) return lower;
      if (LETTER.test(part)) isFirst = false;
      return capitalizeFirst(lower);
    }).join('');
  }).join('\n');

/** Collapses repeated spaces/tabs, trims every line, keeps at most one blank line between paragraphs. */
export const trimExtraSpaces = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Joins lines inside paragraphs; blank-line paragraph breaks are kept. */
export const removeLineBreaks = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n\s*/)
    .map((paragraph) => paragraph.replace(/\s*\n\s*/g, ' ').replace(/[^\S\n]{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const countMatches = (text: string, find: string, matchCase: boolean) => {
  if (!find) return 0;
  if (matchCase) {
    let count = 0;
    let index = text.indexOf(find);
    while (index >= 0) {
      count += 1;
      index = text.indexOf(find, index + find.length);
    }
    return count;
  }
  const haystack = toLowerTr(text);
  const needle = toLowerTr(find);
  // Lower-casing can change lengths (e.g. 'İ'), so fall back to a regex when it does.
  if (haystack.length !== text.length || needle.length !== find.length) {
    return (text.match(new RegExp(escapeRegExp(find), 'giu')) || []).length;
  }
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index >= 0) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
};

export const replaceAllText = (text: string, find: string, replacement: string, matchCase: boolean) => {
  if (!find) return text;
  if (matchCase) return text.split(find).join(replacement);
  const haystack = toLowerTr(text);
  const needle = toLowerTr(find);
  if (haystack.length !== text.length || needle.length !== find.length) {
    return text.replace(new RegExp(escapeRegExp(find), 'giu'), () => replacement);
  }
  let result = '';
  let cursor = 0;
  let index = haystack.indexOf(needle);
  while (index >= 0) {
    result += text.slice(cursor, index) + replacement;
    cursor = index + needle.length;
    index = haystack.indexOf(needle, cursor);
  }
  return result + text.slice(cursor);
};

// ---------------------------------------------------------------------------
// Character-limit targets
// ---------------------------------------------------------------------------

// GSM 03.38 basic character set (plus the extension table, which costs 2 characters).
const GSM_BASIC = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENDED = '^{}\\[~]|€';

export type SmsInfo = { unicode: boolean; units: number; perMessage: number; messages: number };

export const getSmsInfo = (text: string): SmsInfo => {
  let unicode = false;
  let units = 0;
  for (const char of text) {
    if (GSM_BASIC.includes(char)) units += 1;
    else if (GSM_EXTENDED.includes(char)) units += 2;
    else {
      unicode = true;
      break;
    }
  }
  if (unicode) units = Array.from(text).reduce((sum, char) => sum + (char.length > 1 ? 2 : 1), 0);
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  const messages = units === 0 ? 0 : units <= single ? 1 : Math.ceil(units / multi);
  return { unicode, units, perMessage: messages > 1 ? multi : single, messages };
};

export type CharTarget = { id: string; label: string; limit: number; used: number; note?: string };

export const getCharTargets = (text: string): CharTarget[] => {
  const codePoints = Array.from(text).length;
  const sms = getSmsInfo(text);
  return [
    { id: 'x', label: 'X (Twitter)', limit: 280, used: codePoints },
    {
      id: 'sms',
      label: 'SMS',
      limit: sms.unicode ? 70 : 160,
      used: sms.units,
      note: sms.unicode
        ? `Türkçe/özel karakter var: SMS başına 70 karakter${sms.messages > 1 ? ` · ${sms.messages} SMS` : ''}`
        : sms.messages > 1 ? `${sms.messages} SMS` : undefined,
    },
    { id: 'meta', label: 'Meta açıklaması', limit: 160, used: codePoints },
  ];
};
