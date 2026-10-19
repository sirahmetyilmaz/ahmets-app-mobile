/*
 * Canonical normalizer for calendar custom events (@TakvimScreen:customEvents).
 *
 * KEEP THIS FILE IDENTICAL in both apps:
 *   web:    src/pages/takvim/normalize.ts
 *   mobile: utils/calendar/normalize.ts
 *
 * Both apps sync the same JSON string. If the two apps normalized an event differently, each app
 * would rewrite (and re-upload) the other's data forever. So the rules below are the single
 * definition of the stored shape, they are idempotent (normalize(normalize(x)) === normalize(x))
 * and dependency-free.
 *
 * Rules:
 * - All-day events store no `time` / `endTime` (old data with time "Tüm gün" is still accepted).
 * - A present `notifications` array (even []) is authoritative. The legacy `reminders` field is
 *   never written or rewritten here (kept as-is for old clients); it is only converted into
 *   `notifications` when an event has no notifications array at all.
 * - recurrence.json is the source of truth; label / rrule / mirror fields are rebuilt from it.
 *   Weekday lists are sorted Monday-first.
 * - Legacy recurring events used `endDate` as the SERIES END. New editors write
 *   `endDateIsSpan: true` when `endDate` is the per-occurrence span. A recurring event with an
 *   endDate after its date, no until/count and no marker is migrated: until = endDate, endDate removed.
 */

export type CanonicalRecurrenceJson = {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval?: number;
  byDay?: string[];
  bySetPos?: number;
  byMonth?: number;
  byMonthDay?: number;
  until?: string;
  count?: number;
};

export type CanonicalRecurrence = {
  label?: string;
  rrule?: string;
  exdates?: string[];
  json?: CanonicalRecurrenceJson;
  freq?: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval?: number;
  until?: string;
  count?: number;
  byWeekDays?: number[];
  byDay?: string[];
  bySetPos?: number;
  byMonth?: number;
  byMonthDay?: number;
  exceptions?: string[];
};

export type CanonicalNotification =
  | { type: 'notification'; offsetMinutes: number }
  | { type: 'notification'; daysBefore: number; atTime: string };

export type CanonicalReminder = { amount: number; unit: 'minute' | 'hour' | 'day' };

export type CalendarEventShape = {
  id: string;
  date: string;
  title: string;
  description?: string;
  time?: string;
  endDate?: string;
  endTime?: string;
  allDay?: boolean;
  recurrence?: CanonicalRecurrence;
  reminders?: CanonicalReminder[];
  notifications?: CanonicalNotification[];
  collectionId?: string;
  isImportant?: boolean;
  /** true: on a recurring event, endDate is the length of every occurrence (new editors). */
  endDateIsSpan?: boolean;
};

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_MINUTE_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const TIME_RANGE_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;
const ALL_DAY_TIME_LABELS = ['tüm gün', 'tum gün', 'all day'];
const COLLECTION_IDS = ['personal', 'family', 'work', 'health'];
const SUNDAY_FIRST_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
const MONDAY_FIRST_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
const RECURRENCE_FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const;
const LEGACY_FREQS = ['daily', 'weekly', 'monthly', 'yearly'] as const;
const MONTH_NAMES_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const WEEKDAY_LABELS_TR: Record<string, string> = {
  MO: 'Pazartesi',
  TU: 'Salı',
  WE: 'Çarşamba',
  TH: 'Perşembe',
  FR: 'Cuma',
  SA: 'Cumartesi',
  SU: 'Pazar',
};

export const CANONICAL_UNTITLED_EVENT_TITLE = 'Başlıksız';
export const CANONICAL_ALL_DAY_REMINDER_TIME = '09:00';

const pad2 = (value: number) => String(value).padStart(2, '0');

const getTodayDateKeyLocal = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
};

/** Local Date for a YYYY-MM-DD key (deterministic, never "today"). */
const dateFromKey = (dateKey: string) => {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(year || 2000, (month || 1) - 1, day || 1);
};

const toFiniteNumber = (value: unknown) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

const toInteger = (value: unknown) => {
  const parsed = toFiniteNumber(value);
  return parsed === undefined ? undefined : Math.trunc(parsed);
};

