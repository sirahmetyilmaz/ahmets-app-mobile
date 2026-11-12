import { homeColors } from '@/components/screens/home/homeTheme';
import { uiColors } from '@/constants/uiTheme';
import type { CalendarCollectionId, CustomEvent, FixedAnnualEvent } from '@/utils/calendar/types';

/** Calendar palette: the Home screen's navy family plus fixed colors per calendar layer. */
export const takvimColors = {
  ...homeColors,
  surface: uiColors.background,
  cellPressed: uiColors.surface,
  selectedFill: uiColors.primary,
  todayRing: '#F7C77A',
  outsideText: '#4F5466',
  weekendText: '#B3A58E',
  holidayText: '#FF9F9F',
  weekNumberText: '#6B7085',
  holiday: '#A855F7',
  fixed: '#FFC107',
  specialDay: '#EC4899',
  specialWeek: '#2DD4BF',
  divider: uiColors.border,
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
