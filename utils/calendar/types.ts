export type ReminderUnit = 'minute' | 'hour' | 'day';

export interface EventReminder {
  amount: number;
  unit: ReminderUnit;
}

export type EventNotification =
  | {
    type: 'notification';
    offsetMinutes: number;
  }
  | {
    type: 'notification';
    daysBefore: number;
    atTime: string;
  };

export interface EventRecurrence {
  label?: string;
  rrule?: string;
  exdates?: string[];
  json?: {
    freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
    interval?: number;
    byDay?: string[];
    bySetPos?: number;
    byMonth?: number;
    byMonthDay?: number;
    until?: string;
    count?: number;
  };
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
}

export type CalendarCollectionId = 'personal' | 'family' | 'work' | 'health';

export type RecurrencePresetId = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'weekdays' | 'custom';

export type ReminderQuickPresetId =
  | 'none'
  | 'sameDay'
  | 'tenMinutesBefore'
  | 'thirtyMinutesBefore'
  | 'oneHourBefore'
  | 'oneDayBefore'
  | 'twoDaysBefore'
  | 'oneWeekBefore'
  | 'twoWeeksBefore'
  | 'custom';

export type CalendarVisualMode = 'year' | 'month' | 'week' | 'day' | 'agenda';

export const ALL_DAY_REMINDER_PRESETS: ReminderQuickPresetId[] = ['none', 'sameDay', 'oneDayBefore', 'twoDaysBefore', 'oneWeekBefore', 'twoWeeksBefore', 'custom'];
export const TIMED_REMINDER_PRESETS: ReminderQuickPresetId[] = ['none', 'sameDay', 'tenMinutesBefore', 'thirtyMinutesBefore', 'oneHourBefore', 'oneDayBefore', 'oneWeekBefore', 'custom'];

export interface CustomEvent {
  id: string;
  date: string;
  title: string;
  description?: string;
  time?: string;
  endDate?: string;
  endTime?: string;
  allDay?: boolean;
  recurrence?: EventRecurrence;
  reminders?: EventReminder[];
  notifications?: EventNotification[];
  collectionId?: CalendarCollectionId;
  isImportant?: boolean;
  /**
   * true: on a recurring event `endDate` is the length of every occurrence (written by the current
   * editors). Without it, older builds meant the series end; see utils/calendar/normalize.ts.
   */
  endDateIsSpan?: boolean;
}

export interface ImportantDayMarking {
  dots: { color: string; selectedDotColor: string }[];
  marked: boolean;
  label: string;
}

export interface FixedAnnualEvent {
  id: string;
  month: string;
  day: string;
  title: string;
  type?: 'birthday' | 'myBirthday' | 'other';
}

export interface DotStyle {
  key?: string;
  color: string;
  selectedDotColor?: string;
}

export interface CustomMarking {
  marked?: boolean;
  selected?: boolean;
  disabled?: boolean;
  disableTouchEvent?: boolean;
  selectedColor?: string;
  selectedTextColor?: string;
  dots?: DotStyle[];
}

export const CALENDAR_COLLECTIONS: Array<{ id: CalendarCollectionId; color: string; labelTr: string; labelEn: string }> = [
  { id: 'personal', color: '#8B5CF6', labelTr: 'Kişisel', labelEn: 'Personal' },
  { id: 'family', color: '#FB7185', labelTr: 'Aile', labelEn: 'Family' },
  { id: 'work', color: '#F59E0B', labelTr: 'İş', labelEn: 'Work' },
  { id: 'health', color: '#22C55E', labelTr: 'Sağlık', labelEn: 'Health' },
];

export const isCalendarCollectionId = (value: unknown): value is CalendarCollectionId =>
  CALENDAR_COLLECTIONS.some((item) => item.id === value);

