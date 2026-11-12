// Su & İlaç (water & medicine) model + pure logic. This file is byte-identical in the web app
// (src/pages/reminders/remindersCore.ts) and the mobile app (components/screens/reminders/remindersCore.ts).
// No imports on purpose.
//
// Stored under '@Reminders:state' (synced):
// {
//   water: { goalMl, glassMl, unit: 'ml' | 'glass', reminder: { enabled, everyHours, start: 'HH:MM', end: 'HH:MM' } },
//   waterLog: { 'YYYY-MM-DD': [ml, ml, ...] },            // each entry is one drink (undo = remove the last)
//   medicines: [{ id, name, dose?, times: ['HH:MM'], days: number[] (0 = Sunday … 6; empty = every day),
//                 startDate?, endDate?, notes?, remind?, archived?, createdAt }],
//   doseLog: { 'YYYY-MM-DD': { '<medicineId>|HH:MM': 'taken' | 'skipped' } },
//   ...unknown fields are kept
// }
// Dates are device-local calendar dates. Notifications are scheduled only by the mobile app.

export const REMINDERS_KEY = '@Reminders:state';

export type WaterReminder = { enabled: boolean; everyHours: number; start: string; end: string; [key: string]: unknown };
export type WaterSettings = { goalMl: number; glassMl: number; unit: 'ml' | 'glass'; reminder: WaterReminder; [key: string]: unknown };

export type Medicine = {
  id: string;
  name: string;
  dose?: string;
  times: string[];
  /** 0 = Sunday … 6 = Saturday; empty = every day. */
  days: number[];
  startDate?: string;
  endDate?: string;
  notes?: string;
  /** Phone notifications for this medicine (mobile app only). */
  remind?: boolean;
  archived?: boolean;
  createdAt: number;
  [key: string]: unknown;
};

export type DoseStatus = 'taken' | 'skipped';

export type RemindersState = {
  water: WaterSettings;
  waterLog: Record<string, number[]>;
  medicines: Medicine[];
  doseLog: Record<string, Record<string, DoseStatus>>;
  [key: string]: unknown;
};

export const DEFAULT_GLASS_ML = 250;
export const DEFAULT_GOAL_ML = 2000;
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const WEEKDAY_SHORT_TR = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
export const WEEKDAY_SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

// ---------- dates & times ----------

const pad2 = (value: number) => String(value).padStart(2, '0');

