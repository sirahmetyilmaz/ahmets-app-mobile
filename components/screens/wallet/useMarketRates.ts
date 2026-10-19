import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { isMarketRatesStale, normalizeMarketRates, type MarketRates } from '@/components/screens/wallet/walletCore';
import { MARKET_RATES_API_URL, fetchWithWorkerAuth, isWorkerAuthRequiredError } from '@/utils/workerApi';

/** Local-only cache (not a synced key): public prices, so the screen shows the last values offline. */
const MARKET_CACHE_KEY = 'recto:marketRates';
const STALE_CHECK_INTERVAL_MS = 60 * 1000;

export type MarketRatesError = 'config' | 'notDeployed' | 'auth' | 'stale' | 'failed' | null;

async function readCachedMarketRates(): Promise<MarketRates | null> {
  try {
    const raw = await AsyncStorage.getItem(MARKET_CACHE_KEY);
    return raw ? normalizeMarketRates(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

async function writeCachedMarketRates(rates: MarketRates) {
  try {
    await AsyncStorage.setItem(MARKET_CACHE_KEY, JSON.stringify(rates));
  } catch {
    // The in-memory value is still used.
  }
}

/**
 * Gold/currency prices: cached copy first, refreshed when older than 5 minutes (on open, every
 * minute while the screen is open and the app is active, and when the app comes back to the front).
 */
export function useMarketRates() {
  const [rates, setRates] = useState<MarketRates | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<MarketRatesError>(null);
  const ratesRef = useRef<MarketRates | null>(null);
  const loadingRef = useRef(false);
  const mountedRef = useRef(true);

  const refresh = useCallback(async (force = false) => {
    if (loadingRef.current) return;
    if (!MARKET_RATES_API_URL) {
      setError('config');
      return;
    }
    loadingRef.current = true;
    setLoading(true);
    try {
      const response = await fetchWithWorkerAuth(`${MARKET_RATES_API_URL}${force ? '?force=1' : ''}`);
      if (!response.ok) {
        if (mountedRef.current) setError(response.status === 404 ? 'notDeployed' : 'failed');
        return;
      }
      const next = normalizeMarketRates(await response.json());
      if (!next) {
        if (mountedRef.current) setError('failed');
        return;
      }
      await writeCachedMarketRates(next);
      if (!mountedRef.current) return;
      ratesRef.current = next;
      setRates(next);
      setError(next.stale ? 'stale' : null);
    } catch (caught) {
      if (mountedRef.current) setError(isWorkerAuthRequiredError(caught) ? 'auth' : 'failed');
    } finally {
      loadingRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    const refreshIfStale = () => {
      if (AppState.currentState !== 'active' || loadingRef.current) return;
      if (isMarketRatesStale(ratesRef.current, Date.now())) void refresh();
    };
    void (async () => {
      const cached = await readCachedMarketRates();
      if (cancelled) return;
      if (cached && !ratesRef.current) {
        ratesRef.current = cached;
        setRates(cached);
      }
      refreshIfStale();
    })();
    const timer = setInterval(refreshIfStale, STALE_CHECK_INTERVAL_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshIfStale();
    });
    return () => {
      cancelled = true;
      mountedRef.current = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [refresh]);

  return { rates, loading, error, refresh };
}
