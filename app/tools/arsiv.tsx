import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { uiColors, uiRadius } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import {
  COUNTDOWNS_ARRAY_KEY,
  CUSTOM_EVENTS_KEY,
  KITAPLIK_BOOKS_KEY,
  SINEMA_LIST_KEY,
  WEEKLY_CHECKLIST_KEY,
  buildDynamicArchiveItems,
  getArchiveReasonLabel,
  getArchiveSourceLabel,
  loadArchiveItems,
  saveArchiveItems,
  type ArchiveItem,
  type ArchiveReason,
  type ArchiveSource,
} from '@/utils/archive';
import { getStorageJson, setStorageJson } from '@/utils/storage';

const GOAL_KEY = '@HomeScreen:goal';
const FIXED_ANNUAL_EVENTS_KEY = '@TakvimScreen:fixedAnnualEvents';

const SOURCE_FILTERS: Array<'all' | ArchiveSource> = ['all', 'goal', 'checklist', 'countdown', 'calendar', 'note', 'book', 'cinema'];
const REASON_FILTERS: Array<'all' | ArchiveReason> = ['all', 'deleted', 'completed', 'expired', 'past', 'trash'];

const getArchiveSignature = (item: Pick<ArchiveItem, 'source' | 'originalId'>) => `${item.source}:${item.originalId}`;

const isRecordWithId = (value: unknown): value is { id?: string } =>
  typeof value === 'object' && value !== null;

const isFixedAnnualPayload = (value: unknown): value is { id?: string; month: string; day: string } =>
  typeof value === 'object' &&
  value !== null &&
  'month' in value &&
  'day' in value &&
  !('date' in value);

