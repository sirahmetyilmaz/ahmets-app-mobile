// Oyunlar: model + saf mantık. Web (src/pages/games/gamesCore.ts) ve mobil
// (components/screens/games/gamesCore.ts) kopyaları birebir aynıdır; import kullanmaz.
//
// '@Games:list' = GameItem[]
//   GameItem = { id, title, status: 'playing'|'backlog'|'wishlist'|'played', playedType? (yalnız 'played'),
//                rating? (0.5–5, yarım yıldız), platform? (oynadığın), hours?, startedAt?, finishedAt?, note?,
//                isFavorite?, igdbId?, slug? (IGDB = Backloggd slug), coverUrl? (yalnız https), year?,
//                genres?, platforms? (oyunun çıktığı), summary?, releaseDate? (ms), releaseText? ("Q4 2026", "TBD"),
//                ttb? { hastily, normally, completely } (saat, IGDB "bitirme süresi"), platformId? (IGDB platform id,
//                Backloggd'dan), steamAppId?, steamMinutes? { [Steam hesap id]: dakika }, steamWishlist? (Steam istek
//                listesinden geldi/bağlı), igdbSyncedAt?, createdAt, updatedAt? }
// '@Games:steamAccounts' = SteamAccount[] (senkronlanır) — { id, label, profile, kind: 'mine'|'friend',
//                includedAppIds? (arkadaş hesabında senin oynadıkların), createdAt }
// Durumlar Backloggd ile aynıdır (Played/Playing/Backlog/Wishlist + Completed/Retired/Shelved/Abandoned).
// Bilinmeyen alanlar korunur.

export const GAMES_KEY = '@Games:list';
/** Device-only (not synced): remembered filter/sort. */
export const GAMES_UI_PREFS_KEY = '@Games:uiPrefs';
export const GAMES_JSON_TYPE = 'oyunlar-games';

export type GameStatus = 'playing' | 'backlog' | 'wishlist' | 'played';
export type GamePlayedType = 'completed' | 'played' | 'retired' | 'shelved' | 'abandoned';

export const GAME_STATUSES: { id: GameStatus; label: string; labelEn: string }[] = [
  { id: 'playing', label: 'Oynuyorum', labelEn: 'Playing' },
  { id: 'backlog', label: 'Oynayacağım', labelEn: 'Backlog' },
  { id: 'wishlist', label: 'İstek listesi', labelEn: 'Wishlist' },
  { id: 'played', label: 'Oynadım', labelEn: 'Played' },
];

export const GAME_PLAYED_TYPES: { id: GamePlayedType; label: string; labelEn: string; hint: string }[] = [
  { id: 'completed', label: 'Bitirdim', labelEn: 'Completed', hint: 'Ana hikâyeyi ya da hedefi tamamladın.' },
  { id: 'played', label: 'Oynadım', labelEn: 'Played', hint: 'Oynadın ama bitirmek diye bir şey yok ya da önemli değil.' },
  { id: 'retired', label: 'Emekliye ayırdım', labelEn: 'Retired', hint: 'Sonu olmayan bir oyunu (online, roguelike…) bıraktın.' },
  { id: 'shelved', label: 'Rafa kaldırdım', labelEn: 'Shelved', hint: 'Ara verdin, bir gün dönebilirsin.' },
  { id: 'abandoned', label: 'Yarıda bıraktım', labelEn: 'Abandoned', hint: 'Bitirmeden bıraktın, dönmeyeceksin.' },
];

export type GameItem = {
  id: string;
  title: string;
  status: GameStatus;
  playedType?: GamePlayedType;
  rating?: number;
  platform?: string;
  hours?: number;
  startedAt?: number;
  finishedAt?: number;
  note?: string;
  isFavorite?: boolean;
  igdbId?: number;
  slug?: string;
  coverUrl?: string;
  year?: number;
  genres?: string[];
  platforms?: string[];
  summary?: string;
  /** IGDB first release date (ms). */
  releaseDate?: number;
  /** IGDB's own label when the date is vague: "TBD", "2027", "Q3 2026". */
  releaseText?: string;
  ttb?: GameTimeToBeat;
  /** IGDB platform id of the platform played on (Backloggd import); turned into `platform` once resolved. */
  platformId?: number;
  steamAppId?: number;
  /** Steam play time per followed account (minutes); hours = their sum, never lowered. */
  steamMinutes?: Record<string, number>;
  /** Came from / linked to a Steam wishlist (so a later sync can tell when it left it). */
  steamWishlist?: boolean;
  /** Last IGDB refresh (cover, release date, time to beat). */
  igdbSyncedAt?: number;
  createdAt: number;
  updatedAt?: number;
};

/** IGDB "time to beat" in hours: story only / with extras / 100%. */
export type GameTimeToBeat = { hastily?: number; normally?: number; completely?: number };

/** One game as the Worker's /igdb/search and /igdb/lookup return it. */
export type IgdbGame = {
  igdbId: number;
  slug?: string;
  title: string;
  year?: number;
  coverUrl?: string;
  platforms: string[];
  genres: string[];
  summary?: string;
  releaseDate?: number;
  releaseText?: string;
  ttb?: GameTimeToBeat;
};

type AnyRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is AnyRecord => !!value && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value : '');

const STATUS_IDS = new Set<string>(GAME_STATUSES.map((item) => item.id));
const PLAYED_TYPE_IDS = new Set<string>(GAME_PLAYED_TYPES.map((item) => item.id));
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,119}$/;
const MAX_HOURS = 100000;

