import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';

import { firestoreDB } from '@/firebaseConfig';
import { SYNC_STORAGE_KEYS, type SyncStorageKey } from '@/constants/syncStorageKeys';

export type StorageSnapshot = Record<string, string>;
export type FirestoreReadableValue = null | string | number | boolean | FirestoreReadableValue[] | { [key: string]: FirestoreReadableValue };

type CloudSyncDescriptor = {
  key: SyncStorageKey;
  collectionId: string;
  docId: string;
};

const CLOUD_SYNC_DESCRIPTORS: CloudSyncDescriptor[] = [
  { key: '@Archive:items', collectionId: 'archive', docId: 'items' },
  { key: '@HomeScreen:goal', collectionId: 'home', docId: 'goal' },
  { key: '@HomeScreen:weeklyChecklist', collectionId: 'home', docId: 'weeklyChecklist' },
  { key: '@HomeScreen:countdownsArray', collectionId: 'home', docId: 'countdowns' },
  { key: '@HomeScreen:draft', collectionId: 'home', docId: 'draft' },
  { key: '@HomeScreen:weatherCity', collectionId: 'home', docId: 'weatherCity' },
  { key: '@HomeScreen:weatherDistrict', collectionId: 'home', docId: 'weatherDistrict' },
  { key: '@HomeScreen:weatherNeighborhood', collectionId: 'home', docId: 'weatherNeighborhood' },
  { key: '@TakvimScreen:customEvents', collectionId: 'calendar', docId: 'customEvents' },
  { key: '@TakvimScreen:fixedAnnualEvents', collectionId: 'calendar', docId: 'fixedAnnualEvents' },
  { key: '@TakvimScreen:draft', collectionId: 'calendar', docId: 'draft' },
  { key: '@Settings:birthday', collectionId: 'settings', docId: 'birthday' },
  { key: '@Settings:language', collectionId: 'settings', docId: 'language' },
  { key: '@CeviriScreen:learnedWords', collectionId: 'translation', docId: 'learnedWords' },
  { key: '@CeviriScreen:recentSearches', collectionId: 'translation', docId: 'recentSearches' },
  { key: '@AhmetGPT:chats', collectionId: 'chat', docId: 'sessions' },
  { key: '@AhmetGPT:currentChatId', collectionId: 'chat', docId: 'currentSession' },
  { key: '@TtsScreen:text', collectionId: 'tts', docId: 'text' },
  { key: '@TtsScreen:settings', collectionId: 'tts', docId: 'settings' },
  { key: '@AhmetApp:notesArray', collectionId: 'notes', docId: 'items' },
  { key: '@AhmetApp:notesTrash', collectionId: 'notes', docId: 'trash' },
  { key: '@AhmetApp:notesDraft', collectionId: 'notes', docId: 'draft' },
  { key: '@Kitaplik:books', collectionId: 'library', docId: 'books' },
  { key: '@Kitaplik:draft', collectionId: 'library', docId: 'draft' },
  { key: '@OrtalamaApp:vizeYuzde', collectionId: 'average', docId: 'vizeYuzde' },
  { key: '@OrtalamaApp:finalYuzde', collectionId: 'average', docId: 'finalYuzde' },
  { key: '@OrtalamaApp:passingAverage', collectionId: 'average', docId: 'passingAverage' },
  { key: '@OrtalamaApp:minFinalGrade', collectionId: 'average', docId: 'minFinalGrade' },
  { key: '@MetinAnaliz:text', collectionId: 'analysis', docId: 'text' },
  { key: '@Cekilis:state', collectionId: 'draw', docId: 'state' },
  { key: '@Sinema:list', collectionId: 'cinema', docId: 'items' },
  { key: '@Sinema:draft', collectionId: 'cinema', docId: 'draft' },
  { key: '@Finance:krediKartiAsgariDraft', collectionId: 'finance', docId: 'creditCardMinimumDraft' },
  { key: '@Finance:krediKartiGecikmeDraft', collectionId: 'finance', docId: 'creditCardDelayDraft' },
  { key: '@Finance:taksitliNakitAvansDraft', collectionId: 'finance', docId: 'cashAdvanceDraft' },
];

const DESCRIPTOR_BY_KEY = new Map<SyncStorageKey, CloudSyncDescriptor>(CLOUD_SYNC_DESCRIPTORS.map((descriptor) => [descriptor.key, descriptor]));
const DESCRIPTOR_BY_PATH = new Map<string, CloudSyncDescriptor>(CLOUD_SYNC_DESCRIPTORS.map((descriptor) => [`${descriptor.collectionId}/${descriptor.docId}`, descriptor]));
const UNIQUE_COLLECTION_IDS = [...new Set(CLOUD_SYNC_DESCRIPTORS.map((descriptor) => descriptor.collectionId))];
const SNAPSHOT_HISTORY_RETENTION_COUNT = 20;
const BACKUP_SCHEMA_VERSION = 3;
const MAX_BACKUP_DOCUMENT_BYTES = 750000;

