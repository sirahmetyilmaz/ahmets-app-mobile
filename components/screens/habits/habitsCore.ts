// Alışkanlıklar (habits) model + pure logic. This file is byte-identical in the web app
// (src/pages/habits/habitsCore.ts) and the mobile app (components/screens/habits/habitsCore.ts).
// No imports on purpose.
//
// Stored under '@Habits:state' (synced):
// {
//   habits: [{ id, name, emoji, color, frequency, target?, unit?, archived?, createdAt, ... }],
//   checkins: { [habitId]: { 'YYYY-MM-DD': count } },
//   ...unknown fields are kept
// }
// frequency: { type: 'daily' } | { type: 'weekdays', days: number[] } (0 = Sunday … 6 = Saturday, like Date#getDay)
//          | { type: 'weekly', times: 1..7 } (N times per Monday–Sunday week)
// target: daily count target (e.g. 8 glasses); a day is "done" when count >= max(1, target).
// Dates are device-local calendar dates.

export const HABITS_KEY = '@Habits:state';

export type HabitFrequency =
  | { type: 'daily' }
  | { type: 'weekdays'; days: number[] }
  | { type: 'weekly'; times: number };

export type Habit = {
  id: string;
  name: string;
  emoji: string;
  color: string;
  frequency: HabitFrequency;
  /** Daily count target (>= 2 makes it a counter habit). */
  target?: number;
  /** Unit of the counter, e.g. "bardak". */
  unit?: string;
  archived?: boolean;
  createdAt: number;
  /** Local start date (YYYY-MM-DD); history before it is not counted as missed. */
  startDate?: string;
  [key: string]: unknown;
};

export type HabitCheckins = Record<string, Record<string, number>>;

export type HabitsState = {
  habits: Habit[];
  checkins: HabitCheckins;
  [key: string]: unknown;
};

export const HABIT_COLORS = ['#63A9FF', '#22C55E', '#F59E0B', '#EF4444', '#A855F7', '#EC4899', '#14B8A6', '#F97316'];
export const HABIT_EMOJIS = ['✅', '💧', '🏃', '📚', '🧘', '💪', '🥗', '😴', '🦷', '💊', '✍️', '🚭', '🎸', '🧹', '🌿', '🙏'];
/** Monday-first display order of weekday numbers (0 = Sunday). */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const WEEKDAY_SHORT_TR = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
export const WEEKDAY_SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_LETTER_TR = ['P', 'P', 'S', 'Ç', 'P', 'C', 'C'];
export const WEEKDAY_LETTER_EN = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_COUNT = 9999;
const MAX_HISTORY_DAYS = 3 * 366;

// ---------- dates ----------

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

export const daysBetween = (from: string, to: string) => Math.round((keyToUtc(to) - keyToUtc(from)) / 86400000);

/** 0 = Sunday … 6 = Saturday. */
export const weekdayOf = (key: string) => new Date(keyToUtc(key)).getUTCDay();

/** Monday of the week containing `key`. */
export const weekStart = (key: string) => addDays(key, -((weekdayOf(key) + 6) % 7));

export const formatDayMonth = (key: string) => `${key.slice(8, 10)}.${key.slice(5, 7)}`;

// ---------- normalize ----------

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const cleanText = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

const normalizeDays = (value: unknown) => {
  const list = Array.isArray(value) ? value : [];
  const days = Array.from(new Set(list.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6)));
  return days.sort((a, b) => a - b);
};

export const normalizeFrequency = (value: unknown): HabitFrequency => {
  if (!isRecord(value)) return { type: 'daily' };
  if (value.type === 'weekdays') {
    const days = normalizeDays(value.days);
    // No day or all seven days: the same as every day.
    if (days.length === 0 || days.length === 7) return { ...value, type: 'daily' } as HabitFrequency;
    return { ...value, type: 'weekdays', days } as HabitFrequency;
  }
  if (value.type === 'weekly') {
    const times = Number(value.times);
    return { ...value, type: 'weekly', times: Number.isFinite(times) ? Math.min(7, Math.max(1, Math.round(times))) : 3 } as HabitFrequency;
  }
  return { ...value, type: 'daily' } as HabitFrequency;
};

