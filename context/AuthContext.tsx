import NetInfo from '@react-native-community/netinfo';
import { router } from 'expo-router';
import { createUserWithEmailAndPassword, onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, updateProfile, User } from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';

import { getFirebaseAuthErrorMessage } from '@/constants/firebaseAuthErrorMessages';
import { SYNC_STORAGE_KEYS } from '@/constants/syncStorageKeys';
import { auth, firebaseEnabled, firebaseReady, firestoreDB } from '@/firebaseConfig';
import { collapseBuiltInSpecialDaysForList, resolveBuiltInSpecialDaysForYears } from '@/utils/builtInSpecialDays';
import { syncCalendarEventReminderNotifications } from '@/utils/calendar/notificationSync';
import {
  backupSnapshotToAppMeta,
  buildSyncDecisionEntries,
  fetchLegacyAppDataSnapshot,
  fetchModularCloudSnapshot,
  hasSnapshotData,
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
  removeStorageItem,
  setStorageItem,
  subscribeToStorageChanges,
} from '@/utils/storage';

const ACTIVE_USER_ID_KEY = '@Auth:activeUserId';
const GUEST_MODE_KEY = '@Auth:guestMode';
const PENDING_SYNC_KEYS_KEY = '@Sync:pendingKeys';
const LAST_SYNC_AT_KEY = '@Sync:lastSuccessfulAt';
const HOME_USER_NAME_KEY = '@HomeScreen:userName';
const SPECIAL_EVENTS_KEY = '@TakvimScreen:specialEvents';
const AUTO_SYNC_DEBOUNCE_MS = 900;
const PERIODIC_SYNC_INTERVAL_MS = 5 * 60 * 1000;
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
  syncNow: () => Promise<void>;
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

