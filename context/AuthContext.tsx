import NetInfo from '@react-native-community/netinfo';
import { router } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createUserWithEmailAndPassword, deleteUser, EmailAuthProvider, onAuthStateChanged, reauthenticateWithCredential, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, updateProfile, User } from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';

import { getFirebaseAuthErrorMessage } from '@/constants/firebaseAuthErrorMessages';
import { SYNC_STORAGE_KEYS } from '@/constants/syncStorageKeys';
import { auth, firebaseEnabled, firebaseReady, firestoreDB } from '@/firebaseConfig';
import { collapseBuiltInSpecialDaysForList, resolveBuiltInSpecialDaysForYears } from '@/utils/builtInSpecialDays';
import { syncCalendarEventReminderNotifications } from '@/utils/calendar/notificationSync';
import { syncReminderNotificationsFromStorage } from '@/components/screens/reminders/reminderNotifications';
import {
  backupSnapshotToAppMeta,
  buildSyncDecisionEntries,
  clearCloudBaseHashes,
  getAccountDataLocations,
  fetchCloudValuesForKeys,
  fetchLegacyAppDataSnapshot,
  fetchModularCloudSnapshot,
  hasSnapshotData,
  hashStorageValue,
  isAutomaticBackupDue,
  readCloudBaseHashes,
  saveKeyVersions,
  updateCloudBaseHashes,
  isShrinkingStorageValue,
  mergeConflictingStorageValues,
  migrateLegacySnapshotToCollections,
  snapshotsEqual,
  type SyncDecisionEntry,
  type StorageSnapshot,
  uploadSnapshotToCollections,
} from '@/utils/cloudSync';
import {
  getStorageItem,
  multiGetStorageItems,
  multiRemoveStorageItems,
  multiSetStorageItems,
  notifyCloudDataUpdated,
  removeStorageItem,
  setStorageItem,
  subscribeToStorageChanges,
} from '@/utils/storage';
import { deleteUserCloudData } from '@/utils/accountDeletionCore';

const ACTIVE_USER_ID_KEY = '@Auth:activeUserId';
const GUEST_MODE_KEY = '@Auth:guestMode';
const PENDING_SYNC_KEYS_KEY = '@Sync:pendingKeys';
const LAST_SYNC_AT_KEY = '@Sync:lastSuccessfulAt';
const HOME_USER_NAME_KEY = '@HomeScreen:userName';
const SPECIAL_EVENTS_KEY = '@TakvimScreen:specialEvents';
const AUTO_SYNC_DEBOUNCE_MS = 900;
const PERIODIC_SYNC_INTERVAL_MS = 5 * 60 * 1000;
const MIN_AUTO_HYDRATION_INTERVAL_MS = 60 * 1000;
const CALENDAR_NOTIFICATION_REFRESH_DEBOUNCE_MS = 1200;

type ManagedSpecialEvent = {
  sourceId: string;
  title: string;
  date: string;
  endDate?: string;
  source: 'Özel Gün' | 'Hafta';
  updatedAt: number;
  usesBuiltInRule?: boolean;
};

