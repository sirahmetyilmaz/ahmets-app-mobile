/*
 * "Bu akşam ne izlesem?" — pure candidate filtering shared by web and mobile. KEEP IDENTICAL:
 *   web:    ahmet-web/src/pages/sinema/tonightPicker.ts
 *   mobile: recto/components/screens/sinema/tonightPicker.ts
 * Read-only over the cinema list: it never changes items (starting one goes through the page's
 * normal status change).
 */

export type TonightType = 'any' | 'Film' | 'Dizi';
/** Film length: short ≤ 100 min, medium ≤ 140 min. Series are not limited (episodes are short). */
export type TonightTime = 'any' | 'short' | 'medium';
export type TonightMood = 'any' | 'light' | 'deep' | 'tense' | 'action';
export type TonightSource = 'watchlist' | 'watching' | 'rewatch';

export type TonightFilters = {
  type: TonightType;
  time: TonightTime;
  mood: TonightMood;
  sources: TonightSource[];
};

export const DEFAULT_TONIGHT_FILTERS: TonightFilters = { type: 'any', time: 'any', mood: 'any', sources: ['watchlist'] };

export const TONIGHT_TYPE_LABELS: Record<TonightType, string> = { any: 'Fark etmez', Film: 'Film', Dizi: 'Dizi' };
export const TONIGHT_TIME_LABELS: Record<TonightTime, string> = { any: 'Fark etmez', short: '≤ 1 sa 40 dk', medium: '≤ 2 sa 20 dk' };
export const TONIGHT_MOOD_LABELS: Record<TonightMood, string> = {
  any: 'Fark etmez',
  light: 'Hafif / eğlenceli',
  deep: 'Ağır / düşündüren',
  tense: 'Gerilim / korku',
  action: 'Aksiyon / macera',
};
export const TONIGHT_SOURCE_LABELS: Record<TonightSource, string> = {
  watchlist: 'İzleyeceklerim',
  watching: 'Yarım kalanlar',
  rewatch: 'Tekrar izlemelik',
};

const TIME_LIMITS: Record<Exclude<TonightTime, 'any'>, number> = { short: 100, medium: 140 };

// Genre words in Turkish and English (TMDb / OMDb names), matched as substrings of each genre.
const MOOD_KEYWORDS: Record<Exclude<TonightMood, 'any'>, string[]> = {
  light: ['komedi', 'comedy', 'animasyon', 'animation', 'aile', 'family', 'romantik', 'romance', 'müzik', 'music', 'fantastik', 'fantasy', 'kids', 'çocuk'],
  deep: ['dram', 'drama', 'tarih', 'history', 'savaş', 'war', 'belgesel', 'documentary', 'biyografi', 'biography'],
  tense: ['gerilim', 'thriller', 'korku', 'horror', 'gizem', 'mystery', 'suç', 'crime'],
  action: ['aksiyon', 'action', 'macera', 'adventure', 'bilim kurgu', 'bilim-kurgu', 'sci-fi', 'science fiction', 'western'],
};

/** Minimal shape both apps' cinema items satisfy. */
export type TonightItem = {
  id: string;
  title: string;
  category: 'Film' | 'Dizi';
  status: 'İzleyeceğim' | 'İzliyorum' | 'İzledim';
  genre?: string;
  duration?: string;
  wouldRevisit?: boolean;
};

/** Film runtime in minutes from "2h 15min", "2 sa 15 dk", "135 dk", "135", "2:15"; null when unknown. */
export const durationMinutes = (value?: string): number | null => {
  const text = (value || '').trim().toLocaleLowerCase('tr-TR');
  if (!text) return null;
  const colon = text.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);
  if (colon) return Number(colon[1]) * 60 + Number(colon[2]);
  const hours = text.match(/(\d+)\s*(h|sa|saat|hour)/);
  const minutes = text.match(/(\d+)\s*(m|min|dk|dakika)/);
  if (hours || minutes) {
    const total = (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0);
    return total > 0 ? total : null;
  }
  const plain = text.match(/^(\d{2,3})$/);
  return plain ? Number(plain[1]) : null;
};

const genreTokens = (genre?: string) =>
  (genre || '').split(',').map((token) => token.trim().toLocaleLowerCase('tr-TR')).filter(Boolean);

export const matchesMood = (genre: string | undefined, mood: TonightMood) => {
  if (mood === 'any') return true;
  const keywords = MOOD_KEYWORDS[mood];
  return genreTokens(genre).some((token) => keywords.some((keyword) => token.includes(keyword)));
};

const matchesSource = (item: TonightItem, sources: TonightSource[]) =>
  (sources.includes('watchlist') && item.status === 'İzleyeceğim')
  || (sources.includes('watching') && item.status === 'İzliyorum')
  || (sources.includes('rewatch') && item.status === 'İzledim' && Boolean(item.wouldRevisit));

export type TonightResult<T extends TonightItem> = {
  candidates: T[];
  /** Films left out because their length is unknown (only when a time limit is set). */
  noDuration: number;
  /** Items left out because they have no genre (only when a mood is set). */
  noGenre: number;
};

export const filterTonightCandidates = <T extends TonightItem>(items: T[], filters: TonightFilters): TonightResult<T> => {
  let noDuration = 0;
  let noGenre = 0;
  const candidates = items.filter((item) => {
    if (!matchesSource(item, filters.sources)) return false;
    if (filters.type !== 'any' && item.category !== filters.type) return false;
    if (filters.time !== 'any' && item.category === 'Film') {
      const minutes = durationMinutes(item.duration);
      if (minutes === null) {
        noDuration += 1;
        return false;
      }
      if (minutes > TIME_LIMITS[filters.time]) return false;
    }
    if (filters.mood !== 'any') {
      if (!genreTokens(item.genre).length) {
        noGenre += 1;
        return false;
      }
      if (!matchesMood(item.genre, filters.mood)) return false;
    }
    return true;
  });
  return { candidates, noDuration, noGenre };
};

/** The wheel stays readable: at most this many slices (a random sample of the candidates). */
export const TONIGHT_WHEEL_MAX = 24;

/** Random sample (Fisher–Yates) of up to `max` items; the full list when it is small enough. */
export const sampleForWheel = <T,>(items: T[], max = TONIGHT_WHEEL_MAX, random: () => number = Math.random): T[] => {
  const pool = [...items];
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap], pool[index]];
  }
  return pool.slice(0, max);
};

/** Defensive parse of the device-local saved filters. */
export const normalizeTonightFilters = (raw: unknown): TonightFilters => {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const pick = <K extends string>(candidate: unknown, allowed: Record<K, string>, fallback: K): K =>
    typeof candidate === 'string' && candidate in allowed ? (candidate as K) : fallback;
  const sources = Array.isArray(value.sources)
    ? (value.sources.filter((source) => typeof source === 'string' && source in TONIGHT_SOURCE_LABELS) as TonightSource[])
    : [];
  return {
    type: pick(value.type, TONIGHT_TYPE_LABELS, 'any'),
    time: pick(value.time, TONIGHT_TIME_LABELS, 'any'),
    mood: pick(value.mood, TONIGHT_MOOD_LABELS, 'any'),
    sources: sources.length ? Array.from(new Set(sources)) : [...DEFAULT_TONIGHT_FILTERS.sources],
  };
};
