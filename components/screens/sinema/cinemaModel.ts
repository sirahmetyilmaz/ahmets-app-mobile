/*
 * Sinema model (mobile). Data rules are IDENTICAL to the web app
 * (ahmet-web src/app/shared.tsx normalizeCinemaItem + src/pages/sinema/cinemaModel.ts):
 * - The normalizer never deletes data: unknown fields are preserved ({...item}), dates / rating /
 *   note are kept on every status, and no date is invented (an "İzledim" item may have no dates).
 * - Personal rating: any number 0–10 (decimals allowed, never rounded); anything else is "no rating".
 * - Only an explicit user status change (applyCinemaStatusChange) clears dates, with undo in the UI.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { fetchWithWorkerAuth, isWorkerAuthRequiredError, OMDB_API_URL, TMDB_DISCOVER_API_URL, WORKER_BASE_URL } from '@/utils/workerApi';

export const CINEMA_STORAGE_KEY = '@Sinema:list';
/** Device-local UI preferences (not synced, not in SYNC_STORAGE_KEYS). */
export const SINEMA_UI_PREFS_KEY = '@Sinema:uiPrefs';

export type CinemaType = 'Film' | 'Dizi';
export type CinemaStatus = 'İzleyeceğim' | 'İzliyorum' | 'İzledim';
export const CINEMA_STATUSES: CinemaStatus[] = ['İzleyeceğim', 'İzliyorum', 'İzledim'];

export interface CinemaItem {
  id: string;
  title: string;
  category: CinemaType;
  year?: string;
  duration?: string;
  genre?: string;
  imdbRating?: string;
  coverUrl?: string;
  status: CinemaStatus;
  personalRating?: number;
  isFavorite?: boolean;
  wouldRevisit?: boolean;
  note?: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** Optional TMDb match (set when added from TMDb or matched in the detail sheet). */
  tmdbId?: number;
  tmdbType?: 'movie' | 'tv';
  /** Optional IMDb id (tt…), set when added from OMDb search. */
  imdbId?: string;
  /** Optional series episode progress; read it only through readCinemaProgress (validates). */
  progress?: unknown;
}

/* ---------------- Normalization (keep identical to web) ---------------- */

export const normalizeUrl = (url?: string) => {
  if (typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed || trimmed === 'N/A') return undefined;
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  return trimmed.replace('http://', 'https://');
};

const parseKnownCinemaStatus = (status?: string): CinemaStatus | null => {
  const normalized = (status || '').trim().toLocaleLowerCase('tr-TR');
  if (normalized === 'izleyeceğim' || normalized === 'i̇zleyeceğim' || normalized === 'izleyecegim' || normalized === 'watchlist' || normalized === 'to watch') return 'İzleyeceğim';
  if (normalized === 'izliyorum' || normalized === 'i̇zliyorum' || normalized === 'watching') return 'İzliyorum';
  if (normalized === 'izledim' || normalized === 'i̇zledim' || normalized === 'watched') return 'İzledim';
  return null;
};

export const normalizeCinemaCategory = (value?: string): CinemaType => {
  const lower = (value || '').toLocaleLowerCase('tr-TR');
  return lower.includes('dizi') || lower.includes('series') ? 'Dizi' : 'Film';
};

const formatMinutesLabel = (totalMinutes: number) => {
  const safeMinutes = Math.max(0, Math.floor(totalMinutes));
  const hour = Math.floor(safeMinutes / 60);
  const minute = safeMinutes % 60;
  if (hour > 0 && minute > 0) return `${hour}h ${minute}min`;
  if (hour > 0) return `${hour}h`;
  return `${minute}min`;
};

export const normalizeDurationByCategory = (value: string | undefined, category: CinemaType) => {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return undefined;
  const lower = raw.toLocaleLowerCase('tr-TR');
  if (category === 'Dizi') {
    const seasonMatch = lower.match(/(\d+)/);
    if (seasonMatch) {
      const seasonCount = Number(seasonMatch[1]);
      if (seasonCount > 0) return `${seasonCount} sezon`;
    }
    return raw;
  }
  const hourMatch = lower.match(/(\d+)\s*(h|sa|saat)/);
  const minuteMatch = lower.match(/(\d+)\s*(m|min|dk|dakika)/);
  const colonMatch = lower.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);
  if (colonMatch) return formatMinutesLabel((Number(colonMatch[1]) * 60) + Number(colonMatch[2]));
  if (hourMatch || minuteMatch) {
    const hour = hourMatch ? Number(hourMatch[1]) : 0;
    const minute = minuteMatch ? Number(minuteMatch[1]) : 0;
    return formatMinutesLabel((hour * 60) + minute);
  }
  const onlyNumber = lower.match(/^(\d+)$/);
  if (onlyNumber) return formatMinutesLabel(Number(onlyNumber[1]));
  return raw;
};

export const parseDurationToMinutes = (duration?: string) => {
  if (!duration) return undefined;
  const lower = duration.toLocaleLowerCase('tr-TR').trim();
  const hourMatch = lower.match(/(\d+)\s*(h|sa|saat)/);
  const minuteMatch = lower.match(/(\d+)\s*(m|min|dk|dakika)/);
  const colonMatch = lower.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);
  if (colonMatch) return (Number(colonMatch[1]) * 60) + Number(colonMatch[2]);
  if (hourMatch || minuteMatch) return ((hourMatch ? Number(hourMatch[1]) : 0) * 60) + (minuteMatch ? Number(minuteMatch[1]) : 0);
  const onlyNumber = lower.match(/^(\d+)$/);
  return onlyNumber ? Number(onlyNumber[1]) : undefined;
};

const toCinemaTimestamp = (value: unknown): number | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) return numeric > 0 ? numeric : undefined;
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
};

const toCinemaText = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
};

/** Personal rating: 0–10, decimals kept as entered (no rounding). */
export const normalizeCinemaRating = (value: unknown): number | undefined => {
  let numeric: number;
  if (typeof value === 'number') {
    numeric = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim().replace(',', '.');
    if (!trimmed) return undefined;
    numeric = Number(trimmed);
  } else {
    return undefined;
  }
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 10) return undefined;
  return numeric;
};

/**
 * `index` is the item's position in the stored list. An item without a usable id then gets the same
 * deterministic fallback id on every device and in the web app (`legacy-${index}-${title}`).
 */