export const createGameId = () => `game-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const statusLabel = (status: GameStatus, en = false) => {
  const item = GAME_STATUSES.find((entry) => entry.id === status);
  return item ? (en ? item.labelEn : item.label) : status;
};

export const playedTypeLabel = (type: GamePlayedType, en = false) => {
  const item = GAME_PLAYED_TYPES.find((entry) => entry.id === type);
  return item ? (en ? item.labelEn : item.label) : type;
};

/** "Oynadım · Bitirdim" style label of a game's state. */
export const gameStateLabel = (game: Pick<GameItem, 'status' | 'playedType'>, en = false) =>
  game.status === 'played' && game.playedType && game.playedType !== 'played'
    ? playedTypeLabel(game.playedType, en)
    : statusLabel(game.status, en);

// ---------- field normalizers ----------

/** Half-star rating 0.5–5 (stored as a number); anything else → undefined. */
export const normalizeGameRating = (value: unknown): number | undefined => {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim().replace(',', '.')) : NaN;
  if (!Number.isFinite(numeric)) return undefined;
  const rounded = Math.round(numeric * 2) / 2;
  return rounded >= 0.5 && rounded <= 5 ? rounded : undefined;
};

export const normalizeGameHours = (value: unknown): number | undefined => {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim().replace(',', '.')) : NaN;
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > MAX_HOURS) return undefined;
  return Math.round(numeric * 10) / 10;
};

/** https only (http is upgraded); javascript:, data: etc. → undefined. */
export const normalizeGameCoverUrl = (value: unknown): string | undefined => {
  const trimmed = str(value).trim();
  if (!/^https?:\/\/[^\s/?#@]+\.[^\s/?#@]{2,}([/?#][^\s]*)?$/i.test(trimmed) || trimmed.length > 500) return undefined;
  return trimmed.replace(/^http:\/\//i, 'https://');
};

export const normalizeGameSlug = (value: unknown): string | undefined => {
  const slug = str(value).trim().toLowerCase();
  return SLUG_PATTERN.test(slug) ? slug : undefined;
};

const normalizeYear = (value: unknown): number | undefined => {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d{4}\s*$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(numeric) && numeric > 1950 && numeric < 2200 ? numeric : undefined;
};

const normalizeTimestamp = (value: unknown): number | undefined =>
  (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);

const normalizeNameList = (value: unknown, limit: number): string[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const names: string[] = [];
  value.forEach((item) => {
    const name = str(item).trim().slice(0, 60);
    if (name && !names.includes(name)) names.push(name);
  });
  return names.length ? names.slice(0, limit) : undefined;
};

const normalizePositiveInt = (value: unknown): number | undefined =>
  (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined);

const normalizeTtbHours = (value: unknown): number | undefined =>
  (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 10000 ? Math.round(value * 2) / 2 || 0.5 : undefined);

export const normalizeGameTtb = (value: unknown): GameTimeToBeat | undefined => {
  if (!isRecord(value)) return undefined;
  const ttb: GameTimeToBeat = {};
  (['hastily', 'normally', 'completely'] as const).forEach((key) => {
    const hours = normalizeTtbHours(value[key]);
    if (hours) ttb[key] = hours;
  });
  return Object.keys(ttb).length ? ttb : undefined;
};

const normalizeReleaseText = (value: unknown) => str(value).trim().slice(0, 40) || undefined;

const STEAM_ACCOUNT_ID_PATTERN = /^[\w-]{1,60}$/;
const MAX_STEAM_MINUTES = 6000000;

/** { accountId: minutes } with sane keys and positive whole minutes; empty → undefined. */
const normalizeSteamMinutes = (value: unknown): Record<string, number> | undefined => {
  if (!isRecord(value)) return undefined;
  const minutes: Record<string, number> = {};
  Object.entries(value).slice(0, 20).forEach(([id, amount]) => {
    if (STEAM_ACCOUNT_ID_PATTERN.test(id) && typeof amount === 'number' && Number.isFinite(amount) && amount >= 1 && amount <= MAX_STEAM_MINUTES) {
      minutes[id] = Math.round(amount);
    }
  });
  return Object.keys(minutes).length ? minutes : undefined;
};

const setOrDelete = (target: AnyRecord, key: string, value: unknown) => {
  if (value === undefined) delete target[key];
  else target[key] = value;
};

/** One stored game, repaired; null when it has no title. Unknown fields are kept. */
export const normalizeGame = (raw: unknown, index = 0): GameItem | null => {
  if (!isRecord(raw)) return null;
  const title = str(raw.title).trim().slice(0, 200);
  if (!title) return null;
  const status = typeof raw.status === 'string' && STATUS_IDS.has(raw.status) ? (raw.status as GameStatus) : 'backlog';
  const game: AnyRecord = {
    ...raw,
    id: str(raw.id) || `game-${index}`,
    title,
    status,
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
  };
  setOrDelete(game, 'playedType', status === 'played' && typeof raw.playedType === 'string' && PLAYED_TYPE_IDS.has(raw.playedType) ? raw.playedType : undefined);
  setOrDelete(game, 'rating', normalizeGameRating(raw.rating));
  setOrDelete(game, 'platform', str(raw.platform).trim().slice(0, 60) || undefined);
  setOrDelete(game, 'hours', normalizeGameHours(raw.hours));
  setOrDelete(game, 'startedAt', normalizeTimestamp(raw.startedAt));
  setOrDelete(game, 'finishedAt', normalizeTimestamp(raw.finishedAt));
  setOrDelete(game, 'note', str(raw.note).trim() ? str(raw.note).slice(0, 4000) : undefined);
  setOrDelete(game, 'isFavorite', raw.isFavorite === true ? true : undefined);
  setOrDelete(game, 'igdbId', typeof raw.igdbId === 'number' && Number.isInteger(raw.igdbId) && raw.igdbId > 0 ? raw.igdbId : undefined);
  setOrDelete(game, 'slug', normalizeGameSlug(raw.slug));
  setOrDelete(game, 'coverUrl', normalizeGameCoverUrl(raw.coverUrl));
  setOrDelete(game, 'year', normalizeYear(raw.year));
  setOrDelete(game, 'genres', normalizeNameList(raw.genres, 6));
  setOrDelete(game, 'platforms', normalizeNameList(raw.platforms, 16));
  setOrDelete(game, 'summary', str(raw.summary).trim() ? str(raw.summary).trim().slice(0, 1200) : undefined);
  setOrDelete(game, 'releaseDate', normalizeTimestamp(raw.releaseDate));
  setOrDelete(game, 'releaseText', normalizeReleaseText(raw.releaseText));
  setOrDelete(game, 'ttb', normalizeGameTtb(raw.ttb));
  setOrDelete(game, 'platformId', normalizePositiveInt(raw.platformId));
  setOrDelete(game, 'steamAppId', normalizePositiveInt(raw.steamAppId));
  setOrDelete(game, 'steamMinutes', normalizeSteamMinutes(raw.steamMinutes));
  setOrDelete(game, 'steamWishlist', raw.steamWishlist === true ? true : undefined);
  setOrDelete(game, 'igdbSyncedAt', normalizeTimestamp(raw.igdbSyncedAt));
  setOrDelete(game, 'updatedAt', normalizeTimestamp(raw.updatedAt));
  return game as GameItem;
};

/** The stored list, repaired; entries without a title are dropped. */
export const normalizeGames = (raw: unknown): GameItem[] =>
  (Array.isArray(raw) ? raw : []).map((item, index) => normalizeGame(item, index)).filter((item): item is GameItem => item !== null);

export const normalizeIgdbGame = (raw: unknown): IgdbGame | null => {
  if (!isRecord(raw) || typeof raw.igdbId !== 'number' || !str(raw.title).trim()) return null;
  return {
    igdbId: raw.igdbId,
    slug: normalizeGameSlug(raw.slug),
    title: str(raw.title).trim().slice(0, 200),
    year: normalizeYear(raw.year),
    coverUrl: normalizeGameCoverUrl(raw.coverUrl),
    platforms: normalizeNameList(raw.platforms, 16) || [],
    genres: normalizeNameList(raw.genres, 6) || [],
    summary: str(raw.summary).trim() ? str(raw.summary).trim().slice(0, 1200) : undefined,
    releaseDate: normalizeTimestamp(raw.releaseDate),
    releaseText: normalizeReleaseText(raw.releaseText),
    ttb: normalizeGameTtb(raw.ttb),
  };
};

// ---------- status & dates (explicit user actions only) ----------

/**
 * Status change. Backlog/wishlist drop the play dates; "playing" starts today unless a start date
 * exists; "played" finishes today unless set and defaults to "Bitirdim".
 */
export const applyGameStatus = (game: GameItem, status: GameStatus, now = Date.now()): GameItem => {
  if (game.status === status) return game;
  const next: GameItem = { ...game, status, updatedAt: now };
  if (status === 'backlog' || status === 'wishlist') {
    delete next.startedAt;
    delete next.finishedAt;
    delete next.playedType;
  } else if (status === 'playing') {
    next.startedAt = game.startedAt || now;
    delete next.finishedAt;
    delete next.playedType;
  } else {
    next.finishedAt = game.finishedAt || now;
    next.playedType = game.playedType || 'completed';
  }
  return next;
};

export const applyPlayedType = (game: GameItem, type: GamePlayedType, now = Date.now()): GameItem => {
  const base = game.status === 'played' ? game : applyGameStatus(game, 'played', now);
  return { ...base, playedType: type, updatedAt: now };
};

/** A new list entry from an IGDB result. */
export const gameFromIgdb = (igdb: IgdbGame, status: GameStatus, now = Date.now()): GameItem => {
  const base: GameItem = { id: createGameId(), title: igdb.title, status: 'backlog', createdAt: now };
  const game = applyIgdbMatch(base, igdb, true);
  if (status === 'backlog') return game;
  const withStatus = applyGameStatus(game, status, now);
  delete withStatus.updatedAt;
  return withStatus;
};

/**
 * Adds IGDB data to a game. By default only missing fields are filled (local values win);
 * `relink` replaces the IGDB-derived fields (used when the user picks another match).
 */
export const applyIgdbMatch = (game: GameItem, igdb: IgdbGame, relink = false): GameItem => {
  const next: AnyRecord = { ...game };
  const fill = (key: keyof GameItem, value: unknown) => {
    const empty = next[key] === undefined || next[key] === '' || (Array.isArray(next[key]) && (next[key] as unknown[]).length === 0);
    if (value === undefined || (Array.isArray(value) && value.length === 0)) {
      if (relink) delete next[key];
      return;
    }
    if (relink || empty) next[key] = value;
  };
  fill('igdbId', igdb.igdbId);
  fill('slug', igdb.slug);
  fill('coverUrl', igdb.coverUrl);
  fill('year', igdb.year);
  fill('genres', igdb.genres);
  fill('platforms', igdb.platforms);
  fill('summary', igdb.summary);
  // Release info and time to beat change over time (delays, more player submissions): IGDB's current value wins.
  if (relink || igdb.releaseDate !== undefined || igdb.releaseText !== undefined) {
    setOrDelete(next, 'releaseDate', igdb.releaseDate);
    setOrDelete(next, 'releaseText', igdb.releaseText);
    if (igdb.year !== undefined) next.year = igdb.year;
  }
  if (relink || igdb.ttb) setOrDelete(next, 'ttb', igdb.ttb);
  return next as GameItem;
};

// ---------- identity / search / sort ----------

/** Title key for duplicate checks: case, accents and punctuation ignored ("Pokémon: Red" = "pokemon red"). */
export const gameTitleKey = (title: string) =>
  title
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Same game? IGDB id, then slug, then title (+ year when both have one). */
export const isSameGame = (a: Partial<GameItem>, b: Partial<GameItem>) => {
  if (a.igdbId && b.igdbId) return a.igdbId === b.igdbId;
  if (a.slug && b.slug) return a.slug === b.slug;
  if (!a.title || !b.title || gameTitleKey(a.title) !== gameTitleKey(b.title)) return false;
  return !a.year || !b.year || a.year === b.year;
};

export const findSameGame = (games: GameItem[], candidate: Partial<GameItem>) => games.find((game) => isSameGame(game, candidate));

export const gameMatchesSearch = (game: GameItem, query: string) => {
  const q = query.trim().toLocaleLowerCase('tr-TR');
  if (!q) return true;
  return [game.title, game.platform, game.note, ...(game.genres || [])].filter(Boolean).join(' ').toLocaleLowerCase('tr-TR').includes(q);
};

export type GameSortMode = 'newest' | 'title' | 'ratingDesc' | 'yearDesc' | 'finishedDesc' | 'hoursDesc' | 'ttbAsc' | 'releaseAsc';
export const GAME_SORT_MODES: { id: GameSortMode; label: string; labelEn: string }[] = [
  { id: 'newest', label: 'Son eklenen', labelEn: 'Recently added' },
  { id: 'title', label: 'Ada göre', labelEn: 'Title' },
  { id: 'ratingDesc', label: 'Puanım', labelEn: 'My rating' },
  { id: 'finishedDesc', label: 'Bitirme tarihi', labelEn: 'Finish date' },
  { id: 'yearDesc', label: 'Çıkış yılı', labelEn: 'Release year' },
  { id: 'hoursDesc', label: 'Oynama süresi', labelEn: 'Hours played' },
  { id: 'ttbAsc', label: 'En kısa oyun önce', labelEn: 'Shortest first' },
  { id: 'releaseAsc', label: 'Yaklaşan çıkışlar', labelEn: 'Upcoming releases' },
];

export const sortGames = (games: GameItem[], sortBy: GameSortMode) => [...games].sort((a, b) => {
  if (sortBy === 'title') return a.title.localeCompare(b.title, 'tr');
  if (sortBy === 'ratingDesc') return (b.rating || 0) - (a.rating || 0) || b.createdAt - a.createdAt;
  if (sortBy === 'finishedDesc') return (b.finishedAt || 0) - (a.finishedAt || 0) || b.createdAt - a.createdAt;
  if (sortBy === 'yearDesc') return (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title, 'tr');
  if (sortBy === 'hoursDesc') return (b.hours || 0) - (a.hours || 0) || b.createdAt - a.createdAt;
  if (sortBy === 'ttbAsc') return (gameTtbHours(a) || Infinity) - (gameTtbHours(b) || Infinity) || a.title.localeCompare(b.title, 'tr');
  if (sortBy === 'releaseAsc') return releaseSortKey(a) - releaseSortKey(b) || a.title.localeCompare(b.title, 'tr');
  return b.createdAt - a.createdAt;
});

// ---------- time to beat & release dates ----------

const DAY_MS = 24 * 60 * 60 * 1000;

/** Typical length in hours: "with extras", else story only, else 100%. */
export const gameTtbHours = (game: Pick<GameItem, 'ttb'>) => game.ttb?.normally || game.ttb?.hastily || game.ttb?.completely;

/** "~25 sa" / "~25 h"; '' without data. */
export const formatTtb = (hours?: number, en = false) => {
  if (!hours) return '';
  const value = hours.toLocaleString(en ? 'en-US' : 'tr-TR', { maximumFractionDigits: 1 });
  return en ? `~${value} h` : `~${value} sa`;
};

/** Not out yet (a future date, or only a vague "TBD"/"2027" label) and not played. */
export const isUpcomingGame = (game: Pick<GameItem, 'status' | 'releaseDate' | 'releaseText'>, now = Date.now()) =>
  (game.status === 'backlog' || game.status === 'wishlist')
  && (game.releaseDate ? game.releaseDate > now : Boolean(game.releaseText));

/** IGDB's vague labels ("TBD", "2027", "Q3 2026", "March 2027"): no exact day is known. */
const isVagueReleaseText = (text?: string) => !!text && /^(tbd|tba|q[1-4]\s+\d{4}|\d{4}|[a-z]{3,9}\s+\d{4})$/i.test(text.trim());

export const hasExactReleaseDay = (game: Pick<GameItem, 'releaseDate' | 'releaseText'>) => !!game.releaseDate && !isVagueReleaseText(game.releaseText);

/** Upcoming games first (soonest, vague ones after dated ones), released games after them (newest first). */
const releaseSortKey = (game: GameItem) => {
  const now = Date.now();
  if (isUpcomingGame(game, now)) return game.releaseDate ? game.releaseDate - 1e13 : -1;
  return game.releaseDate ? 1e13 - game.releaseDate : 2e13;
};

/** "3 Mar 2027", or IGDB's vague label ("2027", "Q3 2026", "Tarih belli değil"). */
export const formatReleaseLabel = (game: Pick<GameItem, 'releaseDate' | 'releaseText'>, en = false) => {
  if (game.releaseText && (isVagueReleaseText(game.releaseText) || !game.releaseDate)) {
    if (/^(tbd|tba)$/i.test(game.releaseText.trim())) return en ? 'Date TBA' : 'Tarih belli değil';
    const quarter = /^q([1-4])\s+(\d{4})$/i.exec(game.releaseText.trim());
    if (quarter && !en) return `${quarter[2]} ${quarter[1]}. çeyrek`;
    return game.releaseText;
  }
  if (!game.releaseDate) return '';
  return new Date(game.releaseDate).toLocaleDateString(en ? 'en-GB' : 'tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
};

/** "Bugün", "Yarın", "12 gün kaldı", "3 ay kaldı"; '' when the day is not known or already past. */
export const formatReleaseCountdown = (game: Pick<GameItem, 'releaseDate' | 'releaseText'>, now = Date.now(), en = false) => {
  if (!hasExactReleaseDay(game) || !game.releaseDate) return '';
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const release = new Date(game.releaseDate);
  release.setHours(0, 0, 0, 0);
  const days = Math.round((release.getTime() - today.getTime()) / DAY_MS);
  if (days < 0) return '';
  if (days === 0) return en ? 'Out today' : 'Bugün çıkıyor';
  if (days === 1) return en ? 'Tomorrow' : 'Yarın çıkıyor';
  if (days < 60) return en ? `in ${days} days` : `${days} gün kaldı`;
  const months = Math.round(days / 30);
  return en ? `in ${months} months` : `${months} ay kaldı`;
};

/** Upcoming backlog/wishlist games, soonest first (vague dates last). */
export const listUpcomingGames = (games: GameItem[], now = Date.now()) =>
  games.filter((game) => isUpcomingGame(game, now)).sort((a, b) => releaseSortKey(a) - releaseSortKey(b) || a.title.localeCompare(b.title, 'tr'));

// ---------- "Ne oynasam?" ----------

export type GameLengthFilter = 'any' | 'short' | 'medium' | 'long';
export const GAME_LENGTH_FILTERS: { id: GameLengthFilter; label: string; labelEn: string }[] = [
  { id: 'any', label: 'Fark etmez', labelEn: 'Any length' },
  { id: 'short', label: 'Kısa (≤ 10 sa)', labelEn: 'Short (≤ 10 h)' },
  { id: 'medium', label: 'Orta (10–30 sa)', labelEn: 'Medium (10–30 h)' },
  { id: 'long', label: 'Uzun (30+ sa)', labelEn: 'Long (30+ h)' },
];

export type PickFilters = { includeWishlist: boolean; length: GameLengthFilter; platform?: string };

const lengthMatches = (game: GameItem, length: GameLengthFilter) => {
  if (length === 'any') return true;
  const hours = gameTtbHours(game);
  if (!hours) return false;
  if (length === 'short') return hours <= 10;
  if (length === 'medium') return hours > 10 && hours <= 30;
  return hours > 30;
};

/** Backlog games (and released wishlist games when asked) that fit the filters. */
export const pickCandidates = (games: GameItem[], filters: PickFilters, now = Date.now()) => games.filter((game) =>
  (game.status === 'backlog' || (filters.includeWishlist && game.status === 'wishlist'))
  && !isUpcomingGame(game, now)
  && lengthMatches(game, filters.length)
  && (!filters.platform || game.platform === filters.platform || (game.platforms || []).includes(filters.platform)));

/** A random candidate, avoiding the one just shown when there is a choice. */
export const pickRandomGame = (candidates: GameItem[], excludeId?: string, random = Math.random): GameItem | undefined => {
  const pool = candidates.length > 1 && excludeId ? candidates.filter((game) => game.id !== excludeId) : candidates;
  return pool.length ? pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] : undefined;
};

/** Platforms worth offering in the picker (most common among backlog + wishlist first). */
export const pickerPlatforms = (games: GameItem[], limit = 12) => {
  const counts = new Map<string, number>();
  games.filter((game) => game.status === 'backlog' || game.status === 'wishlist').forEach((game) => {
    new Set([game.platform, ...(game.platforms || [])].filter((name): name is string => !!name)).forEach((name) => counts.set(name, (counts.get(name) || 0) + 1));
  });
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr')).slice(0, limit).map(([name]) => name);
};

export type GamesUiPrefs = { statusFilter?: 'all' | GameStatus; sortBy?: GameSortMode; steamProfile?: string };

export const parseGamesUiPrefs = (raw: unknown): GamesUiPrefs => {
  if (!isRecord(raw)) return {};
  const prefs: GamesUiPrefs = {};
  if (raw.statusFilter === 'all' || (typeof raw.statusFilter === 'string' && STATUS_IDS.has(raw.statusFilter))) prefs.statusFilter = raw.statusFilter as GamesUiPrefs['statusFilter'];
  if (GAME_SORT_MODES.some((mode) => mode.id === raw.sortBy)) prefs.sortBy = raw.sortBy as GameSortMode;
  const steamProfile = str(raw.steamProfile).trim().slice(0, 200);
  if (steamProfile) prefs.steamProfile = steamProfile;
  return prefs;
};

// ---------- stats ----------

export const computeGameStats = (games: GameItem[], now = new Date()) => {
  const year = now.getFullYear();
  const byStatus: Record<GameStatus, number> = { playing: 0, backlog: 0, wishlist: 0, played: 0 };
  let finishedThisYear = 0;
  let completedTotal = 0;
  let hours = 0;
  let ratingSum = 0;
  let ratingCount = 0;
  let backlogTtb = 0;
  const platformTotals = new Map<string, number>();
  games.forEach((game) => {
    byStatus[game.status] += 1;
    if (game.status === 'played' && game.finishedAt && new Date(game.finishedAt).getFullYear() === year) finishedThisYear += 1;
    if (game.status === 'played' && game.playedType === 'completed') completedTotal += 1;
    if (game.hours) hours += game.hours;
    if (game.status === 'backlog') backlogTtb += gameTtbHours(game) || 0;
    if (game.rating) {
      ratingSum += game.rating;
      ratingCount += 1;
    }
    if (game.platform) platformTotals.set(game.platform, (platformTotals.get(game.platform) || 0) + 1);
  });
  const topPlatforms = Array.from(platformTotals.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr'))
    .slice(0, 3)
    .map(([name]) => name);
  return {
    year,
    total: games.length,
    byStatus,
    finishedThisYear,
    completedTotal,
    hours: Math.round(hours * 10) / 10,
    averageRating: ratingCount ? Math.round((ratingSum / ratingCount) * 10) / 10 : null,
    ratingCount,
    topPlatforms,
    /** Sum of the backlog's typical lengths (games without data not counted). */
    backlogTtb: Math.round(backlogTtb),
  };
};

// ---------- formatting ----------

/** "★★★★½" for 4.5; '' without a rating. */
export const formatRatingStars = (rating?: number) => {
  if (!rating) return '';
  const full = Math.floor(rating);
  return `${'★'.repeat(full)}${rating - full >= 0.5 ? '½' : ''}`;
};

export const formatGameHours = (hours?: number, en = false) => {
  if (!hours) return '';
  const value = hours.toLocaleString(en ? 'en-US' : 'tr-TR', { maximumFractionDigits: 1 });
  return en ? `${value} h` : `${value} saat`;
};

/** The game's Backloggd page (IGDB and Backloggd share slugs). */
export const backloggdUrl = (game: Pick<GameItem, 'slug'>) => (game.slug ? `https://backloggd.com/games/${game.slug}/` : undefined);