interface AuthContextType {
  user: User | null;
  isGuest: boolean;
  loading: boolean;
  isSyncing: boolean;
  lastSyncAt: number | null;
  pendingSyncCount: number;
  syncError: string | null;
  isOnline: boolean;
  getSyncCenterSnapshot: () => Promise<{ checkedAt: number; entries: SyncDecisionEntry[] }>;
  continueAsGuest: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  register: (email: string, password: string, userName?: string) => Promise<void>;
  updateProfileName: (userName: string) => Promise<void>;
  changePassword: () => Promise<void>;
  logout: () => Promise<void>;
  /** Irreversible: deletes the cloud data and the Firebase account, then wipes this device. */
  deleteAccount: (password: string, onProgress?: (deleted: number, total: number) => void) => Promise<void>;
  syncNow: () => Promise<void>;
  /** The Worker features can require a verified e-mail (REQUIRE_EMAIL_VERIFIED). */
  emailVerified: boolean;
  sendVerificationEmail: () => Promise<void>;
  /** Reloads the user and the token; true when the e-mail is now verified. */
  refreshEmailVerification: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const isManagedSyncKey = (key: string): key is (typeof SYNC_STORAGE_KEYS)[number] =>
  SYNC_STORAGE_KEYS.includes(key as (typeof SYNC_STORAGE_KEYS)[number]);

const normalizeProfileName = (value: string) => value.trim().replace(/\s+/g, ' ').slice(0, 40);

function getAnnualSpecialDateForYear(date: string, year: number) {
  const [, month, day] = date.split('-');
  return `${year}-${month || '01'}-${day || '01'}`;
}

function getAnnualBuiltInSpecialSourceId(id: string, date: string) {
  const yearToken = `-${date.slice(0, 4)}`;
  const yearIndex = id.indexOf(yearToken);
  return yearIndex >= 0 ? id.slice(0, yearIndex) : id;
}

function buildDefaultManagedSpecialEvents(): ManagedSpecialEvent[] {
  const seedYear = new Date().getFullYear();
  return collapseBuiltInSpecialDaysForList(resolveBuiltInSpecialDaysForYears([seedYear])).map((event) => ({
    sourceId: getAnnualBuiltInSpecialSourceId(event.id, event.date),
    title: event.title,
    date: getAnnualSpecialDateForYear(event.date, 0),
    endDate: event.endDate ? getAnnualSpecialDateForYear(event.endDate, 0) : undefined,
    source: event.source,
    updatedAt: Date.now(),
    usesBuiltInRule: true,
  }));
}

async function writeUserNameToCloud(userId: string, userName: string): Promise<void> {
  if (!firebaseReady) return;
  await setDoc(
    doc(firestoreDB, 'users', userId, 'home', 'userName'),
    {
      key: HOME_USER_NAME_KEY,
      value: userName,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

async function writeDefaultSpecialEventsToCloud(userId: string, specialEventsValue: string): Promise<void> {
  if (!firebaseReady) return;
  await setDoc(
    doc(firestoreDB, 'users', userId, 'calendar', 'specialEvents'),
    {
      key: SPECIAL_EVENTS_KEY,
      value: specialEventsValue,
      seededFrom: 'default-special-events',
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

function safeParseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function mergeArrayValues(cloudArray: unknown[], localArray: unknown[]): unknown[] {
  const mergedById = new Map<string, unknown>();
  const mergedWithoutId: unknown[] = [];
  const seenSerialized = new Set<string>();

  const append = (item: unknown) => {
    if (item && typeof item === 'object' && 'id' in (item as Record<string, unknown>)) {
      const idValue = (item as Record<string, unknown>).id;
      if (typeof idValue === 'string' || typeof idValue === 'number') {
        mergedById.set(String(idValue), item);
        return;
      }
    }

    const serialized = JSON.stringify(item);
    if (seenSerialized.has(serialized)) return;
    seenSerialized.add(serialized);
    mergedWithoutId.push(item);
  };

  cloudArray.forEach(append);
  localArray.forEach(append);

  return [...mergedById.values(), ...mergedWithoutId];
}

function mergeStorageValue(cloudValue: string, localValue: string): string {
  const cloudParsed = safeParseJson(cloudValue);
  const localParsed = safeParseJson(localValue);

  if (Array.isArray(cloudParsed) && Array.isArray(localParsed)) {
    return JSON.stringify(mergeArrayValues(cloudParsed, localParsed));
  }

  if (
    cloudParsed &&
    localParsed &&
    typeof cloudParsed === 'object' &&
    typeof localParsed === 'object' &&
    !Array.isArray(cloudParsed) &&
    !Array.isArray(localParsed)
  ) {
    return JSON.stringify({ ...cloudParsed, ...localParsed });
  }

  return localValue;
}

function resolveCloudHydrationValue(cloudValue?: string) {
  if (typeof cloudValue !== 'string') return undefined;
  return cloudValue;
}

async function readLocalSnapshot(): Promise<StorageSnapshot> {
  const entries = await multiGetStorageItems(SYNC_STORAGE_KEYS);
  return entries.reduce<StorageSnapshot>((acc, [key, value]) => {
    if (value !== null) acc[key] = value;
    return acc;
  }, {});
}

/**
 * Makes local storage equal to `snapshot`. Only keys that differ from `current` (read just before) are
 * written or removed: unchanged data is not rewritten, which keeps the window in which a simultaneous
 * edit could be overwritten as small as possible.
 */
async function replaceLocalSnapshot(snapshot: StorageSnapshot, current: StorageSnapshot): Promise<void> {
  const keysToRemove = SYNC_STORAGE_KEYS.filter((key) => !(key in snapshot) && key in current);
  const pairs = Object.entries(snapshot).filter(([key, value]) => typeof value === 'string' && current[key] !== value) as [string, string][];

  if (keysToRemove.length) {
    await multiRemoveStorageItems(keysToRemove);
  }
  if (pairs.length) {
    await multiSetStorageItems(pairs);
  }
}

async function clearLocalSyncKeys(): Promise<void> {
  await multiRemoveStorageItems(SYNC_STORAGE_KEYS);
}

// AsyncStorage is async, so read-modify-write of the sync bookkeeping keys is serialized;
// otherwise simultaneous change events (multiSet) can drop pending keys.
let syncBookkeepingQueue: Promise<unknown> = Promise.resolve();

function withSyncBookkeepingLock<T>(task: () => Promise<T>): Promise<T> {
  const run = syncBookkeepingQueue.then(task, task);
  syncBookkeepingQueue = run.catch(() => undefined);
  return run;
}

async function readPendingSyncKeys(): Promise<Set<string>> {
  const raw = await getStorageItem(PENDING_SYNC_KEYS_KEY);
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set();
  }
}

async function writePendingSyncKeys(keys: Set<string>) {
  if (!keys.size) {
    await removeStorageItem(PENDING_SYNC_KEYS_KEY);
    return;
  }
  await setStorageItem(PENDING_SYNC_KEYS_KEY, JSON.stringify([...keys]));
}

function markPendingSyncKey(key: string) {
  return withSyncBookkeepingLock(async () => {
    const nextKeys = await readPendingSyncKeys();
    nextKeys.add(key);
    await writePendingSyncKeys(nextKeys);
  });
}

function clearPendingSyncKeys(keys?: Iterable<string>) {
  return withSyncBookkeepingLock(async () => {
    if (!keys) {
      await removeStorageItem(PENDING_SYNC_KEYS_KEY);
      return;
    }
    const nextKeys = await readPendingSyncKeys();
    Array.from(keys).forEach((key) => nextKeys.delete(key));
    await writePendingSyncKeys(nextKeys);
  });
}

function buildResolvedSnapshot(
  cloudSnapshot: StorageSnapshot,
  localSnapshot: StorageSnapshot,
  pendingKeys: Set<string>,
  mode: 'local-pending' | 'merge-pending',
): StorageSnapshot {
  const nextSnapshot: StorageSnapshot = {};

  for (const key of SYNC_STORAGE_KEYS) {
    const cloudValue = cloudSnapshot[key];
    const localValue = localSnapshot[key];

    if (pendingKeys.has(key)) {
      if (typeof localValue === 'string') {
        nextSnapshot[key] =
          mode === 'merge-pending' && typeof cloudValue === 'string'
            ? mergeStorageValue(cloudValue, localValue)
            : localValue;
      }
      continue;
    }

    const resolvedValue = resolveCloudHydrationValue(cloudValue);
    if (typeof resolvedValue === 'string') {
      nextSnapshot[key] = resolvedValue;
    }
  }

  return nextSnapshot;
}

type UploadOptions = {
  cloudSnapshot?: StorageSnapshot;
  reason?: string;
  allowEmpty?: boolean;
  force?: boolean;
};

async function uploadLocalToCloud(
  userId: string,
  options?: UploadOptions,
): Promise<{ uploaded: boolean; mergedValues: StorageSnapshot }> {
  const pendingKeys = await readPendingSyncKeys();
  if (!options?.force && pendingKeys.size === 0) {
    return { uploaded: false, mergedValues: {} };
  }

  const localSnapshot = await readLocalSnapshot();
  if (!hasSnapshotData(localSnapshot) && !options?.allowEmpty && !options?.force) {
    // Never let an empty device wipe the cloud copy.
    if (pendingKeys.size) await clearPendingSyncKeys(pendingKeys);
    return { uploaded: false, mergedValues: {} };
  }

  // Only keys changed on this device are written; untouched keys can never overwrite
  // newer data from another device.
  const keysToSync = SYNC_STORAGE_KEYS.filter((key) => options?.force || pendingKeys.has(key));
  const reason = options?.reason || 'pre-upload';
  const backupDue = await isAutomaticBackupDue(reason);
  const cloudSnapshot =
    options?.cloudSnapshot ??
    (backupDue ? await fetchModularCloudSnapshot(userId) : await fetchCloudValuesForKeys(userId, keysToSync));
  const baseHashes = await readCloudBaseHashes();
  const nextValues: StorageSnapshot = {};
  const previousValues: StorageSnapshot = {};
  const finalValues: Record<string, string | undefined> = {};
  const mergedValues: StorageSnapshot = {};
  const forceVersionKeys = new Set<string>();
  let hasChanges = false;

  for (const key of keysToSync) {
    const localValue = localSnapshot[key];
    const cloudValue = cloudSnapshot[key];
    const baseHash = baseHashes[key];
    let nextValue = localValue;

    if (baseHash !== undefined && baseHash !== hashStorageValue(cloudValue) && typeof cloudValue === 'string') {
      nextValue = typeof localValue === 'string' ? mergeConflictingStorageValues(cloudValue, localValue) : cloudValue;
      if (typeof nextValue === 'string' && nextValue !== localValue) mergedValues[key] = nextValue;
      forceVersionKeys.add(key);
    }

    finalValues[key] = nextValue;
    if (nextValue === cloudValue) continue;
    if (typeof cloudValue === 'string' && (typeof nextValue !== 'string' || isShrinkingStorageValue(cloudValue, nextValue))) {
      forceVersionKeys.add(key);
    }
    hasChanges = true;
    if (typeof nextValue === 'string') nextValues[key] = nextValue;
    if (typeof cloudValue === 'string') previousValues[key] = cloudValue;
  }

  if (hasChanges) {
    if (backupDue && hasSnapshotData(cloudSnapshot)) {
      try {
        await backupSnapshotToAppMeta(userId, cloudSnapshot, reason);
      } catch (error) {
        console.warn('Cloud snapshot backup skipped after a write error.', error);
      }
    }
    await uploadSnapshotToCollections(userId, nextValues, previousValues, { forceVersionKeys });
  }

  // A key edited again while the upload was running stays pending. The cloud now holds
  // finalValues, so that becomes the base, except when a merge result was edited over
  // locally: then the old base stays so the next upload merges the cloud items in again.
  const latestLocalSnapshot = await readLocalSnapshot();
  const settledKeys = keysToSync.filter((key) => latestLocalSnapshot[key] === localSnapshot[key]);
  const rebasedKeys = keysToSync.filter((key) => settledKeys.includes(key) || !(key in mergedValues));
  await updateCloudBaseHashes(Object.fromEntries(rebasedKeys.map((key) => [key, finalValues[key]])));
  await clearPendingSyncKeys([...settledKeys, ...[...pendingKeys].filter((key) => !isManagedSyncKey(key))]);
  const settledMergedValues = Object.fromEntries(
    Object.entries(mergedValues).filter(([key]) => settledKeys.includes(key as (typeof SYNC_STORAGE_KEYS)[number])),
  ) as StorageSnapshot;

  return { uploaded: hasChanges, mergedValues: settledMergedValues };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isGuest, setIsGuest] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const userRef = useRef<User | null>(null);
  const suppressAutoSyncRef = useRef(false);
  const deletingRef = useRef(false);
  const wasOfflineRef = useRef(false);
  const autoSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleManagedSyncRef = useRef<(reason: string) => void>(() => undefined);
  const hydrationRef = useRef<{ userId: string; promise: Promise<void> } | null>(null);
  const lastHydratedAtRef = useRef(0);
  const syncLockRef = useRef<Promise<unknown>>(Promise.resolve());
  const calendarNotificationRefreshTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    void Promise.all([getStorageItem(LAST_SYNC_AT_KEY), readPendingSyncKeys()]).then(([storedAt, pendingKeys]) => {
      const timestamp = Number(storedAt || 0);
      setLastSyncAt(Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null);
      setPendingSyncCount(pendingKeys.size);
    });
    return NetInfo.addEventListener((state) => {
      setIsOnline(state.isConnected !== false && state.isInternetReachable !== false);
    });
  }, []);

  const refreshSyncStatus = useCallback(async (error?: unknown) => {
    const pendingKeys = await readPendingSyncKeys();
    setPendingSyncCount(pendingKeys.size);
    if (error) {
      setSyncError(error instanceof Error ? error.message : 'Senkronizasyon tamamlanamadı.');
      return;
    }
    if (pendingKeys.size > 0) {
      setSyncError('Bazı değişiklikler henüz buluta kaydedilemedi.');
      return;
    }
    const timestamp = Date.now();
    await setStorageItem(LAST_SYNC_AT_KEY, String(timestamp));
    setLastSyncAt(timestamp);
    setSyncError(null);
  }, []);

  const clearScheduledSync = useCallback(() => {
    if (!autoSyncTimeoutRef.current) return;
    clearTimeout(autoSyncTimeoutRef.current);
    autoSyncTimeoutRef.current = null;
  }, []);

  const clearCalendarNotificationRefresh = useCallback(() => {
    if (!calendarNotificationRefreshTimeoutRef.current) return;
    clearTimeout(calendarNotificationRefreshTimeoutRef.current);
    calendarNotificationRefreshTimeoutRef.current = null;
  }, []);

  const scheduleCalendarNotificationRefresh = useCallback(() => {
    clearCalendarNotificationRefresh();
    calendarNotificationRefreshTimeoutRef.current = setTimeout(() => {
      calendarNotificationRefreshTimeoutRef.current = null;
      void syncCalendarEventReminderNotifications().catch((error) => {
        console.error('Takvim etkinlik bildirimleri yenilenemedi.', error);
      });
      // Su & İlaç: re-plan only our own 'reminder-' notifications (no permission prompt).
      void syncReminderNotificationsFromStorage().catch((error) => {
        console.error('Su/ilaç hatırlatmaları yenilenemedi.', error);
      });
    }, CALENDAR_NOTIFICATION_REFRESH_DEBOUNCE_MS);
  }, [clearCalendarNotificationRefresh]);

  // Uploads and hydrations run one at a time; an overlapping hydration could otherwise read the
  // cloud before an upload commits and then roll the device back to that older value.
  const withSyncLock = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = syncLockRef.current.then(task, task);
    syncLockRef.current = run.catch(() => undefined);
    return run;
  }, []);

  // Caller must hold the sync lock.
  const performUpload = useCallback(async (userId: string, options?: UploadOptions) => {
    // Account deletion in progress: a queued upload must not recreate cloud data.
    if (deletingRef.current) return false;
    setIsSyncing(true);
    let succeeded = false;
    try {
      const result = await uploadLocalToCloud(userId, options);
      succeeded = true;
      const mergedEntries = Object.entries(result.mergedValues);
      if (mergedEntries.length) {
        const previousSuppress = suppressAutoSyncRef.current;
        suppressAutoSyncRef.current = true;
        try {
          await multiSetStorageItems(mergedEntries);
        } finally {
          suppressAutoSyncRef.current = previousSuppress;
        }
        notifyCloudDataUpdated(mergedEntries.map(([key]) => key));
      }
      await refreshSyncStatus();
      return result.uploaded;
    } catch (error) {
      console.error('Managed sync failed.', error);
      await refreshSyncStatus(error);
      return false;
    } finally {
      setIsSyncing(false);
      // Changes made while this upload was running are picked up by a follow-up sync.
      // Not after a failure, so a persistent error cannot loop and burn Firestore quota.
      if (succeeded && (await readPendingSyncKeys()).size > 0) {
        scheduleManagedSyncRef.current('follow-up');
      }
    }
  }, [refreshSyncStatus]);

  const runManagedSync = useCallback(
    (userId: string, options?: UploadOptions) => withSyncLock(() => performUpload(userId, options)),
    [performUpload, withSyncLock],
  );

  const scheduleManagedSync = useCallback((reason: string) => {
    if (suppressAutoSyncRef.current || deletingRef.current) return;
    const activeUser = userRef.current;
    if (!activeUser) return;

    clearScheduledSync();
    autoSyncTimeoutRef.current = setTimeout(() => {
      autoSyncTimeoutRef.current = null;
      void runManagedSync(activeUser.uid, { reason });
    }, AUTO_SYNC_DEBOUNCE_MS);
  }, [clearScheduledSync, runManagedSync]);
  scheduleManagedSyncRef.current = scheduleManagedSync;

  const performHydration = useCallback(async (userId: string) => {
    // Account deletion in progress: never pull (or re-seed) cloud data.
    if (deletingRef.current) return;
    setIsSyncing(true);
    try {
      const [previousUserId, guestModeFlag] = await Promise.all([
        getStorageItem(ACTIVE_USER_ID_KEY),
        getStorageItem(GUEST_MODE_KEY),
      ]);

      const isUserChanged = previousUserId !== userId;
      const shouldKeepLocalOnFirstSignIn = previousUserId === null && guestModeFlag === 'true';

      let cloudSnapshot = await fetchModularCloudSnapshot(userId);
      if (!hasSnapshotData(cloudSnapshot)) {
        const legacySnapshot = await fetchLegacyAppDataSnapshot(userId);
        if (hasSnapshotData(legacySnapshot)) {
          await migrateLegacySnapshotToCollections(userId, legacySnapshot);
          cloudSnapshot = await fetchModularCloudSnapshot(userId);
        }
      }

      if (isUserChanged && !shouldKeepLocalOnFirstSignIn) {
        // Data on this device belongs to another account; the cloud copy is authoritative.
        suppressAutoSyncRef.current = true;
        try {
          await clearLocalSyncKeys();
          await clearPendingSyncKeys();
          await clearCloudBaseHashes();
        } finally {
          suppressAutoSyncRef.current = false;
        }
      }

      const hasCloud = hasSnapshotData(cloudSnapshot);
      const mode = shouldKeepLocalOnFirstSignIn ? 'merge-pending' : 'local-pending';

      if (hasCloud) {
        const initialLocalSnapshot = await readLocalSnapshot();
        const initialPendingKeys = await readPendingSyncKeys();
        const initialResolvedSnapshot = buildResolvedSnapshot(cloudSnapshot, initialLocalSnapshot, initialPendingKeys, mode);
        if (hasSnapshotData(initialLocalSnapshot) && !snapshotsEqual(initialLocalSnapshot, initialResolvedSnapshot)) {
          try {
            await backupSnapshotToAppMeta(userId, initialLocalSnapshot, 'pre-cloud-hydration-local');
          } catch (error) {
            console.error('Local recovery backup could not be created before cloud hydration.', error);
            throw error;
          }
          // The full backup above is throttled; a list that is about to lose items (or disappear)
          // locally is always kept as a key version, e.g. if an older app build deleted them.
          const shrinkingLocalValues = Object.fromEntries(
            SYNC_STORAGE_KEYS.filter((key) => {
              const localValue = initialLocalSnapshot[key];
              const nextValue = initialResolvedSnapshot[key];
              if (initialPendingKeys.has(key) || typeof localValue !== 'string' || localValue === nextValue) return false;
              return typeof nextValue !== 'string' || isShrinkingStorageValue(localValue, nextValue);
            }).map((key) => [key, initialLocalSnapshot[key]]),
          ) as StorageSnapshot;
          try {
            await saveKeyVersions(userId, shrinkingLocalValues, 'pre-hydration-shrink');
          } catch (error) {
            console.warn('Pre-hydration key versions skipped.', error);
          }
        }

        // Re-read right before replacing so edits made during the network calls are kept.
        const localSnapshot = await readLocalSnapshot();
        const pendingKeys = await readPendingSyncKeys();
        const resolvedSnapshot = buildResolvedSnapshot(cloudSnapshot, localSnapshot, pendingKeys, mode);
        suppressAutoSyncRef.current = true;
        try {
          await replaceLocalSnapshot(resolvedSnapshot, localSnapshot);
        } finally {
          suppressAutoSyncRef.current = false;
        }
        // Pending keys keep their previous base hash so a concurrent cloud change is merged on upload.
        await updateCloudBaseHashes(
          Object.fromEntries(
            SYNC_STORAGE_KEYS.filter((key) => !pendingKeys.has(key)).map((key) => [key, cloudSnapshot[key]]),
          ),
        );
        notifyCloudDataUpdated(SYNC_STORAGE_KEYS.filter((key) => resolvedSnapshot[key] !== localSnapshot[key]));

        const hasLocal = hasSnapshotData(localSnapshot);
        const forceGuestMerge = shouldKeepLocalOnFirstSignIn && hasLocal;
        if (pendingKeys.size > 0 || (forceGuestMerge && !snapshotsEqual(resolvedSnapshot, cloudSnapshot))) {
          await performUpload(userId, {
            // A forced upload covers every key, so the full snapshot is reused; otherwise only
            // the pending keys are re-read (the snapshot above may be seconds old).
            cloudSnapshot: forceGuestMerge ? cloudSnapshot : undefined,
            reason: shouldKeepLocalOnFirstSignIn ? 'merge-guest-local-with-cloud' : 'merge-local-with-cloud',
            force: forceGuestMerge,
          });
        }
      } else if (hasSnapshotData(await readLocalSnapshot())) {
        await performUpload(userId, {
          cloudSnapshot,
          reason: shouldKeepLocalOnFirstSignIn ? 'seed-from-guest-local' : 'initial-seed',
          force: true,
        });
      } else {
        await clearPendingSyncKeys();
      }

      await setStorageItem(ACTIVE_USER_ID_KEY, userId);
      await refreshSyncStatus();
      scheduleCalendarNotificationRefresh();
    } finally {
      setIsSyncing(false);
    }
  }, [performUpload, refreshSyncStatus, scheduleCalendarNotificationRefresh]);

  // Concurrent triggers (interval, foreground, reconnect, manual button) share one hydration run per account.
  const hydrateLocalFromCloudIfNeeded = useCallback((userId: string, options?: { automatic?: boolean }) => {
    if (deletingRef.current) return Promise.resolve();
    if (hydrationRef.current?.userId === userId) return hydrationRef.current.promise;
    if (options?.automatic && Date.now() - lastHydratedAtRef.current < MIN_AUTO_HYDRATION_INTERVAL_MS) {
      return Promise.resolve();
    }
    lastHydratedAtRef.current = Date.now();
    const run: Promise<void> = withSyncLock(() => performHydration(userId)).finally(() => {
      if (hydrationRef.current?.promise === run) hydrationRef.current = null;
      void readPendingSyncKeys().then((keys) => {
        if (keys.size > 0) scheduleManagedSyncRef.current('post-hydration');
      });
    });
    hydrationRef.current = { userId, promise: run };
    return run;
  }, [performHydration, withSyncLock]);

  const syncNow = useCallback(async () => {
    if (!auth.currentUser) return;
    await hydrateLocalFromCloudIfNeeded(auth.currentUser.uid);
    scheduleCalendarNotificationRefresh();
  }, [hydrateLocalFromCloudIfNeeded, scheduleCalendarNotificationRefresh]);

  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
      return;
    }
    if (!wasOfflineRef.current || !user || AppState.currentState !== 'active') return;

