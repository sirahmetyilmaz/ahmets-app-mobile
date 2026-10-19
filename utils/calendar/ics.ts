/**
 * iCalendar (.ics) export / import for the calendar. The mapping is shared with the web app
 * (same UID scheme, X-AHMET-* properties and VALARM trigger rules) so files round-trip between both.
 */
import { addDaysToDateKey, getLocalDateString, normalizeCustomEvent, parseDateKey } from '@/utils/calendar/dateUtils';
import type { CalendarCollectionId, CustomEvent, EventNotification, EventRecurrence, FixedAnnualEvent } from '@/utils/calendar/types';
import { isCalendarCollectionId } from '@/utils/calendar/types';

type RecurrenceJson = NonNullable<EventRecurrence['json']>;

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const escapeIcsText = (value: string) => value
  .replace(/\\/g, '\\\\')
  .replace(/;/g, '\\;')
  .replace(/,/g, '\\,')
  .replace(/\r?\n/g, '\\n');

const utf8Length = (char: string) => {
  const code = char.codePointAt(0) || 0;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  if (code < 0x10000) return 3;
  return 4;
};

/** Folds a content line at 75 octets (RFC 5545 §3.1). */
const foldIcsLine = (line: string) => {
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const char of Array.from(line)) {
    const size = utf8Length(char);
    const limit = parts.length === 0 ? 75 : 74;
    if (currentBytes + size > limit) {
      parts.push(current);
      current = '';
      currentBytes = 0;
    }
    current += char;
    currentBytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
};

const toIcsDate = (dateKey: string) => dateKey.replace(/-/g, '');
const toIcsDateTime = (dateKey: string, time: string) => `${toIcsDate(dateKey)}T${time.replace(':', '')}00`;

const toUtcStamp = (date: Date) => (
  `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`
  + `T${String(date.getUTCHours()).padStart(2, '0')}${String(date.getUTCMinutes()).padStart(2, '0')}${String(date.getUTCSeconds()).padStart(2, '0')}Z`
);

/** Signed minutes → RFC 5545 duration, e.g. -10 → -PT10M, -1440 → -P1D, 540 → PT9H. */
export const formatIcsDuration = (minutes: number) => {
  const sign = minutes < 0 ? '-' : '';
  let rest = Math.abs(Math.trunc(minutes));
  if (rest === 0) return 'PT0M';
  const days = Math.floor(rest / 1440);
  rest -= days * 1440;
  const hours = Math.floor(rest / 60);
  const mins = rest - hours * 60;
  const timePart = hours || mins ? `T${hours ? `${hours}H` : ''}${mins ? `${mins}M` : ''}` : '';
  return `${sign}P${days ? `${days}D` : ''}${timePart}`;
};

/** RFC 5545 duration → signed minutes (seconds are rounded). Returns null when unparsable. */
export const parseIcsDuration = (value: string) => {
  const match = value.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!match) return null;
  const [, sign, weeks, days, hours, mins, secs] = match;
  const total = (Number(weeks) || 0) * 10080 + (Number(days) || 0) * 1440 + (Number(hours) || 0) * 60 + (Number(mins) || 0) + Math.round((Number(secs) || 0) / 60);
  return sign === '-' ? -total : total;
};

const notificationToTriggerMinutes = (notification: EventNotification, allDay: boolean) => {
  if ('offsetMinutes' in notification) return notification.offsetMinutes;
  if (!allDay) return -(Math.max(0, notification.daysBefore) * 1440);
  const [hour, minute] = (TIME_PATTERN.test(notification.atTime) ? notification.atTime : '09:00').split(':').map(Number);
  return -(Math.max(0, notification.daysBefore) * 1440) + hour * 60 + minute;
};

/**
 * UNTIL must have the same value type as DTSTART (RFC 5545 3.3.10): a DATE for all-day events and a
 * floating local date-time for timed ones (DTSTART is floating). The stored value is "<date>T235900Z",
 * where only the date matters (the series ends on that day inclusive). Same rule as the web export.
 */
const formatRRuleUntil = (until: string, allDay: boolean) => {
  const dateMatch = until.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  if (!dateMatch) return until;
  const compact = `${dateMatch[1]}${dateMatch[2]}${dateMatch[3]}`;
  return allDay ? compact : `${compact}T235900`;
};

