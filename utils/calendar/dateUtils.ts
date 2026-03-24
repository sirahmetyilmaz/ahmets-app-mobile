import type { CalendarCollectionId, CustomEvent, EventNotification, EventRecurrence, EventReminder, ReminderUnit } from '@/utils/calendar/types';
import { isCalendarCollectionId } from '@/utils/calendar/types';

const ALL_DAY_EVENT_LABELS = ['tüm gün', 'tum gün', 'all day'];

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

const getRecurrenceUntilIsoDate = (until?: string) => {
  if (!until) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(until)) return until;
  if (/^\d{8}T\d{6}Z$/.test(until)) {
    return `${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6, 8)}`;
  }
  return undefined;
};

const sortByDayCodes = (weekdayCodes: readonly string[]) =>
  RRULE_WEEKDAY_CODES.filter((code): code is (typeof RRULE_WEEKDAY_CODES)[number] => weekdayCodes.includes(code));

const getMonthlyWeekOrderLabel = (weekOrder: number) => {
  if (weekOrder === 1) return 'ilk';
  if (weekOrder === 2) return 'ikinci';
  if (weekOrder === 3) return 'üçüncü';
  if (weekOrder === 4) return 'dördüncü';
  return 'beşinci';
};

const getRecurrenceWeekdayLabel = (weekdayCode: string) => {
  if (weekdayCode === 'MO') return 'Pazartesi';
  if (weekdayCode === 'TU') return 'Salı';
  if (weekdayCode === 'WE') return 'Çarşamba';
  if (weekdayCode === 'TH') return 'Perşembe';
  if (weekdayCode === 'FR') return 'Cuma';
  if (weekdayCode === 'SA') return 'Cumartesi';
  return 'Pazar';
};

