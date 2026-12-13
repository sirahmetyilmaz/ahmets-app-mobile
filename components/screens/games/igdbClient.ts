import { WORKER_BASE_URL, fetchWithWorkerAuth, isWorkerAuthRequiredError } from '@/utils/workerApi';

import {
  normalizeIgdbGame,
  normalizeSteamAppIds,
  normalizeSteamGames,
  normalizeSteamWishlist,
  type IgdbGame,
  type SteamGame,
  type SteamWishlistItem,
} from './gamesCore';

// IGDB and Steam are reached only through the Worker (/igdb/*, /steam/games, /steam/wishlist); the keys stay there.
// Same requests and messages as the web app (src/pages/games/igdbClient.ts).

type Tx = (tr: string, en: string) => string;

export class GamesServiceError extends Error {
  kind: 'config' | 'not-deployed' | 'auth' | 'network' | 'server';
  constructor(kind: GamesServiceError['kind'], message: string) {
    super(message);
    this.kind = kind;
    this.name = 'GamesServiceError';
  }
}

const IGDB_BASE_URL = WORKER_BASE_URL ? `${WORKER_BASE_URL}/igdb` : '';
const STEAM_URL = WORKER_BASE_URL ? `${WORKER_BASE_URL}/steam` : '';

export const isIgdbConfigured = () => Boolean(IGDB_BASE_URL);

type Payload = { games?: unknown; schema?: number; platforms?: unknown; message?: string; code?: string; steamId?: string; ownedCount?: number; ownedAppIds?: unknown; items?: unknown } | null;

const requestWorker = async (url: string, tx: Tx, signal?: AbortSignal): Promise<Payload> => {
  let response: Response;
  try {
    response = await fetchWithWorkerAuth(url, { signal });
  } catch (error) {
    if ((error as { name?: string } | null)?.name === 'AbortError') throw error;
    if (isWorkerAuthRequiredError(error)) {
      throw new GamesServiceError('auth', tx('Bunun için hesabınla giriş yapmalısın.', 'Sign in to use this.'));
    }
    throw new GamesServiceError('network', tx('Bağlantı kurulamadı. İnternetini kontrol edip tekrar dene.', 'Could not connect. Check your internet and retry.'));
  }
  const payload = (await response.json().catch(() => null)) as Payload;
  if (response.status === 404 && payload?.message === 'Not found') {
    throw new GamesServiceError('not-deployed', tx('Bu özellik sunucuda henüz etkin değil (Worker güncellemesi bekleniyor).', 'This is not enabled on the server yet.'));
  }
  if (response.status === 403 && (payload?.code === 'email_not_verified' || payload?.code === 'steam_private')) {
    throw new GamesServiceError('auth', String(payload.message || tx('Bu özellik için e-posta adresini doğrulaman gerekiyor.', 'Verify your e-mail to use this feature.')));
  }
  if (response.status === 401 || response.status === 403) {
    throw new GamesServiceError('auth', tx('Oturum doğrulanamadı. Çıkış yapıp yeniden giriş yapmayı dene.', 'Session could not be verified. Sign out and in again.'));
  }
  if (response.status === 429) {
    throw new GamesServiceError('server', String(payload?.message || tx('Çok fazla istek gönderildi. Biraz bekleyip tekrar dene.', 'Too many requests. Wait a bit and retry.')));
  }
  if (response.status === 500 && payload?.message === 'IGDB anahtarları eksik.') {
    throw new GamesServiceError('not-deployed', tx('Oyun arama için sunucuya IGDB anahtarları henüz eklenmedi.', 'IGDB keys are not set on the server yet.'));
  }
  if (response.status === 500 && payload?.message === 'Steam anahtarı eksik.') {
    throw new GamesServiceError('not-deployed', tx('Steam için sunucuya Steam API anahtarı henüz eklenmedi.', 'The Steam API key is not set on the server yet.'));
  }
  if (!response.ok) throw new GamesServiceError('server', String(payload?.message || tx(`İstek başarısız (${response.status}).`, `Request failed (${response.status}).`)));
  return payload;
};

const requireIgdb = (tx: Tx) => {
  if (!IGDB_BASE_URL) throw new GamesServiceError('config', tx('Oyun arama bu sürümde kapalı (Worker adresi tanımlı değil).', 'Game search is off in this build.'));
};

const toGames = (payload: Payload) => (Array.isArray(payload?.games) ? payload.games : [])
  .map(normalizeIgdbGame)
  .filter((game): game is IgdbGame => game !== null);

export const searchIgdbGames = async (query: string, tx: Tx, signal?: AbortSignal) => {
  requireIgdb(tx);
  return toGames(await requestWorker(`${IGDB_BASE_URL}/search?q=${encodeURIComponent(query.trim())}`, tx, signal));
};

/**
 * Up to 50 ids + slugs in one call (the Worker's limit). `complete` = the Worker already sends release
 * dates and time to beat (schema 2); only then are games marked as synced.
 */
export const lookupIgdbGames = async (target: { ids?: number[]; slugs?: string[] }, tx: Tx, signal?: AbortSignal) => {
  requireIgdb(tx);
  const params: string[] = [];
  if (target.ids?.length) params.push(`ids=${target.ids.join(',')}`);
  if (target.slugs?.length) params.push(`slugs=${target.slugs.map(encodeURIComponent).join(',')}`);
  const payload = await requestWorker(`${IGDB_BASE_URL}/lookup?${params.join('&')}`, tx, signal);
  return { games: toGames(payload), complete: (payload?.schema || 0) >= 2 };
};

/** IGDB platform id → short name ("PC", "PS5"), up to 50 ids. */
export const lookupIgdbPlatforms = async (ids: number[], tx: Tx, signal?: AbortSignal) => {
  requireIgdb(tx);
  const payload = await requestWorker(`${IGDB_BASE_URL}/platforms?ids=${ids.join(',')}`, tx, signal);
  const names = new Map<number, string>();
  (Array.isArray(payload?.platforms) ? payload.platforms : []).forEach((entry: unknown) => {
    const row = entry as { id?: unknown; name?: unknown } | null;
    if (typeof row?.id === 'number' && typeof row.name === 'string' && row.name.trim()) names.set(row.id, row.name.trim().slice(0, 60));
  });
  return names;
};

const steamRequest = (path: 'games' | 'wishlist', profile: string, tx: Tx, signal?: AbortSignal) => {
  if (!STEAM_URL) throw new GamesServiceError('config', tx('Steam bağlantısı bu sürümde kapalı (Worker adresi tanımlı değil).', 'Steam is off in this build.'));
  return requestWorker(`${STEAM_URL}/${path}?profile=${encodeURIComponent(profile.trim())}`, tx, signal);
};

/** Played games (+ every owned app id) of a public Steam profile (link, SteamID64 or custom URL name). */
export const fetchSteamGames = async (profile: string, tx: Tx, signal?: AbortSignal): Promise<{ steamId: string; ownedCount: number; ownedAppIds: number[]; games: SteamGame[] }> => {
  const payload = await steamRequest('games', profile, tx, signal);
  return {
    steamId: String(payload?.steamId || ''),
    ownedCount: typeof payload?.ownedCount === 'number' ? payload.ownedCount : 0,
    ownedAppIds: normalizeSteamAppIds(payload?.ownedAppIds),
    games: normalizeSteamGames(payload?.games),
  };
};

/** Steam wishlist of a profile, in the user's own order. */
export const fetchSteamWishlist = async (profile: string, tx: Tx, signal?: AbortSignal): Promise<SteamWishlistItem[]> =>
  normalizeSteamWishlist((await steamRequest('wishlist', profile, tx, signal))?.items);