export const normalizeHabit = (value: unknown, index = 0): Habit | null => {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' && value.id.trim() ? value.id : typeof value.id === 'number' ? String(value.id) : '';
  if (!id) return null;
  const habit: Habit = {
    ...value,
    id,
    name: cleanText(value.name, 80) || 'Alışkanlık',
    emoji: cleanText(value.emoji, 16) || '✅',
    color: typeof value.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.color) ? value.color : HABIT_COLORS[index % HABIT_COLORS.length],
    frequency: normalizeFrequency(value.frequency),
    createdAt: typeof value.createdAt === 'number' && Number.isFinite(value.createdAt) ? value.createdAt : 0,
  };
  const target = Number(value.target);
  if (Number.isFinite(target) && target >= 2) habit.target = Math.min(MAX_COUNT, Math.round(target));
  else delete habit.target;
  const unit = cleanText(value.unit, 20);
  if (unit) habit.unit = unit;
  else delete habit.unit;
  if (value.archived === true) habit.archived = true;
  else delete habit.archived;
  if (isDateKey(value.startDate)) habit.startDate = value.startDate;
  else delete habit.startDate;
  return habit;
};

const normalizeCheckins = (value: unknown): HabitCheckins => {
  const result: HabitCheckins = {};
  if (!isRecord(value)) return result;
  Object.entries(value).forEach(([habitId, days]) => {
    if (!isRecord(days)) return;
    const clean: Record<string, number> = {};
    Object.entries(days).forEach(([dateKey, raw]) => {
      if (!isDateKey(dateKey)) return;
      const count = raw === true ? 1 : Number(raw);
      if (Number.isFinite(count) && count > 0) clean[dateKey] = Math.min(MAX_COUNT, Math.round(count));
    });
    result[habitId] = clean;
  });
  return result;
};

export const normalizeHabitsState = (raw: unknown): HabitsState => {
  const source = isRecord(raw) ? raw : {};
  const seen = new Set<string>();
  const habits: Habit[] = [];
  (Array.isArray(source.habits) ? source.habits : []).forEach((item, index) => {
    const habit = normalizeHabit(item, index);
    if (!habit || seen.has(habit.id)) return;
    seen.add(habit.id);
    habits.push(habit);
  });
  return { ...source, habits, checkins: normalizeCheckins(source.checkins) };
};

