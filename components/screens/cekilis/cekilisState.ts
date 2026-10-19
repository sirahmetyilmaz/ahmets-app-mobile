import AsyncStorage from '@react-native-async-storage/async-storage';

import { getStorageItem, setStorageJson } from '@/utils/storage';

export const CEKILIS_STATE_KEY = '@Cekilis:state';
export const CINEMA_STORAGE_KEY = '@Sinema:list';
/** Device-local feedback preferences (not synced, not in SYNC_STORAGE_KEYS). */
const CEKILIS_FEEDBACK_PREFS_KEY = '@CekilisScreen:feedbackPrefs';

export type DrawMode = 'normal' | 'wheel';
export type DuplicateMode = 'weighted' | 'unique';

export type CekilisHistoryItem = {
  id: string;
  mode: DrawMode;
  createdAt: number;
  winners: string[];
  backups: string[];
  entryCount: number;
  duplicateMode: DuplicateMode;
  entriesSnapshot?: string;
  saved?: boolean;
  /** User-given name for a saved draw. */
  label?: string;
};

/**
 * @Cekilis:state, shared with the web app. New fields are optional; unknown keys survive because
 * updates always spread `prev`.
 */
export type CekilisState = {
  drawMode: DrawMode;
  entries: string;
  winnerCount: string;
  backupCount: string;
  winners: string[];
  backups: string[];
  /** Legacy Turkish summary string (kept for older app versions). */
  wheelResult: string | null;
  duplicateMode?: DuplicateMode;
  history?: CekilisHistoryItem[];
  /** Hidden link from an imported title (normalized name key) to its @Sinema:list item id. */
  cinemaLinks?: Record<string, string>;
  lastDrawId?: string;
  lastDrawMode?: DrawMode;
  lastDrawAt?: number;
};

export const getDefaultCekilisState = (): CekilisState => ({
  drawMode: 'normal',
  entries: '',
  winnerCount: '1',
  backupCount: '0',
  winners: [],
  backups: [],
  wheelResult: null,
  duplicateMode: 'weighted',
  history: [],
});

const stringArray = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/** {...defaults, ...saved} with light type guards; every other saved field passes through. */
export const normalizeCekilisState = (saved: unknown): CekilisState => {
  const base = saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Partial<CekilisState>) : {};
  const merged = { ...getDefaultCekilisState(), ...base } as CekilisState;
  return {
    ...merged,
    drawMode: merged.drawMode === 'wheel' ? 'wheel' : 'normal',
    entries: typeof merged.entries === 'string' ? merged.entries : '',
    winnerCount: typeof merged.winnerCount === 'string' ? merged.winnerCount : String(merged.winnerCount ?? '1'),
    backupCount: typeof merged.backupCount === 'string' ? merged.backupCount : String(merged.backupCount ?? '0'),
    winners: stringArray(merged.winners),
    backups: stringArray(merged.backups),
    wheelResult: typeof merged.wheelResult === 'string' ? merged.wheelResult : null,
    duplicateMode: merged.duplicateMode === 'unique' ? 'unique' : 'weighted',
    // Items pass through unchanged (malformed ones are only skipped when rendering).
    history: Array.isArray(merged.history) ? merged.history : [],
    cinemaLinks: merged.cinemaLinks && typeof merged.cinemaLinks === 'object' && !Array.isArray(merged.cinemaLinks) ? merged.cinemaLinks : undefined,
  };
};

export const parseStoredCekilisState = (raw: string | null) => {
  if (!raw) return getDefaultCekilisState();
  try {
    return normalizeCekilisState(JSON.parse(raw));
  } catch {
    return getDefaultCekilisState();
  }
};

/**
 * Reads the stored state without hiding failures: a missing key is the default state, but a value
 * that exists and cannot be read (or a failed read) returns ok:false so callers never write over it.
 */
export const readStoredCekilisState = async (): Promise<{ ok: true; state: CekilisState } | { ok: false }> => {
  try {
    const raw = await getStorageItem(CEKILIS_STATE_KEY);
    if (raw === null || raw.trim() === '') return { ok: true, state: getDefaultCekilisState() };
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null) return { ok: true, state: getDefaultCekilisState() };
    if (typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false };
    return { ok: true, state: normalizeCekilisState(parsed) };
  } catch {
    return { ok: false };
  }
};

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 3-way merge of the history list by id: keeps local edits and also takes additions/edits/deletions made elsewhere. */
const mergeHistory = (base: CekilisHistoryItem[], local: CekilisHistoryItem[], cloud: CekilisHistoryItem[]) => {
  const valid = (list: CekilisHistoryItem[]) => list.filter((item) => item && typeof item === 'object' && typeof item.id === 'string');
  const baseById = new Map(valid(base).map((item) => [item.id, item]));
  const cloudById = new Map(valid(cloud).map((item) => [item.id, item]));
  const localIds = new Set(valid(local).map((item) => item.id));
  const result: CekilisHistoryItem[] = [];
  local.forEach((item) => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string') {
      result.push(item);
      return;
    }
    const baseItem = baseById.get(item.id);
    const cloudItem = cloudById.get(item.id);
    const untouchedHere = baseItem !== undefined && sameJson(baseItem, item);
    if (untouchedHere && !cloudItem) return; // deleted elsewhere
    result.push(untouchedHere && cloudItem ? cloudItem : item);
  });
  // New elsewhere (never seen here); items deleted here stay deleted.
  const added = valid(cloud).filter((item) => !baseById.has(item.id) && !localIds.has(item.id));
  return [...added, ...result].sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0));
};