export const normalizeCinemaItem = (input: Partial<CinemaItem> | null | undefined, index?: number): CinemaItem | null => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const item = input as Partial<CinemaItem> & Record<string, unknown>;
  const title = toCinemaText(item.title) || '';
  if (!title) return null;
  const category = normalizeCinemaCategory(typeof item.category === 'string' ? item.category : undefined);
  const startedAt = toCinemaTimestamp(item.startedAt);
  const finishedAt = toCinemaTimestamp(item.finishedAt);
  const personalRating = normalizeCinemaRating(item.personalRating);
  const status = parseKnownCinemaStatus(typeof item.status === 'string' ? item.status : undefined) || (
    finishedAt
      ? 'İzledim'
      : startedAt
        ? 'İzliyorum'
        : personalRating !== undefined || item.wouldRevisit
          ? 'İzledim'
          : 'İzleyeceğim'
  );
  const rawCover = typeof item.coverUrl === 'string' ? item.coverUrl.trim() : '';
  const tmdbId = Number(item.tmdbId);
  const rawId = typeof item.id === 'string' ? item.id : typeof item.id === 'number' ? String(item.id) : '';
  return {
    ...item,
    id: rawId || (typeof index === 'number' ? `legacy-${index}-${String(title).trim()}` : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`),
    title,
    category,
    year: toCinemaText(item.year),
    duration: normalizeDurationByCategory(toCinemaText(item.duration), category),
    genre: toCinemaText(item.genre),
    imdbRating: toCinemaText(item.imdbRating),
    coverUrl: normalizeUrl(rawCover) || (rawCover && rawCover !== 'N/A' ? rawCover : undefined),
    status,
    personalRating,
    isFavorite: Boolean(item.isFavorite),
    wouldRevisit: Boolean(item.wouldRevisit),
    note: toCinemaText(item.note),
    createdAt: toCinemaTimestamp(item.createdAt) ?? Date.now(),
    startedAt,
    finishedAt,
    tmdbId: Number.isInteger(tmdbId) && tmdbId > 0 ? tmdbId : undefined,
    tmdbType: item.tmdbType === 'movie' || item.tmdbType === 'tv' ? item.tmdbType : undefined,
    imdbId: toCinemaText(item.imdbId),
  };
};

export const normalizeCinemaList = (stored: unknown): CinemaItem[] => (Array.isArray(stored) ? stored : [])
  .map((entry, index) => normalizeCinemaItem(entry as Partial<CinemaItem>, index))
  .filter((item): item is CinemaItem => item !== null);

/** Explicit status change (same rules as web applyCinemaStatusChange). */
export const applyCinemaStatusChange = (item: CinemaItem, status: CinemaStatus, now = Date.now()): CinemaItem => {
  if (status === item.status) return item;
  if (status === 'İzleyeceğim') return { ...item, status, startedAt: undefined, finishedAt: undefined };
  if (status === 'İzliyorum') return { ...item, status, startedAt: item.startedAt ?? now, finishedAt: undefined };
  return { ...item, status, finishedAt: item.finishedAt ?? now };
};

export const cinemaDatesDropped = (previous: CinemaItem, next: CinemaItem) =>
  Boolean((previous.startedAt && !next.startedAt) || (previous.finishedAt && !next.finishedAt));

export const nextCinemaStatus = (status: CinemaStatus): CinemaStatus => {
  if (status === 'İzleyeceğim') return 'İzliyorum';
  if (status === 'İzliyorum') return 'İzledim';
  return 'İzleyeceğim';
};

/* ---------------- Series episode progress — KEEP IDENTICAL to web cinemaModel.ts ---------------- */

/**
 * Optional `progress` on "Dizi" items: the last watched episode `{ season, episode }` plus the
 * series totals from TMDb when known (`totalSeasons`, `totalEpisodes` = all seasons) and the
 * episode count per season (`seasonEpisodes`, index = season - 1, 0 = unknown). It is only
 * read through readCinemaProgress (an invalid stored value counts as "no progress" and is left
 * untouched until the user sets a new one). Writing keeps unknown keys of the stored object.
 */
export const CINEMA_PROGRESS_MAX_SEASON = 99;
export const CINEMA_PROGRESS_MAX_EPISODE = 9999;

export type CinemaProgress = { season: number; episode: number; totalSeasons?: number; totalEpisodes?: number; seasonEpisodes?: number[] };
type CinemaItemWithProgress = CinemaItem & { progress?: unknown };

/** Positive whole number in 1..max (number or digit-only string); otherwise undefined. */
export const normalizeProgressNumber = (value: unknown, max: number): number | undefined => {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d{1,6}\s*$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(numeric) && numeric >= 1 && numeric <= max ? numeric : undefined;
};

/** Valid per-season episode counts (<= 99 whole numbers 0..9999); anything else is undefined. */
const normalizeSeasonEpisodes = (value: unknown): number[] | undefined => {
  if (!Array.isArray(value) || value.length === 0 || value.length > CINEMA_PROGRESS_MAX_SEASON) return undefined;
  if (!value.every((entry) => typeof entry === 'number' && Number.isInteger(entry) && entry >= 0 && entry <= CINEMA_PROGRESS_MAX_EPISODE)) return undefined;
  return value.slice() as number[];
};

export const readCinemaProgress = (item: unknown): CinemaProgress | undefined => {
  if (!item || typeof item !== 'object') return undefined;
  const raw = (item as { progress?: unknown }).progress;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const season = normalizeProgressNumber(source.season, CINEMA_PROGRESS_MAX_SEASON);
  const episode = normalizeProgressNumber(source.episode, CINEMA_PROGRESS_MAX_EPISODE);
  if (!season || !episode) return undefined;
  const totalSeasons = normalizeProgressNumber(source.totalSeasons, CINEMA_PROGRESS_MAX_SEASON);
  const totalEpisodes = normalizeProgressNumber(source.totalEpisodes, CINEMA_PROGRESS_MAX_EPISODE);
  const seasonEpisodes = normalizeSeasonEpisodes(source.seasonEpisodes);
  return {
    season,
    episode,
    ...(totalSeasons ? { totalSeasons } : {}),
    ...(totalEpisodes ? { totalEpisodes } : {}),
    ...(seasonEpisodes ? { seasonEpisodes } : {}),
  };
};

/** Builds `seasonEpisodes` from TMDb details (`[{ season, episodes }]`); undefined when nothing usable. */
export const seasonEpisodesFromDetails = (details: { seasonEpisodes?: unknown } | null | undefined): number[] | undefined => {
  const list = details?.seasonEpisodes;
  if (!Array.isArray(list)) return undefined;
  const counts: number[] = [];
  list.forEach((entry) => {
    const season = normalizeProgressNumber((entry as { season?: unknown } | null)?.season, CINEMA_PROGRESS_MAX_SEASON);
    const episodes = normalizeProgressNumber((entry as { episodes?: unknown } | null)?.episodes, CINEMA_PROGRESS_MAX_EPISODE);
    if (!season || !episodes) return;
    while (counts.length < season) counts.push(0);
    counts[season - 1] = episodes;
  });
  return counts.some((count) => count > 0) ? counts : undefined;
};

/** Known episode count of a season (1-based) or undefined. */
export const knownSeasonEpisodes = (progress: CinemaProgress | undefined, season: number): number | undefined => {
  const count = progress?.seasonEpisodes?.[season - 1];
  return count && count > 0 ? count : undefined;
};

/** Whether a season after `season` exists (false only when it is known not to). */
export const hasNextCinemaSeason = (progress: CinemaProgress | undefined, season = progress?.season ?? 0): boolean => {
  if (!progress || season >= CINEMA_PROGRESS_MAX_SEASON) return false;
  if (progress.totalSeasons) return season < progress.totalSeasons;
  if (progress.seasonEpisodes) return (progress.seasonEpisodes[season] ?? 0) > 0;
  return true;
};

/** "S2 · B5" (episodeLetter "E" for English). */
export const formatCinemaProgress = (progress: CinemaProgress, episodeLetter = 'B') => `S${progress.season} · ${episodeLetter}${progress.episode}`;

export type CinemaAdvance =
  | { kind: 'next'; progress: CinemaProgress }
  | { kind: 'finished' }
  | { kind: 'limit' };

/**
 * "+1 episode". No progress yet -> S1 · B1. If the current season's count is known and the episode
 * is at/after it: next season's first episode when a next season exists, otherwise "finished"
 * (the last episode of the series). Unknown counts -> plain +1. "limit" at the sanity limits.
 */
export const advanceEpisodeProgress = (current?: CinemaProgress): CinemaAdvance => {
  if (!current) return { kind: 'next', progress: { season: 1, episode: 1 } };
  const count = knownSeasonEpisodes(current, current.season);
  if (count && current.episode >= count) {
    if (!hasNextCinemaSeason(current)) return { kind: 'finished' };
    if (current.season >= CINEMA_PROGRESS_MAX_SEASON) return { kind: 'limit' };
    return { kind: 'next', progress: { ...current, season: current.season + 1, episode: 1 } };
  }
  if (current.episode >= CINEMA_PROGRESS_MAX_EPISODE) return { kind: 'limit' };
  return { kind: 'next', progress: { ...current, episode: current.episode + 1 } };
};

/** First episode of the next season. Null without progress, at the sanity limit or when no next season exists. */
export const nextSeasonProgress = (current?: CinemaProgress): CinemaProgress | null => {
  if (!current || !hasNextCinemaSeason(current)) return null;
  return { ...current, season: current.season + 1, episode: 1 };
};

/**
 * Sets the episode progress (undefined clears it). Setting progress on an "İzleyeceğim" item moves
 * it to "İzliyorum" through applyCinemaStatusChange; other statuses are kept. Invalid values are
 * rejected (item returned unchanged).
 */
export const applyCinemaProgress = (item: CinemaItem, progress: CinemaProgress | undefined, now = Date.now()): CinemaItem => {
  const current = item as CinemaItemWithProgress;
  if (!progress) {
    if (current.progress === undefined) return item;
    return { ...current, progress: undefined } as CinemaItem;
  }
  const valid = readCinemaProgress({ progress });
  if (!valid) return item;
  const stored = current.progress && typeof current.progress === 'object' && !Array.isArray(current.progress)
    ? current.progress as Record<string, unknown>
    : {};
  const base = item.status === 'İzleyeceğim' ? applyCinemaStatusChange(item, 'İzliyorum', now) : item;
  return { ...base, progress: { ...stored, ...valid } } as CinemaItem;
};

/* ---------------- Display helpers ---------------- */

export const isDisplayableCover = (url?: string) => Boolean(url && /^https:\/\//i.test(url));

export const formatCinemaRating = (value?: number) => (typeof value === 'number'
  ? (Number.isInteger(value) ? String(value) : value.toLocaleString('tr-TR', { maximumFractionDigits: 2 }))
  : '');

export const formatCinemaDate = (value?: number) => (value
  ? new Date(value).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' })
  : '');

export const cinemaMetaLine = (item: CinemaItem) => [item.year, item.category, item.duration].filter(Boolean).join(' · ');

export const splitGenres = (genre?: string) => (genre || '').split(',').map((token) => token.trim()).filter(Boolean);

export const statusEnglish = (status: CinemaStatus | 'Tümü') => (status === 'Tümü' ? 'All' : status === 'İzleyeceğim' ? 'Watchlist' : status === 'İzliyorum' ? 'Watching' : 'Watched');

const GENRE_TR: Record<string, string> = {
  action: 'Aksiyon', adventure: 'Macera', animation: 'Animasyon', biography: 'Biyografi', comedy: 'Komedi', crime: 'Polisiye',
  documentary: 'Belgesel', drama: 'Dram', family: 'Aile', fantasy: 'Fantastik', history: 'Tarih', horror: 'Korku', music: 'Müzik',
  musical: 'Müzikal', mystery: 'Gizem', romance: 'Romantik', 'sci-fi': 'Bilim Kurgu', 'science fiction': 'Bilim Kurgu',
  thriller: 'Gerilim', war: 'Savaş', western: 'Western', sport: 'Spor', kids: 'Çocuk', reality: 'Realite', news: 'Haber',
  soap: 'Pembe Dizi', talk: 'Talk Show', politics: 'Politika', 'tv movie': 'TV Filmi',
};

/** Display-only translation; stored genre text is never changed. */
export const translateGenreToken = (token: string, language: string) => (language === 'tr' ? GENRE_TR[token.trim().toLocaleLowerCase('tr-TR')] || token : token);
export const translateGenreText = (text: string | undefined, language: string) => (text ? splitGenres(text).map((token) => translateGenreToken(token, language)).join(', ') : '');

/* ---------------- Sorting ---------------- */

export type CinemaSort = 'newest' | 'oldest' | 'title' | 'imdbDesc' | 'imdbAsc' | 'yearDesc' | 'yearAsc' | 'personalDesc' | 'personalAsc' | 'favoriteFirst' | 'rewatchFirst' | 'finishedDesc';
export const CINEMA_SORT_OPTIONS: { key: CinemaSort; tr: string; en: string }[] = [
  { key: 'newest', tr: 'Eklenme: yeni', en: 'Added: newest' },
  { key: 'oldest', tr: 'Eklenme: eski', en: 'Added: oldest' },
  { key: 'finishedDesc', tr: 'Son izlenenler', en: 'Recently watched' },
  { key: 'personalDesc', tr: 'Benim puanım: yüksek', en: 'My rating: high' },
  { key: 'personalAsc', tr: 'Benim puanım: düşük', en: 'My rating: low' },
  { key: 'imdbDesc', tr: 'IMDb: yüksek', en: 'IMDb: high' },
  { key: 'imdbAsc', tr: 'IMDb: düşük', en: 'IMDb: low' },
  { key: 'yearDesc', tr: 'Yapım yılı: yeni', en: 'Year: newest' },
  { key: 'yearAsc', tr: 'Yapım yılı: eski', en: 'Year: oldest' },
  { key: 'title', tr: 'Ada göre', en: 'By title' },
  { key: 'favoriteFirst', tr: 'Favoriler önce', en: 'Favorites first' },
  { key: 'rewatchFirst', tr: 'Tekrar izlerim önce', en: 'Rewatch first' },
];

const yearOf = (value?: string) => Number(String(value || '').match(/\d{4}/)?.[0] || 0);

export const sortCinemaItems = (items: CinemaItem[], sortBy: CinemaSort) => {
  const ratingOf = (item: CinemaItem) => (typeof item.personalRating === 'number' ? item.personalRating : -1);
  const imdbOf = (item: CinemaItem) => {
    const value = Number(String(item.imdbRating || '').replace(',', '.'));
    return Number.isFinite(value) ? value : 0;
  };
  return [...items].sort((a, b) => {
    switch (sortBy) {
      case 'oldest': return a.createdAt - b.createdAt;
      case 'title': return a.title.localeCompare(b.title, 'tr');
      case 'imdbDesc': return imdbOf(b) - imdbOf(a) || b.createdAt - a.createdAt;
      case 'imdbAsc': return imdbOf(a) - imdbOf(b) || b.createdAt - a.createdAt;
      case 'yearDesc': return yearOf(b.year) - yearOf(a.year) || b.createdAt - a.createdAt;
      case 'yearAsc': return yearOf(a.year) - yearOf(b.year) || b.createdAt - a.createdAt;
      case 'personalDesc': return ratingOf(b) - ratingOf(a) || b.createdAt - a.createdAt;
      case 'personalAsc': {
        const left = ratingOf(a) < 0 ? 11 : ratingOf(a);
        const right = ratingOf(b) < 0 ? 11 : ratingOf(b);
        return left - right || b.createdAt - a.createdAt;
      }
      case 'favoriteFirst': return Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)) || b.createdAt - a.createdAt;
      case 'rewatchFirst': return Number(Boolean(b.wouldRevisit)) - Number(Boolean(a.wouldRevisit)) || b.createdAt - a.createdAt;
      case 'finishedDesc': return (b.finishedAt || 0) - (a.finishedAt || 0) || b.createdAt - a.createdAt;
      default: return b.createdAt - a.createdAt;
    }
  });
};

/* ---------------- UI prefs (device-local) ---------------- */

export type CinemaUiPrefs = {
  statusFilter: 'Tümü' | CinemaStatus;
  categoryFilter: 'Tümü' | CinemaType;
  genreFilter: string;
  sortBy: CinemaSort;
  view: 'list' | 'grid';
  favoritesOnly: boolean;
};

export const DEFAULT_CINEMA_UI_PREFS: CinemaUiPrefs = { statusFilter: 'Tümü', categoryFilter: 'Tümü', genreFilter: 'Tümü', sortBy: 'newest', view: 'list', favoritesOnly: false };

export const loadCinemaUiPrefs = async (): Promise<CinemaUiPrefs> => {
  try {
    const raw = await AsyncStorage.getItem(SINEMA_UI_PREFS_KEY);
    if (!raw) return DEFAULT_CINEMA_UI_PREFS;
    const parsed = JSON.parse(raw) as Partial<CinemaUiPrefs>;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_CINEMA_UI_PREFS;
    return {
      statusFilter: parsed.statusFilter === 'Tümü' || CINEMA_STATUSES.includes(parsed.statusFilter as CinemaStatus) ? parsed.statusFilter as CinemaUiPrefs['statusFilter'] : 'Tümü',
      categoryFilter: parsed.categoryFilter === 'Film' || parsed.categoryFilter === 'Dizi' ? parsed.categoryFilter : 'Tümü',
      genreFilter: typeof parsed.genreFilter === 'string' && parsed.genreFilter ? parsed.genreFilter : 'Tümü',
      sortBy: CINEMA_SORT_OPTIONS.some((option) => option.key === parsed.sortBy) ? parsed.sortBy as CinemaSort : 'newest',
      view: parsed.view === 'grid' ? 'grid' : 'list',
      favoritesOnly: Boolean(parsed.favoritesOnly),
    };
  } catch {
    return DEFAULT_CINEMA_UI_PREFS;
  }
};

export const saveCinemaUiPrefs = (prefs: CinemaUiPrefs) => {
  AsyncStorage.setItem(SINEMA_UI_PREFS_KEY, JSON.stringify(prefs)).catch(() => undefined);
};

/* ---------------- Network (worker) ---------------- */

/** Builds a query string without relying on URLSearchParams.set (limited on some RN runtimes). */
const buildQuery = (params: Record<string, string | number | undefined>) => Object.entries(params)
  .filter(([, value]) => value !== undefined && value !== '')
  .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  .join('&');

export class CinemaServiceError extends Error {
  kind: 'config' | 'not-deployed' | 'not-found' | 'auth' | 'network' | 'server';
  constructor(kind: CinemaServiceError['kind'], message: string) {
    super(message);
    this.kind = kind;
    this.name = 'CinemaServiceError';
  }
}

type Tx = (tr: string, en: string) => string;

const requestWorkerJson = async (url: string, tx: Tx) => {
  let response: Response;
  try {
    response = await fetchWithWorkerAuth(url);
  } catch (error) {
    if (isWorkerAuthRequiredError(error)) throw new CinemaServiceError('auth', tx('Bu özellik için hesabınla giriş yapmalısın.', 'Sign in with your account to use this feature.'));
    throw new CinemaServiceError('network', tx('Bağlantı kurulamadı. İnternetini kontrol edip tekrar dene.', 'Could not connect. Check your internet and try again.'));
  }
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (response.status === 404 && payload?.message === 'Not found') {
    throw new CinemaServiceError('not-deployed', tx('Bu özellik sunucuda henüz etkin değil (Worker güncellemesi bekleniyor). Daha sonra tekrar dene.', 'This feature is not enabled on the server yet. Try again later.'));
  }
  if (response.status === 404) throw new CinemaServiceError('not-found', String(payload?.message || tx('Kayıt bulunamadı.', 'Not found.')));
  if (response.status === 401 || response.status === 403) throw new CinemaServiceError('auth', tx('Oturum doğrulanamadı. Yeniden giriş yapmayı dene.', 'Session could not be verified. Try signing in again.'));
  if (!response.ok) throw new CinemaServiceError('server', String(payload?.message || tx(`İstek başarısız (${response.status}).`, `Request failed (${response.status}).`)));
  return payload;
};

export type CinemaSuggestion = {
  key: string;
  source: 'omdb' | 'tmdb';
  title: string;
  year?: string;
  poster?: string;
  category: CinemaType;
  genre?: string;
  tmdbRating?: string;
  score?: number;
  yearSort?: number;
  imdbId?: string;
  tmdbId?: number;
  tmdbType?: 'movie' | 'tv';
};

export const searchOmdb = async (query: string, tx: Tx): Promise<CinemaSuggestion[]> => {
  if (!OMDB_API_URL) throw new CinemaServiceError('config', tx('Film arama için Worker adresi tanımlı değil.', 'Movie search needs a Worker URL.'));
  const payload = await requestWorkerJson(`${OMDB_API_URL}?${buildQuery({ s: query })}`, tx);
  const rows: { imdbID?: string; Title?: string; Year?: string; Poster?: string; Type?: string }[] = Array.isArray(payload?.Search) ? payload.Search : [];
  const seen = new Set<string>();
  const results: CinemaSuggestion[] = [];
  rows.forEach((row) => {
    if (!row.imdbID || !row.Title || seen.has(row.imdbID)) return;
    seen.add(row.imdbID);
    results.push({
      key: `omdb-${row.imdbID}`,
      source: 'omdb',
      imdbId: row.imdbID,
      title: String(row.Title),
      year: row.Year,
      poster: normalizeUrl(row.Poster),
      category: row.Type === 'series' ? 'Dizi' : 'Film',
      yearSort: yearOf(row.Year),
    });
  });
  return results.slice(0, 12);
};

export type OmdbDetailFill = Partial<Pick<CinemaItem, 'year' | 'duration' | 'genre' | 'imdbRating' | 'coverUrl' | 'imdbId'>>;

export const fetchOmdbDetail = async (imdbId: string, category: CinemaType, tx: Tx): Promise<OmdbDetailFill> => {
  if (!OMDB_API_URL) return {};
  const detail = await requestWorkerJson(`${OMDB_API_URL}?${buildQuery({ i: imdbId })}`, tx);
  if (!detail || detail.Response === 'False') return {};
  const text = (value: unknown) => (typeof value === 'string' && value.trim() && value !== 'N/A' ? value.trim() : undefined);
  const fill: OmdbDetailFill = { imdbId };
  if (text(detail.Year)) fill.year = text(detail.Year);
  if (text(detail.Genre)) fill.genre = text(detail.Genre);
  if (text(detail.imdbRating)) fill.imdbRating = text(detail.imdbRating);
  const poster = normalizeUrl(text(detail.Poster));
  if (poster) fill.coverUrl = poster;
  if (category === 'Dizi') {
    if (text(detail.totalSeasons)) fill.duration = normalizeDurationByCategory(text(detail.totalSeasons), 'Dizi');
  } else if (text(detail.Runtime)) {
    fill.duration = normalizeDurationByCategory(text(detail.Runtime), 'Film');
  }
  return fill;
};

/* ---- TMDb discover (official TMDb genre ids) ---- */

export const TMDB_MOVIE_GENRE_IDS: Record<string, number> = {
  Action: 28, Adventure: 12, Animation: 16, Comedy: 35, Crime: 80, Documentary: 99, Drama: 18,
  Family: 10751, Fantasy: 14, History: 36, Horror: 27, Music: 10402, Mystery: 9648,
  Romance: 10749, 'Sci-Fi': 878, Thriller: 53, War: 10752, Western: 37,
};

/** TMDb TV has combined genres and no Horror/Thriller/Romance/Music/History ids. */
export const TMDB_TV_GENRE_IDS: Record<string, number> = {
  Action: 10759, Adventure: 10759, Animation: 16, Comedy: 35, Crime: 80, Documentary: 99,
  Drama: 18, Family: 10751, Fantasy: 10765, Mystery: 9648, 'Sci-Fi': 10765, War: 10768, Western: 37,
};

const TMDB_MOVIE_GENRE_NAMES: Record<number, string[]> = {
  28: ['Action'], 12: ['Adventure'], 16: ['Animation'], 35: ['Comedy'], 80: ['Crime'], 99: ['Documentary'],
  18: ['Drama'], 10751: ['Family'], 14: ['Fantasy'], 36: ['History'], 27: ['Horror'], 10402: ['Music'],
  9648: ['Mystery'], 10749: ['Romance'], 878: ['Sci-Fi'], 10770: ['TV Movie'], 53: ['Thriller'], 10752: ['War'], 37: ['Western'],
};

const TMDB_TV_GENRE_NAMES: Record<number, string[]> = {
  10759: ['Action', 'Adventure'], 16: ['Animation'], 35: ['Comedy'], 80: ['Crime'], 99: ['Documentary'], 18: ['Drama'],
  10751: ['Family'], 10762: ['Kids'], 9648: ['Mystery'], 10763: ['News'], 10764: ['Reality'], 10765: ['Sci-Fi', 'Fantasy'],
  10766: ['Soap'], 10767: ['Talk'], 10768: ['War', 'Politics'], 37: ['Western'],
};

export const DISCOVER_GENRES = ['Tümü', 'Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Music', 'Mystery', 'Romance', 'Sci-Fi', 'Thriller', 'War', 'Western'];

export const getTmdbGenreNames = (mediaType: 'movie' | 'tv', ids: unknown): string[] => {
  if (!Array.isArray(ids)) return [];
  const map = mediaType === 'tv' ? TMDB_TV_GENRE_NAMES : TMDB_MOVIE_GENRE_NAMES;
  return Array.from(new Set(ids.flatMap((id) => map[Number(id)] || [])));
};

export type DiscoverSort = 'relevance' | 'trending' | 'scoreDesc' | 'scoreAsc' | 'yearDesc' | 'yearAsc' | 'title';
export const DISCOVER_SORT_OPTIONS: { key: DiscoverSort; tr: string; en: string }[] = [
  { key: 'relevance', tr: 'Popüler', en: 'Popular' },
  { key: 'trending', tr: 'Bu hafta gündemde', en: 'Trending this week' },
  { key: 'scoreDesc', tr: 'TMDb puanı yüksek', en: 'TMDb score high' },
  { key: 'scoreAsc', tr: 'TMDb puanı düşük', en: 'TMDb score low' },
  { key: 'yearDesc', tr: 'Yeni çıkanlar', en: 'Newest' },
  { key: 'yearAsc', tr: 'Eskiler', en: 'Oldest' },
  { key: 'title', tr: 'Ada göre', en: 'By title' },
];

export type DiscoverFilters = {
  type: 'Tümü' | CinemaType;
  genre: string;
  sort: DiscoverSort;
  minScore: string;
  yearFrom: string;
  yearTo: string;
};

export const DEFAULT_DISCOVER_FILTERS: DiscoverFilters = { type: 'Tümü', genre: 'Tümü', sort: 'relevance', minScore: '', yearFrom: '', yearTo: '' };

const sortSuggestions = (rows: CinemaSuggestion[], sort: DiscoverSort) => {
  const next = [...rows];
  if (sort === 'scoreDesc') next.sort((a, b) => (b.score || 0) - (a.score || 0));
  else if (sort === 'scoreAsc') next.sort((a, b) => (a.score || 0) - (b.score || 0));
  else if (sort === 'yearDesc') next.sort((a, b) => (b.yearSort || 0) - (a.yearSort || 0));
  else if (sort === 'yearAsc') next.sort((a, b) => (a.yearSort || 0) - (b.yearSort || 0));
  else if (sort === 'title') next.sort((a, b) => a.title.localeCompare(b.title, 'tr'));
  return next;
};

type TmdbRow = { id?: number; title?: string; name?: string; original_title?: string; original_name?: string; release_date?: string; first_air_date?: string; poster_path?: string; vote_average?: number; genre_ids?: number[] };

/** Same request/filter logic as web: worker params genreId / minVote, trending filtered client-side. */
export const loadDiscoverSuggestions = async (filters: DiscoverFilters, tx: Tx): Promise<{ rows: CinemaSuggestion[]; note?: string }> => {
  if (!TMDB_DISCOVER_API_URL) throw new CinemaServiceError('config', tx('Keşfet için TMDb servisi tanımlı değil.', 'TMDb discover service is not configured.'));
  const useTrending = filters.sort === 'trending';
  const requestedTypes: ('movie' | 'tv')[] = filters.type === 'Tümü' ? ['movie', 'tv'] : [filters.type === 'Dizi' ? 'tv' : 'movie'];
  const hasGenre = filters.genre !== 'Tümü';
  const mediaTypes = useTrending || !hasGenre
    ? requestedTypes
    : requestedTypes.filter((mediaType) => Boolean((mediaType === 'tv' ? TMDB_TV_GENRE_IDS : TMDB_MOVIE_GENRE_IDS)[filters.genre]));
  if (mediaTypes.length === 0) {
    return { rows: [], note: tx(`TMDb'de “${filters.genre}” türü diziler için yok. Başka bir tür seç.`, `TMDb has no “${filters.genre}” genre for series. Pick another genre.`) };
  }
  const minScore = Number(filters.minScore.replace(',', '.'));
  const yearFrom = /^\d{4}$/.test(filters.yearFrom.trim()) ? filters.yearFrom.trim() : '';
  const yearTo = /^\d{4}$/.test(filters.yearTo.trim()) ? filters.yearTo.trim() : '';
  const sortParam = (mediaType: 'movie' | 'tv') => {
    const map: Record<DiscoverSort, string> = {
      relevance: 'popularity.desc',
      trending: 'popularity.desc',
      scoreDesc: 'vote_average.desc',
      scoreAsc: 'vote_average.asc',
      yearDesc: mediaType === 'tv' ? 'first_air_date.desc' : 'primary_release_date.desc',
      yearAsc: mediaType === 'tv' ? 'first_air_date.asc' : 'primary_release_date.asc',
      title: mediaType === 'tv' ? 'name.asc' : 'title.asc',
    };
    return map[filters.sort];
  };
  const buildParams = (mediaType: 'movie' | 'tv', page: number) => {
    const genreId = (mediaType === 'tv' ? TMDB_TV_GENRE_IDS : TMDB_MOVIE_GENRE_IDS)[filters.genre];
    return buildQuery({
      mediaType,
      language: 'en-US',
      sortBy: sortParam(mediaType),
      minVotes: filters.sort === 'yearDesc' || yearFrom ? '40' : mediaType === 'tv' ? '100' : '300',
      page,
      mode: useTrending ? 'trending' : undefined,
      genreId: hasGenre && genreId ? genreId : undefined,
      minVote: Number.isFinite(minScore) && minScore > 0 ? String(minScore) : undefined,
      yearFrom: yearFrom || undefined,
      yearTo: yearTo || undefined,
    });
  };
  const responses = await Promise.all(mediaTypes.flatMap((mediaType) => [1, 2].map(async (page) => {
    const payload = await requestWorkerJson(`${TMDB_DISCOVER_API_URL}?${buildParams(mediaType, page)}`, tx);
    return { mediaType, rows: (Array.isArray(payload?.results) ? payload.results : []) as TmdbRow[] };
  })));
  const mapped = responses.flatMap(({ mediaType, rows }) => rows.map((row): CinemaSuggestion => {
    const yearValue = String(row.release_date || row.first_air_date || '').slice(0, 4);
    return {
      key: `tmdb-${mediaType}-${row.id}`,
      source: 'tmdb',
      tmdbId: typeof row.id === 'number' ? row.id : undefined,
      tmdbType: mediaType,
      title: String(row.title || row.name || row.original_title || row.original_name || ''),
      year: yearValue || undefined,
      poster: row.poster_path ? `https://image.tmdb.org/t/p/w342${row.poster_path}` : undefined,
      category: mediaType === 'tv' ? 'Dizi' : 'Film',
      genre: getTmdbGenreNames(mediaType, row.genre_ids).join(', ') || undefined,
      // Shown on the suggestion only; never written into imdbRating.
      tmdbRating: typeof row.vote_average === 'number' ? row.vote_average.toFixed(1) : undefined,
      score: typeof row.vote_average === 'number' ? row.vote_average : 0,
      yearSort: Number(yearValue || 0),
    };
  })).filter((item) => {
    if (!item.title || !item.tmdbId) return false;
    if (!useTrending) return true;
    if (hasGenre && !splitGenres(item.genre).includes(filters.genre)) return false;
    if (Number.isFinite(minScore) && minScore > 0 && (item.score || 0) < minScore) return false;
    if (yearFrom && (item.yearSort || 0) < Number(yearFrom)) return false;
    if (yearTo && (item.yearSort || 0) > Number(yearTo)) return false;
    return true;
  });
  const deduped = Array.from(new Map(mapped.map((item) => [item.key, item])).values());
  return { rows: (filters.sort === 'relevance' || filters.sort === 'trending' ? deduped : sortSuggestions(deduped, filters.sort)).slice(0, 40) };
};

