import type { CustomEvent, EventRecurrence } from '@/utils/calendar/types';
import { getCanonicalUntilDateKey, normalizeCalendarEvent, normalizeCanonicalRecurrence } from '@/utils/calendar/normalize';

const RRULE_WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
const RRULE_CODE_TO_JS_DAY: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

const getRRuleWeekdayCode = (dateKey: string) => {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return 'MO';
  return RRULE_WEEKDAY_CODES[parsed.getDay()] || 'MO';
};


export const getLocalDateString = (date: Date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const formatShortCalendarDate = (value: string, _language: 'tr' | 'en') => {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, (month || 1) - 1, day || 1);
  if (Number.isNaN(date.getTime())) return value;
  return `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}.${date.getFullYear()}`;
};

export const formatShortCalendarDateRange = (startValue: string, language: 'tr' | 'en', endValue?: string) => {
  if (!endValue || endValue === startValue) return formatShortCalendarDate(startValue, language);
  return `${formatShortCalendarDate(startValue, language)} - ${formatShortCalendarDate(endValue, language)}`;
};

export const addDaysToDateKey = (dateKey: string, days: number) => {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(year, (month || 1) - 1, day || 1);
  if (Number.isNaN(date.getTime())) return dateKey;
  date.setDate(date.getDate() + days);
  return getLocalDateString(date);
};

export const parseTimeToMinutes = (value?: string) => {
  if (!value || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(value)) return null;
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
};

export const buildMonthGridDateKeys = (year: number, monthIndex: number) => {
  const firstDay = new Date(year, monthIndex, 1);
  const jsWeekday = firstDay.getDay();
  const mondayOffset = jsWeekday === 0 ? -6 : 1 - jsWeekday;
  const gridStart = new Date(year, monthIndex, 1 + mondayOffset);
  return Array.from({ length: 42 }).map((_, index) => {
    const date = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index);
    return {
      dateKey: getLocalDateString(date),
      inCurrentMonth: date.getMonth() === monthIndex,
      dayNumber: date.getDate(),
    };
  });
};

/**
 * Canonical stored shape of a custom event. The rules live in utils/calendar/normalize.ts, which is kept
 * byte-identical with the web app (src/pages/takvim/normalize.ts) so both apps write exactly the same JSON.
 */
export const normalizeCustomEvent = (event: CustomEvent): CustomEvent => normalizeCalendarEvent(event);


export const isDateInRangeInclusive = (dateKey: string, startDate: string, endDate?: string) => {
  const normalizedEnd = endDate && endDate >= startDate ? endDate : startDate;
  return dateKey >= startDate && dateKey <= normalizedEnd;
};

export const getRangeEndDate = (event: Pick<CustomEvent, 'date' | 'endDate'>) => (
  event.endDate && event.endDate >= event.date ? event.endDate : event.date
);

export const parseDateKey = (value: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, (month || 1) - 1, day || 1);
  if (Number.isNaN(date.getTime())) return null;
  if (date.getFullYear() !== year || date.getMonth() + 1 !== month || date.getDate() !== day) return null;
  return date;
};

const dateKeyToUtcDayNumber = (dateKey: string) => {
  const [year, month, day] = dateKey.split('-').map(Number);
  if (!year || !month || !day) return NaN;
  return Math.round(Date.UTC(year, month - 1, day) / 86400000);
};

export const getDayDifference = (startDateKey: string, endDateKey: string) => {
  if (!parseDateKey(startDateKey) || !parseDateKey(endDateKey)) return 0;
  const diff = dateKeyToUtcDayNumber(endDateKey) - dateKeyToUtcDayNumber(startDateKey);
  return Number.isFinite(diff) ? Math.max(0, diff) : 0;
};

/** Signed day difference (end - start); 0 for invalid input. */
const getSignedDayDifference = (startDateKey: string, endDateKey: string) => {
  const diff = dateKeyToUtcDayNumber(endDateKey) - dateKeyToUtcDayNumber(startDateKey);
  return Number.isFinite(diff) ? diff : 0;
};

