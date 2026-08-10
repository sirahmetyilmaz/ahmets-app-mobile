import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import type { DateData } from 'react-native-calendars';

import { AppButton } from '@/components/ui/AppButton';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import {
  addDaysToDateKey,
  buildMonthGridDateKeys,
  formatShortCalendarDate,
  getLocalDateString,
  parseDateKey
} from '@/utils/calendar/dateUtils';
import { CALENDAR_COLLECTIONS } from '@/utils/calendar/types';
import { styles } from './TakvimScreenStyles';

interface TakvimScreenViewProps {
  [key: string]: any;
}

type CalendarBadgePreviewItem = {
  text: string;
  color: string;
};

type CalendarMonthGridCell = {
  dateKey: string;
  dayNumber: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
  primaryEventTitle: string;
  badgePreview: CalendarBadgePreviewItem[];
  previewSignature: string;
};

type CalendarMonthPageModel = {
  monthDateKey: string;
  visibleRowCount: number;
  selectedWeekRowIndex: number;
  rows: CalendarMonthGridCell[][];
};

type CalendarMonthRowProps = {
  rowIndex: number;
  selectedWeekRowIndex: number;
  isVisibleInMonth: boolean;
  stageLevel: number;
  weekRowHeight: number;
  monthRowHeight: number;
  children: React.ReactNode;
};

type CalendarMonthDayCellProps = {
  dateKey: string;
  dayValue: string;
  isOutside: boolean;
  isSelected: boolean;
  isToday: boolean;
  isWeekend: boolean;
  stageLevel: number;
  badgePreview: CalendarBadgePreviewItem[];
  primaryEventTitle: string;
  previewSignature: string;
  onPressDate: (dateKey: string) => void;
};

type CalendarMonthPageProps = {
  page: CalendarMonthPageModel;
  calendarViewportWidth: number;
  stageLevel: number;
  weekRowHeight: number;
  monthRowHeight: number;
  selectedDate?: string | null;
  onDayPressDate: (dateKey: string) => void;
};

const addMonthsToDateKey = (dateKey: string, offset: number) => {
  const parsed = parseDateKey(dateKey) || new Date();
  const next = new Date(parsed.getFullYear(), parsed.getMonth() + offset, 1);
  return getLocalDateString(next);
};

const formatCalendarCellText = (value: string) => {
  const trimmed = value.includes('?') ? value.split('?').slice(-1)[0].trim() : value.trim();
  if (trimmed.length <= 10) return trimmed;
  return `${trimmed.slice(0, 9).trimEnd()}.`;
};

