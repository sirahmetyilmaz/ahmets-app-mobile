import { useCallback, useEffect, useRef, useState } from 'react';

import { addEntriesToList, createShoppingList, normalizeShoppingLists, SHOPPING_KEY, uniqueListName, type ShoppingEntry } from '@/components/screens/kitchen/shoppingCore';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { getStorageItem, notifyCloudDataUpdated, setStorageItem, type StorageKey } from '@/utils/storage';

export const SHOPPING_STORAGE_KEY = SHOPPING_KEY as StorageKey;

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Reads a stored array. `ok: false` means something is stored but it is not a readable array (or the
 * read failed): it must never be overwritten then.
 */
export async function readStoredArray(key: StorageKey): Promise<{ ok: boolean; list: unknown[]; raw: string | null }> {
  let raw: string | null;
  try {
    raw = await getStorageItem(key);
  } catch {
    return { ok: false, list: [], raw: null };
  }
  if (!raw) return { ok: true, list: [], raw };
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? { ok: true, list: parsed, raw } : { ok: false, list: [], raw };
  } catch {
    return { ok: false, list: [], raw };
  }
}

/**
 * Tracks whether the stored value of `key` is readable (re-checked when newer cloud data arrives).
 * Editing must wait for `checked` and stay off while `unreadable`, so unreadable data is never replaced.
 */
export function useStoredArrayGuard(key: StorageKey) {
  const [state, setState] = useState({ checked: false, unreadable: false });
  const mountedRef = useRef(true);
  const check = useCallback(async () => {
    const result = await readStoredArray(key);
    if (mountedRef.current) setState({ checked: true, unreadable: !result.ok });
  }, [key]);
  useEffect(() => {
    mountedRef.current = true;
    void check();
    return () => {
      mountedRef.current = false;
    };
  }, [check]);
  useCloudDataReload([key], () => {
    void check();
  });
  return state;
}

export type AddToShoppingOutcome =
  | { status: 'ok'; listName: string; added: number; merged: number }
  | { status: 'unreadable' }
  | { status: 'missing' }
  | { status: 'failed' };

/**
 * Adds entries to a stored shopping list (`listId`) or to a new list named `newListName`. Reads the
 * stored value now, changes only the target list entry, writes it back and tells open screens to reload.
 */
export async function addEntriesToStoredShoppingList(listId: string | null, newListName: string, entries: ShoppingEntry[], attempt = 0): Promise<AddToShoppingOutcome> {
  if (attempt > 2) return { status: 'failed' };
  const stored = await readStoredArray(SHOPPING_STORAGE_KEY);
  if (!stored.ok) return { status: 'unreadable' };
  const current = normalizeShoppingLists(stored.list);
  const existing = listId ? current.find((list) => list.id === listId) || null : null;
  if (listId && !existing) return { status: 'missing' };
  const base = existing || createShoppingList(uniqueListName(current, newListName));
  const result = addEntriesToList(base, entries);
  let next: unknown[];
  if (!existing) {
    next = [...stored.list, result.list];
  } else {
    const rawIndex = stored.list.findIndex((entry) => isRecord(entry) && (entry.id === existing.id || String(entry.id) === existing.id));
    next = rawIndex >= 0 ? stored.list.map((entry, index) => (index === rawIndex ? result.list : entry)) : current.map((list) => (list.id === existing.id ? result.list : list));
  }
  // Re-check right before writing: the value must not have become unreadable meanwhile.
  const again = await readStoredArray(SHOPPING_STORAGE_KEY);
  if (!again.ok) return { status: 'unreadable' };
  if (again.raw !== stored.raw) return addEntriesToStoredShoppingList(listId, newListName, entries, attempt + 1);
  try {
    await setStorageItem(SHOPPING_STORAGE_KEY, JSON.stringify(next));
  } catch {
    return { status: 'failed' };
  }
  notifyCloudDataUpdated([SHOPPING_STORAGE_KEY]);
  return { status: 'ok', listName: base.name, added: result.added, merged: result.merged };
}
