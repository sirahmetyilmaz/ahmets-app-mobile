import { useCallback, useEffect, useState } from 'react';

import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { getStorageItem, type StorageKey } from '@/utils/storage';

/**
 * True when something is stored under `key` but it is not a readable JSON object. The screen then
 * blocks edits, so `usePersistentJson` (which would start from an empty value) never overwrites
 * data that may still be recoverable. Re-checked when newer cloud data arrives.
 */
export function useStoredObjectUnreadable(key: StorageKey) {
  const [unreadable, setUnreadable] = useState(false);
  const [checked, setChecked] = useState(false);

  const check = useCallback(async () => {
    let raw: string | null = null;
    try {
      raw = await getStorageItem(key);
    } catch {
      setChecked(true);
      return;
    }
    let next = false;
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        next = !parsed || typeof parsed !== 'object' || Array.isArray(parsed);
      } catch {
        next = true;
      }
    }
    setUnreadable(next);
    setChecked(true);
  }, [key]);

  useEffect(() => {
    void check();
  }, [check]);

  useCloudDataReload([key], () => {
    void check();
  });

  return { unreadable, checked };
}