const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/**
 * Date of a fixed annual (month/day) entry in a given year. 29 February falls back to
 * 28 February in non-leap years so birthdays on that day are never lost.
 */
export const resolveFixedAnnualDateForYear = (month: string | number, day: string | number, year: number) => {
  const monthNumber = Number(month);
  let dayNumber = Number(day);
  if (!Number.isInteger(monthNumber) || !Number.isInteger(dayNumber) || monthNumber < 1 || monthNumber > 12 || dayNumber < 1) return null;
  if (monthNumber === 2 && dayNumber === 29 && !isLeapYear(year)) dayNumber = 28;
  const candidate = new Date(year, monthNumber - 1, dayNumber);
  if (candidate.getMonth() !== monthNumber - 1 || candidate.getDate() !== dayNumber) return null;
  return getLocalDateString(candidate);
};

/** ISO-8601 week number (weeks start on Monday, week 1 contains the first Thursday). */
export const getIsoWeekNumber = (dateKey: string) => {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return 0;
  const target = new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()));
  const dayNumber = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
};

type RecurrenceJson = NonNullable<EventRecurrence['json']>;

const RRULE_MONDAY_FIRST_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
const MAX_RULE_ITERATIONS = 20000;

const daysInMonth = (year: number, monthIndex: number) => new Date(year, monthIndex + 1, 0).getDate();

/** Day keys in a month matching the weekday codes, optionally reduced by BYSETPOS (negative = from the end). */
const getMonthWeekdayMatches = (year: number, monthIndex: number, codes: readonly string[], setPos?: number) => {
  const wanted = new Set(codes.map((code) => RRULE_CODE_TO_JS_DAY[code]).filter((value) => Number.isInteger(value)));
  if (!wanted.size) return [];
  const matches: string[] = [];
  const total = daysInMonth(year, monthIndex);
  for (let day = 1; day <= total; day += 1) {
    const date = new Date(year, monthIndex, day);
    if (wanted.has(date.getDay())) matches.push(getLocalDateString(date));
  }
  if (typeof setPos !== 'number' || !Number.isInteger(setPos) || setPos === 0) return matches;
  const picked = setPos > 0 ? matches[setPos - 1] : matches[matches.length + setPos];
  return picked ? [picked] : [];
};

const getMonthDayKey = (year: number, monthIndex: number, monthDay: number) => {
  const total = daysInMonth(year, monthIndex);
  const resolvedDay = monthDay < 0 ? total + monthDay + 1 : monthDay;
  if (resolvedDay < 1 || resolvedDay > total) return null;
  return getLocalDateString(new Date(year, monthIndex, resolvedDay));
};

/**
 * Walks the occurrence starts of a recurrence rule in chronological order (RFC 5545 semantics:
 * weekly periods start on Monday, COUNT counts occurrences before EXDATE removal, DTSTART is only
 * an occurrence when it matches the rule). `onStart` returns false to stop early.
 * When the rule has no COUNT the walk fast-forwards close to `fromDate`.
 */
