import { homeColors } from '@/components/screens/home/homeTheme';
import type { CalendarCollectionId, CustomEvent, FixedAnnualEvent } from '@/utils/calendar/types';

/** Calendar palette: the Home screen's navy family plus fixed colors per calendar layer. */
export const takvimColors = {
  ...homeColors,
  surface: '#0B1018',
  cellPressed: '#141C28',
  selectedFill: '#0A6FF5',
  todayRing: '#8FB9FF',
  outsideText: '#4A5465',
  weekendText: '#A8BFD8',
  holidayText: '#FF9F9F',
  weekNumberText: '#5B6B82',
  holiday: '#A855F7',
  fixed: '#FFC107',
  specialDay: '#EC4899',
  specialWeek: '#2DD4BF',
  divider: '#1C2533',
} as const;

export type CalendarDayItemKind = 'custom' | 'fixed' | 'holiday' | 'specialDay' | 'specialWeek';

/** One visible entry on a calendar day (grid dots, accessibility labels, agenda). */
export type CalendarDayItem = {
  key: string;
  kind: CalendarDayItemKind;
  title: string;
  color: string;
  allDay: boolean;
  time?: string;
  endTime?: string;
  collectionId?: CalendarCollectionId;
  eventId?: string;
  occurrenceStart?: string;
};

export type CalendarTimelineBlock = {
  key: string;
  title: string;
  color: string;
  startMinutes: number;
  endMinutes: number;
  column: number;
  columnCount: number;
  timeLabel: string;
  event: CustomEvent;
};

export type AgendaRow =
  | { type: 'header'; key: string; label: string }
  | {
    type: 'item';
    key: string;
    kind: CalendarDayItemKind;
    title: string;
    description?: string;
    date: string;
    endDate?: string;
    timeLabel: string;
    color: string;
    ongoing: boolean;
    event?: CustomEvent;
    fixed?: FixedAnnualEvent;
  };