/* ---- TMDb details / search (worker /tmdb/details, /tmdb/search) ---- */

const TMDB_BASE_URL = TMDB_DISCOVER_API_URL
  ? TMDB_DISCOVER_API_URL.replace(/\/discover\/?$/, '')
  : (WORKER_BASE_URL ? `${WORKER_BASE_URL}/tmdb` : '');

export type CinemaProvider = { name: string; logoUrl?: string };
export type CinemaTmdbDetails = {
  tmdbId: number;
  tmdbType: 'movie' | 'tv';
  imdbId?: string;
  title: string;
  originalTitle?: string;
  year?: string;
  tagline?: string;
  overview?: string;
  overviewLanguage?: 'tr' | 'en';
  runtime?: number;
  seasons?: number;
  episodes?: number;
  seasonEpisodes?: { season: number; episodes: number }[];
  episodeRuntime?: number;
  genres: string[];
  cast: { id?: number; name: string; character?: string; profileUrl?: string }[];
  /** Films: directors; series: creators. Empty until the worker is deployed with this field. */
  directors: { id?: number; name: string; profileUrl?: string }[];
  posterUrl?: string;
  voteAverage?: number;
  providers: { region: string; link?: string; flatrate: CinemaProvider[]; rent: CinemaProvider[]; buy: CinemaProvider[] };
};