async function replaceLocalSnapshot(snapshot: StorageSnapshot): Promise<void> {
  const keysToRemove = SYNC_STORAGE_KEYS.filter((key) => !(key in snapshot));
  const pairs = Object.entries(snapshot).filter(([, value]) => typeof value === 'string') as [string, string][];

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

async function markPendingSyncKey(key: string) {
  const nextKeys = await readPendingSyncKeys();
  nextKeys.add(key);
  await writePendingSyncKeys(nextKeys);
}

async function clearPendingSyncKeys(keys?: Iterable<string>) {
  if (!keys) {
    await removeStorageItem(PENDING_SYNC_KEYS_KEY);
    return;
  }
  const nextKeys = await readPendingSyncKeys();
  Array.from(keys).forEach((key) => nextKeys.delete(key));
  await writePendingSyncKeys(nextKeys);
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

async function uploadLocalToCloud(
  userId: string,
  options?: {
    cloudSnapshot?: StorageSnapshot;
    reason?: string;
    allowEmpty?: boolean;
    force?: boolean;
  },
): Promise<boolean> {
  const localSnapshot = await readLocalSnapshot();
  const cloudSnapshot = options?.cloudSnapshot ?? (await fetchModularCloudSnapshot(userId));
  const pendingKeys = await readPendingSyncKeys();
  const hasLocal = hasSnapshotData(localSnapshot);
  const hasCloud = hasSnapshotData(cloudSnapshot);

  if (!options?.force && pendingKeys.size === 0) {
    return false;
  }

  if (!hasLocal && hasCloud && !options?.allowEmpty && !options?.force) {
    if (pendingKeys.size) await clearPendingSyncKeys(pendingKeys);
    return false;
  }

  if (!hasLocal && !hasCloud && !options?.allowEmpty && !options?.force) {
    if (pendingKeys.size) await clearPendingSyncKeys(pendingKeys);
    return false;
  }

  if (hasCloud && snapshotsEqual(localSnapshot, cloudSnapshot)) {
    if (pendingKeys.size) await clearPendingSyncKeys(pendingKeys);
    return false;
  }

  if (hasCloud && !snapshotsEqual(localSnapshot, cloudSnapshot)) {
    try {
      await backupSnapshotToAppMeta(userId, cloudSnapshot, options?.reason || 'pre-upload');
    } catch (error) {
      console.warn('Cloud snapshot backup skipped after a write error.', error);
    }
  }

  await uploadSnapshotToCollections(userId, localSnapshot, cloudSnapshot);
  if (pendingKeys.size) {
    await clearPendingSyncKeys(pendingKeys);
  }

  return true;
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
  const syncInFlightRef = useRef(false);
  const userRef = useRef<User | null>(null);
  const suppressAutoSyncRef = useRef(false);
  const wasOfflineRef = useRef(false);
  const autoSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    }, CALENDAR_NOTIFICATION_REFRESH_DEBOUNCE_MS);
  }, [clearCalendarNotificationRefresh]);

  const runManagedSync = useCallback(async (
    userId: string,
    options?: {
      cloudSnapshot?: StorageSnapshot;
      reason?: string;
      allowEmpty?: boolean;
      force?: boolean;
    },
  ) => {
    if (syncInFlightRef.current) return false;
    syncInFlightRef.current = true;
    setIsSyncing(true);
    try {
      const result = await uploadLocalToCloud(userId, options);
      await refreshSyncStatus();
      return result;
    } catch (error) {
      console.error('Managed sync failed.', error);
      await refreshSyncStatus(error);
      return false;
    } finally {
      syncInFlightRef.current = false;
      setIsSyncing(false);
    }
  }, [refreshSyncStatus]);

  const scheduleManagedSync = useCallback((reason: string) => {
    if (suppressAutoSyncRef.current) return;
    const activeUser = userRef.current;
    if (!activeUser) return;

    clearScheduledSync();
    autoSyncTimeoutRef.current = setTimeout(() => {
      autoSyncTimeoutRef.current = null;
      void runManagedSync(activeUser.uid, { reason });
    }, AUTO_SYNC_DEBOUNCE_MS);
  }, [clearScheduledSync, runManagedSync]);

  const hydrateLocalFromCloudIfNeeded = useCallback(async (userId: string) => {
    setIsSyncing(true);
    suppressAutoSyncRef.current = true;
    try {
      const [previousUserId, guestModeFlag, localSnapshot, pendingKeys] = await Promise.all([
        getStorageItem(ACTIVE_USER_ID_KEY),
        getStorageItem(GUEST_MODE_KEY),
        readLocalSnapshot(),
        readPendingSyncKeys(),
      ]);

      const isUserChanged = previousUserId !== userId;
      const shouldKeepLocalOnFirstSignIn = previousUserId === null && guestModeFlag === 'true';
      let resolvedLocalSnapshot = localSnapshot;
      let hasLocal = hasSnapshotData(resolvedLocalSnapshot);

      if (isUserChanged && !shouldKeepLocalOnFirstSignIn) {
        await clearLocalSyncKeys();
        await clearPendingSyncKeys();
        resolvedLocalSnapshot = {};
        hasLocal = false;
      }

      let cloudSnapshot = await fetchModularCloudSnapshot(userId);
      if (!hasSnapshotData(cloudSnapshot)) {
        const legacySnapshot = await fetchLegacyAppDataSnapshot(userId);
        if (hasSnapshotData(legacySnapshot)) {
          await migrateLegacySnapshotToCollections(userId, legacySnapshot);
          cloudSnapshot = await fetchModularCloudSnapshot(userId);
        }
      }

      const hasCloud = hasSnapshotData(cloudSnapshot);

      if (hasCloud) {
        if (shouldKeepLocalOnFirstSignIn || !isUserChanged) {
          const resolvedSnapshot = buildResolvedSnapshot(
            cloudSnapshot,
            resolvedLocalSnapshot,
            pendingKeys,
            shouldKeepLocalOnFirstSignIn ? 'merge-pending' : 'local-pending',
          );
          if (hasLocal && !snapshotsEqual(resolvedLocalSnapshot, resolvedSnapshot)) {
            try {
              await backupSnapshotToAppMeta(userId, resolvedLocalSnapshot, 'pre-cloud-hydration-local');
            } catch (error) {
              console.error('Local recovery backup could not be created before cloud hydration.', error);
              throw error;
            }
          }
          await replaceLocalSnapshot(resolvedSnapshot);

          if (pendingKeys.size > 0 || (shouldKeepLocalOnFirstSignIn && hasLocal && !snapshotsEqual(resolvedSnapshot, cloudSnapshot))) {
            await runManagedSync(userId, {
              cloudSnapshot,
              reason: shouldKeepLocalOnFirstSignIn ? 'merge-guest-local-with-cloud' : 'merge-local-with-cloud',
              force: shouldKeepLocalOnFirstSignIn && hasLocal,
            });
          }
        } else {
          await replaceLocalSnapshot(cloudSnapshot);
          if (pendingKeys.size) {
            await clearPendingSyncKeys(pendingKeys);
          }
        }
      } else if (hasLocal) {
        await runManagedSync(userId, {
          cloudSnapshot,
          reason: shouldKeepLocalOnFirstSignIn ? 'seed-from-guest-local' : 'initial-seed',
          force: true,
        });
      } else if (pendingKeys.size) {
        await clearPendingSyncKeys(pendingKeys);
      }

      await setStorageItem(ACTIVE_USER_ID_KEY, userId);
      await refreshSyncStatus();
      scheduleCalendarNotificationRefresh();
    } finally {
      suppressAutoSyncRef.current = false;
      setIsSyncing(false);
    }
  }, [refreshSyncStatus, runManagedSync, scheduleCalendarNotificationRefresh]);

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
      if (key === '@TakvimScreen:customEvents') {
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
      void (async () => {
        setUser(null);
        await clearLocalSyncKeys();
        await clearPendingSyncKeys();
        await removeStorageItem(ACTIVE_USER_ID_KEY);
        setIsGuest(true);
        setLoading(false);
      })();
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setLoading(true);
      try {
        if (!currentUser) {
          setUser(null);
          const guestModeFlag = await getStorageItem(GUEST_MODE_KEY);
          const inGuestMode = guestModeFlag === 'true';
          setIsGuest(inGuestMode);
          if (!inGuestMode) {
            await clearLocalSyncKeys();
            await clearPendingSyncKeys();
            await removeStorageItem(ACTIVE_USER_ID_KEY);
          }
          return;
        }

        setUser(currentUser);
        setIsGuest(false);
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
        clearScheduledSync();
        hydrateLocalFromCloudIfNeeded(user.uid).catch((error) => {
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

  useEffect(() => {
    if (!user) return;

    const intervalId = setInterval(() => {
      if (!isOnline || AppState.currentState !== 'active' || suppressAutoSyncRef.current) return;
      void hydrateLocalFromCloudIfNeeded(user.uid).catch((error) => {
        console.error('Periyodik senkron hatası:', error);
      });
    }, PERIODIC_SYNC_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [hydrateLocalFromCloudIfNeeded, isOnline, user]);

  const continueAsGuest = useCallback(async () => {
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
    setLoading(true);
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (error) {
      setLoading(false);
      Alert.alert('Giriş Yapılamadı', getFirebaseAuthErrorMessage('login', error));
      throw error;
    }
  }, []);

  const forgotPassword = useCallback(async (email: string) => {
    if (!firebaseReady) {
      Alert.alert('Şifre Sıfırlama Başarısız', 'Firebase yapılandırması eksik veya başlatılamadı.');
      return;
    }
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (error) {
      Alert.alert('Şifre Sıfırlama Hatası', getFirebaseAuthErrorMessage('forgotPassword', error));
      throw error;
    } finally {
      setLoading(false);
    }
  }, []);

  const register = useCallback(async (email: string, password: string, userName?: string) => {
    if (!firebaseReady) {
      Alert.alert('Kayıt Oluşturulamadı', 'Firebase yapılandırması eksik veya başlatılamadı.');
      return;
    }
    setLoading(true);
    try {
      const normalizedName = normalizeProfileName(userName || '');
      const defaultSpecialEventsValue = JSON.stringify(buildDefaultManagedSpecialEvents());
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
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
      setLoading(false);
      Alert.alert('Kayıt Oluşturulamadı', getFirebaseAuthErrorMessage('register', error));
      throw error;
    }
  }, [refreshSyncStatus]);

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

    setLoading(true);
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
    } finally {
      setLoading(false);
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
    await multiRemoveStorageItems([ACTIVE_USER_ID_KEY, GUEST_MODE_KEY]);
    setIsGuest(false);
    if (firebaseEnabled) {
      await signOut(auth);
    }
    router.replace('/auth/login');
  }, [clearScheduledSync, isGuest, runManagedSync]);

  const changePassword = useCallback(async () => {
    if (!firebaseReady || !auth.currentUser?.email) {
      Alert.alert('Şifre Değiştirilemedi', 'Şifre değiştirmek için oturum açık bir hesap gerekli.');
      return;
    }
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, auth.currentUser.email);
      Alert.alert('Bağlantı Gönderildi', 'Şifre değiştirme bağlantısı e-posta adresine gönderildi.');
    } catch (error) {
      Alert.alert('Şifre Değiştirilemedi', getFirebaseAuthErrorMessage('forgotPassword', error));
      throw error;
    } finally {
      setLoading(false);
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

  const value = useMemo<AuthContextType>(
    () => ({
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
      syncNow,
    }),
    [user, isGuest, loading, isSyncing, lastSyncAt, pendingSyncCount, syncError, isOnline, getSyncCenterSnapshot, continueAsGuest, login, forgotPassword, register, updateProfileName, changePassword, logout, syncNow],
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