// ---------- import (Backloggd CSV/JSON exports, own JSON backup) ----------

/** Minimal RFC 4180 CSV reader (quotes, doubled quotes, newlines in quotes). Delimiter: , ; or tab. */
export const parseCsv = (text: string): string[][] => {
  const source = text.replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] || '';
  const counts = [',', ';', '\t'].map((delimiter) => ({ delimiter, count: firstLine.split(delimiter).length }));
  const delimiter = counts.sort((a, b) => b.count - a.count)[0].delimiter;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
};

const normalizeHeader = (value: string) => value.toLocaleLowerCase('en-US').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();

type ImportField = 'title' | 'status' | 'playedType' | 'rating' | 'platform' | 'slug' | 'url' | 'igdbId' | 'startedAt' | 'finishedAt' | 'hours' | 'note' | 'favorite' | 'year' | 'coverUrl';

const HEADER_ALIASES: Record<ImportField, string[]> = {
  title: ['title', 'name', 'game', 'game title', 'game name', 'oyun', 'oyun adı'],
  status: ['status', 'state', 'list', 'log status', 'game status', 'durum'],
  playedType: ['played type', 'play type', 'completion', 'completion status', 'played status', 'finish type'],
  rating: ['rating', 'score', 'stars', 'my rating', 'user rating', 'puan'],
  platform: ['platform', 'played on', 'played platform', 'platform played', 'owned platform'],
  slug: ['slug', 'game slug', 'backloggd slug', 'igdb slug'],
  url: ['url', 'link', 'backloggd url', 'game url', 'backloggd link'],
  igdbId: ['igdb id', 'igdbid', 'game igdb id'],
  startedAt: ['started', 'start date', 'started at', 'started on', 'date started', 'start'],
  finishedAt: ['finished', 'finish date', 'finished at', 'finished on', 'date finished', 'completed at', 'completed on', 'date completed', 'end date'],
  hours: ['hours', 'hours played', 'time played', 'playtime', 'play time', 'time'],
  note: ['review', 'notes', 'note', 'comment', 'review text', 'not'],
  favorite: ['favorite', 'favourite', 'liked', 'like', 'is favorite'],
  year: ['year', 'release year', 'release date', 'released', 'first release date'],
  coverUrl: ['cover', 'cover url', 'image', 'image url', 'cover image'],
};

