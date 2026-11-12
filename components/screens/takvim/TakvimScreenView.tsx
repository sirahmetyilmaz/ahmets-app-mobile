import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useMemo } from 'react';
import { FlatList, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';
import { haptic } from '@/utils/haptics';
import { formatShortCalendarDate, getLocalDateString, parseDateKey } from '@/utils/calendar/dateUtils';
import type { IcsImportPlan } from '@/utils/calendar/ics';
import type { CalendarCollectionId, CalendarVisualMode, CustomEvent, FixedAnnualEvent } from '@/utils/calendar/types';
import { CALENDAR_COLLECTIONS } from '@/utils/calendar/types';
import type { CalendarLayerPrefs } from '@/utils/calendar/uiPrefs';
import { TakvimDayTimeline } from './TakvimDayTimeline';
import { TakvimEventEditor } from './TakvimEventEditor';
import { getDisplayEventColor } from './TakvimEventRow';
import { TakvimManageModals, type AllDatesListItem } from './TakvimManageModals';
import { TakvimMenuSheet } from './TakvimMenuSheet';
import { TakvimMonthGrid } from './TakvimMonthGrid';
import type { DisplayEvent, EditableManagedSpecialEvent, RecurringSeriesActionScope } from './TakvimScreenModel';
import { TakvimSwipeArea } from './TakvimSwipeArea';
import { takvimColors, type AgendaRow, type CalendarDayItem, type CalendarTimelineBlock } from './takvimTheme';
import type { useTakvimCalendarNavigation } from './useTakvimCalendarNavigation';
import type { useTakvimEventEditor } from './useTakvimEventEditor';

type EditorState = ReturnType<typeof useTakvimEventEditor>;
type NavigationState = ReturnType<typeof useTakvimCalendarNavigation>;

type TakvimScreenViewProps = EditorState & NavigationState & {
  activeCollectionFilter: CalendarCollectionId | 'all';
  agendaQuery: string;
  agendaRows: AgendaRow[];
  allDatesList: AllDatesListItem[];
  allEventsForSelectedDate: DisplayEvent[];
  calendarMutationPending: boolean;
  calendarMutationStatus: { type: 'success' | 'error'; message: string } | null;
  closeEventEditor: () => void;
  closeSeriesActionDialog: () => void;
  dayIndex: Record<string, CalendarDayItem[]>;
  editingFixedEventId: string | null;
  fixedAnnualEvents: FixedAnnualEvent[];
  handleAddFixedAnnualEvent: () => void;
  handleConfirmIcsImport: () => void;
  handleDeleteEvent: (id: string, options?: { confirm?: boolean }) => void;
  handleDeleteFixedAnnualEvent: (id: string, options?: { confirm?: boolean }) => void;
  handleDeleteFromEditor: () => void;
  handleDeleteSpecialEvent: (sourceId: string) => void;
  handleEditEventFromList: (event: CustomEvent, occurrenceDate?: string) => void;
  handleEditFixedAnnualEvent: (event: FixedAnnualEvent) => void;
  handleExportIcs: () => void;
  handlePickIcsFile: () => void;
  handleRecurringSeriesScope: (scope: RecurringSeriesActionScope) => void;
  handleSaveCustomEvent: () => void;
  handleSaveSpecialEvent: () => void;
  icsBusy: boolean;
  icsImportPreview: { plan: IcsImportPlan; fileName: string } | null;
  isSeriesOccurrenceDraft: boolean;
  language: 'tr' | 'en';
  layerPrefs: CalendarLayerPrefs;
  onDayPress: (dateKey: string) => void;
  openEditorForEvent: (event: CustomEvent) => void;
  openFixedEventComposer: (type: 'birthday' | 'myBirthday' | 'other') => void;
  renderEventItem: ({ item }: { item: DisplayEvent }) => React.ReactElement;
  selectedDate: string | null;
  selectedDayAllDayEvents: DisplayEvent[];
  selectedDayTimelineBlocks: CalendarTimelineBlock[];
  setActiveCollectionFilter: (value: CalendarCollectionId | 'all') => void;
  setAgendaQuery: (value: string) => void;
  setEditingEventId: (value: string | null) => void;
  setIcsImportPreview: (value: null) => void;
  setSelectedDate: React.Dispatch<React.SetStateAction<string | null>>;
  shiftPeriod: (offset: number) => void;
  specialManagerEvents: EditableManagedSpecialEvent[];
  startEditSpecialEvent: (event: EditableManagedSpecialEvent) => void;
  startNewSpecialEvent: () => void;
  tx: (tr: string, en: string) => string;
  updateLayerPrefs: (updater: (prev: CalendarLayerPrefs) => CalendarLayerPrefs) => void;
};

type ListRow =
  | { rowType: 'event'; key: string; item: DisplayEvent }
  | { rowType: 'agenda'; key: string; item: AgendaRow };

const VIEW_MODES: Array<{ key: CalendarVisualMode; tr: string; en: string }> = [
  { key: 'month', tr: 'Ay', en: 'Month' },
  { key: 'week', tr: 'Hafta', en: 'Week' },
  { key: 'day', tr: 'Gün', en: 'Day' },
  { key: 'year', tr: 'Yıl', en: 'Year' },
  { key: 'agenda', tr: 'Yaklaşan', en: 'Upcoming' },
];

const capitalize = (value: string, locale: string) => (value ? value.charAt(0).toLocaleUpperCase(locale) + value.slice(1) : value);

/** On iOS a modal can't be presented while another is still dismissing. */
const afterModalClose = (action: () => void) => {
  if (Platform.OS === 'ios') setTimeout(action, 350);
  else action();
};

export function TakvimScreenView(props: TakvimScreenViewProps) {
  const {
    activeCollectionFilter, agendaQuery, agendaRows, allEventsForSelectedDate, calendarVisualMode, applyCalendarVisualMode,
    currentCalendarViewDate, dayIndex, jumpToToday, language, layerPrefs, onDayPress, openCreateEventModal, renderEventItem,
    selectedDate, selectedDayAllDayEvents, selectedDayTimelineBlocks, setActiveCollectionFilter, setAgendaQuery, shiftPeriod,
    topCalendarMenuOpen, setTopCalendarMenuOpen, tx, yearMiniMonths, handleEditEventFromList, handleEditFixedAnnualEvent,
    getCollectionColor, getFixedEventDisplayTitle,
  } = props;
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  const todayKey = getLocalDateString();

  const headerTitle = useMemo(() => {
    const viewDate = parseDateKey(currentCalendarViewDate) || new Date();
    if (calendarVisualMode === 'agenda') return tx('Yaklaşanlar', 'Upcoming');
    if (calendarVisualMode === 'year') return String(viewDate.getFullYear());
    if (calendarVisualMode === 'day') {
      const dayDate = parseDateKey(selectedDate || currentCalendarViewDate) || viewDate;
      return capitalize(new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(dayDate), locale);
    }
    return capitalize(new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(viewDate), locale);
  }, [calendarVisualMode, currentCalendarViewDate, locale, selectedDate, tx]);

  const selectedDateObject = selectedDate ? parseDateKey(selectedDate) : null;
  const selectedDayTitle = selectedDateObject
    ? capitalize(new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(selectedDateObject), locale)
    : '';

  const handleSwipe = useCallback((offset: -1 | 1) => {
    haptic('selection');
    shiftPeriod(offset);
  }, [shiftPeriod]);

  const openNewEvent = useCallback(() => {
    haptic('light');
    openCreateEventModal(selectedDate || todayKey);
  }, [openCreateEventModal, selectedDate, todayKey]);

  const listData = useMemo((): ListRow[] => {
    if (calendarVisualMode === 'agenda') return agendaRows.map((row) => ({ rowType: 'agenda', key: row.key, item: row }));
    if (calendarVisualMode === 'month' || calendarVisualMode === 'week') {
      return allEventsForSelectedDate.map((item) => ({ rowType: 'event', key: `${item.type}-${item.id}`, item }));
    }
    return [];
  }, [agendaRows, allEventsForSelectedDate, calendarVisualMode]);

  const handleAgendaPress = useCallback((row: Extract<AgendaRow, { type: 'item' }>) => {
    if (row.event) {
      handleEditEventFromList(row.event, row.date);
      return;
    }
    if (row.fixed) {
      handleEditFixedAnnualEvent(row.fixed);
      return;
    }
    onDayPress(row.date);
    applyCalendarVisualMode('month');
  }, [applyCalendarVisualMode, handleEditEventFromList, handleEditFixedAnnualEvent, onDayPress]);

  const renderRow = useCallback(({ item }: { item: ListRow }) => {
    if (item.rowType === 'event') {
      return <View style={styles.gutter}>{renderEventItem({ item: item.item })}</View>;
    }
    const row = item.item;
    if (row.type === 'header') {
      return (
        <Text style={[styles.gutter, styles.agendaHeader]} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
          {capitalize(row.label, locale)}
        </Text>
      );
    }
    const rangeLabel = row.endDate && row.endDate !== row.date
      ? `${formatShortCalendarDate(row.date, language)} – ${formatShortCalendarDate(row.endDate, language)}`
      : '';
    return (
      <View style={styles.gutter}>
        <Pressable
          onPress={() => handleAgendaPress(row)}
          style={({ pressed }) => [styles.agendaRow, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={[row.title, row.timeLabel, rangeLabel, row.ongoing ? tx('devam ediyor', 'ongoing') : ''].filter(Boolean).join(', ')}
        >
          <View style={[styles.agendaColor, { backgroundColor: row.color }]} />
          <View style={styles.agendaBody}>
            <Text style={styles.agendaTitle} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{row.title}</Text>
            <Text style={styles.agendaMeta} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {[row.timeLabel, rangeLabel].filter(Boolean).join(' • ')}
            </Text>
            {row.description ? <Text style={styles.agendaDescription} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{row.description}</Text> : null}
          </View>
          {row.ongoing ? (
            <View style={styles.ongoingBadge}>
              <Text style={styles.ongoingBadgeText} maxFontSizeMultiplier={1.2}>{tx('Sürüyor', 'Ongoing')}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>
    );
  }, [handleAgendaPress, language, locale, renderEventItem, tx]);

  const showsCollectionFilter = calendarVisualMode !== 'agenda' && calendarVisualMode !== 'year';
  const showPeriodArrows = calendarVisualMode !== 'agenda';

  const header = (
    <View style={styles.headerWrap}>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => setTopCalendarMenuOpen(true)}
          style={({ pressed }) => [styles.roundButton, pressed ? { opacity: 0.7 } : null]}
          accessibilityRole="button"
          accessibilityLabel={tx('Takvim menüsü: katmanlar, sabit tarihler, içe/dışa aktar', 'Calendar menu: layers, fixed dates, import/export')}
          hitSlop={4}
        >
          <Ionicons name="menu" size={22} color={takvimColors.textPrimary} />
        </Pressable>
        {showPeriodArrows ? (
          <Pressable onPress={() => handleSwipe(-1)} style={({ pressed }) => [styles.arrowButton, pressed ? { opacity: 0.7 } : null]} accessibilityRole="button" accessibilityLabel={tx('Önceki', 'Previous')} hitSlop={4}>
            <Ionicons name="chevron-back" size={22} color={takvimColors.textPrimary} />
          </Pressable>
        ) : null}
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{headerTitle}</Text>
        {showPeriodArrows ? (
          <Pressable onPress={() => handleSwipe(1)} style={({ pressed }) => [styles.arrowButton, pressed ? { opacity: 0.7 } : null]} accessibilityRole="button" accessibilityLabel={tx('Sonraki', 'Next')} hitSlop={4}>
            <Ionicons name="chevron-forward" size={22} color={takvimColors.textPrimary} />
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => {
            haptic('selection');
            jumpToToday();
          }}
          style={({ pressed }) => [styles.todayButton, pressed ? { opacity: 0.7 } : null]}
          accessibilityRole="button"
          accessibilityLabel={tx('Bugüne git', 'Go to today')}
          hitSlop={4}
        >
          <Text style={styles.todayButtonText} maxFontSizeMultiplier={1.2}>{tx('Bugün', 'Today')}</Text>
        </Pressable>
      </View>

      <View style={styles.segment} accessibilityRole="tablist">
        {VIEW_MODES.map((mode) => {
          const active = calendarVisualMode === mode.key;
          return (
            <Pressable
              key={mode.key}
              onPress={() => {
                haptic('selection');
                applyCalendarVisualMode(mode.key);
              }}
              style={({ pressed }) => [[styles.segmentItem, active && styles.segmentItemActive], pressed ? { opacity: 0.7 } : null]}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={tx(mode.tr, mode.en)}
            >
              <Text style={[styles.segmentText, active && styles.segmentTextActive]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{tx(mode.tr, mode.en)}</Text>
            </Pressable>
          );
        })}
      </View>

      {showsCollectionFilter ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow} keyboardShouldPersistTaps="handled">
          <Pressable
            onPress={() => setActiveCollectionFilter('all')}
            style={({ pressed }) => [[styles.filterChip, activeCollectionFilter === 'all' && styles.filterChipActive], pressed ? { opacity: 0.7 } : null]}
            accessibilityRole="button"
            accessibilityState={{ selected: activeCollectionFilter === 'all' }}
          >
            <Text style={[styles.filterChipText, activeCollectionFilter === 'all' && styles.filterChipTextActive]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Tümü', 'All')}</Text>
          </Pressable>
          {CALENDAR_COLLECTIONS.filter((collection) => layerPrefs.collections[collection.id]).map((collection) => {
            const active = activeCollectionFilter === collection.id;
            return (
              <Pressable
                key={collection.id}
                onPress={() => setActiveCollectionFilter(active ? 'all' : collection.id)}
                style={({ pressed }) => [[styles.filterChip, active && { borderColor: collection.color, backgroundColor: `${collection.color}26` }], pressed ? { opacity: 0.7 } : null]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={tx(`Yalnızca ${collection.labelTr}`, `Only ${collection.labelEn}`)}
              >
                <View style={[styles.filterDot, { backgroundColor: collection.color }]} />
                <Text style={[styles.filterChipText, active && styles.filterChipTextActive]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {language === 'en' ? collection.labelEn : collection.labelTr}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {calendarVisualMode === 'month' || calendarVisualMode === 'week' ? (
        <TakvimMonthGrid
          mode={calendarVisualMode}
          monthDateKey={currentCalendarViewDate}
          selectedDate={selectedDate}
          todayKey={todayKey}
          dayIndex={dayIndex}
          showWeekNumbers={layerPrefs.weekNumbers}
          language={language}
          tx={tx}
          onPressDay={onDayPress}
          onSwipe={handleSwipe}
        />
      ) : null}

      {calendarVisualMode === 'day' && (selectedDate || currentCalendarViewDate) ? (
        <TakvimDayTimeline
          dateKey={selectedDate || currentCalendarViewDate}
          allDayEvents={selectedDayAllDayEvents}
          blocks={selectedDayTimelineBlocks}
          getAllDayColor={(event) => getDisplayEventColor(event, getCollectionColor)}
          getAllDayTitle={(event) => (event.type === 'fixedAnnual' ? getFixedEventDisplayTitle(event.title, event.annualType) : event.title)}
          onPressBlock={(block) => handleEditEventFromList(block.event, selectedDate || block.event.date)}
          onPressAllDay={(event) => {
            if (event.type === 'custom') {
              handleEditEventFromList(event as unknown as CustomEvent, selectedDate || event.date);
              return;
            }
            if (event.type === 'fixedAnnual') {
              handleEditFixedAnnualEvent({ id: event.id, title: event.title, month: event.originalMonth || event.date.slice(5, 7), day: event.originalDay || event.date.slice(8, 10), type: event.annualType || 'other' });
            }
          }}
          onPressHour={(hour) => {
            haptic('light');
            openCreateEventModal(selectedDate || currentCalendarViewDate, { startTime: `${String(hour).padStart(2, '0')}:00` });
          }}
          onSwipe={handleSwipe}
          tx={tx}
        />
      ) : null}

      {calendarVisualMode === 'year' ? (
        <TakvimSwipeArea onSwipe={handleSwipe}>
          <View style={styles.yearGrid}>
            {yearMiniMonths.map((monthItem) => (
              <Pressable
                key={`year-month-${monthItem.year}-${monthItem.monthIndex}`}
                onPress={() => {
                  onDayPress(monthItem.dateKey);
                  applyCalendarVisualMode('month');
                }}
                style={({ pressed }) => [styles.yearMonthCard, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`${monthItem.monthLabel} ${monthItem.year}`}
              >
                <Text style={styles.yearMonthTitle} maxFontSizeMultiplier={1.2}>{monthItem.monthLabel}</Text>
                <View style={styles.yearMonthDays}>
                  {monthItem.grid.map((cell) => {
                    const isToday = cell.dateKey === todayKey;
                    const hasItems = cell.inCurrentMonth && (dayIndex[cell.dateKey]?.length || 0) > 0;
                    return (
                      <View key={cell.dateKey} style={[styles.yearDayCell, isToday && styles.yearDayToday]}>
                        <Text
                          style={[styles.yearDayText, !cell.inCurrentMonth && styles.yearDayTextOutside, isToday && styles.yearDayTextToday]}
                          maxFontSizeMultiplier={1}
                        >
                          {cell.inCurrentMonth ? cell.dayNumber : ''}
                        </Text>
                        <View style={[styles.yearDayDot, hasItems && { backgroundColor: dayIndex[cell.dateKey][0].color }]} />
                      </View>
                    );
                  })}
                </View>
              </Pressable>
            ))}
          </View>
        </TakvimSwipeArea>
      ) : null}

      {calendarVisualMode === 'agenda' ? (
        <View style={styles.searchWrap}>
          <Ionicons name="search" size={18} color={takvimColors.textMuted} />
          <AppInput
            style={styles.searchInput}
            value={agendaQuery}
            onChangeText={setAgendaQuery}
            placeholder={tx('Etkinlik, açıklama veya gün ara', 'Search events, notes or days')}
            returnKeyType="search"
            autoCorrect={false}
            accessibilityLabel={tx('Takvimde ara', 'Search calendar')}
          />
          {agendaQuery ? (
            <Pressable onPress={() => setAgendaQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel={tx('Aramayı temizle', 'Clear search')}>
              <Ionicons name="close-circle" size={18} color={takvimColors.textMuted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {(calendarVisualMode === 'month' || calendarVisualMode === 'week') && selectedDate ? (
        <View style={styles.dayHeader}>
          <View style={styles.flex1}>
            <Text style={styles.dayHeaderTitle} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{selectedDayTitle}</Text>
            <Text style={styles.dayHeaderMeta} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {allEventsForSelectedDate.length
                ? tx(`${allEventsForSelectedDate.length} kayıt`, `${allEventsForSelectedDate.length} item${allEventsForSelectedDate.length === 1 ? '' : 's'}`)
                : selectedDate === todayKey ? tx('Bugün boş', 'Nothing today') : tx('Boş gün', 'Free day')}
            </Text>
          </View>
          <Pressable
            onPress={openNewEvent}
            style={({ pressed }) => [styles.addInlineButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={tx(`${selectedDayTitle} için etkinlik ekle`, `Add event on ${selectedDayTitle}`)}
          >
            <Ionicons name="add" size={18} color={takvimColors.chipActiveText} />
            <Text style={styles.addInlineText} maxFontSizeMultiplier={1.2}>{tx('Ekle', 'Add')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  const emptyComponent = calendarVisualMode === 'agenda' ? (
    <Text style={[styles.gutter, styles.emptyText]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
      {agendaQuery.trim() ? tx('Aramayla eşleşen kayıt yok.', 'No matching entries.') : tx('Önümüzdeki 60 günde kayıt yok.', 'Nothing in the next 60 days.')}
    </Text>
  ) : (calendarVisualMode === 'month' || calendarVisualMode === 'week') && selectedDate ? (
    <Pressable onPress={openNewEvent} style={[styles.gutter, styles.emptyDay]} accessibilityRole="button" accessibilityLabel={tx('Bu güne etkinlik ekle', 'Add an event to this day')}>
      <Ionicons name="calendar-clear-outline" size={26} color={takvimColors.textMuted} />
      <Text style={styles.emptyText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Bu gün için kayıt yok. Eklemek için dokun.', 'Nothing on this day. Tap to add.')}</Text>
    </Pressable>
  ) : null;

  return (
    <AppScreen contentStyle={styles.screenContent}>
      <FlatList
        data={listData}
        keyExtractor={(item) => item.key}
        renderItem={renderRow}
        ListHeaderComponent={header}
        ListEmptyComponent={emptyComponent}
        ListFooterComponent={<View style={styles.footerSpacer} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={12}
        windowSize={9}
        removeClippedSubviews={false}
      />

      <Pressable
        onPress={openNewEvent}
        style={({ pressed }) => [styles.fab, pressed && styles.fabPressed]}
        accessibilityRole="button"
        accessibilityLabel={tx('Yeni etkinlik ekle', 'Add new event')}
      >
        <Ionicons name="add" size={30} color={takvimColors.onPrimary} />
      </Pressable>

      <TakvimMenuSheet
        visible={Boolean(topCalendarMenuOpen)}
        onClose={() => setTopCalendarMenuOpen(false)}
        language={language}
        tx={tx}
        layerPrefs={layerPrefs}
        updateLayerPrefs={props.updateLayerPrefs}
        onOpenFixedDates={() => {
          setTopCalendarMenuOpen(false);
          afterModalClose(() => props.setManageFixedEventsModalVisible(true));
        }}
        onAddBirthday={() => {
          setTopCalendarMenuOpen(false);
          afterModalClose(() => props.openFixedEventComposer('birthday'));
        }}
        onOpenMyDates={() => {
          setTopCalendarMenuOpen(false);
          afterModalClose(() => props.setDatesArchiveModalVisible(true));
        }}
        onExportIcs={props.handleExportIcs}
        onImportIcs={props.handlePickIcsFile}
        icsBusy={props.icsBusy}
      />

      <TakvimEventEditor
        editor={props}
        language={language}
        tx={tx}
        saving={props.calendarMutationPending}
        isSeriesOccurrenceDraft={props.isSeriesOccurrenceDraft}
        onSave={props.handleSaveCustomEvent}
        onClose={props.closeEventEditor}
        onDelete={props.handleDeleteFromEditor}
      />

      <TakvimManageModals
        tx={tx}
        language={language}
        calendarMutationPending={props.calendarMutationPending}
        calendarMutationStatus={props.calendarMutationStatus}
        manageFixedEventsModalVisible={props.manageFixedEventsModalVisible}
        setManageFixedEventsModalVisible={props.setManageFixedEventsModalVisible}
        addFixedEventModalVisible={props.addFixedEventModalVisible}
        setAddFixedEventModalVisible={props.setAddFixedEventModalVisible}
        fixedAnnualEvents={props.fixedAnnualEvents}
        openFixedEventComposer={props.openFixedEventComposer}
        handleEditFixedAnnualEvent={handleEditFixedAnnualEvent}
        handleDeleteFixedAnnualEvent={props.handleDeleteFixedAnnualEvent}
        handleAddFixedAnnualEvent={props.handleAddFixedAnnualEvent}
        tempFixedEventType={props.tempFixedEventType}
        tempFixedEventTitle={props.tempFixedEventTitle}
        setTempFixedEventTitle={props.setTempFixedEventTitle}
        tempFixedEventDay={props.tempFixedEventDay}
        setTempFixedEventDay={props.setTempFixedEventDay}
        tempFixedEventMonth={props.tempFixedEventMonth}
        setTempFixedEventMonth={props.setTempFixedEventMonth}
        editingFixedEventId={props.editingFixedEventId}
        datesArchiveModalVisible={props.datesArchiveModalVisible}
        setDatesArchiveModalVisible={props.setDatesArchiveModalVisible}
        allDatesList={props.allDatesList}
        handleDeleteEvent={props.handleDeleteEvent}
        onEditCustomEvent={(event) => afterModalClose(() => props.openEditorForEvent(event))}
        getFixedEventTypeLabel={props.getFixedEventTypeLabel}
        getCollectionLabel={props.getCollectionLabel}
        formatNotificationSummary={props.formatNotificationSummary}
        formatReminderSummary={props.formatReminderSummary}
        specialManagerOpen={props.specialManagerOpen}
        setSpecialManagerOpen={props.setSpecialManagerOpen}
        startNewSpecialEvent={props.startNewSpecialEvent}
        startEditSpecialEvent={props.startEditSpecialEvent}
        handleSaveSpecialEvent={props.handleSaveSpecialEvent}
        handleDeleteSpecialEvent={props.handleDeleteSpecialEvent}
        specialEditSource={props.specialEditSource}
        setSpecialEditSource={props.setSpecialEditSource}
        specialEditTitle={props.specialEditTitle}
        setSpecialEditTitle={props.setSpecialEditTitle}
        specialEditDateInput={props.specialEditDateInput}
        setSpecialEditDateInput={props.setSpecialEditDateInput}
        specialEditEndDateInput={props.specialEditEndDateInput}
        setSpecialEditEndDateInput={props.setSpecialEditEndDateInput}
        specialEditSourceId={props.specialEditSourceId}
        specialManagerEvents={props.specialManagerEvents}
        expandedSpecialManager={props.expandedSpecialManager}
        setExpandedSpecialManager={props.setExpandedSpecialManager}
        seriesActionState={props.seriesActionState}
        closeSeriesActionDialog={props.closeSeriesActionDialog}
        handleRecurringSeriesScope={props.handleRecurringSeriesScope}
        icsImportPreview={props.icsImportPreview}
        setIcsImportPreview={props.setIcsImportPreview}
        handleConfirmIcsImport={props.handleConfirmIcsImport}
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  screenContent: {
    paddingHorizontal: 0,
    paddingTop: 0,
  },
  gutter: {
    paddingHorizontal: 16,
  },
  headerWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 6,
    gap: 12,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  roundButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: takvimColors.chip,
    borderWidth: 1,
    borderColor: takvimColors.chipBorder,
    marginRight: 4,
  },
  arrowButton: {
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
    textAlign: 'center',
    color: takvimColors.textPrimary,
    fontSize: 20,
    fontFamily: uiFonts.extrabold,
  },
  todayButton: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: takvimColors.chipActive,
    borderWidth: 1,
    borderColor: takvimColors.chipActiveBorder,
    marginLeft: 4,
  },
  todayButtonText: {
    color: takvimColors.chipActiveText,
    fontSize: 13,
    fontFamily: uiFonts.extrabold,
  },
  segment: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 12,
    backgroundColor: takvimColors.chip,
    borderWidth: 1,
    borderColor: takvimColors.chipBorder,
  },
  segmentItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  segmentItemActive: {
    backgroundColor: takvimColors.chipActive,
    borderWidth: 1,
    borderColor: takvimColors.chipActiveBorder,
  },
  segmentText: {
    color: takvimColors.chipText,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  segmentTextActive: {
    color: takvimColors.chipActiveText,
  },
  filterRow: {
    gap: 8,
    paddingRight: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: takvimColors.chipBorder,
    backgroundColor: takvimColors.chip,
  },
  filterChipActive: {
    borderColor: takvimColors.chipActiveBorder,
    backgroundColor: takvimColors.chipActive,
  },
  filterDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  filterChipText: {
    color: takvimColors.chipText,
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  filterChipTextActive: {
    color: takvimColors.chipActiveText,
  },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  dayHeaderTitle: {
    color: takvimColors.textPrimary,
    fontSize: 17,
    fontFamily: uiFonts.extrabold,
  },
  dayHeaderMeta: {
    color: takvimColors.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  addInlineButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: takvimColors.chipActive,
    borderWidth: 1,
    borderColor: takvimColors.chipActiveBorder,
  },
  addInlineText: {
    color: takvimColors.chipActiveText,
    fontSize: 13,
    fontFamily: uiFonts.extrabold,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: takvimColors.panel,
    borderWidth: 1,
    borderColor: takvimColors.panelBorder,
  },
  searchInput: {
    flex: 1,
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    fontSize: 15,
  },
  agendaHeader: {
    color: takvimColors.accent,
    fontSize: 13,
    fontFamily: uiFonts.extrabold,
    marginTop: 14,
    marginBottom: 6,
  },
  agendaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    marginBottom: 8,
    borderRadius: 12,
    backgroundColor: takvimColors.row,
    borderWidth: 1,
    borderColor: takvimColors.rowBorder,
    overflow: 'hidden',
    paddingRight: 10,
  },
  agendaColor: {
    width: 4,
    alignSelf: 'stretch',
  },
  agendaBody: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 2,
  },
  agendaTitle: {
    color: takvimColors.textPrimary,
    fontSize: 15,
    fontFamily: uiFonts.bold,
  },
  agendaMeta: {
    color: takvimColors.textMuted,
    fontSize: 12,
  },
  agendaDescription: {
    color: takvimColors.textSecondary,
    fontSize: 12,
  },
  ongoingBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: takvimColors.successSoft,
  },
  ongoingBadgeText: {
    color: takvimColors.successText,
    fontSize: 11,
    fontFamily: uiFonts.extrabold,
  },
  emptyText: {
    color: takvimColors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
  },
  emptyDay: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: 18,
  },
  yearGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  yearMonthCard: {
    width: '48.5%',
    borderRadius: 14,
    backgroundColor: takvimColors.surface,
    borderWidth: 1,
    borderColor: takvimColors.panelBorder,
    padding: 8,
  },
  yearMonthTitle: {
    color: takvimColors.textPrimary,
    fontSize: 13,
    fontFamily: uiFonts.extrabold,
    marginBottom: 4,
    marginLeft: 2,
  },
  yearMonthDays: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  yearDayCell: {
    width: '14.28%',
    alignItems: 'center',
    paddingVertical: 1,
    borderRadius: 6,
  },
  yearDayToday: {
    backgroundColor: takvimColors.chipActive,
  },
  yearDayText: {
    color: takvimColors.chipText,
    fontSize: 10,
    fontFamily: uiFonts.semibold,
  },
  yearDayTextOutside: {
    color: 'transparent',
  },
  yearDayTextToday: {
    color: takvimColors.chipActiveText,
    fontFamily: uiFonts.extrabold,
  },
  yearDayDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
    marginTop: 1,
    backgroundColor: 'transparent',
  },
  footerSpacer: {
    height: 120,
  },
  fab: {
    position: 'absolute',
    right: 18,
    bottom: 22,
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: takvimColors.selectedFill,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 10,
  },
  fabPressed: {
    transform: [{ scale: 0.95 }],
    opacity: 0.9,
  },
  pressed: {
    opacity: 0.7,
  },
});
