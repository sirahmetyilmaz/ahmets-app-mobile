import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, RefreshControl, SectionList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { NoteActionsMenu, type NoteMenuItem } from '@/components/screens/notes/NoteActionsMenu';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import {
  ARCHIVE_AUTO_CLEANUP_OPTIONS,
  ARCHIVE_ITEMS_KEY,
  ARCHIVE_SOURCE_ROUTES,
  COUNTDOWNS_ARRAY_KEY,
  CUSTOM_EVENTS_KEY,
  KITAPLIK_BOOKS_KEY,
  NOTES_TRASH_KEY,
  SINEMA_LIST_KEY,
  WEEKLY_CHECKLIST_KEY,
  buildDynamicArchiveItems,
  getArchiveReasonLabel,
  getArchiveSourceLabel,
  loadArchiveItems,
  pruneStoredArchiveItems,
  markArchiveAutoCleanupRun,
  readArchiveAutoCleanupDays,
  reinsertStoredArchiveItems,
  removeStoredArchiveItems,
  shouldRunArchiveAutoCleanup,
  writeArchiveAutoCleanupDays,
  type ArchiveAutoCleanupDays,
  type ArchiveItem,
  type ArchiveReason,
  type ArchiveSource,
} from '@/utils/archive';
import { haptic } from '@/utils/haptics';
import {
  NOTES_ARRAY_KEY,
  isNotesListWritable,
  loadNotes,
  normalizeNote,
  notifyNotesChanged,
  restoreNoteFromTrash,
  saveNotes,
  type DeletedNoteItem,
  type NoteItem,
} from '@/utils/notesStorage';
import { getStorageItem, notifyCloudDataUpdated, setStorageJson } from '@/utils/storage';

const GOAL_KEY = '@HomeScreen:goal';
const FIXED_ANNUAL_EVENTS_KEY = '@TakvimScreen:fixedAnnualEvents';

const SOURCE_FILTERS: ('all' | ArchiveSource)[] = ['all', 'goal', 'checklist', 'countdown', 'calendar', 'note', 'book', 'cinema'];
const REASON_FILTERS: ('all' | ArchiveReason)[] = ['all', 'deleted', 'completed', 'expired', 'past', 'trash'];
const RELOAD_KEYS = [ARCHIVE_ITEMS_KEY, WEEKLY_CHECKLIST_KEY, COUNTDOWNS_ARRAY_KEY, CUSTOM_EVENTS_KEY, FIXED_ANNUAL_EVENTS_KEY, NOTES_TRASH_KEY, KITAPLIK_BOOKS_KEY, SINEMA_LIST_KEY, GOAL_KEY];

const getArchiveSignature = (item: Pick<ArchiveItem, 'source' | 'originalId'>) => `${item.source}:${item.originalId}`;

/**
 * Turkish-insensitive search key: tr lowercase (İ→i, I→ı), then ı/ş/ğ/ü/ö/ç and other accents folded,
 * so "isik" finds "Işık" and "İSTANBUL" finds "istanbul".
 */
const TR_FOLD: Record<string, string> = { ı: 'i', ş: 's', ğ: 'g', ü: 'u', ö: 'o', ç: 'c', â: 'a', î: 'i', û: 'u' };
const foldSearchText = (value: string) =>
  value
    .toLocaleLowerCase('tr-TR')
    .replace(/[ışğüöçâîû]/g, (char) => TR_FOLD[char] || char)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ');

const isRecordWithId = (value: unknown): value is { id?: string } =>
  typeof value === 'object' && value !== null;

const isFixedAnnualPayload = (value: unknown): value is { id?: string; month: string; day: string } =>
  typeof value === 'object' &&
  value !== null &&
  'month' in value &&
  'day' in value &&
  !('date' in value);

const isDeletedNotePayload = (value: unknown): value is DeletedNoteItem =>
  typeof value === 'object' && value !== null && 'note' in value && typeof (value as DeletedNoteItem).note === 'object' && (value as DeletedNoteItem).note !== null;

const isNotePayload = (value: unknown): value is NoteItem =>
  typeof value === 'object' && value !== null && 'content' in value && typeof (value as NoteItem).content === 'string';

const canRestore = (item: ArchiveItem, isStored: boolean) => {
  if (!item.payload) return false;
  if (item.source === 'note') return isDeletedNotePayload(item.payload) || (isStored && isNotePayload(item.payload));
  return isStored;
};

const monthKey = (timestamp: number) => {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? 'none' : `${date.getFullYear()}-${date.getMonth()}`;
};

