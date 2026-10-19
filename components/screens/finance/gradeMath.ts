/**
 * Pure grade / AGNO calculations shared verbatim by the web app (src/pages/finance/gradeMath.ts) and
 * the mobile app (components/screens/finance/gradeMath.ts). No imports; keep both copies identical.
 *
 * Floating point: 46 x 0.30 + 66 x 0.70 is 59.999999999999993 in binary, which used to flip
 * "GEÇTİNİZ" into "KALDINIZ". Averages are computed from percentages and snapped to 1e-6 before any
 * comparison, and "required final" values are snapped before rounding UP to 2 decimals.
 *
 * Weights are NOT required to sum to 100 (intentional, owner decision).
 */

export type GradeBand = { letter: string; min: number; point: number };

export const DEFAULT_GRADE_BANDS: GradeBand[] = [
  { letter: 'AA', min: 90, point: 4 },
  { letter: 'BA', min: 85, point: 3.5 },
  { letter: 'BB', min: 80, point: 3 },
  { letter: 'CB', min: 75, point: 2.5 },
  { letter: 'CC', min: 70, point: 2 },
  { letter: 'DC', min: 65, point: 1.5 },
  { letter: 'DD', min: 60, point: 1 },
  { letter: 'FD', min: 50, point: 0.5 },
  { letter: 'FF', min: 0, point: 0 },
];

export const DEFAULT_GPA_SCALE = 4;

/** Snap to a 1e-6 grid (removes binary noise such as 59.99999999999999). */
export function snap(value: number, precision = 1e6): number {
  if (!Number.isFinite(value)) return value;
  const snapped = Math.round(value * precision) / precision;
  return snapped === 0 ? 0 : snapped;
}

/** Round UP to 2 decimals after removing float noise: 72.00000000000001 -> 72, 72.001 -> 72.01. */
export function ceilTo2(value: number): number {
  const result = Math.ceil(snap(value * 100)) / 100;
  return result === 0 ? 0 : result;
}

/** Round half-up to `digits` decimals after removing float noise. */
export function roundTo(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  const sign = value < 0 ? -1 : 1;
  const result = (sign * Math.round(snap(Math.abs(value) * factor))) / factor;
  return result === 0 ? 0 : result;
}

/** Grade/percent text: "65", "65,5", "65.5" (a dot is always decimal here, never thousands). */
export function parseGradeNumber(value: string): number {
  if (typeof value !== 'string') return Number.NaN;
  const text = value.trim().replace(/\s+/g, '').replace(/%$/, '').replace(',', '.');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text)) return Number.NaN;
  const result = Number(text);
  return Number.isFinite(result) ? result : Number.NaN;
}

export function weightedAverage(midterm: number, final: number, midtermPercent: number, finalPercent: number): number {
  return snap((midterm * midtermPercent + final * finalPercent) / 100);
}

/** Final grade needed so the average reaches `target` (unrounded but snapped); null when final weight is 0. */
export function rawRequiredFinal(target: number, midterm: number, midtermPercent: number, finalPercent: number): number | null {
  if (!(finalPercent > 0)) return null;
  return snap((target * 100 - midterm * midtermPercent) / finalPercent);
}

export type CourseSettings = {
  midtermPercent: number;
  finalPercent: number;
  passMark: number;
  /** null = no minimum final grade rule. */
  minFinal: number | null;
};

export type CourseEvaluation = {
  average: number;
  passed: boolean;
  belowAverage: boolean;
  belowMinFinal: boolean;
};

export function evaluateCourse(midterm: number, final: number, settings: CourseSettings): CourseEvaluation {
  const average = weightedAverage(midterm, final, settings.midtermPercent, settings.finalPercent);
  const belowAverage = average < snap(settings.passMark);
  const belowMinFinal = settings.minFinal !== null && snap(final) < snap(settings.minFinal);
  return { average, passed: !belowAverage && !belowMinFinal, belowAverage, belowMinFinal };
}

export type RequirementStatus = 'ok' | 'already' | 'impossible' | 'noFinalWeight';

export type Requirement = {
  status: RequirementStatus;
  /** Final grade to aim for (rounded UP to 2 decimals); null when impossible / no final weight. */
  value: number | null;
  /** True when only the minimum final rule decides the value (average condition already met). */
  onlyMinFinal: boolean;
  /** Average with 100 on the final (shown when impossible). */
  maxAverage: number;
};