const buildRRuleValue = (json: RecurrenceJson, allDay: boolean) => {
  const parts = [`FREQ=${json.freq}`];
  if (json.interval && json.interval > 1) parts.push(`INTERVAL=${json.interval}`);
  if (json.byDay?.length) parts.push(`BYDAY=${json.byDay.join(',')}`);
  if (typeof json.bySetPos === 'number') parts.push(`BYSETPOS=${json.bySetPos}`);
  if (typeof json.byMonth === 'number') parts.push(`BYMONTH=${json.byMonth}`);
  if (typeof json.byMonthDay === 'number') parts.push(`BYMONTHDAY=${json.byMonthDay}`);
  if (json.until) parts.push(`UNTIL=${formatRRuleUntil(json.until, allDay)}`);
  else if (typeof json.count === 'number') parts.push(`COUNT=${json.count}`);
  return parts.join(';');
};

const addMinutesToTime = (time: string, minutes: number) => {
  const [hour, minute] = time.split(':').map(Number);
  const total = hour * 60 + minute + minutes;
  const dayShift = Math.floor(total / 1440);
  const normalized = ((total % 1440) + 1440) % 1440;
  return { dayShift, time: `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}` };
};

export const buildIcsCalendar = (customEvents: CustomEvent[], fixedAnnualEvents: FixedAnnualEvent[] = []) => {
  const stamp = toUtcStamp(new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Ahmet//Takvim//TR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  customEvents.map(normalizeCustomEvent).forEach((event) => {
    const collectionId: CalendarCollectionId = isCalendarCollectionId(event.collectionId) ? event.collectionId : 'personal';
    const isTimed = !event.allDay && Boolean(event.time && TIME_PATTERN.test(event.time));
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${escapeIcsText(String(event.id))}@ahmet-takvim`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`SUMMARY:${escapeIcsText(event.title)}`);
    if (event.description) lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);

    if (isTimed) {
      const startTime = event.time as string;
      lines.push(`DTSTART:${toIcsDateTime(event.date, startTime)}`);
      const endDateKey = event.endDate && event.endDate > event.date ? event.endDate : event.date;
      if (event.endTime && TIME_PATTERN.test(event.endTime) && (endDateKey > event.date || event.endTime >= startTime)) {
        lines.push(`DTEND:${toIcsDateTime(endDateKey, event.endTime)}`);
      } else {
        const shifted = addMinutesToTime(startTime, 60);
        lines.push(`DTEND:${toIcsDateTime(addDaysToDateKey(endDateKey, shifted.dayShift), shifted.time)}`);
      }
    } else {
      const lastDay = event.endDate && event.endDate > event.date ? event.endDate : event.date;
      lines.push(`DTSTART;VALUE=DATE:${toIcsDate(event.date)}`);
      lines.push(`DTEND;VALUE=DATE:${toIcsDate(addDaysToDateKey(lastDay, 1))}`);
    }

    const json = event.recurrence?.json;
    if (json?.freq) {
      lines.push(`RRULE:${buildRRuleValue(json, !isTimed)}`);
      const exdates = (event.recurrence?.exdates || event.recurrence?.exceptions || []).filter((value) => parseDateKey(value));
      if (exdates.length) {
        lines.push(isTimed
          ? `EXDATE:${exdates.map((value) => toIcsDateTime(value, event.time as string)).join(',')}`
          : `EXDATE;VALUE=DATE:${exdates.map(toIcsDate).join(',')}`);
      }
    }

    lines.push(`CATEGORIES:${collectionId}`);
    lines.push(`X-AHMET-COLLECTION:${collectionId}`);

    (event.notifications || []).forEach((notification) => {
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${escapeIcsText(event.title)}`);
      lines.push(`TRIGGER:${formatIcsDuration(notificationToTriggerMinutes(notification, !isTimed))}`);
      lines.push('END:VALARM');
    });
    lines.push('END:VEVENT');
  });

  fixedAnnualEvents.forEach((event) => {
    const month = String(event.month).padStart(2, '0');
    const day = String(event.day).padStart(2, '0');
    const startKey = `2000-${month}-${day}`;
    if (!parseDateKey(startKey)) return;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${escapeIcsText(String(event.id))}@ahmet-takvim-fixed`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`SUMMARY:${escapeIcsText(event.title)}`);
    lines.push(`DTSTART;VALUE=DATE:${toIcsDate(startKey)}`);
    lines.push(`DTEND;VALUE=DATE:${toIcsDate(addDaysToDateKey(startKey, 1))}`);
    lines.push('RRULE:FREQ=YEARLY');
    lines.push('X-AHMET-KIND:fixed');
    lines.push(`X-AHMET-FIXED-TYPE:${event.type || 'other'}`);
    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
};

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

type IcsProperty = { name: string; params: Record<string, string>; value: string };

const unescapeIcsText = (value: string) => value
  .replace(/\\n/gi, '\n')
  .replace(/\\([\\;,])/g, '$1');

const parseContentLine = (line: string): IcsProperty | null => {
  let inQuotes = false;
  let colonIndex = -1;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') inQuotes = !inQuotes;
    if (char === ':' && !inQuotes) {
      colonIndex = index;
      break;
    }
  }
  if (colonIndex <= 0) return null;
  const head = line.slice(0, colonIndex);
  const value = line.slice(colonIndex + 1);
  const [rawName, ...rawParams] = head.split(';');
  const params: Record<string, string> = {};
  rawParams.forEach((param) => {
    const equalsIndex = param.indexOf('=');
    if (equalsIndex <= 0) return;
    params[param.slice(0, equalsIndex).toUpperCase()] = param.slice(equalsIndex + 1).replace(/^"|"$/g, '');
  });
  return { name: rawName.toUpperCase(), params, value };
};

type IcsDateValue = { date: string; time?: string };

/** Parses DATE / DATE-TIME values; UTC ("Z") values are converted to the device's local time. */
const parseIcsDateValue = (value: string, params: Record<string, string> = {}): IcsDateValue | null => {
  const trimmed = value.trim();
  const dateOnly = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly || params.VALUE === 'DATE') {
    const match = dateOnly || trimmed.match(/^(\d{4})(\d{2})(\d{2})/);
    if (!match) return null;
    const key = `${match[1]}-${match[2]}-${match[3]}`;
    return parseDateKey(key) ? { date: key } : null;
  }
  const dateTime = trimmed.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!dateTime) return null;
  const [, year, month, day, hour, minute, , utc] = dateTime;
  if (utc) {
    const local = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute)));
    if (Number.isNaN(local.getTime())) return null;
    return {
      date: getLocalDateString(local),
      time: `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`,
    };
  }
  const key = `${year}-${month}-${day}`;
  if (!parseDateKey(key) || Number(hour) > 23 || Number(minute) > 59) return null;
  return { date: key, time: `${hour}:${minute}` };
};

const parseRRule = (value: string, dtstart: string): RecurrenceJson | null => {
  const parts = value.split(';').reduce<Record<string, string>>((acc, part) => {
    const [key, partValue] = part.split('=');
    if (key && partValue !== undefined) acc[key.trim().toUpperCase()] = partValue.trim();
    return acc;
  }, {});
  const freq = parts.FREQ?.toUpperCase();
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;
  const base = parseDateKey(dtstart);
  if (!base) return null;

  const json: RecurrenceJson = { freq };
  const interval = Math.floor(Number(parts.INTERVAL));
  if (Number.isFinite(interval) && interval > 1) json.interval = interval;

  const byDayEntries = (parts.BYDAY || '')
    .split(',')
    .map((entry) => entry.trim().toUpperCase().match(/^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match));
  const prefixed = byDayEntries.find((match) => match[1]);
  if (prefixed && (freq === 'MONTHLY' || freq === 'YEARLY')) {
    json.byDay = [prefixed[2]];
    json.bySetPos = Number(prefixed[1]);
  } else if (byDayEntries.length) {
    json.byDay = Array.from(new Set(byDayEntries.map((match) => match[2])));
  }

  const setPos = Number((parts.BYSETPOS || '').split(',')[0]);
  if (parts.BYSETPOS && Number.isInteger(setPos) && setPos !== 0) json.bySetPos = setPos;
  const byMonth = Number((parts.BYMONTH || '').split(',')[0]);
  if (parts.BYMONTH && Number.isInteger(byMonth) && byMonth >= 1 && byMonth <= 12) json.byMonth = byMonth;
  const byMonthDay = Number((parts.BYMONTHDAY || '').split(',')[0]);
  if (parts.BYMONTHDAY && Number.isInteger(byMonthDay) && byMonthDay !== 0 && Math.abs(byMonthDay) <= 31) json.byMonthDay = byMonthDay;

  if (parts.UNTIL) {
    // A UTC UNTIL (e.g. 20260103T220000Z) is converted to the local date first (here 2026-01-04).
    const untilLocal = parseIcsDateValue(parts.UNTIL)?.date;
    const untilDate = untilLocal ? untilLocal.replace(/-/g, '') : parts.UNTIL.match(/^(\d{8})/)?.[1];
    if (untilDate) json.until = `${untilDate}T235900Z`;
  } else if (parts.COUNT) {
    const count = Math.floor(Number(parts.COUNT));
    if (Number.isFinite(count) && count > 0) json.count = count;
  }

  // Shapes the editors understand: DAILY+BYDAY (interval 1) is the same as WEEKLY+BYDAY.
  if (json.freq === 'DAILY' && json.byDay?.length && !json.interval) json.freq = 'WEEKLY';
  else if (json.freq === 'DAILY') delete json.byDay;
  if (json.freq === 'WEEKLY' && !json.byDay?.length) json.byDay = [WEEKDAY_CODES[base.getDay()]];
  if (json.freq === 'MONTHLY' && typeof json.byMonthDay !== 'number' && !json.byDay?.length) json.byMonthDay = base.getDate();
  if (json.freq === 'YEARLY') {
    if (typeof json.byMonth !== 'number') json.byMonth = base.getMonth() + 1;
    if (typeof json.byMonthDay !== 'number' && !json.byDay?.length) json.byMonthDay = base.getDate();
  }
  return json;
};

type ParsedIcsEvent = {
  uid?: string;
  recurrenceIdDate?: string;
  kind: 'custom' | 'fixed';
  fixedType?: FixedAnnualEvent['type'];
  title: string;
  description?: string;
  date: string;
  time?: string;
  endDate?: string;
  endTime?: string;
  allDay: boolean;
  recurrence?: { json: RecurrenceJson; exdates: string[] };
  notifications: EventNotification[];
  collectionId: CalendarCollectionId;
};

export type IcsParseResult = {
  events: ParsedIcsEvent[];
  /** VEVENTs that could not be read (missing/invalid start date, cancelled, ...). */
  skippedCount: number;
};

const triggerMinutesToNotification = (minutes: number, allDay: boolean): EventNotification => {
  if (!allDay) return { type: 'notification', offsetMinutes: minutes };
  const daysBefore = Math.max(0, Math.ceil(-minutes / 1440));
  const minutesInDay = Math.min(1439, Math.max(0, minutes + daysBefore * 1440));
  return {
    type: 'notification',
    daysBefore,
    atTime: `${String(Math.floor(minutesInDay / 60)).padStart(2, '0')}:${String(minutesInDay % 60).padStart(2, '0')}`,
  };
};

export const parseIcsCalendar = (text: string): IcsParseResult => {
  const unfolded = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '');
  const lines = unfolded.split('\n');
  const events: ParsedIcsEvent[] = [];
  let skippedCount = 0;

  let current: IcsProperty[] | null = null;
  let alarms: IcsProperty[][] = [];
  let currentAlarm: IcsProperty[] | null = null;
  let nestedDepth = 0;

  const finishEvent = (props: IcsProperty[], eventAlarms: IcsProperty[][]) => {
    const get = (name: string) => props.find((prop) => prop.name === name);
    const getAll = (name: string) => props.filter((prop) => prop.name === name);
    if ((get('STATUS')?.value || '').trim().toUpperCase() === 'CANCELLED') {
      skippedCount += 1;
      return;
    }
    const dtstartProp = get('DTSTART');
    const start = dtstartProp ? parseIcsDateValue(dtstartProp.value, dtstartProp.params) : null;
    if (!start) {
      skippedCount += 1;
      return;
    }
    const allDay = !start.time;
    const title = unescapeIcsText(get('SUMMARY')?.value || '').trim() || 'Başlıksız';
    const description = unescapeIcsText(get('DESCRIPTION')?.value || '').trim() || undefined;

    let endDate: string | undefined;
    let endTime: string | undefined;
    const dtendProp = get('DTEND');
    const durationProp = get('DURATION');
    const end = dtendProp ? parseIcsDateValue(dtendProp.value, dtendProp.params) : null;
    if (allDay) {
      if (end && end.date > start.date) {
        const lastDay = addDaysToDateKey(end.date, -1);
        if (lastDay > start.date) endDate = lastDay;
      } else if (durationProp) {
        const minutes = parseIcsDuration(durationProp.value);
        if (minutes && minutes > 1440) endDate = addDaysToDateKey(start.date, Math.ceil(minutes / 1440) - 1);
      }
    } else if (end?.time) {
      if (end.date === start.date) {
        if (end.time >= (start.time as string)) endTime = end.time;
      } else if (end.date > start.date) {
        if (end.time === '00:00' && end.date === addDaysToDateKey(start.date, 1)) endTime = '23:59';
        else {
          endDate = end.date;
          endTime = end.time;
        }
      }
    } else if (durationProp) {
      const minutes = parseIcsDuration(durationProp.value);
      if (minutes && minutes > 0) {
        const shifted = addMinutesToTime(start.time as string, minutes);
        if (shifted.dayShift === 0) endTime = shifted.time;
        else if (shifted.dayShift === 1 && shifted.time === '00:00') endTime = '23:59';
        else {
          endDate = addDaysToDateKey(start.date, shifted.dayShift);
          endTime = shifted.time;
        }
      }
    }

    const rruleProp = get('RRULE');
    const json = rruleProp ? parseRRule(rruleProp.value, start.date) : null;
    const exdates = Array.from(new Set(getAll('EXDATE').flatMap((prop) => prop.value.split(',')
      .map((value) => parseIcsDateValue(value, prop.params)?.date)
      .filter((value): value is string => Boolean(value))))).sort();

    const notifications: EventNotification[] = [];
    eventAlarms.forEach((alarm) => {
      const trigger = alarm.find((prop) => prop.name === 'TRIGGER');
      if (!trigger) return;
      if ((trigger.params.VALUE || '').toUpperCase() === 'DATE-TIME') return;
      if ((trigger.params.RELATED || '').toUpperCase() === 'END') return;
      const minutes = parseIcsDuration(trigger.value);
      if (minutes === null) return;
      const notification = triggerMinutesToNotification(minutes, allDay);
      const key = JSON.stringify(notification);
      if (!notifications.some((item) => JSON.stringify(item) === key)) notifications.push(notification);
    });

    const collectionRaw = (get('X-AHMET-COLLECTION')?.value || '').trim().toLowerCase();
    const categoryMatch = (get('CATEGORIES')?.value || '').split(',').map((value) => value.trim().toLowerCase()).find(isCalendarCollectionId);
    const collectionId: CalendarCollectionId = isCalendarCollectionId(collectionRaw) ? collectionRaw : (categoryMatch || 'personal');
    const kindRaw = (get('X-AHMET-KIND')?.value || '').trim().toLowerCase();
    const fixedTypeRaw = (get('X-AHMET-FIXED-TYPE')?.value || '').trim();
    const recurrenceIdProp = get('RECURRENCE-ID');

    events.push({
      uid: get('UID')?.value.trim(),
      recurrenceIdDate: recurrenceIdProp ? parseIcsDateValue(recurrenceIdProp.value, recurrenceIdProp.params)?.date : undefined,
      kind: kindRaw === 'fixed' ? 'fixed' : 'custom',
      fixedType: fixedTypeRaw === 'birthday' || fixedTypeRaw === 'myBirthday' ? fixedTypeRaw : 'other',
      title,
      description,
      date: start.date,
      time: start.time,
      endDate,
      endTime,
      allDay,
      recurrence: json ? { json, exdates } : undefined,
      notifications,
      collectionId,
    });
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      current = [];
      alarms = [];
      currentAlarm = null;
      nestedDepth = 0;
      continue;
    }
    if (!current) continue;
    if (upper === 'END:VEVENT') {
      finishEvent(current, alarms);
      current = null;
      continue;
    }
    if (upper === 'BEGIN:VALARM') {
      currentAlarm = [];
      continue;
    }
    if (upper === 'END:VALARM') {
      if (currentAlarm) alarms.push(currentAlarm);
      currentAlarm = null;
      continue;
    }
    if (upper.startsWith('BEGIN:')) {
      nestedDepth += 1;
      continue;
    }
    if (upper.startsWith('END:')) {
      nestedDepth = Math.max(0, nestedDepth - 1);
      continue;
    }
    if (nestedDepth > 0) continue;
    const property = parseContentLine(line);
    if (!property) continue;
    if (currentAlarm) currentAlarm.push(property);
    else current.push(property);
  }

  // Modified occurrences (RECURRENCE-ID) replace their original date in the master series.
  events.forEach((event) => {
    if (!event.recurrenceIdDate || !event.uid) return;
    const master = events.find((candidate) => candidate !== event && candidate.uid === event.uid && candidate.recurrence);
    if (master?.recurrence && !master.recurrence.exdates.includes(event.recurrenceIdDate)) {
      master.recurrence.exdates = [...master.recurrence.exdates, event.recurrenceIdDate].sort();
    }
  });

  return { events, skippedCount };
};

const getDuplicateKey = (title: string, date: string, time?: string) => (
  `${title.trim().toLocaleLowerCase('tr-TR')}|${date}|${time || ''}`
);

export type IcsImportPlan = {
  newEvents: CustomEvent[];
  newFixedEvents: FixedAnnualEvent[];
  duplicateCount: number;
  skippedCount: number;
};

/** Builds the events to add (duplicates = same title + date + time, against existing data and within the file). */
export const planIcsImport = (
  parsed: IcsParseResult,
  existingEvents: CustomEvent[],
  existingFixedEvents: FixedAnnualEvent[],
): IcsImportPlan => {
  const seenEventKeys = new Set(existingEvents.map((event) => {
    const normalized = normalizeCustomEvent(event);
    return getDuplicateKey(normalized.title, normalized.date, normalized.allDay ? '' : normalized.time);
  }));
  const seenFixedKeys = new Set(existingFixedEvents.map((event) => (
    `${String(event.title || '').trim().toLocaleLowerCase('tr-TR')}|${String(event.month).padStart(2, '0')}-${String(event.day).padStart(2, '0')}`
  )));
  const usedIds = new Set([...existingEvents.map((event) => String(event.id)), ...existingFixedEvents.map((event) => String(event.id))]);
  let hasMyBirthday = existingFixedEvents.some((event) => event.type === 'myBirthday');
  let idSeed = Date.now();
  const nextId = () => {
    while (usedIds.has(String(idSeed))) idSeed += 1;
    const id = String(idSeed);
    usedIds.add(id);
    idSeed += 1;
    return id;
  };

  const newEvents: CustomEvent[] = [];
  const newFixedEvents: FixedAnnualEvent[] = [];
  let duplicateCount = 0;

  parsed.events.forEach((item) => {
    if (item.kind === 'fixed') {
      const month = item.date.slice(5, 7);
      const day = item.date.slice(8, 10);
      const key = `${item.title.trim().toLocaleLowerCase('tr-TR')}|${month}-${day}`;
      if (seenFixedKeys.has(key)) {
        duplicateCount += 1;
        return;
      }
      seenFixedKeys.add(key);
      let type = item.fixedType || 'other';
      if (type === 'myBirthday') {
        if (hasMyBirthday) type = 'birthday';
        hasMyBirthday = true;
      }
      newFixedEvents.push({ id: nextId(), month, day, title: item.title, type });
      return;
    }

    const key = getDuplicateKey(item.title, item.date, item.allDay ? '' : item.time);
    if (seenEventKeys.has(key)) {
      duplicateCount += 1;
      return;
    }
    seenEventKeys.add(key);
    const draft: CustomEvent = {
      id: nextId(),
      date: item.date,
      title: item.title,
      description: item.description,
      allDay: item.allDay,
      time: item.allDay ? undefined : item.time,
      endTime: item.allDay ? undefined : item.endTime,
      endDate: item.endDate,
      collectionId: item.collectionId,
      notifications: item.notifications,
      recurrence: item.recurrence
        ? { json: item.recurrence.json, exdates: item.recurrence.exdates.length ? item.recurrence.exdates : undefined }
        : undefined,
      // DTEND of a recurring VEVENT is the length of every occurrence, not the series end.
      endDateIsSpan: item.recurrence && item.endDate && item.endDate > item.date ? true : undefined,
    };
    const normalized = normalizeCustomEvent(draft);
    // Drop undefined keys so the stored JSON stays compact.
    newEvents.push(JSON.parse(JSON.stringify(normalized)) as CustomEvent);
  });

  return { newEvents, newFixedEvents, duplicateCount, skippedCount: parsed.skippedCount };
};