export default function ArsivScreen() {
  const { tx, language } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const router = useRouter();
  const dateLocale = language === 'en' ? 'en-US' : 'tr-TR';
  const sourceLabel = useCallback(
    (source: ArchiveSource) => {
      if (language !== 'en') return getArchiveSourceLabel(source);
      const labels: Record<ArchiveSource, string> = {
        goal: 'Goal',
        checklist: 'Checklist',
        countdown: 'Countdown',
        calendar: 'Calendar',
        note: 'Note',
        book: 'Library',
        cinema: 'Cinema',
      };
      return labels[source] ?? getArchiveSourceLabel(source);
    },
    [language],
  );
  const reasonLabel = useCallback(
    (reason: ArchiveReason) => {
      if (language !== 'en') return getArchiveReasonLabel(reason);
      const labels: Record<ArchiveReason, string> = {
        deleted: 'Deleted',
        completed: 'Completed',
        expired: 'Expired',
        past: 'Past',
        trash: 'Trash',
      };
      return labels[reason] ?? getArchiveReasonLabel(reason);
    },
    [language],
  );
  const [sourceFilter, setSourceFilter] = useState<'all' | ArchiveSource>('all');
  const [reasonFilter, setReasonFilter] = useState<'all' | ArchiveReason>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [storedItems, setStoredItems] = useState<ArchiveItem[]>([]);
  const [dynamicItems, setDynamicItems] = useState<ArchiveItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [autoCleanupDays, setAutoCleanupDays] = useState<ArchiveAutoCleanupDays>(0);
  const [cleanupMenuVisible, setCleanupMenuVisible] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadData = useCallback(async (options?: { showSpinner?: boolean }) => {
    if (options?.showSpinner) setRefreshing(true);
    try {
      const [stored, dynamic] = await Promise.all([loadArchiveItems(), buildDynamicArchiveItems()]);
      if (!mountedRef.current) return;
      setStoredItems(Array.isArray(stored) ? stored : []);
      setDynamicItems(dynamic);
    } catch (error) {
      console.error('Arşiv yüklenemedi:', error);
    } finally {
      if (mountedRef.current) setRefreshing(false);
    }
  }, []);

  const undoRemoval = useCallback(async (items: ArchiveItem[]) => {
    await reinsertStoredArchiveItems(items);
    await loadData();
    showSnackbar({ message: tx(`${items.length} kayıt geri getirildi.`, `${items.length} entries brought back.`), tone: 'success' });
  }, [loadData, showSnackbar, tx]);

  // First load + auto-cleanup (device setting; only stored entries, dynamic ones mirror live data).
  useEffect(() => {
    void (async () => {
      const days = await readArchiveAutoCleanupDays();
      if (!mountedRef.current) return;
      setAutoCleanupDays(days);
      // The setting is per device but the archive is synced: prune at most once a day, never on every visit.
      let removed: ArchiveItem[] = [];
      if (days && (await shouldRunArchiveAutoCleanup())) {
        removed = await pruneStoredArchiveItems(days);
        await markArchiveAutoCleanupRun();
      }
      await loadData();
      if (removed.length) {
        showSnackbar({
          message: tx(`${days} günden eski ${removed.length} kayıt otomatik temizlendi (tüm cihazlarda).`, `${removed.length} entries older than ${days} days were cleaned up (on all devices).`),
          action: { label: tx('Geri al', 'Undo'), onAction: () => void undoRemoval(removed) },
        });
      }
    })();
    // Runs once on mount; later changes go through changeAutoCleanup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadData();
    }, [loadData]),
  );

  useCloudDataReload(RELOAD_KEYS, () => {
    void loadData();
  });

  const storedItemIds = useMemo(() => new Set(storedItems.map((item) => item.id)), [storedItems]);
  const storedItemSignatures = useMemo(
    () => new Set(storedItems.map((item) => getArchiveSignature(item))),
    [storedItems],
  );

  const allItems = useMemo(() => {
    const combined = [
      ...storedItems,
      ...dynamicItems.filter((item) => !storedItemSignatures.has(getArchiveSignature(item))),
    ];
    return Array.from(new Map(combined.map((item) => [item.id, item])).values());
  }, [dynamicItems, storedItemSignatures, storedItems]);

  const query = foldSearchText(searchQuery.trim());
  // Every word must appear in the title or description (in any order).
  const matchesQuery = useCallback(
    (item: ArchiveItem) => {
      if (!query) return true;
      const haystack = foldSearchText(`${typeof item.title === 'string' ? item.title : ''} ${typeof item.description === 'string' ? item.description : ''}`);
      return query.split(' ').every((word) => haystack.includes(word));
    },
    [query],
  );

  const clearFilters = () => {
    setSearchQuery('');
    setSourceFilter('all');
    setReasonFilter('all');
  };

  const sourceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    allItems.forEach((item) => {
      if (reasonFilter !== 'all' && item.reason !== reasonFilter) return;
      if (!matchesQuery(item)) return;
      counts.set(item.source, (counts.get(item.source) || 0) + 1);
      counts.set('all', (counts.get('all') || 0) + 1);
    });
    return counts;
  }, [allItems, matchesQuery, reasonFilter]);

  const reasonCounts = useMemo(() => {
    const counts = new Map<string, number>();
    allItems.forEach((item) => {
      if (sourceFilter !== 'all' && item.source !== sourceFilter) return;
      if (!matchesQuery(item)) return;
      counts.set(item.reason, (counts.get(item.reason) || 0) + 1);
      counts.set('all', (counts.get('all') || 0) + 1);
    });
    return counts;
  }, [allItems, matchesQuery, sourceFilter]);

  const items = useMemo(() => allItems
    .filter((item) => (sourceFilter === 'all' ? true : item.source === sourceFilter))
    .filter((item) => (reasonFilter === 'all' ? true : item.reason === reasonFilter))
    .filter(matchesQuery)
    .sort((a, b) => b.archivedAt - a.archivedAt), [allItems, matchesQuery, reasonFilter, sourceFilter]);

  const sections = useMemo(() => {
    const result: { key: string; title: string; data: ArchiveItem[] }[] = [];
    items.forEach((item) => {
      const key = monthKey(item.archivedAt);
      const last = result[result.length - 1];
      if (last && last.key === key) {
        last.data.push(item);
        return;
      }
      const date = new Date(item.archivedAt);
      const label = Number.isNaN(date.getTime()) ? tx('Tarihsiz', 'Undated') : date.toLocaleDateString(dateLocale, { month: 'long', year: 'numeric' });
      result.push({ key, title: label.charAt(0).toLocaleUpperCase(dateLocale) + label.slice(1), data: [item] });
    });
    return result;
  }, [dateLocale, items, tx]);

  const visibleStoredItems = useMemo(() => items.filter((item) => storedItemIds.has(item.id)), [items, storedItemIds]);
  const selectedItems = visibleStoredItems.filter((item) => selectedIds.has(item.id));
  const filtersActive = sourceFilter !== 'all' || reasonFilter !== 'all' || Boolean(query);

  const deleteItems = useCallback(async (targets: ArchiveItem[]) => {
    const removed = await removeStoredArchiveItems(new Set(targets.map((item) => item.id)));
    setSelectedIds(new Set());
    setSelectMode(false);
    await loadData();
    if (!removed.length) return;
    haptic('light');
    showSnackbar({
      message: removed.length === 1 ? tx('Arşiv kaydı silindi.', 'Archive entry deleted.') : tx(`${removed.length} arşiv kaydı silindi.`, `${removed.length} archive entries deleted.`),
      action: { label: tx('Geri al', 'Undo'), onAction: () => void undoRemoval(removed) },
    });
  }, [loadData, showSnackbar, tx, undoRemoval]);

  const confirmDelete = useCallback((targets: ArchiveItem[], scope: 'one' | 'selected' | 'filter') => {
    if (!targets.length) return;
    const message = scope === 'one'
      ? tx(`“${targets[0].title}” arşivden silinecek.`, `“${targets[0].title}” will be removed from the archive.`)
      : scope === 'filter'
        ? tx(`Bu filtredeki ${targets.length} saklanan kayıt silinecek. Canlı kayıtlar etkilenmez.`, `${targets.length} stored entries in this filter will be deleted. Live entries are not affected.`)
        : tx(`Seçilen ${targets.length} kayıt silinecek.`, `${targets.length} selected entries will be deleted.`);
    Alert.alert(
      targets.length === 1 ? tx('Kalıcı sil', 'Delete permanently') : tx(`${targets.length} kayıt silinsin mi?`, `Delete ${targets.length} entries?`),
      `${message}\n\n${tx('Ardından çıkan bildirimden geri alabilirsin.', 'You can undo it from the following notice.')}`,
      [
        { text: tx('İptal', 'Cancel'), style: 'cancel' },
        { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => void deleteItems(targets) },
      ],
    );
  }, [deleteItems, tx]);

  const goToSource = useCallback((item: ArchiveItem) => {
    router.push(ARCHIVE_SOURCE_ROUTES[item.source]);
  }, [router]);

  const restoreNoteEntry = useCallback(async (item: ArchiveItem) => {
    const payload = item.payload;
    const isStored = storedItemIds.has(item.id);
    let restored: NoteItem | null = null;
    // The notes list holds something that is not a readable list: never overwrite it.
    if (!(await isNotesListWritable())) {
      showSnackbar({ message: tx('Not listesi okunamadığı için geri yükleme yapılmadı (veri korunuyor).', 'The notes list could not be read, so nothing was restored (your data is kept).'), tone: 'error' });
      return;
    }
    if (isDeletedNotePayload(payload)) {
      restored = await restoreNoteFromTrash(payload.id);
      if (!restored && isStored) {
        const notes = await loadNotes();
        const note = normalizeNote(payload.note);
        if (!notes.some((entry) => entry.id === note.id)) {
          await saveNotes([note, ...notes]);
          restored = note;
        }
      }
    } else if (isNotePayload(payload)) {
      const notes = await loadNotes();
      const note = normalizeNote(payload);
      if (!notes.some((entry) => entry.id === note.id)) {
        await saveNotes([note, ...notes]);
        restored = note;
      }
    }
    if (restored) {
      notifyNotesChanged();
      notifyCloudDataUpdated([NOTES_ARRAY_KEY, NOTES_TRASH_KEY]);
    }
    if (isStored) await removeStoredArchiveItems(new Set([item.id]));
    await loadData();
    showSnackbar(restored
      ? { message: tx('Not geri yüklendi.', 'Note restored.'), tone: 'success', action: { label: tx('Notlara git', 'Open notes'), onAction: () => goToSource(item) } }
      : { message: tx('Bu not zaten listede ya da artık çöp kutusunda değil.', 'This note is already in the list or no longer in the trash.') });
  }, [goToSource, loadData, showSnackbar, storedItemIds, tx]);

  const restoreArchiveItem = useCallback(
    async (item: ArchiveItem) => {
      if (!item.payload) return;
      if (item.source === 'note') {
        await restoreNoteEntry(item);
        return;
      }
      try {
        let alreadyExisted = false;
        let reopened = false;
        let blocked = false;
        const restoreIntoKey = async (key: string, value: unknown) => {
          // Fresh read right before writing, so nothing another screen saved meanwhile is lost.
          // A stored value that is not a list (or cannot be read) is never replaced: restore is aborted.
          const raw = await getStorageItem(key as never);
          let existingItems: unknown[] = [];
          if (raw !== null && raw.trim() !== '') {
            let parsed: unknown;
            try {
              parsed = JSON.parse(raw);
            } catch {
              blocked = true;
              return;
            }
            if (parsed !== null && !Array.isArray(parsed)) {
              blocked = true;
              return;
            }
            existingItems = Array.isArray(parsed) ? parsed : [];
          }
          const alreadyExists = existingItems.some((entry) => isRecordWithId(entry) && entry.id === item.originalId);
          if (alreadyExists) {
            alreadyExisted = true;
            return;
          }
          await setStorageJson(key as never, [value, ...existingItems]);
          // Open screens (Takvim, Ana Sayfa…) reload; otherwise their next save would overwrite the restore.
          notifyCloudDataUpdated([key]);
        };

        if (item.source === 'goal') await restoreIntoKey(GOAL_KEY, item.payload);
        if (item.source === 'checklist') {
          const payload = item.payload as Record<string, unknown>;
          if (payload && typeof payload === 'object' && payload.done) {
            // A completed task comes back as an open task.
            const reopenedPayload: Record<string, unknown> = { ...payload, done: false };
            delete reopenedPayload.completedAt;
            reopened = true;
            await restoreIntoKey(WEEKLY_CHECKLIST_KEY, reopenedPayload);
          } else {
            await restoreIntoKey(WEEKLY_CHECKLIST_KEY, item.payload);
          }
        }
        if (item.source === 'countdown') await restoreIntoKey(COUNTDOWNS_ARRAY_KEY, item.payload);
        if (item.source === 'calendar') {
          await restoreIntoKey(isFixedAnnualPayload(item.payload) ? FIXED_ANNUAL_EVENTS_KEY : CUSTOM_EVENTS_KEY, item.payload);
        }
        if (item.source === 'book') await restoreIntoKey(KITAPLIK_BOOKS_KEY, item.payload);
        if (item.source === 'cinema') await restoreIntoKey(SINEMA_LIST_KEY, item.payload);

        if (blocked) {
          // Nothing was written; the archive entry stays so it can be restored later.
          showSnackbar({ message: tx('Hedef liste okunamadığı için geri yükleme yapılmadı (veri korunuyor).', 'The target list could not be read, so nothing was restored (your data is kept).'), tone: 'error' });
          return;
        }
        await removeStoredArchiveItems(new Set([item.id]));
        await loadData();
        showSnackbar({
          message: alreadyExisted
            ? tx('Kayıt zaten listede vardı; arşivden kaldırıldı.', 'The entry was already in the list; removed from the archive.')
            : reopened
              ? tx('Görev açık olarak geri yüklendi.', 'The task was restored as open.')
              : tx('Kayıt geri yüklendi.', 'Entry restored.'),
          tone: 'success',
          action: alreadyExisted ? undefined : { label: tx('Kaynağa git', 'Go to source'), onAction: () => goToSource(item) },
        });
      } catch (error) {
        console.error('Arşiv kaydı geri yüklenemedi:', error);
        showSnackbar({ message: tx('Kayıt geri yüklenemedi.', 'Could not restore the entry.'), tone: 'error' });
      }
    },
    [goToSource, loadData, restoreNoteEntry, showSnackbar, tx],
  );

  const applyAutoCleanup = async (days: ArchiveAutoCleanupDays) => {
    await writeArchiveAutoCleanupDays(days);
    setAutoCleanupDays(days);
    if (!days) {
      showSnackbar({ message: tx('Otomatik temizlik kapatıldı.', 'Auto-cleanup turned off.') });
      return;
    }
    const removed = await pruneStoredArchiveItems(days);
    await markArchiveAutoCleanupRun();
    await loadData();
    showSnackbar(removed.length
      ? {
          message: tx(`${removed.length} eski kayıt temizlendi (tüm cihazlarda).`, `${removed.length} old entries cleaned up (on all devices).`),
          action: { label: tx('Geri al', 'Undo'), onAction: () => void undoRemoval(removed) },
        }
      : { message: tx(`${days} günden eski kayıtlar bundan sonra otomatik silinecek (arşiv eşitlendiği için tüm cihazlardan).`, `Entries older than ${days} days will be removed automatically (from all devices, the archive is synced).`) });
  };

  const cleanupMenuItems: NoteMenuItem[] = ARCHIVE_AUTO_CLEANUP_OPTIONS.map((days) => ({
    key: String(days),
    label: days ? tx(`${days} günden eskileri sil`, `Delete older than ${days} days`) : tx('Kapalı', 'Off'),
    icon: days === autoCleanupDays ? 'checkmark-circle' : 'ellipse-outline',
    iconColor: days === autoCleanupDays ? uiColors.primary : undefined,
    onPress: () => void applyAutoCleanup(days),
  }));

  const changeAutoCleanup = () => setCleanupMenuVisible(true);

  const toggleSelected = (id: string) => {
    haptic('selection');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderChip = (key: string, label: string, count: number, active: boolean, onPress: () => void) => (
    <TouchableOpacity
      key={key}
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={[styles.chip, active ? styles.chipActive : null]}
      onPress={onPress}
    >
      <Text style={[styles.chipText, active ? styles.chipTextActive : null]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
      <View style={[styles.chipCount, active ? styles.chipCountActive : null]}>
        <Text style={[styles.chipCountText, active ? styles.chipTextActive : null]}>{count}</Text>
      </View>
    </TouchableOpacity>
  );

  const header = (
    <View>
      <AppHeader title={tx('Arşiv', 'Archive')} icon="archive-outline" subtitle={tx('Silinenleri, tamamlananları ve geçmiş kayıtları burada gör.', 'See deleted, completed and past records here.')} />
      <View style={styles.summaryRow}>
        <View style={styles.summaryPill}>
          <Text style={styles.summaryValue}>{items.length}<Text style={styles.summaryTotal}> / {allItems.length}</Text></Text>
          <Text style={styles.summaryLabel}>{tx('Gösterilen / Toplam', 'Shown / Total')}</Text>
        </View>
        <View style={styles.summaryPill}>
          <Text style={styles.summaryValue}>{storedItems.length}</Text>
          <Text style={styles.summaryLabel}>{tx('Saklanan', 'Stored')}</Text>
        </View>
        <View style={styles.summaryPill}>
          <Text style={styles.summaryValue}>{allItems.length - storedItems.length}</Text>
          <Text style={styles.summaryLabel}>{tx('Canlı', 'Live')}</Text>
        </View>
      </View>
      <AppInput
        style={styles.searchInput}
        placeholder={tx('Başlık veya açıklamada ara...', 'Search title or description...')}
        value={searchQuery}
        onChangeText={setSearchQuery}
        returnKeyType="search"
        clearButtonMode="while-editing"
      />
      <View style={styles.resultRow}>
        <Text style={styles.resultText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier} accessibilityLiveRegion="polite">
          {filtersActive
            ? tx(`${items.length} sonuç (toplam ${allItems.length})`, `${items.length} results (of ${allItems.length})`)
            : tx(`${allItems.length} kayıt`, `${allItems.length} entries`)}
        </Text>
        {filtersActive ? (
          <TouchableOpacity hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityRole="button" onPress={clearFilters}>
            <Text style={styles.clearText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Filtreleri temizle', 'Clear filters')}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {/* Fixed, short filter sets: wrapped rows so nothing scrolls sideways on phones. */}
      <Text style={styles.filterLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Kaynak', 'Source')}</Text>
      <View style={styles.chipsRow}>
        {SOURCE_FILTERS.map((filter) =>
          renderChip(`s-${filter}`, filter === 'all' ? tx('Tümü', 'All') : sourceLabel(filter), sourceCounts.get(filter) || 0, sourceFilter === filter, () => setSourceFilter(filter)),
        )}
      </View>
      <Text style={styles.filterLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Durum', 'Status')}</Text>
      <View style={styles.chipsRow}>
        {REASON_FILTERS.map((filter) =>
          renderChip(`r-${filter}`, filter === 'all' ? tx('Tümü', 'All') : reasonLabel(filter), reasonCounts.get(filter) || 0, reasonFilter === filter, () => setReasonFilter(filter)),
        )}
      </View>
      <View style={styles.toolsRow}>
        <TouchableOpacity style={styles.toolButton} onPress={changeAutoCleanup} accessibilityRole="button">
          <Ionicons name="time-outline" size={15} color={uiColors.textSecondary} />
          <Text style={styles.toolButtonText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            {tx('Otomatik temizlik', 'Auto-cleanup')}: {autoCleanupDays ? tx(`${autoCleanupDays} gün`, `${autoCleanupDays} days`) : tx('Kapalı', 'Off')}
          </Text>
        </TouchableOpacity>
        {visibleStoredItems.length ? (
          <TouchableOpacity
            style={styles.toolButton}
            onPress={() => {
              setSelectMode((prev) => !prev);
              setSelectedIds(new Set());
            }}
            accessibilityRole="button"
          >
            <Ionicons name={selectMode ? 'close-outline' : 'checkmark-done-outline'} size={15} color={uiColors.textSecondary} />
            <Text style={styles.toolButtonText}>{selectMode ? tx('Seçimi bitir', 'Done') : tx('Seç', 'Select')}</Text>
          </TouchableOpacity>
        ) : null}
        {filtersActive && visibleStoredItems.length && !selectMode ? (
          <TouchableOpacity style={[styles.toolButton, styles.toolButtonDanger]} onPress={() => confirmDelete(visibleStoredItems, 'filter')} accessibilityRole="button">
            <Ionicons name="trash-outline" size={15} color={uiColors.danger} />
            <Text style={[styles.toolButtonText, styles.toolButtonDangerText]}>{tx(`Filtredekileri sil (${visibleStoredItems.length})`, `Delete filtered (${visibleStoredItems.length})`)}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );

  const renderItem = ({ item }: { item: ArchiveItem }) => {
    const isStoredItem = storedItemIds.has(item.id);
    const selected = selectedIds.has(item.id);
    const restorable = canRestore(item, isStoredItem);
    const onCardPress = selectMode && isStoredItem ? () => toggleSelected(item.id) : undefined;
    return (
      <TouchableOpacity
        activeOpacity={onCardPress ? 0.7 : 1}
        disabled={!onCardPress && !isStoredItem}
        onPress={onCardPress}
        onLongPress={isStoredItem && !selectMode ? () => {
          haptic('medium');
          setSelectMode(true);
          setSelectedIds(new Set([item.id]));
        } : undefined}
        accessibilityState={selectMode && isStoredItem ? { selected } : undefined}
      >
        <AppCard style={[styles.itemCard, selected ? styles.itemCardSelected : null]}>
          <View style={styles.itemTop}>
            {selectMode && isStoredItem ? (
              <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={selected ? uiColors.primary : uiColors.textMuted} style={styles.selectIcon} />
            ) : null}
            <Text style={styles.itemTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{item.title}</Text>
            <View style={styles.badges}>
              <View style={[styles.badge, styles.badgeSource]}><Text style={[styles.badgeText, styles.badgeSourceText]}>{sourceLabel(item.source)}</Text></View>
              <View style={styles.badge}><Text style={styles.badgeText}>{reasonLabel(item.reason)}</Text></View>
              {!isStoredItem ? <View style={[styles.badge, styles.badgeLive]}><Text style={[styles.badgeText, styles.badgeLiveText]}>{tx('Canlı', 'Live')}</Text></View> : null}
            </View>
          </View>
          {item.description ? <Text style={styles.itemDescription} numberOfLines={3}>{item.description}</Text> : null}
          <Text style={styles.itemMeta}>
            {new Date(item.archivedAt).toLocaleString(dateLocale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
            {item.date ? ` • ${item.date}${item.endDate && item.endDate !== item.date ? ` - ${item.endDate}` : ''}` : ''}
            {item.time ? ` • ${item.time}${item.endTime ? ` - ${item.endTime}` : ''}` : ''}
          </Text>
          {!selectMode ? (
            <View style={styles.actionRow}>
              {restorable ? (
                <TouchableOpacity style={styles.restoreButton} hitSlop={{ top: 4, bottom: 4 }} accessibilityRole="button" onPress={() => void restoreArchiveItem(item)}>
                  <Ionicons name="arrow-undo-outline" size={14} color={uiColors.onPrimary} />
                  <Text style={styles.restoreButtonText}>{tx('Geri Yükle', 'Restore')}</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity style={styles.secondaryButton} hitSlop={{ top: 4, bottom: 4 }} accessibilityRole="button" onPress={() => goToSource(item)}>
                <Ionicons name="open-outline" size={14} color={uiColors.textPrimary} />
                <Text style={styles.secondaryButtonText}>{tx('Kaynağa git', 'Go to source')}</Text>
              </TouchableOpacity>
              {isStoredItem ? (
                <TouchableOpacity style={styles.deleteButton} hitSlop={{ top: 4, bottom: 4 }} accessibilityRole="button" onPress={() => confirmDelete([item], 'one')}>
                  <Text style={styles.deleteButtonText}>{tx('Sil', 'Delete')}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </AppCard>
      </TouchableOpacity>
    );
  };

  return (
    <AppScreen>
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadData({ showSpinner: true })} tintColor={uiColors.primary} />}
        ListHeaderComponent={header}
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionHeaderText}>{section.title}</Text>
            <Text style={styles.sectionHeaderCount}>{section.data.length}</Text>
          </View>
        )}
        renderItem={renderItem}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name={filtersActive ? 'search-outline' : 'archive-outline'} size={28} color={uiColors.textMuted} />
            <Text style={styles.emptyText}>
              {filtersActive
                ? (query
                  ? tx(`“${searchQuery.trim()}” için eşleşen kayıt yok.`, `No entries match “${searchQuery.trim()}”.`)
                  : tx('Filtrelerle eşleşen kayıt yok.', 'No entries match the filters.'))
                : tx('Arşivde gösterilecek kayıt yok. Silinen, tamamlanan ve geçmiş öğeler burada görünür.', 'There are no archive entries to show. Deleted, completed and past items appear here.')}
            </Text>
            {filtersActive ? (
              <TouchableOpacity style={styles.secondaryButton} accessibilityRole="button" onPress={clearFilters}>
                <Ionicons name="close-circle-outline" size={14} color={uiColors.textPrimary} />
                <Text style={styles.secondaryButtonText}>{tx('Filtreleri temizle', 'Clear filters')}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        }
        contentContainerStyle={[styles.content, selectMode ? styles.contentWithBar : null]}
        keyboardShouldPersistTaps="handled"
      />
      {selectMode ? (
        <View style={styles.selectionBar}>
          <Text style={styles.selectionText}>{tx(`${selectedItems.length} seçili`, `${selectedItems.length} selected`)}</Text>
          <TouchableOpacity
            style={styles.selectionButton}
            onPress={() => setSelectedIds(selectedItems.length === visibleStoredItems.length ? new Set() : new Set(visibleStoredItems.map((item) => item.id)))}
            accessibilityRole="button"
          >
            <Text style={styles.selectionButtonText}>
              {selectedItems.length === visibleStoredItems.length ? tx('Hiçbiri', 'None') : tx('Tümü', 'All')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.selectionButton, styles.selectionDelete, !selectedItems.length ? styles.disabled : null]}
            disabled={!selectedItems.length}
            onPress={() => confirmDelete(selectedItems, 'selected')}
            accessibilityRole="button"
          >
            <Ionicons name="trash-outline" size={16} color="#FFFFFF" />
            <Text style={styles.selectionButtonText}>{tx('Sil', 'Delete')}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      <NoteActionsMenu
        visible={cleanupMenuVisible}
        onClose={() => setCleanupMenuVisible(false)}
        items={cleanupMenuItems}
        title={tx('Otomatik temizlik (bu cihazda açılır; silinenler tüm cihazlardan kalkar, günde en fazla bir kez)', 'Auto-cleanup (set on this device; removes entries on all devices, at most once a day)')}
        placement="sheet"
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: 28,
  },
  contentWithBar: {
    paddingBottom: 96,
  },
  summaryRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  summaryPill: {
    flex: 1,
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: uiColors.border,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  summaryValue: {
    color: uiColors.textPrimary,
    fontSize: 20,
    fontFamily: uiFonts.extrabold,
  },
  summaryTotal: {
    color: uiColors.textMuted,
    fontSize: 14,
    fontFamily: uiFonts.semibold,
  },
  summaryLabel: {
    color: uiColors.textSecondary,
    fontSize: 11,
    marginTop: 2,
  },
  searchInput: {
    marginBottom: 10,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingBottom: 8,
  },
  filterLabel: {
    color: uiColors.textSecondary,
    fontSize: 12,
    fontFamily: uiFonts.bold,
    marginBottom: 6,
  },
  resultRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  resultText: {
    flexShrink: 1,
    color: uiColors.textMuted,
    fontSize: 12,
  },
  clearText: {
    color: uiColors.primary,
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  emptyBox: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 18,
    paddingHorizontal: 12,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 34,
    borderWidth: 1,
    borderColor: '#323849',
    borderRadius: 999,
    paddingLeft: 12,
    paddingRight: 6,
    backgroundColor: uiColors.surfaceSecondary,
  },
  chipActive: {
    backgroundColor: uiColors.primarySoft,
    borderColor: 'rgba(242, 169, 59, 0.45)',
  },
  chipText: {
    color: '#C5C8D3',
    fontSize: 12,
    fontFamily: uiFonts.semibold,
  },
  chipTextActive: {
    color: uiColors.textPrimary,
  },
  chipCount: {
    minWidth: 22,
    paddingHorizontal: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
  },
  chipCountActive: {
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  chipCountText: {
    color: '#C5C8D3',
    fontSize: 11,
    fontFamily: uiFonts.extrabold,
    lineHeight: 18,
  },
  toolsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
    marginBottom: 6,
  },
  toolButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: uiRadius.md,
    borderWidth: 1,
    borderColor: uiColors.border,
    backgroundColor: uiColors.surface,
  },
  toolButtonText: {
    color: uiColors.textSecondary,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  toolButtonDanger: {
    borderColor: 'rgba(255, 107, 107, 0.45)',
    backgroundColor: '#3A1F23',
  },
  toolButtonDangerText: {
    color: uiColors.danger,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    marginBottom: 8,
  },
  sectionHeaderText: {
    color: uiColors.textSecondary,
    fontSize: 13,
    fontFamily: uiFonts.extrabold,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  sectionHeaderCount: {
    color: uiColors.textMuted,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  itemCard: {
    marginBottom: 10,
  },
  itemCardSelected: {
    borderColor: uiColors.primary,
    backgroundColor: uiColors.primarySoft,
  },
  itemTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    alignItems: 'flex-start',
  },
  selectIcon: {
    marginTop: -1,
  },
  itemTitle: {
    flex: 1,
    color: uiColors.textPrimary,
    fontSize: 16,
    fontFamily: uiFonts.bold,
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    justifyContent: 'flex-end',
    maxWidth: '50%',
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
    fontFamily: uiFonts.bold,
  },
  badgeSource: {
    backgroundColor: uiColors.surfaceSecondary,
  },
  badgeSourceText: {
    color: uiColors.textSecondary,
  },
  badgeLive: {
    backgroundColor: '#1C3A2A',
  },
  badgeLiveText: {
    color: '#B8F5D0',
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    backgroundColor: uiColors.primary,
    borderRadius: uiRadius.md,
    paddingHorizontal: 12,
  },
  restoreButtonText: {
    color: uiColors.onPrimary,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    backgroundColor: uiColors.surfaceSecondary,
    borderRadius: uiRadius.md,
    paddingHorizontal: 12,
  },
  secondaryButtonText: {
    color: uiColors.textPrimary,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  deleteButton: {
    minHeight: 40,
    justifyContent: 'center',
    backgroundColor: '#3A1F23',
    borderRadius: uiRadius.md,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 107, 107, 0.45)',
  },
  deleteButtonText: {
    color: uiColors.danger,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  emptyText: {
    color: uiColors.textSecondary,
    textAlign: 'center',
    fontSize: 14,
  },
  selectionBar: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: uiRadius.xl,
    borderWidth: 1,
    borderColor: uiColors.border,
    backgroundColor: uiColors.surfaceRaised,
    elevation: 8,
  },
  selectionText: {
    flex: 1,
    color: uiColors.textPrimary,
    fontSize: 14,
    fontFamily: uiFonts.bold,
  },
  selectionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: uiRadius.md,
    backgroundColor: uiColors.surfaceSecondary,
  },
  selectionDelete: {
    backgroundColor: '#B3261E',
  },
  selectionButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  disabled: {
    opacity: 0.5,
  },
});