export function requiredFinalFor(target: number, midterm: number, settings: CourseSettings): Requirement {
  const maxAverage = weightedAverage(midterm, 100, settings.midtermPercent, settings.finalPercent);
  const raw = rawRequiredFinal(target, midterm, settings.midtermPercent, settings.finalPercent);
  if (raw === null) {
    const alreadyMet = weightedAverage(midterm, 0, settings.midtermPercent, settings.finalPercent) >= snap(target);
    return alreadyMet
      ? { status: 'already', value: settings.minFinal ?? 0, onlyMinFinal: settings.minFinal !== null && settings.minFinal > 0, maxAverage }
      : { status: 'noFinalWeight', value: null, onlyMinFinal: false, maxAverage };
  }
  const needed = ceilTo2(raw);
  const minFinal = settings.minFinal ?? 0;
  if (needed <= 0) {
    return { status: 'already', value: Math.max(0, minFinal), onlyMinFinal: minFinal > 0, maxAverage };
  }
  const value = Math.max(needed, minFinal);
  if (value > 100) return { status: 'impossible', value: null, onlyMinFinal: false, maxAverage };
  return { status: 'ok', value, onlyMinFinal: minFinal > needed, maxAverage };
}

export function requiredFinalForPass(midterm: number, settings: CourseSettings): Requirement {
  return requiredFinalFor(settings.passMark, midterm, settings);
}

export type RequirementRow = { key: string; label: string; target: number; requirement: Requirement; kind: 'pass' | 'letter' | 'makeup' };

/** "Hangi not için finalden kaç almalıyım" table: pass row, one row per letter band, makeup (bütünleme) row. */
export function buildRequirementTable(midterm: number, settings: CourseSettings, bands: GradeBand[]): RequirementRow[] {
  const rows: RequirementRow[] = [
    { key: 'pass', label: 'Geçmek için', target: settings.passMark, requirement: requiredFinalForPass(midterm, settings), kind: 'pass' },
  ];
  sortBands(bands)
    .filter((band) => band.min > 0)
    .forEach((band) => {
      rows.push({ key: `band-${band.letter}`, label: band.letter, target: band.min, requirement: requiredFinalFor(band.min, midterm, settings), kind: 'letter' });
    });
  rows.push({ key: 'makeup', label: 'Bütünleme', target: settings.passMark, requirement: requiredFinalForPass(midterm, settings), kind: 'makeup' });
  return rows;
}

// ---------------------------------------------------------------------------------------------
// Letter bands
// ---------------------------------------------------------------------------------------------

export function sortBands(bands: GradeBand[]): GradeBand[] {
  return [...bands].sort((a, b) => b.min - a.min);
}

export function letterForScore(score: number, bands: GradeBand[]): GradeBand | null {
  if (!Number.isFinite(score)) return null;
  const value = snap(score);
  for (const band of sortBands(bands)) {
    if (value >= snap(band.min)) return band;
  }
  return null;
}

const LETTER_PATTERN = /^[A-Z]{1,3}[+-]?$/;

/** Validates a band table; returns null if it is unusable (caller then uses DEFAULT_GRADE_BANDS). */
export function normalizeBands(value: unknown, scale = DEFAULT_GPA_SCALE): GradeBand[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > 20) return null;
  const seen = new Set<string>();
  const bands: GradeBand[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const raw = item as Record<string, unknown>;
    const letter = typeof raw.letter === 'string' ? raw.letter.trim().toUpperCase() : '';
    const min = Number(raw.min);
    const point = Number(raw.point);
    if (!LETTER_PATTERN.test(letter) || seen.has(letter)) return null;
    if (!Number.isFinite(min) || min < 0 || min > 100) return null;
    if (!Number.isFinite(point) || point < 0 || point > Math.max(scale, 10)) return null;
    seen.add(letter);
    bands.push({ letter, min, point });
  }
  const sorted = sortBands(bands);
  if (sorted[sorted.length - 1].min !== 0) return null;
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index].min === sorted[index - 1].min) return null;
  }
  return sorted;
}