export const isCanonicalHourMinute = (value: unknown): value is string =>
  typeof value === 'string' && HOUR_MINUTE_PATTERN.test(value);

export const isAllDayTimeLabel = (value: unknown) =>
  typeof value === 'string' && ALL_DAY_TIME_LABELS.includes(value.trim().toLocaleLowerCase('tr-TR'));

/** Date part of a stored UNTIL value: YYYY-MM-DD, YYYYMMDD or YYYYMMDDTHHMM[SS][Z]. */
export const getCanonicalUntilDateKey = (until: unknown) => {
  if (typeof until !== 'string') return undefined;
  const trimmed = until.trim();
  if (DATE_KEY_PATTERN.test(trimmed)) return trimmed;
  const match = trimmed.match(/^(\d{4})(\d{2})(\d{2})(?:T\d{4}(?:\d{2})?Z?)?$/i);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : undefined;
};

/** Stored UNTIL format for a series that ends on dateKey (inclusive). */
export const toCanonicalUntilValue = (dateKey: string) => `${dateKey.replace(/-/g, '')}T235900Z`;

export const sortWeekdayCodesMondayFirst = (codes: readonly unknown[]) =>
  MONDAY_FIRST_CODES.filter((code) => codes.some((item) => typeof item === 'string' && item.trim().toUpperCase() === code));

const normalizeExdateList = (value: unknown) => {
  if (!Array.isArray(value)) return undefined;
  const dates = Array.from(new Set(value.filter((item): item is string => typeof item === 'string' && DATE_KEY_PATTERN.test(item))))
    .sort((a, b) => a.localeCompare(b));
  return dates.length ? dates : undefined;
};

/** Canonical recurrence.json (null when the rule has no usable FREQ). */
export const canonicalizeRecurrenceJson = (source: unknown): CanonicalRecurrenceJson | null => {
  if (!source || typeof source !== 'object') return null;
  const raw = source as Record<string, unknown>;
  const freq = typeof raw.freq === 'string' ? raw.freq.trim().toUpperCase() : '';
  if (!(RECURRENCE_FREQS as readonly string[]).includes(freq)) return null;
  const json: CanonicalRecurrenceJson = { freq: freq as CanonicalRecurrenceJson['freq'] };
  const interval = toInteger(raw.interval);
  if (interval !== undefined && interval > 1) json.interval = interval;
  const byDay = Array.isArray(raw.byDay) ? sortWeekdayCodesMondayFirst(raw.byDay) : [];
  if (byDay.length) json.byDay = [...byDay];
  const bySetPos = toInteger(raw.bySetPos);
  if (bySetPos !== undefined && bySetPos !== 0) json.bySetPos = bySetPos;
  const byMonth = toInteger(raw.byMonth);
  if (byMonth !== undefined && byMonth >= 1 && byMonth <= 12) json.byMonth = byMonth;
  const byMonthDay = toInteger(raw.byMonthDay);
  if (byMonthDay !== undefined && byMonthDay !== 0 && Math.abs(byMonthDay) <= 31) json.byMonthDay = byMonthDay;
  const untilKey = getCanonicalUntilDateKey(raw.until);
  if (untilKey) json.until = toCanonicalUntilValue(untilKey);
  const count = toInteger(raw.count);
  if (count !== undefined && count > 0) json.count = count;
  return json;
};

export const buildCanonicalRRuleString = (json: CanonicalRecurrenceJson) => {
  const parts = [`FREQ=${json.freq}`];
  if (json.interval && json.interval > 1) parts.push(`INTERVAL=${json.interval}`);
  if (json.byDay?.length) parts.push(`BYDAY=${json.byDay.join(',')}`);
  if (typeof json.bySetPos === 'number') parts.push(`BYSETPOS=${json.bySetPos}`);
  if (typeof json.byMonth === 'number') parts.push(`BYMONTH=${json.byMonth}`);
  if (typeof json.byMonthDay === 'number') parts.push(`BYMONTHDAY=${json.byMonthDay}`);
  if (json.until) parts.push(`UNTIL=${json.until}`);
  if (typeof json.count === 'number') parts.push(`COUNT=${json.count}`);
  return `RRULE:${parts.join(';')}`;
};

