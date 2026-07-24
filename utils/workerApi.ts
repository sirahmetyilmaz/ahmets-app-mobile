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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitForCurrentUser = async () => {
  if (auth?.currentUser) return auth.currentUser;
  const startedAt = Date.now();
  while (Date.now() - startedAt < WORKER_AUTH_WAIT_MS) {
    await sleep(WORKER_AUTH_POLL_MS);
    if (auth?.currentUser) return auth.currentUser;
  }
  return null;
};

export const fetchWithWorkerAuth = async (input: string, init?: RequestInit) => {
  const headers = new Headers(init?.headers || {});
  if (WORKER_BASE_URL && input.startsWith(WORKER_BASE_URL) && firebaseEnabled) {
    const currentUser = await waitForCurrentUser();
    if (!currentUser) {
      throw new Error('Oturum hazÄ±r deÄŸil. API isteÄŸi iÃ§in giriÅŸ yapÄ±lmÄ±ÅŸ olmalÄ±.');
    }
    const token = await currentUser.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, { ...init, headers });
};
