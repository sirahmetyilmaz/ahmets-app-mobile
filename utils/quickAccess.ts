import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import { getQuickTool, getSlugForPathname, type QuickTool } from '@/constants/quickTools';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { getStorageItem, setStorageItem, subscribeToStorageChanges } from '@/utils/storage';

/**
 * Quick access (favourite + recently used tools, customizable bottom bar).
 *
 * - '@Settings:quickAccess' is synced: { favorites: string[], tabs?: string[], ...unknown }.
 *   Unknown fields and unknown/removed tool ids are kept in storage but never shown.
 *   Nothing is written on mere open; writes only follow an explicit user action.
 * - '@QuickAccess:recent' is device-local (not synced): last 30 distinct tools opened.
 * - Tool ids are shared with the web app (see constants/quickTools.ts).
 */
export const QUICK_ACCESS_KEY = '@Settings:quickAccess' as const;
export const RECENT_TOOLS_KEY = '@QuickAccess:recent' as const;
export const RECENT_TOOLS_LIMIT = 30;

export interface QuickAccessState {
  favorites: string[];
  /** Custom bottom-bar slots; undefined = default bar. */
  tabs?: string[];
  [key: string]: unknown;
}

const cleanSlugList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  value.forEach((item) => {
    if (typeof item !== 'string' || !item || seen.has(item)) return;
    seen.add(item);
    out.push(item);
  });
  return out;
};

type RawResult = { raw: Record<string, unknown>; readable: boolean };

const readRaw = async (): Promise<RawResult> => {
  let text: string | null = null;
  try {
    text = await getStorageItem(QUICK_ACCESS_KEY);
  } catch {
    return { raw: {}, readable: false };
  }
  if (!text) return { raw: {}, readable: true };
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { raw: parsed as Record<string, unknown>, readable: true };
  } catch {
    // fall through
  }
  return { raw: {}, readable: false };
};

const toState = (raw: Record<string, unknown>): QuickAccessState => {
  const state: QuickAccessState = { ...raw, favorites: cleanSlugList(raw.favorites) };
  if (Array.isArray(raw.tabs)) state.tabs = cleanSlugList(raw.tabs);
  else delete state.tabs;
  return state;
};

export const loadQuickAccess = async (): Promise<QuickAccessState> => toState((await readRaw()).raw);

const localListeners = new Set<() => void>();
const emitLocal = () => localListeners.forEach((listener) => listener());

/** Read-modify-write that keeps every unknown field; refuses to overwrite unreadable stored data. */
const updateStored = async (mutate: (raw: Record<string, unknown>) => Record<string, unknown>): Promise<boolean> => {
  const { raw, readable } = await readRaw();
  if (!readable) return false;
  try {
    await setStorageItem(QUICK_ACCESS_KEY, JSON.stringify(mutate(raw)));
  } catch {
    return false;
  }
  emitLocal();
  return true;
};

export const toggleFavorite = (slug: string) =>
  updateStored((raw) => {
    const current = cleanSlugList(raw.favorites);
    return { ...raw, favorites: current.includes(slug) ? current.filter((item) => item !== slug) : [...current, slug] };
  });

/** Moves a visible favourite one step among the visible ones; hidden (unknown) ids keep their slots. */
export const moveFavorite = (slug: string, direction: -1 | 1) =>
  updateStored((raw) => {
    const current = cleanSlugList(raw.favorites);
    const index = current.indexOf(slug);
    if (index < 0) return raw;
    let target = index + direction;
    while (target >= 0 && target < current.length && !getQuickTool(current[target])) target += direction;
    if (target < 0 || target >= current.length) return raw;
    const next = [...current];
    [next[index], next[target]] = [next[target], next[index]];
    return { ...raw, favorites: next };
  });

/** Saves the custom bottom-bar slots. Unknown ids already stored are dropped only because the user replaced the list. */
export const saveCustomTabs = (tabs: string[]) =>
  updateStored((raw) => ({ ...raw, favorites: cleanSlugList(raw.favorites), tabs: cleanSlugList(tabs) }));

/** Back to the default bottom bar: removes only the `tabs` field. */
export const resetCustomTabs = () =>
  updateStored((raw) => {
    const next: Record<string, unknown> = { ...raw, favorites: cleanSlugList(raw.favorites) };
    delete next.tabs;
    return next;
  });

const loadRecentSlugs = async (): Promise<string[]> => {
  try {
    const text = await AsyncStorage.getItem(RECENT_TOOLS_KEY);
    return text ? cleanSlugList(JSON.parse(text)).slice(0, RECENT_TOOLS_LIMIT) : [];
  } catch {
    return [];
  }
};

/** Device-local: called when a tool route is opened. */
export const recordRecentPathname = async (pathname: string) => {
  const slug = getSlugForPathname(pathname);
  if (!slug) return;
  const current = await loadRecentSlugs();
  if (current[0] === slug) return;
  try {
    await AsyncStorage.setItem(RECENT_TOOLS_KEY, JSON.stringify([slug, ...current.filter((item) => item !== slug)].slice(0, RECENT_TOOLS_LIMIT)));
  } catch {
    return;
  }
  emitLocal();
};

export function useQuickAccess() {
  const [state, setState] = useState<QuickAccessState | null>(null);
  const [recentSlugs, setRecentSlugs] = useState<string[]>([]);

  const refresh = useCallback(() => {
    void Promise.all([loadQuickAccess(), loadRecentSlugs()]).then(([nextState, nextRecent]) => {
      setState(nextState);
      setRecentSlugs(nextRecent);
    });
  }, []);

  useEffect(() => {
    refresh();
    localListeners.add(refresh);
    const unsubscribe = subscribeToStorageChanges((event) => {
      if (event.key === QUICK_ACCESS_KEY) refresh();
    });
    return () => {
      localListeners.delete(refresh);
      unsubscribe();
    };
  }, [refresh]);
  useCloudDataReload([QUICK_ACCESS_KEY], refresh);

  const favorites = state?.favorites ?? [];
  const favoriteSet = new Set(favorites);
  const favoriteTools = favorites.map((slug) => getQuickTool(slug)).filter((tool): tool is QuickTool => Boolean(tool));
  const recentTools = recentSlugs
    .filter((slug) => !favoriteSet.has(slug))
    .map((slug) => getQuickTool(slug))
    .filter((tool): tool is QuickTool => Boolean(tool));

  return { loaded: state !== null, favoriteTools, favoriteSet, recentTools, recentSlugs, customTabs: state?.tabs };
}
