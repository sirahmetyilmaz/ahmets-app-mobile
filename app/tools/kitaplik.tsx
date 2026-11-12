import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, InteractionManager, Modal, Platform, Pressable, ScrollView, Share, Text, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

import { BookActionSheet, BookCard, BookPageSheet, type BookMenuAction } from '@/components/screens/kitaplik/BookCard';
import { BookFormSheet, type BookFormTarget, type BookFormValues } from '@/components/screens/kitaplik/BookFormSheet';
import { BulkImportSheet } from '@/components/screens/kitaplik/BulkImportSheet';
import { DiscoverSheet } from '@/components/screens/kitaplik/DiscoverSheet';
import {
  BOOKS_PAGE_SIZE, BOOKS_STORAGE_KEY, BOOK_CATEGORY_PRESETS, BOOK_GOAL_STORAGE_KEY, BOOK_UI_PREFS_KEY, SORT_MODES,
  STATUS_FILTERS, STORAGE_WRITE_DELAY_MS, addBookPages, applyBookCurrentPage, applyBookStatus, bookDatesDropped, getBookReadingProgress, readBookCurrentPage, bookIdentityKey, bookMatchesCategory, bookMatchesSearch,
  buildBooksJsonExport, clearBookDate, computeBookStats, formatBooksAsText, getBookCategoryKeys, getBookStatusLabel, getGoalForYear,
  getNextStatus, getSortLabel, mergeImportedBooks, normalizeBook, normalizeBookList, normalizeBookPageCount, normalizePersonalRating,
  parseBookGoalState, parseBooksJson, parseBulkBookText, parseUiPrefs, setBookDate, sortBooks, withGoalForYear,
  type BookGoalState, type BookItem, type BookStatus, type BookSuggestion, type CoverLanguage, type SortMode, type StatusFilter,
} from '@/components/screens/kitaplik/KitaplikScreenModel';
import { kitaplikColors, styles } from '@/components/screens/kitaplik/KitaplikScreenStyles';
import { GoalModal, KitaplikStatsCard } from '@/components/screens/kitaplik/KitaplikStats';
import { KChip, SheetButton } from '@/components/screens/kitaplik/KitaplikUi';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { appendArchiveItems, createArchiveItem } from '@/utils/archive';
import { haptic } from '@/utils/haptics';
import { getStorageItem, getStorageJson, setStorageJson } from '@/utils/storage';

type StoredBooksRead = { ok: true; list: unknown[] } | { ok: false };

/**
 * Reads the stored library without a fallback: a missing key is an empty library, but a value that
 * exists and cannot be read (or a failed read) is NOT — callers must then never write over it.
 */
const readStoredBooks = async (): Promise<StoredBooksRead> => {
  try {
    const raw = await getStorageItem(BOOKS_STORAGE_KEY);
    if (raw === null || raw.trim() === '') return { ok: true, list: [] };
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return { ok: true, list: parsed };
    if (parsed === null) return { ok: true, list: [] };
    return { ok: false };
  } catch {
    return { ok: false };
  }
};

const archiveDeletedBookItems = async (items: BookItem[]) => {
  await appendArchiveItems(...items.map((book) => createArchiveItem({
    source: 'book',
    reason: 'deleted',
    title: book.title,
    description: book.author,
    originalId: book.id,
    payload: book,
  })));
};

/** Undo taps can outlive the screen; they then write to storage and tell a newly opened screen to reload. */
const booksRestoredListeners = new Set<() => void>();
const notifyBooksRestored = () => booksRestoredListeners.forEach((listener) => listener());

/** Opening another modal while a sheet is still fading out is unreliable on iOS. */
const afterSheetClose = (action: () => void) => {
  if (Platform.OS === 'ios') setTimeout(action, 350);
  else action();
};

/** Puts removed books back in their original order, keeping any edits made since then. */
const restoreRemovedInto = (removed: BookItem[], originalOrder: BookItem[]) => (current: BookItem[]) => {
  const currentById = new Map(current.map((book) => [book.id, book]));
  const missingById = new Map(removed.filter((book) => !currentById.has(book.id)).map((book) => [book.id, book]));
  if (missingById.size === 0) return current;
  const originalIds = new Set(originalOrder.map((book) => book.id));
  const addedSince = current.filter((book) => !originalIds.has(book.id));
  const merged = originalOrder
    .map((book) => currentById.get(book.id) ?? missingById.get(book.id))
    .filter((book): book is BookItem => Boolean(book));
  return [...addedSince, ...merged];
};