export const hasSnapshotData = (snapshot: StorageSnapshot) => Object.keys(snapshot).length > 0;

export const parseReadableValue = (value: string): FirestoreReadableValue => {
  try {
    return JSON.parse(value) as FirestoreReadableValue;
  } catch {
    return value;
  }
};

export const buildStructuredSnapshot = (snapshot: StorageSnapshot) => {
  const sections: Record<string, Record<string, FirestoreReadableValue>> = {};

  Object.entries(snapshot).forEach(([key, value]) => {
    const normalized = key.startsWith('@') ? key.slice(1) : key;
    const [sectionName, ...rest] = normalized.split(':');
    const itemName = rest.join(':') || 'value';
    const sectionKey = sectionName || 'misc';

    if (!sections[sectionKey]) {
      sections[sectionKey] = {};
    }

    sections[sectionKey][itemName] = parseReadableValue(value);
  });

  return sections;
};

export const snapshotsEqual = (left: StorageSnapshot, right: StorageSnapshot) => {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => right[key] === left[key]);
};

const getSnapshotApproxBytes = (snapshot: StorageSnapshot) => {
  const serialized = JSON.stringify(snapshot);
  return typeof Buffer !== 'undefined' ? Buffer.byteLength(serialized, 'utf8') : serialized.length;
};

const buildSnapshotHistoryPayload = (snapshot: StorageSnapshot, reason: string) => {
  const keys = Object.keys(snapshot).sort((left, right) => left.localeCompare(right, 'tr'));
  const sectionCounts = keys.reduce<Record<string, number>>((acc, key) => {
    const normalized = key.startsWith('@') ? key.slice(1) : key;
    const [sectionName] = normalized.split(':');
    const sectionKey = sectionName || 'misc';
    acc[sectionKey] = (acc[sectionKey] || 0) + 1;
    return acc;
  }, {});

  return {
    reason,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    keyCount: keys.length,
    keys,
    sectionCounts,
    approxBytes: getSnapshotApproxBytes(snapshot),
    updatedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  };
};

const buildSnapshotBackupPayload = (snapshot: StorageSnapshot, reason: string) => {
  const historyPayload = buildSnapshotHistoryPayload(snapshot, reason);

  if (historyPayload.approxBytes > MAX_BACKUP_DOCUMENT_BYTES) {
    return {
      ...historyPayload,
      truncated: true,
      truncatedReason: 'approx-size-limit',
      sampleKeys: historyPayload.keys.slice(0, 25),
    };
  }

  return {
    data: snapshot,
    structuredData: buildStructuredSnapshot(snapshot),
    updatedAt: serverTimestamp(),
    reason,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    approxBytes: historyPayload.approxBytes,
    keyCount: historyPayload.keyCount,
    sectionCounts: historyPayload.sectionCounts,
    truncated: false,
  };
};

export const fetchLegacyAppDataSnapshot = async (uid: string): Promise<StorageSnapshot> => {
  if (!firestoreDB) return {};
  const ref = doc(firestoreDB, 'users', uid, 'appData', 'main');
  const snap = await getDoc(ref);
  if (!snap.exists()) return {};
  const data = snap.data()?.data;
  if (!data || typeof data !== 'object') return {};
  return Object.entries(data).reduce<StorageSnapshot>((acc, [key, value]) => {
    if (typeof value === 'string') acc[key] = value;
    return acc;
  }, {});
};

export const fetchModularCloudSnapshot = async (uid: string): Promise<StorageSnapshot> => {
  if (!firestoreDB) return {};
  const snapshot: StorageSnapshot = {};
  const collections = await Promise.all(
    UNIQUE_COLLECTION_IDS.map(async (collectionId) => {
      const docsSnapshot = await getDocs(collection(firestoreDB, 'users', uid, collectionId));
      return { collectionId, docsSnapshot };
    })
  );

  collections.forEach(({ collectionId, docsSnapshot }) => {
    docsSnapshot.forEach((docSnap) => {
      const descriptor = DESCRIPTOR_BY_PATH.get(`${collectionId}/${docSnap.id}`);
      const value = docSnap.data()?.value;
      if (!descriptor || typeof value !== 'string') return;
      snapshot[descriptor.key] = value;
    });
  });

  return snapshot;
};

