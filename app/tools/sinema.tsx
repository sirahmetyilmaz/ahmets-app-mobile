import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, InteractionManager, Platform, Pressable, ScrollView, Share, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

import { CinemaCard, type CinemaCardHandlers } from '@/components/screens/sinema/CinemaCard';
import { CinemaDetailsSheet } from '@/components/screens/sinema/CinemaDetailsSheet';
import { CinemaDiscoverSection } from '@/components/screens/sinema/CinemaDiscoverSection';
import { CinemaEntrySheet } from '@/components/screens/sinema/CinemaEntrySheet';
import { saveTextFile } from '@/components/screens/notes/saveTextFile';
import { CinemaImportSheet } from '@/components/screens/sinema/CinemaImportSheet';
import { TonightPickerSheet } from '@/components/screens/sinema/TonightPickerSheet';
import {
  CINEMA_SORT_OPTIONS,
  CINEMA_STATUSES,
  CINEMA_STORAGE_KEY,
  DEFAULT_CINEMA_UI_PREFS,
  applyCinemaProgress,
  applyCinemaStatusChange,
  buildCinemaJsonExport,
  formatCinemaProgress,
  CINEMA_PROGRESS_MAX_EPISODE,
  CINEMA_PROGRESS_MAX_SEASON,
  advanceEpisodeProgress,
  fetchTmdbDetails,
  normalizeProgressNumber,
  readCinemaProgress,
  seasonEpisodesFromDetails,
  type CinemaProgress,
  buildCinemaTextExport,
  cinemaDatesDropped,
  isSameDay,
  loadCinemaUiPrefs,
  nextCinemaStatus,
  normalizeCinemaItem,
  normalizeCinemaList,
  parseDurationToMinutes,
  pickedDateToTimestamp,
  saveCinemaUiPrefs,
  sortCinemaItems,
  splitGenres,
  statusEnglish,
  translateGenreToken,
  type CinemaItem,
  type CinemaMergeResult,
  type CinemaPersonCredit,
  type CinemaStatus,
  type CinemaSuggestion,
  type CinemaUiPrefs,
} from '@/components/screens/sinema/cinemaModel';
import { Chip, MenuSheet, SText, type MenuEntry } from '@/components/screens/sinema/SinemaUi';
import { sinemaColors, styles } from '@/components/screens/sinema/sinemaStyles';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { appendArchiveItems, createArchiveItem } from '@/utils/archive';
import { haptic } from '@/utils/haptics';
import { getStorageItem, setStorageJson } from '@/utils/storage';

const CINEMA_PAGE_SIZE = 20;
const STORAGE_WRITE_DELAY_MS = 120;
/** iOS cannot present a modal while another one is still dismissing. */
const MODAL_SWITCH_DELAY_MS = Platform.OS === 'ios' ? 350 : 0;

type EntryState = { visible: boolean; editing: CinemaItem | null; prefill: Partial<CinemaItem> | null };
type DatePickerState = { id: string; mode: 'start' | 'finish' } | null;