const HEADER_INDEX = (() => {
  const index = new Map<string, ImportField>();
  (Object.keys(HEADER_ALIASES) as ImportField[]).forEach((field) => HEADER_ALIASES[field].forEach((alias) => index.set(normalizeHeader(alias), field)));
  return index;
})();

/** Maps a header (also "game.name" / "game_slug" style keys) to an import field. */
const fieldForHeader = (header: string): ImportField | undefined => HEADER_INDEX.get(normalizeHeader(header));

const STATUS_WORDS: [RegExp, GameStatus, GamePlayedType?][] = [
  [/^(completed|complete|beaten|finished|mastered|bitirdim|bitti|tamamland[ıi])$/, 'played', 'completed'],
  [/^(retired|emekliye ayırdım)$/, 'played', 'retired'],
  [/^(shelved|on hold|paused|rafa kaldırdım|ara verdim)$/, 'played', 'shelved'],
  [/^(abandoned|dropped|yarıda bıraktım|bıraktım)$/, 'played', 'abandoned'],
  [/^(played|oynadım)$/, 'played'],
  [/^(playing|currently playing|now playing|oynuyorum)$/, 'playing'],
  [/^(backlog|backlogged|to play|want to play|plan to play|oynayacağım)$/, 'backlog'],
  [/^(wishlist|wishlisted|wish list|want|istek listesi|istiyorum)$/, 'wishlist'],
];

/** "Completed" → played/completed, "Playing" → playing, … (English and Turkish words). */
export const parseGameStatusWord = (value: unknown): { status: GameStatus; playedType?: GamePlayedType } | null => {
  const word = str(value).trim().toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');
  if (!word) return null;
  const match = STATUS_WORDS.find(([pattern]) => pattern.test(word));
  return match ? { status: match[1], playedType: match[2] } : null;
};

const PLAYED_TYPE_ONLY = /^(completed|retired|shelved|abandoned|played)$/;

