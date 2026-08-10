import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Text, View } from 'react-native';

import { AppIconButton } from '@/components/ui/AppIconButton';
import { formatShortCalendarDate } from '@/utils/calendar/dateUtils';
import type { CalendarCollectionId, CustomEvent, EventNotification, EventReminder, FixedAnnualEvent } from '@/utils/calendar/types';
import type { DisplayEvent, RecurringSeriesActionMode } from '@/components/screens/takvim/TakvimScreenModel';
import { styles } from './TakvimScreenStyles';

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
  return (
    <View style={styles.eventItem}>
      <View style={styles.eventItemContent}>
        <View style={styles.eventItemHeaderRow}>
          {item.type !== 'custom' ? (
            <View style={[
              styles.eventSourceChip,
              item.type === 'fixedAnnual' ? styles.eventSourceChipFixed : styles.eventSourceChipOfficial,
            ]}>
              <Text style={styles.eventSourceChipText}>
                {item.type === 'fixedAnnual' ? getUpcomingSourceLabel('fixed') : getUpcomingSourceLabel('official')}
              </Text>
            </View>
          ) : null}
          {item.type === 'custom' ? (
            <View style={[styles.collectionChip, { borderColor: getCollectionColor(item.collectionId) }]}>
              <View style={[styles.collectionChipDot, { backgroundColor: getCollectionColor(item.collectionId) }]} />
              <Text style={[styles.collectionChipText, { color: getCollectionColor(item.collectionId) }]}>
                {getCollectionLabel(item.collectionId)}
              </Text>
            </View>
          ) : null}
          <View style={styles.eventTimeChip}>
            <Text style={styles.eventTimeChipText}>
              {item.allDay ? tx('Tüm gün', 'All day') : (item.time || tx('Saat yok', 'No time'))}
            </Text>
          </View>
        </View>
        <Text style={styles.eventItemText}>
          {item.type === 'custom'
            ? `${item.title}${!item.allDay && item.endTime ? ` (${item.time || tx('Saat yok', 'No time')} - ${item.endTime})` : ''}`
            : item.type === 'fixedAnnual'
              ? getFixedEventDisplayTitle(item.title, item.annualType)
              : item.title}
        </Text>
        {item.type === 'custom' && item.description ? <Text style={styles.eventItemMeta}>{item.description}</Text> : null}
        <Text style={styles.eventItemMeta}>
          {item.type === 'custom'
            ? [
              item.allDay && item.endDate ? `${tx('Tarih', 'Date')}: ${formatShortCalendarDate(item.date, language)} - ${formatShortCalendarDate(item.endDate, language)}` : '',
              `${tx('Kategori', 'Collection')}: ${getCollectionLabel(item.collectionId)}`,
              item.recurrence?.label ? `${tx('Yineleme', 'Recurrence')}: ${item.recurrence.label}` : '',
              item.notifications?.length
                ? `${tx('Hatırlatma', 'Reminder')}: ${formatNotificationSummary(item.notifications)}`
                : item.reminders?.length
                  ? `${tx('Hatırlatma', 'Reminder')}: ${formatReminderSummary(item.reminders)}`
                  : '',
            ].filter(Boolean).join(' • ') || tx('Kişisel etkinlik', 'Personal event')
            : item.type === 'fixedAnnual'
              ? getFixedEventTypeLabel(item.annualType)
              : item.type === 'builtInSpecial'
                ? String(item.source || tx('Özel Gün', 'Special Day'))
                : tx('Resmi / Google', 'Official / Google')}
        </Text>
      </View>
      <View style={styles.eventItemActions}>
        {item.type === 'custom' && !item.isImportant ? (
          <>
            <AppIconButton
              onPress={() => {
                if (item.recurrence?.json) {
                  openRecurringSeriesAction('edit', item.id, selectedDate || item.date);
                  return;
                }
                handleStartEditCustomEvent(item as CustomEvent);
              }}
              icon={<Ionicons name="pencil-outline" size={20} color="#007AFF" />}
            />
            <AppIconButton
              onPress={() => {
                if (item.recurrence?.json) {
                  openRecurringSeriesAction('delete', item.id, selectedDate || item.date);
                  return;
                }
                handleDeleteEventManaged(item.id);
              }}
              icon={<Ionicons name="trash-outline" size={20} color="#ff3b30" />}
            />
          </>
        ) : null}
        {item.type === 'fixedAnnual' ? (
          <>
            <AppIconButton
              onPress={() => handleEditFixedAnnualEvent({
                id: item.id,
                title: item.title,
                month: item.originalMonth || item.date.slice(5, 7),
                day: item.originalDay || item.date.slice(8, 10),
                type: item.annualType || 'other',
              })}
              icon={<Ionicons name="pencil-outline" size={20} color="#007AFF" />}
            />
            <AppIconButton
              onPress={() => handleDeleteFixedAnnualEventManaged(item.id)}
              icon={<Ionicons name="trash-outline" size={20} color="#ff3b30" />}
            />
          </>
        ) : null}
      </View>
    </View>
  );
});