export const fetchTmdbDetails = async (target: { tmdbId?: number; tmdbType?: 'movie' | 'tv'; imdbId?: string }, tx: Tx): Promise<CinemaTmdbDetails> => {
  if (!TMDB_BASE_URL) throw new CinemaServiceError('config', tx('TMDb servisi tanımlı değil.', 'TMDb service is not configured.'));
  let query = '';
  if (target.tmdbId && target.tmdbType) query = buildQuery({ id: target.tmdbId, type: target.tmdbType });
  else if (target.imdbId && /^tt\d{5,12}$/.test(target.imdbId)) query = buildQuery({ imdbId: target.imdbId, type: target.tmdbType });
  else throw new CinemaServiceError('not-found', tx('Bu kayıt henüz TMDb ile eşleştirilmedi.', 'This entry is not matched with TMDb yet.'));
  const payload = await requestWorkerJson(`${TMDB_BASE_URL}/details?${query}`, tx);
  if (!payload || typeof payload.tmdbId !== 'number') throw new CinemaServiceError('server', tx('TMDb yanıtı anlaşılamadı.', 'Unexpected TMDb response.'));
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  return {
    ...payload,
    genres: list(payload.genres),
    cast: list(payload.cast),
    directors: list(payload.directors),
    providers: {
      region: String(payload.providers?.region || 'TR'),
      link: payload.providers?.link,
      flatrate: list(payload.providers?.flatrate),
      rent: list(payload.providers?.rent),
      buy: list(payload.providers?.buy),
    },
  } as CinemaTmdbDetails;
};

