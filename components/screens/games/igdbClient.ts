import { WORKER_BASE_URL, fetchWithWorkerAuth, isWorkerAuthRequiredError } from '@/utils/workerApi';

import { normalizeIgdbGame, type IgdbGame } from './gamesCore';

// IGDB is reached only through the Worker (/igdb/search, /igdb/lookup); the Twitch keys stay there.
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

export const isIgdbConfigured = () => Boolean(IGDB_BASE_URL);

const requestGames = async (url: string, tx: Tx, signal?: AbortSignal): Promise<IgdbGame[]> => {
  let response: Response;
  try {
    response = await fetchWithWorkerAuth(url, { signal });
  } catch (error) {
    if ((error as { name?: string } | null)?.name === 'AbortError') throw error;
    if (isWorkerAuthRequiredError(error)) {
      throw new GamesServiceError('auth', tx('Oyun aramak için hesabınla giriş yapmalısın.', 'Sign in to search for games.'));
    }
    throw new GamesServiceError('network', tx('Bağlantı kurulamadı. İnternetini kontrol edip tekrar dene.', 'Could not connect. Check your internet and retry.'));
  }
  const payload = (await response.json().catch(() => null)) as { games?: unknown; message?: string; code?: string } | null;
  if (response.status === 404 && payload?.message === 'Not found') {
    throw new GamesServiceError('not-deployed', tx('Oyun arama sunucuda henüz etkin değil (Worker güncellemesi bekleniyor).', 'Game search is not enabled on the server yet.'));
  }
  if (response.status === 403 && payload?.code === 'email_not_verified') {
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
  if (!response.ok) throw new GamesServiceError('server', String(payload?.message || tx(`İstek başarısız (${response.status}).`, `Request failed (${response.status}).`)));
  const rows = Array.isArray(payload?.games) ? payload.games : [];
  return rows.map(normalizeIgdbGame).filter((game): game is IgdbGame => game !== null);
};

export const searchIgdbGames = async (query: string, tx: Tx, signal?: AbortSignal) => {
  if (!IGDB_BASE_URL) throw new GamesServiceError('config', tx('Oyun arama bu sürümde kapalı (Worker adresi tanımlı değil).', 'Game search is off in this build.'));
  return requestGames(`${IGDB_BASE_URL}/search?q=${encodeURIComponent(query.trim())}`, tx, signal);
};

/** Up to 50 ids + slugs in one call (the Worker's limit). */
export const lookupIgdbGames = async (target: { ids?: number[]; slugs?: string[] }, tx: Tx, signal?: AbortSignal) => {
  if (!IGDB_BASE_URL) throw new GamesServiceError('config', tx('Oyun arama bu sürümde kapalı (Worker adresi tanımlı değil).', 'Game search is off in this build.'));
  const params: string[] = [];
  if (target.ids?.length) params.push(`ids=${target.ids.join(',')}`);
  if (target.slugs?.length) params.push(`slugs=${target.slugs.map(encodeURIComponent).join(',')}`);
  return requestGames(`${IGDB_BASE_URL}/lookup?${params.join('&')}`, tx, signal);
};
