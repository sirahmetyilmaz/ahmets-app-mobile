/**
 * Çekiliş core: pure, dependency-free logic shared (as an identical copy) by the web page and
 * the mobile screen. Keep this file free of React / DOM / React Native imports so it can be
 * checked with plain `node` (only erasable TypeScript syntax: no enums, no parameter properties).
 *
 * Mirrors: ahmet-web/src/pages/cekilis/cekilisCore.ts — keep both copies in sync.
 */

export type CekilisDuplicateMode = 'weighted' | 'unique';
export type CekilisDrawMode = 'normal' | 'wheel';

export const CEKILIS_MAX_WEIGHT = 100;
/** Above this many slices the wheel drops slice labels and relies on the name ticker. */
export const CEKILIS_LABELED_SLICE_LIMIT = 60;
/** The whole state is one synced document, so the history is capped. */
export const CEKILIS_HISTORY_LIMIT = 50;
export const CEKILIS_UNSAVED_HISTORY_LIMIT = 10;
/** Same duration and turn count for every list size, so long lists spin exactly like short ones. */
export const CEKILIS_SPIN_DURATION_MS = 5600;
export const CEKILIS_SPIN_EXTRA_TURNS = 6;
/** The pointer lands within this central fraction of the winner's slice (never near an edge). */
export const CEKILIS_LANDING_MIN_FRACTION = 0.22;
export const CEKILIS_LANDING_MAX_FRACTION = 0.78;

export interface ParsedEntryLine {
  /** Index of the line in the raw textarea text (split by "\n"). */
  lineIndex: number;
  name: string;
  key: string;
  weight: number;
  explicitWeight: boolean;
}

export interface CekilisCandidate {
  key: string;
  /** Display name (first spelling found in the list). */
  name: string;
  weight: number;
  /** Number of list lines that mention this name. */
  lineCount: number;
}

export interface WheelSlice {
  start: number;
  end: number;
  mid: number;
}

// ---------------------------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------------------------

/** Case/whitespace-insensitive identity of a name ("ali  veli" === "Ali Veli"). */
export const normalizeNameKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR');

const clampWeight = (value: number) => Math.min(CEKILIS_MAX_WEIGHT, Math.max(1, Math.floor(value)));

// "Ali x3", "Ali X 3", "Ali ×3", "Ali *3" and "Ali | 3". The "x" form needs a space before it so
// names such as "Max3" or "Fast X" are left alone.
const WEIGHT_X_PATTERN = /^(.*\S)\s+[xX×*]\s?(\d{1,3})$/;
const WEIGHT_PIPE_PATTERN = /^(.*?)\s*\|\s*(\d{1,3})$/;

export const parseEntryLine = (raw: string): { name: string; weight: number; explicitWeight: boolean } | null => {
  const line = raw.replace(/\s+/g, ' ').trim();
  if (!line) return null;
  const match = line.match(WEIGHT_PIPE_PATTERN) || line.match(WEIGHT_X_PATTERN);
  if (match) {
    const name = match[1].trim();
    const weight = Number(match[2]);
    if (name && Number.isFinite(weight) && weight > 0) return { name, weight: clampWeight(weight), explicitWeight: true };
  }
  return { name: line, weight: 1, explicitWeight: false };
};

export const parseEntries = (text: string): ParsedEntryLine[] => {
  const result: ParsedEntryLine[] = [];
  (text || '').split('\n').forEach((raw, lineIndex) => {
    const parsed = parseEntryLine(raw);
    if (!parsed) return;
    result.push({ lineIndex, name: parsed.name, key: normalizeNameKey(parsed.name), weight: parsed.weight, explicitWeight: parsed.explicitWeight });
  });
  return result;
};

/**
 * One candidate per unique name. "weighted" (Tekrarlar hak): every line adds its weight.
 * "unique" (Tek kişi say): repeated lines do not add up; the largest explicit weight is used.
 */