/* ---- Person filmography (director / actor view) ---- */

export type CinemaPersonRole = 'director' | 'cast';

export type CinemaPersonCredit = {
  tmdbId: number;
  tmdbType: 'movie' | 'tv';
  title: string;
  originalTitle?: string;
  year?: string;
  posterUrl?: string;
  voteAverage?: number;
  /** Character names (actors) or job (directors), at most 3. */
  roles: string[];
};

export type CinemaPersonCredits = {
  person: { id: number; name: string; profileUrl?: string; knownFor?: string };
  role: CinemaPersonRole;
  /** Most popular first. */
  credits: CinemaPersonCredit[];
};

export const fetchTmdbPerson = async (personId: number, role: CinemaPersonRole, tx: Tx): Promise<CinemaPersonCredits> => {
  if (!TMDB_BASE_URL) throw new CinemaServiceError('config', tx('TMDb servisi tanımlı değil.', 'TMDb service is not configured.'));
  if (!Number.isInteger(personId) || personId <= 0) throw new CinemaServiceError('not-found', tx('Kişi bulunamadı.', 'Person not found.'));
  const payload = await requestWorkerJson(`${TMDB_BASE_URL}/person?${buildQuery({ id: personId, role })}`, tx);
  if (!payload || typeof payload.person?.id !== 'number') throw new CinemaServiceError('server', tx('TMDb yanıtı anlaşılamadı.', 'Unexpected TMDb response.'));
  return {
    person: payload.person,
    role: payload.role === 'director' ? 'director' : 'cast',
    credits: Array.isArray(payload.credits) ? payload.credits.filter((credit: CinemaPersonCredit) => credit && typeof credit.tmdbId === 'number' && credit.title) : [],
  };
};

