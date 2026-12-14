import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  QUOTES_MAX_AGE_MS,
  mergeStockQuotes,
  normalizeStockChart,
  normalizeStockProfile,
  normalizeStockQuotes,
  normalizeSymbol,
  type ChartRange,
  type StockChart,
  type StockProfile,
  type StockQuotes,
  type StockSearchResult,
} from '@/components/screens/stocks/stocksCore';
import { STOCKS_API_URL, fetchWithWorkerAuth, isWorkerAuthRequiredError } from '@/utils/workerApi';

/** Local-only cache (not a synced key): public prices, so the screen shows the last values offline. */
const QUOTES_CACHE_KEY = 'recto:stockQuotes';
const CHECK_INTERVAL_MS = 30 * 1000;
const SYMBOLS_PER_REQUEST = 40;

export type StockApiErrorCode = 'config' | 'notDeployed' | 'auth' | 'rateLimited' | 'failed';

export class StockApiError extends Error {
  code: StockApiErrorCode;
  constructor(code: StockApiErrorCode, message?: string) {
    super(message || code);
    this.name = 'StockApiError';
    this.code = code;
  }
}

/** Turkish message for any error thrown by this module. */
export const stockErrorMessage = (error: unknown): string => {
  const code = error instanceof StockApiError ? error.code : isWorkerAuthRequiredError(error) ? 'auth' : 'failed';
  if (code === 'config') return 'Borsa servisi ayarlı değil.';
  if (code === 'notDeployed') return 'Borsa servisi henüz yayında değil (worker güncellenmeli).';
  if (code === 'auth') return 'Borsa verileri için hesabınla giriş yapmalısın.';
  if (code === 'rateLimited') return 'Çok sık istek gönderildi; biraz sonra tekrar dene.';
  return error instanceof StockApiError && error.message !== error.code ? error.message : 'Borsa verisi alınamadı. İnternet bağlantını kontrol et.';
};

const getJson = async (path: string): Promise<unknown> => {
  if (!STOCKS_API_URL) throw new StockApiError('config');
  const response = await fetchWithWorkerAuth(`${STOCKS_API_URL}${path}`);
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    if (response.status === 404) throw new StockApiError('notDeployed');
    if (response.status === 429) throw new StockApiError('rateLimited');
    const message = body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string' ? (body as { message: string }).message : '';
    throw new StockApiError('failed', message || undefined);
  }
  return body;
};

export async function fetchStockQuotes(symbols: string[]): Promise<StockQuotes> {
  const chunks: string[][] = [];
  for (let index = 0; index < symbols.length; index += SYMBOLS_PER_REQUEST) chunks.push(symbols.slice(index, index + SYMBOLS_PER_REQUEST));
  const parts = await Promise.all(chunks.map(async (chunk) => normalizeStockQuotes(await getJson(`/quotes?symbols=${chunk.map(encodeURIComponent).join(',')}`))));
  let merged: StockQuotes | null = null;
  parts.forEach((part) => {
    if (part) merged = merged ? mergeStockQuotes(merged, part) : part;
  });
  if (!merged) throw new StockApiError('failed', 'Fiyat verisi okunamadı.');
  return merged;
}

export async function fetchStockChart(symbol: string, range: ChartRange): Promise<StockChart> {
  const chart = normalizeStockChart(await getJson(`/chart?symbol=${encodeURIComponent(symbol)}&range=${range}`));
  if (!chart) throw new StockApiError('failed', 'Grafik verisi okunamadı.');
  return chart;
}

export async function fetchStockProfile(symbol: string): Promise<StockProfile | null> {
  return normalizeStockProfile(await getJson(`/profile?symbol=${encodeURIComponent(symbol)}`));
}

export async function searchStocks(query: string): Promise<StockSearchResult[]> {
  const body = await getJson(`/search?q=${encodeURIComponent(query)}`);
  const list = body && typeof body === 'object' && Array.isArray((body as { results?: unknown }).results) ? (body as { results: unknown[] }).results : [];
  return list
    .map((item) => {
      const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
      const symbol = normalizeSymbol(record.symbol);
      if (!symbol) return null;
      return {
        symbol,
        name: typeof record.name === 'string' && record.name ? record.name.slice(0, 80) : symbol,
        exchange: typeof record.exchange === 'string' ? record.exchange : null,
        type: typeof record.type === 'string' ? record.type : null,
      };
    })
    .filter((item): item is StockSearchResult => item !== null);
}

async function readCachedQuotes(): Promise<StockQuotes | null> {
  try {
    const raw = await AsyncStorage.getItem(QUOTES_CACHE_KEY);
    return raw ? normalizeStockQuotes(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

async function writeCachedQuotes(quotes: StockQuotes) {
  try {
    await AsyncStorage.setItem(QUOTES_CACHE_KEY, JSON.stringify(quotes));
  } catch {
    // The in-memory value is still used.
  }
}

/**
 * Quotes for `symbols`: cached copy first, refreshed when older than a minute (checked every 30 s
 * while the screen is open and the app is active, and when the app comes back) or when a new
 * symbol appears.
 */
export function useStockQuotes(symbols: string[]) {
  const [quotes, setQuotes] = useState<StockQuotes | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const quotesRef = useRef<StockQuotes | null>(null);
  const symbolsRef = useRef(symbols);
  symbolsRef.current = symbols;
  const loadingRef = useRef(false);
  const mountedRef = useRef(true);
  const cacheReadRef = useRef(false);
  const symbolsKey = symbols.join(',');

  const refresh = useCallback(async () => {
    const list = symbolsRef.current;
    if (loadingRef.current || !list.length) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const next = await fetchStockQuotes(list);
      if (!mountedRef.current) return;
      const merged = mergeStockQuotes(quotesRef.current, next);
      quotesRef.current = merged;
      setQuotes(merged);
      void writeCachedQuotes(merged);
      setError(next.missing.length ? `${next.missing.length} sembolün fiyatı şu an alınamadı.` : '');
    } catch (caught) {
      if (mountedRef.current) setError(stockErrorMessage(caught));
    } finally {
      loadingRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
    // Symbols added while this request ran (a detail or Keşfet opened) are fetched right away; the
    // answer quotes them or lists them as missing, so this does not repeat.
    if (mountedRef.current && symbolsRef.current.some((symbol) => !list.includes(symbol))) void refreshRef.current();
  }, []);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    const refreshIfNeeded = () => {
      if (AppState.currentState !== 'active' || loadingRef.current || !cacheReadRef.current) return;
      const current = quotesRef.current;
      const fetched = current ? Date.parse(current.fetchedAt) : NaN;
      const stale = !Number.isFinite(fetched) || Date.now() - fetched >= QUOTES_MAX_AGE_MS;
      // A symbol the server just reported as missing waits for the next regular refresh.
      const unknown = symbolsRef.current.some((symbol) => !current?.quotes[symbol] && !current?.missing.includes(symbol));
      if (stale || unknown) void refresh();
    };
    void (async () => {
      if (!cacheReadRef.current) {
        const cached = await readCachedQuotes();
        if (cancelled) return;
        cacheReadRef.current = true;
        if (cached && !quotesRef.current) {
          quotesRef.current = cached;
          setQuotes(cached);
        }
      }
      refreshIfNeeded();
    })();
    const timer = setInterval(refreshIfNeeded, CHECK_INTERVAL_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshIfNeeded();
    });
    return () => {
      cancelled = true;
      mountedRef.current = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [refresh, symbolsKey]);

  return { quotes, loading, error, refresh };
}
