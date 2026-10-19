import { useEffect, useRef } from 'react';

import { subscribeToCloudDataUpdates } from '@/utils/storage';

/**
 * Calls `reload` when any of `keys` was replaced by newer cloud data (for example after
 * another device edited it), so the screen never keeps editing a stale copy.
 */
export function useCloudDataReload(keys: readonly string[], reload: () => void) {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const keysSignature = keys.join('|');

  useEffect(() => {
    const watchedKeys = new Set(keysSignature.split('|'));
    return subscribeToCloudDataUpdates((changedKeys) => {
      if (changedKeys.some((key) => watchedKeys.has(key))) reloadRef.current();
    });
  }, [keysSignature]);
}
