import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';

import { SYNC_STORAGE_KEYS, type SyncStorageKey } from '@/constants/syncStorageKeys';
import { firestoreDB } from '@/firebaseConfig';
import { getStorageItem, multiGetStorageItems, multiRemoveStorageItems, multiSetStorageItems, setStorageItem } from '@/utils/storage';

export type StorageSnapshot = Record<string, string>;
export type FirestoreReadableValue = null | string | number | boolean | FirestoreReadableValue[] | { [key: string]: FirestoreReadableValue };
export type RestorableBackupSummary = {
  id: string;
  reason: string;
  createdAtLabel: string;
  keyCount: number;
  approxBytes: number;
  changedKeys: string[];
  counts: Record<string, number>;
  hasChecksum: boolean;
};
export type SnapshotChangeStatus = 'added' | 'removed' | 'changed' | 'unchanged';
export type SnapshotComparisonEntry = {
  key: string;
  label: string;
  status: SnapshotChangeStatus;
  currentCount: number | null;
  targetCount: number | null;
};
export type SnapshotComparison = {
  entries: SnapshotComparisonEntry[];
  addedCount: number;
  removedCount: number;
  changedCount: number;
  unchangedCount: number;
};
export type SyncDecisionEntry = {
  key: string;
  label: string;
  decision: 'device' | 'cloud' | 'same';
  detail: string;
  deviceCount: number | null;
  cloudCount: number | null;
};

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
  { key: '@HomeScreen:userName', collectionId: 'home', docId: 'userName' },
  { key: '@TakvimScreen:customEvents', collectionId: 'calendar', docId: 'customEvents' },
  { key: '@TakvimScreen:fixedAnnualEvents', collectionId: 'calendar', docId: 'fixedAnnualEvents' },
  { key: '@TakvimScreen:specialEvents', collectionId: 'calendar', docId: 'specialEvents' },
  { key: '@TakvimScreen:builtInSpecialOverrides', collectionId: 'calendar', docId: 'builtInSpecialOverrides' },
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
const RESTORABLE_BACKUP_RETENTION_COUNT = 30;
const KEY_VERSION_RETENTION_COUNT = 30;
const AUTO_BACKUP_MIN_INTERVAL_MS = 30 * 60 * 1000;
const KEY_VERSION_MIN_INTERVAL_MS = 10 * 60 * 1000;
const BACKUP_SCHEMA_VERSION = 4;
const MAX_FIRESTORE_VALUE_BYTES = 900 * 1024;
const KEY_DOC_ID_PREFIX = 'k_';
const AUTO_BACKUP_THROTTLE_KEY = '@Backup:lastAutomaticBackupAt';
const KEY_VERSION_THROTTLE_PREFIX = '@Backup:lastKeyVersionAt:';

const STORAGE_KEY_LABELS: Partial<Record<SyncStorageKey, string>> = {
  '@Archive:items': 'Arşiv',
  '@HomeScreen:goal': 'Ana hedef',
  '@HomeScreen:weeklyChecklist': 'Checklist',
  '@HomeScreen:countdownsArray': 'Sayaçlar',
  '@HomeScreen:draft': 'Ana sayfa taslağı',
  '@HomeScreen:weatherCity': 'Hava durumu şehri',
  '@HomeScreen:weatherDistrict': 'Hava durumu ilçesi',
  '@HomeScreen:weatherNeighborhood': 'Hava durumu mahallesi',
  '@HomeScreen:userName': 'Profil adı',
  '@TakvimScreen:customEvents': 'Takvim etkinlikleri',
  '@TakvimScreen:fixedAnnualEvents': 'Yıllık sabit tarihler',
  '@TakvimScreen:specialEvents': 'Özel gün ve haftalar',
  '@TakvimScreen:builtInSpecialOverrides': 'Özel gün tercihleri',
  '@TakvimScreen:draft': 'Takvim taslağı',
  '@Settings:birthday': 'Doğum günü ayarı',
  '@Settings:language': 'Dil ayarı',
  '@CeviriScreen:learnedWords': 'Öğrenilen kelimeler',
  '@CeviriScreen:recentSearches': 'Çeviri geçmişi',
  '@AhmetGPT:chats': 'Sohbetler',
  '@AhmetGPT:currentChatId': 'Aktif sohbet',
  '@TtsScreen:text': 'Metin okuma metni',
  '@TtsScreen:settings': 'Metin okuma ayarları',
  '@AhmetApp:notesArray': 'Notlar',
  '@AhmetApp:notesTrash': 'Not çöp kutusu',
  '@AhmetApp:notesDraft': 'Not taslağı',
  '@Kitaplik:books': 'Kitaplık',
  '@Kitaplik:draft': 'Kitaplık taslağı',
  '@OrtalamaApp:vizeYuzde': 'Vize yüzdesi',
  '@OrtalamaApp:finalYuzde': 'Final yüzdesi',
  '@OrtalamaApp:passingAverage': 'Geçme notu',
  '@OrtalamaApp:minFinalGrade': 'Minimum final notu',
  '@MetinAnaliz:text': 'Metin analizi',
  '@Cekilis:state': 'Çekilişler',
  '@Sinema:list': 'Sinema listesi',
  '@Sinema:draft': 'Sinema taslağı',
  '@Finance:krediKartiAsgariDraft': 'Asgari ödeme taslağı',
  '@Finance:krediKartiGecikmeDraft': 'Gecikme faizi taslağı',
  '@Finance:taksitliNakitAvansDraft': 'Nakit avans taslağı',
};