export const foldTitle = (value: string | undefined) => (value || '')
  .toLocaleLowerCase('tr-TR')
  .normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9ğüşıöç]+/g, ' ')
  .trim();

/**
 * Splits a person's credits into the ones already in the user's list (with the stored item) and the
 * rest. Matching: TMDb id + type first (exact); items without a TMDb id fall back to the same
 * category + title (or original title) + year. Read-only: nothing is written.
 */
export const matchPersonCredits = (credits: CinemaPersonCredit[], items: CinemaItem[]) => {
  const byTmdb = new Map<string, CinemaItem>();
  items.forEach((item) => {
    if (item.tmdbId && item.tmdbType) byTmdb.set(`${item.tmdbType}:${item.tmdbId}`, item);
  });
  const unmatched = items.filter((item) => !item.tmdbId);
  const usedIds = new Set<string>();
  const inList: { credit: CinemaPersonCredit; item: CinemaItem }[] = [];
  const others: CinemaPersonCredit[] = [];
  credits.forEach((credit) => {
    let item = byTmdb.get(`${credit.tmdbType}:${credit.tmdbId}`);
    if (!item) {
      const category = credit.tmdbType === 'tv' ? 'Dizi' : 'Film';
      const titles = [foldTitle(credit.title), foldTitle(credit.originalTitle)].filter(Boolean);
      item = unmatched.find((candidate) => (
        !usedIds.has(candidate.id)
        && candidate.category === category
        && titles.includes(foldTitle(candidate.title))
        && (!candidate.year || !credit.year || candidate.year.slice(0, 4) === credit.year)
      ));
    }
    if (item && !usedIds.has(item.id)) {
      usedIds.add(item.id);
      inList.push({ credit, item });
    } else if (!item) {
      others.push(credit);
    }
  });
  return { inList, others };
};