export const buildCandidates = (lines: ParsedEntryLine[], mode: CekilisDuplicateMode): CekilisCandidate[] => {
  const byKey = new Map<string, CekilisCandidate>();
  lines.forEach((line) => {
    const existing = byKey.get(line.key);
    if (!existing) {
      byKey.set(line.key, { key: line.key, name: line.name, weight: line.weight, lineCount: 1 });
      return;
    }
    existing.lineCount += 1;
    existing.weight = mode === 'weighted'
      ? Math.min(CEKILIS_MAX_WEIGHT * 10, existing.weight + line.weight)
      : Math.max(existing.weight, line.weight);
  });
  return Array.from(byKey.values());
};

export const getTotalWeight = (candidates: CekilisCandidate[]) => candidates.reduce((sum, item) => sum + item.weight, 0);

/** Single-pick chance in percent, formatted for display ("33,3"). */
export const formatChancePercent = (weight: number, total: number, locale = 'tr-TR') => {
  if (!total) return '0';
  const value = (weight / total) * 100;
  const digits = value >= 10 ? 0 : value >= 1 ? 1 : 2;
  return value.toLocaleString(locale, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
};

// ---------------------------------------------------------------------------------------------
// Random draw
// ---------------------------------------------------------------------------------------------

export const secureRandom = (): number => {
  try {
    const cryptoObject = (globalThis as { crypto?: { getRandomValues?: (array: Uint32Array) => Uint32Array } }).crypto;
    if (cryptoObject && typeof cryptoObject.getRandomValues === 'function') {
      const buffer = new Uint32Array(1);
      cryptoObject.getRandomValues(buffer);
      return buffer[0] / 4294967296;
    }
  } catch {
    // Fall back to Math.random below.
  }
  return Math.random();
};

/** Weighted index pick (weight ∝ chance). */
export const pickWeightedIndex = (weights: number[], random: () => number = secureRandom): number => {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (total <= 0) return Math.floor(random() * weights.length);
  let target = random() * total;
  for (let index = 0; index < weights.length; index += 1) {
    target -= Math.max(0, weights[index]);
    if (target < 0) return index;
  }
  return weights.length - 1;
};

/**
 * Weighted pick without replacement over unique candidates: a name can never be picked twice
 * (so nobody is both winner and backup).
 */
export const pickWeightedUnique = (candidates: CekilisCandidate[], count: number, random: () => number = secureRandom): CekilisCandidate[] => {
  const pool = [...candidates];
  const chosen: CekilisCandidate[] = [];
  while (chosen.length < count && pool.length > 0) {
    const index = pickWeightedIndex(pool.map((item) => item.weight), random);
    chosen.push(pool[index]);
    pool.splice(index, 1);
  }
  return chosen;
};

// ---------------------------------------------------------------------------------------------
// Wheel geometry. Angles are degrees, clockwise, 0 = 12 o'clock (where the pointer is).
// A wheel rotated by R degrees shows wheel-angle mod(-R, 360) under the pointer.
// ---------------------------------------------------------------------------------------------

export const mod360 = (value: number) => ((value % 360) + 360) % 360;

/** Slice layout with size ∝ weight (equal weights → equal slices). */
export const computeWheelSlices = (weights: number[]): WheelSlice[] => {
  const safe = weights.map((weight) => (Number.isFinite(weight) && weight > 0 ? weight : 1));
  const total = safe.reduce((sum, weight) => sum + weight, 0) || 1;
  const slices: WheelSlice[] = [];
  let cursor = 0;
  safe.forEach((weight, index) => {
    const start = cursor;
    const end = index === safe.length - 1 ? 360 : cursor + (weight / total) * 360;
    slices.push({ start, end, mid: (start + end) / 2 });
    cursor = end;
  });
  return slices;
};

/** Index of the slice currently under the pointer for a given wheel rotation. */
export const getSliceIndexAtRotation = (rotation: number, slices: WheelSlice[]): number => {
  if (slices.length === 0) return -1;
  const angle = mod360(-rotation);
  let low = 0;
  let high = slices.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (angle >= slices[middle].end) low = middle + 1;
    else high = middle;
  }
  return low;
};

/**
 * Final rotation that puts the pointer inside the winner's slice, at a random point of its
 * central part (away from the edges). Always rotates forward from `currentRotation`.
 */