/** Local-midnight timestamp of an ISO / common date string; unix seconds and ms are accepted too. */
const parseImportDate = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value < 1e11 ? value * 1000 : value;
  const text = str(value).trim();
  if (!text) return undefined;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) {
    const time = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime();
    return Number.isFinite(time) ? time : undefined;
  }
  const dotted = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(text);
  if (dotted) {
    const time = new Date(Number(dotted[3]), Number(dotted[2]) - 1, Number(dotted[1])).getTime();
    return Number.isFinite(time) ? time : undefined;
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

/** "12.5", "12,5", "12h 30m", "12:30" → hours. */
const parseImportHours = (value: unknown): number | undefined => {
  if (typeof value === 'number') return normalizeGameHours(value);
  const text = str(value).trim().toLowerCase();
  if (!text) return undefined;
  const clock = /^(\d+):(\d{2})$/.exec(text);
  if (clock) return normalizeGameHours(Number(clock[1]) + Number(clock[2]) / 60);
  const hours = /(\d+(?:[.,]\d+)?)\s*h/.exec(text);
  const minutes = /(\d+)\s*m/.exec(text);
  if (hours || minutes) return normalizeGameHours(Number((hours?.[1] || '0').replace(',', '.')) + Number(minutes?.[1] || 0) / 60);
  return normalizeGameHours(text);
};

const slugFromUrl = (value: unknown) => {
  const match = /backloggd\.com\/games\/([a-z0-9][a-z0-9-]*)/i.exec(str(value));
  return match ? normalizeGameSlug(match[1]) : undefined;
};

const isTruthyFlag = (value: unknown) => value === true || /^(true|yes|1|evet|x|♥|❤)$/i.test(str(value).trim());

type RawImportRow = { values: Partial<Record<ImportField, unknown>>; ratingRaw?: number };

/** Turns one mapped row into a partial game; null when it has no title. */
const rowToGame = (row: RawImportRow, ratingScale: number): Partial<GameItem> | null => {
  const { values } = row;
  const title = str(values.title).trim();
  if (!title) return null;
  const game: Partial<GameItem> = { title: title.slice(0, 200) };
  const statusWord = parseGameStatusWord(values.status);
  const typeWord = parseGameStatusWord(values.playedType);
  if (statusWord) {
    game.status = statusWord.status;
    if (statusWord.playedType) game.playedType = statusWord.playedType;
  }
  if (typeWord && PLAYED_TYPE_ONLY.test(str(values.playedType).trim().toLowerCase())) {
    game.status = 'played';
    game.playedType = typeWord.playedType || 'played';
  }
  if (row.ratingRaw !== undefined) game.rating = normalizeGameRating(row.ratingRaw / ratingScale);
  const platform = str(values.platform).trim();
  if (platform) game.platform = platform.split(/\s*[,;|]\s*/)[0].slice(0, 60);
  game.slug = normalizeGameSlug(values.slug) || slugFromUrl(values.url) || slugFromUrl(values.slug);
  const igdbId = Number(str(values.igdbId).trim() || values.igdbId);
  if (Number.isInteger(igdbId) && igdbId > 0) game.igdbId = igdbId;
  game.startedAt = parseImportDate(values.startedAt);
  game.finishedAt = parseImportDate(values.finishedAt);
  game.hours = parseImportHours(values.hours);
  const note = str(values.note).trim();
  if (note) game.note = note.slice(0, 4000);
  if (isTruthyFlag(values.favorite)) game.isFavorite = true;
  const yearText = str(values.year).trim() || (typeof values.year === 'number' ? String(values.year) : '');
  const year = Number(/\d{4}/.exec(yearText)?.[0]);
  if (Number.isInteger(year) && year > 1950 && year < 2200) game.year = year;
  game.coverUrl = normalizeGameCoverUrl(values.coverUrl);
  if (!game.status) game.status = game.finishedAt ? 'played' : 'backlog';
  if (game.status === 'played' && !game.playedType) game.playedType = 'played';
  return game;
};

/** Backloggd ratings may come as 1–10 half stars: a file with any rating above 5 is read on a 10 scale. */
const toGames = (rows: RawImportRow[]) => {
  const ratingScale = rows.some((row) => (row.ratingRaw || 0) > 5) ? 2 : 1;
  const items: Partial<GameItem>[] = [];
  let skipped = 0;
  rows.forEach((row) => {
    const game = rowToGame(row, ratingScale);
    if (game) items.push(game);
    else skipped += 1;
  });
  return { items, skipped };
};

const readRating = (value: unknown) => {
  const numeric = typeof value === 'number' ? value : Number(str(value).trim().replace(',', '.'));
  return Number.isFinite(numeric) && numeric > 0 && numeric <= 10 ? numeric : undefined;
};

/** Flattens one level of nesting so { game: { name, slug } } is read like "game name", "game slug". */
const flattenRecord = (record: AnyRecord): Record<string, unknown> => {
  const flat: Record<string, unknown> = {};
  Object.entries(record).forEach(([key, value]) => {
    if (isRecord(value)) {
      Object.entries(value).forEach(([innerKey, innerValue]) => {
        if (!isRecord(innerValue)) flat[`${key} ${innerKey}`] = innerValue;
      });
    } else if (Array.isArray(value)) {
      if (value.every((item) => typeof item === 'string')) flat[key] = value.join(', ');
    } else {
      flat[key] = value;
    }
  });
  return flat;
};

const mapRecord = (record: Record<string, unknown>): RawImportRow => {
  const values: Partial<Record<ImportField, unknown>> = {};
  Object.entries(record).forEach(([key, value]) => {
    const field = fieldForHeader(key);
    if (field && values[field] === undefined && value !== null && value !== '') values[field] = value;
  });
  return { values, ratingRaw: readRating(values.rating) };
};

/** Finds the list of game objects in a JSON export: a top-level array or the first array of objects inside. */
const findRecordList = (value: unknown, depth = 0): AnyRecord[] | null => {
  if (Array.isArray(value)) return value.every(isRecord) && value.length ? (value as AnyRecord[]) : null;
  if (!isRecord(value) || depth > 2) return null;
  const preferred = ['games', 'logs', 'items', 'data', 'entries', 'library'];
  const keys = [...preferred.filter((key) => key in value), ...Object.keys(value).filter((key) => !preferred.includes(key))];
  for (const key of keys) {
    const found = findRecordList(value[key], depth + 1);
    if (found) return found;
  }
  return null;
};

// ---- Backloggd export: our console script (BACKLOGGD_EXPORT_SCRIPT) or the Toolkittd extension (JSON / CSV) ----
// Both read backloggd.com/u/{user}/games/added/type:…/ (list pages) and /log/edit/{gameId} (one JSON per game).
// Ratings are stored 0–10 (half stars); the list comes as is_play / is_playing / is_backlog / is_wishlist flags.

type BackloggdFields = {
  title: string;
  url?: string;
  isPlay: boolean;
  isPlaying: boolean;
  isBacklog: boolean;
  isWishlist: boolean;
  liked: boolean;
  /** 0–10 */
  rating: number;
  playType?: string;
  mastered: boolean;
  startDate?: unknown;
  finishDate?: unknown;
  hours: number;
  review: string;
  /** IGDB platform id of the playthrough (Backloggd uses IGDB's ids). */
  platformId?: number;
};

const toNumber = (value: unknown) => {
  const numeric = typeof value === 'number' ? value : Number(str(value).trim().replace(',', '.'));
  return Number.isFinite(numeric) ? numeric : 0;
};

const isBackloggdJsonRecord = (record: AnyRecord) => isRecord(record.game_log) || isRecord(record.playthroughs);

const readBackloggdJsonRecord = (record: AnyRecord): BackloggdFields => {
  const log = isRecord(record.game_log) ? record.game_log : {};
  const playthroughs = isRecord(record.playthroughs) ? Object.values(record.playthroughs).filter(isRecord) : [];
  const recent = playthroughs.find((item) => item.id === record.most_recent_playthrough_id) || playthroughs[0] || {};
  const dated = recent.start_date || recent.finish_date ? recent : playthroughs.find((item) => item.start_date || item.finish_date) || recent;
  const logHours = toNumber(log.total_hours) + toNumber(log.total_minutes) / 60;
  return {
    title: str(record.name) || str(record.title),
    url: str(record.url) || undefined,
    isPlay: log.is_play === true,
    isPlaying: log.is_playing === true,
    isBacklog: log.is_backlog === true,
    isWishlist: log.is_wishlist === true,
    liked: log.game_liked === true,
    rating: toNumber(log.rating) || toNumber(recent.rating),
    playType: str(log.status) || undefined,
    mastered: playthroughs.some((item) => item.is_master === true),
    startDate: dated.start_date,
    finishDate: dated.finish_date,
    hours: logHours || toNumber(recent.hours_played) + toNumber(recent.mins_played) / 60,
    review: [recent, ...playthroughs].map((item) => str(item.review).trim()).find(Boolean) || '',
    platformId: normalizePositiveInt(recent.played_platform) || normalizePositiveInt(recent.platform)
      || playthroughs.map((item) => normalizePositiveInt(item.played_platform) || normalizePositiveInt(item.platform)).find(Boolean),
  };
};

const isBackloggdCsv = (headers: string[]) => headers.includes('currently playing') && headers.includes('in backlog');

const readBackloggdCsvRow = (headers: string[], cells: string[]): BackloggdFields => {
  const col = (name: string) => {
    const index = headers.indexOf(name);
    return index >= 0 ? (cells[index] || '').trim() : '';
  };
  const totalHours = toNumber(col('total hours')) + toNumber(col('total minutes')) / 60;
  return {
    title: col('game name') || col('name'),
    url: col('backloggd url') || undefined,
    isPlay: isTruthyFlag(col('played')),
    isPlaying: isTruthyFlag(col('currently playing')),
    isBacklog: isTruthyFlag(col('in backlog')),
    isWishlist: isTruthyFlag(col('in wishlist')),
    liked: isTruthyFlag(col('liked')),
    rating: toNumber(col('rating')),
    mastered: isTruthyFlag(col('mastered')),
    startDate: col('start date'),
    finishDate: col('finish date'),
    hours: totalHours || toNumber(col('playthrough hours')) + toNumber(col('playthrough minutes')) / 60,
    review: col('review'),
  };
};

const BACKLOGGD_PLAY_TYPES = /^(completed|played|retired|shelved|abandoned)$/;

const backloggdToGame = (fields: BackloggdFields, trustPlayType: boolean): Partial<GameItem> | null => {
  const title = fields.title.trim();
  if (!title) return null;
  const started = parseImportDate(fields.startDate);
  const finished = parseImportDate(fields.finishDate);
  const review = fields.review.trim();
  const status: GameStatus = fields.isPlaying ? 'playing'
    : fields.isPlay ? 'played'
      : fields.isBacklog ? 'backlog'
        : fields.isWishlist ? 'wishlist'
          : fields.rating > 0 || review || finished ? 'played' : 'backlog';
  const game: Partial<GameItem> = { title: title.slice(0, 200), status };
  if (status === 'played') {
    const type = (fields.playType || '').trim().toLowerCase();
    game.playedType = fields.mastered ? 'completed' : trustPlayType && BACKLOGGD_PLAY_TYPES.test(type) ? (type as GamePlayedType) : 'played';
  }
  if (fields.rating > 0 && fields.rating <= 10) game.rating = normalizeGameRating(fields.rating / 2);
  const slug = slugFromUrl(fields.url);
  if (slug) game.slug = slug;
  if ((status === 'playing' || status === 'played') && started) game.startedAt = started;
  if (status === 'played' && finished) game.finishedAt = finished;
  const hours = fields.hours > 0 ? normalizeGameHours(Math.round(fields.hours * 10) / 10) : undefined;
  if (hours) game.hours = hours;
  if (review) game.note = review.slice(0, 4000);
  if (fields.liked) game.isFavorite = true;
  if (fields.platformId) game.platformId = fields.platformId;
  return game;
};

/**
 * Backloggd's own log "status" is "completed" for nearly every game (Toolkittd notes this), so it is used
 * only when the file holds more than that one value; otherwise played games come in as plain "Oynadım".
 */
const toBackloggdGames = (rows: BackloggdFields[]) => {
  const types = new Set(rows.filter((row) => row.isPlay && !row.isPlaying).map((row) => (row.playType || '').trim().toLowerCase()).filter(Boolean));
  const trustPlayType = types.size > 1 || (types.size === 1 && !types.has('completed'));
  const items: Partial<GameItem>[] = [];
  let skipped = 0;
  rows.forEach((row) => {
    const game = backloggdToGame(row, trustPlayType);
    if (game) items.push(game);
    else skipped += 1;
  });
  return { items, skipped };
};

/**
 * Pasted into the browser console on backloggd.com while signed in. Read-only: walks the user's
 * Played / Playing / Backlog / Wishlist pages and /log/edit/{id}, then downloads one JSON file
 * (Toolkittd's JSON shape + the game's Backloggd URL) that parseGamesImport reads.
 * Plain ES2017, no template literals (this is a String.raw literal).
 */
export const BACKLOGGD_EXPORT_SCRIPT = String.raw`(async () => {
  // Ahmet's App - Backloggd listesini indirir. Yalnızca okur, hesabında hiçbir şeyi değiştirmez.
  if (!/(^|\.)backloggd\.com$/.test(location.hostname)) { alert('Bu betiği backloggd.com sekmesinde çalıştır.'); return; }
  const nav = document.getElementById('navbarDropdown');
  const user = nav && nav.childNodes[0] && (nav.childNodes[0].textContent || '').trim();
  if (!user) { alert('Önce Backloggd hesabına giriş yap.'); return; }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const get = async (url, asJson) => {
    for (let attempt = 1; attempt <= 4; attempt++) {
      const res = await fetch(url, { credentials: 'same-origin', headers: { Accept: asJson ? 'application/json' : 'text/html' } });
      if (res.ok) return asJson ? res.json() : res.text();
      if (res.status !== 429 && res.status < 500) throw new Error(url + ' -> HTTP ' + res.status);
      await sleep(3000 * attempt);
    }
    throw new Error(url + ' -> yanıt alınamadı');
  };
  const readPage = (html) => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    let cards = doc.querySelectorAll('#user_games .card.game-cover[game_id], #user-games-library-container .card.game-cover[game_id]');
    if (!cards.length) cards = doc.querySelectorAll('.card.game-cover[game_id]');
    const games = Array.from(cards).map((card) => {
      const text = card.querySelector('.game-text-centered');
      const img = card.querySelector('img.card-img') || card.querySelector('img');
      const link = card.querySelector('a.cover-link') || card.querySelector('a[href^="/games/"]');
      return {
        id: card.getAttribute('game_id'),
        name: ((text && text.textContent) || (img && img.getAttribute('alt')) || '').trim(),
        url: link ? new URL(link.getAttribute('href'), location.origin).href : '',
      };
    });
    let total = 0;
    doc.querySelectorAll('.subtitle-text').forEach((el) => {
      const match = /([\d,.]+)\s+games?\b/i.exec(el.textContent || '');
      if (match && !total) total = Number(match[1].replace(/[,.]/g, ''));
    });
    return { games, total };
  };
  try {
    const listUrl = '/u/' + encodeURIComponent(user) + '/games/added/type:played,playing,backlog,wishlist/?page=';
    console.log('Backloggd: ' + user + ' listesi okunuyor...');
    const first = readPage(await get(listUrl + '1', false));
    if (!first.games.length) { alert('Listede oyun bulunamadı. Backloggd sayfa yapısı değişmiş olabilir.'); return; }
    const pages = Math.min(200, Math.max(1, Math.ceil((first.total || first.games.length) / first.games.length)));
    const byId = new Map();
    first.games.forEach((game) => byId.set(game.id, game));
    for (let page = 2; page <= pages; page++) {
      await sleep(400);
      const next = readPage(await get(listUrl + page, false));
      if (!next.games.length) break;
      next.games.forEach((game) => { if (!byId.has(game.id)) byId.set(game.id, game); });
      console.log('Sayfa ' + page + '/' + pages);
    }
    const games = Array.from(byId.values());
    const out = [];
    let failed = 0;
    for (let i = 0; i < games.length; i++) {
      try {
        const log = await get('/log/edit/' + encodeURIComponent(games[i].id), true);
        out.push(Object.assign({}, games[i], log));
      } catch (error) {
        failed++;
        console.warn(games[i].name + ': ' + error.message);
      }
      if ((i + 1) % 10 === 0 || i === games.length - 1) console.log('Oyun ' + (i + 1) + '/' + games.length);
      await sleep(150);
    }
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'backloggd-' + user + '-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    alert(out.length + ' oyun indirildi' + (failed ? ', ' + failed + ' oyun okunamadı (konsola bak)' : '') + '. Dosyayı Oyunlar → İçe aktar ile yükle.');
  } catch (error) {
    console.error(error);
    alert('İndirme yarıda kaldı: ' + error.message);
  }
})();`;

export type GamesImportFormat = 'own' | 'backloggd' | 'json' | 'csv';
export type GamesImportResult = { format: GamesImportFormat; items: Partial<GameItem>[]; skipped: number };

/** Reads our own JSON backup, a Backloggd JSON export or a CSV export. Null when nothing usable was found. */
export const parseGamesImport = (text: string): GamesImportResult | null => {
  const trimmed = text.replace(/^﻿/, '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
    if (isRecord(parsed) && parsed.type === GAMES_JSON_TYPE && Array.isArray(parsed.games)) {
      const items = normalizeGames(parsed.games);
      return { format: 'own', items, skipped: parsed.games.length - items.length };
    }
    const list = findRecordList(parsed);
    if (!list) return null;
    if (list.some(isBackloggdJsonRecord)) {
      const backloggd = toBackloggdGames(list.map(readBackloggdJsonRecord));
      return backloggd.items.length ? { format: 'backloggd', ...backloggd } : null;
    }
    const { items, skipped } = toGames(list.map((record) => mapRecord(flattenRecord(record))));
    return items.length ? { format: 'json', items, skipped } : null;
  }
  const rows = parseCsv(trimmed);
  if (rows.length < 2) return null;
  const headers = rows[0].map((cell) => cell.trim());
  const normalizedHeaders = headers.map(normalizeHeader);
  if (isBackloggdCsv(normalizedHeaders)) {
    const backloggd = toBackloggdGames(rows.slice(1).map((cells) => readBackloggdCsvRow(normalizedHeaders, cells)));
    return backloggd.items.length ? { format: 'backloggd', ...backloggd } : null;
  }
  if (!headers.some((header) => fieldForHeader(header) === 'title')) return null;
  const records = rows.slice(1).map((cells) => {
    const record: Record<string, unknown> = {};
    headers.forEach((header, index) => {
      record[header] = (cells[index] || '').trim();
    });
    return mapRecord(record);
  });
  const { items, skipped } = toGames(records);
  return items.length ? { format: 'csv', items, skipped } : null;
};

const isEmptyValue = (value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

export type GamesMergeResult = { next: GameItem[]; added: number; merged: number; skipped: number };

/**
 * Merges imported games: the same game (IGDB id / slug / title) only gets its missing fields filled
 * (local values always win); new games are added on top. Never duplicates, never overwrites.
 */
export const mergeImportedGames = (current: GameItem[], incoming: Partial<GameItem>[], keepIds: boolean, now = Date.now()): GamesMergeResult => {
  const next = [...current];
  const added: GameItem[] = [];
  let merged = 0;
  let skipped = 0;
  incoming.forEach((raw, position) => {
    const candidate = normalizeGame({
      ...raw,
      id: keepIds && typeof raw.id === 'string' && raw.id ? raw.id : createGameId(),
      createdAt: typeof raw.createdAt === 'number' && raw.createdAt > 0 ? raw.createdAt : now - position,
    });
    if (!candidate) {
      skipped += 1;
      return;
    }
    const existingIndex = next.findIndex((game) => (keepIds && game.id === candidate.id) || isSameGame(game, candidate));
    if (existingIndex >= 0) {
      const local = next[existingIndex];
      const combined: AnyRecord = { ...local };
      Object.entries(candidate).forEach(([key, value]) => {
        if (key === 'id' || key === 'createdAt' || key === 'status') return;
        if (key === 'playedType' && local.status !== 'played') return;
        if (isEmptyValue(combined[key]) && !isEmptyValue(value)) combined[key] = value;
      });
      const normalized = normalizeGame(combined) || local;
      if (JSON.stringify(normalized) !== JSON.stringify(local)) {
        next[existingIndex] = normalized;
        merged += 1;
      } else {
        skipped += 1;
      }
      return;
    }
    if (added.some((game) => game.id === candidate.id || isSameGame(game, candidate))) {
      skipped += 1;
      return;
    }
    added.push(candidate);
  });
  return { next: [...added, ...next], added: added.length, merged, skipped };
};

export const buildGamesJsonExport = (games: GameItem[]) =>
  JSON.stringify({ type: GAMES_JSON_TYPE, version: 1, exportedAt: new Date().toISOString(), count: games.length, games }, null, 2);

/**
 * Games whose IGDB data should be (re)fetched: never synced; upcoming and checked over a day ago
 * (release dates move); anything else monthly (time-to-beat data grows, covers get added).
 */
export const pickGamesToSync = (games: GameItem[], now = Date.now()) => games.filter((game) => {
  if (!game.igdbId && !game.slug) return false;
  if (!game.igdbSyncedAt) return true;
  const age = now - game.igdbSyncedAt;
  return (isUpcomingGame(game, now) && age > DAY_MS) || age > 30 * DAY_MS;
});

/** Games still missing a cover that IGDB could fill (shown as a hint). */
export const countGamesMissingCover = (games: GameItem[]) => games.filter((game) => !game.coverUrl && (game.igdbId || game.slug)).length;

const withoutSyncStamp = (game: GameItem) => {
  const copy: AnyRecord = { ...game };
  delete copy.igdbSyncedAt;
  return JSON.stringify(copy);
};

/**
 * Applies /igdb/lookup results to the matching games (by id, then slug). Every game in `queriedIds`
 * gets igdbSyncedAt = now, matched or not, so it is not asked again right away. `changed` counts real data changes.
 */
export const applyIgdbLookup = (games: GameItem[], results: IgdbGame[], queriedIds?: Set<string>, now = Date.now()): { next: GameItem[]; changed: number } => {
  let changed = 0;
  const next = games.map((game) => {
    const match = results.find((item) => (game.igdbId && item.igdbId === game.igdbId) || (game.slug && item.slug === game.slug));
    let updated = match ? applyIgdbMatch(game, match) : game;
    if (match && withoutSyncStamp(updated) !== withoutSyncStamp(game)) changed += 1;
    if (queriedIds?.has(game.id)) updated = { ...updated, igdbSyncedAt: now };
    return updated;
  });
  return { next, changed };
};

// ---------- platform played on (Backloggd import → IGDB platform name) ----------

/** Unique IGDB platform ids still waiting for a name (at most one /igdb/platforms call). */
export const pickPlatformIdsToResolve = (games: GameItem[], limit = 50) =>
  Array.from(new Set(games.filter((game) => game.platformId && !game.platform).map((game) => game.platformId as number))).slice(0, limit);

/**
 * Sets `platform` from resolved names. A name is only used when it is one of the game's own IGDB
 * platforms (or the game has none listed), so a wrong id can never label a game with a foreign platform.
 * Ids that were asked about are dropped afterwards either way.
 */
export const applyPlatformNames = (games: GameItem[], names: Map<number, string>, askedIds: number[]): { next: GameItem[]; changed: number } => {
  const asked = new Set(askedIds);
  let changed = 0;
  const next = games.map((game) => {
    if (!game.platformId || game.platform || !asked.has(game.platformId)) return game;
    const name = names.get(game.platformId);
    const updated: GameItem = { ...game };
    delete updated.platformId;
    if (name && (!game.platforms?.length || game.platforms.includes(name))) {
      updated.platform = name;
      changed += 1;
    }
    return updated;
  });
  return { next, changed };
};

// ---------- Steam: accounts ----------

/** Synced: the Steam accounts the list follows (own ones and friends' you play on). */
export const GAMES_STEAM_ACCOUNTS_KEY = '@Games:steamAccounts';
export const MAX_STEAM_ACCOUNTS = 10;

/** `mine`: every played game counts and its wishlist is followed. `friend`: only `includedAppIds` count (Steam can't tell who played). */
export type SteamAccountKind = 'mine' | 'friend';
export type SteamAccount = { id: string; label: string; profile: string; kind: SteamAccountKind; includedAppIds?: number[]; createdAt: number };

export const STEAM_ACCOUNT_KINDS: { id: SteamAccountKind; label: string; hint: string }[] = [
  { id: 'mine', label: 'Benim', hint: 'Oynadığın her oyun sayılır, istek listesi de buraya aktarılır.' },
  { id: 'friend', label: 'Arkadaşımın', hint: 'Yalnızca senin oynadığını işaretlediğin oyunlar sayılır.' },
];

export const createSteamAccountId = () => `steam-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const normalizeAppIds = (value: unknown, limit: number): number[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const ids = [...new Set(value.filter((item): item is number => normalizePositiveInt(item) !== undefined))].slice(0, limit);
  return ids.length ? ids : undefined;
};

/** The stored account list, repaired (no profile → dropped, duplicate ids → dropped). Unknown fields are kept. */
export const normalizeSteamAccounts = (raw: unknown): SteamAccount[] => {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).flatMap((item, index) => {
    if (!isRecord(item)) return [];
    const profile = str(item.profile).trim().slice(0, 200);
    const id = STEAM_ACCOUNT_ID_PATTERN.test(str(item.id)) ? str(item.id) : `steam-${index}`;
    if (!profile || seen.has(id)) return [];
    seen.add(id);
    const account: AnyRecord = {
      ...item,
      id,
      label: str(item.label).trim().slice(0, 40) || `Steam hesabı ${index + 1}`,
      profile,
      kind: item.kind === 'friend' ? 'friend' : 'mine',
      createdAt: normalizeTimestamp(item.createdAt) || 0,
    };
    setOrDelete(account, 'includedAppIds', account.kind === 'friend' ? normalizeAppIds(item.includedAppIds, 5000) : undefined);
    return [account as SteamAccount];
  }).slice(0, MAX_STEAM_ACCOUNTS);
};

/** The single profile the first Steam version kept on the device becomes the first (own) account. */
export const steamAccountsWithLegacy = (accounts: SteamAccount[], legacyProfile?: string, now = Date.now()): SteamAccount[] => {
  const profile = (legacyProfile || '').trim().slice(0, 200);
  if (accounts.length || !profile) return accounts;
  return [{ id: createSteamAccountId(), label: 'Steam hesabım', profile, kind: 'mine', createdAt: now }];
};

// ---------- Steam: play time ----------

/** One played game as the Worker's /steam/games returns it. */
export type SteamGame = { appId: number; name: string; minutes: number; lastPlayed?: number; igdbId?: number };

export const normalizeSteamGames = (raw: unknown): SteamGame[] => (Array.isArray(raw) ? raw : []).flatMap((item) => {
  if (!isRecord(item)) return [];
  const appId = normalizePositiveInt(item.appId);
  const name = str(item.name).trim().slice(0, 200);
  const minutes = typeof item.minutes === 'number' && Number.isFinite(item.minutes) && item.minutes > 0 ? Math.round(item.minutes) : 0;
  if (!appId || !name || !minutes) return [];
  return [{ appId, name, minutes, lastPlayed: normalizeTimestamp(item.lastPlayed), igdbId: normalizePositiveInt(item.igdbId) }];
});

export const normalizeSteamAppIds = (raw: unknown): number[] => normalizeAppIds(raw, 10000) || [];

/** Steam names carry ™/®/©; drop them for display and matching. */
export const steamTitle = (name: string) => name.replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();

export const steamHours = (minutes: number) => Math.max(0.1, Math.round((minutes / 60) * 10) / 10);

/** Portrait library art; games without it fall back to the initials tile. */
export const steamCoverUrl = (appId: number) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`;

/** One account's fetched games. */
export type SteamAccountGames = { account: SteamAccount; games: SteamGame[] };

/** A Steam game with the minutes of every account that counts for it. */
export type SteamTotal = { appId: number; name: string; igdbId?: number; byAccount: Record<string, number> };

export const steamMinutesSum = (byAccount?: Record<string, number>) =>
  Object.values(byAccount || {}).reduce((sum, minutes) => sum + minutes, 0);

/** Own accounts: every played game. Friends' accounts: only the games marked as yours. Sorted by total time. */
export const combineSteamPlaytime = (fetched: SteamAccountGames[]): SteamTotal[] => {
  const totals = new Map<number, SteamTotal>();
  fetched.forEach(({ account, games }) => {
    const included = account.kind === 'friend' ? new Set(account.includedAppIds || []) : null;
    games.forEach((game) => {
      if (included && !included.has(game.appId)) return;
      const total = totals.get(game.appId) || { appId: game.appId, name: game.name, byAccount: {} };
      if (!total.igdbId && game.igdbId) total.igdbId = game.igdbId;
      total.byAccount[account.id] = game.minutes;
      totals.set(game.appId, total);
    });
  });
  return [...totals.values()].sort((a, b) => steamMinutesSum(b.byAccount) - steamMinutesSum(a.byAccount));
};

/** List game for a Steam app: same app id, then IGDB id, then title (never one already linked to another app). */
const findSteamGame = (games: GameItem[], used: Set<string>, appId: number, igdbId: number | undefined, name: string) => {
  const free = (game: GameItem) => !used.has(game.id) && (!game.steamAppId || game.steamAppId === appId);
  const key = gameTitleKey(steamTitle(name));
  return games.find((game) => !used.has(game.id) && game.steamAppId === appId)
    || (igdbId ? games.find((game) => free(game) && game.igdbId === igdbId) : undefined)
    || games.find((game) => free(game) && gameTitleKey(game.title) === key);
};

export type SteamPlaytimeUpdate = { gameId: string; title: string; appId?: number; minutes: Record<string, number>; hours?: number; currentHours?: number };

const sameMinutes = (a: Record<string, number> = {}, b: Record<string, number> = {}) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

/**
 * Per-account minutes onto the list. `syncedAccountIds`: accounts read this time (their old numbers are replaced,
 * so a friend game you unmark stops counting); `knownAccountIds`: every saved account (numbers of deleted accounts
 * are dropped). Hours = max(current, Steam total), so they are never lowered and never double counted.
 * `unmatched`: counted Steam games that aren't in the list.
 */
export const planSteamPlaytime = (games: GameItem[], totals: SteamTotal[], syncedAccountIds: string[], knownAccountIds: string[]) => {
  const synced = new Set(syncedAccountIds);
  const known = new Set(knownAccountIds);
  const used = new Set<string>();
  const matched = new Map<string, SteamTotal>();
  const unmatched: SteamTotal[] = [];
  totals.forEach((total) => {
    const game = findSteamGame(games, used, total.appId, total.igdbId, total.name);
    if (!game) {
      unmatched.push(total);
      return;
    }
    used.add(game.id);
    matched.set(game.id, total);
  });
  const updates: SteamPlaytimeUpdate[] = [];
  games.forEach((game) => {
    const total = matched.get(game.id);
    if (!total && !game.steamMinutes) return;
    const minutes: Record<string, number> = {};
    Object.entries(game.steamMinutes || {}).forEach(([id, amount]) => {
      if (known.has(id) && !synced.has(id)) minutes[id] = amount;
    });
    if (total) Object.assign(minutes, total.byAccount);
    const sum = steamMinutesSum(minutes);
    const hours = sum ? Math.max(game.hours || 0, steamHours(sum)) : game.hours;
    const appId = total ? total.appId : game.steamAppId;
    if (sameMinutes(minutes, game.steamMinutes) && hours === game.hours && appId === game.steamAppId) return;
    updates.push({ gameId: game.id, title: game.title, appId, minutes, hours, currentHours: game.hours });
  });
  return { updates, unmatched };
};

/** Updates whose hours go up (the ones worth showing). */
export const steamHourRaises = (updates: SteamPlaytimeUpdate[]) => updates.filter((update) => (update.hours || 0) > (update.currentHours || 0));

export const applySteamPlaytime = (games: GameItem[], updates: SteamPlaytimeUpdate[]): { next: GameItem[]; raised: number } => {
  const byId = new Map(updates.map((update) => [update.gameId, update]));
  let raised = 0;
  const next = games.map((game) => {
    const update = byId.get(game.id);
    if (!update) return game;
    if ((update.hours || 0) > (game.hours || 0)) raised += 1;
    const updated: AnyRecord = { ...game };
    setOrDelete(updated, 'steamMinutes', Object.keys(update.minutes).length ? { ...update.minutes } : undefined);
    setOrDelete(updated, 'hours', update.hours);
    setOrDelete(updated, 'steamAppId', update.appId);
    return updated as GameItem;
  });
  return { next, raised };
};

/** A new "Oynadım" entry from a counted Steam game (IGDB fills the cover later when the id is known). */
export const gameFromSteam = (total: SteamTotal, now = Date.now()): GameItem => {
  const game: GameItem = {
    id: createGameId(),
    title: steamTitle(total.name) || total.name,
    status: 'played',
    playedType: 'played',
    platform: 'PC',
    hours: steamHours(steamMinutesSum(total.byAccount)),
    steamAppId: total.appId,
    steamMinutes: { ...total.byAccount },
    createdAt: now,
  };
  if (total.igdbId) game.igdbId = total.igdbId;
  else game.coverUrl = steamCoverUrl(total.appId);
  return game;
};

// ---------- Steam: wishlist ----------

/** One wishlist entry as the Worker's /steam/wishlist returns it. */
export type SteamWishlistItem = { appId: number; name: string; addedAt?: number; igdbId?: number };

export const normalizeSteamWishlist = (raw: unknown): SteamWishlistItem[] => {
  const seen = new Set<number>();
  return (Array.isArray(raw) ? raw : []).flatMap((item) => {
    if (!isRecord(item)) return [];
    const appId = normalizePositiveInt(item.appId);
    const name = str(item.name).trim().slice(0, 200);
    if (!appId || !name || seen.has(appId)) return [];
    seen.add(appId);
    return [{ appId, name, addedAt: normalizeTimestamp(item.addedAt), igdbId: normalizePositiveInt(item.igdbId) }];
  });
};

export type SteamWishlistLink = { gameId: string; title: string; appId: number };
/** In the app's wishlist, came from Steam, no longer on any own account's Steam wishlist. `owned`: bought meanwhile. */
export type SteamWishlistGone = { gameId: string; title: string; appId: number; owned: boolean };
export type SteamWishlistPlan = { toAdd: SteamWishlistItem[]; toLink: SteamWishlistLink[]; gone: SteamWishlistGone[] };

/**
 * Own accounts' Steam wishlists (merged) against the list. Games already in the list in another state are left alone.
 * `complete`: every own account's wishlist was read; only then can a missing game count as gone.
 */
export const planSteamWishlist = (games: GameItem[], items: SteamWishlistItem[], complete: boolean, ownedAppIds: Iterable<number> = []): SteamWishlistPlan => {
  const used = new Set<string>();
  const toAdd: SteamWishlistItem[] = [];
  const toLink: SteamWishlistLink[] = [];
  items.forEach((item) => {
    const game = findSteamGame(games, used, item.appId, item.igdbId, item.name);
    if (!game) {
      toAdd.push(item);
      return;
    }
    used.add(game.id);
    if (game.status === 'wishlist' && (!game.steamWishlist || game.steamAppId !== item.appId)) {
      toLink.push({ gameId: game.id, title: game.title, appId: item.appId });
    }
  });
  const listed = new Set(items.map((item) => item.appId));
  const owned = new Set(ownedAppIds);
  const gone = complete
    ? games.flatMap((game) => (game.status === 'wishlist' && game.steamWishlist && game.steamAppId && !listed.has(game.steamAppId)
      ? [{ gameId: game.id, title: game.title, appId: game.steamAppId, owned: owned.has(game.steamAppId) }]
      : []))
    : [];
  return { toAdd, toLink, gone };
};

/** What to do with a game that left the Steam wishlist: move to "Oynayacağım", delete, or keep (unlinked from Steam). */
export type SteamGoneAction = 'backlog' | 'remove' | 'keep';

export const gameFromSteamWishlist = (item: SteamWishlistItem, now = Date.now()): GameItem => {
  const game: GameItem = {
    id: createGameId(),
    title: steamTitle(item.name) || item.name,
    status: 'wishlist',
    platform: 'PC',
    steamAppId: item.appId,
    steamWishlist: true,
    createdAt: item.addedAt && item.addedAt < now ? item.addedAt : now,
  };
  if (item.igdbId) game.igdbId = item.igdbId;
  else game.coverUrl = steamCoverUrl(item.appId);
  return game;
};

export const applySteamWishlist = (
  games: GameItem[],
  links: SteamWishlistLink[],
  goneActions: Map<string, SteamGoneAction>,
  now = Date.now(),
): { next: GameItem[]; linked: number; moved: number; removed: number } => {
  const linkById = new Map(links.map((link) => [link.gameId, link]));
  let linked = 0;
  let moved = 0;
  let removed = 0;
  const next = games.flatMap((game) => {
    const link = linkById.get(game.id);
    if (link) {
      linked += 1;
      return [{ ...game, steamAppId: link.appId, steamWishlist: true }];
    }
    const action = goneActions.get(game.id);
    if (!action) return [game];
    if (action === 'remove') {
      removed += 1;
      return [];
    }
    const updated: GameItem = action === 'backlog' ? applyGameStatus(game, 'backlog', now) : { ...game };
    if (action === 'backlog') moved += 1;
    delete updated.steamWishlist;
    return [updated];
  });
  return { next, linked, moved, removed };
};
