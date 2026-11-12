import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppButton } from '@/components/ui/AppButton';
import { AppInput } from '@/components/ui/AppInput';
import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';
import { formatShortCalendarDate, parseDateKey } from '@/utils/calendar/dateUtils';
import type { EventNotification } from '@/utils/calendar/types';
import { CALENDAR_COLLECTIONS } from '@/utils/calendar/types';
import { getMonthlyWeekOrderLabel, getRRuleWeekdayCode, type RecurrencePreset } from './TakvimScreenModel';
import { styles as sharedStyles } from './TakvimScreenStyles';
import { takvimColors } from './takvimTheme';
import type { useTakvimEventEditor } from './useTakvimEventEditor';

type EditorState = ReturnType<typeof useTakvimEventEditor>;

type TakvimEventEditorProps = {
  editor: EditorState;
  language: 'tr' | 'en';
  tx: (tr: string, en: string) => string;
  saving: boolean;
  isSeriesOccurrenceDraft: boolean;
  onSave: () => void;
  onClose: () => void;
  onDelete: () => void;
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

const getAllDayPresetValue = (notification: EventNotification) => {
  if (!('daysBefore' in notification)) return 'custom';
  if (notification.daysBefore === 0 && notification.atTime === '09:00') return 'same-day-09';
  if (notification.daysBefore === 1 && notification.atTime === '17:00') return '1-day-17';
  if (notification.daysBefore === 1 && notification.atTime === '09:00') return '1-day-09';
  if (notification.daysBefore === 7 && notification.atTime === '09:00') return '1-week-09';
  return 'custom';
};

const getTimedPresetValue = (notification: EventNotification) => {
  if (!('offsetMinutes' in notification)) return 'custom';
  const map: Record<number, string> = { 0: 'at-start', [-5]: '5m', [-10]: '10m', [-15]: '15m', [-30]: '30m', [-60]: '1h', [-1440]: '1d' };
  return map[notification.offsetMinutes] || 'custom';
};

function SectionHeader({ title, summary, open, onToggle, icon }: { title: string; summary?: string; open: boolean; onToggle: () => void; icon: keyof typeof Ionicons.glyphMap }) {
  return (
    <Pressable
      onPress={onToggle}
      style={({ pressed }) => [styles.sectionHeader, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={summary ? `${title}: ${summary}` : title}
    >
      <Ionicons name={icon} size={18} color={takvimColors.accent} />
      <View style={styles.sectionHeaderText}>
        <Text style={styles.sectionTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{title}</Text>
        {summary ? <Text style={styles.sectionSummary} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{summary}</Text> : null}
      </View>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={takvimColors.textMuted} />
    </Pressable>
  );
}

function FieldRow({ label, value, onPress, disabled, accessibilityLabel, trailing }: { label: string; value: string; onPress?: () => void; disabled?: boolean; accessibilityLabel?: string; trailing?: React.ReactNode }) {
  return (
    <View style={styles.fieldRow}>
      <Pressable
        onPress={onPress}
        disabled={disabled || !onPress}
        style={({ pressed }) => [styles.fieldRowPress, pressed && styles.pressed, disabled && styles.disabled]}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel || `${label}: ${value}`}
        accessibilityState={{ disabled: Boolean(disabled) }}
      >
        <Text style={styles.fieldLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
        <Text style={styles.fieldValue} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{value}</Text>
      </Pressable>
      {trailing}
    </View>
  );
}

function OptionChip({ label, active, onPress, disabled }: { label: string; active: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && styles.pressed, disabled && styles.disabled]}
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled: Boolean(disabled) }}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
    </Pressable>
  );
}