export default function KitaplikScreen() {
  const { tx, language, translateText } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  const [books, setBooks] = useState<BookItem[]>([]);
  // Latest books for the memoized callbacks (so they never act on a stale list).
  const booksRef = useRef<BookItem[]>(books);
  const [isLoading, setIsLoading] = useState(true);
  // True once the stored library was read successfully; until then nothing may be written,
  // because any list built now would start from [] and wipe the library.
  const loadedRef = useRef(false);
  const [booksLoaded, setBooksLoaded] = useState(false);
  const mountedRef = useRef(true);
  const pendingBooksRef = useRef<BookItem[] | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('Tümü');
  const [categoryFilter, setCategoryFilter] = useState('Tümü');
  const [sortBy, setSortBy] = useState<SortMode>('newest');
  const [coverLanguage, setCoverLanguage] = useState<CoverLanguage>('all');
  const [discoverSubject, setDiscoverSubject] = useState('');
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(BOOKS_PAGE_SIZE);
  const [coverLoadErrors, setCoverLoadErrors] = useState<Record<string, true>>({});

  const formSessionRef = useRef(0);
  const [formTarget, setFormTarget] = useState<BookFormTarget | null>(null);
  const [menuBookId, setMenuBookId] = useState<string | null>(null);
  const [pageBookId, setPageBookId] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [goalState, setGoalState] = useState<BookGoalState>({ goals: {} });
  const [datePicker, setDatePicker] = useState<{ bookId: string; field: 'startedAt' | 'finishedAt' } | null>(null);

  useEffect(() => {
    booksRef.current = books;
  }, [books]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /* ---------------- Loading & persistence ---------------- */

  useEffect(() => {
    let isMounted = true;
    const task = InteractionManager.runAfterInteractions(() => {
      void (async () => {
        try {
          const result = await readStoredBooks();
          if (!isMounted) return;
          if (!result.ok) {
            // Stored data exists but is unreadable: keep the screen read-only so it is never overwritten.
            showSnackbar({ message: tx('Kitaplık verileri okunamadı; veriyi korumak için değişiklikler kapalı.', 'Library data could not be read; editing is disabled to protect it.'), tone: 'error' });
            return;
          }
          // An edit made while loading wins (edits are disabled until loaded, so this is only a safety net).
          if (!pendingBooksRef.current) {
            const normalized = normalizeBookList(result.list);
            booksRef.current = normalized;
            setBooks(normalized);
          }
          loadedRef.current = true;
          setBooksLoaded(true);
        } catch {
          if (isMounted) showSnackbar({ message: tx('Kitaplık verileri yüklenemedi.', 'Library data could not be loaded.'), tone: 'error' });
        } finally {
          if (isMounted) setIsLoading(false);
        }
      })();
    });
    void (async () => {
      try {
        const [rawPrefs, rawGoal] = await Promise.all([
          AsyncStorage.getItem(BOOK_UI_PREFS_KEY),
          getStorageJson<unknown>(BOOK_GOAL_STORAGE_KEY, null),
        ]);
        if (!isMounted) return;
        const prefs = parseUiPrefs(rawPrefs ? JSON.parse(rawPrefs) : null);
        if (prefs.statusFilter) setStatusFilter(prefs.statusFilter);
        if (prefs.categoryFilter) setCategoryFilter(prefs.categoryFilter);
        if (prefs.sortBy) setSortBy(prefs.sortBy);
        if (prefs.coverLanguage) setCoverLanguage(prefs.coverLanguage);
        if (prefs.discoverSubject) setDiscoverSubject(prefs.discoverSubject);
        setGoalState(parseBookGoalState(rawGoal));
      } catch {
        // Remembered filters are a convenience only.
      } finally {
        if (isMounted) setPrefsLoaded(true);
      }
    })();

    return () => {
      isMounted = false;
      task.cancel();
    };
    // Only load once on mount; a language change must not re-read storage over unsaved edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!prefsLoaded) return;
    void AsyncStorage.setItem(BOOK_UI_PREFS_KEY, JSON.stringify({ statusFilter, categoryFilter, sortBy, coverLanguage, discoverSubject })).catch(() => undefined);
  }, [categoryFilter, coverLanguage, discoverSubject, prefsLoaded, sortBy, statusFilter]);

  const reloadBooksFromStorage = useCallback(() => {
    if (pendingBooksRef.current) return;
    void readStoredBooks().then((result) => {
      // An edit made while reading wins; it is uploaded and merged by the sync engine.
      // An unreadable value is ignored (the current list stays; writes stay blocked if never loaded).
      if (!result.ok || pendingBooksRef.current || !mountedRef.current) return;
      const normalized = normalizeBookList(result.list);
      booksRef.current = normalized;
      setBooks(normalized);
      if (!loadedRef.current) {
        loadedRef.current = true;
        setBooksLoaded(true);
        setIsLoading(false);
      }
    });
  }, []);

  useCloudDataReload([BOOKS_STORAGE_KEY], reloadBooksFromStorage);
  useCloudDataReload([BOOK_GOAL_STORAGE_KEY], () => {
    void getStorageJson<unknown>(BOOK_GOAL_STORAGE_KEY, null).then((raw) => {
      if (mountedRef.current) setGoalState(parseBookGoalState(raw));
    });
  });

  useEffect(() => {
    booksRestoredListeners.add(reloadBooksFromStorage);
    return () => {
      booksRestoredListeners.delete(reloadBooksFromStorage);
    };
  }, [reloadBooksFromStorage]);

  const flushPendingBooks = useCallback(() => {
    const snapshot = pendingBooksRef.current;
    if (!snapshot) return;
    pendingBooksRef.current = null;
    saveQueueRef.current = saveQueueRef.current
      .catch(() => undefined)
      .then(() => setStorageJson(BOOKS_STORAGE_KEY, snapshot));
  }, []);

  const scheduleBooksPersist = useCallback((nextBooks: BookItem[]) => {
    pendingBooksRef.current = nextBooks;
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = null;
      flushPendingBooks();
    }, STORAGE_WRITE_DELAY_MS);
  }, [flushPendingBooks]);

  const saveBooks = useCallback((nextBooks: BookItem[]) => {
    // Never persist a list built before the stored library was read.
    if (!loadedRef.current) return;
    booksRef.current = nextBooks;
    setBooks(nextBooks);
    scheduleBooksPersist(nextBooks);
  }, [scheduleBooksPersist]);

  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      if (pendingBooksRef.current) {
        const snapshot = pendingBooksRef.current;
        pendingBooksRef.current = null;
        saveQueueRef.current = saveQueueRef.current.catch(() => undefined).then(() => setStorageJson(BOOKS_STORAGE_KEY, snapshot));
      }
    };
  }, []);

  /** Applies a list update; when the screen is gone (late undo tap) it goes straight to storage. */
  const mutateBooks = useCallback((updater: (list: BookItem[]) => BookItem[]) => {
    if (mountedRef.current) {
      saveBooks(updater(booksRef.current));
      return;
    }
    saveQueueRef.current = saveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        // A failed or unreadable read must not look like an empty library (that would wipe it).
        const result = await readStoredBooks();
        if (!result.ok) return;
        await setStorageJson(BOOKS_STORAGE_KEY, updater(normalizeBookList(result.list)));
        notifyBooksRestored();
      });
  }, [saveBooks]);

  const restoreSnapshot = useCallback((snapshot: BookItem) => {
    mutateBooks((list) => (list.some((book) => book.id === snapshot.id) ? list.map((book) => (book.id === snapshot.id ? snapshot : book)) : list));
  }, [mutateBooks]);

  /** Changes one book; if the change removed a date (or `message` says so), offers "Geri al". */
  const changeBook = useCallback((id: string, transform: (book: BookItem) => BookItem, message?: (before: BookItem, after: BookItem) => string | null) => {
    const current = booksRef.current.find((book) => book.id === id);
    if (!current) return;
    const next = normalizeBook(transform(current)) || current;
    saveBooks(booksRef.current.map((book) => (book.id === id ? next : book)));
    const text = message
      ? message(current, next)
      : bookDatesDropped(current, next)
        ? tx(`“${next.title}”: durum ${next.status}, tarihler temizlendi.`, `“${next.title}”: status ${getBookStatusLabel(next.status, tx)}, dates cleared.`)
        : null;
    if (text) showSnackbar({ message: text, action: { label: tx('Geri al', 'Undo'), onAction: () => restoreSnapshot(current) } });
  }, [restoreSnapshot, saveBooks, showSnackbar, tx]);

  const deleteBooksWithUndo = useCallback((targetIds: Set<string>) => {
    const snapshot = booksRef.current;
    const removed = snapshot.filter((book) => targetIds.has(book.id));
    if (removed.length === 0) return;
    saveBooks(snapshot.filter((book) => !targetIds.has(book.id)));
    showSnackbar({
      message: removed.length === 1 ? tx(`“${removed[0].title}” silindi.`, `“${removed[0].title}” deleted.`) : tx(`${removed.length} kitap silindi.`, `${removed.length} books deleted.`),
      action: { label: tx('Geri al', 'Undo'), onAction: () => mutateBooks(restoreRemovedInto(removed, snapshot)) },
    });
    void archiveDeletedBookItems(removed).catch(() => undefined);
  }, [mutateBooks, saveBooks, showSnackbar, tx]);

  /* ---------------- Derived data ---------------- */

  const stats = useMemo(() => computeBookStats(books), [books]);
  const currentGoal = getGoalForYear(goalState, stats.currentYear);
  const libraryKeys = useMemo(() => new Set(books.map((book) => bookIdentityKey(book.title, book.author))), [books]);

  const liveCounts = useMemo(() => {
    const statusCounts: Record<string, number> = { Tümü: 0, 'Okuyacağım': 0, Okuyorum: 0, Okudum: 0 };
    const categoryCounts = new Map<string, number>();
    let categoryTotal = 0;
    books.forEach((book) => {
      if (!bookMatchesSearch(book, search)) return;
      if (categoryFilter === 'Tümü' || bookMatchesCategory(book, categoryFilter)) {
        statusCounts['Tümü'] += 1;
        statusCounts[book.status] = (statusCounts[book.status] || 0) + 1;
      }
      if (statusFilter === 'Tümü' || book.status === statusFilter) {
        categoryTotal += 1;
        getBookCategoryKeys(book.category).forEach((key) => categoryCounts.set(key, (categoryCounts.get(key) || 0) + 1));
      }
    });
    return { statusCounts, categoryCounts, categoryTotal };
  }, [books, categoryFilter, search, statusFilter]);

  /** Presets first (only those with books), then custom categories; the active one always stays visible. */
  const categoryChips = useMemo(() => {
    const allKeys = new Set<string>();
    books.forEach((book) => getBookCategoryKeys(book.category).forEach((key) => allKeys.add(key)));
    const presets = BOOK_CATEGORY_PRESETS.filter((preset) => allKeys.has(preset));
    const custom = Array.from(allKeys).filter((key) => !(BOOK_CATEGORY_PRESETS as readonly string[]).includes(key)).sort((a, b) => a.localeCompare(b, 'tr'));
    const list: string[] = [...presets, ...custom];
    if (categoryFilter !== 'Tümü' && !list.some((key) => key.toLocaleLowerCase('tr-TR') === categoryFilter.toLocaleLowerCase('tr-TR'))) list.unshift(categoryFilter);
    return list;
  }, [books, categoryFilter]);

  const filteredBooks = useMemo(() => sortBooks(
    books.filter((book) => (statusFilter === 'Tümü' || book.status === statusFilter)
      && (categoryFilter === 'Tümü' || bookMatchesCategory(book, categoryFilter))
      && bookMatchesSearch(book, search)),
    sortBy,
  ), [books, categoryFilter, search, sortBy, statusFilter]);

  useEffect(() => {
    setVisibleCount(BOOKS_PAGE_SIZE);
  }, [search, statusFilter, categoryFilter, sortBy]);

  const visibleBooks = useMemo(() => filteredBooks.slice(0, visibleCount), [filteredBooks, visibleCount]);
  const hasMoreBooks = visibleCount < filteredBooks.length;
  const filtersActive = statusFilter !== 'Tümü' || categoryFilter !== 'Tümü' || search.trim() !== '';

  const resetFilters = () => {
    setStatusFilter('Tümü');
    setCategoryFilter('Tümü');
    setSearch('');
  };

  /* ---------------- Card & menu handlers ---------------- */

  const openForm = useCallback((target: Omit<BookFormTarget, 'session'>) => {
    formSessionRef.current += 1;
    setFormTarget({ ...target, session: formSessionRef.current });
  }, []);

  const handleCardPress = useCallback((book: BookItem) => openForm({ editingId: book.id }), [openForm]);
  const handleOpenMenu = useCallback((bookId: string) => {
    haptic('light');
    setMenuBookId(bookId);
  }, []);
  const handleCoverError = useCallback((bookId: string) => {
    setCoverLoadErrors((prev) => (prev[bookId] ? prev : { ...prev, [bookId]: true }));
  }, []);
  const handleCycleStatus = useCallback((bookId: string) => {
    haptic('selection');
    changeBook(bookId, (book) => applyBookStatus(book, getNextStatus(book.status)));
  }, [changeBook]);

  /** Saves a new current page; offers (never forces) "Okudum" when the last page is reached. */
  const updateCurrentPage = useCallback((id: string, transform: (book: BookItem) => BookItem) => {
    if (!loadedRef.current) return;
    const current = booksRef.current.find((book) => book.id === id);
    if (!current) return;
    const next = normalizeBook(transform(current)) || current;
    if (readBookCurrentPage(next) === readBookCurrentPage(current) && next.status === current.status) return;
    saveBooks(booksRef.current.map((book) => (book.id === id ? next : book)));
    const before = getBookReadingProgress(current);
    const after = getBookReadingProgress(next);
    if (after.reachedEnd && !before.reachedEnd && next.status !== 'Okudum') {
      showSnackbar({
        message: tx(`“${next.title}”: son sayfaya geldin. “Okudum” olarak işaretlensin mi?`, `“${next.title}”: last page reached. Mark it as read?`),
        action: {
          label: tx('Okudum yap', 'Mark read'),
          onAction: () => mutateBooks((list) => list.map((book) => (book.id === id ? normalizeBook(applyBookStatus(book, 'Okudum')) || book : book))),
        },
      });
    } else if (next.status !== current.status) {
      showSnackbar({
        message: tx(`“${next.title}”: durum ${next.status}.`, `“${next.title}”: status ${getBookStatusLabel(next.status, tx)}.`),
        action: { label: tx('Geri al', 'Undo'), onAction: () => restoreSnapshot(current) },
      });
    }
  }, [mutateBooks, restoreSnapshot, saveBooks, showSnackbar, tx]);

  const handleAddPages = useCallback((bookId: string, delta: number) => {
    updateCurrentPage(bookId, (book) => addBookPages(book, delta));
  }, [updateCurrentPage]);

  const handleFinishBook = useCallback((bookId: string) => {
    haptic('selection');
    changeBook(bookId, (book) => applyBookStatus(book, 'Okudum'), (before, after) => (
      before.status !== after.status ? tx(`“${after.title}” okundu olarak işaretlendi.`, `“${after.title}” marked as read.`) : null
    ));
  }, [changeBook, tx]);

  const confirmDelete = (book: BookItem) => {
    Alert.alert(tx('Kitabı sil', 'Delete book'), tx(`“${book.title}” silinsin mi? (Arşive taşınır, geri alınabilir.)`, `Delete “${book.title}”? (Moved to the archive, can be undone.)`), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => deleteBooksWithUndo(new Set([book.id])) },
    ]);
  };

  const handleMenuAction = (book: BookItem, action: BookMenuAction) => {
    if (action.type === 'edit') afterSheetClose(() => openForm({ editingId: book.id }));
    else if (action.type === 'status') changeBook(book.id, (item) => applyBookStatus(item, action.status));
    else if (action.type === 'date') afterSheetClose(() => setDatePicker({ bookId: book.id, field: action.field }));
    else if (action.type === 'clearDate') {
      changeBook(book.id, (item) => clearBookDate(item, action.field), (before, after) => {
        const what = action.field === 'startedAt' ? tx('Başlama tarihi silindi', 'Start date cleared') : tx('Bitiş tarihi silindi', 'Finish date cleared');
        return before.status !== after.status ? `${what} • ${getBookStatusLabel(after.status, tx)}` : what;
      });
    } else if (action.type === 'toggle') {
      changeBook(book.id, (item) => (action.field === 'isFavorite' ? { ...item, isFavorite: !item.isFavorite } : { ...item, wouldRevisit: !item.wouldRevisit }));
    } else if (action.type === 'page') afterSheetClose(() => setPageBookId(book.id));
    else if (action.type === 'delete') afterSheetClose(() => confirmDelete(book));
  };

  const datePickerBook = datePicker ? books.find((book) => book.id === datePicker.bookId) : undefined;

  const handleDateConfirm = (date: Date) => {
    const target = datePicker;
    setDatePicker(null);
    if (!target) return;
    changeBook(target.bookId, (book) => setBookDate(book, target.field, date.getTime()), (before, after) => (
      before.status !== after.status ? tx(`Durum: ${after.status}`, `Status: ${getBookStatusLabel(after.status, tx)}`) : null
    ));
  };

  /* ---------------- Add / edit ---------------- */

  const editingBook = formTarget?.editingId ? books.find((book) => book.id === formTarget.editingId) || null : null;

  const submitForm = (values: BookFormValues): string | null => {
    if (!loadedRef.current) return tx('Kitaplık henüz yüklenmedi; biraz sonra tekrar dene.', 'The library has not loaded yet; try again in a moment.');
    const editingId = formTarget?.editingId || null;
    const previous = editingId ? booksRef.current.find((book) => book.id === editingId) || null : null;
    // The book was removed meanwhile (e.g. deleted on another device): never re-create it as a duplicate.
    if (editingId && !previous) {
      return tx('Bu kitap bu arada silinmiş (başka bir cihazdan olabilir). Değişiklikler kaydedilmedi; gerekiyorsa formu kapatıp kitabı yeniden ekle.', 'This book was deleted meanwhile (possibly on another device). Changes were not saved; close the form and add it again if needed.');
    }
    const isEdit = Boolean(previous);
    const hideRatingForNew = !isEdit && values.status === 'Okuyacağım';
    if (!hideRatingForNew && values.rating.trim() && normalizePersonalRating(values.rating) === undefined) {
      return tx('Puan 0 ile 10 arasında olmalı (ör. 8.1).', 'Rating must be between 0 and 10 (e.g. 8.1).');
    }
    const normalized = normalizeBook({
      ...(previous || {}),
      id: previous?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      title: values.title,
      author: values.author,
      category: values.category.trim() || 'Genel',
      publisher: values.publisher,
      coverUrl: values.coverUrl,
      note: values.note,
      pageCount: normalizeBookPageCount(values.pageCount),
      status: values.status,
      personalRating: hideRatingForNew ? undefined : normalizePersonalRating(values.rating),
      isFavorite: values.isFavorite,
      wouldRevisit: hideRatingForNew ? false : values.wouldRevisit,
      createdAt: previous?.createdAt || Date.now(),
      startedAt: values.startedAt,
      finishedAt: values.finishedAt,
    });
    if (!normalized) return tx('Kitap adı gerekli.', 'Book title is required.');
    const key = bookIdentityKey(normalized.title, normalized.author);
    if (booksRef.current.some((book) => book.id !== normalized.id && bookIdentityKey(book.title, book.author) === key)) {
      return tx('Aynı ad ve yazarla başka bir kayıt zaten var.', 'Another entry with the same title and author already exists.');
    }
    const current = booksRef.current;
    saveBooks(previous && current.some((book) => book.id === previous.id)
      ? current.map((book) => (book.id === previous.id ? normalized : book))
      : [normalized, ...current]);
    setFormTarget(null);
    if (previous) {
      showSnackbar({
        message: bookDatesDropped(previous, normalized) ? tx('Kayıt güncellendi; tarih temizlendi.', 'Saved; a date was cleared.') : tx('Kayıt güncellendi.', 'Saved.'),
        tone: 'success',
        action: { label: tx('Geri al', 'Undo'), onAction: () => restoreSnapshot(previous) },
      });
    } else {
      showSnackbar({
        message: tx(`“${normalized.title}” eklendi.`, `“${normalized.title}” added.`),
        tone: 'success',
        action: { label: tx('Geri al', 'Undo'), onAction: () => mutateBooks((list) => list.filter((book) => book.id !== normalized.id)) },
      });
    }
    return null;
  };

  const suggestionToBook = (item: BookSuggestion, subject: string): Partial<BookItem> => ({
    title: item.title,
    author: item.author,
    publisher: item.publisher,
    category: item.category || subject || 'Genel',
    coverUrl: item.coverUrl,
    pageCount: item.pageCount,
    status: 'Okuyacağım',
  });

  const addFromDiscover = (item: BookSuggestion, subject: string) => {
    if (!loadedRef.current) {
      showSnackbar(tx('Kitaplık henüz yüklenmedi.', 'The library has not loaded yet.'));
      return;
    }
    const now = Date.now();
    const book = normalizeBook({ ...suggestionToBook(item, subject), id: `${now}-${Math.random().toString(36).slice(2, 8)}`, createdAt: now });
    if (!book) return;
    if (booksRef.current.some((entry) => bookIdentityKey(entry.title, entry.author) === bookIdentityKey(book.title, book.author))) {
      showSnackbar(tx('Bu kitap zaten listede.', 'This book is already in your library.'));
      return;
    }
    haptic('success');
    saveBooks([book, ...booksRef.current]);
    showSnackbar({
      message: tx(`“${book.title}” Okuyacağım listesine eklendi.`, `“${book.title}” added to To Read.`),
      tone: 'success',
      action: { label: tx('Geri al', 'Undo'), onAction: () => mutateBooks((list) => list.filter((entry) => entry.id !== book.id)) },
    });
  };

  /* ---------------- Import / export / bulk delete ---------------- */

  const importBooks = (text: string, defaultStatus: BookStatus): string | null => {
    if (!loadedRef.current) return tx('Kitaplık henüz yüklenmedi; biraz sonra tekrar dene.', 'The library has not loaded yet; try again in a moment.');
    const json = parseBooksJson(text);
    let result;
    if (json) {
      if (!json.length) return tx('JSON içinde kitap bulunamadı.', 'No books found in the JSON.');
      result = mergeImportedBooks(booksRef.current, json, { keepIds: true });
    } else {
      if (/^\s*[[{]/.test(text)) return tx('JSON okunamadı. Metnin tamamını yapıştır ya da dosya seç.', 'Could not read the JSON. Paste the whole text or pick the file.');
      const { items } = parseBulkBookText(text);
      if (!items.length) return tx('İçe aktarılacak satır bulunamadı.', 'No lines to import.');
      result = mergeImportedBooks(booksRef.current, items, { keepIds: false, defaultStatus });
    }
    if (!result.added && !result.merged) return tx(`Yeni bir şey yok: ${result.skipped} kitap zaten listede.`, `Nothing new: ${result.skipped} books are already in the library.`);
    const snapshot = booksRef.current;
    const snapshotById = new Map(snapshot.map((book) => [book.id, book]));
    const addedIds = new Set(result.next.filter((book) => !snapshotById.has(book.id)).map((book) => book.id));
    const mergedIds = new Set(result.next.filter((book) => snapshotById.has(book.id) && snapshotById.get(book.id) !== book).map((book) => book.id));
    saveBooks(result.next);
    showSnackbar({
      message: tx(
        `${result.added} kitap eklendi${result.merged ? `, ${result.merged} kayıt tamamlandı` : ''}${result.skipped ? `, ${result.skipped} atlandı` : ''}.`,
        `${result.added} books added${result.merged ? `, ${result.merged} completed` : ''}${result.skipped ? `, ${result.skipped} skipped` : ''}.`,
      ),
      tone: 'success',
      durationMs: 7000,
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => mutateBooks((list) => list
          .filter((book) => !addedIds.has(book.id))
          .map((book) => (mergedIds.has(book.id) ? snapshotById.get(book.id) || book : book))),
      },
    });
    return null;
  };

  const shareText = async (message: string, title: string) => {
    try {
      await Share.share({ title, message });
    } catch {
      showSnackbar({ message: tx('Paylaşılamadı.', 'Could not share.'), tone: 'error' });
    }
  };

  const runMore = (action: () => void) => {
    setMoreOpen(false);
    afterSheetClose(action);
  };

  const handleExportText = () => runMore(() => {
    if (!filteredBooks.length) {
      showSnackbar(tx('Dışa aktarılacak kitap yok.', 'No books to export.'));
      return;
    }
    void shareText(formatBooksAsText(filteredBooks), tx('Kitaplık', 'Library'));
  });

  const handleExportJson = () => runMore(() => {
    if (!books.length) {
      showSnackbar(tx('Dışa aktarılacak kitap yok.', 'No books to export.'));
      return;
    }
    void shareText(buildBooksJsonExport(books), tx('Kitaplık yedeği (JSON)', 'Library backup (JSON)'));
  });

  const handleCopyJson = () => runMore(() => {
    void Clipboard.setStringAsync(buildBooksJsonExport(books))
      .then(() => showSnackbar({ message: tx(`${books.length} kitabın JSON yedeği panoya kopyalandı.`, `JSON backup of ${books.length} books copied.`), tone: 'success' }))
      .catch(() => showSnackbar({ message: tx('Panoya kopyalanamadı.', 'Could not copy.'), tone: 'error' }));
  });

  const handleDeleteFiltered = () => runMore(() => {
    const targets = filteredBooks;
    if (!targets.length) return;
    Alert.alert(
      tx('Filtredekileri sil', 'Delete filtered'),
      tx(`Filtrede görünen ${targets.length} kitap silinip arşive taşınacak. Emin misin?`, `${targets.length} filtered books will be deleted and archived. Are you sure?`),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => deleteBooksWithUndo(new Set(targets.map((book) => book.id))) },
      ],
    );
  });

  const handleDeleteAll = () => runMore(() => {
    const count = booksRef.current.length;
    if (!count) return;
    Alert.alert(
      tx('Tüm kitapları sil', 'Delete all books'),
      tx(`Kitaplıktaki ${count} kitabın tamamı silinip arşive taşınacak. Emin misin?`, `All ${count} books will be deleted and archived. Are you sure?`),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        {
          text: tx('Hepsini sil', 'Delete all'),
          style: 'destructive',
          onPress: () => {
            deleteBooksWithUndo(new Set(booksRef.current.map((book) => book.id)));
            resetFilters();
          },
        },
      ],
    );
  });

  /* ---------------- Goal ---------------- */

  const saveGoal = async (value: number | undefined) => {
    setGoalOpen(false);
    try {
      // Re-read storage so a goal for another year set on the web is never overwritten.
      const fresh = parseBookGoalState(await getStorageJson<unknown>(BOOK_GOAL_STORAGE_KEY, null));
      const next = withGoalForYear(fresh, stats.currentYear, value);
      await setStorageJson(BOOK_GOAL_STORAGE_KEY, next);
      if (mountedRef.current) setGoalState(next);
      showSnackbar({
        message: value ? tx(`${stats.currentYear} hedefi: ${value} kitap.`, `${stats.currentYear} goal: ${value} books.`) : tx(`${stats.currentYear} hedefi kaldırıldı.`, `${stats.currentYear} goal removed.`),
        tone: 'success',
      });
    } catch {
      showSnackbar({ message: tx('Hedef kaydedilemedi.', 'Could not save the goal.'), tone: 'error' });
    }
  };

  const defaultDiscoverSubject = discoverSubject
    || stats.topCategories.find((name) => (BOOK_CATEGORY_PRESETS as readonly string[]).includes(name))
    || BOOK_CATEGORY_PRESETS[0];

  /* ---------------- Render ---------------- */

  const listHeader = (
    <View style={styles.headerBlock}>
      <AppHeader title={tx('Kitaplık', 'Library')} icon="library-outline" />
      <KitaplikStatsCard stats={stats} total={books.length} goal={currentGoal} onEditGoal={() => setGoalOpen(true)} />
      <View style={styles.actionRow}>
        <AppButton
          title={tx('Kitap ekle', 'Add book')}
          style={styles.actionButton}
          disabled={!booksLoaded}
          loading={isLoading}
          onPress={() => openForm({ editingId: null })}
          leftIcon={<Ionicons name="add" size={20} color={kitaplikColors.textPrimary} />}
        />
        <AppButton
          title={tx('Keşfet', 'Discover')}
          variant="secondary"
          style={styles.actionButton}
          disabled={!booksLoaded}
          onPress={() => setDiscoverOpen(true)}
          leftIcon={<Ionicons name="compass-outline" size={18} color={kitaplikColors.textPrimary} />}
        />
        <AppIconButton
          variant="surface"
          onPress={() => setMoreOpen(true)}
          accessibilityLabel={tx('Diğer işlemler', 'More actions')}
          icon={<Ionicons name="ellipsis-horizontal" size={22} color={kitaplikColors.textPrimary} />}
        />
      </View>
      <View style={styles.filterCard}>
        <AppInput
          style={styles.searchInput}
          placeholder={tx('Ara: ad, yazar, kategori, not…', 'Search: title, author, category, note…')}
          value={search}
          onChangeText={setSearch}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow} keyboardShouldPersistTaps="handled">
          {STATUS_FILTERS.map((filter) => (
            <KChip
              key={filter}
              label={filter === 'Tümü' ? tx('Tümü', 'All') : getBookStatusLabel(filter, tx)}
              count={liveCounts.statusCounts[filter] || 0}
              active={statusFilter === filter}
              onPress={() => setStatusFilter(filter)}
            />
          ))}
        </ScrollView>
        {categoryChips.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow} keyboardShouldPersistTaps="handled">
            <KChip label={tx('Tüm türler', 'All categories')} count={liveCounts.categoryTotal} active={categoryFilter === 'Tümü'} onPress={() => setCategoryFilter('Tümü')} />
            {categoryChips.map((chip) => {
              const active = categoryFilter.toLocaleLowerCase('tr-TR') === chip.toLocaleLowerCase('tr-TR');
              return (
                <KChip
                  key={chip}
                  label={translateText(chip)}
                  count={liveCounts.categoryCounts.get(chip) || 0}
                  active={active}
                  onPress={() => setCategoryFilter(active ? 'Tümü' : chip)}
                />
              );
            })}
          </ScrollView>
        ) : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow} keyboardShouldPersistTaps="handled">
          {SORT_MODES.map((mode) => (
            <KChip key={mode} label={getSortLabel(mode, tx)} active={sortBy === mode} onPress={() => setSortBy(mode)} />
          ))}
        </ScrollView>
        <View style={styles.resultRow}>
          <Text style={styles.mutedText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx(`${filteredBooks.length} kitap`, `${filteredBooks.length} books`)}</Text>
          {filtersActive ? (
            <Pressable onPress={resetFilters} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.linkText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Filtreleri sıfırla', 'Reset filters')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {isLoading ? <ActivityIndicator size="small" color={kitaplikColors.accent} style={styles.loadingIndicator} /> : null}
    </View>
  );

  const listEmpty = isLoading ? null : !booksLoaded ? (
    <View style={styles.emptyBox}>
      <Text style={styles.emptyTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Kitaplık okunamadı.', 'The library could not be read.')}</Text>
      <Text style={styles.emptyText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
        {tx('Kayıtlı verin silinmedi; korumak için düzenleme kapalı. Uygulamayı yeniden açmayı dene.', 'Your saved data was not deleted; editing is disabled to protect it. Try reopening the app.')}
      </Text>
    </View>
  ) : books.length === 0 ? (
    <View style={styles.emptyBox}>
      <Text style={styles.emptyTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Kitaplığın boş.', 'Your library is empty.')}</Text>
      <Text style={styles.emptyText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
        {tx('Kitap ekle ya da Keşfet’ten öneri seç. Elindeki listeyi “⋯ → Toplu içe aktar” ile tek seferde aktarabilirsin.', 'Add a book or pick one from Discover. Import a whole list with “⋯ → Bulk import”.')}
      </Text>
    </View>
  ) : (
    <View style={styles.emptyBox}>
      <Text style={styles.emptyTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Bu filtrelere uyan kitap yok.', 'No books match these filters.')}</Text>
      <Pressable onPress={resetFilters} accessibilityRole="button" hitSlop={8}>
        <Text style={styles.linkText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Filtreleri sıfırla', 'Reset filters')}</Text>
      </Pressable>
    </View>
  );

  const listFooter = hasMoreBooks ? (
    <AppButton
      title={tx(`Daha fazla göster (${filteredBooks.length - visibleBooks.length})`, `Show more (${filteredBooks.length - visibleBooks.length})`)}
      variant="secondary"
      style={styles.loadMoreButton}
      onPress={() => setVisibleCount((prev) => prev + BOOKS_PAGE_SIZE)}
    />
  ) : null;

  const menuBook = menuBookId ? books.find((book) => book.id === menuBookId) || null : null;

  return (
    <AppScreen contentStyle={styles.screenContent}>
      <FlatList
        data={visibleBooks}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={listFooter}
        onEndReached={hasMoreBooks ? () => setVisibleCount((prev) => prev + BOOKS_PAGE_SIZE) : undefined}
        onEndReachedThreshold={0.6}
        renderItem={({ item }) => (
          <BookCard
            book={item}
            hasCoverError={Boolean(coverLoadErrors[item.id])}
            onCoverError={handleCoverError}
            onPress={handleCardPress}
            onCycleStatus={handleCycleStatus}
            onOpenMenu={handleOpenMenu}
            onAddPages={handleAddPages}
            onFinish={handleFinishBook}
          />
        )}
      />

      <BookActionSheet book={menuBook} onClose={() => setMenuBookId(null)} onAction={handleMenuAction} />
      <BookPageSheet
        book={pageBookId ? books.find((book) => book.id === pageBookId) || null : null}
        onClose={() => setPageBookId(null)}
        onSave={(bookId, page) => {
          setPageBookId(null);
          updateCurrentPage(bookId, (book) => applyBookCurrentPage(book, page));
        }}
      />

      <Modal animationType="fade" transparent visible={moreOpen} onRequestClose={() => setMoreOpen(false)} statusBarTranslucent>
        <View style={styles.sheetOverlay}>
          <Pressable style={styles.modalBackdrop} onPress={() => setMoreOpen(false)} accessibilityRole="button" accessibilityLabel={tx('Kapat', 'Close')} />
          <View style={styles.sheetCard}>
            <Text style={styles.sheetTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Kitaplık', 'Library')}</Text>
            {booksLoaded ? (
              <SheetButton icon="download-outline" label={tx('Toplu içe aktar (metin / JSON)', 'Bulk import (text / JSON)')} onPress={() => runMore(() => setBulkOpen(true))} />
            ) : null}
            <SheetButton icon="share-outline" label={tx('Filtredekileri paylaş (metin)', 'Share filtered (text)')} meta={String(filteredBooks.length)} onPress={handleExportText} />
            <SheetButton icon="document-text-outline" label={tx('JSON yedeği paylaş (tüm alanlar)', 'Share JSON backup (all fields)')} onPress={handleExportJson} />
            <SheetButton icon="copy-outline" label={tx('JSON yedeğini panoya kopyala', 'Copy JSON backup')} onPress={handleCopyJson} />
            {filtersActive && filteredBooks.length ? (
              <SheetButton icon="trash-outline" danger label={tx('Filtredekileri sil…', 'Delete filtered…')} meta={String(filteredBooks.length)} onPress={handleDeleteFiltered} />
            ) : null}
            {books.length ? <SheetButton icon="alert-circle-outline" danger label={tx('Tümünü sil…', 'Delete all…')} onPress={handleDeleteAll} /> : null}
          </View>
        </View>
      </Modal>

      <BookFormSheet
        target={formTarget}
        editingBook={editingBook}
        coverLanguage={coverLanguage}
        onCoverLanguageChange={setCoverLanguage}
        onCancel={() => setFormTarget(null)}
        onSubmit={submitForm}
      />

      <BulkImportSheet visible={bulkOpen} onClose={() => setBulkOpen(false)} onImport={importBooks} />

      <DiscoverSheet
        visible={discoverOpen}
        initialSubject={defaultDiscoverSubject}
        coverLanguage={coverLanguage}
        libraryKeys={libraryKeys}
        onCoverLanguageChange={setCoverLanguage}
        onSubjectChange={setDiscoverSubject}
        onAdd={addFromDiscover}
        onEditAndAdd={(item, subject) => {
          setDiscoverOpen(false);
          afterSheetClose(() => openForm({ editingId: null, prefill: suggestionToBook(item, subject) }));
        }}
        onClose={() => setDiscoverOpen(false)}
      />

      <GoalModal
        visible={goalOpen}
        year={stats.currentYear}
        currentGoal={currentGoal}
        readThisYear={stats.readThisYear}
        onClose={() => setGoalOpen(false)}
        onSave={(value) => void saveGoal(value)}
      />

      <DateTimePickerModal
        isVisible={datePicker !== null}
        mode="datetime"
        date={new Date((datePicker && datePickerBook?.[datePicker.field]) || Date.now())}
        onConfirm={handleDateConfirm}
        onCancel={() => setDatePicker(null)}
        locale={locale}
      />
    </AppScreen>
  );
}