export const computeSpinTarget = (
  currentRotation: number,
  slice: WheelSlice,
  random: () => number = secureRandom,
  extraTurns = CEKILIS_SPIN_EXTRA_TURNS,
): { rotation: number; landingAngle: number } => {
  const span = Math.max(0, slice.end - slice.start);
  const fraction = CEKILIS_LANDING_MIN_FRACTION + (random() * (CEKILIS_LANDING_MAX_FRACTION - CEKILIS_LANDING_MIN_FRACTION));
  const landingAngle = slice.start + (span * fraction);
  const desired = mod360(-landingAngle);
  const delta = mod360(desired - mod360(currentRotation));
  return { rotation: currentRotation + (extraTurns * 360) + delta, landingAngle };
};

/** Spin easing (fast start, long gentle stop). Same curve on web and mobile. */
export const spinEasing = (t: number) => {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - clamped, 3.4);
};

// ---------------------------------------------------------------------------------------------
// Wheel appearance
// ---------------------------------------------------------------------------------------------

// Labelled-wheel palette; `dark` marks colours that need dark label text.
const LABELED_PALETTE: { fill: string; dark: boolean }[] = [
  { fill: '#2F6FE4', dark: false },
  { fill: '#F2B33D', dark: true },
  { fill: '#1FA971', dark: true },
  { fill: '#D9434B', dark: false },
  { fill: '#7C5CE0', dark: false },
  { fill: '#22B8CF', dark: true },
  { fill: '#D9488F', dark: false },
  { fill: '#8CC63F', dark: true },
];

/** Slice colour; neighbours (including last ↔ first) never share a colour. */
export const getWheelSliceColor = (index: number, count: number): { fill: string; dark: boolean } => {
  if (count > CEKILIS_LABELED_SLICE_LIMIT) {
    // Golden-angle hues keep neighbours distinct for any count.
    const hue = Math.round((index * 137.508) % 360);
    const lightness = index % 2 === 0 ? 52 : 44;
    return { fill: `hsl(${hue}, 68%, ${lightness}%)`, dark: false };
  }
  let paletteIndex = index % LABELED_PALETTE.length;
  if (count > 1 && index === count - 1 && paletteIndex === 0) paletteIndex = 3;
  return LABELED_PALETTE[paletteIndex];
};

