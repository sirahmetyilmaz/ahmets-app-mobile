import { auth, firebaseEnabled } from '@/firebaseConfig';

const WORKER_AUTH_WAIT_MS = 5000;
const WORKER_AUTH_POLL_MS = 100;

export const WORKER_BASE_URL = String(process.env.EXPO_PUBLIC_WORKER_BASE_URL || '')
  .trim()
  .replace(/\/$/, '');

export const OPENROUTER_MODEL = String(process.env.EXPO_PUBLIC_OPENROUTER_MODEL || 'openrouter/free').trim();

export const DEEPL_TRANSLATE_URL = String(
  process.env.EXPO_PUBLIC_DEEPL_TRANSLATE_URL || (WORKER_BASE_URL ? `${WORKER_BASE_URL}/deepl/translate` : '')
).trim();

export const AI_CHAT_API_URL = String(
  process.env.EXPO_PUBLIC_AI_CHAT_API_URL || (WORKER_BASE_URL ? `${WORKER_BASE_URL}/ai/chat` : '')
).trim();

export const WEATHER_API_URL = String(
  process.env.EXPO_PUBLIC_WEATHER_API_URL || (WORKER_BASE_URL ? `${WORKER_BASE_URL}/weather` : '')
).trim();

export const GOOGLE_CALENDAR_API_URL = String(
  process.env.EXPO_PUBLIC_GOOGLE_CALENDAR_API_URL || (WORKER_BASE_URL ? `${WORKER_BASE_URL}/calendar/events` : '')
).trim();

export const OMDB_API_URL = String(
  process.env.EXPO_PUBLIC_OMDB_API_URL || (WORKER_BASE_URL ? `${WORKER_BASE_URL}/omdb` : '')
).trim();

export const TMDB_DISCOVER_API_URL = String(
  process.env.EXPO_PUBLIC_TMDB_DISCOVER_API_URL || (WORKER_BASE_URL ? `${WORKER_BASE_URL}/tmdb/discover` : '')
).trim();

export const CARD_RATES_API_URL = String(
  process.env.EXPO_PUBLIC_CARD_RATES_API_URL || (WORKER_BASE_URL ? `${WORKER_BASE_URL}/card-rates` : '')
).trim();

export const MARKET_RATES_API_URL = String(
  process.env.EXPO_PUBLIC_MARKET_RATES_API_URL || (WORKER_BASE_URL ? `${WORKER_BASE_URL}/market-rates` : '')
).trim();

export const STOCKS_API_URL = String(
  process.env.EXPO_PUBLIC_STOCKS_API_URL || (WORKER_BASE_URL ? `${WORKER_BASE_URL}/stocks` : '')
)
  .trim()
  .replace(/\/$/, '');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitForCurrentUser = async () => {
  if (auth?.currentUser) return auth.currentUser;
  // Resolves as soon as Firebase restored (or failed to restore) the session, so guests fail
  // fast instead of waiting the full timeout; the timeout only guards a stuck init.
  if (typeof auth?.authStateReady === 'function') {
    await Promise.race([auth.authStateReady().catch(() => undefined), sleep(WORKER_AUTH_WAIT_MS)]);
    return auth.currentUser ?? null;
  }
  const startedAt = Date.now();
  while (Date.now() - startedAt < WORKER_AUTH_WAIT_MS) {
    await sleep(WORKER_AUTH_POLL_MS);
    if (auth?.currentUser) return auth.currentUser;
  }
  return null;
};

/** Thrown when a Worker feature is used without a signed-in account (e.g. guest mode). */
export class WorkerAuthRequiredError extends Error {
  constructor() {
    super('Bu özellik için hesabınla giriş yapmalısın.');
    this.name = 'WorkerAuthRequiredError';
  }
}

export const isWorkerAuthRequiredError = (error: unknown): error is WorkerAuthRequiredError =>
  error instanceof WorkerAuthRequiredError || (error as { name?: string } | null)?.name === 'WorkerAuthRequiredError';

export const fetchWithWorkerAuth = async (input: string, init?: RequestInit) => {
  // The ID token is only ever attached for the Worker's exact origin (a prefix match would also
  // accept e.g. "https://worker.dev.evil.com" or "https://worker.dev@evil.com").
  const isWorkerOrigin = (() => {
    if (!WORKER_BASE_URL) return false;
    try {
      const inputOrigin = new URL(input).origin;
      return Boolean(inputOrigin) && inputOrigin === new URL(WORKER_BASE_URL).origin;
    } catch {
      return false;
    }
  })();
  const isWorker = Boolean(isWorkerOrigin && firebaseEnabled);
  const currentUser = isWorker ? await waitForCurrentUser() : null;
  if (isWorker && !currentUser) {
    throw new WorkerAuthRequiredError();
  }
  const send = async (forceRefresh: boolean) => {
    const headers = new Headers(init?.headers || {});
    if (currentUser) {
      const token = await currentUser.getIdToken(forceRefresh);
      headers.set('Authorization', `Bearer ${token}`);
    }
    // Live data (weather, rates, AI): always go to the network, never the HTTP cache.
    return fetch(input, { cache: 'no-store', ...init, headers });
  };
  const response = await send(false);
  if (!currentUser || response.status !== 403) return response;
  // The e-mail may have been verified after this token was issued: reload once with a fresh token.
  const body = (await response.clone().json().catch(() => null)) as { code?: string } | null;
  if (body?.code !== 'email_not_verified') return response;
  await currentUser.reload().catch(() => undefined);
  if (!currentUser.emailVerified) return response;
  return send(true);
};