export const backupSnapshotToAppMeta = async (uid: string, snapshot: StorageSnapshot, reason: string) => {
  if (!firestoreDB || !hasSnapshotData(snapshot)) return;
  const payload = buildSnapshotBackupPayload(snapshot, reason);
  const batch = writeBatch(firestoreDB);
  batch.set(doc(firestoreDB, 'users', uid, 'appMeta', 'snapshotBackup'), payload);
  batch.set(
    doc(collection(firestoreDB, 'users', uid, 'appMeta', 'snapshotBackup', 'snapshotHistory')),
    buildSnapshotHistoryPayload(snapshot, reason)
  );
  await batch.commit();

  const historyRef = collection(firestoreDB, 'users', uid, 'appMeta', 'snapshotBackup', 'snapshotHistory');
  const historySnapshot = await getDocs(query(historyRef, orderBy('createdAt', 'desc')));
  const staleDocs = historySnapshot.docs.slice(SNAPSHOT_HISTORY_RETENTION_COUNT);
  if (!staleDocs.length) return;

  const cleanupBatch = writeBatch(firestoreDB);
  staleDocs.forEach((docSnap) => cleanupBatch.delete(docSnap.ref));
  await cleanupBatch.commit();
};

export const markMigrationCompleted = async (uid: string, migratedKeys: string[]) => {
  if (!firestoreDB) return;
  await setDoc(
    doc(firestoreDB, 'users', uid, 'appMeta', 'migrationStatus'),
    {
      migratedAt: serverTimestamp(),
      migratedKeys,
      schemaVersion: BACKUP_SCHEMA_VERSION,
    },
    { merge: true }
  );
};

export const uploadSnapshotToCollections = async (
  uid: string,
  nextSnapshot: StorageSnapshot,
  previousSnapshot: StorageSnapshot
) => {
  if (!firestoreDB) return { uploaded: false };
  const batch = writeBatch(firestoreDB);
  let hasChanges = false;

  for (const key of SYNC_STORAGE_KEYS) {
    const descriptor = DESCRIPTOR_BY_KEY.get(key);
    if (!descriptor) continue;
    const nextValue = nextSnapshot[key];
    const previousValue = previousSnapshot[key];
    if (nextValue === previousValue) continue;
    const targetDoc = doc(firestoreDB, 'users', uid, descriptor.collectionId, descriptor.docId);
    hasChanges = true;
    if (typeof nextValue === 'string') {
      batch.set(
        targetDoc,
        {
          key,
          value: nextValue,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } else {
      batch.delete(targetDoc);
    }
  }

  if (!hasChanges) return { uploaded: false };
  await batch.commit();
  return { uploaded: true };
};

export const migrateLegacySnapshotToCollections = async (uid: string, legacySnapshot: StorageSnapshot) => {
  if (!firestoreDB || !hasSnapshotData(legacySnapshot)) return { migrated: false };
  const batch = writeBatch(firestoreDB);
  let migratedKeys = 0;

  for (const key of SYNC_STORAGE_KEYS) {
    const descriptor = DESCRIPTOR_BY_KEY.get(key);
    const value = legacySnapshot[key];
    if (!descriptor || typeof value !== 'string') continue;
    batch.set(
      doc(firestoreDB, 'users', uid, descriptor.collectionId, descriptor.docId),
      {
        key,
        value,
        migratedFrom: 'appData/main',
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    migratedKeys += 1;
  }

  if (!migratedKeys) return { migrated: false };
  await batch.commit();
  await backupSnapshotToAppMeta(uid, legacySnapshot, 'legacy-appData-migration');
  await markMigrationCompleted(uid, Object.keys(legacySnapshot));
  return { migrated: true, migratedKeys };
};

export const transactManagedJsonValue = async <T,>(
  uid: string,
  key: SyncStorageKey,
  fallback: T,
  updater: (currentValue: T) => T
): Promise<T> => {
  if (!firestoreDB) return updater(fallback);
  const descriptor = DESCRIPTOR_BY_KEY.get(key);
  if (!descriptor) return updater(fallback);

  const targetDoc = doc(firestoreDB, 'users', uid, descriptor.collectionId, descriptor.docId);

  return runTransaction(firestoreDB, async (transaction) => {
    const snap = await transaction.get(targetDoc);
    let currentValue = fallback;
    const rawValue = snap.data()?.value;

    if (typeof rawValue === 'string') {
      try {
        currentValue = JSON.parse(rawValue) as T;
      } catch {
        currentValue = fallback;
      }
    }

    const nextValue = updater(currentValue);
    transaction.set(
      targetDoc,
      {
        key,
        value: JSON.stringify(nextValue),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return nextValue;
  });
};
