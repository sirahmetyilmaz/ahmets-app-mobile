import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { styles } from '@/components/screens/home/HomeScreenStyles';
import { HText } from '@/components/screens/home/HomeText';
import { homeColors } from '@/components/screens/home/homeTheme';
import {
  UPCOMING_FILTER_ORDER,
  formatEventDateLabel,
  getUpcomingCollectionColors,
  getUpcomingCollectionLabel,
  getUpcomingFilterLabel,
  getUpcomingSourceLabel,
  getUpcomingWindowLabel,
  type UpcomingEventFilter,
  type UpcomingMonthlyEvent,
} from '@/components/screens/home/HomeScreenModel';
import { AppCard } from '@/components/ui/AppCard';

type TranslateFn = (tr: string, en: string) => string;

type Props = {
  events: UpcomingMonthlyEvent[];
  todayDateKey: string;
  language: 'tr' | 'en';
  tx: TranslateFn;
  onOpenDate: (date: string) => void;
};

const getSourceBadgeStyle = (source: string) => {
  if (source === 'Google') return styles.sourceGoogle;
  if (source === 'Özel Gün') return styles.sourceSpecialDay;
  if (source === 'Hafta') return styles.sourceSpecialWeek;
  return styles.sourcePersonal;
};

const UpcomingEventCard = React.memo(function UpcomingEventCard({
  event,
  todayDateKey,
  language,
  tx,
  onOpenDate,
}: {
  event: UpcomingMonthlyEvent;
  todayDateKey: string;
  language: 'tr' | 'en';
  tx: TranslateFn;
  onOpenDate: (date: string) => void;
}) {
  const dateLabel = formatEventDateLabel(event.date, language, event.endDate);
  const collectionColors = event.collectionId ? getUpcomingCollectionColors(event.collectionId) : null;
  return (
    <Pressable
      style={({ pressed }) => [styles.upcomingCard, pressed ? styles.pressed : null]}
      onPress={() => onOpenDate(event.date)}
      accessibilityRole="button"
      accessibilityLabel={`${dateLabel}, ${event.title}`}
      accessibilityHint={tx('Takvimde bu günü açar', 'Opens this day in the calendar')}
    >
      <View style={styles.upcomingCardTop}>
        <HText style={styles.upcomingDate} numberOfLines={1}>{dateLabel}</HText>
        <HText style={styles.upcomingWindow} numberOfLines={1}>{getUpcomingWindowLabel(todayDateKey, event.date, language)}</HText>
      </View>
      <HText style={styles.upcomingTitle} numberOfLines={2}>{event.title}</HText>
      <View style={styles.upcomingFooter}>
        {event.collectionId && collectionColors ? (
          <HText
            style={[styles.badge, { backgroundColor: collectionColors.backgroundColor, color: collectionColors.textColor }]}
            numberOfLines={1}
          >
            {getUpcomingCollectionLabel(event.collectionId, language)}
          </HText>
        ) : (
          <HText style={[styles.badge, getSourceBadgeStyle(event.source)]} numberOfLines={1}>
            {getUpcomingSourceLabel(event.source, language)}
          </HText>
        )}
        {event.recurring ? (
          <Ionicons name="repeat" size={14} color={homeColors.textMuted} accessibilityLabel={tx('Yinelenen', 'Recurring')} />
        ) : null}
      </View>
    </Pressable>
  );
});

function UpcomingEventsComponent({ events, todayDateKey, language, tx, onOpenDate }: Props) {
  const [activeFilter, setActiveFilter] = useState<UpcomingEventFilter>('Hepsi');

  const availableFilters = useMemo<UpcomingEventFilter[]>(() => {
    const available = new Set<UpcomingEventFilter>(['Hepsi']);
    events.forEach((event) => available.add(event.source));
    return UPCOMING_FILTER_ORDER.filter((filter) => available.has(filter));
  }, [events]);

  useEffect(() => {
    if (activeFilter !== 'Hepsi' && !availableFilters.includes(activeFilter)) setActiveFilter('Hepsi');
  }, [activeFilter, availableFilters]);

  const filteredEvents = useMemo(
    () => (activeFilter === 'Hepsi' ? events : events.filter((event) => event.source === activeFilter)),
    [activeFilter, events],
  );

  return (
    <AppCard style={styles.card}>
      <HText style={styles.sectionTitle} accessibilityRole="header">{tx('Önümüzdeki 30 Gün', 'Next 30 Days')}</HText>
      {availableFilters.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipScrollRow} style={styles.chipScroll}>
          {availableFilters.map((filter) => {
            const isActive = activeFilter === filter;
            const label = getUpcomingFilterLabel(filter, language);
            return (
              <Pressable
                key={filter}
                onPress={() => setActiveFilter(filter)}
                style={({ pressed }) => [[styles.chip, isActive ? styles.chipActive : null], pressed ? { opacity: 0.7 } : null]}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected: isActive }}
              >
                <HText style={[styles.chipText, isActive ? styles.chipTextActive : null]}>{label}</HText>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {events.length === 0 ? (
        <HText style={styles.emptyText}>{tx('Önümüzdeki 30 gün için etkinlik görünmüyor.', 'No events in the next 30 days.')}</HText>
      ) : filteredEvents.length === 0 ? (
        <HText style={styles.emptyText}>{tx('Bu etikette gösterilecek etkinlik yok.', 'There are no events for this filter.')}</HText>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.upcomingScrollContent}>
          {filteredEvents.map((event) => (
            <UpcomingEventCard
              key={event.id}
              event={event}
              todayDateKey={todayDateKey}
              language={language}
              tx={tx}
              onOpenDate={onOpenDate}
            />
          ))}
        </ScrollView>
      )}
    </AppCard>
  );
}

export const UpcomingEvents = React.memo(UpcomingEventsComponent);
