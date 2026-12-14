import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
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
import { getStorageItem, multiGetStorageItems, multiRemoveStorageItems, multiSetStorageItems, removeStorageItem, setStorageItem } from '@/utils/storage';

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
  { key: '@Finance:debtPlanner', collectionId: 'finance', docId: 'debtPlanner' },
  { key: '@Kitaplik:goal', collectionId: 'library', docId: 'goal' },
  { key: '@OrtalamaApp:agno', collectionId: 'average', docId: 'agno' },
  { key: '@TtsScreen:library', collectionId: 'tts', docId: 'library' },
  { key: '@Wallet:holdings', collectionId: 'finance', docId: 'wallet' },
  { key: '@Stocks:state', collectionId: 'finance', docId: 'stocks' },
  { key: '@Money:state', collectionId: 'money', docId: 'state' },
  { key: '@Habits:state', collectionId: 'habits', docId: 'state' },
  { key: '@Recipes:items', collectionId: 'recipes', docId: 'items' },
  { key: '@Shopping:lists', collectionId: 'shopping', docId: 'lists' },
  { key: '@Reminders:state', collectionId: 'reminders', docId: 'state' },
  { key: '@Travel:trips', collectionId: 'travel', docId: 'trips' },
  { key: '@Gifts:state', collectionId: 'gifts', docId: 'state' },
  { key: '@Games:list', collectionId: 'games', docId: 'list' },
  { key: '@Games:steamAccounts', collectionId: 'games', docId: 'steamAccounts' },
  { key: '@Settings:quickAccess', collectionId: 'settings', docId: 'quickAccess' },
];

const DESCRIPTOR_BY_KEY = new Map<SyncStorageKey, CloudSyncDescriptor>(CLOUD_SYNC_DESCRIPTORS.map((descriptor) => [descriptor.key, descriptor]));
const DESCRIPTOR_BY_PATH = new Map<string, CloudSyncDescriptor>(CLOUD_SYNC_DESCRIPTORS.map((descriptor) => [`${descriptor.collectionId}/${descriptor.docId}`, descriptor]));
const UNIQUE_COLLECTION_IDS = [...new Set(CLOUD_SYNC_DESCRIPTORS.map((descriptor) => descriptor.collectionId))];

/** Every Firestore location this app writes under users/{uid} (used by account deletion). */
export const getAccountDataLocations = () => ({
  collectionIds: [...UNIQUE_COLLECTION_IDS, 'appData', 'appMeta'],
  keyVersionDocIds: [...new Set<string>([...SYNC_STORAGE_KEYS, ...CLOUD_SYNC_DESCRIPTORS.map((descriptor) => descriptor.key)])].map((key) => keyToDocId(key)),
});
const RESTORABLE_BACKUP_RETENTION_COUNT = 30;
const PROTECTED_BACKUP_RETENTION_COUNT = 20;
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
  '@Finance:debtPlanner': 'Borç planlayıcı',
  '@Kitaplik:goal': 'Okuma hedefi',
  '@OrtalamaApp:agno': 'AGNO dersleri',
  '@TtsScreen:library': 'Kayıtlı okuma metinleri',
  '@Wallet:holdings': 'Altın & döviz cüzdanı',
  '@Stocks:state': 'Borsa: takip listesi ve portföy',
  '@Money:state': 'Bütçe, abonelik ve faturalar',
  '@Habits:state': 'Alışkanlıklar',
  '@Recipes:items': 'Tarifler',
  '@Shopping:lists': 'Alışveriş listeleri',
  '@Reminders:state': 'Su ve ilaç hatırlatıcıları',
  '@Travel:trips': 'Seyahatler',
  '@Gifts:state': 'Hediye fikirleri',
  '@Games:list': 'Oyunlar',
  '@Games:steamAccounts': 'Steam hesapları',
  '@Settings:quickAccess': 'Hızlı erişim',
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

const isProtectedBackupReason = (reason: string) =>
  reason.includes('manual') || reason.includes('restore') || reason.includes('migration');

export const isAutomaticBackupDue = async (reason: string) => {
  if (isProtectedBackupReason(reason)) return true;
  return Date.now() - (await readLocalTimestamp(AUTO_BACKUP_THROTTLE_KEY)) >= AUTO_BACKUP_MIN_INTERVAL_MS;
};

