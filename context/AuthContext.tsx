import { router } from 'expo-router';
import { createUserWithEmailAndPassword, onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, User } from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';

import { getFirebaseAuthErrorMessage } from '@/constants/firebaseAuthErrorMessages';
import { SYNC_STORAGE_KEYS } from '@/constants/syncStorageKeys';
import { auth, firebaseEnabled, firebaseReady, firestoreDB } from '@/firebaseConfig';
import { syncCalendarEventReminderNotifications } from '@/utils/calendar/notificationSync';
import {
  backupSnapshotToAppMeta,
  fetchLegacyAppDataSnapshot,
  fetchModularCloudSnapshot,
  hasSnapshotData,
  migrateLegacySnapshotToCollections,
  snapshotsEqual,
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
const AUTO_SYNC_DEBOUNCE_MS = 900;
const PERIODIC_SYNC_INTERVAL_MS = 20000;
const CALENDAR_NOTIFICATION_REFRESH_DEBOUNCE_MS = 1200;

interface AuthContextType {
  user: User | null;
  isGuest: boolean;
  loading: boolean;
  isSyncing: boolean;
  continueAsGuest: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  changePassword: () => Promise<void>;
  logout: () => Promise<void>;
  syncNow: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const isManagedSyncKey = (key: string): key is (typeof SYNC_STORAGE_KEYS)[number] =>
  SYNC_STORAGE_KEYS.includes(key as (typeof SYNC_STORAGE_KEYS)[number]);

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

function getParsedArrayLength(value?: string) {
  if (typeof value !== 'string') return null;
  const parsed = safeParseJson(value);
  return Array.isArray(parsed) ? parsed.length : null;
}

function resolveCloudHydrationValue(cloudValue?: string, localValue?: string) {
  if (typeof cloudValue !== 'string') return undefined;
  if (typeof localValue !== 'string' || cloudValue === localValue) return cloudValue;

  const cloudLength = getParsedArrayLength(cloudValue);
  const localLength = getParsedArrayLength(localValue);
  if (cloudLength === null || localLength === null) return cloudValue;

  return localLength > cloudLength ? mergeStorageValue(cloudValue, localValue) : cloudValue;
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

    const resolvedValue = resolveCloudHydrationValue(cloudValue, localValue);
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
  const syncInFlightRef = useRef(false);
  const userRef = useRef<User | null>(null);
  const suppressAutoSyncRef = useRef(false);
  const autoSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const calendarNotificationRefreshTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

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
      return await uploadLocalToCloud(userId, options);
    } catch (error) {
      console.error('Managed sync failed.', error);
      return false;
    } finally {
      syncInFlightRef.current = false;
      setIsSyncing(false);
    }
  }, []);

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
      const hasLocal = hasSnapshotData(localSnapshot);

      if (isUserChanged && !shouldKeepLocalOnFirstSignIn) {
        await clearLocalSyncKeys();
        await clearPendingSyncKeys();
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
            localSnapshot,
            pendingKeys,
            shouldKeepLocalOnFirstSignIn ? 'merge-pending' : 'local-pending',
          );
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
      scheduleCalendarNotificationRefresh();
    } finally {
      suppressAutoSyncRef.current = false;
      setIsSyncing(false);
    }
  }, [runManagedSync, scheduleCalendarNotificationRefresh]);

  const syncNow = useCallback(async () => {
    if (!auth.currentUser) return;
    await hydrateLocalFromCloudIfNeeded(auth.currentUser.uid);
    scheduleCalendarNotificationRefresh();
  }, [hydrateLocalFromCloudIfNeeded, scheduleCalendarNotificationRefresh]);

  useEffect(() => {
    const unsubscribe = subscribeToStorageChanges(({ key }) => {
      if (!isManagedSyncKey(key) || suppressAutoSyncRef.current) return;
      void markPendingSyncKey(key);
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
      if (suppressAutoSyncRef.current) return;
      void hydrateLocalFromCloudIfNeeded(user.uid);
    }, PERIODIC_SYNC_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [hydrateLocalFromCloudIfNeeded, user]);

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

  const register = useCallback(async (email: string, password: string) => {
    if (!firebaseReady) {
      Alert.alert('Kayıt Oluşturulamadı', 'Firebase yapılandırması eksik veya başlatılamadı.');
      return;
    }
    setLoading(true);
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      await setDoc(
        doc(firestoreDB, 'users', userCredential.user.uid),
        {
          email,
          createdAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      setLoading(false);
      Alert.alert('Kayıt Oluşturulamadı', getFirebaseAuthErrorMessage('register', error));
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
      try {
        if (firebaseEnabled) {
          clearScheduledSync();
          await runManagedSync(auth.currentUser.uid, { reason: 'logout-sync' });
        }
      } catch (error) {
        console.error('Çıkış öncesi yedekleme hatası:', error);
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

  const value = useMemo<AuthContextType>(
    () => ({
      user,
      isGuest,
      loading,
      isSyncing,
      continueAsGuest,
      login,
      forgotPassword,
      register,
      changePassword,
      logout,
      syncNow,
    }),
    [user, isGuest, loading, isSyncing, continueAsGuest, login, forgotPassword, register, changePassword, logout, syncNow],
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