/**
 * Per-field 3-way merge for a cloud reload that arrives while local edits are not saved yet:
 * fields changed here (vs `base`, the last saved/loaded copy) are kept, all others follow the cloud.
 */
export const mergeCekilisStates = (base: CekilisState, local: CekilisState, cloud: CekilisState): CekilisState => {
  const baseRecord = base as unknown as Record<string, unknown>;
  const localRecord = local as unknown as Record<string, unknown>;
  const cloudRecord = cloud as unknown as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...cloudRecord };
  const fields = new Set([...Object.keys(baseRecord), ...Object.keys(localRecord)]);
  fields.forEach((field) => {
    if (sameJson(localRecord[field], baseRecord[field])) return;
    if (field === 'history' && !sameJson(cloudRecord[field], baseRecord[field])) {
      merged.history = mergeHistory(base.history || [], local.history || [], cloud.history || []);
      return;
    }
    if (localRecord[field] === undefined) delete merged[field];
    else merged[field] = localRecord[field];
  });
  return normalizeCekilisState(merged);
};

// ---------------------------------------------------------------------------------------------
// Serialized writes: every write of this key from this module runs in order, so an unmount flush
// and a later "Geri al" patch can never overtake each other.
// ---------------------------------------------------------------------------------------------

let writeChain: Promise<void> = Promise.resolve();

const enqueue = (task: () => Promise<void>) => {
  writeChain = writeChain.then(task).catch((error) => console.error('Çekiliş verisi kaydedilirken hata:', error));
  return writeChain;
};

export const persistCekilisState = (state: CekilisState) => enqueue(() => setStorageJson(CEKILIS_STATE_KEY, state));

/** Resolves after every queued write (use before reading storage back). */
export const waitForCekilisWrites = () => writeChain;

type Updater = (prev: CekilisState) => CekilisState;

let liveSetState: ((updater: Updater) => void) | null = null;
let spinActive = false;
const afterSpinQueue: Updater[] = [];

export const registerCekilisLiveState = (setter: (updater: Updater) => void) => {
  liveSetState = setter;
  return () => {
    if (liveSetState === setter) liveSetState = null;
  };
};

/** Screens that must re-read storage after a late "Geri al" patched it directly. */
const storagePatchedListeners = new Set<() => void>();

export const onCekilisStoragePatched = (listener: () => void) => {
  storagePatchedListeners.add(listener);
  return () => {
    storagePatchedListeners.delete(listener);
  };
};

const applyToStorage = (updater: Updater) =>
  enqueue(async () => {
    const stored = await readStoredCekilisState();
    // Unreadable stored data is never replaced by a patch built from defaults.
    if (!stored.ok) return;
    await setStorageJson(CEKILIS_STATE_KEY, updater(stored.state));
    // A screen opened meanwhile (before this write) would otherwise keep, and later save, the old copy.
    storagePatchedListeners.forEach((listener) => listener());
  });

/**
 * For snackbar "Geri al" actions that may outlive the screen: uses the mounted screen when there
 * is one, otherwise patches storage. While the wheel spins the update waits for the spin to end.
 */
export const updateCekilisState = (updater: Updater) => {
  if (spinActive && liveSetState) {
    afterSpinQueue.push(updater);
    return;
  }
  if (liveSetState) liveSetState(updater);
  else void applyToStorage(updater);
};

export const setCekilisSpinActive = (active: boolean) => {
  spinActive = active;
  if (active) return;
  const queued = afterSpinQueue.splice(0, afterSpinQueue.length);
  queued.forEach((updater) => {
    if (liveSetState) liveSetState(updater);
    else void applyToStorage(updater);
  });
};

// ---------------------------------------------------------------------------------------------
// Device-local feedback preference
// ---------------------------------------------------------------------------------------------

export const loadHapticsEnabled = async () => {
  try {
    const raw = await AsyncStorage.getItem(CEKILIS_FEEDBACK_PREFS_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { haptics?: boolean };
    return parsed.haptics !== false;
  } catch {
    return true;
  }
};

export const saveHapticsEnabled = (enabled: boolean) => {
  AsyncStorage.setItem(CEKILIS_FEEDBACK_PREFS_KEY, JSON.stringify({ haptics: enabled })).catch(() => undefined);
};