const buildRRuleString = (json: NonNullable<EventRecurrence['json']>) => {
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

const parseEventTimeRange = (value?: string) => {
  if (!value) return null;
  const trimmed = value.trim();
  const match = trimmed.match(/^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  const [, startHour, startMinute, endHour, endMinute] = match;
  return {
    start: `${startHour}:${startMinute}`,
    end: `${endHour}:${endMinute}`,
  };
};

const isAllDayEventLabel = (value?: string) => {
  if (!value) return false;
  const normalized = value.trim().toLocaleLowerCase('tr-TR');
  return ALL_DAY_EVENT_LABELS.includes(normalized);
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

const remindersToNotifications = (reminders: EventReminder[] | undefined, allDay: boolean): EventNotification[] | undefined => {
  if (!Array.isArray(reminders) || reminders.length === 0) return undefined;
  const mapped = reminders
    .map((item): EventNotification | null => {
      const amount = Math.max(0, Math.floor(Number(item.amount) || 0));
      if (allDay) {
        return { type: 'notification', daysBefore: amount, atTime: '09:00' };
      }
      if (item.unit === 'day') return { type: 'notification', offsetMinutes: -(amount * 1440) };
      if (item.unit === 'hour') return { type: 'notification', offsetMinutes: -(amount * 60) };
      return { type: 'notification', offsetMinutes: -amount };
    })
    .filter((item): item is EventNotification => Boolean(item));

  return mapped.length ? mapped : undefined;
};

const notificationsToLegacyReminders = (notifications: EventNotification[] | undefined, allDay: boolean): EventReminder[] | undefined => {
  if (!Array.isArray(notifications) || notifications.length === 0) return undefined;
  const mapped = notifications
    .map((notification): EventReminder | null => {
      if ('offsetMinutes' in notification) {
        const absolute = Math.abs(notification.offsetMinutes);
        if (absolute % 1440 === 0 && absolute !== 0) return { amount: absolute / 1440, unit: 'day' };
        if (absolute % 60 === 0 && absolute !== 0) return { amount: absolute / 60, unit: 'hour' };
        return { amount: absolute, unit: 'minute' };
      }

      if (allDay) {
        return { amount: Math.max(0, notification.daysBefore), unit: 'day' };
      }

      const minutesFromDays = Math.max(0, notification.daysBefore) * 1440;
      return { amount: minutesFromDays, unit: 'minute' };
    })
    .filter((item): item is EventReminder => Boolean(item));

  return mapped.length ? mapped : undefined;
};

const sanitizeNotifications = (notifications: unknown, allDay: boolean): EventNotification[] | undefined => {
  if (!Array.isArray(notifications)) return undefined;
  const safe = notifications.reduce<EventNotification[]>((acc, item) => {
    if (!item || typeof item !== 'object') return acc;
    if ('offsetMinutes' in item && Number.isFinite(Number((item as { offsetMinutes?: unknown }).offsetMinutes))) {
      acc.push({ type: 'notification', offsetMinutes: Math.trunc(Number((item as { offsetMinutes?: unknown }).offsetMinutes)) });
      return acc;
    }
    if (
      'daysBefore' in item
      && Number.isFinite(Number((item as { daysBefore?: unknown }).daysBefore))
      && typeof (item as { atTime?: unknown }).atTime === 'string'
      && /^([01]\d|2[0-3]):([0-5]\d)$/.test((item as { atTime: string }).atTime)
    ) {
      acc.push({
        type: 'notification',
        daysBefore: Math.max(0, Math.trunc(Number((item as { daysBefore?: unknown }).daysBefore))),
        atTime: (item as { atTime: string }).atTime,
      });
    }
    return acc;
  }, []);

  if (!safe.length) return undefined;
  return allDay ? safe : safe.map((item) => ('offsetMinutes' in item ? item : { type: 'notification', offsetMinutes: -(item.daysBefore * 1440) }));
};

const getNthWeekdayOfMonth = (dateKey: string) => {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return 1;
  return Math.ceil(parsed.getDate() / 7);
};

const buildRecurrenceSummaryFromJson = (
  dateKey: string,
  json: NonNullable<EventRecurrence['json']>,
  exdates?: string[]
): EventRecurrence => {
  const weekdayCode = getRRuleWeekdayCode(dateKey);
  const interval = Math.max(1, json.interval || 1);
  const byDay = sortByDayCodes(json.byDay || []);
  const eventDate = parseDateKey(dateKey) || new Date();
  const eventDayOfMonth = eventDate.getDate();
  let labelBase = '';

  if (json.freq === 'DAILY') {
    labelBase = interval === 1 ? 'Her gün' : `${interval} günde bir`;
  }

  if (json.freq === 'WEEKLY') {
    const weekdays = byDay.length ? byDay : [weekdayCode];
    labelBase = interval === 1 ? 'Her hafta' : `${interval} haftada bir`;
    labelBase = `${labelBase} ${weekdays.map(getRecurrenceWeekdayLabel).join(', ')}`;
  }

  if (json.freq === 'MONTHLY') {
    if (typeof json.byMonthDay === 'number') {
      labelBase = interval === 1
        ? `Her ayın ${json.byMonthDay}. günü`
        : `${interval} ayda bir, ayın ${json.byMonthDay}. günü`;
    } else {
      const selectedWeekday = byDay[0] || weekdayCode;
      labelBase = interval === 1
        ? `Her ayın ${getMonthlyWeekOrderLabel(json.bySetPos || getNthWeekdayOfMonth(dateKey))} ${getRecurrenceWeekdayLabel(selectedWeekday)} günü`
        : `${interval} ayda bir, ayın ${getMonthlyWeekOrderLabel(json.bySetPos || getNthWeekdayOfMonth(dateKey))} ${getRecurrenceWeekdayLabel(selectedWeekday)} günü`;
    }
  }

  if (json.freq === 'YEARLY') {
    const month = json.byMonth || eventDate.getMonth() + 1;
    const day = json.byMonthDay || eventDayOfMonth;
    labelBase = interval === 1
      ? `Her yıl ${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}`
      : `${interval} yılda bir`;
  }

  const untilIso = getRecurrenceUntilIsoDate(json.until);
  if (untilIso) {
    labelBase = `${labelBase} • ${formatShortCalendarDate(untilIso, 'tr')} tarihine kadar`;
  }

  if (typeof json.count === 'number') {
    labelBase = `${labelBase} • ${json.count} tekrar`;
  }

  const normalizedExdates = Array.isArray(exdates)
    ? Array.from(new Set(exdates.filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value)))).sort((a, b) => a.localeCompare(b))
    : undefined;

  return {
    label: labelBase,
    rrule: buildRRuleString(json),
    exdates: normalizedExdates,
    json,
    freq: json.freq === 'DAILY' ? 'daily' : json.freq === 'WEEKLY' ? 'weekly' : json.freq === 'MONTHLY' ? 'monthly' : 'yearly',
    interval: interval > 1 ? interval : undefined,
    until: untilIso,
    count: json.count,
    byWeekDays: (json.byDay || []).map((code) => RRULE_CODE_TO_JS_DAY[code]).filter((day) => Number.isInteger(day)),
    byDay: json.byDay,
    bySetPos: json.bySetPos,
    byMonth: json.byMonth,
    byMonthDay: json.byMonthDay,
    exceptions: normalizedExdates,
  };
};

const normalizeRecurrence = (dateKey: string, recurrence?: EventRecurrence) => {
  if (!recurrence || typeof recurrence !== 'object') return undefined;

  if (recurrence.json?.freq) {
    const safeJson: NonNullable<EventRecurrence['json']> = {
      freq: recurrence.json.freq,
      interval: Number.isFinite(Number(recurrence.json.interval)) && Number(recurrence.json.interval) > 0
        ? Math.floor(Number(recurrence.json.interval))
        : undefined,
      byDay: Array.isArray(recurrence.json.byDay)
        ? sortByDayCodes(recurrence.json.byDay.filter((item) => RRULE_WEEKDAY_CODES.includes(item as (typeof RRULE_WEEKDAY_CODES)[number])))
        : undefined,
      bySetPos: Number.isFinite(Number(recurrence.json.bySetPos)) ? Number(recurrence.json.bySetPos) : undefined,
      byMonth: Number.isFinite(Number(recurrence.json.byMonth)) ? Number(recurrence.json.byMonth) : undefined,
      byMonthDay: Number.isFinite(Number(recurrence.json.byMonthDay)) ? Number(recurrence.json.byMonthDay) : undefined,
      until: getRecurrenceUntilIsoDate(recurrence.json.until)
        ? `${getRecurrenceUntilIsoDate(recurrence.json.until)!.replaceAll('-', '')}T235900Z`
        : undefined,
      count: Number.isFinite(Number(recurrence.json.count)) && Number(recurrence.json.count) > 0
        ? Math.floor(Number(recurrence.json.count))
        : undefined,
    };
    return buildRecurrenceSummaryFromJson(dateKey, safeJson, recurrence.exdates || recurrence.exceptions);
  }

  if (!recurrence.freq) return undefined;
  const interval = Number.isFinite(Number(recurrence.interval)) && Number(recurrence.interval) > 0
    ? Math.floor(Number(recurrence.interval))
    : undefined;
  const freq = recurrence.freq === 'daily' ? 'DAILY' : recurrence.freq === 'weekly' ? 'WEEKLY' : recurrence.freq === 'monthly' ? 'MONTHLY' : 'YEARLY';
  const json: NonNullable<EventRecurrence['json']> = {
    freq,
    interval,
  };

  if (recurrence.freq === 'weekly') {
    const byDay = Array.isArray(recurrence.byWeekDays) && recurrence.byWeekDays.length
      ? recurrence.byWeekDays
        .map((day) => RRULE_WEEKDAY_CODES[Number(day)] || null)
        .filter((item): item is (typeof RRULE_WEEKDAY_CODES)[number] => Boolean(item))
      : undefined;
    json.byDay = byDay?.length ? sortByDayCodes(byDay) : undefined;
  }

  if (recurrence.freq === 'monthly' && Array.isArray(recurrence.byWeekDays) && recurrence.byWeekDays.length === 1 && recurrence.bySetPos) {
    json.byDay = [RRULE_WEEKDAY_CODES[recurrence.byWeekDays[0]] || getRRuleWeekdayCode(dateKey)];
    json.bySetPos = recurrence.bySetPos;
  }

  if (recurrence.freq === 'yearly') {
    const eventDate = parseDateKey(dateKey) || new Date();
    json.byMonth = recurrence.byMonth || eventDate.getMonth() + 1;
    json.byMonthDay = recurrence.byMonthDay || eventDate.getDate();
  }

  if (recurrence.freq === 'monthly' && !json.bySetPos) {
    const eventDate = parseDateKey(dateKey) || new Date();
    json.byMonthDay = recurrence.byMonthDay || eventDate.getDate();
  }

  if (recurrence.until && /^\d{4}-\d{2}-\d{2}$/.test(recurrence.until)) {
    json.until = `${recurrence.until.replaceAll('-', '')}T235900Z`;
  }
  if (Number.isFinite(Number(recurrence.count)) && Number(recurrence.count) > 0) {
    json.count = Math.floor(Number(recurrence.count));
  }

  return buildRecurrenceSummaryFromJson(dateKey, json, recurrence.exceptions || recurrence.exdates);
};

export const normalizeCustomEvent = (event: CustomEvent): CustomEvent => {
  const normalizedTitle = String(event.title || '').trim() || 'Başlıksız';
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(event.date) ? event.date : getLocalDateString();
  const safeEndDate = event.endDate && /^\d{4}-\d{2}-\d{2}$/.test(event.endDate) ? event.endDate : undefined;
  const parsedLegacyRange = parseEventTimeRange(event.time);
  const safeTime = event.time && /^([01]\d|2[0-3]):([0-5]\d)$/.test(event.time)
    ? event.time
    : parsedLegacyRange?.start;
  const safeEndTime = event.endTime && /^([01]\d|2[0-3]):([0-5]\d)$/.test(event.endTime)
    ? event.endTime
    : parsedLegacyRange?.end;
  const safeAllDay = Boolean(event.allDay) || isAllDayEventLabel(event.time);
  const safeLegacyReminders = Array.isArray(event.reminders)
    ? event.reminders
      .map((item) => ({
        amount: Number(item?.amount),
        unit: item?.unit,
      }))
      .filter((item): item is EventReminder => Number.isFinite(item.amount) && item.amount >= 0 && ['minute', 'hour', 'day'].includes(String(item.unit)))
      .map((item) => ({ amount: Math.floor(item.amount), unit: item.unit as ReminderUnit }))
    : undefined;
  const safeNotifications = sanitizeNotifications(event.notifications, safeAllDay) || remindersToNotifications(safeLegacyReminders, safeAllDay);
  const safeRecurrence = normalizeRecurrence(safeDate, event.recurrence);
  const normalizedLegacyReminders = notificationsToLegacyReminders(safeNotifications, safeAllDay) || safeLegacyReminders;

  return {
    ...event,
    date: safeDate,
    endDate: safeEndDate,
    time: safeAllDay ? undefined : safeTime,
    endTime: safeAllDay ? undefined : safeEndTime,
    title: normalizedTitle,
    description: String(event.description || '').trim() || undefined,
    allDay: safeAllDay,
    reminders: normalizedLegacyReminders && normalizedLegacyReminders.length ? normalizedLegacyReminders : undefined,
    notifications: safeNotifications && safeNotifications.length ? safeNotifications : undefined,
    collectionId: isCalendarCollectionId(event.collectionId) ? event.collectionId : ('personal' as CalendarCollectionId),
    recurrence: safeRecurrence,
  };
};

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

export const getDayDifference = (startDateKey: string, endDateKey: string) => {
  const start = parseDateKey(startDateKey);
  const end = parseDateKey(endDateKey);
  if (!start || !end) return 0;
  const ms = end.getTime() - start.getTime();
  return Math.max(0, Math.floor(ms / (24 * 60 * 60 * 1000)));
};

const getNthWeekdayOccurrenceDate = (year: number, monthIndex: number, weekdayCode: string, setPos: number) => {
  const targetWeekday = RRULE_CODE_TO_JS_DAY[weekdayCode];
  if (!Number.isInteger(targetWeekday) || !Number.isInteger(setPos) || setPos < 1) return null;
  const firstOfMonth = new Date(year, monthIndex, 1);
  const offset = (targetWeekday - firstOfMonth.getDay() + 7) % 7;
  const candidate = new Date(year, monthIndex, 1 + offset + ((setPos - 1) * 7));
  if (candidate.getMonth() !== monthIndex) return null;
  return getLocalDateString(candidate);
};

export const getEventOccurrenceSpansInWindow = (
  event: CustomEvent,
  windowStart: string,
  windowEnd: string,
  maxOccurrences = 800,
): Array<{ start: string; end: string }> => {
  const safeWindowStart = windowStart <= windowEnd ? windowStart : windowEnd;
  const safeWindowEnd = windowEnd >= windowStart ? windowEnd : windowStart;
  const recurrence = normalizeRecurrence(event.date, event.recurrence);
  const recurrenceJson = recurrence?.json;
  const baseRangeEnd = getRangeEndDate(event);
  const hasEventEndDate = Boolean(event.endDate && event.endDate >= event.date);
  const until = getRecurrenceUntilIsoDate(recurrence?.json?.until || recurrence?.until);
  const durationDaysRaw = getDayDifference(event.date, baseRangeEnd);
  const durationDays = (!hasEventEndDate && until)
    ? Math.max(0, Math.min(durationDaysRaw, getDayDifference(event.date, until)))
    : durationDaysRaw;

  if (!recurrenceJson?.freq) {
    const start = event.date;
    const end = getRangeEndDate(event);
    if (end < safeWindowStart || start > safeWindowEnd) return [];
    return [{ start, end }];
  }

  const interval = Math.max(1, recurrenceJson.interval || 1);
  const effectiveEnd = hasEventEndDate
    ? (baseRangeEnd < safeWindowEnd ? baseRangeEnd : safeWindowEnd)
    : (until && until < safeWindowEnd ? until : safeWindowEnd);
  if (effectiveEnd < event.date || effectiveEnd < safeWindowStart) return [];

  const exceptionSet = new Set((recurrence?.exdates || recurrence?.exceptions || []).filter((dateKey) => /^\d{4}-\d{2}-\d{2}$/.test(dateKey)));
  const result: Array<{ start: string; end: string }> = [];

  let generatedCount = 0;
  const pushOccurrence = (start: string) => {
    if (start < event.date || start > effectiveEnd) return;
    if (recurrenceJson.count && generatedCount >= recurrenceJson.count) return;

    generatedCount += 1;
    if (exceptionSet.has(start)) return;

    let end = addDaysToDateKey(start, durationDays);
    if (!hasEventEndDate && until && end > until) end = until;
    if (end < safeWindowStart || start > safeWindowEnd) return;
    result.push({ start, end });
  };

  if (recurrenceJson.freq === 'DAILY') {
    let cursor = event.date;
    let safety = 0;
    while (cursor <= effectiveEnd && safety < maxOccurrences) {
      pushOccurrence(cursor);
      if (recurrenceJson.count && generatedCount >= recurrenceJson.count) break;
      cursor = addDaysToDateKey(cursor, interval);
      safety += 1;
    }
    return result;
  }

  if (recurrenceJson.freq === 'WEEKLY') {
    const baseDate = parseDateKey(event.date);
    if (!baseDate) return result;
    const baseWeekday = baseDate.getDay();
    const byDayCodes = Array.isArray(recurrenceJson.byDay) && recurrenceJson.byDay.length
      ? sortByDayCodes(recurrenceJson.byDay)
      : [getRRuleWeekdayCode(event.date)];

    let weekAnchor = event.date;
    let safety = 0;
    while (weekAnchor <= effectiveEnd && safety < maxOccurrences) {
      for (const code of byDayCodes) {
        const targetWeekday = RRULE_CODE_TO_JS_DAY[code];
        const offset = (targetWeekday - baseWeekday + 7) % 7;
        const occurrenceStart = addDaysToDateKey(weekAnchor, offset);
        if (occurrenceStart < event.date || occurrenceStart > effectiveEnd) continue;
        pushOccurrence(occurrenceStart);
        if (recurrenceJson.count && generatedCount >= recurrenceJson.count) return result;
      }
      weekAnchor = addDaysToDateKey(weekAnchor, 7 * interval);
      safety += 1;
    }

    return result;
  }

  if (recurrenceJson.freq === 'MONTHLY') {
    const baseDate = parseDateKey(event.date);
    if (!baseDate) return result;
    const baseYear = baseDate.getFullYear();
    const baseMonth = baseDate.getMonth();
    const baseDay = baseDate.getDate();

    let monthOffset = 0;
    let safety = 0;
    while (safety < maxOccurrences) {
      let occurrenceStart = '';

      if (typeof recurrenceJson.byMonthDay === 'number') {
        const candidate = new Date(baseYear, baseMonth + monthOffset, recurrenceJson.byMonthDay);
        if (candidate.getDate() === recurrenceJson.byMonthDay) {
          occurrenceStart = getLocalDateString(candidate);
        }
      } else if (typeof recurrenceJson.bySetPos === 'number' && recurrenceJson.byDay?.length) {
        occurrenceStart = getNthWeekdayOccurrenceDate(baseYear, baseMonth + monthOffset, recurrenceJson.byDay[0], recurrenceJson.bySetPos) || '';
      } else {
        const candidate = new Date(baseYear, baseMonth + monthOffset, baseDay);
        if (candidate.getDate() === baseDay) {
          occurrenceStart = getLocalDateString(candidate);
        }
      }

      if (!occurrenceStart) {
        monthOffset += interval;
        safety += 1;
        continue;
      }

      if (occurrenceStart > effectiveEnd) break;
      pushOccurrence(occurrenceStart);
      if (recurrenceJson.count && generatedCount >= recurrenceJson.count) break;

      monthOffset += interval;
      safety += 1;
    }
    return result;
  }

  const baseDate = parseDateKey(event.date);
  if (!baseDate) return result;
  const baseMonth = recurrenceJson.byMonth ? recurrenceJson.byMonth - 1 : baseDate.getMonth();
  const baseDay = recurrenceJson.byMonthDay || baseDate.getDate();

  let yearOffset = 0;
  let safety = 0;
  while (safety < maxOccurrences) {
    const candidate = new Date(baseDate.getFullYear() + yearOffset, baseMonth, baseDay);
    if (candidate.getMonth() === baseMonth && candidate.getDate() === baseDay) {
      const occurrenceStart = getLocalDateString(candidate);
      if (occurrenceStart > effectiveEnd) break;
      pushOccurrence(occurrenceStart);
      if (recurrenceJson.count && generatedCount >= recurrenceJson.count) break;
    }
    yearOffset += interval;
    safety += 1;
  }

  return result;
};

export const isCustomEventActiveOnDate = (event: CustomEvent, dateKey: string) => (
  getEventOccurrenceSpansInWindow(event, dateKey, dateKey, 500)
    .some((span) => isDateInRangeInclusive(dateKey, span.start, span.end))
);