const formatTotalMinutes = (totalMinutes: number, tx: (tr: string, en: string) => string) => {
  if (totalMinutes <= 0) return tx('0 dk', '0 min');
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes} ${tx('dk', 'min')}`;
  return `${hours.toLocaleString('tr-TR')} ${tx('sa', 'h')}${minutes ? ` ${minutes} ${tx('dk', 'min')}` : ''}`;
};

/** Reads the stored list. `ok: false` means the stored value exists but is unreadable — never overwrite it then. */
const readStoredList = async (): Promise<{ ok: true; raw: Partial<CinemaItem>[] } | { ok: false }> => {
  try {
    const value = await getStorageItem(CINEMA_STORAGE_KEY);
    if (!value) return { ok: true, raw: [] };
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return { ok: false };
    return { ok: true, raw: parsed as Partial<CinemaItem>[] };
  } catch {
    return { ok: false };
  }
};

export default function SinemaScreen() {
  const { tx, language } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const [items, setItems] = useState<CinemaItem[]>([]);
  const itemsRef = useRef<CinemaItem[]>(items);
  const [isLoadingItems, setIsLoadingItems] = useState(true);
  const loadedRef = useRef(false);
  const loadFailedRef = useRef(false);
  const mountedRef = useRef(true);
  const [prefs, setPrefs] = useState<CinemaUiPrefs>(DEFAULT_CINEMA_UI_PREFS);
  const prefsLoadedRef = useRef(false);
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(CINEMA_PAGE_SIZE);
  const [entry, setEntry] = useState<EntryState>({ visible: false, editing: null, prefill: null });
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [menuItemId, setMenuItemId] = useState<string | null>(null);
  const [pageMenuVisible, setPageMenuVisible] = useState(false);
  const [importVisible, setImportVisible] = useState(false);
  const [tonightVisible, setTonightVisible] = useState(false);
  const [discoverVisible, setDiscoverVisible] = useState(false);
  const [pickerSheet, setPickerSheet] = useState<'genre' | 'sort' | null>(null);
  const [datePicker, setDatePicker] = useState<DatePickerState>(null);
  const pendingItemsRef = useRef<CinemaItem[] | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /* ---------------- Load / persist ---------------- */

  const applyLoaded = useCallback((result: Awaited<ReturnType<typeof readStoredList>>) => {
    if (!result.ok) {
      loadFailedRef.current = true;
      showSnackbar({ message: tx('Sinema listesi okunamadı; veriyi korumak için değişiklikler kaydedilmeyecek.', 'The cinema list could not be read; changes will not be saved to protect your data.'), tone: 'error' });
      return;
    }
    loadFailedRef.current = false;
    const next = normalizeCinemaList(result.raw);
    itemsRef.current = next;
    setItems(next);
    loadedRef.current = true;
  }, [showSnackbar, tx]);

  useEffect(() => {
    let isMounted = true;
    const task = InteractionManager.runAfterInteractions(() => {
      void (async () => {
        try {
          const [result, storedPrefs] = await Promise.all([readStoredList(), loadCinemaUiPrefs()]);
          if (!isMounted) return;
          setPrefs(storedPrefs);
          prefsLoadedRef.current = true;
          applyLoaded(result);
        } finally {
          if (isMounted) setIsLoadingItems(false);
        }
      })();
    });
    return () => {
      isMounted = false;
      task.cancel();
    };
  }, [applyLoaded]);

  useEffect(() => {
    if (prefsLoadedRef.current) saveCinemaUiPrefs(prefs);
  }, [prefs]);

  useCloudDataReload([CINEMA_STORAGE_KEY], () => {
    if (pendingItemsRef.current) return;
    void readStoredList().then((result) => {
      // An edit made while reading wins; it is uploaded and merged by the sync engine.
      if (pendingItemsRef.current || !mountedRef.current) return;
      applyLoaded(result);
    });
  });

  const flushPendingItems = useCallback(() => {
    const snapshot = pendingItemsRef.current;
    if (!snapshot) return;
    pendingItemsRef.current = null;
    saveQueueRef.current = saveQueueRef.current
      .catch(() => undefined)
      .then(() => setStorageJson(CINEMA_STORAGE_KEY, snapshot));
  }, []);

  const saveItems = useCallback((nextItems: CinemaItem[]) => {
    if (!loadedRef.current || loadFailedRef.current) {
      showSnackbar({ message: tx('Liste henüz yüklenmedi; değişiklik kaydedilmedi.', 'The list is not loaded yet; nothing was saved.'), tone: 'error' });
      return false;
    }
    itemsRef.current = nextItems;
    setItems(nextItems);
    pendingItemsRef.current = nextItems;
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = null;
      flushPendingItems();
    }, STORAGE_WRITE_DELAY_MS);
    return true;
  }, [flushPendingItems, showSnackbar, tx]);

  useEffect(() => () => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    flushPendingItems();
  }, [flushPendingItems]);

  /**
   * Applies a list change: in state while the screen is open, otherwise straight to storage
   * (undo actions can outlive the screen). Raw stored entries are kept as-is in storage mode.
   */
  const applyListChange = useCallback((mutate: <T extends Partial<CinemaItem>>(list: T[]) => T[]) => {
    if (mountedRef.current) {
      saveItems(normalizeCinemaList(mutate(itemsRef.current)));
      return;
    }
    saveQueueRef.current = saveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        const stored = await readStoredList();
        if (!stored.ok) return;
        await setStorageJson(CINEMA_STORAGE_KEY, mutate(stored.raw));
      });
  }, [saveItems]);

  const restoreFields = useCallback((snapshot: CinemaItem, fields: (keyof CinemaItem)[]) => {
    applyListChange((list) => list.map((entryItem) => {
      if (entryItem?.id !== snapshot.id) return entryItem;
      const next: Record<string, unknown> = { ...entryItem };
      fields.forEach((field) => { next[field] = snapshot[field]; });
      return next as typeof entryItem;
    }));
  }, [applyListChange]);

  const patchItem = useCallback((id: string, patch: Partial<CinemaItem>) => {
    const current = itemsRef.current;
    if (!current.some((item) => item.id === id)) return;
    saveItems(current.map((item) => (item.id === id ? normalizeCinemaItem({ ...item, ...patch }) || item : item)));
  }, [saveItems]);

  /* ---------------- Derived ---------------- */

  const genreOptions = useMemo(() => {
    const counts = new Map<string, number>();
    items.forEach((item) => splitGenres(item.genre).forEach((token) => counts.set(token, (counts.get(token) || 0) + 1)));
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr'));
  }, [items]);

  const matchesNonStatus = useCallback((item: CinemaItem) => {
    if (prefs.categoryFilter !== 'Tümü' && item.category !== prefs.categoryFilter) return false;
    if (prefs.genreFilter !== 'Tümü' && !splitGenres(item.genre).some((token) => token.toLocaleLowerCase('tr-TR') === prefs.genreFilter.toLocaleLowerCase('tr-TR'))) return false;
    if (prefs.favoritesOnly && !item.isFavorite) return false;
    const q = search.trim().toLocaleLowerCase('tr-TR');
    if (!q) return true;
    return [item.title, item.year, item.genre, item.duration, item.imdbRating, item.note].filter(Boolean).join(' ').toLocaleLowerCase('tr-TR').includes(q);
  }, [prefs.categoryFilter, prefs.favoritesOnly, prefs.genreFilter, search]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { Tümü: 0, 'İzleyeceğim': 0, 'İzliyorum': 0, 'İzledim': 0 };
    items.forEach((item) => {
      if (!matchesNonStatus(item)) return;
      counts['Tümü'] += 1;
      counts[item.status] = (counts[item.status] || 0) + 1;
    });
    return counts;
  }, [items, matchesNonStatus]);

  const filteredItems = useMemo(() => sortCinemaItems(
    items.filter((item) => (prefs.statusFilter === 'Tümü' || item.status === prefs.statusFilter) && matchesNonStatus(item)),
    prefs.sortBy,
  ), [items, matchesNonStatus, prefs.sortBy, prefs.statusFilter]);

  useEffect(() => {
    setVisibleCount(CINEMA_PAGE_SIZE);
  }, [search, prefs.statusFilter, prefs.categoryFilter, prefs.genreFilter, prefs.sortBy, prefs.favoritesOnly]);

  const visibleItems = useMemo(() => filteredItems.slice(0, visibleCount), [filteredItems, visibleCount]);
  const hasMore = visibleCount < filteredItems.length;
  const filtersActive = prefs.statusFilter !== 'Tümü' || prefs.categoryFilter !== 'Tümü' || prefs.genreFilter !== 'Tümü' || prefs.favoritesOnly || Boolean(search.trim());

  const stats = useMemo(() => {
    const now = new Date();
    const byStatus: Record<CinemaStatus, number> = { 'İzleyeceğim': 0, 'İzliyorum': 0, 'İzledim': 0 };
    let watchedThisYear = 0;
    let watchedThisMonth = 0;
    let ratingSum = 0;
    let ratingCount = 0;
    let filmMinutes = 0;
    items.forEach((item) => {
      byStatus[item.status] = (byStatus[item.status] || 0) + 1;
      if (item.status === 'İzledim' && item.finishedAt) {
        const finished = new Date(item.finishedAt);
        if (finished.getFullYear() === now.getFullYear()) {
          watchedThisYear += 1;
          if (finished.getMonth() === now.getMonth()) watchedThisMonth += 1;
        }
      }
      if (typeof item.personalRating === 'number') {
        ratingSum += item.personalRating;
        ratingCount += 1;
      }
      if (item.category === 'Film' && item.status === 'İzledim') filmMinutes += parseDurationToMinutes(item.duration) || 0;
    });
    return {
      byStatus,
      watchedThisYear,
      watchedThisMonth,
      averageRating: ratingCount ? (ratingSum / ratingCount).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) : null,
      ratingCount,
      filmMinutes,
      topGenres: genreOptions.slice(0, 3).map(([name]) => translateGenreToken(name, language)),
    };
  }, [genreOptions, items, language]);

  const updatePrefs = (patch: Partial<CinemaUiPrefs>) => setPrefs((current) => ({ ...current, ...patch }));
  const resetFilters = () => {
    updatePrefs({ statusFilter: 'Tümü', categoryFilter: 'Tümü', genreFilter: 'Tümü', favoritesOnly: false });
    setSearch('');
  };

  /* ---------------- Actions ---------------- */

  const setStatusFor = useCallback((id: string, status: CinemaStatus) => {
    const current = itemsRef.current.find((item) => item.id === id);
    if (!current || current.status === status) return;
    const next = applyCinemaStatusChange(current, status);
    if (!saveItems(itemsRef.current.map((item) => (item.id === id ? next : item)))) return;
    haptic('selection');
    if (cinemaDatesDropped(current, next)) {
      showSnackbar({
        message: tx(`Durum “${status}”; tarihler temizlendi.`, `Status “${statusEnglish(status)}”; dates cleared.`),
        action: { label: tx('Geri al', 'Undo'), onAction: () => restoreFields(current, ['status', 'startedAt', 'finishedAt']) },
      });
    }
  }, [restoreFields, saveItems, showSnackbar, tx]);

  /** Series episode progress (undefined clears it). "İzleyeceğim" → "İzliyorum" when progress starts. */
  const setProgressFor = useCallback((id: string, progress: CinemaProgress | undefined, message?: string) => {
    const current = itemsRef.current.find((item) => item.id === id);
    if (!current) return;
    const next = applyCinemaProgress(current, progress);
    if (next === current) return;
    if (!saveItems(itemsRef.current.map((item) => (item.id === id ? next : item)))) return;
    haptic('selection');
    const statusNote = next.status !== current.status ? tx(` Durum: ${next.status}.`, ` Status: ${statusEnglish(next.status)}.`) : '';
    showSnackbar({
      message: `${message || tx('Bölüm ilerlemesi kaydedildi.', 'Episode progress saved.')}${statusNote}`,
      action: { label: tx('Geri al', 'Undo'), onAction: () => restoreFields(current, ['progress', 'status', 'startedAt', 'finishedAt']) },
    });
  }, [restoreFields, saveItems, showSnackbar, tx]);

  const advancingRef = useRef(false);
  const advanceEpisode = useCallback(async (id: string) => {
    if (advancingRef.current) return;
    const current = itemsRef.current.find((item) => item.id === id);
    if (!current) return;
    let fetched: Partial<CinemaProgress> = {};
    const hasTmdb = Boolean((current.tmdbId && current.tmdbType) || (current.imdbId && /^tt\d{5,12}$/.test(current.imdbId)));
    if (!readCinemaProgress(current)?.seasonEpisodes && current.category === 'Dizi' && current.tmdbType !== 'movie' && hasTmdb) {
      advancingRef.current = true;
      try {
        const details = await fetchTmdbDetails({ tmdbId: current.tmdbId, tmdbType: current.tmdbType, imdbId: current.imdbId }, tx);
        if (details.tmdbType === 'tv') {
          const totalSeasons = normalizeProgressNumber(details.seasons, CINEMA_PROGRESS_MAX_SEASON);
          const totalEpisodes = normalizeProgressNumber(details.episodes, CINEMA_PROGRESS_MAX_EPISODE);
          const seasonEpisodes = seasonEpisodesFromDetails(details);
          fetched = {
            ...(totalSeasons ? { totalSeasons } : {}),
            ...(totalEpisodes ? { totalEpisodes } : {}),
            ...(seasonEpisodes ? { seasonEpisodes } : {}),
          };
        }
      } catch {
        // Counts are optional; fall back to a plain +1.
      } finally {
        advancingRef.current = false;
      }
    }
    const latest = itemsRef.current.find((item) => item.id === id);
    if (!latest) return;
    const stored = readCinemaProgress(latest);
    const result = advanceEpisodeProgress(stored ? { ...stored, ...fetched } : undefined);
    if (result.kind === 'limit') {
      showSnackbar({ message: tx('Bölüm numarası üst sınıra ulaştı.', 'Episode number is at its limit.'), tone: 'error' });
      return;
    }
    if (result.kind === 'finished') {
      showSnackbar({
        message: tx('Dizinin son bölümünü izledin.', 'You watched the last episode of the series.'),
        action: { label: tx('İzledim yap', 'Mark watched'), onAction: () => setStatusFor(id, 'İzledim') },
      });
      return;
    }
    const next = stored ? result.progress : { ...result.progress, ...fetched };
    setProgressFor(id, next, tx(`“${latest.title}”: ${formatCinemaProgress(next)} izlendi.`, `“${latest.title}”: ${formatCinemaProgress(next, 'E')} watched.`));
  }, [setProgressFor, setStatusFor, showSnackbar, tx]);

  const clearDates = useCallback((id: string) => {
    const current = itemsRef.current.find((item) => item.id === id);
    if (!current || (!current.startedAt && !current.finishedAt)) return;
    if (!saveItems(itemsRef.current.map((item) => (item.id === id ? { ...item, startedAt: undefined, finishedAt: undefined } : item)))) return;
    showSnackbar({
      message: tx('Tarihler temizlendi.', 'Dates cleared.'),
      action: { label: tx('Geri al', 'Undo'), onAction: () => restoreFields(current, ['startedAt', 'finishedAt']) },
    });
  }, [restoreFields, saveItems, showSnackbar, tx]);

  const deleteItems = useCallback(async (ids: Set<string>) => {
    const snapshot = itemsRef.current;
    const removed = snapshot.map((item, index) => ({ item, index })).filter(({ item }) => ids.has(item.id));
    if (removed.length === 0) return;
    if (!loadedRef.current || loadFailedRef.current) return;
    try {
      await appendArchiveItems(...removed.map(({ item }) => createArchiveItem({
        source: 'cinema',
        reason: 'deleted',
        title: item.title,
        description: `${item.category}${item.year ? ` • ${item.year}` : ''}`,
        originalId: item.id,
        payload: item,
      })));
    } catch {
      // The undo below still restores the items.
    }
    if (!saveItems(itemsRef.current.filter((item) => !ids.has(item.id)))) return;
    setDetailsId((current) => (current && ids.has(current) ? null : current));
    showSnackbar({
      message: removed.length === 1 ? tx(`“${removed[0].item.title}” silindi.`, `“${removed[0].item.title}” deleted.`) : tx(`${removed.length} kayıt silindi.`, `${removed.length} entries deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => applyListChange((list) => {
          const existing = new Set(list.map((item) => item?.id));
          const next = [...list];
          removed.forEach(({ item, index }) => {
            if (existing.has(item.id)) return;
            next.splice(Math.min(index, next.length), 0, item as unknown as (typeof list)[number]);
          });
          return next;
        }),
      },
    });
  }, [applyListChange, saveItems, showSnackbar, tx]);

  const handleEntrySubmit = (submitted: CinemaItem, previous: CinemaItem | null) => {
    const current = itemsRef.current;
    const latest = previous ? current.find((item) => item.id === previous.id) : undefined;
    if (previous && latest) {
      // 3-way merge: fields the form did not touch keep any change saved meanwhile (e.g. a note
      // committed from the detail sheet, or a TMDb match), so nothing is silently overwritten.
      const merged: Record<string, unknown> = { ...submitted };
      new Set([...Object.keys(previous), ...Object.keys(latest)]).forEach((key) => {
        const field = key as keyof CinemaItem;
        if (submitted[field] === previous[field] && latest[field] !== previous[field]) merged[key] = latest[field];
      });
      const next = normalizeCinemaItem(merged as Partial<CinemaItem>) || submitted;
      if (!saveItems(current.map((item) => (item.id === previous.id ? next : item)))) return;
      if (cinemaDatesDropped(latest, next)) {
        showSnackbar({
          message: tx('Kayıt güncellendi; bazı tarihler temizlendi.', 'Entry updated; some dates were cleared.'),
          action: { label: tx('Geri al', 'Undo'), onAction: () => restoreFields(latest, Object.keys({ ...latest, ...next }) as (keyof CinemaItem)[]) },
        });
      } else {
        showSnackbar({ message: tx('Kayıt güncellendi.', 'Entry updated.'), tone: 'success' });
      }
    } else {
      if (!saveItems([submitted, ...current])) return;
      showSnackbar({
        message: tx(`“${submitted.title}” eklendi.`, `“${submitted.title}” added.`),
        tone: 'success',
        action: { label: tx('Aç', 'Open'), onAction: () => { if (mountedRef.current) setDetailsId(submitted.id); } },
      });
    }
    setEntry({ visible: false, editing: null, prefill: null });
  };

  const handleImportApply = (result: CinemaMergeResult) => {
    const previousById = new Map(itemsRef.current.map((item) => [item.id, item]));
    const addedIds = new Set(result.next.filter((item) => !previousById.has(item.id)).map((item) => item.id));
    const enrichedPrevious = new Map(result.next
      .filter((item) => previousById.has(item.id) && previousById.get(item.id) !== item)
      .map((item) => [item.id, previousById.get(item.id) as CinemaItem]));
    if (!saveItems(result.next)) return;
    setImportVisible(false);
    showSnackbar({
      message: tx(`${result.added} kayıt eklendi${result.enriched ? `, ${result.enriched} kayıt tamamlandı` : ''}.`, `${result.added} added${result.enriched ? `, ${result.enriched} completed` : ''}.`),
      tone: 'success',
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => applyListChange((list) => list
          .filter((item) => !addedIds.has(String(item?.id)))
          .map((item) => (enrichedPrevious.get(String(item?.id)) as unknown as typeof item) || item)),
      },
    });
  };

  const exportJson = async (mode: 'share' | 'copy') => {
    const payload = buildCinemaJsonExport(itemsRef.current);
    try {
      if (mode === 'copy') {
        await Clipboard.setStringAsync(payload);
        showSnackbar({ message: tx(`${itemsRef.current.length} kaydın JSON yedeği panoya kopyalandı.`, `JSON backup of ${itemsRef.current.length} entries copied.`), tone: 'success' });
      } else {
        // A real .json file: a large backup as a share "message" can exceed Android's size limits.
        const result = await saveTextFile({ fileName: `sinema-yedek-${new Date().toISOString().slice(0, 10)}.json`, content: payload, mimeType: 'application/json' });
        if (result === 'saved') showSnackbar({ message: tx('JSON yedek dosyası kaydedildi.', 'JSON backup file saved.'), tone: 'success' });
      }
    } catch {
      showSnackbar({ message: tx('Dışa aktarma sırasında bir sorun oluştu.', 'Export failed.'), tone: 'error' });
    }
  };

  const exportText = async (mode: 'share' | 'copy') => {
    if (filteredItems.length === 0) {
      showSnackbar(tx('Dışa aktarılacak kayıt yok.', 'Nothing to export.'));
      return;
    }
    const payload = buildCinemaTextExport(filteredItems);
    try {
      if (mode === 'copy') {
        await Clipboard.setStringAsync(payload);
        showSnackbar({ message: tx(`${filteredItems.length} kayıt metin listesi olarak kopyalandı (puan/tarih içermez; tam yedek için JSON).`, `${filteredItems.length} entries copied as a text list (no ratings/dates; use JSON for a full backup).`), tone: 'success' });
      } else {
        await Share.share({ title: tx('Sinema metin listesi', 'Cinema text list'), message: payload });
      }
    } catch {
      showSnackbar({ message: tx('Dışa aktarma sırasında bir sorun oluştu.', 'Export failed.'), tone: 'error' });
    }
  };

  const confirmDeleteFiltered = () => {
    const ids = new Set(filteredItems.map((item) => item.id));
    if (ids.size === 0) return;
    Alert.alert(tx('Filtredekileri sil', 'Delete filtered'), tx(`Filtrede görünen ${ids.size} kayıt silinecek ve arşive taşınacak.`, `${ids.size} filtered entries will be deleted and archived.`), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => void deleteItems(ids) },
    ]);
  };

  const confirmDeleteAll = () => {
    const ids = new Set(itemsRef.current.map((item) => item.id));
    if (ids.size === 0) return;
    Alert.alert(tx('Tümünü sil', 'Delete all'), tx(`Listedeki ${ids.size} kaydın tamamı silinecek ve arşive taşınacak.`, `All ${ids.size} entries will be deleted and archived.`), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      {
        text: tx('Tümünü sil', 'Delete all'),
        style: 'destructive',
        onPress: () => {
          void deleteItems(ids);
          resetFilters();
        },
      },
    ]);
  };

  const findExisting = useCallback((suggestion: CinemaSuggestion) => itemsRef.current.find((item) => (
    (suggestion.tmdbId && item.tmdbId === suggestion.tmdbId && item.tmdbType === suggestion.tmdbType)
    || (suggestion.imdbId && item.imdbId === suggestion.imdbId)
    || (item.category === suggestion.category
      && item.title.toLocaleLowerCase('tr-TR') === suggestion.title.toLocaleLowerCase('tr-TR')
      && (!suggestion.year || !item.year || item.year.slice(0, 4) === suggestion.year.slice(0, 4)))
  )), []);

  const pickDiscover = (suggestion: CinemaSuggestion) => {
    const existing = findExisting(suggestion);
    if (existing) {
      setDetailsId(existing.id);
      return;
    }
    setEntry({
      visible: true,
      editing: null,
      prefill: {
        title: suggestion.title,
        category: suggestion.category,
        year: suggestion.year,
        coverUrl: suggestion.poster,
        genre: suggestion.genre,
        tmdbId: suggestion.tmdbId,
        tmdbType: suggestion.tmdbType,
        imdbId: suggestion.imdbId,
        status: 'İzleyeceğim',
      },
    });
  };

  /** One-tap "+ İzleyeceğim" from a director / actor view; undoable while the item is untouched. */
  const quickAddCredit = (credit: CinemaPersonCredit) => {
    const category = credit.tmdbType === 'tv' ? 'Dizi' : 'Film';
    const existing = findExisting({ key: `tmdb-${credit.tmdbType}-${credit.tmdbId}`, source: 'tmdb', title: credit.title, category, year: credit.year, tmdbId: credit.tmdbId, tmdbType: credit.tmdbType });
    if (existing) {
      showSnackbar(tx(`“${existing.title}” zaten listende (${existing.status}).`, `“${existing.title}” is already in your list (${statusEnglish(existing.status)}).`));
      return;
    }
    const now = Date.now();
    const added = normalizeCinemaItem({
      id: `${now}`,
      createdAt: now,
      title: credit.title,
      category,
      year: credit.year,
      coverUrl: credit.posterUrl,
      tmdbId: credit.tmdbId,
      tmdbType: credit.tmdbType,
      status: 'İzleyeceğim',
    });
    if (!added) return;
    if (!saveItems([added, ...itemsRef.current])) return;
    haptic('selection');
    showSnackbar({
      message: tx(`“${added.title}” İzleyeceğim listesine eklendi.`, `“${added.title}” added to your watchlist.`),
      tone: 'success',
      action: {
        label: tx('Geri al', 'Undo'),
        // Only removes it if nothing was changed on it since (never drops later edits).
        onAction: () => applyListChange((list) => list.filter((entryItem) => entryItem?.id !== added.id || JSON.stringify(entryItem) !== JSON.stringify(added))),
      },
    });
  };

  const openEntry = (editing: CinemaItem | null) => setEntry({ visible: true, editing, prefill: null });

  const handleConfirmDate = (date: Date) => {
    const target = datePicker;
    setDatePicker(null);
    if (!target) return;
    const current = itemsRef.current.find((item) => item.id === target.id);
    if (!current) return;
    const original = target.mode === 'start' ? current.startedAt : current.finishedAt;
    const picked = pickedDateToTimestamp(date, original);
    if (target.mode === 'start' && current.finishedAt && picked > current.finishedAt && !isSameDay(picked, current.finishedAt)) {
      showSnackbar({ message: tx('Başlama tarihi bitiş tarihinden sonra olamaz.', 'Start date cannot be after the finish date.'), tone: 'error' });
      return;
    }
    if (target.mode === 'finish' && current.startedAt && picked < current.startedAt && !isSameDay(picked, current.startedAt)) {
      showSnackbar({ message: tx('Bitiş tarihi başlama tarihinden önce olamaz.', 'Finish date cannot be before the start date.'), tone: 'error' });
      return;
    }
    const next: CinemaItem = target.mode === 'start'
      ? { ...current, startedAt: picked, status: current.status === 'İzleyeceğim' ? 'İzliyorum' : current.status }
      : { ...current, finishedAt: picked, status: 'İzledim' };
    saveItems(itemsRef.current.map((item) => (item.id === current.id ? next : item)));
  };

  // Stable handlers for the memoized cards.
  const handlersRef = useRef({ setStatusFor, advanceEpisode });
  handlersRef.current = { setStatusFor, advanceEpisode };
  const cardHandlers = useMemo<CinemaCardHandlers>(() => ({
    onOpen: (id) => setDetailsId(id),
    onAdvanceEpisode: (id) => handlersRef.current.advanceEpisode(id),
    onMenu: (id) => {
      haptic('light');
      setMenuItemId(id);
    },
    onCycleStatus: (id) => {
      const current = itemsRef.current.find((item) => item.id === id);
      if (current) handlersRef.current.setStatusFor(id, nextCinemaStatus(current.status));
    },
  }), []);

  const menuItem = menuItemId ? items.find((item) => item.id === menuItemId) || null : null;
  const detailsItem = detailsId ? items.find((item) => item.id === detailsId) || null : null;
  const datePickerItem = datePicker ? items.find((item) => item.id === datePicker.id) : undefined;

  const itemMenuEntries: MenuEntry[] = menuItem ? [
    { key: 'details', label: tx('Detaylar', 'Details'), icon: 'information-circle-outline', onPress: () => setDetailsId(menuItem.id) },
    { key: 'edit', label: tx('Düzenle', 'Edit'), icon: 'create-outline', onPress: () => openEntry(menuItem) },
    ...CINEMA_STATUSES.filter((status) => status !== menuItem.status).map((status, index): MenuEntry => ({
      key: `status-${status}`,
      label: `${tx('Durum', 'Status')}: ${tx(status, statusEnglish(status))}`,
      icon: status === 'İzledim' ? 'checkmark-done-outline' : status === 'İzliyorum' ? 'play-outline' : 'bookmark-outline',
      onPress: () => setStatusFor(menuItem.id, status),
      dividerBefore: index === 0,
    })),
    { key: 'start', label: menuItem.startedAt ? tx('Başlama tarihini değiştir', 'Change start date') : tx('Başlama tarihi seç', 'Set start date'), icon: 'calendar-outline', onPress: () => setDatePicker({ id: menuItem.id, mode: 'start' }), dividerBefore: true },
    { key: 'finish', label: menuItem.finishedAt ? tx('Bitiş tarihini değiştir', 'Change finish date') : tx('Bitiş tarihi seç', 'Set finish date'), icon: 'calendar-number-outline', onPress: () => setDatePicker({ id: menuItem.id, mode: 'finish' }) },
    ...(menuItem.startedAt || menuItem.finishedAt ? [{ key: 'clear-dates', label: tx('Tarihleri temizle', 'Clear dates'), icon: 'close-circle-outline' as const, onPress: () => clearDates(menuItem.id) }] : []),
    { key: 'fav', label: menuItem.isFavorite ? tx('Favorilerden çıkar', 'Remove favorite') : tx('Favorilere ekle', 'Add to favorites'), icon: menuItem.isFavorite ? 'heart-dislike-outline' : 'heart-outline', onPress: () => patchItem(menuItem.id, { isFavorite: !menuItem.isFavorite }), dividerBefore: true },
    { key: 'rewatch', label: menuItem.wouldRevisit ? tx('“Tekrar izlerim”i kaldır', 'Unmark rewatch') : tx('Tekrar izlerim', 'Would rewatch'), icon: 'repeat-outline', onPress: () => patchItem(menuItem.id, { wouldRevisit: !menuItem.wouldRevisit }) },
    { key: 'delete', label: tx('Sil', 'Delete'), icon: 'trash-outline', danger: true, onPress: () => void deleteItems(new Set([menuItem.id])), dividerBefore: true },
  ] : [];

  const pageMenuEntries: MenuEntry[] = [
    { key: 'import', label: tx('İçe aktar (metin / JSON)', 'Import (text / JSON)'), icon: 'download-outline', onPress: () => setImportVisible(true) },
    { key: 'json-share', label: Platform.OS === 'android' ? tx('JSON yedeğini dosyaya kaydet (tüm alanlar)', 'Save JSON backup file (all fields)') : tx('JSON yedeği paylaş (tüm alanlar)', 'Share JSON backup (all fields)'), icon: 'share-outline', onPress: () => void exportJson('share'), disabled: items.length === 0, dividerBefore: true },
    { key: 'json-copy', label: tx('JSON yedeğini kopyala', 'Copy JSON backup'), icon: 'copy-outline', onPress: () => void exportJson('copy'), disabled: items.length === 0 },
    { key: 'text-share', label: tx('Metin listesi paylaş (filtredekiler)', 'Share text list (filtered)'), icon: 'list-outline', onPress: () => void exportText('share'), disabled: filteredItems.length === 0 },
    { key: 'text-copy', label: tx('Metin listesini kopyala', 'Copy text list'), icon: 'clipboard-outline', onPress: () => void exportText('copy'), disabled: filteredItems.length === 0 },
    { key: 'delete-filtered', label: `${tx('Filtredekileri sil', 'Delete filtered')} (${filteredItems.length})`, icon: 'trash-outline', danger: true, onPress: confirmDeleteFiltered, disabled: filteredItems.length === 0 || !filtersActive, dividerBefore: true },
    { key: 'delete-all', label: tx('Tümünü sil', 'Delete all'), icon: 'alert-circle-outline', danger: true, onPress: confirmDeleteAll, disabled: items.length === 0 },
  ];

  const pickerEntries: MenuEntry[] = pickerSheet === 'sort'
    ? CINEMA_SORT_OPTIONS.map((option) => ({
      key: option.key,
      label: tx(option.tr, option.en),
      icon: prefs.sortBy === option.key ? 'checkmark-circle' : 'ellipse-outline',
      onPress: () => updatePrefs({ sortBy: option.key }),
    }))
    : pickerSheet === 'genre'
      ? [
        { key: 'Tümü', label: tx('Tüm türler', 'All genres'), icon: prefs.genreFilter === 'Tümü' ? 'checkmark-circle' : 'ellipse-outline', onPress: () => updatePrefs({ genreFilter: 'Tümü' }) },
        ...genreOptions.map(([name, count]): MenuEntry => ({
          key: name,
          label: `${translateGenreToken(name, language)} (${count})`,
          icon: prefs.genreFilter === name ? 'checkmark-circle' : 'ellipse-outline',
          onPress: () => updatePrefs({ genreFilter: name }),
        })),
      ]
      : [];

  const sortLabel = CINEMA_SORT_OPTIONS.find((option) => option.key === prefs.sortBy);

  const listHeader = (
    <View style={styles.headerBlock}>
      <AppHeader title={tx('Sinema', 'Cinema')} icon="film-outline" subtitle={tx(`${items.length} kayıt · ${stats.byStatus['İzleyeceğim']} izlenecek · ${stats.byStatus['İzliyorum']} izleniyor · ${stats.byStatus['İzledim']} izlendi`, `${items.length} entries · ${stats.byStatus['İzleyeceğim']} to watch · ${stats.byStatus['İzliyorum']} watching · ${stats.byStatus['İzledim']} watched`)} />

      <View style={styles.actionRow}>
        <AppButton title={tx('Ekle', 'Add')} onPress={() => openEntry(null)} leftIcon={<Ionicons name="add" size={20} color="#FFFFFF" />} style={styles.flex1} />
        <AppButton
          title={tx('Keşfet', 'Discover')}
          variant="secondary"
          onPress={() => setDiscoverVisible((current) => !current)}
          leftIcon={<Ionicons name={discoverVisible ? 'sparkles' : 'sparkles-outline'} size={18} color="#FFFFFF" />}
          style={styles.flex1}
        />
        <Pressable style={({ pressed }) => [styles.roundButton, pressed ? styles.pressed : null]} onPress={() => setPageMenuVisible(true)} accessibilityRole="button" accessibilityLabel={tx('Diğer işlemler', 'More actions')} hitSlop={4}>
          <Ionicons name="ellipsis-horizontal" size={22} color={sinemaColors.textPrimary} />
        </Pressable>
      </View>
      {items.length ? (
        <AppButton
          title={tx('Bu akşam ne izlesem?', 'What to watch tonight?')}
          variant="secondary"
          onPress={() => setTonightVisible(true)}
          leftIcon={<Ionicons name="dice-outline" size={18} color="#FFFFFF" />}
        />
      ) : null}

      <View style={styles.statsGrid}>
        <View style={styles.statTile}>
          <SText style={styles.statLabel}>{tx('Bu yıl izlenen', 'Watched this year')}</SText>
          <SText style={styles.statValue}>{stats.watchedThisYear}</SText>
          <SText style={styles.statHint}>{tx('Bu ay', 'This month')}: {stats.watchedThisMonth}</SText>
        </View>
        <View style={styles.statTile}>
          <SText style={styles.statLabel}>{tx('Ortalama puanım', 'My average')}</SText>
          <SText style={styles.statValue}>{stats.averageRating ?? '–'}</SText>
          <SText style={styles.statHint}>{tx(`${stats.ratingCount} puanlı`, `${stats.ratingCount} rated`)}</SText>
        </View>
        <View style={styles.statTile}>
          <SText style={styles.statLabel}>{tx('İzlenen film süresi', 'Movie time watched')}</SText>
          <SText style={styles.statValue}>{formatTotalMinutes(stats.filmMinutes, tx)}</SText>
        </View>
        <View style={styles.statTile}>
          <SText style={styles.statLabel}>{tx('En çok türler', 'Top genres')}</SText>
          <SText style={styles.statValueText} numberOfLines={2}>{stats.topGenres.length ? stats.topGenres.join(', ') : '–'}</SText>
        </View>
      </View>

      {discoverVisible ? (
        <CinemaDiscoverSection
          initial={{ type: prefs.categoryFilter, genre: prefs.genreFilter }}
          isInList={(suggestion) => Boolean(findExisting(suggestion))}
          onPick={pickDiscover}
          onClose={() => setDiscoverVisible(false)}
        />
      ) : null}

      <View style={styles.panel}>
        <AppInput style={styles.input} placeholder={tx('Listede ara (ad, tür, yıl, not)…', 'Search the list…')} value={search} onChangeText={setSearch} returnKeyType="search" clearButtonMode="while-editing" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow} keyboardShouldPersistTaps="handled">
          {(['Tümü', ...CINEMA_STATUSES] as const).map((status) => (
            <Chip key={status} label={tx(status, statusEnglish(status))} count={statusCounts[status] || 0} active={prefs.statusFilter === status} onPress={() => updatePrefs({ statusFilter: status })} />
          ))}
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow} keyboardShouldPersistTaps="handled">
          {(['Tümü', 'Film', 'Dizi'] as const).map((category) => (
            <Chip key={category} label={category === 'Tümü' ? tx('Film + Dizi', 'All types') : tx(category, category === 'Film' ? 'Movie' : 'Series')} active={prefs.categoryFilter === category} onPress={() => updatePrefs({ categoryFilter: category })} />
          ))}
          <Chip icon="pricetags-outline" label={prefs.genreFilter === 'Tümü' ? tx('Tür', 'Genre') : translateGenreToken(prefs.genreFilter, language)} active={prefs.genreFilter !== 'Tümü'} onPress={() => setPickerSheet('genre')} />
          <Chip icon={prefs.favoritesOnly ? 'heart' : 'heart-outline'} label={tx('Favoriler', 'Favorites')} active={prefs.favoritesOnly} onPress={() => updatePrefs({ favoritesOnly: !prefs.favoritesOnly })} />
        </ScrollView>
        <View style={styles.actionRow}>
          <Chip icon="swap-vertical-outline" label={sortLabel ? tx(sortLabel.tr, sortLabel.en) : tx('Sırala', 'Sort')} onPress={() => setPickerSheet('sort')} accessibilityLabel={tx('Sıralama', 'Sort')} />
          <View style={styles.flex1} />
          <Chip icon="list-outline" label="" active={prefs.view === 'list'} onPress={() => updatePrefs({ view: 'list' })} accessibilityLabel={tx('Liste görünümü', 'List view')} />
          <Chip icon="grid-outline" label="" active={prefs.view === 'grid'} onPress={() => updatePrefs({ view: 'grid' })} accessibilityLabel={tx('Afiş görünümü', 'Poster grid')} />
        </View>
        {filtersActive ? (
          <Pressable onPress={resetFilters} accessibilityRole="button" hitSlop={6} style={{ alignSelf: 'flex-start' }}>
            <SText style={styles.link}>{tx('Filtreleri temizle', 'Clear filters')}</SText>
          </Pressable>
        ) : null}
      </View>
      {isLoadingItems ? <ActivityIndicator size="small" color={sinemaColors.accent} /> : null}
    </View>
  );

  const listEmpty = isLoadingItems ? null : items.length === 0 ? (
    <View style={styles.emptyBox}>
      <SText style={styles.emptyTitle}>{tx('Listen boş.', 'Your list is empty.')}</SText>
      <SText style={[styles.muted, { textAlign: 'center' }]}>{tx('İzlediğin ya da izlemek istediğin bir film/dizi ekleyerek başla.', 'Start by adding a movie or series.')}</SText>
      <View style={styles.actionRow}>
        <AppButton title={tx('Ekle', 'Add')} onPress={() => openEntry(null)} size="sm" />
        <AppButton title={tx('İçe aktar', 'Import')} variant="secondary" onPress={() => setImportVisible(true)} size="sm" />
      </View>
    </View>
  ) : (
    <View style={styles.emptyBox}>
      <SText style={styles.muted}>{tx('Bu filtrelerle kayıt yok.', 'No entries match these filters.')}</SText>
      <AppButton title={tx('Filtreleri temizle', 'Clear filters')} variant="secondary" size="sm" onPress={resetFilters} />
    </View>
  );

  const listFooter = hasMore ? (
    <AppButton
      title={`${tx('Daha fazla göster', 'Show more')} (${filteredItems.length - visibleItems.length})`}
      variant="secondary"
      onPress={() => setVisibleCount((current) => current + CINEMA_PAGE_SIZE)}
    />
  ) : null;

  const isGrid = prefs.view === 'grid';

  return (
    <AppScreen contentStyle={styles.screenContent}>
      <FlatList
        key={isGrid ? 'grid' : 'list'}
        data={visibleItems}
        keyExtractor={(item) => item.id}
        numColumns={isGrid ? 2 : 1}
        columnWrapperStyle={isGrid ? styles.gridRow : undefined}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={listFooter}
        onEndReached={hasMore ? () => setVisibleCount((current) => current + CINEMA_PAGE_SIZE) : undefined}
        onEndReachedThreshold={0.6}
        renderItem={({ item }) => <CinemaCard item={item} view={prefs.view} handlers={cardHandlers} />}
      />

      <MenuSheet visible={menuItem !== null} title={menuItem?.title} entries={itemMenuEntries} onClose={() => setMenuItemId(null)} />
      <MenuSheet visible={pageMenuVisible} entries={pageMenuEntries} onClose={() => setPageMenuVisible(false)} />
      <MenuSheet visible={pickerSheet !== null} title={pickerSheet === 'sort' ? tx('Sırala', 'Sort') : tx('Tür', 'Genre')} entries={pickerEntries} onClose={() => setPickerSheet(null)} />

      <CinemaEntrySheet
        visible={entry.visible}
        editing={entry.editing}
        prefill={entry.prefill}
        items={items}
        onClose={() => setEntry({ visible: false, editing: null, prefill: null })}
        onSubmit={handleEntrySubmit}
      />

      <CinemaDetailsSheet
        item={entry.visible ? null : detailsItem}
        allItems={items}
        onOpenItem={(next) => setDetailsId(next.id)}
        onQuickAdd={quickAddCredit}
        onClose={() => setDetailsId(null)}
        onPatch={(id, patch, message) => {
          patchItem(id, patch);
          if (message) showSnackbar({ message, tone: 'success' });
        }}
        onEdit={(item) => {
          setDetailsId(null);
          // Read the latest copy: the sheet may have just committed a note.
          setTimeout(() => openEntry(itemsRef.current.find((entryItem) => entryItem.id === item.id) || item), MODAL_SWITCH_DELAY_MS);
        }}
        onCycleStatus={(id) => {
          const current = itemsRef.current.find((item) => item.id === id);
          if (current) setStatusFor(id, nextCinemaStatus(current.status));
        }}
        onSetProgress={setProgressFor}
      />

      <TonightPickerSheet
        visible={tonightVisible}
        items={items}
        onClose={() => setTonightVisible(false)}
        onStart={(item) => {
          setStatusFor(item.id, 'İzliyorum');
          showSnackbar({ message: tx(`“${item.title}” izleniyor olarak işaretlendi. İyi seyirler!`, `“${item.title}” marked as watching. Enjoy!`), tone: 'success' });
        }}
        onOpenDetails={(item) => {
          // iOS cannot present the details sheet while this one is still dismissing.
          setTimeout(() => { if (mountedRef.current) setDetailsId(item.id); }, MODAL_SWITCH_DELAY_MS);
        }}
      />

      <CinemaImportSheet visible={importVisible} items={items} onClose={() => setImportVisible(false)} onApply={handleImportApply} />

      <DateTimePickerModal
        isVisible={datePicker !== null}
        mode="date"
        date={new Date((datePicker?.mode === 'start' ? datePickerItem?.startedAt : datePickerItem?.finishedAt) || Date.now())}
        minimumDate={datePicker?.mode === 'finish' && datePickerItem?.startedAt ? new Date(datePickerItem.startedAt) : undefined}
        maximumDate={datePicker?.mode === 'start' && datePickerItem?.finishedAt ? new Date(datePickerItem.finishedAt) : undefined}
        onCancel={() => setDatePicker(null)}
        onConfirm={handleConfirmDate}
      />
    </AppScreen>
  );
}