export function TakvimEventEditor({ editor, language, tx, saving, isSeriesOccurrenceDraft, onSave, onClose, onDelete }: TakvimEventEditorProps) {
  const insets = useSafeAreaInsets();
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  const {
    modalVisible, editingCustomEventId, tempEventTitle, setTempEventTitle, tempEventDescription, setTempEventDescription,
    tempEventDateInput, setTempEventDateInput, tempEventEndDateInput, setTempEventEndDateInput, tempEventAllDay, setEventAllDayMode,
    tempEventStartTime, setTempEventStartTime, tempEventEndTime, setTempEventEndTime, tempEventCollectionId, setTempEventCollectionId,
    tempEventDateWeekday, parsedEventDate, parsedEventEndDate, eventRecurrencePreset, setEventRecurrencePreset, currentEventRecurrence,
    setCustomRecurrenceOpen, customRecurrenceOpen, eventNotifications, addNotificationRow, removeNotificationRow, applyNotificationPreset,
    getNotificationSummaryLabel, formatNotificationSummary,
    customRecurrenceInterval, setCustomRecurrenceInterval, customRecurrenceUnit, setCustomRecurrenceUnit, customRecurrenceWeekdays,
    toggleCustomRecurrenceWeekday, customRecurrenceMonthMode, setCustomRecurrenceMonthMode, customMonthlyDayLabel, customMonthlyNthWeekdayLabel,
    customRecurrenceEndMode, setCustomRecurrenceEndMode, customRecurrenceUntilInput, setCustomRecurrenceUntilInput, customRecurrenceCount,
    setCustomRecurrenceCount, notificationCustomOpen, resetNotificationCustomState, applyNotificationCustomModal,
    notificationCustomAllDayAmount, setNotificationCustomAllDayAmount, notificationCustomAllDayUnit, setNotificationCustomAllDayUnit,
    notificationCustomAllDayTime, setNotificationCustomAllDayTime, notificationCustomTimedAmount, setNotificationCustomTimedAmount,
    notificationCustomTimedUnit, setNotificationCustomTimedUnit, getRecurrenceWeekdayLabel,
  } = editor;

  const [recurrenceOpen, setRecurrenceOpen] = useState(false);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [datePickerTarget, setDatePickerTarget] = useState<'start' | 'end' | null>(null);
  const [timePickerTarget, setTimePickerTarget] = useState<'start' | 'end' | null>(null);
  const [untilPickerVisible, setUntilPickerVisible] = useState(false);
  const [allDayTimePickerVisible, setAllDayTimePickerVisible] = useState(false);

  useEffect(() => {
    if (!modalVisible) return;
    setRecurrenceOpen(false);
    setRemindersOpen(false);
  }, [modalVisible, editingCustomEventId]);

  const hasEndDate = Boolean(tempEventAllDay && parsedEventDate && parsedEventEndDate && parsedEventEndDate > parsedEventDate);
  const hasRecurrence = eventRecurrencePreset !== 'none';
  const endDateBlocked = hasRecurrence && !hasEndDate;
  const recurrenceBlocked = hasEndDate && !hasRecurrence;

  const weekdayLabel = parsedEventDate ? getRecurrenceWeekdayLabel(getRRuleWeekdayCode(parsedEventDate)) : '';
  const recurrenceOptions = useMemo(() => ([
    { value: 'none' as RecurrencePreset, label: tx('Tekrarlanmaz', 'Does not repeat') },
    { value: 'daily' as RecurrencePreset, label: tx('Her gün', 'Every day') },
    { value: 'weeklyCurrentDay' as RecurrencePreset, label: weekdayLabel ? tx(`Her hafta ${weekdayLabel}`, `Every ${weekdayLabel}`) : tx('Her hafta', 'Every week') },
    { value: 'weekdays' as RecurrencePreset, label: tx('Hafta içi her gün', 'Every weekday') },
    { value: 'monthlyFirstWeekday' as RecurrencePreset, label: weekdayLabel ? tx(`Her ayın ${getMonthlyWeekOrderLabel(1, 'tr')} ${weekdayLabel}`, `Monthly, first ${weekdayLabel}`) : tx('Her ayın ilk günü', 'Monthly') },
    { value: 'yearlyDate' as RecurrencePreset, label: parsedEventDate ? tx(`Her yıl ${formatShortCalendarDate(parsedEventDate, 'tr').slice(0, 5)}`, `Every year on ${formatShortCalendarDate(parsedEventDate, 'en').slice(0, 5)}`) : tx('Her yıl', 'Every year') },
  ]), [parsedEventDate, tx, weekdayLabel]);

  const timedNotificationOptions = useMemo(() => ([
    { value: 'at-start', label: tx('Başladığında', 'At start') },
    { value: '5m', label: tx('5 dk önce', '5 min before') },
    { value: '10m', label: tx('10 dk önce', '10 min before') },
    { value: '15m', label: tx('15 dk önce', '15 min before') },
    { value: '30m', label: tx('30 dk önce', '30 min before') },
    { value: '1h', label: tx('1 saat önce', '1 hour before') },
    { value: '1d', label: tx('1 gün önce', '1 day before') },
    { value: 'custom', label: tx('Özel...', 'Custom...') },
  ]), [tx]);
  const allDayNotificationOptions = useMemo(() => ([
    { value: 'same-day-09', label: tx('Aynı gün 09:00', 'Same day 09:00') },
    { value: '1-day-17', label: tx('1 gün önce 17:00', '1 day before 17:00') },
    { value: '1-day-09', label: tx('1 gün önce 09:00', '1 day before 09:00') },
    { value: '1-week-09', label: tx('1 hafta önce 09:00', '1 week before 09:00') },
    { value: 'custom', label: tx('Özel...', 'Custom...') },
  ]), [tx]);

  const dateValueLabel = parsedEventDate
    ? `${formatShortCalendarDate(parsedEventDate, language)}${tempEventDateWeekday ? ` • ${tempEventDateWeekday}` : ''}`
    : (tempEventDateInput || tx('Tarih seç', 'Pick a date'));
  const endDateValueLabel = hasEndDate && parsedEventEndDate
    ? formatShortCalendarDate(parsedEventEndDate, language)
    : tx('Yok (tek gün)', 'None (single day)');
  const recurrenceSummary = currentEventRecurrence?.label || tx('Tekrarlanmaz', 'Does not repeat');
  const reminderSummary = formatNotificationSummary(eventNotifications);
  const isEditing = Boolean(editingCustomEventId);
  const parsedDateObject = parsedEventDate ? parseDateKey(parsedEventDate) : null;
  const headerSubtitle = parsedDateObject
    ? new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(parsedDateObject)
    : '';

  return (
    <>
      <Modal
        animationType="slide"
        visible={modalVisible}
        onRequestClose={onClose}
        presentationStyle="fullScreen"
        statusBarTranslucent={false}
      >
        <View style={[styles.screen, { paddingTop: Platform.OS === 'ios' ? insets.top : 0 }]}>
          <View style={styles.header}>
            <Pressable onPress={onClose} style={({ pressed }) => [styles.headerButton, pressed ? { opacity: 0.7 } : null]} accessibilityRole="button" accessibilityLabel={tx('Vazgeç', 'Cancel')} hitSlop={8}>
              <Ionicons name="close" size={24} color={takvimColors.textPrimary} />
            </Pressable>
            <View style={styles.headerTitleWrap}>
              <Text style={styles.headerTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier} accessibilityRole="header">
                {isEditing && !isSeriesOccurrenceDraft ? tx('Etkinliği düzenle', 'Edit event') : isSeriesOccurrenceDraft ? tx('Bu tekrarı düzenle', 'Edit occurrence') : tx('Yeni etkinlik', 'New event')}
              </Text>
              {headerSubtitle ? <Text style={styles.headerSubtitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{headerSubtitle}</Text> : null}
            </View>
            <AppButton title={tx('Kaydet', 'Save')} size="sm" onPress={onSave} loading={saving} style={styles.saveButton} />
          </View>

          <KeyboardAvoidingView style={styles.flex1} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <ScrollView
              style={styles.flex1}
              contentContainerStyle={[styles.body, { paddingBottom: 32 + insets.bottom }]}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <AppInput
                style={styles.titleInput}
                placeholder={tx('Başlık', 'Title')}
                value={tempEventTitle}
                onChangeText={setTempEventTitle}
                autoFocus={!isEditing}
                returnKeyType="done"
                accessibilityLabel={tx('Başlık', 'Title')}
              />

              <View style={styles.collectionRow}>
                {CALENDAR_COLLECTIONS.map((collection) => {
                  const active = tempEventCollectionId === collection.id;
                  return (
                    <Pressable
                      key={collection.id}
                      onPress={() => setTempEventCollectionId(collection.id)}
                      style={({ pressed }) => [
                        styles.collectionChip,
                        { borderColor: active ? collection.color : takvimColors.chipBorder },
                        active && { backgroundColor: `${collection.color}26` },
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={`${tx('Kategori', 'Collection')}: ${language === 'en' ? collection.labelEn : collection.labelTr}`}
                    >
                      <View style={[styles.collectionDot, { backgroundColor: collection.color }]} />
                      <Text style={[styles.collectionText, active && { color: takvimColors.textPrimary }]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                        {language === 'en' ? collection.labelEn : collection.labelTr}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.card}>
                <View style={styles.switchRow}>
                  <Ionicons name="sunny-outline" size={18} color={takvimColors.accent} />
                  <Text style={styles.switchLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Tüm gün', 'All day')}</Text>
                  <Switch
                    value={tempEventAllDay}
                    onValueChange={setEventAllDayMode}
                    trackColor={{ false: uiColors.border, true: takvimColors.selectedFill }}
                    thumbColor="#FFFFFF"
                    accessibilityLabel={tx('Tüm gün', 'All day')}
                  />
                </View>
                <View style={styles.cardDivider} />
                <FieldRow
                  label={tx('Tarih', 'Date')}
                  value={dateValueLabel}
                  onPress={() => setDatePickerTarget('start')}
                />
                {tempEventAllDay ? (
                  <>
                    <View style={styles.cardDivider} />
                    <FieldRow
                      label={tx('Bitiş tarihi', 'End date')}
                      value={endDateValueLabel}
                      onPress={() => setDatePickerTarget('end')}
                      disabled={endDateBlocked}
                      trailing={hasEndDate ? (
                        <Pressable
                          onPress={() => setTempEventEndDateInput('')}
                          style={({ pressed }) => [styles.clearButton, pressed ? { opacity: 0.7 } : null]}
                          accessibilityRole="button"
                          accessibilityLabel={tx('Bitiş tarihini kaldır', 'Remove end date')}
                          hitSlop={8}
                        >
                          <Ionicons name="close-circle" size={20} color={takvimColors.textMuted} />
                        </Pressable>
                      ) : null}
                    />
                    {endDateBlocked ? (
                      <Text style={styles.hint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                        {tx('Tekrarlanan etkinliklerde bitiş tarihi kullanılmaz; tekrar bitişini "Tekrar > Özel" içinden seçebilirsin.', 'Recurring events have no end date; set when the repetition stops under "Repeat > Custom".')}
                      </Text>
                    ) : null}
                  </>
                ) : (
                  <>
                    <View style={styles.cardDivider} />
                    <View style={styles.timeRow}>
                      <View style={styles.flex1}>
                        <FieldRow label={tx('Başlangıç', 'Start')} value={tempEventStartTime || '09:00'} onPress={() => setTimePickerTarget('start')} />
                      </View>
                      <View style={styles.timeRowDivider} />
                      <View style={styles.flex1}>
                        <FieldRow label={tx('Bitiş', 'End')} value={tempEventEndTime || tx('Yok', 'None')} onPress={() => setTimePickerTarget('end')} />
                      </View>
                    </View>
                  </>
                )}
              </View>

              <View style={styles.card}>
                <SectionHeader
                  title={tx('Tekrar', 'Repeat')}
                  summary={recurrenceSummary}
                  open={recurrenceOpen}
                  onToggle={() => setRecurrenceOpen((prev) => !prev)}
                  icon="repeat"
                />
                {recurrenceOpen ? (
                  <View style={styles.sectionBody}>
                    {recurrenceBlocked ? (
                      <Text style={styles.hint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                        {tx('Birden çok güne yayılan etkinlikler tekrarlanamaz. Tekrar eklemek için önce bitiş tarihini kaldır.', 'Multi-day events can\'t repeat. Remove the end date to add a repetition.')}
                      </Text>
                    ) : null}
                    {hasEndDate && hasRecurrence ? (
                      <Text style={styles.hint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                        {tx('Her tekrar, başlangıçtan bitiş tarihine kadar olan süre boyunca görünür.', 'Each repetition lasts as long as the start-to-end span.')}
                      </Text>
                    ) : null}
                    <View style={styles.chipWrap}>
                      {recurrenceOptions.map((option) => (
                        <OptionChip
                          key={option.value}
                          label={option.label}
                          active={eventRecurrencePreset === option.value}
                          disabled={recurrenceBlocked && option.value !== 'none'}
                          onPress={() => setEventRecurrencePreset(option.value)}
                        />
                      ))}
                      <OptionChip
                        label={tx('Özel...', 'Custom...')}
                        active={eventRecurrencePreset === 'custom'}
                        disabled={recurrenceBlocked}
                        onPress={() => setCustomRecurrenceOpen(true)}
                      />
                    </View>
                  </View>
                ) : null}
              </View>

              <View style={styles.card}>
                <SectionHeader
                  title={tx('Hatırlatmalar', 'Reminders')}
                  summary={reminderSummary}
                  open={remindersOpen}
                  onToggle={() => setRemindersOpen((prev) => !prev)}
                  icon="notifications-outline"
                />
                {remindersOpen ? (
                  <View style={styles.sectionBody}>
                    {eventNotifications.map((notification, index) => {
                      const presetValue = tempEventAllDay ? getAllDayPresetValue(notification) : getTimedPresetValue(notification);
                      const options = tempEventAllDay ? allDayNotificationOptions : timedNotificationOptions;
                      return (
                        <View key={`notification-${index}`} style={styles.reminderCard}>
                          <View style={styles.reminderHeader}>
                            <Text style={styles.reminderTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{getNotificationSummaryLabel(notification)}</Text>
                            <Pressable
                              onPress={() => removeNotificationRow(index)}
                              style={({ pressed }) => [styles.clearButton, pressed ? { opacity: 0.7 } : null]}
                              accessibilityRole="button"
                              accessibilityLabel={tx('Hatırlatmayı kaldır', 'Remove reminder')}
                              hitSlop={8}
                            >
                              <Ionicons name="trash-outline" size={18} color={uiColors.danger} />
                            </Pressable>
                          </View>
                          <View style={styles.chipWrap}>
                            {options.map((option) => (
                              <OptionChip
                                key={`${index}-${option.value}`}
                                label={option.label}
                                active={presetValue === option.value}
                                onPress={() => applyNotificationPreset(index, option.value)}
                              />
                            ))}
                          </View>
                        </View>
                      );
                    })}
                    <Pressable
                      onPress={addNotificationRow}
                      style={({ pressed }) => [styles.addRow, pressed && styles.pressed]}
                      accessibilityRole="button"
                      accessibilityLabel={tx('Hatırlatma ekle', 'Add reminder')}
                    >
                      <Ionicons name="add-circle-outline" size={20} color={takvimColors.accent} />
                      <Text style={styles.addRowText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Hatırlatma ekle', 'Add reminder')}</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>

              <AppInput
                style={styles.descriptionInput}
                placeholder={tx('Açıklama (isteğe bağlı)', 'Description (optional)')}
                value={tempEventDescription}
                onChangeText={setTempEventDescription}
                multiline
                textAlignVertical="top"
                accessibilityLabel={tx('Açıklama', 'Description')}
              />

              {isEditing ? (
                <AppButton
                  title={isSeriesOccurrenceDraft ? tx('Bu tekrarı sil', 'Delete this occurrence') : tx('Etkinliği sil', 'Delete event')}
                  variant="secondary"
                  onPress={onDelete}
                  leftIcon={<Ionicons name="trash-outline" size={18} color={uiColors.danger} />}
                  style={styles.deleteButton}
                />
              ) : null}
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      <Modal animationType="fade" transparent visible={customRecurrenceOpen} onRequestClose={() => setCustomRecurrenceOpen(false)}>
        <View style={sharedStyles.modalOverlay}>
          <View style={sharedStyles.modalView}>
            <Text style={sharedStyles.modalTitle}>{tx('Özel tekrar', 'Custom repeat')}</Text>
            <ScrollView style={sharedStyles.modalScrollArea} contentContainerStyle={sharedStyles.modalScrollContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={sharedStyles.inputLabel}>{tx('Her', 'Every')}</Text>
              <View style={styles.inlineRow}>
                <AppInput
                  style={[sharedStyles.modalInput, styles.intervalInput]}
                  value={customRecurrenceInterval}
                  onChangeText={(value) => setCustomRecurrenceInterval(value.replace(/[^\d]/g, '').slice(0, 3) || '1')}
                  keyboardType="number-pad"
                  accessibilityLabel={tx('Tekrar aralığı', 'Repeat interval')}
                />
                <View style={[styles.chipWrap, styles.flex1]}>
                  {([
                    { value: 'day', label: tx('Gün', 'Day') },
                    { value: 'week', label: tx('Hafta', 'Week') },
                    { value: 'month', label: tx('Ay', 'Month') },
                    { value: 'year', label: tx('Yıl', 'Year') },
                  ] as const).map((option) => (
                    <OptionChip key={option.value} label={option.label} active={customRecurrenceUnit === option.value} onPress={() => setCustomRecurrenceUnit(option.value)} />
                  ))}
                </View>
              </View>

              {customRecurrenceUnit === 'week' ? (
                <>
                  <Text style={sharedStyles.inputLabel}>{tx('Şu günlerde', 'On these days')}</Text>
                  <View style={styles.chipWrap}>
                    {[
                      { code: 'MO', tr: 'Pzt', en: 'Mon' },
                      { code: 'TU', tr: 'Sal', en: 'Tue' },
                      { code: 'WE', tr: 'Çar', en: 'Wed' },
                      { code: 'TH', tr: 'Per', en: 'Thu' },
                      { code: 'FR', tr: 'Cum', en: 'Fri' },
                      { code: 'SA', tr: 'Cmt', en: 'Sat' },
                      { code: 'SU', tr: 'Paz', en: 'Sun' },
                    ].map((option) => (
                      <OptionChip
                        key={option.code}
                        label={language === 'en' ? option.en : option.tr}
                        active={customRecurrenceWeekdays.includes(option.code)}
                        onPress={() => toggleCustomRecurrenceWeekday(option.code)}
                      />
                    ))}
                  </View>
                </>
              ) : null}

              {customRecurrenceUnit === 'month' ? (
                <>
                  <Text style={sharedStyles.inputLabel}>{tx('Aylık şekil', 'Monthly pattern')}</Text>
                  <View style={styles.chipWrap}>
                    <OptionChip label={customMonthlyDayLabel} active={customRecurrenceMonthMode === 'monthDay'} onPress={() => setCustomRecurrenceMonthMode('monthDay')} />
                    <OptionChip label={customMonthlyNthWeekdayLabel} active={customRecurrenceMonthMode === 'nthWeekday'} onPress={() => setCustomRecurrenceMonthMode('nthWeekday')} />
                  </View>
                </>
              ) : null}

              <Text style={sharedStyles.inputLabel}>{tx('Bitiş', 'Ends')}</Text>
              <View style={styles.chipWrap}>
                <OptionChip label={tx('Hiçbir zaman', 'Never')} active={customRecurrenceEndMode === 'never'} onPress={() => setCustomRecurrenceEndMode('never')} />
                <OptionChip label={tx('Şu tarihte', 'On date')} active={customRecurrenceEndMode === 'until'} onPress={() => setCustomRecurrenceEndMode('until')} />
                <OptionChip label={tx('Tekrar sayısı', 'After count')} active={customRecurrenceEndMode === 'count'} onPress={() => setCustomRecurrenceEndMode('count')} />
              </View>
              {customRecurrenceEndMode === 'until' ? (
                <Pressable style={({ pressed }) => [sharedStyles.pickerValueButton, pressed ? { opacity: 0.7 } : null]} onPress={() => setUntilPickerVisible(true)} accessibilityRole="button" accessibilityLabel={tx('Tekrar bitiş tarihi', 'Repeat end date')}>
                  <Text style={sharedStyles.pickerValueButtonText}>{customRecurrenceUntilInput || tx('Tarih seç', 'Pick a date')}</Text>
                </Pressable>
              ) : null}
              {customRecurrenceEndMode === 'count' ? (
                <AppInput
                  style={sharedStyles.modalInput}
                  placeholder="10"
                  value={customRecurrenceCount}
                  onChangeText={(value) => setCustomRecurrenceCount(value.replace(/[^\d]/g, '').slice(0, 4) || '1')}
                  keyboardType="number-pad"
                  accessibilityLabel={tx('Tekrar sayısı', 'Number of repeats')}
                />
              ) : null}
              {eventRecurrencePreset === 'custom' && currentEventRecurrence?.label ? (
                <Text style={sharedStyles.modalFieldHint}>{currentEventRecurrence.label}</Text>
              ) : null}
            </ScrollView>
            <View style={sharedStyles.modalButtonContainer}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" style={sharedStyles.modalButtonHalf} onPress={() => setCustomRecurrenceOpen(false)} />
              <AppButton
                title={tx('Uygula', 'Apply')}
                style={sharedStyles.modalButtonHalf}
                onPress={() => {
                  setEventRecurrencePreset('custom');
                  setCustomRecurrenceOpen(false);
                }}
              />
            </View>
          </View>
        </View>
      </Modal>

      <Modal animationType="fade" transparent visible={notificationCustomOpen} onRequestClose={resetNotificationCustomState}>
        <View style={sharedStyles.modalOverlay}>
          <View style={sharedStyles.modalView}>
            <Text style={sharedStyles.modalTitle}>{tx('Özel hatırlatma', 'Custom reminder')}</Text>
            <ScrollView style={sharedStyles.modalScrollArea} contentContainerStyle={sharedStyles.modalScrollContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {tempEventAllDay ? (
                <>
                  <Text style={sharedStyles.inputLabel}>{tx('Kaç birim önce', 'How many before')}</Text>
                  <View style={styles.inlineRow}>
                    <AppInput
                      style={[sharedStyles.modalInput, styles.intervalInput]}
                      value={notificationCustomAllDayAmount}
                      onChangeText={(value) => setNotificationCustomAllDayAmount(value.replace(/[^\d]/g, '').slice(0, 3) || '0')}
                      keyboardType="number-pad"
                    />
                    <View style={[styles.chipWrap, styles.flex1]}>
                      <OptionChip label={tx('Gün', 'Day')} active={notificationCustomAllDayUnit === 'day'} onPress={() => setNotificationCustomAllDayUnit('day')} />
                      <OptionChip label={tx('Hafta', 'Week')} active={notificationCustomAllDayUnit === 'week'} onPress={() => setNotificationCustomAllDayUnit('week')} />
                    </View>
                  </View>
                  <Text style={sharedStyles.inputLabel}>{tx('Saat', 'Time')}</Text>
                  <Pressable style={({ pressed }) => [sharedStyles.pickerValueButton, pressed ? { opacity: 0.7 } : null]} onPress={() => setAllDayTimePickerVisible(true)} accessibilityRole="button">
                    <Text style={sharedStyles.pickerValueButtonText}>{notificationCustomAllDayTime || '09:00'}</Text>
                  </Pressable>
                  <Text style={sharedStyles.modalFieldHint}>
                    {getNotificationSummaryLabel({
                      type: 'notification',
                      daysBefore: Math.max(0, Number(notificationCustomAllDayAmount) || 0) * (notificationCustomAllDayUnit === 'week' ? 7 : 1),
                      atTime: notificationCustomAllDayTime || '09:00',
                    })}
                  </Text>
                </>
              ) : (
                <>
                  <Text style={sharedStyles.inputLabel}>{tx('Kaç birim önce', 'How many before')}</Text>
                  <View style={styles.inlineRow}>
                    <AppInput
                      style={[sharedStyles.modalInput, styles.intervalInput]}
                      value={notificationCustomTimedAmount}
                      onChangeText={(value) => setNotificationCustomTimedAmount(value.replace(/[^\d]/g, '').slice(0, 4) || '0')}
                      keyboardType="number-pad"
                    />
                    <View style={[styles.chipWrap, styles.flex1]}>
                      <OptionChip label={tx('Dakika', 'Minute')} active={notificationCustomTimedUnit === 'minute'} onPress={() => setNotificationCustomTimedUnit('minute')} />
                      <OptionChip label={tx('Saat', 'Hour')} active={notificationCustomTimedUnit === 'hour'} onPress={() => setNotificationCustomTimedUnit('hour')} />
                      <OptionChip label={tx('Gün', 'Day')} active={notificationCustomTimedUnit === 'day'} onPress={() => setNotificationCustomTimedUnit('day')} />
                      <OptionChip label={tx('Hafta', 'Week')} active={notificationCustomTimedUnit === 'week'} onPress={() => setNotificationCustomTimedUnit('week')} />
                    </View>
                  </View>
                  <Text style={sharedStyles.modalFieldHint}>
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
            <View style={sharedStyles.modalButtonContainer}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" style={sharedStyles.modalButtonHalf} onPress={resetNotificationCustomState} />
              <AppButton title={tx('Uygula', 'Apply')} style={sharedStyles.modalButtonHalf} onPress={applyNotificationCustomModal} />
            </View>
          </View>
        </View>
      </Modal>

      <DateTimePickerModal
        isVisible={datePickerTarget !== null}
        mode="date"
        date={parseDateInputToPickerDate(datePickerTarget === 'end' ? (tempEventEndDateInput || tempEventDateInput) : tempEventDateInput)}
        locale={locale}
        onConfirm={(date) => {
          const formatted = formatPickerDate(date);
          if (datePickerTarget === 'end') setTempEventEndDateInput(formatted);
          else setTempEventDateInput(formatted);
          setDatePickerTarget(null);
        }}
        onCancel={() => setDatePickerTarget(null)}
      />
      <DateTimePickerModal
        isVisible={timePickerTarget !== null}
        mode="time"
        date={parseTimeInputToPickerDate(timePickerTarget === 'end' ? (tempEventEndTime || tempEventStartTime) : tempEventStartTime)}
        locale={locale}
        is24Hour
        onConfirm={(date) => {
          const formatted = formatPickerTime(date);
          if (timePickerTarget === 'end') {
            setTempEventEndTime(formatted);
          } else {
            setTempEventStartTime(formatted);
            // Keep the end after the start when the start moves past it.
            if (tempEventEndTime && tempEventEndTime < formatted) {
              const [hour, minute] = formatted.split(':').map(Number);
              const nextHour = Math.min(23, hour + 1);
              setTempEventEndTime(nextHour === hour ? '23:59' : `${String(nextHour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
            }
          }
          setTimePickerTarget(null);
        }}
        onCancel={() => setTimePickerTarget(null)}
      />
      <DateTimePickerModal
        isVisible={untilPickerVisible}
        mode="date"
        date={parseDateInputToPickerDate(customRecurrenceUntilInput || tempEventDateInput)}
        locale={locale}
        onConfirm={(date) => {
          setCustomRecurrenceUntilInput(formatPickerDate(date));
          setUntilPickerVisible(false);
        }}
        onCancel={() => setUntilPickerVisible(false)}
      />
      <DateTimePickerModal
        isVisible={allDayTimePickerVisible}
        mode="time"
        date={parseTimeInputToPickerDate(notificationCustomAllDayTime)}
        locale={locale}
        is24Hour
        onConfirm={(date) => {
          setNotificationCustomAllDayTime(formatPickerTime(date));
          setAllDayTimePickerVisible(false);
        }}
        onCancel={() => setAllDayTimePickerVisible(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  screen: {
    flex: 1,
    backgroundColor: takvimColors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: takvimColors.divider,
  },
  headerButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  headerTitleWrap: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    color: takvimColors.textPrimary,
    fontSize: 17,
    fontFamily: uiFonts.bold,
  },
  headerSubtitle: {
    color: takvimColors.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  saveButton: {
    minWidth: 76,
    borderRadius: 999,
  },
  body: {
    padding: 16,
    gap: 14,
  },
  titleInput: {
    fontSize: 20,
    fontFamily: uiFonts.bold,
    paddingVertical: 14,
    backgroundColor: takvimColors.panel,
    borderWidth: 1,
    borderColor: takvimColors.panelBorder,
  },
  collectionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  collectionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: takvimColors.chip,
  },
  collectionDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  collectionText: {
    color: takvimColors.chipText,
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  card: {
    borderRadius: 14,
    backgroundColor: takvimColors.panel,
    borderWidth: 1,
    borderColor: takvimColors.panelBorder,
    paddingHorizontal: 12,
  },
  cardDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: takvimColors.panelBorder,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
  },
  switchLabel: {
    flex: 1,
    color: takvimColors.textPrimary,
    fontSize: 15,
    fontFamily: uiFonts.semibold,
  },
  fieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  fieldRowPress: {
    flex: 1,
    minHeight: 52,
    justifyContent: 'center',
    paddingVertical: 6,
  },
  fieldLabel: {
    color: takvimColors.textMuted,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  fieldValue: {
    color: takvimColors.textPrimary,
    fontSize: 15,
    fontFamily: uiFonts.semibold,
    marginTop: 2,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  timeRowDivider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: takvimColors.panelBorder,
    marginHorizontal: 12,
  },
  clearButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: {
    color: takvimColors.textMuted,
    fontSize: 12,
    lineHeight: 17,
    paddingBottom: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
  },
  sectionHeaderText: {
    flex: 1,
  },
  sectionTitle: {
    color: takvimColors.textPrimary,
    fontSize: 15,
    fontFamily: uiFonts.bold,
  },
  sectionSummary: {
    color: takvimColors.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  sectionBody: {
    paddingBottom: 12,
    gap: 10,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: takvimColors.chipBorder,
    backgroundColor: takvimColors.chip,
  },
  chipActive: {
    borderColor: takvimColors.chipActiveBorder,
    backgroundColor: takvimColors.chipActive,
  },
  chipText: {
    color: takvimColors.chipText,
    fontSize: 13,
    fontFamily: uiFonts.semibold,
  },
  chipTextActive: {
    color: takvimColors.chipActiveText,
  },
  reminderCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: takvimColors.chipBorder,
    backgroundColor: takvimColors.surface,
    padding: 10,
    gap: 8,
  },
  reminderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  reminderTitle: {
    flex: 1,
    color: takvimColors.textPrimary,
    fontSize: 14,
    fontFamily: uiFonts.bold,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    alignSelf: 'flex-start',
  },
  addRowText: {
    color: takvimColors.accent,
    fontSize: 14,
    fontFamily: uiFonts.bold,
  },
  descriptionInput: {
    minHeight: 96,
    paddingTop: 12,
    backgroundColor: takvimColors.panel,
    borderWidth: 1,
    borderColor: takvimColors.panelBorder,
  },
  deleteButton: {
    marginTop: 4,
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  intervalInput: {
    width: 72,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  disabled: {
    opacity: 0.45,
  },
});