    wasOfflineRef.current = false;
    clearScheduledSync();
    void hydrateLocalFromCloudIfNeeded(user.uid).catch((error) => {
      console.error('Bağlantı geri geldiğinde senkron hatası:', error);
    });
  }, [clearScheduledSync, hydrateLocalFromCloudIfNeeded, isOnline, user]);

  useEffect(() => {
    const unsubscribe = subscribeToStorageChanges(({ key }) => {
      if (!isManagedSyncKey(key) || suppressAutoSyncRef.current) return;
      void markPendingSyncKey(key)
        .then(() => readPendingSyncKeys())
        .then((keys) => setPendingSyncCount(keys.size));
      scheduleManagedSync('storage-change');
      if (key === '@TakvimScreen:customEvents' || key === '@Reminders:state') {
        scheduleCalendarNotificationRefresh();
      }
    });

    return () => {
      unsubscribe();
      clearScheduledSync();
      clearCalendarNotificationRefresh();
    };
  }, [clearCalendarNotificationRefresh, clearScheduledSync, scheduleCalendarNotificationRefresh, scheduleManagedSync]);

  useEffect(() => {
    if (!firebaseReady) {
      // A build without Firebase config must never wipe the data stored on the device.
      setUser(null);
      setIsGuest(true);
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setLoading(true);
      try {
        if (!currentUser) {
          // Local data is not cleared here: explicit logout already clears it, and a failed
          // session restore must not delete changes that were not uploaded yet. When another
          // account signs in, hydration replaces the local copy with that account's data.
          setUser(null);
          const guestModeFlag = await getStorageItem(GUEST_MODE_KEY);
          setIsGuest(guestModeFlag === 'true');
          return;
        }

        setUser(currentUser);
        setIsGuest(false);
        // Same account as last time: its data is already on the device (logout clears both the data
        // and this id), so the app opens at once and the cloud refresh runs in the background; screens
        // reload through notifyCloudDataUpdated when newer data arrives. First sign-in or another
        // account still waits, because the local copy is not this account's yet.
        if ((await getStorageItem(ACTIVE_USER_ID_KEY)) === currentUser.uid) {
          setLoading(false);
          void hydrateLocalFromCloudIfNeeded(currentUser.uid)
            .then(() => removeStorageItem(GUEST_MODE_KEY))
            .catch((error) => {
              console.error('Açılış senkron hatası:', error);
            });
          return;
        }
        await hydrateLocalFromCloudIfNeeded(currentUser.uid);
        await removeStorageItem(GUEST_MODE_KEY);
      } catch (error) {
        console.error('Kimlik durumu işlenirken hata:', error);
      } finally {
        setLoading(false);
      }
    });

    return unsubscribe;
  }, [hydrateLocalFromCloudIfNeeded]);

  useEffect(() => {
    if (!user) return;
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        hydrateLocalFromCloudIfNeeded(user.uid, { automatic: true }).catch((error) => {
          console.error('Ön plana dönüş senkron hatası:', error);
        });
      }
      if (state === 'background' || state === 'inactive') {
        clearScheduledSync();
        runManagedSync(user.uid, { reason: 'app-background-sync' }).catch((error) => {
          console.error('Arka plan yedekleme hatası:', error);
        });
      }
    });

    return () => {
      appStateSubscription.remove();
    };
  }, [clearScheduledSync, hydrateLocalFromCloudIfNeeded, runManagedSync, user]);

  // Su & İlaç: medicine doses are one-time notifications for the next days, so the window has to
  // roll forward — at app start and on every return to the foreground, signed in or not (guests
  // too). Only 'reminder-' notifications are touched; never asks for permission.
  useEffect(() => {
    const replan = () => {
      void syncReminderNotificationsFromStorage().catch((error) => {
        console.error('Su/ilaç hatırlatmaları yenilenemedi.', error);
      });
    };
    replan();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') replan();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!user) return;

    const intervalId = setInterval(() => {
      if (!isOnline || AppState.currentState !== 'active') return;
      void hydrateLocalFromCloudIfNeeded(user.uid, { automatic: true }).catch((error) => {
        console.error('Periyodik senkron hatası:', error);
      });
    }, PERIODIC_SYNC_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [hydrateLocalFromCloudIfNeeded, isOnline, user]);

  const continueAsGuest = useCallback(async () => {
    const previousUserId = await getStorageItem(ACTIVE_USER_ID_KEY);
    if (previousUserId) {
      // The device still holds a signed-out account's data. Keep unsent changes safe, and
      // otherwise remove that account's copy (it is in the cloud) before starting a guest session.
      if ((await readPendingSyncKeys()).size > 0) {
        Alert.alert(
          'Önce Giriş Yap',
          'Bu cihazda hesabına ait, henüz buluta gönderilmemiş değişiklikler var. Kaybolmamaları için önce hesabına giriş yap.',
        );
        return;
      }
      suppressAutoSyncRef.current = true;
      try {
        await clearLocalSyncKeys();
        await clearCloudBaseHashes();
      } finally {
        suppressAutoSyncRef.current = false;
      }
    }
    await setStorageItem(GUEST_MODE_KEY, 'true');
    await removeStorageItem(ACTIVE_USER_ID_KEY);
    setUser(null);
    setIsGuest(true);
    router.replace('/(tabs)');
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    if (!firebaseReady) {
      Alert.alert('Giriş Yapılamadı', 'Firebase yapılandırması eksik veya başlatılamadı.');
      return;
    }
    // `loading` is reserved for session bootstrap (onAuthStateChanged + hydration): toggling it
    // here unmounted the whole navigator, wiping typed fields and inline errors.
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (error) {
      Alert.alert('Giriş Yapılamadı', getFirebaseAuthErrorMessage('login', error));
      throw error;
    }
  }, []);

  const forgotPassword = useCallback(async (email: string) => {
    if (!firebaseReady) {
      Alert.alert('Şifre Sıfırlama Başarısız', 'Firebase yapılandırması eksik veya başlatılamadı.');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (error) {
      Alert.alert('Şifre Sıfırlama Hatası', getFirebaseAuthErrorMessage('forgotPassword', error));
      throw error;
    }
  }, []);

  const register = useCallback(async (email: string, password: string, userName?: string) => {
    if (!firebaseReady) {
      Alert.alert('Kayıt Oluşturulamadı', 'Firebase yapılandırması eksik veya başlatılamadı.');
      return;
    }
    const normalizedName = normalizeProfileName(userName || '');
    const defaultSpecialEventsValue = JSON.stringify(buildDefaultManagedSpecialEvents());
    let userCredential: Awaited<ReturnType<typeof createUserWithEmailAndPassword>>;
    try {
      userCredential = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
    } catch (error) {
      Alert.alert('Kayıt Oluşturulamadı', getFirebaseAuthErrorMessage('register', error));
      throw error;
    }
    // Verification mail: needed for the Worker features (translation, AI, film search…).
    sendEmailVerification(userCredential.user).catch(() => undefined);
    // The account exists now. A failing setup step (e.g. a network hiccup) must not look like a
    // failed sign-up: a retry would then say "e-mail already in use". Pending keys sync later.
    try {
      if (normalizedName) {
        await updateProfile(userCredential.user, { displayName: normalizedName });
        await setStorageItem(HOME_USER_NAME_KEY, normalizedName);
        await markPendingSyncKey(HOME_USER_NAME_KEY);
        await writeUserNameToCloud(userCredential.user.uid, normalizedName);
      }
      await setDoc(
        doc(firestoreDB, 'users', userCredential.user.uid),
        {
          email,
          displayName: normalizedName || null,
          createdAt: serverTimestamp(),
        },
        { merge: true },
      );
      await writeDefaultSpecialEventsToCloud(userCredential.user.uid, defaultSpecialEventsValue);
      await setStorageItem(SPECIAL_EVENTS_KEY, defaultSpecialEventsValue);
      await markPendingSyncKey(SPECIAL_EVENTS_KEY);
    } catch (error) {
      console.warn('Post sign-up setup incomplete; it will be synced later.', error);
      await setStorageItem(SPECIAL_EVENTS_KEY, defaultSpecialEventsValue).catch(() => undefined);
      await markPendingSyncKey(SPECIAL_EVENTS_KEY).catch(() => undefined);
    }
  }, []);

  const updateProfileName = useCallback(async (userName: string) => {
    if (!firebaseReady || !auth.currentUser) {
      Alert.alert('Ad Güncellenemedi', 'Adınızı değiştirmek için oturum açık bir hesap gerekli.');
      return;
    }

    const normalizedName = normalizeProfileName(userName);
    if (!normalizedName) {
      Alert.alert('Eksik Bilgi', 'Ad alanı boş olamaz.');
      return;
    }

    try {
      await updateProfile(auth.currentUser, { displayName: normalizedName });
      await setStorageItem(HOME_USER_NAME_KEY, normalizedName);
      await markPendingSyncKey(HOME_USER_NAME_KEY);
      await setDoc(
        doc(firestoreDB, 'users', auth.currentUser.uid),
        {
          email: auth.currentUser.email,
          displayName: normalizedName,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      await writeUserNameToCloud(auth.currentUser.uid, normalizedName);
      setUser(auth.currentUser);
    } catch (error) {
      Alert.alert('Ad Güncellenemedi', getFirebaseAuthErrorMessage('register', error));
      throw error;
    }
  }, []);

  const logout = useCallback(async () => {
    if (isGuest && !auth.currentUser) {
      await clearLocalSyncKeys();
      await clearPendingSyncKeys();
      await multiRemoveStorageItems([ACTIVE_USER_ID_KEY, GUEST_MODE_KEY]);
      setIsGuest(false);
      setUser(null);
      router.replace('/auth/login');
      return;
    }

    if (auth.currentUser) {
      if (firebaseEnabled) {
        clearScheduledSync();
        await runManagedSync(auth.currentUser.uid, { reason: 'logout-sync' });
        const pendingKeys = await readPendingSyncKeys();
        if (pendingKeys.size > 0) {
          Alert.alert(
            'Çıkış Yapılamadı',
            'Bekleyen değişiklikler buluta kaydedilemedi. Verilerin korunması için çıkış durduruldu. İnternet bağlantını kontrol edip tekrar dene.',
          );
          return;
        }
      }
    }

    await clearLocalSyncKeys();
    await clearPendingSyncKeys();
    await clearCloudBaseHashes();
    await multiRemoveStorageItems([ACTIVE_USER_ID_KEY, GUEST_MODE_KEY]);
    setIsGuest(false);
    if (firebaseEnabled) {
      await signOut(auth);
    }
    router.replace('/auth/login');
  }, [clearScheduledSync, isGuest, runManagedSync]);

  const deleteAccount = useCallback(
    async (password: string, onProgress?: (deleted: number, total: number) => void) => {
      const currentUser = auth?.currentUser;
      if (!firebaseReady || !currentUser?.email) throw new Error('Hesap silmek için oturum gerekli.');
      const netState = await NetInfo.fetch();
      if (netState.isConnected === false || netState.isInternetReachable === false) {
        throw new Error('Hesap silmek için internet bağlantısı gerekli.');
      }
      // Wrong password stops here, before anything is touched.
      await reauthenticateWithCredential(currentUser, EmailAuthProvider.credential(currentUser.email, password));
      deletingRef.current = true;
      clearScheduledSync();
      try {
        // Waits for a sync already in flight, then deletes.
        await withSyncLock(() => deleteUserCloudData(firestoreDB, currentUser.uid, getAccountDataLocations(), onProgress));
        await deleteUser(currentUser);
      } catch (error) {
        deletingRef.current = false;
        // The cloud copy may be partly gone: this device still has everything, so mark it all
        // pending and upload it back.
        try {
          const localSnapshot = await readLocalSnapshot();
          for (const key of SYNC_STORAGE_KEYS) {
            if (typeof localSnapshot[key] === 'string') await markPendingSyncKey(key);
          }
          setPendingSyncCount((await readPendingSyncKeys()).size);
        } catch (markError) {
          console.error('Silme sonrası bekleyen anahtarlar işaretlenemedi.', markError);
        }
        void runManagedSync(currentUser.uid, { reason: 'account-delete-rollback' });
        throw error;
      }

      // The account is gone: cancel local notifications and wipe this device's copy.
      suppressAutoSyncRef.current = true;
      try {
        try {
          const notifications = await import('expo-notifications');
          await notifications.cancelAllScheduledNotificationsAsync();
        } catch (notificationError) {
          console.warn('Planlı bildirimler iptal edilemedi.', notificationError);
        }
        await AsyncStorage.clear();
      } finally {
        suppressAutoSyncRef.current = false;
        deletingRef.current = false;
      }
      setPendingSyncCount(0);
      setLastSyncAt(null);
      setSyncError(null);
      setIsGuest(false);
      setUser(null);
      router.replace('/auth/login');
    },
    [clearScheduledSync, runManagedSync, withSyncLock],
  );

  const changePassword = useCallback(async () => {
    if (!firebaseReady || !auth.currentUser?.email) {
      Alert.alert('Şifre Değiştirilemedi', 'Şifre değiştirmek için oturum açık bir hesap gerekli.');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, auth.currentUser.email);
      Alert.alert('Bağlantı Gönderildi', 'Şifre değiştirme bağlantısı e-posta adresine gönderildi.');
    } catch (error) {
      Alert.alert('Şifre Değiştirilemedi', getFirebaseAuthErrorMessage('forgotPassword', error));
      throw error;
    }
  }, []);

  const getSyncCenterSnapshot = useCallback(async () => {
    if (!user || isGuest) throw new Error('Senkron durumunu görmek için oturum gerekli.');
    const [deviceSnapshot, cloudSnapshot, pendingKeys] = await Promise.all([
      readLocalSnapshot(),
      fetchModularCloudSnapshot(user.uid),
      readPendingSyncKeys(),
    ]);
    return {
      checkedAt: Date.now(),
      entries: buildSyncDecisionEntries(deviceSnapshot, cloudSnapshot, pendingKeys),
    };
  }, [isGuest, user]);

  const [verifyTick, setVerifyTick] = useState(0);
  const sendVerificationEmail = useCallback(async () => {
    if (!auth?.currentUser) throw new Error('Oturum gerekli.');
    await sendEmailVerification(auth.currentUser);
  }, []);
  const refreshEmailVerification = useCallback(async () => {
    if (!auth?.currentUser) return false;
    await auth.currentUser.reload();
    // A fresh token carries the new email_verified claim to the Worker.
    await auth.currentUser.getIdToken(true);
    setVerifyTick((current) => current + 1);
    return Boolean(auth.currentUser.emailVerified);
  }, []);

  const value = useMemo<AuthContextType>(
    () => ({
      emailVerified: Boolean(user?.emailVerified),
      sendVerificationEmail,
      refreshEmailVerification,
      user,
      isGuest,
      loading,
      isSyncing,
      lastSyncAt,
      pendingSyncCount,
      syncError,
      isOnline,
      getSyncCenterSnapshot,
      continueAsGuest,
      login,
      forgotPassword,
      register,
      updateProfileName,
      changePassword,
      logout,
      deleteAccount,
      syncNow,
    }),
    // verifyTick: the Firebase user object is updated in place by reload().
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, isGuest, loading, isSyncing, lastSyncAt, pendingSyncCount, syncError, isOnline, getSyncCenterSnapshot, continueAsGuest, login, forgotPassword, register, updateProfileName, changePassword, logout, deleteAccount, syncNow, sendVerificationEmail, refreshEmailVerification, verifyTick],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