export type TmdbSearchResult = { tmdbId: number; tmdbType: 'movie' | 'tv'; title: string; originalTitle?: string; year?: string; posterUrl?: string };

export const searchTmdb = async (query: string, category: CinemaType | undefined, tx: Tx): Promise<TmdbSearchResult[]> => {
  if (!TMDB_BASE_URL) throw new CinemaServiceError('config', tx('TMDb servisi tanımlı değil.', 'TMDb service is not configured.'));
  const payload = await requestWorkerJson(`${TMDB_BASE_URL}/search?${buildQuery({ q: query.slice(0, 100), type: category === 'Dizi' ? 'tv' : category === 'Film' ? 'movie' : 'multi' })}`, tx);
  return Array.isArray(payload?.results) ? payload.results : [];
};

export const formatTmdbLength = (details: CinemaTmdbDetails, tx: Tx) => {
  if (details.tmdbType === 'movie') {
    if (!details.runtime) return '';
    const hours = Math.floor(details.runtime / 60);
    const minutes = details.runtime % 60;
    return hours ? `${hours} ${tx('sa', 'h')}${minutes ? ` ${minutes} ${tx('dk', 'min')}` : ''}` : `${minutes} ${tx('dk', 'min')}`;
  }
  return [
    details.seasons ? `${details.seasons} ${tx('sezon', 'seasons')}` : '',
    details.episodes ? `${details.episodes} ${tx('bölüm', 'episodes')}` : '',
    details.episodeRuntime ? `${tx('bölüm', 'episode')} ~${details.episodeRuntime} ${tx('dk', 'min')}` : '',
  ].filter(Boolean).join(' · ');
};