export const createHabitId = () => `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// ---------- queries ----------

export const habitGoal = (habit: Habit) => Math.max(1, habit.target || 1);

export const isCounterHabit = (habit: Habit) => habitGoal(habit) > 1;

export const countOn = (state: HabitsState, habitId: string, dateKey: string) => state.checkins[habitId]?.[dateKey] || 0;

export const isDoneOn = (habit: Habit, state: HabitsState, dateKey: string) => countOn(state, habit.id, dateKey) >= habitGoal(habit);

/** Is the habit expected on that day? Weekly-count habits can be done on any day. */
export const isScheduledOn = (habit: Habit, dateKey: string) =>
  habit.frequency.type !== 'weekdays' || habit.frequency.days.includes(weekdayOf(dateKey));

/** First day that counts for statistics: start date, creation date or the first check-in. */
export const habitFirstDay = (habit: Habit, state: HabitsState, today: string) => {
  const candidates: string[] = [];
  if (habit.startDate) candidates.push(habit.startDate);
  if (habit.createdAt > 0) candidates.push(toDateKey(new Date(habit.createdAt)));
  const days = Object.keys(state.checkins[habit.id] || {});
  days.forEach((day) => candidates.push(day));
  let first = candidates.length ? candidates.reduce((min, day) => (day < min ? day : min)) : today;
  if (first > today) first = today;
  const floor = addDays(today, -MAX_HISTORY_DAYS);
  return first < floor ? floor : first;
};

export const weekDoneCount = (habit: Habit, state: HabitsState, mondayKey: string) => {
  let done = 0;
  for (let offset = 0; offset < 7; offset += 1) if (isDoneOn(habit, state, addDays(mondayKey, offset))) done += 1;
  return done;
};

export type StreakInfo = { current: number; best: number; unit: 'day' | 'week' };

/**
 * Current and best streak. Daily / weekday habits count consecutive scheduled days (unscheduled
 * days are skipped); an unfinished today does not break the streak. Weekly-count habits count
 * consecutive weeks that reached the goal; the running week only adds once it is reached.
 */
export const habitStreak = (habit: Habit, state: HabitsState, today: string): StreakInfo => {
  const first = habitFirstDay(habit, state, today);
  if (habit.frequency.type === 'weekly') {
    const times = habit.frequency.times;
    const thisWeek = weekStart(today);
    const firstWeek = weekStart(first);
    let best = 0;
    let run = 0;
    for (let week = firstWeek; week <= thisWeek; week = addDays(week, 7)) {
      const met = weekDoneCount(habit, state, week) >= times;
      if (met) {
        run += 1;
        if (run > best) best = run;
      } else if (week !== thisWeek) {
        run = 0;
      }
    }
    // `run` now holds the streak ending at the running week (or the previous one while it is open).
    return { current: run, best, unit: 'week' };
  }
  let best = 0;
  let run = 0;
  for (let day = first; day <= today; day = addDays(day, 1)) {
    if (!isScheduledOn(habit, day)) continue;
    if (isDoneOn(habit, state, day)) {
      run += 1;
      if (run > best) best = run;
    } else if (day !== today) {
      run = 0;
    }
  }
  return { current: run, best, unit: 'day' };
};

export type CompletionInfo = { done: number; expected: number; percent: number | null };

/**
 * Completion over the last `days` days (default 30), from the habit's first day. Today only counts
 * once it is done. Weekly-count habits: done days (max N per week) / N per week, the running week
 * only up to what is already done.
 */
export const habitCompletion = (habit: Habit, state: HabitsState, today: string, days = 30): CompletionInfo => {
  const first = habitFirstDay(habit, state, today);
  let from = addDays(today, -(days - 1));
  if (from < first) from = first;
  let done = 0;
  let expected = 0;
  if (habit.frequency.type === 'weekly') {
    const times = habit.frequency.times;
    for (let week = weekStart(from); week <= today; week = addDays(week, 7)) {
      let weekDone = 0;
      let weekDays = 0;
      for (let offset = 0; offset < 7; offset += 1) {
        const day = addDays(week, offset);
        if (day < from || day > today) continue;
        weekDays += 1;
        if (isDoneOn(habit, state, day)) weekDone += 1;
      }
      if (week === weekStart(today)) {
        // The running week is still open: only what is already done counts (never as a miss).
        const counted = Math.min(times, weekDone);
        expected += counted;
        done += counted;
      } else {
        // A week cut by the window start expects a proportional share of the goal.
        const weekExpected = Math.max(1, Math.round((times * weekDays) / 7));
        expected += weekExpected;
        done += Math.min(weekDone, weekExpected);
      }
    }
  } else {
    for (let day = from; day <= today; day = addDays(day, 1)) {
      if (!isScheduledOn(habit, day)) continue;
      const isDone = isDoneOn(habit, state, day);
      if (day === today && !isDone) continue;
      expected += 1;
      if (isDone) done += 1;
    }
  }
  return { done, expected, percent: expected > 0 ? Math.round((done / expected) * 100) : null };
};

export type HeatCellState = 'done' | 'partial' | 'missed' | 'off' | 'future' | 'before';
export type HeatCell = { date: string; state: HeatCellState; count: number };

/** `weeks` columns (Monday-first, oldest first) of 7 cells each, ending with the current week. */
export const habitHeatmap = (habit: Habit, state: HabitsState, today: string, weeks = 12): HeatCell[][] => {
  const first = habitFirstDay(habit, state, today);
  const lastMonday = weekStart(today);
  const columns: HeatCell[][] = [];
  for (let column = weeks - 1; column >= 0; column -= 1) {
    const monday = addDays(lastMonday, -7 * column);
    const cells: HeatCell[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const date = addDays(monday, offset);
      const count = countOn(state, habit.id, date);
      let cellState: HeatCellState;
      if (date > today) cellState = 'future';
      else if (count >= habitGoal(habit)) cellState = 'done';
      else if (count > 0) cellState = 'partial';
      else if (date < first) cellState = 'before';
      else if (!isScheduledOn(habit, date) || habit.frequency.type === 'weekly') cellState = 'off';
      else if (date === today) cellState = 'off';
      else cellState = 'missed';
      cells.push({ date, state: cellState, count });
    }
    columns.push(cells);
  }
  return columns;
};

/** The 7 days (Monday–Sunday) of the current week. */
export const currentWeekDays = (today: string) => {
  const monday = weekStart(today);
  return Array.from({ length: 7 }, (_, offset) => addDays(monday, offset));
};

export const describeFrequency = (habit: Habit, lang: 'tr' | 'en' = 'tr') => {
  const frequency = habit.frequency;
  if (frequency.type === 'weekly') return lang === 'en' ? `${frequency.times}× a week` : `Haftada ${frequency.times} kez`;
  if (frequency.type === 'weekdays') {
    const names = lang === 'en' ? WEEKDAY_SHORT_EN : WEEKDAY_SHORT_TR;
    const ordered = WEEK_ORDER.filter((day) => frequency.days.includes(day));
    if (ordered.length === 5 && !ordered.includes(0) && !ordered.includes(6)) return lang === 'en' ? 'Weekdays' : 'Hafta içi';
    if (ordered.length === 2 && ordered.includes(0) && ordered.includes(6)) return lang === 'en' ? 'Weekends' : 'Hafta sonu';
    return ordered.map((day) => names[day]).join(', ');
  }
  return lang === 'en' ? 'Every day' : 'Her gün';
};

export const describeStreak = (count: number, unit: 'day' | 'week', lang: 'tr' | 'en' = 'tr') =>
  lang === 'en' ? `${count} ${unit === 'week' ? (count === 1 ? 'week' : 'weeks') : count === 1 ? 'day' : 'days'}` : `${count} ${unit === 'week' ? 'hafta' : 'gün'}`;

// ---------- updates (return a new state) ----------

/** Sets the count of a day (0 removes it). Keeps every other field. */
export const setCount = (state: HabitsState, habitId: string, dateKey: string, count: number): HabitsState => {
  const current = state.checkins[habitId] || {};
  const next = { ...current };
  const clean = Math.max(0, Math.min(MAX_COUNT, Math.round(count)));
  if (clean > 0) next[dateKey] = clean;
  else delete next[dateKey];
  return { ...state, checkins: { ...state.checkins, [habitId]: next } };
};

/** One tap: plain habits toggle done/undone; counter habits add one (use setCount to lower it). */
export const tapHabit = (state: HabitsState, habit: Habit, dateKey: string): HabitsState => {
  const count = countOn(state, habit.id, dateKey);
  if (!isCounterHabit(habit)) return setCount(state, habit.id, dateKey, count >= 1 ? 0 : 1);
  return setCount(state, habit.id, dateKey, count + 1);
};

export const upsertHabit = (state: HabitsState, habit: Habit): HabitsState => ({
  ...state,
  habits: state.habits.some((item) => item.id === habit.id) ? state.habits.map((item) => (item.id === habit.id ? habit : item)) : [...state.habits, habit],
});

export const moveHabit = (state: HabitsState, habitId: string, direction: -1 | 1): HabitsState => {
  const visible = state.habits.filter((habit) => !habit.archived);
  const index = visible.findIndex((habit) => habit.id === habitId);
  const neighbour = visible[index + direction];
  if (index < 0 || !neighbour) return state;
  const habits = [...state.habits];
  const a = habits.findIndex((habit) => habit.id === habitId);
  const b = habits.findIndex((habit) => habit.id === neighbour.id);
  [habits[a], habits[b]] = [habits[b], habits[a]];
  return { ...state, habits };
};

export type RemovedHabit = { habit: Habit; index: number; checkins?: Record<string, number> };

export const removeHabit = (state: HabitsState, habitId: string): { state: HabitsState; removed: RemovedHabit | null } => {
  const index = state.habits.findIndex((habit) => habit.id === habitId);
  if (index < 0) return { state, removed: null };
  const checkins = { ...state.checkins };
  const removedCheckins = checkins[habitId];
  delete checkins[habitId];
  return {
    state: { ...state, habits: state.habits.filter((habit) => habit.id !== habitId), checkins },
    removed: { habit: state.habits[index], index, checkins: removedCheckins },
  };
};

/** Undo of removeHabit: puts the habit back (if still missing) and merges its check-ins. */
export const restoreHabit = (state: HabitsState, removed: RemovedHabit): HabitsState => {
  if (state.habits.some((habit) => habit.id === removed.habit.id)) return state;
  const habits = [...state.habits];
  habits.splice(Math.min(removed.index, habits.length), 0, removed.habit);
  const checkins = { ...state.checkins };
  if (removed.checkins) checkins[removed.habit.id] = { ...removed.checkins, ...(checkins[removed.habit.id] || {}) };
  return { ...state, habits, checkins };
};

export type TodayItem = { habit: Habit; count: number; goal: number; done: boolean; due: boolean; weekDone?: number };

/** Active habits for today: due ones first (in user order), then the ones not planned for today. */
export const todayItems = (state: HabitsState, today: string): TodayItem[] => {
  const monday = weekStart(today);
  const items = state.habits
    .filter((habit) => !habit.archived)
    .map((habit) => {
      const count = countOn(state, habit.id, today);
      const goal = habitGoal(habit);
      const item: TodayItem = { habit, count, goal, done: count >= goal, due: isScheduledOn(habit, today) };
      if (habit.frequency.type === 'weekly') {
        const weekDone = weekDoneCount(habit, state, monday);
        item.weekDone = weekDone;
        if (weekDone >= habit.frequency.times && !item.done) item.due = false;
      }
      return item;
    });
  return [...items.filter((item) => item.due), ...items.filter((item) => !item.due)];
};

export const todaySummary = (state: HabitsState, today: string) => {
  const due = todayItems(state, today).filter((item) => item.due);
  return { total: due.length, done: due.filter((item) => item.done).length };
};