const shouldCreateAutomaticBackup = async (reason: string) => {
  if (isProtectedBackupReason(reason)) return true;
  if (!(await isAutomaticBackupDue(reason))) return false;
  await writeLocalTimestamp(AUTO_BACKUP_THROTTLE_KEY, Date.now());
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

export const SYNC_ABSENT_VALUE_HASH = 'absent';

// Fingerprint of a stored value, used to detect cloud changes made by another device.
export const hashStorageValue = (value?: string) =>
  typeof value === 'string' ? getSnapshotChecksum({ value }) : SYNC_ABSENT_VALUE_HASH;

const getMergeItemId = (item: unknown) => {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const record = item as Record<string, unknown>;
  const id = record.id;
  if (typeof id === 'string' || typeof id === 'number') return String(id);
  // Special days (@TakvimScreen:specialEvents) have no `id` but a stable `sourceId`, plus an
  // `updatedAt` that differs per device. Matching them by content duplicated the whole list on
  // every conflict, so they are matched by sourceId (prefixed so it never collides with an id).
  const sourceId = record.sourceId;
  return typeof sourceId === 'string' && sourceId ? `source:${sourceId}` : null;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Used when the same key changed on this device and in the cloud since the last sync.
// Lists are unioned (local version wins for the same id) so no item is silently dropped.
/** Items only present in the cloud copy (by id, or by content for items without an id). */
const getCloudOnlyItems = (cloudArray: unknown[], localArray: unknown[]) => {
  const localIds = new Set<string>();
  const localSerialized = new Set<string>();
  localArray.forEach((item) => {
    const id = getMergeItemId(item);
    if (id !== null) localIds.add(id);
    else localSerialized.add(JSON.stringify(item));
  });
  return cloudArray.filter((item) => {
    const id = getMergeItemId(item);
    return id !== null ? !localIds.has(id) : !localSerialized.has(JSON.stringify(item));
  });
};

export const mergeConflictingStorageValues = (cloudValue: string, localValue: string) => {
  const cloudParsed = parseReadableValue(cloudValue);
  const localParsed = parseReadableValue(localValue);

  if (Array.isArray(cloudParsed) && Array.isArray(localParsed)) {
    const cloudOnlyItems = getCloudOnlyItems(cloudParsed, localParsed);
    if (!cloudOnlyItems.length) return localValue;
    return JSON.stringify([...localParsed, ...cloudOnlyItems]);
  }

  if (isPlainObject(cloudParsed) && isPlainObject(localParsed)) {
    // Objects holding lists (TTS library items, draw history, debt cards, AGNO semesters…):
    // lists present on both sides are unioned too, so items added on the other device survive.
    const merged: Record<string, unknown> = { ...cloudParsed, ...localParsed };
    Object.keys(localParsed).forEach((key) => {
      const cloudField = cloudParsed[key];
      const localField = localParsed[key];
      // Only id-keyed record lists are unioned; state-like arrays (draw winners, grade bands,
      // plain strings) keep the local version, since mixing two versions would corrupt them.
      const allHaveIds = (list: unknown[]) => list.every((item) => getMergeItemId(item) !== null);
      if (Array.isArray(cloudField) && Array.isArray(localField) && allHaveIds(cloudField) && allHaveIds(localField)) {
        const cloudOnlyItems = getCloudOnlyItems(cloudField, localField);
        if (cloudOnlyItems.length) merged[key] = [...localField, ...cloudOnlyItems];
      }
    });
    return JSON.stringify(merged);
  }

  return localValue;
};

export const isShrinkingStorageValue = (previousValue: string, nextValue: string) => {
  const previousCount = getStorageValueCount(previousValue);
  const nextCount = getStorageValueCount(nextValue);
  return previousCount !== null && nextCount !== null && nextCount < previousCount;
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
  // Manual / restore-safety / import backups are kept separately, so frequent automatic backups
  // can never push them out (same rule on web).
  const isProtected = (reason: unknown) => isProtectedBackupReason(String(reason || '')) || String(reason || '').includes('import');
  const automatic = backupsSnapshot.docs.filter((docSnap) => !isProtected(docSnap.data()?.reason));
  const protectedBackups = backupsSnapshot.docs.filter((docSnap) => isProtected(docSnap.data()?.reason));
  const staleBackups = [
    ...automatic.slice(RESTORABLE_BACKUP_RETENTION_COUNT),
    ...protectedBackups.slice(PROTECTED_BACKUP_RETENTION_COUNT),
  ];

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
  // Server-only reads: offline, getDocs would resolve with an empty cache, which sync would
  // misread as "the cloud is empty" and then overwrite the cloud once the device reconnects.
  const collections = await Promise.all(
    UNIQUE_COLLECTION_IDS.map(async (collectionId) => {
      const docsSnapshot = await getDocsFromServer(collection(firestoreDB, 'users', uid, collectionId));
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

// Reads only the given keys (one document read each) instead of every synced collection.
export const fetchCloudValuesForKeys = async (uid: string, keys: readonly string[]): Promise<StorageSnapshot> => {
  if (!firestoreDB || !keys.length) return {};
  const snapshot: StorageSnapshot = {};
  await Promise.all(
    keys.map(async (key) => {
      const descriptor = DESCRIPTOR_BY_KEY.get(key as SyncStorageKey);
      if (!descriptor) return;
      const docSnap = await getDocFromServer(doc(firestoreDB, 'users', uid, descriptor.collectionId, descriptor.docId));
      const value = docSnap.data()?.value;
      if (typeof value === 'string') snapshot[key] = value;
    }),
  );
  return snapshot;
};

// Hash of each key's cloud value as this device last saw it. If the cloud hash differs at
// upload time, another device changed the key in the meantime and the values are merged.
const CLOUD_BASE_HASHES_KEY = '@Sync:cloudBaseHashes';
let cloudBaseHashesQueue: Promise<unknown> = Promise.resolve();

// AsyncStorage is async, so read-modify-write of the hash map is serialized.
const withCloudBaseHashesLock = <T,>(task: () => Promise<T>): Promise<T> => {
  const run = cloudBaseHashesQueue.then(task, task);
  cloudBaseHashesQueue = run.catch(() => undefined);
  return run;
};

const readCloudBaseHashesUnlocked = async (): Promise<Record<string, string>> => {
  const raw = await getStorageItem(CLOUD_BASE_HASHES_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
};

export const readCloudBaseHashes = () => withCloudBaseHashesLock(readCloudBaseHashesUnlocked);

export const updateCloudBaseHashes = (values: Record<string, string | undefined>) => {
  const keys = Object.keys(values);
  if (!keys.length) return Promise.resolve();
  return withCloudBaseHashesLock(async () => {
    const hashes = await readCloudBaseHashesUnlocked();
    keys.forEach((key) => {
      hashes[key] = hashStorageValue(values[key]);
    });
    await setStorageItem(CLOUD_BASE_HASHES_KEY, JSON.stringify(hashes));
  });
};

export const clearCloudBaseHashes = () => withCloudBaseHashesLock(() => removeStorageItem(CLOUD_BASE_HASHES_KEY));

// Stores the given values as key versions (recoverable from the backups screen history).
export const saveKeyVersions = async (uid: string, values: StorageSnapshot, reason: string) => {
  if (!firestoreDB) return;
  const keys = Object.keys(values).filter((key) => DESCRIPTOR_BY_KEY.has(key as SyncStorageKey));
  if (!keys.length) return;
  const batch = writeBatch(firestoreDB);
  keys.forEach((key) => {
    batch.set(doc(collection(firestoreDB, 'users', uid, 'keyVersions', keyToDocId(key), 'versions')), {
      key,
      value: values[key],
      reason,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      approxBytes: getSnapshotApproxBytes({ [key]: values[key] }),
      counts: getSnapshotCounts({ [key]: values[key] }),
      createdAt: serverTimestamp(),
    });
  });
  await batch.commit();
  void Promise.all(keys.map((key) => cleanupKeyVersions(uid, key as SyncStorageKey))).catch((error) =>
    console.warn('Key version cleanup skipped.', error),
  );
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
  const backupsSnapshot = await getDocs(query(collection(firestoreDB, 'users', uid, 'backups'), orderBy('createdAt', 'desc'), limit(60)));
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
  if (!(await shouldCreateAutomaticBackup(reason))) return;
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
  options?: { forceVersionKeys?: ReadonlySet<string> },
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

    if (typeof previousValue === 'string' && (options?.forceVersionKeys?.has(key) || await shouldCreateKeyVersion(key))) {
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
  // The cloud now holds this device's write; recording it keeps the next upload from
  // mistaking it for another device's change.
  await updateCloudBaseHashes({ [key]: JSON.stringify(result) });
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