export default function ArsivScreen() {
  const { tx } = useLanguage();
  const [sourceFilter, setSourceFilter] = useState<'all' | ArchiveSource>('all');
  const [reasonFilter, setReasonFilter] = useState<'all' | ArchiveReason>('all');
  const [storedItems, setStoredItems] = useState<ArchiveItem[]>([]);
  const [dynamicItems, setDynamicItems] = useState<ArchiveItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async () => {
    setRefreshing(true);
    try {
      const [stored, dynamic] = await Promise.all([loadArchiveItems(), buildDynamicArchiveItems()]);
      setStoredItems(stored);
      setDynamicItems(dynamic);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const storedItemIds = useMemo(() => new Set(storedItems.map((item) => item.id)), [storedItems]);
  const storedItemSignatures = useMemo(
    () => new Set(storedItems.map((item) => getArchiveSignature(item))),
    [storedItems],
  );

  const items = useMemo(() => {
    const combined = [
      ...storedItems,
      ...dynamicItems.filter((item) => !storedItemSignatures.has(getArchiveSignature(item))),
    ];
    const unique = Array.from(new Map(combined.map((item) => [item.id, item])).values());
    return unique
      .filter((item) => (sourceFilter === 'all' ? true : item.source === sourceFilter))
      .filter((item) => (reasonFilter === 'all' ? true : item.reason === reasonFilter))
      .sort((a, b) => b.archivedAt - a.archivedAt);
  }, [dynamicItems, reasonFilter, sourceFilter, storedItemSignatures, storedItems]);

  const removeStoredArchiveItem = useCallback(
    async (archiveItemId: string) => {
      const nextItems = storedItems.filter((item) => item.id !== archiveItemId);
      setStoredItems(nextItems);
      await saveArchiveItems(nextItems);
      await loadData();
    },
    [loadData, storedItems],
  );

  const restoreArchiveItem = useCallback(
    async (item: ArchiveItem) => {
      if (item.source === 'note' || !item.payload) return;

      const restoreIntoKey = async (key: string) => {
        const existingItems = await getStorageJson<unknown[]>(key as never, []);
        const alreadyExists = existingItems.some((entry) => isRecordWithId(entry) && entry.id === item.originalId);
        if (!alreadyExists) {
          await setStorageJson(key as never, [item.payload, ...existingItems]);
        }
      };

      if (item.source === 'goal') await restoreIntoKey(GOAL_KEY);
      if (item.source === 'checklist') await restoreIntoKey(WEEKLY_CHECKLIST_KEY);
      if (item.source === 'countdown') await restoreIntoKey(COUNTDOWNS_ARRAY_KEY);
      if (item.source === 'calendar') {
        await restoreIntoKey(isFixedAnnualPayload(item.payload) ? FIXED_ANNUAL_EVENTS_KEY : CUSTOM_EVENTS_KEY);
      }
      if (item.source === 'book') await restoreIntoKey(KITAPLIK_BOOKS_KEY);
      if (item.source === 'cinema') await restoreIntoKey(SINEMA_LIST_KEY);

      await removeStoredArchiveItem(item.id);
    },
    [removeStoredArchiveItem],
  );

  const confirmPermanentDelete = useCallback(
    (item: ArchiveItem) => {
      Alert.alert(
        tx('Kalıcı sil', 'Delete permanently'),
        tx('Bu arşiv kaydını kalıcı olarak silmek istiyor musun?', 'Do you want to permanently delete this archive record?'),
        [
          { text: tx('İptal', 'Cancel'), style: 'cancel' },
          {
            text: tx('Kalıcı Sil', 'Delete Permanently'),
            style: 'destructive',
            onPress: () => {
              void removeStoredArchiveItem(item.id);
            },
          },
        ],
      );
    },
    [removeStoredArchiveItem, tx],
  );

  return (
    <AppScreen>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadData()} tintColor={uiColors.primary} />}
        ListHeaderComponent={(
          <View>
            <AppHeader title={tx('Arşiv', 'Archive')} icon="archive-outline" subtitle={tx('Silinenleri, tamamlananları ve geçmiş kayıtları burada gör.', 'See deleted, completed and past records here.')} />
            <AppCard style={styles.summaryCard}>
              <Text style={styles.summaryLabel}>{tx('Toplam kayıt', 'Total entries')}</Text>
              <Text style={styles.summaryValue}>{items.length}</Text>
            </AppCard>
            <AppCard style={styles.filterCard}>
              <Text style={styles.filterTitle}>{tx('Kaynak', 'Source')}</Text>
              <View style={styles.chipsWrap}>
                {SOURCE_FILTERS.map((filter) => (
                  <TouchableOpacity key={filter} style={[styles.chip, sourceFilter === filter ? styles.chipActive : null]} onPress={() => setSourceFilter(filter)}>
                    <Text style={[styles.chipText, sourceFilter === filter ? styles.chipTextActive : null]}>
                      {filter === 'all' ? tx('Tümü', 'All') : getArchiveSourceLabel(filter)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.filterTitle}>{tx('Durum', 'Status')}</Text>
              <View style={styles.chipsWrap}>
                {REASON_FILTERS.map((filter) => (
                  <TouchableOpacity key={filter} style={[styles.chip, reasonFilter === filter ? styles.chipActive : null]} onPress={() => setReasonFilter(filter)}>
                    <Text style={[styles.chipText, reasonFilter === filter ? styles.chipTextActive : null]}>
                      {filter === 'all' ? tx('Tümü', 'All') : getArchiveReasonLabel(filter)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </AppCard>
          </View>
        )}
        renderItem={({ item }) => {
          const isStoredItem = storedItemIds.has(item.id);
          return (
            <AppCard style={styles.itemCard}>
              <View style={styles.itemTop}>
                <Text style={styles.itemTitle}>{item.title}</Text>
                <View style={styles.badges}>
                  <View style={styles.badge}><Text style={styles.badgeText}>{getArchiveSourceLabel(item.source)}</Text></View>
                  <View style={styles.badge}><Text style={styles.badgeText}>{getArchiveReasonLabel(item.reason)}</Text></View>
                </View>
              </View>
              {item.description ? <Text style={styles.itemDescription} numberOfLines={2}>{item.description}</Text> : null}
              <Text style={styles.itemMeta}>
                {new Date(item.archivedAt).toLocaleString('tr-TR')}
                {item.date ? ` • ${item.date}${item.endDate && item.endDate !== item.date ? ` - ${item.endDate}` : ''}` : ''}
                {item.time ? ` • ${item.time}${item.endTime ? ` - ${item.endTime}` : ''}` : ''}
              </Text>
              {isStoredItem ? (
                <View style={styles.actionRow}>
                  {item.source !== 'note' ? (
                    <TouchableOpacity style={styles.restoreButton} onPress={() => void restoreArchiveItem(item)}>
                      <Text style={styles.restoreButtonText}>{tx('Geri Yükle', 'Restore')}</Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity style={styles.deleteButton} onPress={() => confirmPermanentDelete(item)}>
                    <Text style={styles.deleteButtonText}>{tx('Kalıcı Sil', 'Delete Permanently')}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </AppCard>
          );
        }}
        ListEmptyComponent={<Text style={styles.emptyText}>{tx('Arşivde gösterilecek kayıt yok.', 'There are no archive entries to show.')}</Text>}
        contentContainerStyle={styles.content}
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: 28,
  },
  summaryCard: {
    marginBottom: 14,
  },
  summaryLabel: {
    color: uiColors.textSecondary,
    fontSize: 13,
  },
  summaryValue: {
    color: uiColors.textPrimary,
    fontSize: 30,
    fontWeight: '800',
    marginTop: 6,
  },
  filterCard: {
    marginBottom: 14,
  },
  filterTitle: {
    color: uiColors.textSecondary,
    fontSize: 13,
    marginBottom: 10,
    marginTop: 4,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  chip: {
    borderWidth: 1,
    borderColor: uiColors.border,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: uiColors.surfaceSecondary,
  },
  chipActive: {
    backgroundColor: uiColors.primary,
    borderColor: uiColors.primary,
  },
  chipText: {
    color: uiColors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: '#FFFFFF',
  },
  itemCard: {
    marginBottom: 12,
  },
  itemTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    alignItems: 'flex-start',
  },
  itemTitle: {
    flex: 1,
    color: uiColors.textPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    justifyContent: 'flex-end',
  },
  badge: {
    backgroundColor: uiColors.surfaceSecondary,
    borderRadius: uiRadius.sm,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  badgeText: {
    color: uiColors.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  itemDescription: {
    color: uiColors.textSecondary,
    marginTop: 8,
    fontSize: 13,
    lineHeight: 18,
  },
  itemMeta: {
    color: uiColors.textMuted,
    marginTop: 8,
    fontSize: 12,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    flexWrap: 'wrap',
  },
  restoreButton: {
    backgroundColor: uiColors.primary,
    borderRadius: uiRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  restoreButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  deleteButton: {
    backgroundColor: '#3A1F23',
    borderRadius: uiRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#A43D4E',
  },
  deleteButtonText: {
    color: '#F6A6B2',
    fontSize: 12,
    fontWeight: '700',
  },
  emptyText: {
    color: uiColors.textSecondary,
    textAlign: 'center',
    marginTop: 18,
    fontSize: 14,
  },
});