const parseDateInputToPickerDate = (value?: string) => {
  const match = value?.trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return new Date();
  const [, day, month, year] = match;
  const parsed = new Date(Number(year), Number(month) - 1, Number(day));
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

const formatPickerDate = (date: Date) => (
  `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}.${date.getFullYear()}`
);

const parseTimeInputToPickerDate = (value?: string) => {
  const match = value?.trim().match(/^(\d{2}):(\d{2})$/);
  const parsed = new Date();
  if (!match) {
    parsed.setHours(9, 0, 0, 0);
    return parsed;
  }
  parsed.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return parsed;
};

const formatPickerTime = (date: Date) => (
  `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
);

const buildMonthPageModel = (dateKey: string, selectedDate?: string | null) => {
  const baseDate = parseDateKey(dateKey) || new Date();
  const monthStart = new Date(baseDate.getFullYear(), baseDate.getMonth(), 1);
  const monthDateKey = getLocalDateString(monthStart);
  const grid = buildMonthGridDateKeys(monthStart.getFullYear(), monthStart.getMonth());
  const rowIndexMap = grid.reduce<Record<string, number>>((acc, cell, index) => {
    acc[cell.dateKey] = Math.floor(index / 7);
    return acc;
  }, {});
  const visibleRowCount = Math.max(
    5,
    grid.reduce((max, cell, index) => (
      cell.inCurrentMonth ? Math.max(max, Math.floor(index / 7) + 1) : max
    ), 0)
  );
  const selectedWeekRowIndex = selectedDate && rowIndexMap[selectedDate] !== undefined
    ? rowIndexMap[selectedDate]
    : 0;

  return {
    monthDateKey,
    grid,
    rowIndexMap,
    visibleRowCount,
    selectedWeekRowIndex,
  };
};

const CalendarMonthRow = React.memo(function CalendarMonthRow({
  rowIndex,
  selectedWeekRowIndex,
  isVisibleInMonth,
  stageLevel,
  weekRowHeight,
  monthRowHeight,
  children,
}: CalendarMonthRowProps) {
  const isSelectedRow = rowIndex === selectedWeekRowIndex;
  if (stageLevel === 0 && !isSelectedRow) return null;
  if (stageLevel > 0 && !isVisibleInMonth) return null;

  return (
    <View style={[styles.calendarMonthRow, { height: stageLevel === 0 ? weekRowHeight : monthRowHeight, marginBottom: stageLevel === 0 ? 0 : 4 }]}>
      {children}
    </View>
  );
});

const areBadgeItemsEqual = (left: CalendarBadgePreviewItem[] = [], right: CalendarBadgePreviewItem[] = []) => {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index]?.text !== right[index]?.text || left[index]?.color !== right[index]?.color) return false;
  }
  return true;
};

const CalendarMonthDayCell = React.memo(function CalendarMonthDayCell({
  dateKey,
  dayValue,
  isOutside,
  isSelected,
  isToday,
  isWeekend,
  stageLevel,
  badgePreview,
  primaryEventTitle,
  previewSignature,
  onPressDate,
}: CalendarMonthDayCellProps) {
  const previewItems = badgePreview.length > 0
    ? badgePreview
    : (!isOutside && primaryEventTitle
      ? [{ text: primaryEventTitle, color: '#DCE7F5' }]
      : []);
  const visiblePreviewItems = stageLevel === 0 ? previewItems.slice(0, 1) : previewItems;

  return (
    <Pressable onPress={() => onPressDate(dateKey)}>
      <View
        style={[
          styles.calendarDayCell,
          isOutside && styles.calendarDayCellOutside,
        ]}
      >
        <View style={styles.calendarDayCellContent}>
          <Text
            style={[
              styles.calendarDayCellNumber,
              isOutside && styles.calendarDayCellNumberDisabled,
              isWeekend && styles.calendarDayCellNumberWeekend,
              isToday && styles.calendarDayCellNumberToday,
              isSelected && styles.calendarDayCellNumberSelected,
            ]}
          >
            {dayValue}
          </Text>
          {visiblePreviewItems.length > 0 ? (
            <View style={styles.calendarDayDetailsWrap}>
              <View style={styles.calendarDayBadgeList}>
                {visiblePreviewItems.map((badge, index: number) => (
                  <View key={`${dateKey}-${badge.text}-${index}`} style={styles.calendarDayBadgeLine}>
                    <View style={[styles.calendarDayBadgeDot, { backgroundColor: badge.color }]} />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.7}
                      style={[styles.calendarDayBadgeText, { color: badge.color }]}
                    >
                      {formatCalendarCellText(badge.text)}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}
        </View>
        {isToday ? <View pointerEvents="none" style={styles.calendarDayCellTodayFrame} /> : null}
        {isSelected ? <View pointerEvents="none" style={styles.calendarDayCellSelected} /> : null}
      </View>
    </Pressable>
  );
}, (prevProps, nextProps) => (
  prevProps.dateKey === nextProps.dateKey
  && prevProps.dayValue === nextProps.dayValue
  && prevProps.isOutside === nextProps.isOutside
  && prevProps.isSelected === nextProps.isSelected
  && prevProps.isToday === nextProps.isToday
  && prevProps.isWeekend === nextProps.isWeekend
  && prevProps.stageLevel === nextProps.stageLevel
  && prevProps.primaryEventTitle === nextProps.primaryEventTitle
  && prevProps.previewSignature === nextProps.previewSignature
  && areBadgeItemsEqual(prevProps.badgePreview, nextProps.badgePreview)
));

const CalendarMonthPage = React.memo(function CalendarMonthPage({
  page,
  calendarViewportWidth,
  stageLevel,
  weekRowHeight,
  monthRowHeight,
  selectedDate,
  onDayPressDate,
}: CalendarMonthPageProps) {
  return (
    <View
      style={[
        styles.calendarMonthPage,
        { width: calendarViewportWidth },
      ]}
    >
      <View style={styles.calendarMonthGrid}>
        {page.rows.map((rowCells, rowIndex: number) => (
          <CalendarMonthRow
            key={`month-row-${page.monthDateKey}-${rowIndex}`}
            rowIndex={rowIndex}
            selectedWeekRowIndex={page.selectedWeekRowIndex}
            isVisibleInMonth={rowIndex < page.visibleRowCount}
            stageLevel={stageLevel}
            weekRowHeight={weekRowHeight}
            monthRowHeight={monthRowHeight}
          >
            {rowCells.map((cell) => {
              const dateKey = cell.dateKey;
              return (
                <View
                  key={`month-cell-${dateKey}-${cell.previewSignature}-${selectedDate === dateKey ? 'selected' : 'idle'}-${cell.isToday ? 'today' : 'normal'}`}
                  style={styles.calendarMonthCellWrap}
                >
                  <CalendarMonthDayCell
                    key={`day-cell-${dateKey}-${cell.previewSignature}-${selectedDate === dateKey ? 'selected' : 'idle'}-${cell.isToday ? 'today' : 'normal'}`}
                    dateKey={dateKey}
                    dayValue={String(cell.dayNumber)}
                    isOutside={!cell.inCurrentMonth}
                    isSelected={Boolean(selectedDate && selectedDate === dateKey)}
                    isToday={cell.isToday}
                    isWeekend={cell.isWeekend}
                    stageLevel={stageLevel}
                    badgePreview={cell.badgePreview}
                    primaryEventTitle={cell.primaryEventTitle}
                    previewSignature={cell.previewSignature}
                    onPressDate={onDayPressDate}
                  />
                </View>
              );
            })}
          </CalendarMonthRow>
        ))}
      </View>
    </View>
  );
});

export function TakvimScreenView(props: TakvimScreenViewProps) {
  const {
    activeCollectionFilter,
    activeDateKey,
    addFixedEventModalVisible,
    addNotificationRow,
    allDatesList,
    allEventsForSelectedDate,
    applyCalendarVisualMode,
    applyNotificationCustomModal,
    applyNotificationPreset,
    calendarElasticAnim,
    calendarHandlePanResponder,
    calendarHeightAnim,
    calendarListRef,
    calendarMonthModeHeight,
    calendarMutationPending,
    calendarMutationStatus,
    calendarTheme,
    calendarViewportWidth,
    calendarVisualMode,
    calendarWeekModeHeight,
    currentCalendarViewDate,
    currentEventRecurrence,
    currentMonthLabel,
    customMonthlyDayLabel,
    customMonthlyNthWeekdayLabel,
    customRecurrenceCount,
    customRecurrenceEndMode,
    customRecurrenceInterval,
    customRecurrenceMonthMode,
    customRecurrenceOpen,
    customRecurrenceUntilInput,
    customRecurrenceUnit,
    customRecurrenceWeekdays,
    datesArchiveModalVisible,
    dayTimelineHourSlots,
    editingCustomEventId,
    eventNotifications,
    eventRecurrencePreset,
    fixedAnnualEvents,
    formatReminderSummary,
    getCollectionLabel,
    getEventBadgesForDate,
    getEventsForDate,
    getFixedEventTypeLabel,
    getNotificationSummaryLabel,
    handleAddFixedAnnualEvent,
    handleCalendarLayout,
    handleDeleteEvent,
    handleDeleteFixedAnnualEvent,
    handleDeleteSpecialEvent,
    handleEditFixedAnnualEvent,
    handleMonthChange,
    handleRecurringSeriesScope,
    handleSaveCustomEvent,
    handleSaveSpecialEvent,
    handleStartEditCustomEvent,
    isCalendarExpanded,
    isLoadingHolidays,
    jumpToToday,
    language,
    manageFixedEventsModalVisible,
    markedDates,
    modalVisible,
    moveSelectedDateBy,
    notificationCustomAllDayAmount,
    notificationCustomAllDayTime,
    notificationCustomAllDayUnit,
    notificationCustomOpen,
    notificationCustomTimedAmount,
    notificationCustomTimedUnit,
    onDayPress,
    openCreateEventModal,
    openNotificationCustomModal,
    renderEventItem,
    removeNotificationRow,
    resetNotificationCustomState,
    seriesActionState,
    selectedDate,
    selectedDayAllDayCount,
    selectedDayAllDayEvents,
    selectedDayTimedCount,
    selectedDayTimelineEvents,
    setActiveCollectionFilter,
    setAddFixedEventModalVisible,
    setCurrentCalendarViewDate,
    setCustomRecurrenceCount,
    setCustomRecurrenceEndMode,
    setCustomRecurrenceInterval,
    setCustomRecurrenceMonthMode,
    setCustomRecurrenceOpen,
    setCustomRecurrenceUntilInput,
    setCustomRecurrenceUnit,
    setDatesArchiveModalVisible,
    setEditingEventId,
    setEventRecurrencePreset,
    setExpandedSpecialManager,
    setManageFixedEventsModalVisible,
    setModalVisible,
    setNotificationCustomAllDayAmount,
    setNotificationCustomAllDayTime,
    setNotificationCustomAllDayUnit,
    setNotificationCustomOpen,
    setNotificationCustomTimedAmount,
    setNotificationCustomTimedUnit,
    setSelectedDate,
    setShowDayTools,
    setTempEventAllDay,
    setTempEventCollectionId,
    setTempEventDateInput,
    setTempEventEndDateInput,
    setTempEventDescription,
    setTempEventEndTime,
    setTempEventStartTime,
    setTempEventTitle,
    setTempFixedEventDay,
    setTempFixedEventMonth,
    setTempFixedEventTitle,
    setTempFixedEventType,
    setTopCalendarMenuOpen,
    setSpecialEditDateInput,
    setSpecialEditEndDateInput,
    setSpecialEditSource,
    setSpecialEditTitle,
    setSpecialManagerOpen,
    showDayTools,
    specialEditDateInput,
    specialEditEndDateInput,
    specialEditSource,
    specialEditSourceId,
    specialEditTitle,
    specialManagerEvents,
    specialManagerOpen,
    expandedSpecialManager,
    startEditSpecialEvent,
    startNewSpecialEvent,
    tempEventAllDay,
    tempEventCollectionId,
    tempEventDateInput,
    tempEventDateWeekday,
    tempEventDescription,
    tempEventEndDateInput,
    tempEventEndDateWeekday,
    tempEventEndTime,
    tempEventStartTime,
    tempEventTitle,
    tempFixedEventDay,
    tempFixedEventMonth,
    tempFixedEventTitle,
    tempFixedEventType,
    toggleCalendarExpanded,
    toggleCustomRecurrenceWeekday,
    topCalendarMenuOpen,
    tx,
    weekDateKeys,
    yearMiniMonths,
    closeSeriesActionDialog,
  } = props;
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  const [eventDatePickerVisible, setEventDatePickerVisible] = useState(false);
  const [eventDatePickerTarget, setEventDatePickerTarget] = useState<'start' | 'end'>('start');
  const [eventStartTimePickerVisible, setEventStartTimePickerVisible] = useState(false);
  const [eventEndTimePickerVisible, setEventEndTimePickerVisible] = useState(false);
  const [recurrenceUntilPickerVisible, setRecurrenceUntilPickerVisible] = useState(false);
  const [notificationAllDayTimePickerVisible, setNotificationAllDayTimePickerVisible] = useState(false);
  const [displayMonthDateKey, setDisplayMonthDateKey] = useState(currentCalendarViewDate);
  const monthHeroDate = parseDateKey(displayMonthDateKey) || new Date();
  const monthHeroLabel = new Intl.DateTimeFormat(locale, { month: 'short' }).format(monthHeroDate).replace('.', '').toUpperCase();
  const monthHeroYear = String(monthHeroDate.getFullYear());
  const weekdayHeaderLabels = useMemo(() => (
    language === 'en' ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'] : ['P', 'S', '\u00C7', 'P', 'C', 'C', 'P']
  ), [language]);
  const selectedDateObject = selectedDate ? parseDateKey(selectedDate) : null;
  const selectedDateDayNumber = selectedDateObject ? String(selectedDateObject.getDate()) : '--';
  const selectedDateWeekday = selectedDateObject
    ? new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(selectedDateObject).replace('.', '').toUpperCase()
    : '';
  const [weekHeaderHeight, setWeekHeaderHeight] = useState(0);
  const calendarVerticalPadding = 18;
  const weekRowHeight = 72;
  const monthRowHeight = 74;
  const stageLevel = calendarVisualMode === 'week' ? 0 : 1;
  const monthPages = useMemo(() => ([
    buildMonthPageModel(addMonthsToDateKey(currentCalendarViewDate, -1), selectedDate),
    buildMonthPageModel(currentCalendarViewDate, selectedDate),
    buildMonthPageModel(addMonthsToDateKey(currentCalendarViewDate, 1), selectedDate),
  ]), [currentCalendarViewDate, selectedDate]);
  const monthPageRenderData = useMemo(() => (
    monthPages.map((page) => ({
      ...page,
      rows: Array.from({ length: 6 }).map((_, rowIndex) => (
        page.grid.slice(rowIndex * 7, rowIndex * 7 + 7).map((cell) => {
          const dateKey = cell.dateKey;
          const dateObject = parseDateKey(dateKey);
          const weekDay = dateObject ? dateObject.getDay() : -1;
          const badges = getEventBadgesForDate(dateKey);
          const primaryEventTitle = getEventsForDate(dateKey)[0] || '';
          const previewSignature = [
            dateKey,
            primaryEventTitle,
            ...badges.slice(0, 2).map((badge: any) => `${badge.text}:${badge.color}`),
          ].join('|');
          return {
            ...cell,
            primaryEventTitle,
            badgePreview: badges.slice(0, 2),
            indicatorColors: badges.slice(0, 3).map((badge: any) => badge.color),
            previewSignature,
            isToday: dateKey === getLocalDateString(),
            isWeekend: weekDay === 0 || weekDay === 6,
          };
        })
      )),
    }))
  ), [getEventBadgesForDate, getEventsForDate, monthPages]);
  const currentMonthPage = monthPageRenderData[1];
  const recurrencePresetOptions = useMemo(() => ([
    { value: 'none', label: tx('Tekrarlanmaz', 'Does not repeat') },
    { value: 'daily', label: tx('Her gün', 'Every day') },
    { value: 'weeklyCurrentDay', label: tx('Her hafta seçilen gün', 'Every selected weekday') },
    { value: 'monthlyFirstWeekday', label: tx('Her ayın aynı haftası', 'Monthly same weekday') },
    { value: 'yearlyDate', label: tx('Her yıl aynı tarih', 'Yearly same date') },
    { value: 'weekdays', label: tx('Hafta içi her gün', 'Every weekday') },
    { value: 'custom', label: tx('Özel...', 'Custom...') },
  ]), [tx]);
  const timedNotificationOptions = useMemo(() => ([
    { value: 'at-start', label: tx('Etkinlik başladığında', 'When event starts') },
    { value: '5m', label: tx('5 dakika önce', '5 minutes before') },
    { value: '10m', label: tx('10 dakika önce', '10 minutes before') },
    { value: '15m', label: tx('15 dakika önce', '15 minutes before') },
    { value: '30m', label: tx('30 dakika önce', '30 minutes before') },
    { value: '1h', label: tx('1 saat önce', '1 hour before') },
    { value: '1d', label: tx('1 gün önce', '1 day before') },
    { value: 'custom', label: tx('Özel...', 'Custom...') },
  ]), [tx]);
  const allDayNotificationOptions = useMemo(() => ([
    { value: 'same-day-09', label: tx('Aynı gün saat 09:00', 'Same day at 09:00') },
    { value: '1-day-17', label: tx('1 gün önce saat 17:00', '1 day before at 17:00') },
    { value: '1-day-09', label: tx('1 gün önce saat 09:00', '1 day before at 09:00') },
    { value: '1-week-09', label: tx('1 hafta önce saat 09:00', '1 week before at 09:00') },
    { value: 'custom', label: tx('Özel...', 'Custom...') },
  ]), [tx]);
  useEffect(() => {
    setDisplayMonthDateKey(currentCalendarViewDate);
  }, [currentCalendarViewDate]);
  const calendarSurfaceHeight = useMemo(() => {
    const headerHeight = weekHeaderHeight || 22;
    const rowCount = stageLevel === 0 ? 1 : currentMonthPage.visibleRowCount;
    const activeRowHeight = stageLevel === 0 ? weekRowHeight : monthRowHeight;
    return headerHeight + (rowCount * activeRowHeight) + calendarVerticalPadding;
  }, [calendarVerticalPadding, currentMonthPage.visibleRowCount, monthRowHeight, stageLevel, weekHeaderHeight, weekRowHeight]);

  const shiftVisibleMonth = useCallback((offset: number) => {
    if (calendarVisualMode === 'week') {
      const anchorDateKey = selectedDate || currentCalendarViewDate;
      const nextDateKey = addDaysToDateKey(anchorDateKey, offset * 7);
      setDisplayMonthDateKey(nextDateKey);
      setCurrentCalendarViewDate(nextDateKey);
      setSelectedDate(nextDateKey);
      return;
    }

    const baseDate = parseDateKey(currentCalendarViewDate) || new Date();
    const anchorDate = parseDateKey(selectedDate || currentCalendarViewDate) || baseDate;
    const nextMonth = new Date(baseDate.getFullYear(), baseDate.getMonth() + offset, 1);
    const lastDay = new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0).getDate();
    const nextSelectedDate = new Date(nextMonth.getFullYear(), nextMonth.getMonth(), Math.min(anchorDate.getDate(), lastDay));
    const nextMonthDateKey = getLocalDateString(nextMonth);
    setDisplayMonthDateKey(nextMonthDateKey);
    setCurrentCalendarViewDate(nextMonthDateKey);
    setSelectedDate(getLocalDateString(nextSelectedDate));
  }, [calendarVisualMode, currentCalendarViewDate, selectedDate, setCurrentCalendarViewDate, setSelectedDate]);

  const onDayPressDate = useCallback((dateKey: string) => {
    onDayPress({ dateString: dateKey } as DateData);
  }, [onDayPress]);

  return (
    <AppScreen contentStyle={styles.screenContent}>
      <FlatList
        removeClippedSubviews={false}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        updateCellsBatchingPeriod={60}
        ListHeaderComponent={<>
          <View style={styles.inner}>
            <View style={styles.calendarTopBar}>
              <Pressable onPress={() => setTopCalendarMenuOpen((prev: boolean) => !prev)} style={styles.topIconButton}>
                <Ionicons name="menu-outline" size={24} color="#FFFFFF" />
              </Pressable>
              <View style={styles.topBarCenterSpacer} />
              <View style={styles.topBarRightIcons}>
                <Pressable onPress={() => setShowDayTools((prev: boolean) => !prev)} style={styles.topIconButton}>
                  <Ionicons name="search-outline" size={22} color="#FFFFFF" />
                </Pressable>
                <Pressable onPress={jumpToToday} style={styles.todayChipButton}>
                  <Text style={styles.todayChipText}>{String((parseDateKey(getLocalDateString()) || new Date()).getDate())}</Text>
                </Pressable>
              </View>
            </View>

            {topCalendarMenuOpen ? (
              <View style={styles.topMenuPanel}>
                <View style={styles.viewModePanel}>
                  <Text style={styles.viewModeTitle}>{tx('Görünüm', 'View')}</Text>
                  <View style={styles.viewModeRow}>
                    {([
                      { key: 'year', labelTr: 'Yıllık', labelEn: 'Year' },
                      { key: 'month', labelTr: 'Aylık', labelEn: 'Month' },
                      { key: 'week', labelTr: 'Haftalık', labelEn: 'Week' },
                      { key: 'day', labelTr: 'Günlük', labelEn: 'Day' },
                    ] as const).map((modeItem) => {
                      const isActive = calendarVisualMode === modeItem.key;
                      return (
                        <Pressable
                          key={modeItem.key}
                          onPress={() => {
                            applyCalendarVisualMode(modeItem.key);
                            setTopCalendarMenuOpen(false);
                          }}
                          style={[styles.viewModeChip, isActive && styles.viewModeChipActive]}
                        >
                          <Text style={[styles.viewModeChipText, isActive && styles.viewModeChipTextActive]}>
                            {tx(modeItem.labelTr, modeItem.labelEn)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
                <AppButton
                  title={tx('Yıllık Sabit Tarihlerim', 'My Fixed Annual Dates')}
                  onPress={() => {
                    setTopCalendarMenuOpen(false);
                    setManageFixedEventsModalVisible(true);
                  }}
                  variant="secondary"
                  leftIcon={<Ionicons name="repeat-outline" size={18} color="#FFFFFF" />}
                  style={styles.generalActionButton}
                />
                <AppButton
                  title={tx('Tarihlerim', 'My Dates')}
                  onPress={() => {
                    setTopCalendarMenuOpen(false);
                    setDatesArchiveModalVisible(true);
                  }}
                  variant="secondary"
                  leftIcon={<Ionicons name="albums-outline" size={18} color="#FFFFFF" />}
                  style={styles.generalActionButton}
                />
              </View>
            ) : null}

            {isLoadingHolidays ? <Text style={styles.loadingText}>{tx('Resmi tatiller yükleniyor...', 'Official holidays are loading...')}</Text> : null}
            {calendarMutationStatus ? (
              <View style={[
                styles.calendarStatusBanner,
                calendarMutationStatus.type === 'success' ? styles.calendarStatusBannerSuccess : styles.calendarStatusBannerError,
              ]}>
                <Ionicons
                  name={calendarMutationStatus.type === 'success' ? 'checkmark-circle-outline' : 'alert-circle-outline'}
                  size={18}
                  color={calendarMutationStatus.type === 'success' ? '#D8FFE7' : '#FFE2E0'}
                />
                <Text style={styles.calendarStatusBannerText}>{calendarMutationStatus.message}</Text>
              </View>
            ) : null}

            {calendarVisualMode === 'month' || calendarVisualMode === 'week' ? (
              <View style={styles.monthHeroRow}>
                <Pressable onPress={() => shiftVisibleMonth(-1)} style={styles.monthNavButton}>
                  <Ionicons name="chevron-back" size={22} color="#FFFFFF" />
                </Pressable>
                <Pressable onPress={jumpToToday} style={styles.monthHeroBlock}>
                  <Text style={styles.monthHeroText}>{monthHeroLabel}</Text>
                  <Text style={styles.monthHeroYear}>{monthHeroYear}</Text>
                </Pressable>
                <Pressable onPress={() => shiftVisibleMonth(1)} style={styles.monthNavButton}>
                  <Ionicons name="chevron-forward" size={22} color="#FFFFFF" />
                </Pressable>
              </View>
            ) : null}

            {calendarVisualMode === 'year' ? (
              <View style={styles.yearModeWrap}>
                <View style={styles.yearModeHeaderRow}>
                  <Pressable onPress={() => setCurrentCalendarViewDate(`${Number(currentCalendarViewDate.slice(0, 4)) - 1}-01-01`)} style={styles.dayModeArrowButton}>
                    <Ionicons name="chevron-back" size={20} color="#CFE4FF" />
                  </Pressable>
                  <Text style={styles.yearModeHeaderText}>{currentCalendarViewDate.slice(0, 4)}</Text>
                  <Pressable onPress={() => setCurrentCalendarViewDate(`${Number(currentCalendarViewDate.slice(0, 4)) + 1}-01-01`)} style={styles.dayModeArrowButton}>
                    <Ionicons name="chevron-forward" size={20} color="#CFE4FF" />
                  </Pressable>
                </View>
                <View style={styles.yearModeGrid}>
                  {yearMiniMonths.map((monthItem: any) => (
                    <Pressable
                      key={`year-month-${monthItem.year}-${monthItem.monthIndex}`}
                      onPress={() => {
                        setCurrentCalendarViewDate(monthItem.dateKey);
                        setSelectedDate(monthItem.dateKey);
                        applyCalendarVisualMode('month');
                      }}
                      style={styles.yearMonthCard}
                    >
                      <Text style={styles.yearMonthTitle}>{monthItem.monthLabel}</Text>
                      <View style={styles.yearMonthWeekHeaderRow}>
                        {[tx('P', 'M'), tx('S', 'T'), tx('Ç', 'W'), tx('P', 'T'), tx('C', 'F'), tx('C', 'S'), tx('P', 'S')].map((label, index) => (
                          <Text key={`week-header-${monthItem.monthIndex}-${index}`} style={styles.yearMonthWeekHeaderText}>{label}</Text>
                        ))}
                      </View>
                      <View style={styles.yearMonthDayGrid}>
                        {monthItem.grid.map((cell: any) => {
                          const isToday = cell.dateKey === getLocalDateString();
                          const isSelected = selectedDate === cell.dateKey;
                          return (
                            <View
                              key={`year-grid-${monthItem.monthIndex}-${cell.dateKey}`}
                              style={[
                                styles.yearMonthDayCell,
                                isToday && styles.yearMonthDayCellToday,
                                isSelected && styles.yearMonthDayCellSelected,
                              ]}
                            >
                              <Text style={[
                                styles.yearMonthDayText,
                                !cell.inCurrentMonth && styles.yearMonthDayTextOutside,
                                isToday && styles.yearMonthDayTextToday,
                                isSelected && styles.yearMonthDayTextSelected,
                              ]}>
                                {cell.dayNumber}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : calendarVisualMode === 'month' || calendarVisualMode === 'week' ? (
              <>
                <View style={[styles.calendarInlineWrap, { height: calendarSurfaceHeight }]}>
                  <View style={styles.monthWeekHeaderRow} onLayout={(event) => setWeekHeaderHeight(event.nativeEvent.layout.height)}>
                    {weekdayHeaderLabels.map((label, index) => (
                      <View key={`month-weekday-${label}-${index}`} style={styles.monthWeekHeaderCell}>
                        <Text
                          style={[
                            styles.monthWeekHeaderText,
                            index >= 5 && styles.monthWeekHeaderTextWeekend,
                          ]}
                        >
                          {label}
                        </Text>
                      </View>
                    ))}
                  </View>
                  <View
                    style={styles.calendarPagerViewport}
                    onLayout={(event) => handleCalendarLayout?.(event.nativeEvent.layout.width)}
                  >
                    <CalendarMonthPage
                      page={currentMonthPage}
                      calendarViewportWidth={calendarViewportWidth}
                      stageLevel={stageLevel}
                      weekRowHeight={weekRowHeight}
                      monthRowHeight={monthRowHeight}
                      selectedDate={selectedDate}
                      onDayPressDate={onDayPressDate}
                    />
                  </View>
                </View>
              </>
            ) : (
              <View style={styles.compactVisualModeWrap}>
                {calendarVisualMode === 'day' ? (
                  <View style={styles.dayModeWrap}>
                    <View style={styles.dayModeCard}>
                      <Pressable onPress={() => moveSelectedDateBy(-1)} style={styles.dayModeArrowButton}>
                        <Ionicons name="chevron-back" size={20} color="#CFE4FF" />
                      </Pressable>
                      <View style={styles.dayModeCenter}>
                        <Text style={styles.dayModeTitle}>{formatShortCalendarDate(activeDateKey, language)}</Text>
                        <Text style={styles.dayModeSubTitle}>{tx('Günlük zaman çizelgesi', 'Daily timeline')}</Text>
                      </View>
                      <Pressable onPress={() => moveSelectedDateBy(1)} style={styles.dayModeArrowButton}>
                        <Ionicons name="chevron-forward" size={20} color="#CFE4FF" />
                      </Pressable>
                    </View>

                    {selectedDayAllDayEvents.length > 0 ? (
                      <View style={styles.dayTimelineAllDayWrap}>
                        <Text style={styles.dayTimelineAllDayTitle}>{tx('Tüm Gün', 'All Day')}</Text>
                        {selectedDayAllDayEvents.slice(0, 3).map((event: any, index: number) => (
                          <Text key={`all-day-timeline-${event.id}-${index}`} style={styles.dayTimelineAllDayItem} numberOfLines={2}>
                            {event.title}
                          </Text>
                        ))}
                      </View>
                    ) : null}

                    <View style={styles.dayTimelineWrap}>
                      {dayTimelineHourSlots.map((hour: number) => {
                        const slotStart = hour * 60;
                        const slotEnd = slotStart + 59;
                        const slotEvents = selectedDayTimelineEvents.filter((event: any) => event.startMinutes <= slotEnd && event.endMinutes >= slotStart);
                        const hourLabel = `${String(hour).padStart(2, '0')}:00`;
                        return (
                          <View key={`day-slot-${hour}`} style={styles.dayTimelineRow}>
                            <Text style={styles.dayTimelineHour}>{hourLabel}</Text>
                            <View style={styles.dayTimelineRowContent}>
                              {slotEvents.length > 0 ? (
                                slotEvents.map((event: any, index: number) => {
                                  const startHour = Math.floor(event.startMinutes / 60);
                                  const startMinute = event.startMinutes % 60;
                                  const endHour = Math.floor(event.endMinutes / 60);
                                  const endMinute = event.endMinutes % 60;
                                  const rangeLabel = `${String(startHour).padStart(2, '0')}:${String(startMinute).padStart(2, '0')} - ${String(endHour).padStart(2, '0')}:${String(endMinute).padStart(2, '0')}`;
                                  return (
                                    <View key={`timeline-${event.id}-${hour}-${index}`} style={styles.dayTimelineEventItem}>
                                      <Text style={styles.dayTimelineEventTime}>{rangeLabel}</Text>
                                      <Text style={styles.dayTimelineEventTitle} numberOfLines={2}>{event.title}</Text>
                                    </View>
                                  );
                                })
                              ) : (
                                <View style={styles.dayTimelineEmptyLine} />
                              )}
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </View>
            )}
      <Modal animationType="fade" transparent={true} visible={manageFixedEventsModalVisible} onRequestClose={() => setManageFixedEventsModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modernModalView}>
            <View style={styles.modalHeader}>
              <Text style={styles.modernModalTitle}>{tx('Yıllık Sabit Tarihler', 'Fixed Annual Dates')}</Text>
              <AppIconButton
                onPress={() => setManageFixedEventsModalVisible(false)}
                icon={<Ionicons name="close-circle" size={26} color="#8E8E93" />}
              />
            </View>
            <Text style={styles.modalSubTitle}>{tx('Her yıl tekrarlanan özel günlerinizi buradan yönetebilirsiniz.', 'You can manage your yearly recurring special days here.')}</Text>
            
            <AppButton
              title={tx('Yeni Sabit Gün Ekle', 'Add New Fixed Date')}
              variant="secondary"
              onPress={() => { setManageFixedEventsModalVisible(false); setAddFixedEventModalVisible(true); setTempFixedEventTitle(""); setTempFixedEventType('other'); setEditingEventId(null); }}
              style={styles.modernActionButton}
              leftIcon={<Ionicons name="add" size={22} color="#34C759" />}
              rightIcon={<Ionicons name="chevron-forward" size={20} color="#555" />}
            />

            <AppButton
              title={tx('Doğum Günü Ekle', 'Add Birthday')}
              variant="secondary"
              style={styles.modernActionButton}
              onPress={() => {
                setManageFixedEventsModalVisible(false);
                setAddFixedEventModalVisible(true);
                setTempFixedEventTitle("");
                setTempFixedEventType('birthday');
                setEditingEventId(null);
              }}
              leftIcon={<Ionicons name="gift" size={22} color="#FFD700" />}
              rightIcon={<Ionicons name="chevron-forward" size={20} color="#555" />}
            />

            <AppButton
              title={tx('Kendi Doğum Günüm', 'My Birthday')}
              variant="secondary"
              style={styles.modernActionButton}
              onPress={() => {
                setManageFixedEventsModalVisible(false);
                setAddFixedEventModalVisible(true);
                setTempFixedEventTitle(tx('Benim Doğum Günüm', 'My Birthday'));
                setTempFixedEventType('myBirthday');
                setEditingEventId(null);
              }}
              leftIcon={<Ionicons name="person" size={22} color="#FF69B4" />}
              rightIcon={<Ionicons name="chevron-forward" size={20} color="#555" />}
            />

            <Text style={styles.sectionHeader}>{tx('Kayıtlı Tarihler', 'Saved Dates')}</Text>
            <FlatList
              data={fixedAnnualEvents}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <View style={styles.modernListItem}>
                  <View style={{flexDirection: 'row', alignItems: 'center', flex: 1}}>
                    <View style={[
                      styles.dateBadge, 
                      item.type === 'birthday' && { backgroundColor: '#FFD700' },
                      item.type === 'myBirthday' && { backgroundColor: '#FF69B4' }
                    ]}> 
                       <Text style={[
                         styles.dateBadgeDay, 
                         (item.type === 'birthday' || item.type === 'myBirthday') && { color: '#000' }
                       ]}>{item.day}</Text>
                       <Text style={[
                         styles.dateBadgeMonth, 
                         (item.type === 'birthday' || item.type === 'myBirthday') && { color: '#333' }
                       ]}>{item.month}</Text>
                    </View>
                    <Text style={[styles.modernListItemText, { flex: 1 }]} numberOfLines={1} ellipsizeMode="tail">
                       {item.type === 'birthday' ? '🎂 ' : item.type === 'myBirthday' ? '🎂 ' : ''}{item.type === 'myBirthday' ? tx('Benim Doğum Günüm', 'My Birthday') : item.title}
                    </Text>
                  </View>
                  <View style={{flexDirection: 'row', marginLeft: 10}}>
                    <AppIconButton
                      onPress={() => handleEditFixedAnnualEvent(item)}
                      icon={<Ionicons name="pencil-outline" size={20} color="#007AFF" />}
                      style={[styles.deleteButton, { marginRight: 5 }]}
                    />
                    <AppIconButton
                      onPress={() => handleDeleteFixedAnnualEvent(item.id)}
                      icon={<Ionicons name="trash-outline" size={20} color="#ff3b30" />}
                      style={styles.deleteButton}
                    />
                  </View>
                </View>
              )}
              ListEmptyComponent={
                <View style={styles.emptyStateContainer}>
                  <Ionicons name="calendar-outline" size={40} color="#444" />
                  <Text style={styles.emptyStateText}>{tx('Henüz eklenmiş sabit gün yok.', 'No fixed annual dates yet.')}</Text>
                </View>
              }
              style={{ maxHeight: 300, width: '100%', marginTop: 10 }}
              contentContainerStyle={{ paddingBottom: 20 }}
            />
          </View>
        </View>
      </Modal>

      <Modal animationType="fade" transparent={true} visible={datesArchiveModalVisible} onRequestClose={() => setDatesArchiveModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modernModalView}>
            <View style={styles.modalHeader}>
              <Text style={styles.modernModalTitle}>{tx('Tarihlerim', 'My Dates')}</Text>
              <AppIconButton
                onPress={() => setDatesArchiveModalVisible(false)}
                icon={<Ionicons name="close-circle" size={26} color="#8E8E93" />}
              />
            </View>
            <Text style={styles.modalSubTitle}>{tx('Özel günlerinizi ve etkinlik kayıtlarınızı buradan yönetebilirsiniz.', 'Manage your saved dates and events from here.')}</Text>

            <ScrollView
              style={{ width: '100%', maxHeight: '82%' }}
              contentContainerStyle={{ paddingBottom: 22 }}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
            >
            <View style={{
              width: '100%',
              borderWidth: 1,
              borderColor: '#243044',
              borderRadius: 16,
              padding: 12,
              backgroundColor: '#0B111B',
              marginTop: 10,
              marginBottom: 12,
            }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: '#F4F7FB', fontSize: 16, fontWeight: '800' }}>{tx('Özel Gün ve Haftalar', 'Special Days and Weeks')}</Text>
                  <Text style={{ color: '#8F9AAA', fontSize: 12, marginTop: 4 }}>{tx('Gömülü listeyi buradan yönet.', 'Manage the built-in list here.')}</Text>
                </View>
                <AppButton
                  title={specialManagerOpen ? tx('Kapat', 'Close') : tx('Yönet', 'Manage')}
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    if (specialManagerOpen) {
                      setSpecialManagerOpen(false);
                      return;
                    }
                    startNewSpecialEvent();
                  }}
                  style={{ minWidth: 86 }}
                />
              </View>
              {specialManagerOpen ? (
                <View style={{ marginTop: 12 }}>
                  <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                    {(['Özel Gün', 'Hafta'] as const).map((source) => (
                      <Pressable
                        key={source}
                        onPress={() => setSpecialEditSource(source)}
                        style={{
                          flex: 1,
                          borderRadius: 12,
                          paddingVertical: 10,
                          alignItems: 'center',
                          borderWidth: 1,
                          borderColor: specialEditSource === source ? '#4C91FF' : '#273244',
                          backgroundColor: specialEditSource === source ? '#12305B' : '#121821',
                        }}
                      >
                        <Text style={{ color: '#F4F7FB', fontWeight: '700' }}>{source}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <AppInput style={styles.modalInput} placeholder={tx('Başlık', 'Title')} value={specialEditTitle} onChangeText={setSpecialEditTitle} />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <AppInput style={[styles.modalInput, { flex: 1 }]} placeholder={tx('Başlangıç gg.aa', 'Start dd.mm')} value={specialEditDateInput} onChangeText={setSpecialEditDateInput} keyboardType="number-pad" maxLength={5} />
                    <AppInput style={[styles.modalInput, { flex: 1 }]} placeholder={tx('Bitiş', 'End')} value={specialEditEndDateInput} onChangeText={setSpecialEditEndDateInput} keyboardType="number-pad" maxLength={5} />
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <AppButton title={specialEditSourceId ? tx('Güncelle', 'Update') : tx('Yeni ekle', 'Add new')} size="sm" onPress={() => { void handleSaveSpecialEvent(); }} style={{ flex: 1 }} />
                    <AppButton title={tx('Yeni kayıt', 'New')} size="sm" variant="secondary" onPress={startNewSpecialEvent} style={{ flex: 1 }} />
                    {specialEditSourceId ? (
                      <AppButton title={tx('Sil', 'Delete')} size="sm" variant="danger" onPress={() => { void handleDeleteSpecialEvent(specialEditSourceId); }} style={{ flex: 1 }} />
                    ) : null}
                  </View>
                  <View style={{ marginTop: 12, gap: 8 }}>
                    {(expandedSpecialManager ? specialManagerEvents : specialManagerEvents.slice(0, 8)).map((event: any) => (
                      <Pressable
                        key={`special-manager-${event.sourceId}`}
                        onPress={() => startEditSpecialEvent(event)}
                        style={{
                          borderWidth: 1,
                          borderColor: specialEditSourceId === event.sourceId ? '#4C91FF' : '#273244',
                          backgroundColor: specialEditSourceId === event.sourceId ? '#10294F' : '#111720',
                          borderRadius: 12,
                          padding: 10,
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <View style={{ flex: 1 }}>
                            <Text style={{ color: '#F4F7FB', fontWeight: '800' }} numberOfLines={1}>{event.title}</Text>
                            <Text style={{ color: '#8F9AAA', fontSize: 12, marginTop: 3 }}>
                              {event.endDate ? `${formatShortCalendarDate(event.date, language)} - ${formatShortCalendarDate(event.endDate, language)}` : formatShortCalendarDate(event.date, language)}
                            </Text>
                          </View>
                          <Text style={{ color: event.source === 'Hafta' ? '#7EE7D7' : '#FFB6DA', fontSize: 12, fontWeight: '800' }}>{event.source}</Text>
                        </View>
                      </Pressable>
                    ))}
                    {specialManagerEvents.length > 8 ? (
                      <AppButton title={expandedSpecialManager ? tx('Listeyi kısalt', 'Show less') : tx(`${specialManagerEvents.length - 8} kayıt daha göster`, `Show ${specialManagerEvents.length - 8} more`)} size="sm" variant="secondary" onPress={() => setExpandedSpecialManager((prev: boolean) => !prev)} />
                    ) : null}
                  </View>
                </View>
              ) : null}
            </View>

            {allDatesList.length > 0 ? (
              <View style={{ width: '100%', marginTop: 8, gap: 8 }}>
                {allDatesList.map((event: any) => (
                  <View key={`${event.kind}-${event.id}`} style={styles.archiveRow}>
                    <View style={styles.archiveRowMain}>
                      <Text style={styles.archiveDate}>{event.kind === 'fixed' ? `Her yıl ${event.fixedDay}.${event.fixedMonth}` : formatShortCalendarDate(event.date, language)}</Text>
                      <Text style={styles.archiveTitleText} numberOfLines={2}>{event.title}</Text>
                      {event.kind === 'custom' && event.description ? <Text style={styles.archiveMeta}>{event.description}</Text> : null}
                      <Text style={styles.archiveMeta}>
                        {event.kind === 'fixed'
                          ? getFixedEventTypeLabel(event.fixedType)
                          : [
                              event.allDay ? tx('Tüm gün', 'All day') : (event.time || tx('Saat belirtilmedi', 'Time not set')),
                              event.endTime ? `? ${event.endTime}` : '',
                              event.endDate ? formatShortCalendarDate(event.endDate, language) : '',
                              event.collectionId ? `${tx('Kategori', 'Collection')}: ${getCollectionLabel(event.collectionId)}` : '',
                              event.notifications?.length
                                ? `${tx('Hatırlatma', 'Reminder')}: ${formatReminderSummary(undefined, event.notifications)}`
                                : event.reminders?.length ? `${tx('Hatırlatma', 'Reminder')}: ${formatReminderSummary(event.reminders)}` : '',
                            ].filter(Boolean).join(' ? ')}
                      </Text>
                    </View>
                    <View style={styles.archiveActions}>
                      {event.kind === 'custom' ? (
                        <AppIconButton onPress={() => handleDeleteEvent(event.id)} icon={<Ionicons name="trash-outline" size={20} color="#ff3b30" />} />
                      ) : (
                        <>
                          <AppIconButton
                            onPress={() => {
                              setDatesArchiveModalVisible(false);
                              handleEditFixedAnnualEvent({ id: event.id, title: event.title, month: event.fixedMonth, day: event.fixedDay, type: event.fixedType });
                            }}
                            icon={<Ionicons name="pencil-outline" size={20} color="#007AFF" />}
                          />
                          <AppIconButton onPress={() => handleDeleteFixedAnnualEvent(event.id)} icon={<Ionicons name="trash-outline" size={20} color="#ff3b30" />} />
                        </>
                      )}
                    </View>
                  </View>
                ))}
              </View>
            ) : (
              <View style={styles.emptyStateContainer}>
                <Ionicons name="albums-outline" size={38} color="#444" />
                <Text style={styles.emptyStateText}>{tx('Henüz kayıtlı tarih yok.', 'No saved dates yet.')}</Text>
              </View>
            )}
            </ScrollView>
          </View>
        </View>
      </Modal>

            {!selectedDate ? (
              <Text style={styles.helperText}>{tx('Etkinlik eklemek veya görüntülemek için lütfen takvimden bir gün seçin.', 'Please select a day from calendar to add or view events.')}</Text>
            ) : null}
            {selectedDate ? (
              <>
                <View style={styles.selectedDateContainer}>
                  <View style={styles.selectedDateInfo}>
                    <View style={styles.selectedDateHeroRow}>
                      <Text style={styles.selectedDateDayNumber}>{selectedDateDayNumber}</Text>
                      <View style={styles.selectedDateHeroMeta}>
                        <Text style={styles.selectedDateWeekday}>{selectedDateWeekday}</Text>
                        <Text style={styles.selectedDateText}>{formatShortCalendarDate(selectedDate, language)}</Text>
                      </View>
                    </View>
                    <Text style={styles.selectedDateMeta}>{`${tx('Tüm Gün', 'All Day')} ${selectedDayAllDayCount} • ${tx('Saat Aralığı', 'Time Range')} ${selectedDayTimedCount}`}</Text>
                  </View>
                </View>
                {isCalendarExpanded ? (
                  <View style={styles.dayToolsToggleRow}>
                    <AppButton
                      title={showDayTools ? tx('Gün araçlarını gizle', 'Hide day tools') : tx('Gün araçları ve filtreler', 'Day tools & filters')}
                      size="sm"
                      variant="secondary"
                      onPress={() => setShowDayTools((prev: boolean) => !prev)}
                      leftIcon={<Ionicons name={showDayTools ? 'chevron-up-outline' : 'options-outline'} size={16} color="#FFFFFF" />}
                      style={styles.dayToolsToggleButton}
                    />
                  </View>
                ) : null}
                {isCalendarExpanded && showDayTools ? (
                  <>
                    <View style={styles.filterChipRow}>
                      <Pressable
                        onPress={() => setActiveCollectionFilter('all')}
                        style={[
                          styles.filterChip,
                          activeCollectionFilter === 'all' && styles.filterChipActive,
                        ]}
                      >
                        <Text style={[styles.filterChipText, activeCollectionFilter === 'all' && styles.filterChipTextActive]}>{tx('Tümü', 'All')}</Text>
                      </Pressable>
                      {CALENDAR_COLLECTIONS.map((collection) => {
                        const isActive = activeCollectionFilter === collection.id;
                        return (
                          <Pressable
                            key={collection.id}
                            onPress={() => setActiveCollectionFilter(collection.id)}
                            style={[
                              styles.filterChip,
                              { borderColor: collection.color },
                              isActive && { backgroundColor: `${collection.color}33` },
                            ]}
                          >
                            <View style={[styles.filterChipDot, { backgroundColor: collection.color }]} />
                            <Text style={[styles.filterChipText, isActive && styles.filterChipTextActive]}>
                              {language === 'en' ? collection.labelEn : collection.labelTr}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </>
                ) : null}
                {allEventsForSelectedDate.length > 0 ? (
                  <Text style={styles.eventsListTitle}>{tx('Seçili Güne Ait Etkinlikler:', 'Events for Selected Day:')}</Text>
                ) : null}
              </>
            ) : null}
          </View>
        </>}
        data={selectedDate ? allEventsForSelectedDate : []}
        keyExtractor={(item) => `${item.type}-${item.id}-${item.title}`} // Daha benzersiz key
        renderItem={renderEventItem}
        ListEmptyComponent={
          selectedDate && allEventsForSelectedDate.length === 0 ? (
            <View style={styles.inner}>
              <Text style={styles.noEventsText}>{tx('Bu güne ait etkinlik bulunmamaktadır.', 'No events found for this day.')}</Text>
            </View>
          ) : null
        }
        ListFooterComponent={<View style={styles.innerCompactSpacer} />}
        contentContainerStyle={styles.flatListContentContainer}
        keyboardShouldPersistTaps="handled"
      />

      {selectedDate ? (
        <Pressable onPress={openCreateEventModal} style={styles.fabAddButton}>
          <Ionicons name="add" size={34} color="#2f5fb3" />
        </Pressable>
      ) : null}

      <Modal animationType="slide" transparent={true} visible={modalVisible} onRequestClose={() => setModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalView}>
            <Text style={styles.modalTitle}>{editingCustomEventId ? tx('Etkinliği Düzenle', 'Edit Event') : tx('Yeni Etkinlik', 'New Event')}</Text>
            <Text style={styles.modalDateText}>{tempEventDateInput || (selectedDate ? formatShortCalendarDate(selectedDate, language) : '')}</Text>

            <ScrollView style={styles.modalScrollArea} contentContainerStyle={styles.modalScrollContent} showsVerticalScrollIndicator={false}>
              <View style={styles.eventModalSectionCard}>
                <Text style={styles.sectionHeader}>{tx('Temel Bilgiler', 'Basic details')}</Text>
                <AppInput
                  style={styles.modalInput}
                  placeholder={tx('Başlık (opsiyonel)', 'Title (optional)')}
                  value={tempEventTitle}
                  onChangeText={setTempEventTitle}
                />
                <AppInput
                  style={[styles.modalInput, styles.modalMultilineInput]}
                  placeholder={tx('Açıklama (opsiyonel)', 'Description (optional)')}
                  value={tempEventDescription}
                  onChangeText={setTempEventDescription}
                  multiline
                  textAlignVertical="top"
                />
                <Text style={styles.inputLabel}>{tx('Başlangıç Tarihi', 'Start Date')}</Text>
                <Pressable
                  style={styles.pickerValueButton}
                  onPress={() => {
                    setEventDatePickerTarget('start');
                    setEventDatePickerVisible(true);
                  }}
                >
                  <Text style={styles.pickerValueButtonText}>{tempEventDateInput || '23.03.2026'}</Text>
                </Pressable>
                {tempEventDateWeekday ? (
                  <Text style={styles.modalFieldHint}>{tempEventDateWeekday}</Text>
                ) : null}
                {tempEventAllDay ? (
                  <>
                    <Text style={styles.inputLabel}>{tx('Bitiş Tarihi (opsiyonel)', 'End Date (optional)')}</Text>
                    <Pressable
                      style={styles.pickerValueButton}
                      onPress={() => {
                        setEventDatePickerTarget('end');
                        setEventDatePickerVisible(true);
                      }}
                    >
                      <Text style={styles.pickerValueButtonText}>{tempEventEndDateInput || tx('İsteğe bağlı', 'Optional')}</Text>
                    </Pressable>
                    {tempEventEndDateWeekday ? (
                      <Text style={styles.modalFieldHint}>{tempEventEndDateWeekday}</Text>
                    ) : null}
                  </>
                ) : null}
                <Text style={styles.inputLabel}>{tx('Kategori', 'Collection')}</Text>
                <View style={styles.collectionPickerRow}>
                  {CALENDAR_COLLECTIONS.map((collection) => {
                    const isActive = tempEventCollectionId === collection.id;
                    return (
                      <Pressable
                        key={collection.id}
                        onPress={() => setTempEventCollectionId(collection.id)}
                        style={[
                          styles.collectionPickerChip,
                          { borderColor: collection.color },
                          isActive && { backgroundColor: `${collection.color}22` },
                        ]}
                      >
                        <View style={[styles.collectionChipDot, { backgroundColor: collection.color }]} />
                        <Text style={[styles.collectionPickerChipText, { color: isActive ? collection.color : '#D8E0EB' }]}>
                          {language === 'en' ? collection.labelEn : collection.labelTr}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={styles.eventModalSectionCard}>
                <Text style={styles.sectionHeader}>{tx('Zaman', 'Time')}</Text>
                <View style={styles.allDayToggleRow}>
                  <AppButton
                    title={tx('Tüm Gün', 'All Day')}
                    variant={tempEventAllDay ? 'primary' : 'secondary'}
                    style={styles.allDayToggleButton}
                    onPress={() => setTempEventAllDay(true)}
                  />
                  <AppButton
                    title={tx('Saat Aralığı', 'Time Range')}
                    variant={!tempEventAllDay ? 'primary' : 'secondary'}
                    style={styles.allDayToggleButton}
                    onPress={() => setTempEventAllDay(false)}
                  />
                </View>
                {tempEventAllDay ? (
                  <Text style={styles.modalFieldHint}>{tx('Bitiş tarihi seçersen etkinlik o tarihe kadar tüm günlerde görünür.', 'If you choose an end date, the event appears on all days until that date.')}</Text>
                ) : null}
                {!tempEventAllDay ? (
                  <View style={styles.inlineFieldRow}>
                    <View style={styles.inlineFieldItem}>
                      <Text style={styles.inputLabel}>{tx('Başlangıç', 'Start')}</Text>
                      <Pressable style={styles.pickerValueButton} onPress={() => setEventStartTimePickerVisible(true)}>
                        <Text style={styles.pickerValueButtonText}>{tempEventStartTime || '09:00'}</Text>
                      </Pressable>
                    </View>
                    <View style={styles.inlineFieldItem}>
                      <Text style={styles.inputLabel}>{tx('Bitiş', 'End')}</Text>
                      <Pressable style={styles.pickerValueButton} onPress={() => setEventEndTimePickerVisible(true)}>
                        <Text style={styles.pickerValueButtonText}>{tempEventEndTime || '10:00'}</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </View>

              <View style={styles.eventModalSectionCard}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionHeader}>{tx('Etkinlik Yineleme', 'Recurring events')}</Text>
                  <Pressable onPress={() => setCustomRecurrenceOpen(true)} style={styles.inlineLinkButton}>
                    <Text style={styles.inlineLinkButtonText}>{tx('Özel...', 'Custom...')}</Text>
                  </Pressable>
                </View>
                <View style={styles.optionGrid}>
                  {recurrencePresetOptions.map((option) => {
                    const isActive = eventRecurrencePreset === option.value;
                    return (
                      <Pressable
                        key={option.value}
                        onPress={() => {
                          setEventRecurrencePreset(option.value);
                          if (option.value === 'custom') setCustomRecurrenceOpen(true);
                        }}
                        style={[styles.optionChip, isActive && styles.optionChipActive]}
                      >
                        <Text style={[styles.optionChipText, isActive && styles.optionChipTextActive]}>
                          {option.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                {currentEventRecurrence?.label ? (
                  <Text style={styles.modalFieldHint}>{currentEventRecurrence.label}</Text>
                ) : (
                  <Text style={styles.modalFieldHint}>{tx('Bu etkinlik bir kez oluşturulacak.', 'This event will be created once.')}</Text>
                )}
              </View>

              <View style={styles.eventModalSectionCard}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionHeader}>{tx('Bildirimler', 'Notifications')}</Text>
                  <Pressable onPress={addNotificationRow} style={styles.inlineLinkButton}>
                    <Text style={styles.inlineLinkButtonText}>{tx('Bildirim ekle', 'Add notification')}</Text>
                  </Pressable>
                </View>
                {eventNotifications.length === 0 ? (
                  <Text style={styles.modalFieldHint}>{tx('Henüz bildirim eklenmedi.', 'No notifications added yet.')}</Text>
                ) : null}
                {eventNotifications.map((notification: any, index: number) => {
                  const presetValue = tempEventAllDay
                    ? (
                      'daysBefore' in notification && notification.daysBefore === 0 && notification.atTime === '09:00' ? 'same-day-09'
                        : 'daysBefore' in notification && notification.daysBefore === 1 && notification.atTime === '17:00' ? '1-day-17'
                          : 'daysBefore' in notification && notification.daysBefore === 1 && notification.atTime === '09:00' ? '1-day-09'
                            : 'daysBefore' in notification && notification.daysBefore === 7 && notification.atTime === '09:00' ? '1-week-09'
                              : 'custom'
                    )
                    : (
                      'offsetMinutes' in notification && notification.offsetMinutes === 0 ? 'at-start'
                        : 'offsetMinutes' in notification && notification.offsetMinutes === -5 ? '5m'
                          : 'offsetMinutes' in notification && notification.offsetMinutes === -10 ? '10m'
                            : 'offsetMinutes' in notification && notification.offsetMinutes === -15 ? '15m'
                              : 'offsetMinutes' in notification && notification.offsetMinutes === -30 ? '30m'
                                : 'offsetMinutes' in notification && notification.offsetMinutes === -60 ? '1h'
                                  : 'offsetMinutes' in notification && notification.offsetMinutes === -1440 ? '1d'
                                    : 'custom'
                    );
                  const presetOptions = tempEventAllDay ? allDayNotificationOptions : timedNotificationOptions;
                  return (
                    <View key={`notification-${index}`} style={styles.notificationCard}>
                      <View style={styles.notificationCardHeader}>
                        <Text style={styles.notificationCardTitle}>{getNotificationSummaryLabel(notification)}</Text>
                        <Pressable onPress={() => removeNotificationRow(index)} style={styles.notificationRemoveButton}>
                          <Ionicons name="close" size={16} color="#9EB5D1" />
                        </Pressable>
                      </View>
                      <View style={styles.optionGrid}>
                        {presetOptions.map((option) => {
                          const isActive = presetValue === option.value;
                          return (
                            <Pressable
                              key={`${index}-${option.value}`}
                              onPress={() => applyNotificationPreset(index, option.value)}
                              style={[styles.optionChip, isActive && styles.optionChipActive]}
                            >
                              <Text style={[styles.optionChipText, isActive && styles.optionChipTextActive]}>
                                {option.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  );
                })}
              </View>
            </ScrollView>

            <View style={styles.modalButtonContainer}>
              <AppButton
                title={tx('İptal', 'Cancel')}
                variant="secondary"
                style={styles.modalButtonHalf}
                onPress={() => setModalVisible(false)}
              />
              <AppButton
                title={tx('Kaydet', 'Save')}
                style={styles.modalButtonHalf}
                onPress={handleSaveCustomEvent}
                loading={calendarMutationPending}
              />
            </View>
          </View>
        </View>
      </Modal>

      <Modal animationType="fade" transparent={true} visible={customRecurrenceOpen} onRequestClose={() => setCustomRecurrenceOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalView}>
            <Text style={styles.modalTitle}>{tx('Özel Yineleme', 'Custom recurrence')}</Text>
            <ScrollView style={styles.modalScrollArea} contentContainerStyle={styles.modalScrollContent} showsVerticalScrollIndicator={false}>
              <View style={styles.inlineFieldRow}>
                <View style={styles.inlineFieldItem}>
                  <Text style={styles.inputLabel}>{tx('Sıklık', 'Interval')}</Text>
                  <AppInput
                    style={styles.modalInput}
                    value={customRecurrenceInterval}
                    onChangeText={(value) => setCustomRecurrenceInterval(value.replace(/[^\d]/g, '').slice(0, 3) || '1')}
                    keyboardType="number-pad"
                  />
                </View>
                <View style={styles.inlineFieldItem}>
                  <Text style={styles.inputLabel}>{tx('Birim', 'Unit')}</Text>
                  <View style={styles.optionGrid}>
                    {[
                      { value: 'day', label: tx('Gün', 'Day') },
                      { value: 'week', label: tx('Hafta', 'Week') },
                      { value: 'month', label: tx('Ay', 'Month') },
                      { value: 'year', label: tx('Yıl', 'Year') },
                    ].map((option) => {
                      const isActive = customRecurrenceUnit === option.value;
                      return (
                        <Pressable
                          key={option.value}
                          onPress={() => setCustomRecurrenceUnit(option.value)}
                          style={[styles.optionChip, isActive && styles.optionChipActive]}
                        >
                          <Text style={[styles.optionChipText, isActive && styles.optionChipTextActive]}>{option.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>

              {customRecurrenceUnit === 'week' ? (
                <>
                  <Text style={styles.inputLabel}>{tx('Şu günlerde yinele', 'Repeat on these days')}</Text>
                  <View style={styles.optionGrid}>
                    {[
                      { code: 'MO', tr: 'Pt', en: 'M' },
                      { code: 'TU', tr: 'Sa', en: 'T' },
                      { code: 'WE', tr: 'Ça', en: 'W' },
                      { code: 'TH', tr: 'Pe', en: 'T' },
                      { code: 'FR', tr: 'Cu', en: 'F' },
                      { code: 'SA', tr: 'Ct', en: 'S' },
                      { code: 'SU', tr: 'Pz', en: 'S' },
                    ].map((option) => {
                      const isActive = customRecurrenceWeekdays.includes(option.code);
                      return (
                        <Pressable
                          key={option.code}
                          onPress={() => toggleCustomRecurrenceWeekday(option.code)}
                          style={[styles.optionChip, isActive && styles.optionChipActive]}
                        >
                          <Text style={[styles.optionChipText, isActive && styles.optionChipTextActive]}>
                            {language === 'en' ? option.en : option.tr}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : null}

              {customRecurrenceUnit === 'month' ? (
                <>
                  <Text style={styles.inputLabel}>{tx('Aylık yineleme şekli', 'Monthly pattern')}</Text>
                  <View style={styles.optionGrid}>
                    {[
                      { value: 'monthDay', label: customMonthlyDayLabel },
                      { value: 'nthWeekday', label: customMonthlyNthWeekdayLabel },
                    ].map((option) => {
                      const isActive = customRecurrenceMonthMode === option.value;
                      return (
                        <Pressable
                          key={option.value}
                          onPress={() => setCustomRecurrenceMonthMode(option.value)}
                          style={[styles.optionChip, isActive && styles.optionChipActive]}
                        >
                          <Text style={[styles.optionChipText, isActive && styles.optionChipTextActive]}>{option.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : null}

              <Text style={styles.inputLabel}>{tx('Bitiş koşulu', 'End condition')}</Text>
              <View style={styles.optionGrid}>
                {[
                  { value: 'never', label: tx('Hiçbir zaman', 'Never') },
                  { value: 'until', label: tx('Şu tarihte', 'On date') },
                  { value: 'count', label: tx('Şu kadar tekrardan sonra', 'After count') },
                ].map((option) => {
                  const isActive = customRecurrenceEndMode === option.value;
                  return (
                    <Pressable
                      key={option.value}
                      onPress={() => setCustomRecurrenceEndMode(option.value)}
                      style={[styles.optionChip, isActive && styles.optionChipActive]}
                    >
                      <Text style={[styles.optionChipText, isActive && styles.optionChipTextActive]}>{option.label}</Text>
                    </Pressable>
                  );
                })}
              </View>

              {customRecurrenceEndMode === 'until' ? (
                <Pressable style={styles.pickerValueButton} onPress={() => setRecurrenceUntilPickerVisible(true)}>
                  <Text style={styles.pickerValueButtonText}>{customRecurrenceUntilInput || '23.03.2026'}</Text>
                </Pressable>
              ) : null}
              {customRecurrenceEndMode === 'count' ? (
                <AppInput
                  style={styles.modalInput}
                  placeholder="10"
                  value={customRecurrenceCount}
                  onChangeText={(value) => setCustomRecurrenceCount(value.replace(/[^\d]/g, '').slice(0, 4) || '1')}
                  keyboardType="number-pad"
                />
              ) : null}

              {currentEventRecurrence?.label ? (
                <Text style={styles.modalFieldHint}>{currentEventRecurrence.label}</Text>
              ) : null}
            </ScrollView>
            <View style={styles.modalButtonContainer}>
              <AppButton
                title={tx('Vazgeç', 'Cancel')}
                variant="secondary"
                style={styles.modalButtonHalf}
                onPress={() => setCustomRecurrenceOpen(false)}
              />
              <AppButton
                title={tx('Uygula', 'Apply')}
                style={styles.modalButtonHalf}
                onPress={() => {
                  setEventRecurrencePreset('custom');
                  setCustomRecurrenceOpen(false);
                }}
              />
            </View>
          </View>
        </View>
      </Modal>

      <Modal animationType="fade" transparent={true} visible={notificationCustomOpen} onRequestClose={resetNotificationCustomState}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalView}>
            <Text style={styles.modalTitle}>{tx('Özel Bildirim', 'Custom notification')}</Text>
            <ScrollView style={styles.modalScrollArea} contentContainerStyle={styles.modalScrollContent} showsVerticalScrollIndicator={false}>
              {tempEventAllDay ? (
                <>
                  <View style={styles.inlineFieldRow}>
                    <View style={styles.inlineFieldItem}>
                      <Text style={styles.inputLabel}>{tx('Kaç birim önce', 'How many units before')}</Text>
                      <AppInput
                        style={styles.modalInput}
                        value={notificationCustomAllDayAmount}
                        onChangeText={(value) => setNotificationCustomAllDayAmount(value.replace(/[^\d]/g, '').slice(0, 3) || '0')}
                        keyboardType="number-pad"
                      />
                    </View>
                    <View style={styles.inlineFieldItem}>
                      <Text style={styles.inputLabel}>{tx('Birim', 'Unit')}</Text>
                      <View style={styles.optionGrid}>
                        {[
                          { value: 'day', label: tx('Gün', 'Day') },
                          { value: 'week', label: tx('Hafta', 'Week') },
                        ].map((option) => {
                          const isActive = notificationCustomAllDayUnit === option.value;
                          return (
                            <Pressable
                              key={option.value}
                              onPress={() => setNotificationCustomAllDayUnit(option.value)}
                              style={[styles.optionChip, isActive && styles.optionChipActive]}
                            >
                              <Text style={[styles.optionChipText, isActive && styles.optionChipTextActive]}>{option.label}</Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  </View>
                  <Text style={styles.inputLabel}>{tx('Saat', 'Time')}</Text>
                  <Pressable style={styles.pickerValueButton} onPress={() => setNotificationAllDayTimePickerVisible(true)}>
                    <Text style={styles.pickerValueButtonText}>{notificationCustomAllDayTime || '09:00'}</Text>
                  </Pressable>
                  <Text style={styles.modalFieldHint}>
                    {getNotificationSummaryLabel({
                      type: 'notification',
                      daysBefore: Math.max(0, Number(notificationCustomAllDayAmount) || 0) * (notificationCustomAllDayUnit === 'week' ? 7 : 1),
                      atTime: notificationCustomAllDayTime || '09:00',
                    })}
                  </Text>
                </>
              ) : (
                <>
                  <View style={styles.inlineFieldRow}>
                    <View style={styles.inlineFieldItem}>
                      <Text style={styles.inputLabel}>{tx('Kaç birim önce', 'How many units before')}</Text>
                      <AppInput
                        style={styles.modalInput}
                        value={notificationCustomTimedAmount}
                        onChangeText={(value) => setNotificationCustomTimedAmount(value.replace(/[^\d]/g, '').slice(0, 4) || '0')}
                        keyboardType="number-pad"
                      />
                    </View>
                    <View style={styles.inlineFieldItem}>
                      <Text style={styles.inputLabel}>{tx('Birim', 'Unit')}</Text>
                      <View style={styles.optionGrid}>
                        {[
                          { value: 'minute', label: tx('Dakika', 'Minute') },
                          { value: 'hour', label: tx('Saat', 'Hour') },
                          { value: 'day', label: tx('Gün', 'Day') },
                          { value: 'week', label: tx('Hafta', 'Week') },
                        ].map((option) => {
                          const isActive = notificationCustomTimedUnit === option.value;
                          return (
                            <Pressable
                              key={option.value}
                              onPress={() => setNotificationCustomTimedUnit(option.value)}
                              style={[styles.optionChip, isActive && styles.optionChipActive]}
                            >
                              <Text style={[styles.optionChipText, isActive && styles.optionChipTextActive]}>{option.label}</Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  </View>
                  <Text style={styles.modalFieldHint}>
                    {getNotificationSummaryLabel({
                      type: 'notification',
                      offsetMinutes: -Math.max(0, Number(notificationCustomTimedAmount) || 0) * (
                        notificationCustomTimedUnit === 'minute' ? 1 : notificationCustomTimedUnit === 'hour' ? 60 : notificationCustomTimedUnit === 'day' ? 1440 : 10080
                      ),
                    })}
                  </Text>
                </>
              )}
            </ScrollView>
            <View style={styles.modalButtonContainer}>
              <AppButton
                title={tx('Vazgeç', 'Cancel')}
                variant="secondary"
                style={styles.modalButtonHalf}
                onPress={resetNotificationCustomState}
              />
              <AppButton
                title={tx('Uygula', 'Apply')}
                style={styles.modalButtonHalf}
                onPress={applyNotificationCustomModal}
              />
            </View>
          </View>
        </View>
      </Modal>

      <Modal animationType="fade" transparent visible={Boolean(seriesActionState)} onRequestClose={closeSeriesActionDialog}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalView}>
            <Text style={styles.modalTitle}>
              {seriesActionState?.mode === 'delete'
                ? tx('Yinelenen Etkinliği Sil', 'Delete recurring event')
                : tx('Yinelenen Etkinliği Düzenle', 'Edit recurring event')}
            </Text>
            <Text style={styles.modalFieldHint}>
              {seriesActionState?.mode === 'delete'
                ? tx('Sadece bu etkinliği mi, bu ve sonrakileri mi, yoksa tüm seriyi mi silmek istediğini seç.', 'Choose whether to delete only this occurrence, this and following, or the whole series.')
                : tx('Değişikliği sadece bu etkinliğe mi, bu ve sonrakilere mi, yoksa tüm seriye mi uygulamak istediğini seç.', 'Choose whether to apply changes to only this occurrence, this and following, or the whole series.')}
            </Text>
            <View style={styles.optionGrid}>
              <Pressable style={styles.optionChip} onPress={() => { void handleRecurringSeriesScope('single'); }}>
                <Text style={styles.optionChipText}>{tx('Sadece bu etkinlik', 'Only this event')}</Text>
              </Pressable>
              <Pressable style={styles.optionChip} onPress={() => { void handleRecurringSeriesScope('following'); }}>
                <Text style={styles.optionChipText}>{tx('Bu ve sonraki etkinlikler', 'This and following')}</Text>
              </Pressable>
              <Pressable style={styles.optionChip} onPress={() => { void handleRecurringSeriesScope('all'); }}>
                <Text style={styles.optionChipText}>{tx('Tüm etkinlikler', 'All events')}</Text>
              </Pressable>
            </View>
            <View style={styles.modalButtonContainer}>
              <AppButton
                title={tx('Vazgeç', 'Cancel')}
                variant="secondary"
                style={styles.modalButtonHalf}
                onPress={closeSeriesActionDialog}
              />
            </View>
          </View>
        </View>
      </Modal>

      <DateTimePickerModal
        isVisible={eventDatePickerVisible}
        mode="date"
        date={parseDateInputToPickerDate(eventDatePickerTarget === 'start' ? tempEventDateInput : (tempEventEndDateInput || tempEventDateInput))}
        locale={locale}
        onConfirm={(date) => {
          const formatted = formatPickerDate(date);
          if (eventDatePickerTarget === 'start') {
            setTempEventDateInput(formatted);
          } else {
            setTempEventEndDateInput(formatted);
          }
          setEventDatePickerVisible(false);
        }}
        onCancel={() => setEventDatePickerVisible(false)}
      />
      <DateTimePickerModal
        isVisible={eventStartTimePickerVisible}
        mode="time"
        date={parseTimeInputToPickerDate(tempEventStartTime)}
        locale={locale}
        is24Hour
        onConfirm={(date) => {
          setTempEventStartTime(formatPickerTime(date));
          setEventStartTimePickerVisible(false);
        }}
        onCancel={() => setEventStartTimePickerVisible(false)}
      />
      <DateTimePickerModal
        isVisible={eventEndTimePickerVisible}
        mode="time"
        date={parseTimeInputToPickerDate(tempEventEndTime)}
        locale={locale}
        is24Hour
        onConfirm={(date) => {
          setTempEventEndTime(formatPickerTime(date));
          setEventEndTimePickerVisible(false);
        }}
        onCancel={() => setEventEndTimePickerVisible(false)}
      />
      <DateTimePickerModal
        isVisible={recurrenceUntilPickerVisible}
        mode="date"
        date={parseDateInputToPickerDate(customRecurrenceUntilInput)}
        locale={locale}
        onConfirm={(date) => {
          setCustomRecurrenceUntilInput(formatPickerDate(date));
          setRecurrenceUntilPickerVisible(false);
        }}
        onCancel={() => setRecurrenceUntilPickerVisible(false)}
      />
      <DateTimePickerModal
        isVisible={notificationAllDayTimePickerVisible}
        mode="time"
        date={parseTimeInputToPickerDate(notificationCustomAllDayTime)}
        locale={locale}
        is24Hour
        onConfirm={(date) => {
          setNotificationCustomAllDayTime(formatPickerTime(date));
          setNotificationAllDayTimePickerVisible(false);
        }}
        onCancel={() => setNotificationAllDayTimePickerVisible(false)}
      />

      <Modal animationType="slide" transparent={true} visible={addFixedEventModalVisible} onRequestClose={() => setAddFixedEventModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modernModalView}>
            <View style={styles.modalHeader}>
                <Text style={styles.modernModalTitle}>
                  {tempFixedEventType === 'birthday' ? `🎂 ${tx('Doğum Günü Ekle', 'Add Birthday')}` :
                   tempFixedEventType === 'myBirthday' ? `🎂 ${tx('Kendi Doğum Günüm', 'My Birthday')}` : tx('Yeni Yıllık Tarih Ekle', 'Add New Annual Date')}
                </Text>
                <AppIconButton
                  onPress={() => setAddFixedEventModalVisible(false)}
                  icon={<Ionicons name="close-circle" size={26} color="#8E8E93" />}
                />
            </View>
            
            <Text style={styles.inputLabel}>
              {tempFixedEventType === 'birthday' ? tx('Kimin Doğum Günü?', "Whose Birthday?") :
               tempFixedEventType === 'myBirthday' ? tx('Başlık (İsterseniz Değiştirin)', 'Title (Optional to change)') : tx('Başlık', 'Title')}
            </Text>
            <AppInput 
                style={styles.modernInput} 
                placeholder={
                  tempFixedEventType === 'birthday' ? tx('İsim Giriniz (Örn: Ahmet)', 'Enter name (e.g. Ahmet)') :
                  tempFixedEventType === 'myBirthday' ? tx('Doğum Günüm', 'My Birthday') : tx('Başlık Giriniz (Örn: Yıldönümü)', 'Enter title (e.g. Anniversary)')
                } 
                value={tempFixedEventTitle} 
                onChangeText={setTempFixedEventTitle} 
            />
            
            <Text style={styles.inputLabel}>{tx('Tarih', 'Date')}</Text>
            <View style={styles.dateInputRow}>
              <View style={styles.dateInputContainer}>
                  <AppInput style={[styles.modernInput, {textAlign: 'center'}]} placeholder={tx('Gün', 'Day')} keyboardType="number-pad" value={tempFixedEventDay} onChangeText={setTempFixedEventDay} maxLength={2} />
              </View>
              <Text style={{color: '#666', fontSize: 20, marginHorizontal: 10}}>/</Text>
              <View style={styles.dateInputContainer}>
                  <AppInput style={[styles.modernInput, {textAlign: 'center'}]} placeholder={tx('Ay', 'Month')} keyboardType="number-pad" value={tempFixedEventMonth} onChangeText={setTempFixedEventMonth} maxLength={2} />
              </View>
            </View>

            <AppButton title={tx('Kaydet', 'Save')} style={[styles.modernButton, { marginTop: 20 }]} onPress={handleAddFixedAnnualEvent} loading={calendarMutationPending} />
          </View>
        </View>
      </Modal>
    </AppScreen>
  );
}








