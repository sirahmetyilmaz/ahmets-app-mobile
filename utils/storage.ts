import { SYNC_STORAGE_KEYS, type SyncStorageKey } from '@/constants/syncStorageKeys';
import AsyncStorage from '@react-native-async-storage/async-storage';

const EXTRA_STORAGE_KEYS = ['@Auth:activeUserId', '@Auth:guestMode', '@MyApp:updateApplied', '@NotDefteri:lastSavedTick', '@Settings:language', '@Sync:pendingKeys', '@Sync:cloudBaseHashes', '@Sync:lastSuccessfulAt', '@QuickAccess:recent','@HomeScreen:checklistExpanded', '@TakvimScreen:specialEventsDefaultMergeVersion', '@Games:uiPrefs'] as const;

export type StorageKey = SyncStorageKey | (typeof EXTRA_STORAGE_KEYS)[number];
export const ALL_STORAGE_KEYS = [...SYNC_STORAGE_KEYS, ...EXTRA_STORAGE_KEYS] as const;

type StorageChangeType = 'set' | 'remove';

export interface StorageChangeEvent {
  key: string;
  type: StorageChangeType;
}

type StorageChangeListener = (event: StorageChangeEvent) => void;

const storageChangeListeners = new Set<StorageChangeListener>();

const notifyStorageChange = (events: StorageChangeEvent[]) => {
  if (events.length === 0 || storageChangeListeners.size === 0) return;
  events.forEach((event) => {
    storageChangeListeners.forEach((listener) => listener(event));
  });
};

export function subscribeToStorageChanges(listener: StorageChangeListener): () => void {
  storageChangeListeners.add(listener);
  return () => {
    storageChangeListeners.delete(listener);
  };
}

type CloudDataListener = (keys: readonly string[]) => void;

const cloudDataListeners = new Set<CloudDataListener>();

// Fired after synced keys were replaced with newer cloud data, so open screens can reload.
export function subscribeToCloudDataUpdates(listener: CloudDataListener): () => void {
  cloudDataListeners.add(listener);
  return () => {
    cloudDataListeners.delete(listener);
  };
}

export function notifyCloudDataUpdated(keys: readonly string[]) {
  if (!keys.length) return;
  cloudDataListeners.forEach((listener) => listener(keys));
}

export async function getStorageItem(key: StorageKey): Promise<string | null> {
  return AsyncStorage.getItem(key);
}

export async function setStorageItem(key: StorageKey, value: string): Promise<void> {
  await AsyncStorage.setItem(key, value);
  notifyStorageChange([{ key, type: 'set' }]);
}

export async function removeStorageItem(key: StorageKey): Promise<void> {
  await AsyncStorage.removeItem(key);
  notifyStorageChange([{ key, type: 'remove' }]);
}

export async function multiGetStorageItems(keys: readonly StorageKey[]): Promise<readonly [string, string | null][]> {
  return AsyncStorage.multiGet([...keys]);
}

export async function multiSetStorageItems(entries: [string, string][]): Promise<void> {
  await AsyncStorage.multiSet(entries);
  notifyStorageChange(entries.map(([key]) => ({ key, type: 'set' as const })));
}

export async function multiRemoveStorageItems(keys: readonly StorageKey[]): Promise<void> {
  await AsyncStorage.multiRemove([...keys]);
  notifyStorageChange(keys.map((key) => ({ key, type: 'remove' as const })));
}

export async function getStorageJson<T>(key: StorageKey, fallbackValue: T): Promise<T> {
  try {
    const rawValue = await AsyncStorage.getItem(key);
    if (!rawValue) return fallbackValue;
    return JSON.parse(rawValue) as T;
  } catch {
    return fallbackValue;
  }
}

export async function setStorageJson<T>(key: StorageKey, value: T): Promise<void> {
  await setStorageItem(key, JSON.stringify(value));
}