const walkRecurrenceStarts = (
  dtstart: string,
  json: RecurrenceJson,
  untilIso: string | undefined,
  fromDate: string,
  hardEnd: string,
  onStart: (start: string) => boolean,
) => {
  const interval = Math.max(1, Math.floor(Number(json.interval) || 1));
  const count = typeof json.count === 'number' && json.count > 0 ? Math.floor(json.count) : undefined;
  const limit = untilIso && untilIso < hardEnd ? untilIso : hardEnd;
  const base = parseDateKey(dtstart);
  if (!base || limit < dtstart) return;
  const canFastForward = !count && fromDate > dtstart;
  let emitted = 0;
  let iterations = 0;

  // Returns false when the walk must stop.
  const emit = (start: string) => {
    if (start < dtstart) return true;
    if (start > limit) return false;
    emitted += 1;
    if (!onStart(start)) return false;
    return !(count && emitted >= count);
  };

  if (json.freq === 'DAILY') {
    const dayFilter = Array.isArray(json.byDay) && json.byDay.length
      ? new Set(json.byDay.map((code) => RRULE_CODE_TO_JS_DAY[code]).filter((value) => Number.isInteger(value)))
      : null;
    let cursor = dtstart;
    if (canFastForward) {
      const steps = Math.floor(getSignedDayDifference(dtstart, fromDate) / interval);
      if (steps > 0) cursor = addDaysToDateKey(dtstart, steps * interval);
    }
    while (cursor <= limit && iterations < MAX_RULE_ITERATIONS) {
      iterations += 1;
      const matches = !dayFilter || dayFilter.has((parseDateKey(cursor) || base).getDay());
      if (matches && !emit(cursor)) return;
      cursor = addDaysToDateKey(cursor, interval);
    }
    return;
  }

  if (json.freq === 'WEEKLY') {
    const codes = Array.isArray(json.byDay) && json.byDay.length
      ? RRULE_MONDAY_FIRST_CODES.filter((code) => json.byDay!.includes(code))
      : [getRRuleWeekdayCode(dtstart)];
    const mondayOffset = (base.getDay() + 6) % 7;
    const firstWeekStart = addDaysToDateKey(dtstart, -mondayOffset);
    let period = 0;
    if (canFastForward) {
      const periods = Math.floor(getSignedDayDifference(firstWeekStart, fromDate) / (7 * interval));
      if (periods > 0) period = periods;
    }
    while (iterations < MAX_RULE_ITERATIONS) {
      iterations += 1;
      const weekStart = addDaysToDateKey(firstWeekStart, period * 7 * interval);
      if (weekStart > limit) return;
      for (const code of codes) {
        const start = addDaysToDateKey(weekStart, RRULE_MONDAY_FIRST_CODES.indexOf(code as (typeof RRULE_MONDAY_FIRST_CODES)[number]));
        if (start < dtstart) continue;
        if (!emit(start)) return;
      }
      period += 1;
    }
    return;
  }

  if (json.freq === 'MONTHLY') {
    const baseYear = base.getFullYear();
    const baseMonth = base.getMonth();
    let monthOffset = 0;
    if (canFastForward) {
      const from = parseDateKey(fromDate);
      if (from) {
        const monthsBetween = (from.getFullYear() - baseYear) * 12 + (from.getMonth() - baseMonth);
        const steps = Math.floor(Math.max(0, monthsBetween - 1) / interval);
        monthOffset = steps * interval;
      }
    }
    while (iterations < MAX_RULE_ITERATIONS) {
      iterations += 1;
      const monthDate = new Date(baseYear, baseMonth + monthOffset, 1);
      if (getLocalDateString(monthDate) > limit) return;
      const year = monthDate.getFullYear();
      const monthIndex = monthDate.getMonth();
      let starts: string[] = [];
      if (typeof json.byMonthDay === 'number' && json.byMonthDay !== 0) {
        const key = getMonthDayKey(year, monthIndex, json.byMonthDay);
        starts = key ? [key] : [];
      } else if (Array.isArray(json.byDay) && json.byDay.length) {
        starts = getMonthWeekdayMatches(year, monthIndex, json.byDay, json.bySetPos);
      } else {
        const key = getMonthDayKey(year, monthIndex, base.getDate());
        starts = key && Number(key.slice(8, 10)) === base.getDate() ? [key] : [];
      }
      for (const start of starts) {
        if (!emit(start)) return;
      }
      monthOffset += interval;
    }
    return;
  }

  if (json.freq === 'YEARLY') {
    const monthIndex = (typeof json.byMonth === 'number' && json.byMonth >= 1 && json.byMonth <= 12 ? json.byMonth : base.getMonth() + 1) - 1;
    let yearOffset = 0;
    if (canFastForward) {
      const from = parseDateKey(fromDate);
      if (from) {
        const yearsBetween = from.getFullYear() - base.getFullYear();
        const steps = Math.floor(Math.max(0, yearsBetween - 1) / interval);
        yearOffset = steps * interval;
      }
    }
    while (iterations < MAX_RULE_ITERATIONS) {
      iterations += 1;
      const year = base.getFullYear() + yearOffset;
      if (`${year}-01-01` > limit) return;
      let starts: string[] = [];
      if (Array.isArray(json.byDay) && json.byDay.length && typeof json.byMonthDay !== 'number') {
        starts = getMonthWeekdayMatches(year, monthIndex, json.byDay, json.bySetPos);
      } else {
        const monthDay = typeof json.byMonthDay === 'number' && json.byMonthDay !== 0 ? json.byMonthDay : base.getDate();
        const key = getMonthDayKey(year, monthIndex, monthDay);
        // RFC 5545: an invalid date (e.g. 29 Feb in a non-leap year) is skipped, not moved.
        starts = key && (monthDay < 0 || Number(key.slice(8, 10)) === monthDay) ? [key] : [];
      }
      for (const start of starts) {
        if (!emit(start)) return;
      }
      yearOffset += interval;
    }
  }
};