const getWeekdayLabelTr = (code: string) => WEEKDAY_LABELS_TR[code] || 'Pazar';

const getWeekOrderLabelTr = (order: number) => {
  if (order < 0) return 'son';
  if (order === 1) return 'ilk';
  if (order === 2) return 'ikinci';
  if (order === 3) return 'üçüncü';
  if (order === 4) return 'dördüncü';
  return 'beşinci';
};

const formatDateKeyShort = (dateKey: string) => `${dateKey.slice(8, 10)}.${dateKey.slice(5, 7)}.${dateKey.slice(0, 4)}`;

export const buildCanonicalRecurrenceLabel = (dateKey: string, json: CanonicalRecurrenceJson) => {
  const date = dateFromKey(dateKey);
  const weekdayCode = SUNDAY_FIRST_CODES[date.getDay()] || 'MO';
  const interval = json.interval && json.interval > 1 ? json.interval : 1;
  const byDay = json.byDay || [];
  const weekOfMonth = Math.ceil(date.getDate() / 7);
  let label = '';

  if (json.freq === 'DAILY') {
    label = interval === 1 ? 'Her gün' : `${interval} günde bir`;
  } else if (json.freq === 'WEEKLY') {
    const weekdays = byDay.length ? byDay : [weekdayCode];
    label = `${interval === 1 ? 'Her hafta' : `${interval} haftada bir`} ${weekdays.map(getWeekdayLabelTr).join(', ')}`;
  } else if (json.freq === 'MONTHLY') {
    if (typeof json.byMonthDay === 'number') {
      label = interval === 1 ? `Her ayın ${json.byMonthDay}. günü` : `${interval} ayda bir, ayın ${json.byMonthDay}. günü`;
    } else {
      const order = getWeekOrderLabelTr(json.bySetPos || weekOfMonth);
      const weekday = getWeekdayLabelTr(byDay[0] || weekdayCode);
      label = interval === 1 ? `Her ayın ${order} ${weekday} günü` : `${interval} ayda bir, ayın ${order} ${weekday} günü`;
    }
  } else {
    const month = json.byMonth || date.getMonth() + 1;
    if (byDay.length && typeof json.byMonthDay !== 'number') {
      const base = `${MONTH_NAMES_TR[month - 1] || ''} ayının ${getWeekOrderLabelTr(json.bySetPos || weekOfMonth)} ${getWeekdayLabelTr(byDay[0])} günü`;
      label = interval === 1 ? `Her yıl ${base}` : `${interval} yılda bir, ${base}`;
    } else {
      const day = json.byMonthDay || date.getDate();
      label = interval === 1 ? `Her yıl ${pad2(day)}.${pad2(month)}` : `${interval} yılda bir`;
    }
  }

  const untilKey = getCanonicalUntilDateKey(json.until);
  if (untilKey) label = `${label} • ${formatDateKeyShort(untilKey)} tarihine kadar`;
  if (typeof json.count === 'number') label = `${label} • ${json.count} tekrar`;
  return label;
};

/** Fresh recurrence object (label, rrule and every mirror field) from a canonical json. */
export const buildCanonicalRecurrence = (dateKey: string, json: CanonicalRecurrenceJson, exdates?: unknown): CanonicalRecurrence => {
  const normalizedExdates = normalizeExdateList(exdates);
  const untilKey = getCanonicalUntilDateKey(json.until);
  return {
    label: buildCanonicalRecurrenceLabel(dateKey, json),
    rrule: buildCanonicalRRuleString(json),
    exdates: normalizedExdates,
    json: { ...json, ...(json.byDay ? { byDay: [...json.byDay] } : {}) },
    freq: json.freq === 'DAILY' ? 'daily' : json.freq === 'WEEKLY' ? 'weekly' : json.freq === 'MONTHLY' ? 'monthly' : 'yearly',
    interval: json.interval && json.interval > 1 ? json.interval : undefined,
    until: untilKey,
    count: json.count,
    byWeekDays: json.byDay ? json.byDay.map((code) => (SUNDAY_FIRST_CODES as readonly string[]).indexOf(code)) : undefined,
    byDay: json.byDay ? [...json.byDay] : undefined,
    bySetPos: json.bySetPos,
    byMonth: json.byMonth,
    byMonthDay: json.byMonthDay,
    exceptions: normalizedExdates ? [...normalizedExdates] : undefined,
  };
};