/**
 * Lenient variant for stored data: skips individually invalid bands (bad letter / min / point,
 * repeated letter or min) and validates the rest with normalizeBands. Null when nothing usable remains.
 */
function salvageBands(value: unknown, scale = DEFAULT_GPA_SCALE): GradeBand[] | null {
  if (!Array.isArray(value)) return null;
  const letters = new Set<string>();
  const mins = new Set<number>();
  const kept: GradeBand[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const letter = typeof raw.letter === 'string' ? raw.letter.trim().toUpperCase() : '';
    const min = Number(raw.min);
    const point = Number(raw.point);
    if (!LETTER_PATTERN.test(letter) || letters.has(letter)) continue;
    if (!Number.isFinite(min) || min < 0 || min > 100 || mins.has(min)) continue;
    if (!Number.isFinite(point) || point < 0 || point > Math.max(scale, 10)) continue;
    letters.add(letter);
    mins.add(min);
    kept.push({ letter, min, point });
  }
  return kept.length < value.length ? normalizeBands(kept, scale) : null;
}

// ---------------------------------------------------------------------------------------------
// AGNO
// ---------------------------------------------------------------------------------------------

export type AgnoCourse = { id: string; name: string; credit: number; grade: string };
export type AgnoSemester = { id: string; name: string; courses: AgnoCourse[] };
export type AgnoState = {
  scale: number;
  bands?: GradeBand[];
  /** Label for the credit column ('kredi' or 'akts'); the math is the same. */
  creditType?: 'kredi' | 'akts';
  semesters: AgnoSemester[];
};

export function createEmptyAgnoState(): AgnoState {
  return { scale: DEFAULT_GPA_SCALE, semesters: [] };
}

export function getBands(state: Pick<AgnoState, 'bands' | 'scale'>): GradeBand[] {
  return normalizeBands(state.bands, state.scale) || DEFAULT_GRADE_BANDS;
}

export type ResolvedGrade = { letter: string; point: number; fromScore: number | null };

/** Letter ("BA", "ba") or numeric score ("78", "78,5" -> letter via bands). */
export function resolveCourseGrade(grade: string, bands: GradeBand[]): ResolvedGrade | null {
  const text = String(grade || '').trim();
  if (!text) return null;
  const upper = text.toUpperCase();
  const band = bands.find((item) => item.letter === upper);
  if (band) return { letter: band.letter, point: band.point, fromScore: null };
  const score = parseGradeNumber(text);
  if (!Number.isFinite(score) || score < 0 || score > 100) return null;
  const scored = letterForScore(score, bands);
  return scored ? { letter: scored.letter, point: scored.point, fromScore: score } : null;
}

export type GpaResult = { gpa: number | null; credits: number; qualityPoints: number; counted: number; skipped: number };

export function calcGpa(courses: AgnoCourse[], bands: GradeBand[]): GpaResult {
  let credits = 0;
  let qualityPoints = 0;
  let counted = 0;
  let skipped = 0;
  for (const course of courses) {
    const resolved = resolveCourseGrade(course.grade, bands);
    if (!resolved || !(course.credit > 0)) {
      skipped += 1;
      continue;
    }
    credits += course.credit;
    qualityPoints += course.credit * resolved.point;
    counted += 1;
  }
  return { gpa: credits > 0 ? snap(qualityPoints / credits) : null, credits: snap(credits), qualityPoints: snap(qualityPoints), counted, skipped };
}

export function calcAgno(state: AgnoState) {
  const bands = getBands(state);
  const semesters = state.semesters.map((semester) => ({ id: semester.id, name: semester.name, result: calcGpa(semester.courses, bands) }));
  const cumulative = calcGpa(state.semesters.flatMap((semester) => semester.courses), bands);
  return { bands, semesters, cumulative };
}

const cleanName = (value: unknown, fallback: string) => {
  if (typeof value !== 'string') return fallback;
  let text = '';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    text += code < 32 || code === 127 ? ' ' : value[index];
  }
  text = text.replace(/\s+/g, ' ').trim().slice(0, 80);
  return text || fallback;
};

/**
 * Defensive parse of '@OrtalamaApp:agno'. Unknown fields are kept (spread first) so a newer app version's
 * data survives a save from this version.
 */
