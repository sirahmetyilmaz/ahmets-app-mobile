import { useCallback, useEffect, useState } from 'react';

import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { getStorageItem, type StorageKey } from '@/utils/storage';

/**
 * True when something is stored under `key` but it is not readable in the expected shape (invalid JSON,
 * or not an array / plain object). Screens then refuse to save, so recoverable data is never overwritten.
 */
export const isRawUnreadable = (raw: string | null, shape: 'array' | 'object') => {
  if (raw === null || raw.trim() === '') return false;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === null) return false;
    return shape === 'array' ? !Array.isArray(parsed) : typeof parsed !== 'object' || Array.isArray(parsed);
  } catch {
    return true;
  }
};

export function useStoredUnreadable(key: StorageKey, shape: 'array' | 'object') {
  const [unreadable, setUnreadable] = useState(false);
  const check = useCallback(async () => {
    let raw: string | null = null;
    try {
      raw = await getStorageItem(key);
    } catch {
      setUnreadable(true);
      return;
    }
    setUnreadable(isRawUnreadable(raw, shape));
  }, [key, shape]);

  useEffect(() => {
    void check();
  }, [check]);
  useCloudDataReload([key], () => void check());

  return { unreadable, recheck: check };
}