/** Old mobile builds stored only the mirror fields (freq/byWeekDays/...); converts them to a json rule. */
const legacyRecurrenceToJson = (dateKey: string, recurrence: Record<string, unknown>): CanonicalRecurrenceJson | null => {
  const legacyFreq = typeof recurrence.freq === 'string' ? recurrence.freq.trim().toLowerCase() : '';
  if (!(LEGACY_FREQS as readonly string[]).includes(legacyFreq)) return null;
  const date = dateFromKey(dateKey);
  const json: Record<string, unknown> = {
    freq: legacyFreq.toUpperCase(),
    interval: recurrence.interval,
  };
  const weekDays = Array.isArray(recurrence.byWeekDays)
    ? recurrence.byWeekDays.map((day) => SUNDAY_FIRST_CODES[Number(day)]).filter(Boolean)
    : [];
  if (legacyFreq === 'weekly' && weekDays.length) json.byDay = weekDays;
  const legacySetPos = toInteger(recurrence.bySetPos);
  if (legacyFreq === 'monthly' && weekDays.length === 1 && legacySetPos) {
    json.byDay = weekDays;
    json.bySetPos = legacySetPos;
  }
  if (legacyFreq === 'yearly') {
    json.byMonth = toInteger(recurrence.byMonth) || date.getMonth() + 1;
    json.byMonthDay = toInteger(recurrence.byMonthDay) || date.getDate();
  }
  if (legacyFreq === 'monthly' && !json.bySetPos) {
    json.byMonthDay = toInteger(recurrence.byMonthDay) || date.getDate();
  }
  json.until = recurrence.until;
  json.count = recurrence.count;
  return canonicalizeRecurrenceJson(json);
};

/**
 * Canonical recurrence of an event starting on dateKey. Unusable values (no json rule and no legacy
 * freq) become undefined; a json object with an unreadable FREQ is kept untouched (never thrown away).
 */
export const normalizeCanonicalRecurrence = (dateKey: string, recurrence: unknown): CanonicalRecurrence | undefined => {
  if (!recurrence || typeof recurrence !== 'object') return undefined;
  const source = recurrence as Record<string, unknown>;
  const json = canonicalizeRecurrenceJson(source.json);
  if (json) return buildCanonicalRecurrence(dateKey, json, source.exdates || source.exceptions);
  const legacyJson = legacyRecurrenceToJson(dateKey, source);
  if (legacyJson) return buildCanonicalRecurrence(dateKey, legacyJson, source.exceptions || source.exdates);
  if (source.json && typeof source.json === 'object') return recurrence as CanonicalRecurrence;
  return undefined;
};

const sanitizeNotificationList = (value: unknown[], allDay: boolean): CanonicalNotification[] => {
  const result: CanonicalNotification[] = [];
  value.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const raw = item as Record<string, unknown>;
    const offsetMinutes = 'offsetMinutes' in raw ? toFiniteNumber(raw.offsetMinutes) : undefined;
    if (offsetMinutes !== undefined) {
      result.push({ type: 'notification', offsetMinutes: Math.trunc(offsetMinutes) || 0 });
      return;
    }
    const daysBeforeRaw = 'daysBefore' in raw ? toFiniteNumber(raw.daysBefore) : undefined;
    if (daysBeforeRaw === undefined) return;
    const daysBefore = Math.max(0, Math.trunc(daysBeforeRaw));
    if (!allDay) {
      result.push({ type: 'notification', offsetMinutes: daysBefore ? -(daysBefore * 1440) : 0 });
      return;
    }
    // A malformed time ("9", "25:00") is repaired instead of silently dropping the reminder.
    const atTime = isCanonicalHourMinute(raw.atTime) ? raw.atTime : CANONICAL_ALL_DAY_REMINDER_TIME;
    result.push({ type: 'notification', daysBefore, atTime });
  });
  return result;
};

