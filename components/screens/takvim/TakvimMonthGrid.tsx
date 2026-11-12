import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';
import { addDaysToDateKey, buildMonthGridDateKeys, getIsoWeekNumber, parseDateKey } from '@/utils/calendar/dateUtils';
import { TakvimSwipeArea } from './TakvimSwipeArea';
import { takvimColors, type CalendarDayItem } from './takvimTheme';

type TakvimMonthGridProps = {
  mode: 'month' | 'week';
  monthDateKey: string;
  selectedDate: string | null;
  todayKey: string;
  dayIndex: Record<string, CalendarDayItem[]>;
  showWeekNumbers: boolean;
  language: 'tr' | 'en';
  tx: (tr: string, en: string) => string;
  onPressDay: (dateKey: string) => void;
  onSwipe: (offset: -1 | 1) => void;
};

type DayCellModel = {
  dateKey: string;
  dayNumber: number;
  inMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  isWeekend: boolean;
  isHoliday: boolean;
  dots: string[];
  hasMore: boolean;
  accessibilityLabel: string;
};

const WEEKDAY_LABELS = {
  tr: ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'],
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
};

const MAX_DOTS = 3;

const DayCell = React.memo(function DayCell({ cell, compact, onPressDay }: { cell: DayCellModel; compact: boolean; onPressDay: (dateKey: string) => void }) {
  return (
    <Pressable
      onPress={() => onPressDay(cell.dateKey)}
      style={({ pressed }) => [styles.cell, compact && styles.cellCompact, pressed && styles.cellPressed]}
      accessibilityRole="button"
      accessibilityLabel={cell.accessibilityLabel}
      accessibilityState={{ selected: cell.isSelected }}
      hitSlop={2}
    >
      <View
        style={[
          styles.dayBubble,
          cell.isToday && !cell.isSelected && styles.dayBubbleToday,
          cell.isSelected && styles.dayBubbleSelected,
        ]}
      >
        <Text
          maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
          style={[
            styles.dayNumber,
            !cell.inMonth && styles.dayNumberOutside,
            cell.inMonth && cell.isWeekend && styles.dayNumberWeekend,
            cell.inMonth && cell.isHoliday && styles.dayNumberHoliday,
            cell.isToday && !cell.isSelected && styles.dayNumberToday,
            cell.isSelected && styles.dayNumberSelected,
          ]}
        >
          {cell.dayNumber}
        </Text>
      </View>
      <View style={[styles.dotRow, !cell.inMonth && styles.dotRowOutside]}>
        {cell.dots.map((color, index) => (
          <View key={`${cell.dateKey}-dot-${index}`} style={[styles.dot, { backgroundColor: color }]} />
        ))}
        {cell.hasMore ? <Text style={styles.moreText} maxFontSizeMultiplier={1}>+</Text> : null}
      </View>
    </Pressable>
  );
}, (prev, next) => (
  prev.compact === next.compact
  && prev.onPressDay === next.onPressDay
  && prev.cell.dateKey === next.cell.dateKey
  && prev.cell.isSelected === next.cell.isSelected
  && prev.cell.isToday === next.cell.isToday
  && prev.cell.inMonth === next.cell.inMonth
  && prev.cell.isHoliday === next.cell.isHoliday
  && prev.cell.hasMore === next.cell.hasMore
  && prev.cell.accessibilityLabel === next.cell.accessibilityLabel
  && prev.cell.dots.join('|') === next.cell.dots.join('|')
));

