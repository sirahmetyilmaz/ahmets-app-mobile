import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';
import { getLocalDateString } from '@/utils/calendar/dateUtils';
import type { DisplayEvent } from './TakvimScreenModel';
import { TakvimSwipeArea } from './TakvimSwipeArea';
import { takvimColors, type CalendarTimelineBlock } from './takvimTheme';

type TakvimDayTimelineProps = {
  dateKey: string;
  allDayEvents: DisplayEvent[];
  blocks: CalendarTimelineBlock[];
  getAllDayColor: (event: DisplayEvent) => string;
  getAllDayTitle: (event: DisplayEvent) => string;
  onPressBlock: (block: CalendarTimelineBlock) => void;
  onPressAllDay: (event: DisplayEvent) => void;
  onPressHour: (hour: number) => void;
  onSwipe: (offset: -1 | 1) => void;
  tx: (tr: string, en: string) => string;
};

const HOUR_HEIGHT = 52;
const LABEL_WIDTH = 52;
const DEFAULT_START_HOUR = 6;

export function TakvimDayTimeline({
  dateKey,
  allDayEvents,
  blocks,
  getAllDayColor,
  getAllDayTitle,
  onPressBlock,
  onPressAllDay,
  onPressHour,
  onSwipe,
  tx,
}: TakvimDayTimelineProps) {
  const [trackWidth, setTrackWidth] = useState(0);
  const [showEarlyHours, setShowEarlyHours] = useState(false);
  const [nowMinutes, setNowMinutes] = useState(() => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  });
  const isToday = dateKey === getLocalDateString();

  useEffect(() => {
    if (!isToday) return undefined;
    const timer = setInterval(() => {
      const now = new Date();
      setNowMinutes(now.getHours() * 60 + now.getMinutes());
    }, 60000);
    return () => clearInterval(timer);
  }, [isToday]);

  const earliestBlockHour = blocks.length ? Math.floor(Math.min(...blocks.map((block) => block.startMinutes)) / 60) : 24;
  const startHour = showEarlyHours ? 0 : Math.min(DEFAULT_START_HOUR, earliestBlockHour);
  const hours = useMemo(() => Array.from({ length: 24 - startHour }).map((_, index) => startHour + index), [startHour]);
  const offsetMinutes = startHour * 60;
  const columnAreaWidth = Math.max(0, trackWidth - LABEL_WIDTH - 6);

  return (
    <TakvimSwipeArea onSwipe={onSwipe}>
      {allDayEvents.length > 0 ? (
        <View style={styles.allDayWrap}>
          <Text style={styles.allDayLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Tüm gün', 'All day')}</Text>
          <View style={styles.allDayList}>
            {allDayEvents.map((event) => (
              <Pressable
                key={`allday-${event.type}-${event.id}`}
                onPress={() => onPressAllDay(event)}
                style={({ pressed }) => [styles.allDayChip, { borderLeftColor: getAllDayColor(event) }, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`${tx('Tüm gün', 'All day')}: ${getAllDayTitle(event)}`}
              >
                <Text style={styles.allDayChipText} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {getAllDayTitle(event)}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {startHour > 0 ? (
        <Pressable
          onPress={() => setShowEarlyHours(true)}
          style={({ pressed }) => [styles.earlyToggle, pressed ? { opacity: 0.7 } : null]}
          accessibilityRole="button"
          accessibilityLabel={tx('Gece saatlerini göster', 'Show early hours')}
        >
          <Ionicons name="chevron-up" size={14} color={takvimColors.accent} />
          <Text style={styles.earlyToggleText}>{tx(`00:00 – ${String(startHour).padStart(2, '0')}:00 saatlerini göster`, `Show 00:00 – ${String(startHour).padStart(2, '0')}:00`)}</Text>
        </Pressable>
      ) : null}

      <View
        style={[styles.track, { height: hours.length * HOUR_HEIGHT }]}
        onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
      >
        {hours.map((hour, index) => (
          <Pressable
            key={`hour-${hour}`}
            onPress={() => onPressHour(hour)}
            style={[styles.hourRow, { top: index * HOUR_HEIGHT }]}
            accessibilityRole="button"
            accessibilityLabel={tx(`${String(hour).padStart(2, '0')}:00 için etkinlik ekle`, `Add event at ${String(hour).padStart(2, '0')}:00`)}
          >
            <Text style={styles.hourLabel} maxFontSizeMultiplier={1.2}>{`${String(hour).padStart(2, '0')}:00`}</Text>
            <View style={styles.hourLine} />
          </Pressable>
        ))}

        {isToday && nowMinutes >= offsetMinutes ? (
          <View pointerEvents="none" style={[styles.nowLine, { top: ((nowMinutes - offsetMinutes) / 60) * HOUR_HEIGHT, left: LABEL_WIDTH }]}>
            <View style={styles.nowDot} />
          </View>
        ) : null}

        {columnAreaWidth > 0 ? blocks.map((block) => {
          const top = ((Math.max(block.startMinutes, offsetMinutes) - offsetMinutes) / 60) * HOUR_HEIGHT;
          const height = Math.max(26, ((block.endMinutes - Math.max(block.startMinutes, offsetMinutes)) / 60) * HOUR_HEIGHT - 2);
          const columnWidth = columnAreaWidth / block.columnCount;
          return (
            <Pressable
              key={block.key}
              onPress={() => onPressBlock(block)}
              style={({ pressed }) => [
                styles.block,
                {
                  top,
                  height,
                  left: LABEL_WIDTH + 4 + block.column * columnWidth,
                  width: columnWidth - 4,
                  borderLeftColor: block.color,
                  backgroundColor: `${block.color}2E`,
                },
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`${block.title}, ${block.timeLabel}`}
              accessibilityHint={tx('Düzenlemek için dokun', 'Tap to edit')}
            >
              <Text style={styles.blockTitle} numberOfLines={height > 40 ? 2 : 1} maxFontSizeMultiplier={1.2}>{block.title}</Text>
              {height > 40 ? <Text style={styles.blockTime} numberOfLines={1} maxFontSizeMultiplier={1.2}>{block.timeLabel}</Text> : null}
            </Pressable>
          );
        }) : null}
      </View>
    </TakvimSwipeArea>
  );
}

const styles = StyleSheet.create({
  allDayWrap: {
    flexDirection: 'row',
    gap: 8,
    padding: 10,
    marginBottom: 10,
    borderRadius: 14,
    backgroundColor: takvimColors.panel,
    borderWidth: 1,
    borderColor: takvimColors.panelBorder,
  },
  allDayLabel: {
    width: LABEL_WIDTH - 8,
    color: takvimColors.textMuted,
    fontSize: 11,
    fontFamily: uiFonts.bold,
    paddingTop: 7,
  },
  allDayList: {
    flex: 1,
    gap: 6,
  },
  allDayChip: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 8,
    borderLeftWidth: 4,
    backgroundColor: takvimColors.chip,
  },
  allDayChipText: {
    color: takvimColors.textPrimary,
    fontSize: 13,
    fontFamily: uiFonts.semibold,
  },
  earlyToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    alignSelf: 'flex-start',
    paddingHorizontal: 4,
  },
  earlyToggleText: {
    color: takvimColors.accent,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  track: {
    position: 'relative',
    borderRadius: 14,
    backgroundColor: takvimColors.surface,
    borderWidth: 1,
    borderColor: takvimColors.panelBorder,
    overflow: 'hidden',
  },
  hourRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: HOUR_HEIGHT,
    flexDirection: 'row',
  },
  hourLabel: {
    width: LABEL_WIDTH,
    paddingLeft: 8,
    paddingTop: 4,
    color: takvimColors.textMuted,
    fontSize: 11,
    fontFamily: uiFonts.bold,
  },
  hourLine: {
    flex: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: takvimColors.divider,
  },
  nowLine: {
    position: 'absolute',
    right: 0,
    height: 2,
    backgroundColor: uiColors.danger,
  },
  nowDot: {
    position: 'absolute',
    left: -4,
    top: -3,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: uiColors.danger,
  },
  block: {
    position: 'absolute',
    borderRadius: 8,
    borderLeftWidth: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  blockTitle: {
    color: takvimColors.textPrimary,
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  blockTime: {
    color: takvimColors.chipText,
    fontSize: 11,
    fontFamily: uiFonts.semibold,
    marginTop: 2,
  },
  pressed: {
    opacity: 0.7,
  },
});