/** Legacy `reminders` -> notifications (only used when the event has no notifications array). */
export const convertLegacyRemindersToNotifications = (reminders: unknown, allDay: boolean): CanonicalNotification[] | undefined => {
  if (!Array.isArray(reminders)) return undefined;
  const mapped = reminders.flatMap((item): CanonicalNotification[] => {
    if (!item || typeof item !== 'object') return [];
    const raw = item as Record<string, unknown>;
    const amountRaw = toFiniteNumber(raw.amount);
    const unit = raw.unit;
    if (amountRaw === undefined || amountRaw < 0 || (unit !== 'minute' && unit !== 'hour' && unit !== 'day')) return [];
    const minutes = Math.floor(amountRaw) * (unit === 'day' ? 1440 : unit === 'hour' ? 60 : 1);
    if (allDay) return [{ type: 'notification', daysBefore: Math.ceil(minutes / 1440), atTime: CANONICAL_ALL_DAY_REMINDER_TIME }];
    return [{ type: 'notification', offsetMinutes: minutes ? -minutes : 0 }];
  });
  return mapped.length ? mapped : undefined;
};

/** Canonical stored shape of a custom calendar event (see the rules at the top of this file). */
export const normalizeCalendarEvent = <T extends CalendarEventShape>(event: T): T => {
  const source = event as CalendarEventShape;
  const date = typeof source.date === 'string' && DATE_KEY_PATTERN.test(source.date) ? source.date : getTodayDateKeyLocal();
  let endDate = typeof source.endDate === 'string' && DATE_KEY_PATTERN.test(source.endDate) ? source.endDate : undefined;
  const rawTime = typeof source.time === 'string' ? source.time : undefined;
  const rawEndTime = typeof source.endTime === 'string' ? source.endTime : undefined;
  const allDay = Boolean(source.allDay) || isAllDayTimeLabel(rawTime);
  const rangeMatch = rawTime ? rawTime.trim().match(TIME_RANGE_PATTERN) : null;
  const range = rangeMatch ? { start: `${rangeMatch[1]}:${rangeMatch[2]}`, end: `${rangeMatch[3]}:${rangeMatch[4]}` } : null;
  const time = allDay ? undefined : (isCanonicalHourMinute(rawTime) ? rawTime : range?.start);
  const endTime = allDay ? undefined : (isCanonicalHourMinute(rawEndTime) ? rawEndTime : range?.end);
  const title = String(source.title || '').trim() || CANONICAL_UNTITLED_EVENT_TITLE;
  const description = String(source.description || '').trim() || undefined;
  const notifications = Array.isArray(source.notifications)
    ? sanitizeNotificationList(source.notifications, allDay)
    : convertLegacyRemindersToNotifications(source.reminders, allDay);
  const collectionId = typeof source.collectionId === 'string' && COLLECTION_IDS.includes(source.collectionId)
    ? source.collectionId
    : 'personal';
  let recurrence = normalizeCanonicalRecurrence(date, source.recurrence);
  const recurrenceJson = recurrence ? canonicalizeRecurrenceJson(recurrence.json) : null;
  const markedAsSpan = source.endDateIsSpan === true;

  // Legacy series end (old builds): endDate on a recurring event without until/count -> UNTIL.
  if (recurrence && recurrenceJson && endDate && endDate > date && !recurrenceJson.until && typeof recurrenceJson.count !== 'number' && !markedAsSpan) {
    const migratedJson = canonicalizeRecurrenceJson({ ...recurrenceJson, until: toCanonicalUntilValue(endDate) });
    if (migratedJson) {
      recurrence = buildCanonicalRecurrence(date, migratedJson, recurrence.exdates);
      endDate = undefined;
    }
  }
  const endDateIsSpan = recurrence && recurrenceJson && endDate && endDate > date && markedAsSpan ? true : undefined;

  return {
    ...event,
    date,
    endDate,
    time,
    endTime,
    title,
    description,
    allDay,
    notifications,
    collectionId,
    recurrence,
    endDateIsSpan,
  } as T;
};

/** Marks endDate as a per-occurrence span on recurring events; editors call this before saving. */
export const withEndDateSpanMarker = <T extends CalendarEventShape>(event: T): T => {
  const isSpan = Boolean(event.recurrence?.json && event.endDate && event.endDate > event.date);
  return { ...event, endDateIsSpan: isSpan ? true : undefined } as T;
};