/* ---------------- Import / export (same formats as web) ---------------- */

export const CINEMA_EXPORT_FORMAT = 'ahmet-sinema';

export const buildCinemaJsonExport = (items: CinemaItem[]) => JSON.stringify({
  format: CINEMA_EXPORT_FORMAT,
  version: 1,
  exportedAt: new Date().toISOString(),
  count: items.length,
  items,
}, null, 2);

const cleanTextCell = (value?: string) => (value || '').replace(/[\r\n\t]+/g, ' ').replace(/\|/g, '/').replace(/;/g, ',').trim();

/** "Metin listesi": Ad | Film/Dizi | Yıl | Süre | Tür | IMDb | Durum | KapakURL | Not (no header, re-importable). */
export const buildCinemaTextExport = (items: CinemaItem[]) => items
  .map((item) => [item.title, item.category, item.year, item.duration, item.genre, item.imdbRating, item.status, item.coverUrl, item.note].map(cleanTextCell).join(' | '))
  .join('\n');

export const CINEMA_TEXT_FORMAT_HINT = 'Ad | Film/Dizi | Yıl | Süre | Tür | IMDb | Durum | KapakURL | Not';

const HEADER_LINE_PATTERN = /^(satır formatı|line format)\s*:/i;

export const parseCinemaTextLines = (text: string): { items: CinemaItem[]; skipped: number } => {
  let skipped = 0;
  const now = Date.now();
  const items: CinemaItem[] = [];
  text.split(/\r?\n/).forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line || HEADER_LINE_PATTERN.test(line)) return;
    const parts = line.split(/\s*[|\t;]\s*/).map((part) => {
      const trimmed = part.trim();
      return trimmed === '-' ? '' : trimmed;
    });
    const normalized = normalizeCinemaItem({
      id: `${now}-${index}-${Math.random().toString(36).slice(2, 8)}`,
      title: parts[0],
      category: normalizeCinemaCategory(parts[1]),
      year: parts[2],
      duration: parts[3],
      genre: parts[4],
      imdbRating: parts[5],
      status: (parts[6] || 'İzleyeceğim') as CinemaStatus,
      coverUrl: parts[7],
      note: parts.slice(8).join(' | ') || undefined,
      createdAt: now - index,
    });
    if (normalized) items.push(normalized);
    else skipped += 1;
  });
  return { items, skipped };
};

export const parseCinemaJson = (text: string): { items: CinemaItem[]; skipped: number } | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : null;
  if (!list) return null;
  let skipped = 0;
  const items: CinemaItem[] = [];
  list.forEach((entry) => {
    const normalized = normalizeCinemaItem(entry as Partial<CinemaItem>);
    if (normalized) items.push(normalized);
    else skipped += 1;
  });
  return { items, skipped };
};

const identityKey = (item: Pick<CinemaItem, 'title' | 'year' | 'category'>) =>
  `${item.title.toLocaleLowerCase('tr-TR')}|${item.year || ''}|${item.category}`;

export type CinemaMergeResult = { next: CinemaItem[]; added: number; enriched: number; unchanged: number };

/** Non-destructive merge (same as web): adds new items, only fills empty fields of existing ones. */
export const mergeCinemaImport = (current: CinemaItem[], incoming: CinemaItem[]): CinemaMergeResult => {
  const byId = new Map(current.map((item, index) => [item.id, index]));
  const byKey = new Map(current.map((item, index) => [identityKey(item), index]));
  const next = [...current];
  const addedItems: CinemaItem[] = [];
  const seenIncoming = new Set<string>();
  let enriched = 0;
  let unchanged = 0;
  incoming.forEach((item) => {
    const key = identityKey(item);
    if (seenIncoming.has(item.id) || seenIncoming.has(key)) {
      unchanged += 1;
      return;
    }
    seenIncoming.add(item.id);
    seenIncoming.add(key);
    const index = byId.get(item.id) ?? byKey.get(key);
    if (index === undefined) {
      addedItems.push(item);
      return;
    }
    const existing = next[index];
    const filled: Record<string, unknown> = { ...existing };
    let changed = false;
    Object.entries(item).forEach(([field, value]) => {
      if (field === 'id' || value === undefined || value === null || value === '' || value === false) return;
      const currentValue = filled[field];
      if (currentValue === undefined || currentValue === null || currentValue === '') {
        filled[field] = value;
        changed = true;
      }
    });
    if (changed) {
      next[index] = normalizeCinemaItem(filled as Partial<CinemaItem>) || existing;
      enriched += 1;
    } else {
      unchanged += 1;
    }
  });
  return { next: [...addedItems, ...next], added: addedItems.length, enriched, unchanged };
};

/** Date-only pick keeps the original time when the day did not change; new days are stored at 12:00. */
export const pickedDateToTimestamp = (picked: Date, original?: number) => {
  if (original) {
    const before = new Date(original);
    if (before.getFullYear() === picked.getFullYear() && before.getMonth() === picked.getMonth() && before.getDate() === picked.getDate()) return original;
  }
  return new Date(picked.getFullYear(), picked.getMonth(), picked.getDate(), 12, 0, 0, 0).getTime();
};

export const isSameDay = (left: number, right: number) => {
  const a = new Date(left);
  const b = new Date(right);
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
};