export function normalizeAgnoState(value: unknown): AgnoState {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const scaleNumber = Number(raw.scale);
  const scale = Number.isFinite(scaleNumber) && scaleNumber > 0 && scaleNumber <= 10 ? scaleNumber : DEFAULT_GPA_SCALE;
  const semesterIds = new Set<string>();
  const semesters: AgnoSemester[] = [];
  (Array.isArray(raw.semesters) ? raw.semesters : []).forEach((item, semesterIndex) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const semester = item as Record<string, unknown>;
    let id = typeof semester.id === 'string' && semester.id.trim() ? semester.id.trim().slice(0, 80) : `sem-${semesterIndex + 1}`;
    while (semesterIds.has(id)) id = `${id}-x`;
    semesterIds.add(id);
    const courseIds = new Set<string>();
    const courses: AgnoCourse[] = [];
    (Array.isArray(semester.courses) ? semester.courses : []).forEach((entry, courseIndex) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      const course = entry as Record<string, unknown>;
      let courseId = typeof course.id === 'string' && course.id.trim() ? course.id.trim().slice(0, 80) : `${id}-c${courseIndex + 1}`;
      while (courseIds.has(courseId)) courseId = `${courseId}-x`;
      courseIds.add(courseId);
      const credit = typeof course.credit === 'number' ? course.credit : parseGradeNumber(String(course.credit ?? ''));
      courses.push({
        ...(course as object),
        id: courseId,
        name: cleanName(course.name, `Ders ${courseIndex + 1}`),
        credit: Number.isFinite(credit) && credit >= 0 && credit <= 100 ? credit : 0,
        grade: typeof course.grade === 'string' ? course.grade.trim().slice(0, 12) : typeof course.grade === 'number' && Number.isFinite(course.grade) ? String(course.grade) : '',
      } as AgnoCourse);
    });
    semesters.push({ ...(semester as object), id, name: cleanName(semester.name, `${semesterIndex + 1}. Dönem`), courses } as AgnoSemester);
  });
  const result: AgnoState = { ...(raw as object), scale, semesters } as AgnoState;
  // One bad band must not delete the whole custom table: drop only the invalid band(s). A table that
  // is unusable even then is kept as stored (getBands falls back to the defaults), never deleted.
  const bands = normalizeBands(raw.bands, scale) || salvageBands(raw.bands, scale);
  if (bands) result.bands = bands;
  else if (raw.bands === undefined || raw.bands === null) delete result.bands;
  if (raw.creditType === 'akts' || raw.creditType === 'kredi') result.creditType = raw.creditType;
  else delete result.creditType;
  return result;
}

// ---------------------------------------------------------------------------------------------
// Settings validation (strings stored in the synced '@OrtalamaApp:*' keys)
// ---------------------------------------------------------------------------------------------

export type SettingsValidation = {
  midtermPercent: number | null;
  finalPercent: number | null;
  passMark: number | null;
  /** undefined = invalid text, null = empty (no rule). */
  minFinal: number | null | undefined;
  errors: { midterm?: string; final?: string; passMark?: string; minFinal?: string };
};

export function validateCourseSettings(texts: { midterm: string; final: string; passMark: string; minFinal: string }): SettingsValidation {
  const errors: SettingsValidation['errors'] = {};
  const weight = (text: string, key: 'midterm' | 'final') => {
    const value = parseGradeNumber(text);
    if (!Number.isFinite(value) || value < 0 || value > 1000) {
      errors[key] = 'Ağırlık 0 veya daha büyük bir sayı olmalı.';
      return null;
    }
    return value;
  };
  const midtermPercent = weight(texts.midterm, 'midterm');
  const finalPercent = weight(texts.final, 'final');
  const pass = parseGradeNumber(texts.passMark);
  let passMark: number | null = pass;
  if (!Number.isFinite(pass) || pass < 0 || pass > 100) {
    errors.passMark = 'Geçme notu 0–100 arasında olmalı.';
    passMark = null;
  }
  let minFinal: number | null | undefined = null;
  if (texts.minFinal.trim() !== '') {
    const parsed = parseGradeNumber(texts.minFinal);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      errors.minFinal = 'Minimum final boş ya da 0–100 arasında olmalı.';
      minFinal = undefined;
    } else {
      minFinal = parsed;
    }
  }
  return { midtermPercent, finalPercent, passMark, minFinal, errors };
}