export function TakvimMonthGrid({
  mode,
  monthDateKey,
  selectedDate,
  todayKey,
  dayIndex,
  showWeekNumbers,
  language,
  tx,
  onPressDay,
  onSwipe,
}: TakvimMonthGridProps) {
  const locale = language === 'en' ? 'en-US' : 'tr-TR';

  const rows = useMemo(() => {
    const base = parseDateKey(monthDateKey) || new Date();
    const formatter = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

    const buildCell = (dateKey: string, dayNumber: number, inMonth: boolean): DayCellModel => {
      const items = dayIndex[dateKey] || [];
      const parsed = parseDateKey(dateKey);
      const weekday = parsed ? parsed.getDay() : 1;
      const dots: string[] = [];
      items.forEach((item) => {
        if (!dots.includes(item.color) && dots.length < MAX_DOTS) dots.push(item.color);
      });
      const isToday = dateKey === todayKey;
      const isSelected = dateKey === selectedDate;
      const parts = [parsed ? formatter.format(parsed) : dateKey];
      if (isToday) parts.push(tx('bugün', 'today'));
      if (items.length === 0) parts.push(tx('etkinlik yok', 'no events'));
      else {
        parts.push(tx(`${items.length} kayıt`, `${items.length} item${items.length === 1 ? '' : 's'}`));
        parts.push(items.slice(0, 3).map((item) => item.title).join(', '));
      }
      return {
        dateKey,
        dayNumber,
        inMonth,
        isToday,
        isSelected,
        isWeekend: weekday === 0 || weekday === 6,
        isHoliday: items.some((item) => item.kind === 'holiday'),
        dots,
        hasMore: items.length > dots.length && items.length > MAX_DOTS,
        accessibilityLabel: parts.join(', '),
      };
    };

    if (mode === 'week') {
      const anchor = selectedDate && parseDateKey(selectedDate) ? selectedDate : monthDateKey;
      const anchorDate = parseDateKey(anchor) || base;
      const mondayOffset = (anchorDate.getDay() + 6) % 7;
      const weekStart = addDaysToDateKey(anchor, -mondayOffset);
      return [Array.from({ length: 7 }).map((_, index) => {
        const dateKey = addDaysToDateKey(weekStart, index);
        return buildCell(dateKey, Number(dateKey.slice(8, 10)), true);
      })];
    }

    const grid = buildMonthGridDateKeys(base.getFullYear(), base.getMonth());
    const result: DayCellModel[][] = [];
    for (let rowIndex = 0; rowIndex < 6; rowIndex += 1) {
      const rowCells = grid.slice(rowIndex * 7, rowIndex * 7 + 7);
      // Skip a trailing row made only of next-month days.
      if (rowIndex >= 4 && !rowCells.some((cell) => cell.inCurrentMonth)) continue;
      result.push(rowCells.map((cell) => buildCell(cell.dateKey, cell.dayNumber, cell.inCurrentMonth)));
    }
    return result;
  }, [dayIndex, locale, mode, monthDateKey, selectedDate, todayKey, tx]);

  const weekdayLabels = WEEKDAY_LABELS[language === 'en' ? 'en' : 'tr'];

  return (
    <View style={styles.wrap}>
      <View style={styles.weekdayRow}>
        {showWeekNumbers ? <View style={styles.weekNumberCell} /> : null}
        {weekdayLabels.map((label, index) => (
          <Text
            key={`weekday-${label}`}
            style={[styles.weekdayText, index >= 5 && styles.weekdayTextWeekend]}
            maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
            importantForAccessibility="no"
          >
            {label}
          </Text>
        ))}
      </View>
      <TakvimSwipeArea onSwipe={onSwipe}>
        {rows.map((row) => (
          <View key={`row-${row[0]?.dateKey}`} style={styles.row}>
            {showWeekNumbers ? (
              <View style={styles.weekNumberCell}>
                <Text
                  style={styles.weekNumberText}
                  maxFontSizeMultiplier={1.2}
                  accessibilityLabel={tx(`${getIsoWeekNumber(row[0].dateKey)}. hafta`, `Week ${getIsoWeekNumber(row[0].dateKey)}`)}
                >
                  {getIsoWeekNumber(row[0].dateKey)}
                </Text>
              </View>
            ) : null}
            {row.map((cell) => (
              <DayCell key={cell.dateKey} cell={cell} compact={mode === 'week'} onPressDay={onPressDay} />
            ))}
          </View>
        ))}
      </TakvimSwipeArea>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 16,
    backgroundColor: takvimColors.surface,
    borderWidth: 1,
    borderColor: takvimColors.panelBorder,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  weekdayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 6,
    marginBottom: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: takvimColors.divider,
  },
  weekdayText: {
    flex: 1,
    textAlign: 'center',
    color: takvimColors.textMuted,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  weekdayTextWeekend: {
    color: takvimColors.weekendText,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  weekNumberCell: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 13,
  },
  weekNumberText: {
    color: takvimColors.weekNumberText,
    fontSize: 10,
    fontFamily: uiFonts.bold,
  },
  cell: {
    flex: 1,
    alignItems: 'center',
    paddingTop: 4,
    paddingBottom: 6,
    minHeight: 54,
    borderRadius: 12,
  },
  cellCompact: {
    minHeight: 58,
  },
  cellPressed: {
    backgroundColor: takvimColors.cellPressed,
  },
  dayBubble: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  dayBubbleToday: {
    borderColor: takvimColors.todayRing,
  },
  dayBubbleSelected: {
    backgroundColor: takvimColors.selectedFill,
    borderColor: takvimColors.selectedFill,
  },
  dayNumber: {
    color: takvimColors.textPrimary,
    fontSize: 16,
    fontFamily: uiFonts.semibold,
  },
  dayNumberOutside: {
    color: takvimColors.outsideText,
    fontFamily: uiFonts.medium,
  },
  dayNumberWeekend: {
    color: takvimColors.weekendText,
  },
  dayNumberHoliday: {
    color: takvimColors.holidayText,
  },
  dayNumberToday: {
    color: takvimColors.todayRing,
    fontFamily: uiFonts.extrabold,
  },
  dayNumberSelected: {
    color: uiColors.onPrimary,
    fontFamily: uiFonts.extrabold,
  },
  dotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    height: 8,
    marginTop: 4,
  },
  dotRowOutside: {
    opacity: 0.35,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  moreText: {
    color: takvimColors.textMuted,
    fontSize: 9,
    lineHeight: 10,
    fontFamily: uiFonts.extrabold,
  },
});