/** Shortens a label to `maxChars` (keeps whole words when possible). */
export const truncateLabel = (name: string, maxChars: number) => {
  const limit = Math.max(3, Math.floor(maxChars));
  if (name.length <= limit) return name;
  const slice = name.slice(0, limit - 1);
  const lastSpace = slice.lastIndexOf(' ');
  const base = lastSpace >= Math.floor(limit * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${base.trimEnd()}…`;
};

/**
 * Label metrics for a radial slice label, in the same unit as the radii: the font shrinks for
 * long names (down to a readable minimum), then the text is truncated. Returns null when the
 * wheel has too many slices or the slice is too thin for readable text.
 */
export const getSliceLabelLayout = (
  span: number,
  innerRadius: number,
  outerRadius: number,
  sliceCount: number,
  nameLength: number,
): { fontSize: number; maxChars: number } | null => {
  if (sliceCount > CEKILIS_LABELED_SLICE_LIMIT) return null;
  const radialLength = outerRadius - innerRadius;
  // Labels are anchored near the rim, where slices are widest; size them for that band.
  const labelRadius = innerRadius + (radialLength * 0.75);
  const arc = (2 * Math.PI * labelRadius * span) / 360;
  const maxFont = Math.min(radialLength * 0.11, arc * 0.5);
  const minFont = radialLength * 0.075;
  if (maxFont < radialLength * 0.035) return null;
  const usable = radialLength * 0.82;
  const fitFont = usable / (Math.max(1, nameLength) * 0.58);
  const fontSize = Math.max(Math.min(maxFont, fitFont), Math.min(maxFont, minFont));
  const maxChars = Math.floor(usable / (fontSize * 0.58));
  return { fontSize, maxChars: Math.max(3, maxChars) };
};

// ---------------------------------------------------------------------------------------------
// List text editing helpers (all keep the user's other lines untouched)
// ---------------------------------------------------------------------------------------------

export const formatEntryLine = (name: string, weight: number) => (weight > 1 ? `${name} x${clampWeight(weight)}` : name);

/** Removes every line that mentions one of `keys` (all copies of a name). */
export const removeNamesFromText = (text: string, keys: Set<string>) => {
  let removed = 0;
  const kept = (text || '').split('\n').filter((raw) => {
    const parsed = parseEntryLine(raw);
    if (parsed && keys.has(normalizeNameKey(parsed.name))) {
      removed += 1;
      return false;
    }
    return true;
  });
  return { text: kept.join('\n'), removed };
};

/** Sets a name's weight: its first line becomes "Name xN", its other copies are removed. */
export const setNameWeightInText = (text: string, key: string, weight: number) => {
  let replaced = false;
  const lines = (text || '').split('\n');
  const next: string[] = [];
  lines.forEach((raw) => {
    const parsed = parseEntryLine(raw);
    if (!parsed || normalizeNameKey(parsed.name) !== key) {
      next.push(raw);
      return;
    }
    if (replaced) return;
    replaced = true;
    next.push(formatEntryLine(parsed.name, weight));
  });
  return next.join('\n');
};

/** Appends names that are not in the list yet (by key). Returns the added count. */
export const appendNamesToText = (text: string, names: string[]) => {
  const existing = new Set(parseEntries(text).map((line) => line.key));
  const added: string[] = [];
  names.forEach((name) => {
    const clean = name.replace(/\s+/g, ' ').trim();
    const key = normalizeNameKey(clean);
    if (!clean || existing.has(key)) return;
    existing.add(key);
    added.push(clean);
  });
  const base = (text || '').replace(/\s+$/, '');
  return { text: added.length ? (base ? `${base}\n${added.join('\n')}` : added.join('\n')) : text, added: added.length };
};

// Old cinema imports looked like "Title [Film] (2014) - Action • IMDb 8.6".
const LEGACY_CINEMA_LINE = /^(.+?) \[(Film|Dizi)\](?: \(([^)]*)\))?(?: - .*?)?(?: • IMDb \S+)?$/;

export const parseLegacyCinemaLine = (raw: string): { title: string; year?: string } | null => {
  const match = raw.trim().match(LEGACY_CINEMA_LINE);
  if (!match || !match[1].trim()) return null;
  return { title: match[1].trim(), year: match[3]?.trim() || undefined };
};

export const countLegacyCinemaLines = (text: string) => (text || '').split('\n').filter((line) => parseLegacyCinemaLine(line)).length;

/** Rewrites old cinema lines to the bare title (duplicates are kept as lines; weights apply). */
export const simplifyLegacyCinemaLines = (text: string) =>
  (text || '').split('\n').map((line) => parseLegacyCinemaLine(line)?.title ?? line).join('\n');

// ---------------------------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------------------------

export interface CekilisHistoryLike {
  id: string;
  createdAt: number;
  saved?: boolean;
}

/**
 * Newest first; unsaved entries capped at CEKILIS_UNSAVED_HISTORY_LIMIT and everything at
 * CEKILIS_HISTORY_LIMIT by dropping the oldest unsaved ones; saved entries are always kept. Items pass through unchanged.
 */
export const capHistory = <T extends CekilisHistoryLike>(history: T[]): T[] => {
  const sorted = [...history].sort((left, right) => (right.createdAt || 0) - (left.createdAt || 0));
  let unsavedKept = 0;
  const limited = sorted.filter((item) => {
    if (item.saved) return true;
    unsavedKept += 1;
    return unsavedKept <= CEKILIS_UNSAVED_HISTORY_LIMIT;
  });
  if (limited.length <= CEKILIS_HISTORY_LIMIT) return limited;
  let overflow = limited.length - CEKILIS_HISTORY_LIMIT;
  const dropIds = new Set<string>();
  // Index 0 (the newest draw) is always kept.
  for (let index = limited.length - 1; index >= 1 && overflow > 0; index -= 1) {
    if (!limited[index].saved) {
      dropIds.add(limited[index].id);
      overflow -= 1;
    }
  }
  // Saved (starred/named) draws are the user's data and are never dropped automatically.
  return limited.filter((item) => !dropIds.has(item.id));
};

export const createDrawId = () => `draw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export const parseCountInput = (value: string | undefined, fallback: number) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? number : fallback;
};
