import { useCallback, useEffect, useRef, useState } from 'react';

import { createDefaultRateInfo, isRateInfoStale, type CardRateInfo } from '@/components/screens/finance/financeMath';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { fetchCardRateInfo, readCachedRateInfo, type RateFetchStatus } from '@/utils/creditCardRates';
import { getStorageItem, setStorageItem, type StorageKey } from '@/utils/storage';

type Tx = (tr: string, en: string) => string;

export function rateStatusText(status: RateFetchStatus | 'loading' | null, tx: Tx): string {
  switch (status) {
    case 'loading':
      return tx('Güncel oranlar ve kurallar alınıyor...', 'Fetching current rates and rules...');
    case 'tcmb':
      return tx('Güncel TCMB oranları ve asgari ödeme kuralı alındı.', 'Current TCMB rates and minimum payment rule fetched.');
    case 'workerDefault':
      return tx('TCMB tablosu okunamadı; varsayılan oranlar kullanılıyor. Asgari ödeme kuralı güncellendi.', 'TCMB table unavailable; default rates in use. Minimum payment rule updated.');
    case 'keptPrevious':
      return tx('TCMB tablosu şu an okunamadı; son alınan TCMB oranları kullanılıyor.', 'TCMB table unavailable right now; last fetched TCMB rates in use.');
    case 'directTcmb':
      return tx('TCMB oranları doğrudan alındı (asgari ödeme kuralı son bilinen değer).', 'TCMB rates fetched directly (minimum payment rule is the last known one).');
    case 'authRequired':
      return tx('Güncel oranlar için hesabınla giriş yapmalısın; kayıtlı/varsayılan değerler kullanılıyor.', 'Sign in to fetch current rates; saved/default values are used.');
    case 'failed':
      return tx('Oranlar güncellenemedi; kayıtlı ya da varsayılan değerler kullanılıyor.', 'Rates could not be updated; saved or default values are used.');
    default:
      return '';
  }
}

/**
 * Rates + BDDK rule. Cached value first, auto-refresh when older than ~1 month. Independent of the
 * language (tx) so switching language never refetches or overwrites anything the user typed.
 */
export function useCardRateInfo() {
  const [info, setInfo] = useState<CardRateInfo>(() => createDefaultRateInfo());
  const [status, setStatus] = useState<RateFetchStatus | 'loading' | null>(null);
  const [ready, setReady] = useState(false);
  const infoRef = useRef(info);
  infoRef.current = info;
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    setStatus('loading');
    const cached = await readCachedRateInfo();
    const outcome = await fetchCardRateInfo(cached || (infoRef.current.fetchedAt ? infoRef.current : null));
    if (!mountedRef.current) return;
    setInfo(outcome.info);
    setStatus(outcome.status);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void (async () => {
      const cached = await readCachedRateInfo();
      if (cancelled) return;
      if (cached) setInfo(cached);
      setReady(true);
      if (!cached || isRateInfoStale(cached, Date.now())) void refresh();
    })();
    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, [refresh]);

  return { info, status, loading: status === 'loading', ready, refresh };
}

/**
 * JSON value in a synced storage key. Nothing is written until the stored value was read (so an empty
 * screen can never overwrite saved data) and only user changes are written. Reloads when newer cloud
 * data arrives. `debounceMs` batches keystroke-driven drafts; structured data saves immediately.
 */
export function usePersistentJson<T>(key: StorageKey, normalize: (raw: unknown) => T, options: { debounceMs?: number } = {}) {
  const debounceMs = options.debounceMs ?? 0;
  const normalizeRef = useRef(normalize);
  normalizeRef.current = normalize;
  const [value, setValue] = useState<T>(() => normalize(null));
  const [hydrated, setHydrated] = useState(false);
  const hydratedRef = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const lastWrittenRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const writePromiseRef = useRef<Promise<void>>(Promise.resolve());

  const write = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!hydratedRef.current || !dirtyRef.current) return;
    dirtyRef.current = false;
    const text = JSON.stringify(valueRef.current);
    if (text === lastWrittenRef.current) return;
    lastWrittenRef.current = text;
    writePromiseRef.current = setStorageItem(key, text).catch(() => {
      // Keep it dirty so the next change retries.
      dirtyRef.current = true;
      lastWrittenRef.current = null;
    });
  }, [key]);

  const load = useCallback(async () => {
    let raw: string | null = null;
    try {
      raw = await getStorageItem(key);
    } catch {
      raw = null;
    }
    let parsed: unknown = null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = null;
    }
    // A newer local edit arrived while reading: it wins and is written (and synced) next.
    if (hydratedRef.current && dirtyRef.current) return;
    lastWrittenRef.current = raw;
    dirtyRef.current = false;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const next = normalizeRef.current(parsed);
    valueRef.current = next;
    setValue(next);
    hydratedRef.current = true;
    setHydrated(true);
  }, [key]);

  useEffect(() => {
    void load();
  }, [load]);

  useCloudDataReload([key], () => {
    // Save pending typed edits first (a reload must never silently discard them), then re-read.
    write();
    void writePromiseRef.current.catch(() => undefined).then(() => load());
  });

  // Flush a pending debounced write when leaving the screen.
  useEffect(() => () => write(), [write]);

  const update = useCallback(
    (producer: (current: T) => T) => {
      if (!hydratedRef.current) return;
      const next = producer(valueRef.current);
      if (next === valueRef.current) return;
      valueRef.current = next;
      dirtyRef.current = true;
      setValue(next);
      if (debounceMs > 0) {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(write, debounceMs);
      } else {
        write();
      }
    },
    [debounceMs, write],
  );

  return { value, hydrated, update, reload: load };
}

export type DraftRecord = Record<string, unknown>;

export const normalizeDraft = (raw: unknown): DraftRecord => (raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as DraftRecord) } : {});

export const draftText = (draft: DraftRecord, field: string, fallback = ''): string => (typeof draft[field] === 'string' ? (draft[field] as string) : fallback);

/** Returns a new draft with the given fields set; undefined removes optional fields. */
export function withDraftFields(draft: DraftRecord, fields: Record<string, string | number | boolean | undefined>): DraftRecord {
  let changed = false;
  const next: DraftRecord = { ...draft };
  Object.entries(fields).forEach(([field, fieldValue]) => {
    if (fieldValue === undefined) {
      if (field in next) {
        delete next[field];
        changed = true;
      }
    } else if (next[field] !== fieldValue) {
      next[field] = fieldValue;
      changed = true;
    }
  });
  return changed ? next : draft;
}