const getEventDurationDays = (event: Pick<CustomEvent, 'date' | 'endDate'>) => (
  event.endDate && event.endDate > event.date ? getDayDifference(event.date, event.endDate) : 0
);

/**
 * Occurrence spans of an event that overlap [windowStart, windowEnd].
 * For recurring events `endDate` is a per-occurrence span (each occurrence lasts endDate - date
 * days); the series itself only ends via UNTIL/COUNT.
 */
export const getEventOccurrenceSpansInWindow = (
  event: CustomEvent,
  windowStart: string,
  windowEnd: string,
  maxOccurrences = 800,
  options?: { ignoreExdates?: boolean },
): Array<{ start: string; end: string }> => {
  const safeWindowStart = windowStart <= windowEnd ? windowStart : windowEnd;
  const safeWindowEnd = windowEnd >= windowStart ? windowEnd : windowStart;
  const recurrence = normalizeCanonicalRecurrence(event.date, event.recurrence);
  const recurrenceJson = recurrence?.json;

  if (!recurrenceJson?.freq) {
    const start = event.date;
    const end = getRangeEndDate(event);
    if (end < safeWindowStart || start > safeWindowEnd) return [];
    return [{ start, end }];
  }

  const durationDays = getEventDurationDays(event);
  const untilIso = getCanonicalUntilDateKey(recurrenceJson.until || recurrence?.until);
  const exceptionSet = options?.ignoreExdates
    ? new Set<string>()
    : new Set((recurrence?.exdates || recurrence?.exceptions || []).filter((dateKey) => /^\d{4}-\d{2}-\d{2}$/.test(dateKey)));
  const result: Array<{ start: string; end: string }> = [];
  const fromDate = addDaysToDateKey(safeWindowStart, -durationDays);

  walkRecurrenceStarts(event.date, recurrenceJson, untilIso, fromDate, safeWindowEnd, (start) => {
    if (exceptionSet.has(start)) return true;
    const end = durationDays > 0 ? addDaysToDateKey(start, durationDays) : start;
    if (end < safeWindowStart) return true;
    if (start > safeWindowEnd) return false;
    result.push({ start, end });
    return result.length < maxOccurrences;
  });

  return result;
};

/**
 * Raw rule occurrence starts (EXDATEs ignored) from the series start through `throughDate`.
 * Used for COUNT-based splitting, where RFC 5545 counts excluded dates too.
 */
export const getRawRecurrenceStartsThrough = (event: CustomEvent, throughDate: string, maxOccurrences = 5000) => (
  getEventOccurrenceSpansInWindow({ ...event, endDate: undefined }, event.date, throughDate, maxOccurrences, { ignoreExdates: true })
    .map((span) => span.start)
);

/** First occurrence span that is ongoing on or starts after `fromDate` (searches up to ~5 years ahead). */
export const getNextOccurrenceSpan = (event: CustomEvent, fromDate: string, horizonDays = 1830) => {
  const spans = getEventOccurrenceSpansInWindow(event, fromDate, addDaysToDateKey(fromDate, horizonDays), 1);
  return spans[0] || null;
};

export const isCustomEventActiveOnDate = (event: CustomEvent, dateKey: string) => (
  getEventOccurrenceSpansInWindow(event, dateKey, dateKey, 500)
    .some((span) => isDateInRangeInclusive(dateKey, span.start, span.end))
);
