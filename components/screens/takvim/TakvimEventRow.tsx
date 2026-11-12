import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppIconButton } from '@/components/ui/AppIconButton';
import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';
import { formatShortCalendarDate } from '@/utils/calendar/dateUtils';
import type { CalendarCollectionId, CustomEvent, EventNotification, EventReminder, FixedAnnualEvent } from '@/utils/calendar/types';
import type { DisplayEvent, RecurringSeriesActionMode } from '@/components/screens/takvim/TakvimScreenModel';
import { takvimColors } from './takvimTheme';

type TakvimEventRowProps = {
  item: DisplayEvent;
  selectedDate: string | null;
  language: 'tr' | 'en';
  tx: (tr: string, en: string) => string;
  getUpcomingSourceLabel: (source: 'custom' | 'fixed' | 'official') => string;
  getCollectionColor: (collectionId?: CalendarCollectionId) => string;
  getCollectionLabel: (collectionId?: CalendarCollectionId) => string;
  getFixedEventDisplayTitle: (title: string, type?: 'birthday' | 'myBirthday' | 'other') => string;
  getFixedEventTypeLabel: (type?: 'birthday' | 'myBirthday' | 'other') => string;
  formatNotificationSummary: (notifications?: EventNotification[]) => string;
  formatReminderSummary: (reminders?: EventReminder[]) => string;
  openRecurringSeriesAction: (mode: RecurringSeriesActionMode, eventId: string, occurrenceDate: string) => void;
  handleStartEditCustomEvent: (event: CustomEvent) => void;
  handleDeleteEventManaged: (eventId: string) => void;
  handleEditFixedAnnualEvent: (event: FixedAnnualEvent) => void;
  handleDeleteFixedAnnualEventManaged: (eventId: string) => void;
};

export const getDisplayEventColor = (item: DisplayEvent, getCollectionColor: (collectionId?: CalendarCollectionId) => string) => {
  if (item.type === 'custom') return getCollectionColor(item.collectionId);
  if (item.type === 'fixedAnnual') return takvimColors.fixed;
  if (item.type === 'builtInSpecial') return item.source === 'Hafta' ? takvimColors.specialWeek : takvimColors.specialDay;
  return takvimColors.holiday;
};