export const toDateKey = (date: Date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
export const todayKey = () => toDateKey(new Date());

export const isDateKey = (value: unknown): value is string => {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

const keyToUtc = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
};

const utcToKey = (ms: number) => {
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
};

export const addDays = (key: string, days: number) => utcToKey(keyToUtc(key) + days * 86400000);
export const weekdayOf = (key: string) => new Date(keyToUtc(key)).getUTCDay();
export const formatDayMonth = (key: string) => `${key.slice(8, 10)}.${key.slice(5, 7)}`;
export const formatDateTr = (key: string) => `${key.slice(8, 10)}.${key.slice(5, 7)}.${key.slice(0, 4)}`;

export const isTime = (value: unknown): value is string => typeof value === 'string' && TIME_RE.test(value);

/** "8:5", "08.30", "830", "8" → "08:05" / "08:30" / "08:30" / "08:00"; null when invalid. */
export const parseTimeInput = (text: string): string | null => {
  const raw = text.trim();
  if (!raw) return null;
  let hour: number;
  let minute: number;
  const parts = raw.split(/[:.\s]/).filter(Boolean);
  if (parts.length === 2) {
    hour = Number(parts[0]);
    minute = Number(parts[1]);
  } else if (/^\d{3,4}$/.test(raw)) {
    hour = Number(raw.slice(0, raw.length - 2));
    minute = Number(raw.slice(-2));
  } else if (/^\d{1,2}$/.test(raw)) {
    hour = Number(raw);
    minute = 0;
  } else {
    return null;
  }
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${pad2(hour)}:${pad2(minute)}`;
};

export const timeToMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const minutesToTime = (minutes: number) => `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;

export const nowMinutes = (date = new Date()) => date.getHours() * 60 + date.getMinutes();

// ---------- normalize ----------

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const cleanText = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

export const normalizeTimes = (value: unknown) =>
  Array.from(new Set((Array.isArray(value) ? value : []).filter(isTime))).sort();

export const normalizeDays = (value: unknown) => {
  const days = Array.from(new Set((Array.isArray(value) ? value : []).filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6))).sort((a, b) => a - b);
  return days.length === 7 ? [] : days;
};

export const normalizeWater = (value: unknown): WaterSettings => {
  const source = isRecord(value) ? value : {};
  const reminderSource = isRecord(source.reminder) ? source.reminder : {};
  const start = isTime(reminderSource.start) ? reminderSource.start : '09:00';
  // An end before the start is a window that crosses midnight (e.g. 15:00 → 07:00), not an error.
  const end = isTime(reminderSource.end) ? reminderSource.end : '21:00';
  return {
    ...source,
    goalMl: clampInt(source.goalMl, 250, 10000, DEFAULT_GOAL_ML),
    glassMl: clampInt(source.glassMl, 50, 2000, DEFAULT_GLASS_ML),
    unit: source.unit === 'glass' ? 'glass' : 'ml',
    reminder: {
      ...reminderSource,
      enabled: reminderSource.enabled === true,
      everyHours: clampInt(reminderSource.everyHours, 1, 12, 2),
      start,
      end,
    },
  };
};

export const normalizeMedicine = (value: unknown): Medicine | null => {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' && value.id.trim() ? value.id : typeof value.id === 'number' ? String(value.id) : '';
  if (!id) return null;
  const medicine: Medicine = {
    ...value,
    id,
    name: cleanText(value.name, 80) || 'İlaç',
    times: normalizeTimes(value.times),
    days: normalizeDays(value.days),
    createdAt: typeof value.createdAt === 'number' && Number.isFinite(value.createdAt) ? value.createdAt : 0,
  };
  const optionalText = (field: 'dose' | 'notes', max: number) => {
    const text = cleanText(value[field], max);
    if (text) medicine[field] = text;
    else delete medicine[field];
  };
  optionalText('dose', 60);
  optionalText('notes', 300);
  if (isDateKey(value.startDate)) medicine.startDate = value.startDate;
  else delete medicine.startDate;
  if (isDateKey(value.endDate)) medicine.endDate = value.endDate;
  else delete medicine.endDate;
  if (value.remind === true) medicine.remind = true;
  else delete medicine.remind;
  if (value.archived === true) medicine.archived = true;
  else delete medicine.archived;
  return medicine;
};

const normalizeWaterLog = (value: unknown) => {
  const result: Record<string, number[]> = {};
  if (!isRecord(value)) return result;
  Object.entries(value).forEach(([date, entries]) => {
    if (!isDateKey(date)) return;
    const list = (Array.isArray(entries) ? entries : typeof entries === 'number' ? [entries] : [])
      .map(Number)
      .filter((amount) => Number.isFinite(amount) && amount > 0)
      .map((amount) => Math.min(5000, Math.round(amount)));
    if (list.length) result[date] = list;
  });
  return result;
};

const normalizeDoseLog = (value: unknown) => {
  const result: Record<string, Record<string, DoseStatus>> = {};
  if (!isRecord(value)) return result;
  Object.entries(value).forEach(([date, doses]) => {
    if (!isDateKey(date) || !isRecord(doses)) return;
    const clean: Record<string, DoseStatus> = {};
    Object.entries(doses).forEach(([slot, status]) => {
      if (status === 'taken' || status === 'skipped') clean[slot] = status;
    });
    if (Object.keys(clean).length) result[date] = clean;
  });
  return result;
};

export const normalizeRemindersState = (raw: unknown): RemindersState => {
  const source = isRecord(raw) ? raw : {};
  const seen = new Set<string>();
  const medicines: Medicine[] = [];
  (Array.isArray(source.medicines) ? source.medicines : []).forEach((item) => {
    const medicine = normalizeMedicine(item);
    if (!medicine || seen.has(medicine.id)) return;
    seen.add(medicine.id);
    medicines.push(medicine);
  });
  return {
    ...source,
    water: normalizeWater(source.water),
    waterLog: normalizeWaterLog(source.waterLog),
    medicines,
    doseLog: normalizeDoseLog(source.doseLog),
  };
};

export const createMedicineId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// ---------- water ----------

export const waterTotal = (state: RemindersState, date: string) => (state.waterLog[date] || []).reduce((sum, amount) => sum + amount, 0);

export const addWater = (state: RemindersState, date: string, amountMl: number): RemindersState => {
  const amount = Math.round(amountMl);
  if (!Number.isFinite(amount) || amount <= 0) return state;
  return { ...state, waterLog: { ...state.waterLog, [date]: [...(state.waterLog[date] || []), Math.min(5000, amount)] } };
};

/** Removes the last drink of the day (undo / "-1"). */
export const removeLastWater = (state: RemindersState, date: string): RemindersState => {
  const list = state.waterLog[date] || [];
  if (!list.length) return state;
  const waterLog = { ...state.waterLog };
  if (list.length === 1) delete waterLog[date];
  else waterLog[date] = list.slice(0, -1);
  return { ...state, waterLog };
};

export const waterHistory = (state: RemindersState, today: string, days = 7) =>
  Array.from({ length: days }, (_, index) => {
    const date = addDays(today, index - (days - 1));
    const total = waterTotal(state, date);
    return { date, total, percent: state.water.goalMl > 0 ? Math.round((total / state.water.goalMl) * 100) : 0 };
  });

export const formatMl = (ml: number) => (ml >= 1000 ? `${(Math.round(ml / 100) / 10).toString().replace('.', ',')} L` : `${Math.round(ml)} ml`);

export const formatWater = (ml: number, water: WaterSettings, lang: 'tr' | 'en' = 'tr') => {
  if (water.unit !== 'glass') return formatMl(ml);
  const glasses = Math.round((ml / water.glassMl) * 10) / 10;
  const text = String(glasses).replace('.', lang === 'en' ? '.' : ',');
  return lang === 'en' ? `${text} glass${glasses === 1 ? '' : 'es'}` : `${text} bardak`;
};

/** True when the water reminder window crosses midnight (end earlier than start, e.g. 15:00 → 07:00). */
export const isOvernightWindow = (start: string, end: string) => timeToMinutes(end) < timeToMinutes(start);

/**
 * Reminder times of the water reminder: start, start + N h, … up to the end time. A window that
 * crosses midnight (end before start) continues into the next morning, e.g. 15:00–07:00 every 3 h
 * → 15:00, 18:00, 21:00, 00:00, 03:00, 06:00. Same start and end → one reminder.
 */
export const waterReminderTimes = (water: WaterSettings) => {
  const start = timeToMinutes(water.reminder.start);
  let end = timeToMinutes(water.reminder.end);
  if (end < start) end += 24 * 60;
  const step = Math.max(1, water.reminder.everyHours) * 60;
  const times: string[] = [];
  for (let minute = start; minute <= end && times.length < 24; minute += step) times.push(minutesToTime(minute % (24 * 60)));
  return times;
};

// ---------- medicines ----------

export const isMedicineActiveOn = (medicine: Medicine, date: string) =>
  !medicine.archived
  && (!medicine.startDate || date >= medicine.startDate)
  && (!medicine.endDate || date <= medicine.endDate)
  && (medicine.days.length === 0 || medicine.days.includes(weekdayOf(date)));

export const doseSlot = (medicineId: string, time: string) => `${medicineId}|${time}`;

export type DoseItem = { medicine: Medicine; time: string; slot: string; status: DoseStatus | null };

export const dosesOn = (state: RemindersState, date: string): DoseItem[] => {
  const log = state.doseLog[date] || {};
  const items: DoseItem[] = [];
  state.medicines.forEach((medicine) => {
    if (!isMedicineActiveOn(medicine, date)) return;
    medicine.times.forEach((time) => {
      const slot = doseSlot(medicine.id, time);
      items.push({ medicine, time, slot, status: log[slot] || null });
    });
  });
  return items.sort((a, b) => a.time.localeCompare(b.time) || a.medicine.name.localeCompare(b.medicine.name, 'tr'));
};

/** Sets (or with null clears) the status of one dose. */
export const setDoseStatus = (state: RemindersState, date: string, slot: string, status: DoseStatus | null): RemindersState => {
  const day = { ...(state.doseLog[date] || {}) };
  if (status) day[slot] = status;
  else delete day[slot];
  const doseLog = { ...state.doseLog };
  if (Object.keys(day).length) doseLog[date] = day;
  else delete doseLog[date];
  return { ...state, doseLog };
};

export type AdherenceDay = { date: string; expected: number; taken: number; skipped: number };

/**
 * Taken / planned doses over the last `days` days. Today counts only doses that already have a
 * status or whose time has passed (`nowMinutesToday`), so a later dose is never a miss yet.
 */
export const adherence = (state: RemindersState, today: string, days = 7, nowMinutesToday = 24 * 60) => {
  const list: AdherenceDay[] = [];
  let expected = 0;
  let taken = 0;
  for (let index = days - 1; index >= 0; index -= 1) {
    const date = addDays(today, -index);
    const doses = dosesOn(state, date).filter((dose) => {
      if (date !== today) return true;
      return dose.status !== null || timeToMinutes(dose.time) <= nowMinutesToday;
    });
    const day: AdherenceDay = {
      date,
      expected: doses.length,
      taken: doses.filter((dose) => dose.status === 'taken').length,
      skipped: doses.filter((dose) => dose.status === 'skipped').length,
    };
    expected += day.expected;
    taken += day.taken;
    list.push(day);
  }
  return { days: list, expected, taken, percent: expected > 0 ? Math.round((taken / expected) * 100) : null };
};

export const describeDays = (days: number[], lang: 'tr' | 'en' = 'tr') => {
  if (!days.length) return lang === 'en' ? 'Every day' : 'Her gün';
  const names = lang === 'en' ? WEEKDAY_SHORT_EN : WEEKDAY_SHORT_TR;
  return WEEK_ORDER.filter((day) => days.includes(day)).map((day) => names[day]).join(', ');
};

export const upsertMedicine = (state: RemindersState, medicine: Medicine): RemindersState => ({
  ...state,
  medicines: state.medicines.some((item) => item.id === medicine.id)
    ? state.medicines.map((item) => (item.id === medicine.id ? medicine : item))
    : [...state.medicines, medicine],
});

export type RemovedMedicine = { medicine: Medicine; index: number };

/** Removes the medicine; its dose history stays in doseLog (so an undo restores everything). */
export const removeMedicine = (state: RemindersState, medicineId: string): { state: RemindersState; removed: RemovedMedicine | null } => {
  const index = state.medicines.findIndex((medicine) => medicine.id === medicineId);
  if (index < 0) return { state, removed: null };
  return { state: { ...state, medicines: state.medicines.filter((medicine) => medicine.id !== medicineId) }, removed: { medicine: state.medicines[index], index } };
};

export const restoreMedicine = (state: RemindersState, removed: RemovedMedicine): RemindersState => {
  if (state.medicines.some((medicine) => medicine.id === removed.medicine.id)) return state;
  const medicines = [...state.medicines];
  medicines.splice(Math.min(removed.index, medicines.length), 0, removed.medicine);
  return { ...state, medicines };
};

// ---------- notification plan (used by the mobile app) ----------

export const REMINDER_NOTIFICATION_PREFIX = 'reminder-';

export type PlannedReminder = {
  /** Always starts with REMINDER_NOTIFICATION_PREFIX. */
  id: string;
  /** daily: every day at hour:minute · weekly: on `weekday` (0 = Sunday) · date: once on `date`. */
  kind: 'daily' | 'weekly' | 'date';
  hour: number;
  minute: number;
  weekday?: number;
  date?: string;
  title: string;
  body: string;
};

export type ReminderPlanOptions = {
  lang?: 'tr' | 'en';
  /** Max notifications to plan (iOS keeps only 64 pending for the whole app). */
  maxCount?: number;
  /** One-time notifications are planned this many days ahead (incl. today). */
  dateWindowDays?: number;
};

/**
 * What should be scheduled right now. Every medicine dose is a one-time notification for its exact
 * day inside the window (today … today + dateWindowDays - 1), so a dose already marked "Aldım" or
 * "Atla" (doseLog) — or a time that already passed today — is simply not scheduled. (A repeating
 * daily trigger cannot skip one day, which made a taken dose still ring.) The window rolls forward
 * on every re-plan: when the data changes, when the app starts / returns to the foreground and when
 * the screen opens. The water reminder keeps repeating daily. When `maxCount` is reached, water
 * slots are kept and the latest medicine doses are dropped first.
 */
export const planReminderNotifications = (state: RemindersState, today: string, nowMinutesToday: number, options: ReminderPlanOptions = {}): PlannedReminder[] => {
  const lang = options.lang || 'tr';
  const maxCount = Math.max(0, options.maxCount ?? 60);
  const windowDays = Math.max(1, options.dateWindowDays ?? 7);
  const windowEnd = addDays(today, windowDays - 1);
  const medicineTitle = lang === 'en' ? '💊 Medicine time' : '💊 İlaç zamanı';
  const oneTime: PlannedReminder[] = [];

  state.medicines.forEach((medicine) => {
    if (medicine.archived || !medicine.remind || !medicine.times.length) return;
    if (medicine.endDate && medicine.endDate < today) return;
    medicine.times.forEach((time) => {
      const hour = Number(time.slice(0, 2));
      const minute = Number(time.slice(3, 5));
      const hhmm = time.replace(':', '');
      const body = `${medicine.name}${medicine.dose ? ` · ${medicine.dose}` : ''} (${time})`;
      const base = `${REMINDER_NOTIFICATION_PREFIX}med-${medicine.id}-${hhmm}`;
      const slot = doseSlot(medicine.id, time);
      for (let date = today; date <= windowEnd; date = addDays(date, 1)) {
        if (!isMedicineActiveOn(medicine, date)) continue;
        if (date === today && hour * 60 + minute <= nowMinutesToday) continue;
        // Already marked taken or skipped: no reminder for this dose.
        if (state.doseLog[date]?.[slot]) continue;
        oneTime.push({ id: `${base}-${date.replace(/-/g, '')}`, kind: 'date', hour, minute, date, title: medicineTitle, body });
      }
    });
  });

  const sortKey = (item: PlannedReminder) => `${item.date || ''}${String(item.hour).padStart(2, '0')}${String(item.minute).padStart(2, '0')}${item.id}`;
  oneTime.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const medicines = oneTime;

  const water: PlannedReminder[] = [];
  if (state.water.reminder.enabled) {
    const title = lang === 'en' ? '💧 Time to drink water' : '💧 Su içme zamanı';
    const body = lang === 'en'
      ? `Daily goal: ${formatWater(state.water.goalMl, state.water, 'en')}`
      : `Günlük hedef: ${formatWater(state.water.goalMl, state.water, 'tr')}`;
    waterReminderTimes(state.water).forEach((time) => {
      water.push({ id: `${REMINDER_NOTIFICATION_PREFIX}water-${time.replace(':', '')}`, kind: 'daily', hour: Number(time.slice(0, 2)), minute: Number(time.slice(3, 5)), title, body });
    });
  }

  // Water first in the budget (a handful of daily slots), then the soonest medicine doses.
  const keptWater = water.slice(0, maxCount);
  return [...medicines.slice(0, Math.max(0, maxCount - keptWater.length)), ...keptWater];
};