const keyToDocId = (key: string) => `${KEY_DOC_ID_PREFIX}${encodeURIComponent(key).replace(/\./g, '%2E')}`;

const docIdToKey = (docId: string) => {
  const value = docId.startsWith(KEY_DOC_ID_PREFIX) ? docId.slice(KEY_DOC_ID_PREFIX.length) : docId;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const createBackupId = () => {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  return `${stamp}-${Math.random().toString(36).slice(2, 8)}`;
};

const readLocalTimestamp = async (key: string) => {
  const value = Number((await getStorageItem(key as never)) || 0);
  return Number.isFinite(value) ? value : 0;
};

const writeLocalTimestamp = async (key: string, value: number) => {
  await setStorageItem(key as never, String(value));
};

const shouldCreateAutomaticBackup = async (reason: string) => {
  const protectedReason = reason.includes('manual') || reason.includes('restore') || reason.includes('migration');
  if (protectedReason) return true;
  const now = Date.now();
  const lastBackupAt = await readLocalTimestamp(AUTO_BACKUP_THROTTLE_KEY);
  if (now - lastBackupAt < AUTO_BACKUP_MIN_INTERVAL_MS) return false;
  await writeLocalTimestamp(AUTO_BACKUP_THROTTLE_KEY, now);
  return true;
};

const shouldCreateKeyVersion = async (key: SyncStorageKey) => {
  const now = Date.now();
  const throttleKey = `${KEY_VERSION_THROTTLE_PREFIX}${key}`;
  const lastVersionAt = await readLocalTimestamp(throttleKey);
  if (now - lastVersionAt < KEY_VERSION_MIN_INTERVAL_MS) return false;
  await writeLocalTimestamp(throttleKey, now);
  return true;
};

export const hasSnapshotData = (snapshot: StorageSnapshot) => Object.keys(snapshot).length > 0;

const getUtf8ByteLength = (value: string) => {
  let bytes = 0;
  for (const character of value) {
    const codePoint = character.codePointAt(0) || 0;
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
  }
  return bytes;
};

export const getSnapshotChecksum = (snapshot: StorageSnapshot) => {
  let hash = 0x811c9dc5;
  const input = Object.keys(snapshot)
    .sort((left, right) => left.localeCompare(right))
    .map((key) => `${key}\u0000${snapshot[key]}\u0000`)
    .join('');
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv1a32:${hash.toString(16).padStart(8, '0')}`;
};

export const validateStorageSnapshot = (snapshot: StorageSnapshot) => {
  const knownKeys = new Set<string>(SYNC_STORAGE_KEYS);
  for (const [key, value] of Object.entries(snapshot)) {
    if (!knownKeys.has(key)) throw new Error(`Yedekte desteklenmeyen bir bölüm var: ${key}`);
    if (typeof value !== 'string') throw new Error(`Yedek bölümü metin biçiminde değil: ${key}`);
    const valueBytes = getUtf8ByteLength(value);
    if (valueBytes > MAX_FIRESTORE_VALUE_BYTES) {
      throw new Error(`${key} bölümü Firestore belge sınırına çok yakın (${Math.ceil(valueBytes / 1024)} KB). Kayıt güvenlik için durduruldu.`);
    }
  }
  return snapshot;
};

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

    if (!sections[sectionKey]) sections[sectionKey] = {};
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

export const getStorageKeyLabel = (key: string) =>
  STORAGE_KEY_LABELS[key as SyncStorageKey] || key.replace(/^@/, '').replace(':', ' / ');

export const getStorageValueCount = (value?: string): number | null => {
  if (typeof value !== 'string') return 0;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) return parsed.length;
    if (parsed && typeof parsed === 'object') return Object.keys(parsed as Record<string, unknown>).length;
  } catch {
    // Plain text settings are represented without an item count.
  }
  return null;
};

export const compareStorageSnapshots = (
  currentSnapshot: StorageSnapshot,
  targetSnapshot: StorageSnapshot,
): SnapshotComparison => {
  const keys = [...new Set([...SYNC_STORAGE_KEYS, ...Object.keys(currentSnapshot), ...Object.keys(targetSnapshot)])];
  const entries = keys.map<SnapshotComparisonEntry>((key) => {
    const currentValue = currentSnapshot[key];
    const targetValue = targetSnapshot[key];
    let status: SnapshotChangeStatus = 'unchanged';
    if (typeof currentValue !== 'string' && typeof targetValue === 'string') status = 'added';
    else if (typeof currentValue === 'string' && typeof targetValue !== 'string') status = 'removed';
    else if (currentValue !== targetValue) status = 'changed';
    return {
      key,
      label: getStorageKeyLabel(key),
      status,
      currentCount: getStorageValueCount(currentValue),
      targetCount: getStorageValueCount(targetValue),
    };
  });

  return {
    entries,
    addedCount: entries.filter((entry) => entry.status === 'added').length,
    removedCount: entries.filter((entry) => entry.status === 'removed').length,
    changedCount: entries.filter((entry) => entry.status === 'changed').length,
    unchangedCount: entries.filter((entry) => entry.status === 'unchanged').length,
  };
};

export const buildSyncDecisionEntries = (
  deviceSnapshot: StorageSnapshot,
  cloudSnapshot: StorageSnapshot,
  pendingKeys: ReadonlySet<string>,
): SyncDecisionEntry[] => {
  const entries: SyncDecisionEntry[] = [];
  for (const key of SYNC_STORAGE_KEYS) {
    const deviceValue = deviceSnapshot[key];
    const cloudValue = cloudSnapshot[key];
    if (typeof deviceValue !== 'string' && typeof cloudValue !== 'string') continue;

    if (deviceValue === cloudValue) {
      entries.push({
        key,
        label: getStorageKeyLabel(key),
        decision: 'same',
        detail: 'Cihaz ve bulut aynı.',
        deviceCount: getStorageValueCount(deviceValue),
        cloudCount: getStorageValueCount(cloudValue),
      });
      continue;
    }

    if (pendingKeys.has(key)) {
      entries.push({
        key,
        label: getStorageKeyLabel(key),
        decision: 'device',
        detail: typeof deviceValue === 'string'
          ? 'Cihazdaki bekleyen değişiklik korunacak ve buluta gönderilecek.'
          : 'Cihazdaki silme işlemi korunacak ve buluta uygulanacak.',
        deviceCount: getStorageValueCount(deviceValue),
        cloudCount: getStorageValueCount(cloudValue),
      });
      continue;
    }

    entries.push({
      key,
      label: getStorageKeyLabel(key),
      decision: 'cloud',
      detail: typeof cloudValue === 'string'
        ? 'Bekleyen yerel değişiklik olmadığı için buluttaki kayıt korunacak.'
        : 'Bulutta kayıt olmadığı için cihazdaki eski kopya kaldırılacak.',
      deviceCount: getStorageValueCount(deviceValue),
      cloudCount: getStorageValueCount(cloudValue),
    });
  }
  return entries;
};

const getSnapshotApproxBytes = (snapshot: StorageSnapshot) => JSON.stringify(snapshot).length;

const getSnapshotCounts = (snapshot: StorageSnapshot) =>
  Object.entries(snapshot).reduce<Record<string, number>>((acc, [key, value]) => {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) acc[key] = parsed.length;
    } catch {
      // String settings and drafts do not have item counts.
    }
    return acc;
  }, {});

const cleanupRestorableBackups = async (uid: string) => {
  if (!firestoreDB) return;
  const backupsSnapshot = await getDocs(query(collection(firestoreDB, 'users', uid, 'backups'), orderBy('createdAt', 'desc')));
  const staleBackups = backupsSnapshot.docs.slice(RESTORABLE_BACKUP_RETENTION_COUNT);

  for (const backupDoc of staleBackups) {
    const itemsSnapshot = await getDocs(collection(backupDoc.ref, 'items'));
    const batch = writeBatch(firestoreDB);
    itemsSnapshot.forEach((itemDoc) => batch.delete(itemDoc.ref));
    batch.delete(backupDoc.ref);
    await batch.commit();
  }
};

export const createRestorableBackup = async (
  uid: string,
  snapshot: StorageSnapshot,
  reason: string,
  changedKeys: string[] = Object.keys(snapshot),
) => {
  if (!firestoreDB || !hasSnapshotData(snapshot)) return null;
  validateStorageSnapshot(snapshot);
  const backupId = createBackupId();
  const backupRef = doc(firestoreDB, 'users', uid, 'backups', backupId);
  const keys = Object.keys(snapshot).sort((left, right) => left.localeCompare(right, 'tr'));
  const batch = writeBatch(firestoreDB);

  batch.set(backupRef, {
    reason,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    keyCount: keys.length,
    keys,
    changedKeys: [...new Set(changedKeys)].sort((left, right) => left.localeCompare(right, 'tr')),
    counts: getSnapshotCounts(snapshot),
    approxBytes: getSnapshotApproxBytes(snapshot),
    checksum: getSnapshotChecksum(snapshot),
    createdAt: serverTimestamp(),
  });

  keys.forEach((key) => {
    batch.set(doc(backupRef, 'items', keyToDocId(key)), {
      key,
      value: snapshot[key],
      createdAt: serverTimestamp(),
    });
  });

  await batch.commit();
  void cleanupRestorableBackups(uid).catch((error) => console.warn('Backup cleanup skipped.', error));
  return backupId;
};

const cleanupKeyVersions = async (uid: string, key: SyncStorageKey) => {
  if (!firestoreDB) return;
  const versionsRef = collection(firestoreDB, 'users', uid, 'keyVersions', keyToDocId(key), 'versions');
  const versionsSnapshot = await getDocs(query(versionsRef, orderBy('createdAt', 'desc')));
  const staleVersions = versionsSnapshot.docs.slice(KEY_VERSION_RETENTION_COUNT);
  if (!staleVersions.length) return;
  const cleanupBatch = writeBatch(firestoreDB);
  staleVersions.forEach((docSnap) => cleanupBatch.delete(docSnap.ref));
  await cleanupBatch.commit();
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
    }),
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

export const createManagedLocalSnapshot = async (): Promise<StorageSnapshot> => {
  const entries = await multiGetStorageItems(SYNC_STORAGE_KEYS);
  return entries.reduce<StorageSnapshot>((acc, [key, value]) => {
    if (value !== null) acc[key] = value;
    return acc;
  }, {});
};

export const writeManagedLocalSnapshot = async (snapshot: StorageSnapshot) => {
  const pairs = Object.entries(snapshot).filter(([, value]) => typeof value === 'string') as [string, string][];
  if (pairs.length) {
    await multiSetStorageItems(pairs);
  }
};

export const clearManagedLocalSnapshot = async () => {
  await multiRemoveStorageItems(SYNC_STORAGE_KEYS);
};

export const fetchRestorableBackups = async (uid: string): Promise<RestorableBackupSummary[]> => {
  if (!firestoreDB) return [];
  const backupsSnapshot = await getDocs(query(collection(firestoreDB, 'users', uid, 'backups'), orderBy('createdAt', 'desc'), limit(40)));
  return backupsSnapshot.docs.map((docSnap) => {
    const data = docSnap.data();
    const createdAtValue = data.createdAt;
    const date =
      createdAtValue && typeof createdAtValue === 'object' && 'toDate' in createdAtValue && typeof createdAtValue.toDate === 'function'
        ? createdAtValue.toDate()
        : null;

    return {
      id: docSnap.id,
      reason: typeof data.reason === 'string' ? data.reason : 'backup',
      createdAtLabel: date ? date.toLocaleString('tr-TR') : docSnap.id,
      keyCount: typeof data.keyCount === 'number' ? data.keyCount : 0,
      approxBytes: typeof data.approxBytes === 'number' ? data.approxBytes : 0,
      changedKeys: Array.isArray(data.changedKeys) ? data.changedKeys.filter((key): key is string => typeof key === 'string') : [],
      counts: data.counts && typeof data.counts === 'object' ? data.counts as Record<string, number> : {},
      hasChecksum: typeof data.checksum === 'string' && data.checksum.length > 0,
    };
  });
};

export const fetchRestorableBackupSnapshot = async (uid: string, backupId: string): Promise<StorageSnapshot> => {
  if (!firestoreDB) return {};
  const backupRef = doc(firestoreDB, 'users', uid, 'backups', backupId);
  const [backupDoc, itemsSnapshot] = await Promise.all([
    getDoc(backupRef),
    getDocs(collection(backupRef, 'items')),
  ]);
  if (!backupDoc.exists()) throw new Error('Yedek üst bilgisi bulunamadı.');
  const metadata = backupDoc.data();
  const snapshot: StorageSnapshot = {};
  const seenKeys = new Set<string>();
  itemsSnapshot.forEach((itemDoc) => {
    const data = itemDoc.data();
    const key = typeof data.key === 'string' ? data.key : docIdToKey(itemDoc.id);
    if (seenKeys.has(key)) throw new Error(`Yedekte yinelenen bölüm var: ${key}`);
    seenKeys.add(key);
    if (typeof data.value !== 'string') throw new Error(`Yedek bölümü okunamadı: ${key}`);
    snapshot[key] = data.value;
  });
  const expectedKeyCount = typeof metadata.keyCount === 'number' ? metadata.keyCount : null;
  if (expectedKeyCount !== null && expectedKeyCount !== itemsSnapshot.size) {
    throw new Error(`Yedek eksik: ${expectedKeyCount} bölüm beklenirken ${itemsSnapshot.size} bölüm bulundu.`);
  }
  if (Array.isArray(metadata.keys)) {
    const expectedKeys = metadata.keys.filter((key): key is string => typeof key === 'string').sort();
    const actualKeys = Object.keys(snapshot).sort();
    if (expectedKeys.length !== actualKeys.length || expectedKeys.some((key, index) => key !== actualKeys[index])) {
      throw new Error('Yedek bölüm listesi bütünlük kontrolünden geçemedi.');
    }
  }
  validateStorageSnapshot(snapshot);
  if (typeof metadata.checksum === 'string' && metadata.checksum !== getSnapshotChecksum(snapshot)) {
    throw new Error('Yedek içerik bütünlüğü doğrulanamadı.');
  }
  return snapshot;
};

export const backupSnapshotToAppMeta = async (uid: string, snapshot: StorageSnapshot, reason: string) => {
  if (!firestoreDB || !hasSnapshotData(snapshot)) return;
  if (!(await shouldCreateAutomaticBackup(reason))) {
    await setDoc(
      doc(firestoreDB, 'users', uid, 'appMeta', 'backupStatus'),
      {
        latestSkippedReason: reason,
        skippedByThrottleAt: serverTimestamp(),
        schemaVersion: BACKUP_SCHEMA_VERSION,
      },
      { merge: true },
    );
    return;
  }
  const backupId = await createRestorableBackup(uid, snapshot, reason);
  await setDoc(
    doc(firestoreDB, 'users', uid, 'appMeta', 'backupStatus'),
    {
      latestBackupId: backupId,
      latestReason: reason,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      keyCount: Object.keys(snapshot).length,
      counts: getSnapshotCounts(snapshot),
      approxBytes: getSnapshotApproxBytes(snapshot),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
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
    { merge: true },
  );
};

export const uploadSnapshotToCollections = async (
  uid: string,
  nextSnapshot: StorageSnapshot,
  previousSnapshot: StorageSnapshot,
) => {
  if (!firestoreDB) return { uploaded: false };
  validateStorageSnapshot(nextSnapshot);
  const batch = writeBatch(firestoreDB);
  let hasChanges = false;
  const versionedKeys: SyncStorageKey[] = [];

  for (const key of SYNC_STORAGE_KEYS) {
    const descriptor = DESCRIPTOR_BY_KEY.get(key);
    if (!descriptor) continue;
    const nextValue = nextSnapshot[key];
    const previousValue = previousSnapshot[key];
    if (nextValue === previousValue) continue;
    const targetDoc = doc(firestoreDB, 'users', uid, descriptor.collectionId, descriptor.docId);
    hasChanges = true;

    if (typeof previousValue === 'string' && await shouldCreateKeyVersion(key)) {
      versionedKeys.push(key);
      batch.set(doc(collection(firestoreDB, 'users', uid, 'keyVersions', keyToDocId(key), 'versions')), {
        key,
        value: previousValue,
        reason: 'pre-upload',
        schemaVersion: BACKUP_SCHEMA_VERSION,
        approxBytes: getSnapshotApproxBytes({ [key]: previousValue }),
        counts: getSnapshotCounts({ [key]: previousValue }),
        createdAt: serverTimestamp(),
      });
    }

    if (typeof nextValue === 'string') {
      batch.set(
        targetDoc,
        {
          key,
          value: nextValue,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } else {
      batch.delete(targetDoc);
    }
  }

  if (!hasChanges) return { uploaded: false };
  await batch.commit();
  void Promise.all(versionedKeys.map((key) => cleanupKeyVersions(uid, key))).catch((error) => console.warn('Key version cleanup skipped.', error));
  return { uploaded: true };
};

export const restoreSnapshotToCloud = async (uid: string, snapshot: StorageSnapshot, reason = 'manual-restore') => {
  if (!firestoreDB || !hasSnapshotData(snapshot)) return { restored: false };
  validateStorageSnapshot(snapshot);
  const currentSnapshot = await fetchModularCloudSnapshot(uid);
  if (hasSnapshotData(currentSnapshot)) {
    await createRestorableBackup(uid, currentSnapshot, `${reason}-pre-restore`, Object.keys(snapshot));
  }
  await uploadSnapshotToCollections(uid, snapshot, currentSnapshot);
  return { restored: true };
};

export const transactManagedJsonValue = async <T,>(
  uid: string,
  key: SyncStorageKey,
  fallback: T,
  updater: (currentValue: T) => T,
): Promise<T> => {
  if (!firestoreDB) return updater(fallback);
  const descriptor = DESCRIPTOR_BY_KEY.get(key);
  if (!descriptor) return updater(fallback);

  const targetDoc = doc(firestoreDB, 'users', uid, descriptor.collectionId, descriptor.docId);

  const result = await runTransaction(firestoreDB, async (transaction) => {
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
    validateStorageSnapshot({ [key]: JSON.stringify(nextValue) });
    if (typeof rawValue === 'string') {
      transaction.set(doc(collection(firestoreDB, 'users', uid, 'keyVersions', keyToDocId(key), 'versions')), {
        key,
        value: rawValue,
        reason: 'transaction-pre-write',
        schemaVersion: BACKUP_SCHEMA_VERSION,
        approxBytes: getSnapshotApproxBytes({ [key]: rawValue }),
        counts: getSnapshotCounts({ [key]: rawValue }),
        createdAt: serverTimestamp(),
      });
    }
    transaction.set(
      targetDoc,
      {
        key,
        value: JSON.stringify(nextValue),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    return nextValue;
  });
  void cleanupKeyVersions(uid, key).catch((error) => console.warn('Key version cleanup skipped.', error));
  return result;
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
      { merge: true },
    );
    migratedKeys += 1;
  }

  if (!migratedKeys) return { migrated: false };
  await batch.commit();
  await backupSnapshotToAppMeta(uid, legacySnapshot, 'legacy-appData-migration');
  await markMigrationCompleted(uid, Object.keys(legacySnapshot));
  return { migrated: true, migratedKeys };
};