export const TakvimEventRow = React.memo(function TakvimEventRow({
  item,
  selectedDate,
  language,
  tx,
  getUpcomingSourceLabel,
  getCollectionColor,
  getCollectionLabel,
  getFixedEventDisplayTitle,
  getFixedEventTypeLabel,
  formatNotificationSummary,
  formatReminderSummary,
  openRecurringSeriesAction,
  handleStartEditCustomEvent,
  handleDeleteEventManaged,
  handleEditFixedAnnualEvent,
  handleDeleteFixedAnnualEventManaged,
}: TakvimEventRowProps) {
  const isEditableCustom = item.type === 'custom' && !item.isImportant;
  const isEditableFixed = item.type === 'fixedAnnual';
  const isRecurring = Boolean(item.recurrence?.json);
  const handleEdit = () => {
    if (isEditableCustom) {
      if (isRecurring) {
        openRecurringSeriesAction('edit', item.id, selectedDate || item.date);
        return;
      }
      handleStartEditCustomEvent(item as CustomEvent);
      return;
    }
    if (isEditableFixed) {
      handleEditFixedAnnualEvent({
        id: item.id,
        title: item.title,
        month: item.originalMonth || item.date.slice(5, 7),
        day: item.originalDay || item.date.slice(8, 10),
        type: item.annualType || 'other',
      });
    }
  };
  const canEdit = isEditableCustom || isEditableFixed;
  const displayTitle = item.type === 'fixedAnnual' ? getFixedEventDisplayTitle(item.title, item.annualType) : item.title;
  const accentColor = getDisplayEventColor(item, getCollectionColor);

  const timeLabel = item.type === 'custom'
    ? (item.allDay || !item.time
      ? tx('Tüm gün', 'All day')
      : `${item.time}${item.endTime ? ` – ${item.endTime}` : ''}`)
    : tx('Tüm gün', 'All day');

  const metaParts: string[] = [];
  if (item.type === 'custom') {
    metaParts.push(getCollectionLabel(item.collectionId));
    if (item.endDate && item.endDate > item.date) {
      metaParts.push(`${formatShortCalendarDate(item.date, language)} – ${formatShortCalendarDate(item.endDate, language)}`);
    }
    if (item.recurrence?.label) metaParts.push(item.recurrence.label);
    if (item.notifications?.length) metaParts.push(formatNotificationSummary(item.notifications));
    else if (!Array.isArray(item.notifications) && item.reminders?.length) metaParts.push(formatReminderSummary(item.reminders));
  } else if (item.type === 'fixedAnnual') {
    metaParts.push(getFixedEventTypeLabel(item.annualType));
  } else if (item.type === 'builtInSpecial') {
    metaParts.push(String(item.source || tx('Özel Gün', 'Special Day')));
  } else {
    metaParts.push(getUpcomingSourceLabel('official'));
  }

  return (
    <View style={styles.row}>
      <Pressable
        style={({ pressed }) => [styles.content, canEdit && pressed ? styles.pressed : null]}
        onPress={canEdit ? handleEdit : undefined}
        disabled={!canEdit}
        accessibilityRole={canEdit ? 'button' : 'text'}
        accessibilityLabel={`${displayTitle}, ${timeLabel}${metaParts.length ? `, ${metaParts.join(', ')}` : ''}`}
        accessibilityHint={canEdit ? tx('Düzenlemek için dokun', 'Tap to edit') : undefined}
      >
        <View style={[styles.colorBar, { backgroundColor: accentColor }]} />
        <View style={styles.textWrap}>
          <View style={styles.titleRow}>
            <Text style={styles.title} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{displayTitle}</Text>
            {isRecurring ? <Ionicons name="repeat" size={14} color={takvimColors.textMuted} accessibilityLabel={tx('Tekrarlanan', 'Recurring')} /> : null}
            {item.type === 'custom' && item.notifications?.length ? (
              <Ionicons name="notifications-outline" size={14} color={takvimColors.textMuted} accessibilityLabel={tx('Hatırlatıcı var', 'Has reminder')} />
            ) : null}
          </View>
          <Text style={styles.time} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{timeLabel}</Text>
          {item.type === 'custom' && item.description ? (
            <Text style={styles.description} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{item.description}</Text>
          ) : null}
          {metaParts.length ? (
            <Text style={styles.meta} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{metaParts.join(' • ')}</Text>
          ) : null}
        </View>
      </Pressable>
      {canEdit ? (
        <AppIconButton
          onPress={() => {
            if (isEditableFixed) {
              handleDeleteFixedAnnualEventManaged(item.id);
              return;
            }
            if (isRecurring) {
              openRecurringSeriesAction('delete', item.id, selectedDate || item.date);
              return;
            }
            handleDeleteEventManaged(item.id);
          }}
          accessibilityLabel={isEditableFixed ? tx('Sabit tarihi sil', 'Delete fixed date') : tx('Etkinliği sil', 'Delete event')}
          icon={<Ionicons name="trash-outline" size={19} color={uiColors.danger} />}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    marginBottom: 8,
    paddingRight: 4,
    borderRadius: 14,
    backgroundColor: takvimColors.row,
    borderWidth: 1,
    borderColor: takvimColors.rowBorder,
    overflow: 'hidden',
  },
  content: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: 60,
  },
  pressed: {
    opacity: 0.7,
  },
  colorBar: {
    width: 4,
  },
  textWrap: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    flexShrink: 1,
    color: takvimColors.textPrimary,
    fontSize: 15,
    fontFamily: uiFonts.bold,
  },
  time: {
    color: takvimColors.accent,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  description: {
    color: takvimColors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  meta: {
    color: takvimColors.textMuted,
    fontSize: 12,
    lineHeight: 16,
  },
});
