import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  InteractionManager,
  Keyboard,
  Modal,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useLanguage } from '@/context/LanguageContext';
import { appendArchiveItems, createArchiveItem } from '@/utils/archive';
import { getStorageJson, setStorageJson } from '@/utils/storage';

const BOOKS_STORAGE_KEY = '@Kitaplik:books';
const BOOKS_PAGE_SIZE = 16;
const STORAGE_WRITE_DELAY_MS = 120;

type BookStatus = 'OkuyacaÄŸÄ±m' | 'Okuyorum' | 'Okudum';
type StatusFilter = 'Tümü' | BookStatus;
type SortMode = 'newest' | 'oldest' | 'title' | 'author' | 'favoriteFirst' | 'rereadFirst';
type DatePickerMode = 'manualStart' | 'manualEnd' | 'bookStart' | 'bookEnd' | null;
type CoverLanguageFilter = 'all' | 'tur' | 'eng';
type EntryFormMode = 'quick' | 'detail' | 'bulk';
type CoverSuggestion = {
  id: string;
  url: string;
  title: string;
  subtitle: string;
  author?: string;
  publisher?: string;
  category?: string;
};
type OpenLibraryDoc = {
  cover_i?: number;
  title?: string;
  author_name?: string[];
  first_publish_year?: number;
  publisher?: string[];
  subject?: string[];
};

interface BookItem {
  id: string;
  title: string;
  author?: string;
  category: string;
  publisher?: string;
  status: BookStatus;
  coverUrl?: string;
  personalRating?: number;
  isFavorite?: boolean;
  wouldRevisit?: boolean;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

type BookChipOption = {
  key: string;
  label: string;
};

const BOOK_STATUSES: BookStatus[] = ['OkuyacaÄŸÄ±m', 'Okuyorum', 'Okudum'];
const STATUS_FILTERS: StatusFilter[] = ['Tümü', ...BOOK_STATUSES];
const PRESET_BOOK_CATEGORIES = [
  'Tarih & ArÅŸiv',
  'Siyaset & Sosyoloji',
  'Felsefe & DÃ¼ÅŸÃ¼nce',
  'Klasikler',
  'Bilim Kurgu & Fantastik',
  'Roman & Edebiyat',
  'TÃ¼rk EdebiyatÄ±',
  'Biyografi & AnÄ±',
  'Bilim & PopÃ¼ler Bilim',
  'Psikoloji & GeliÅŸim',
  'Sanat & KÃ¼ltÃ¼r',
  'Ã‡ocuk & GenÃ§lik',
  'Seyahatname',
  'Polisiye',
] as const;

const normalizeStatus = (status?: string): BookStatus => {
  if (status === 'Okuyorum' || status === 'Okudum') return status;
  return 'OkuyacaÄŸÄ±m';
};

const formatDateTime = (timestamp?: number) => {
  if (!timestamp) return '-';
  return new Date(timestamp).toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const normalizePersonalRating = (value: unknown) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const normalized = Math.round(value);
    return normalized >= 1 && normalized <= 10 ? normalized : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const numeric = Number(trimmed.replace(',', '.'));
    if (!Number.isFinite(numeric)) return undefined;
    const normalized = Math.round(numeric);
    return normalized >= 1 && normalized <= 10 ? normalized : undefined;
  }
  return undefined;
};

const getNextStatus = (status: BookStatus): BookStatus => {
  const currentIndex = BOOK_STATUSES.indexOf(status);
  return BOOK_STATUSES[(currentIndex + 1) % BOOK_STATUSES.length];
};

const getBookStatusLabel = (status: BookStatus, tx: (tr: string, en: string) => string) =>
  tx(status, status === 'OkuyacaÄŸÄ±m' ? 'To Read' : status === 'Okuyorum' ? 'Reading' : 'Read');

const normalizeCoverUrl = (coverUrl?: string) => {
  if (typeof coverUrl !== 'string') return undefined;
  const trimmed = coverUrl.trim().replace(/^`+|`+$/g, '').replace(/^"+|"+$/g, '').replace(/^'+|'+$/g, '');
  if (!trimmed) return undefined;
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  return trimmed.replace('http://', 'https://');
};

const normalizeDate = (value?: number) =>
  typeof value === 'number' && !Number.isNaN(value) && value > 0 ? value : undefined;

const getFirstString = (value?: string[]) => {
  if (!Array.isArray(value)) return undefined;
  const first = value.find((item) => typeof item === 'string' && item.trim().length > 0);
  return first?.trim();
};

const dedupeCoverSuggestions = (rows: CoverSuggestion[]) => {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.url}|${row.title.toLocaleLowerCase('tr-TR')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

type ParsedBulkBookLine = {
  title: string;
  author?: string;
  category?: string;
  publisher?: string;
  coverUrl?: string;
};

const parseBulkBookLine = (rawLine: string): ParsedBulkBookLine | null => {
  const line = rawLine.trim();
  if (!line) return null;

  const parts = line.split(/\s*[|\t;]\s*/).map((part) => part.trim());
  if (parts.length === 0) return null;

  const title = parts[0] || '';
  if (!title) return null;

  const author = parts[1] || undefined;
  const category = parts[2] || undefined;
  const publisher = parts[3] || undefined;
  const coverUrl = parts[4] || undefined;

  return {
    title,
    author,
    category,
    publisher,
    coverUrl,
  };
};

const normalizeCategoryKey = (value: string) =>
  value
    .toLocaleLowerCase('tr-TR')
    .replace(/&/g, ' ve ')
    .replace(/[^a-z0-9Ã§ÄŸÄ±Ã¶ÅŸÃ¼\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const PRESET_CATEGORY_INDEX = new Map<string, string>(
  PRESET_BOOK_CATEGORIES.map((category) => [normalizeCategoryKey(category), category])
);

const CATEGORY_ALIAS_INDEX = new Map<string, string>([
  ['history archives', 'Tarih & ArÅŸiv'],
  ['politics sociology', 'Siyaset & Sosyoloji'],
  ['philosophy thought', 'Felsefe & DÃ¼ÅŸÃ¼nce'],
  ['classics', 'Klasikler'],
  ['science fiction fantasy', 'Bilim Kurgu & Fantastik'],
  ['novels literature', 'Roman & Edebiyat'],
  ['turkish literature', 'TÃ¼rk EdebiyatÄ±'],
  ['biography memoir', 'Biyografi & AnÄ±'],
  ['science popular science', 'Bilim & PopÃ¼ler Bilim'],
  ['psychology self development', 'Psikoloji & GeliÅŸim'],
  ['art culture', 'Sanat & KÃ¼ltÃ¼r'],
  ['children youth', 'Ã‡ocuk & GenÃ§lik'],
  ['travelogue', 'Seyahatname'],
  ['travel', 'Seyahatname'],
  ['crime', 'Polisiye'],
  ['seyahat', 'Seyahatname'],
  ['seyahatname', 'Seyahatname'],
  ['polisiye', 'Polisiye'],
]);

const resolvePresetCategory = (value?: string) => {
  if (!value || !value.trim()) return undefined;
  const normalized = normalizeCategoryKey(value);
  return PRESET_CATEGORY_INDEX.get(normalized) || CATEGORY_ALIAS_INDEX.get(normalized);
};

const resolvePresetCategories = (value?: string, fallback?: string) => {
  const valuesToParse = [value, fallback].filter((item): item is string => Boolean(item && item.trim()));
  const resolved = new Set<string>();

  valuesToParse.forEach((candidate) => {
    const directMatch = resolvePresetCategory(candidate);
    if (directMatch) {
      resolved.add(directMatch);
      return;
    }

    candidate
      .split('/')
      .map((segment) => segment.trim())
      .filter(Boolean)
      .forEach((segment) => {
        const segmentDirect = resolvePresetCategory(segment);
        if (segmentDirect) {
          resolved.add(segmentDirect);
          return;
        }

        let segmentMatched = false;
        const ampPieces = segment.split(/\s+&\s+/).map((part) => part.trim()).filter(Boolean);
        if (ampPieces.length > 1) {
          ampPieces.forEach((piece) => {
            const pieceMatch = resolvePresetCategory(piece);
            if (pieceMatch) {
              resolved.add(pieceMatch);
              segmentMatched = true;
            }
          });
        }

        if (!segmentMatched) {
          const normalizedSegment = normalizeCategoryKey(segment);
          PRESET_BOOK_CATEGORIES.forEach((presetCategory) => {
            if (normalizedSegment.includes(normalizeCategoryKey(presetCategory))) {
              resolved.add(presetCategory);
              segmentMatched = true;
            }
          });
        }
      });
  });

  return [...resolved];
};

const splitCategoryTokens = (value?: string) =>
  (value || '')
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);

const inferDatesByStatus = (status: BookStatus, startedAt?: number, finishedAt?: number) => {
  if (status === 'Okudum') {
    const normalizedStart = startedAt || finishedAt || Date.now();
    const normalizedFinish = finishedAt || Date.now();
    return {
      startedAt: normalizedStart,
      finishedAt: normalizedFinish >= normalizedStart ? normalizedFinish : normalizedStart,
    };
  }
  if (status === 'Okuyorum') {
    return {
      startedAt: startedAt || Date.now(),
      finishedAt: undefined,
    };
  }
  return {
    startedAt,
    finishedAt: undefined,
  };
};

const normalizeBook = (book: Partial<BookItem>): BookItem | null => {
  const title = typeof book.title === 'string' ? book.title.trim() : '';
  if (!title) return null;
  const author = typeof book.author === 'string' ? book.author.trim() : '';
  const category = typeof book.category === 'string' && book.category.trim().length > 0 ? book.category.trim() : 'Genel';
  const publisher = typeof book.publisher === 'string' ? book.publisher.trim() : '';
  const createdAt =
    typeof book.createdAt === 'number' && !Number.isNaN(book.createdAt)
      ? book.createdAt
      : Date.now();
  const startedAt = normalizeDate(book.startedAt);
  const finishedAt = normalizeDate(book.finishedAt);
  const inferredDates = inferDatesByStatus(normalizeStatus(book.status), startedAt, finishedAt);

  return {
    id: typeof book.id === 'string' ? book.id : `${Date.now()}-${Math.random()}`,
    title,
    author: author || undefined,
    category,
    publisher: publisher || undefined,
    status: normalizeStatus(book.status),
    coverUrl: normalizeCoverUrl(book.coverUrl),
    personalRating: normalizeStatus(book.status) === 'OkuyacaÄŸÄ±m' ? undefined : normalizePersonalRating(book.personalRating),
    isFavorite: Boolean(book.isFavorite),
    wouldRevisit: normalizeStatus(book.status) === 'OkuyacaÄŸÄ±m' ? false : Boolean(book.wouldRevisit),
    createdAt,
    startedAt: inferredDates.startedAt,
    finishedAt: inferredDates.finishedAt,
  };
};

type BookCardProps = {
  book: BookItem;
  hasCoverError: boolean;
  ratingDraft: string;
  onCoverError: (bookId: string) => void;
  onCycleStatus: (bookId: string) => void;
  onOpenDatePicker: (mode: DatePickerMode, bookId?: string) => void;
  onOpenEditModal: (book: BookItem) => void;
  onDeleteBook: (bookId: string) => void;
  onRatingDraftChange: (bookId: string, value: string) => void;
  onCommitInlineRating: (bookId: string) => void;
  onToggleFavorite: (bookId: string) => void;
  onToggleRevisit: (bookId: string) => void;
};

const BookCard = React.memo(function BookCard({
  book,
  hasCoverError,
  ratingDraft,
  onCoverError,
  onCycleStatus,
  onOpenDatePicker,
  onOpenEditModal,
  onDeleteBook,
  onRatingDraftChange,
  onCommitInlineRating,
  onToggleFavorite,
  onToggleRevisit,
}: BookCardProps) {
  const { tx, language, translateText } = useLanguage();
  return (
    <View style={styles.bookCard}>
      {book.coverUrl && !hasCoverError ? (
        <ExpoImage
          source={{ uri: book.coverUrl }}
          style={styles.bookCoverImage}
          contentFit="cover"
          transition={0}
          cachePolicy="memory-disk"
          onError={() => onCoverError(book.id)}
        />
      ) : (
        <View style={[styles.bookCoverImage, styles.bookCoverFallback]}>
          <Ionicons name="book-outline" size={22} color="#8E8E93" />
        </View>
      )}
      <View style={styles.bookTextContainer}>
        <Text style={styles.bookTitle}>{book.title}</Text>
        {book.author ? <Text style={styles.bookAuthor}>{book.author}</Text> : null}
        {book.personalRating || book.isFavorite || book.wouldRevisit ? (
          <View style={styles.preferenceBadgeRow}>
            {book.personalRating ? <Text style={styles.preferenceBadge}>{book.personalRating}/10</Text> : null}
            {book.isFavorite ? <Text style={styles.preferenceBadge}>{tx('Favori', 'Favorite')}</Text> : null}
            {book.status !== 'OkuyacaÄŸÄ±m' && book.wouldRevisit ? <Text style={styles.preferenceBadge}>{tx('Tekrar Okurum', 'Read Again')}</Text> : null}
          </View>
        ) : null}
        <View style={styles.inlinePreferenceRow}>
          {book.status === 'OkuyacaÄŸÄ±m' ? (
            <Text style={styles.inlinePreferenceHint}>{tx('Puan iÃ§in durum: Okuyorum / Okudum', 'Rating only for Reading / Read')}</Text>
          ) : (
            <AppInput
              style={styles.inlineRatingInput}
              placeholder={tx('Puan (8.1)', 'Rating (8.1)')}
              value={ratingDraft}
              onChangeText={(value) => onRatingDraftChange(book.id, value)}
              onBlur={() => onCommitInlineRating(book.id)}
              onSubmitEditing={() => onCommitInlineRating(book.id)}
              keyboardType="decimal-pad"
              returnKeyType="done"
            />
          )}
          <TouchableOpacity style={[styles.chipButton, book.isFavorite ? styles.chipButtonActive : null]} onPress={() => onToggleFavorite(book.id)}>
            <Text style={[styles.chipButtonText, book.isFavorite ? styles.chipButtonTextActive : null]}>{tx('Favori', 'Favorite')}</Text>
          </TouchableOpacity>
          {book.status !== 'OkuyacaÄŸÄ±m' ? (
            <TouchableOpacity style={[styles.chipButton, book.wouldRevisit ? styles.chipButtonActive : null]} onPress={() => onToggleRevisit(book.id)}>
              <Text style={[styles.chipButtonText, book.wouldRevisit ? styles.chipButtonTextActive : null]}>{tx('Tekrar Okurum', 'Read Again')}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        {book.publisher ? <Text style={styles.bookMeta}>{tx('YayÄ±nevi', 'Publisher')}: {book.publisher}</Text> : null}
        <Text style={styles.categoryBadge}>{splitCategoryTokens(book.category).map((token) => translateText(token)).join(' / ') || translateText(book.category)}</Text>
        <Text style={styles.bookDate}>{tx('Eklenme', 'Added')}: {new Date(book.createdAt).toLocaleString(language === 'en' ? 'en-US' : 'tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</Text>
        <Text style={styles.bookDate}>{tx('BaÅŸlama', 'Start')}: {formatDateTime(book.startedAt)}</Text>
        <Text style={styles.bookDate}>{tx('BitiÅŸ', 'Finish')}: {formatDateTime(book.finishedAt)}</Text>
      </View>
      <View style={styles.bookActions}>
        <AppButton size="sm" style={styles.statusButton} title={getBookStatusLabel(book.status, tx)} onPress={() => onCycleStatus(book.id)} />
        <AppButton
          size="sm"
          variant="secondary"
          style={styles.miniActionButton}
          title={tx('BaÅŸlama', 'Start')}
          onPress={() => onOpenDatePicker('bookStart', book.id)}
        />
        <AppButton
          size="sm"
          variant="secondary"
          style={styles.miniActionButton}
          title={tx('BitiÅŸ', 'Finish')}
          onPress={() => onOpenDatePicker('bookEnd', book.id)}
        />
        <AppButton
          size="sm"
          variant="secondary"
          style={styles.miniActionButton}
          title={tx('DÃ¼zenle', 'Edit')}
          onPress={() => onOpenEditModal(book)}
        />
        <TouchableOpacity style={styles.deleteButton} onPress={() => onDeleteBook(book.id)}>
          <Ionicons name="trash-outline" size={18} color="#FFFFFF" />
        </TouchableOpacity>
      </View>
    </View>
  );
}, (prevProps, nextProps) =>
  prevProps.book === nextProps.book &&
  prevProps.hasCoverError === nextProps.hasCoverError &&
  prevProps.ratingDraft === nextProps.ratingDraft
);

const BookChipRow = React.memo(function BookChipRow({
  options,
  selectedKey,
  onSelect,
}: {
  options: BookChipOption[];
  selectedKey: string;
  onSelect: (key: string) => void;
}) {
  return (
    <FlatList
      data={options}
      keyExtractor={(item) => item.key}
      horizontal
      showsHorizontalScrollIndicator={false}
      removeClippedSubviews
      initialNumToRender={10}
      maxToRenderPerBatch={12}
      windowSize={7}
      renderItem={({ item }) => (
        <TouchableOpacity
          style={[styles.filterButton, selectedKey === item.key ? styles.filterButtonActive : null]}
          onPress={() => onSelect(item.key)}
        >
          <Text style={[styles.filterButtonText, selectedKey === item.key ? styles.filterButtonTextActive : null]}>
            {item.label}
          </Text>
        </TouchableOpacity>
      )}
    />
  );
}, (prevProps, nextProps) =>
  prevProps.options === nextProps.options &&
  prevProps.selectedKey === nextProps.selectedKey
);

export default function KitaplikScreen() {
  const { tx, language, translateText } = useLanguage();
  const [, startFilterTransition] = useTransition();
  const [books, setBooks] = useState<BookItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [titleInput, setTitleInput] = useState('');
  const [authorInput, setAuthorInput] = useState('');
  const [categoryInput, setCategoryInput] = useState('');
  const [publisherInput, setPublisherInput] = useState('');
  const [coverUrlInput, setCoverUrlInput] = useState('');
  const [manualStartedAt, setManualStartedAt] = useState<number | undefined>(undefined);
  const [manualFinishedAt, setManualFinishedAt] = useState<number | undefined>(undefined);
  const [bulkInput, setBulkInput] = useState('');
  const [personalRatingInput, setPersonalRatingInput] = useState('');
  const [isFavoriteInput, setIsFavoriteInput] = useState(false);
  const [wouldRevisitInput, setWouldRevisitInput] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<BookStatus>('OkuyacaÄŸÄ±m');
  const [localSearchQuery, setLocalSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('Tümü');
  const [categoryFilter, setCategoryFilter] = useState('Tümü');
  const [sortBy, setSortBy] = useState<SortMode>('newest');
  const [listRatingDrafts, setListRatingDrafts] = useState<Record<string, string>>({});
  const [isDatePickerVisible, setIsDatePickerVisible] = useState(false);
  const [datePickerMode, setDatePickerMode] = useState<DatePickerMode>(null);
  const [datePickerBookId, setDatePickerBookId] = useState<string | null>(null);
  const [isEditModalVisible, setIsEditModalVisible] = useState(false);
  const [editBookId, setEditBookId] = useState<string | null>(null);
  const [editTitleInput, setEditTitleInput] = useState('');
  const [editAuthorInput, setEditAuthorInput] = useState('');
  const [editCategoryInput, setEditCategoryInput] = useState('');
  const [editPublisherInput, setEditPublisherInput] = useState('');
  const [editCoverUrlInput, setEditCoverUrlInput] = useState('');
  const [editStatus, setEditStatus] = useState<BookStatus>('OkuyacaÄŸÄ±m');
  const [editPersonalRatingInput, setEditPersonalRatingInput] = useState('');
  const [editIsFavorite, setEditIsFavorite] = useState(false);
  const [editWouldRevisit, setEditWouldRevisit] = useState(false);
  const [visibleBookCount, setVisibleBookCount] = useState(BOOKS_PAGE_SIZE);
  const [coverLoadErrors, setCoverLoadErrors] = useState<Record<string, true>>({});
  const [isFindingCovers, setIsFindingCovers] = useState(false);
  const [coverSuggestions, setCoverSuggestions] = useState<CoverSuggestion[]>([]);
  const [isCreatePanelVisible, setIsCreatePanelVisible] = useState(false);
  const [coverLanguageFilter, setCoverLanguageFilter] = useState<CoverLanguageFilter>('all');
  const [entryFormMode, setEntryFormMode] = useState<EntryFormMode>('quick');
  const [suggestionApplied, setSuggestionApplied] = useState(false);
  const pendingBooksRef = useRef<BookItem[] | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let isMounted = true;
    const task = InteractionManager.runAfterInteractions(() => {
      void (async () => {
        try {
          const parsed = await getStorageJson<unknown>(BOOKS_STORAGE_KEY, []);
          if (!Array.isArray(parsed) || !isMounted) return;
          const normalized = parsed
            .map((item) => normalizeBook(item))
            .filter((item): item is BookItem => item !== null);
          setBooks(normalized);
        } catch {
          if (isMounted) {
            Alert.alert(tx('Hata', 'Error'), tx('KitaplÄ±k verileri yÃ¼klenemedi.', 'Library data could not be loaded.'));
          }
        } finally {
          if (isMounted) setIsLoading(false);
        }
      })();
    });

    return () => {
      isMounted = false;
      task.cancel();
    };
  }, [tx]);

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
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }
    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = null;
      flushPendingBooks();
    }, STORAGE_WRITE_DELAY_MS);
  }, [flushPendingBooks]);

  const saveBooks = useCallback((nextBooks: BookItem[]) => {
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
        void setStorageJson(BOOKS_STORAGE_KEY, pendingBooksRef.current);
        pendingBooksRef.current = null;
      }
    };
  }, []);

  const archiveDeletedBooks = async (items: BookItem[]) => {
    await appendArchiveItems(...items.map((book) => createArchiveItem({
      source: 'book',
      reason: 'deleted',
      title: book.title,
      description: book.author,
      originalId: book.id,
      payload: book,
    })));
  };

  const openDatePicker = (mode: DatePickerMode, bookId?: string) => {
    setDatePickerMode(mode);
    setDatePickerBookId(bookId || null);
    setIsDatePickerVisible(true);
  };

  const closeDatePicker = () => {
    setIsDatePickerVisible(false);
    setDatePickerMode(null);
    setDatePickerBookId(null);
  };

  const applyDateToBook = async (bookId: string, field: 'startedAt' | 'finishedAt', value: number) => {
    const nextBooks = books.map((book) => {
      if (book.id !== bookId) return book;
      const updated = { ...book, [field]: value };
      if (field === 'finishedAt' && updated.startedAt && value < updated.startedAt) {
        updated.startedAt = value;
      }
      if (field === 'startedAt' && updated.finishedAt && updated.finishedAt < value) {
        updated.finishedAt = value;
      }
      return updated;
    });
    await saveBooks(nextBooks);
  };

  const handleDateConfirm = async (date: Date) => {
    const pickedValue = date.getTime();
    try {
      if (datePickerMode === 'manualStart') {
        setManualStartedAt(pickedValue);
        if (manualFinishedAt && manualFinishedAt < pickedValue) {
          setManualFinishedAt(pickedValue);
        }
      } else if (datePickerMode === 'manualEnd') {
        setManualFinishedAt(pickedValue);
        if (manualStartedAt && pickedValue < manualStartedAt) {
          setManualStartedAt(pickedValue);
        }
      } else if (datePickerMode === 'bookStart' && datePickerBookId) {
        await applyDateToBook(datePickerBookId, 'startedAt', pickedValue);
      } else if (datePickerMode === 'bookEnd' && datePickerBookId) {
        await applyDateToBook(datePickerBookId, 'finishedAt', pickedValue);
      }
    } catch {
      Alert.alert('Hata', 'Tarih gÃ¼ncellenemedi.');
    } finally {
      closeDatePicker();
    }
  };

  const isDuplicateBook = (title: string, author?: string) =>
    books.some(
      (book) =>
        book.title.toLocaleLowerCase('tr-TR') === title.toLocaleLowerCase('tr-TR') &&
        (book.author || '').toLocaleLowerCase('tr-TR') === (author || '').toLocaleLowerCase('tr-TR')
    );

  const isDuplicateBookExceptId = (bookId: string, title: string, author?: string) =>
    books.some(
      (book) =>
        book.id !== bookId &&
        book.title.toLocaleLowerCase('tr-TR') === title.toLocaleLowerCase('tr-TR') &&
        (book.author || '').toLocaleLowerCase('tr-TR') === (author || '').toLocaleLowerCase('tr-TR')
    );

  const addBook = async ({
    title,
    author,
    status,
    category,
    publisher,
    coverUrl,
    startedAt,
    finishedAt,
  }: {
    title: string;
    author?: string;
    status: BookStatus;
    category?: string;
    publisher?: string;
    coverUrl?: string;
    startedAt?: number;
    finishedAt?: number;
  }) => {
    const trimmedTitle = title.trim();
    const trimmedAuthor = author?.trim();
    const normalizedCategory = category?.trim() || 'Genel';
    const normalizedPublisher = publisher?.trim();
    const normalizedCoverUrl = normalizeCoverUrl(coverUrl);
    if (!trimmedTitle) {
      Alert.alert(tx('Eksik Bilgi', 'Missing Information'), tx('Kitap adÄ± boÅŸ olamaz.', 'Book title cannot be empty.'));
      return;
    }
    if (isDuplicateBook(trimmedTitle, trimmedAuthor)) {
      Alert.alert(tx('Tekrar', 'Duplicate'), tx('Bu kitap zaten kitaplÄ±kta var.', 'This book already exists in library.'));
      return;
    }
    if (coverUrl?.trim() && !normalizedCoverUrl) {
      Alert.alert(tx('HatalÄ± Kapak Linki', 'Invalid Cover Link'), tx('Kapak gÃ¶rseli iÃ§in geÃ§erli bir http/https linki gir.', 'Enter a valid http/https link for cover image.'));
      return;
    }
    const inferredDates = inferDatesByStatus(status, startedAt, finishedAt);

    const nextBooks: BookItem[] = [
      {
        id: `${Date.now()}-${Math.random()}`,
        title: trimmedTitle,
        author: trimmedAuthor || undefined,
        category: normalizedCategory,
        publisher: normalizedPublisher || undefined,
        status,
        coverUrl: normalizedCoverUrl,
        personalRating: normalizePersonalRating(personalRatingInput),
        isFavorite: isFavoriteInput,
        wouldRevisit: wouldRevisitInput,
        createdAt: Date.now(),
        startedAt: inferredDates.startedAt,
        finishedAt: inferredDates.finishedAt,
      },
      ...books,
    ];

    try {
      await saveBooks(nextBooks);
      setTitleInput('');
      setAuthorInput('');
      setPublisherInput('');
      setCoverUrlInput('');
      setManualStartedAt(undefined);
      setManualFinishedAt(undefined);
      setPersonalRatingInput('');
      setIsFavoriteInput(false);
      setWouldRevisitInput(false);
      Keyboard.dismiss();
    } catch {
      Alert.alert(tx('Hata', 'Error'), tx('Kitap kaydedilemedi.', 'Book could not be saved.'));
    }
  };

  const handleManualAdd = async () => {
    await addBook({
      title: titleInput,
      author: authorInput,
      status: selectedStatus,
      category: categoryInput,
      publisher: publisherInput,
      coverUrl: coverUrlInput,
      startedAt: manualStartedAt,
      finishedAt: manualFinishedAt,
    });
  };

  const clearCreateForm = () => {
    setTitleInput('');
    setAuthorInput('');
    setCategoryInput('');
    setPublisherInput('');
    setCoverUrlInput('');
    setManualStartedAt(undefined);
    setManualFinishedAt(undefined);
    setSelectedStatus('OkuyacaÄŸÄ±m');
    setPersonalRatingInput('');
    setIsFavoriteInput(false);
    setWouldRevisitInput(false);
    setCoverSuggestions([]);
    setSuggestionApplied(false);
  };

  const handleFindCoverSuggestions = async () => {
    const trimmedTitle = titleInput.trim();
    const trimmedAuthor = authorInput.trim();
    if (!trimmedTitle) {
      Alert.alert(tx('Eksik Bilgi', 'Missing Information'), tx('Kitap bulmak icin once kitap adini gir.', 'Enter the book title first.'));
      return;
    }

    setIsFindingCovers(true);
    try {
      const language = coverLanguageFilter === 'all' ? '' : coverLanguageFilter;
      const [googleResult, openLibraryResult] = await Promise.allSettled([
        (async () => {
          const params = new URLSearchParams({
            q: trimmedAuthor ? `intitle:${trimmedTitle} inauthor:${trimmedAuthor}` : `intitle:${trimmedTitle}`,
            maxResults: '12',
            printType: 'books',
          });
          if (language) params.append('langRestrict', language);
          const response = await fetch(`https://www.googleapis.com/books/v1/volumes?${params.toString()}`);
          const data = await response.json();
          const rows = Array.isArray(data?.items) ? data.items : [];
          return rows
            .map((item: { id?: string; volumeInfo?: { title?: string; authors?: string[]; categories?: string[]; publishedDate?: string; publisher?: string; imageLinks?: { thumbnail?: string; smallThumbnail?: string } } }): CoverSuggestion | null => {
              const info = item.volumeInfo;
              const url = normalizeCoverUrl(info?.imageLinks?.thumbnail || info?.imageLinks?.smallThumbnail);
              if (!info?.title || !url) return null;
              const authorName = getFirstString(info.authors);
              const publisherName = typeof info.publisher === 'string' ? info.publisher : undefined;
              const publishedYear = typeof info.publishedDate === 'string' ? info.publishedDate.slice(0, 4) : undefined;
              return {
                id: String(item.id || url),
                url,
                title: String(info.title),
                subtitle: ['Google Books', authorName, publisherName, publishedYear].filter(Boolean).join(' • '),
                author: authorName,
                publisher: publisherName,
                category: Array.isArray(info.categories) ? info.categories[0] : undefined,
              };
            })
            .filter((item: CoverSuggestion | null): item is CoverSuggestion => item !== null);
        })(),
        (async () => {
          const params = new URLSearchParams({ title: trimmedTitle, limit: '12' });
          if (trimmedAuthor) params.append('author', trimmedAuthor);
          if (language) params.append('language', language);
          const response = await fetch(`https://openlibrary.org/search.json?${params.toString()}`);
          const data = await response.json();
          const docs: OpenLibraryDoc[] = Array.isArray(data?.docs) ? (data.docs as OpenLibraryDoc[]) : [];
          return docs
            .map((doc: OpenLibraryDoc, index: number): CoverSuggestion | null => {
              const coverId = typeof doc?.cover_i === 'number' ? String(doc.cover_i) : '';
              if (!coverId) return null;
              const authorName = getFirstString(doc.author_name) || '';
              const publishYear = typeof doc?.first_publish_year === 'number' ? String(doc.first_publish_year) : '';
              const publisherName = getFirstString(doc.publisher) || '';
              const subjectName = getFirstString(doc.subject) || '';
              return {
                id: `${coverId}-${index}`,
                url: `https://covers.openlibrary.org/b/id/${coverId}-M.jpg`,
                title: typeof doc?.title === 'string' ? doc.title : trimmedTitle,
                subtitle: ['Open Library', authorName, publisherName, publishYear].filter(Boolean).join(' • '),
                author: authorName || undefined,
                publisher: publisherName || undefined,
                category: subjectName || undefined,
              };
            })
            .filter((item): item is CoverSuggestion => item !== null);
        })(),
      ]);

      const googleRows = googleResult.status === 'fulfilled' ? googleResult.value : [];
      const openLibraryRows = openLibraryResult.status === 'fulfilled' ? openLibraryResult.value : [];
      const suggestions = dedupeCoverSuggestions([...googleRows, ...openLibraryRows]).slice(0, 16);

      setCoverSuggestions(suggestions);
      if (suggestions.length === 0) {
        Alert.alert(tx('Kapak Bulunamadı', 'No Cover Found'), tx('Bu kitap için otomatik kapak önerisi bulunamadı.', 'No automatic cover suggestion found for this book.'));
      }
    } catch {
      Alert.alert(tx('Hata', 'Error'), tx('Kapak önerileri alınırken bir sorun oluştu.', 'An issue occurred while fetching cover suggestions.'));
    } finally {
      setIsFindingCovers(false);
    }
  };
  const handleApplyCoverSuggestion = (suggestion: CoverSuggestion) => {
    setEntryFormMode('detail');
    setSuggestionApplied(true);
    setTitleInput(suggestion.title || titleInput);
    if (suggestion.author && authorInput.trim().length === 0) {
      setAuthorInput(suggestion.author);
    }
    if (suggestion.publisher && publisherInput.trim().length === 0) {
      setPublisherInput(suggestion.publisher);
    }
    if (suggestion.category && categoryInput.trim().length === 0) {
      setCategoryInput(suggestion.category);
    }
    setCoverUrlInput(suggestion.url);
    Alert.alert(tx('Bilgiler Dolduruldu', 'Information Filled'), tx('Kapakla birlikte bulunabilen kitap bilgileri forma eklendi.', 'Book details found with the cover were added to the form.'));
  };

  const handleBulkAdd = async () => {
    const lines = bulkInput
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length === 0) {
      Alert.alert(tx('Eksik Bilgi', 'Missing Information'), tx('Ã–nce en az bir satÄ±r kitap bilgisi gir.', 'Enter at least one line of book info first.'));
      return;
    }

    const existingKeys = new Set(
      books.map(
        (book) =>
          `${book.title.toLocaleLowerCase('tr-TR')}|${(book.author || '').toLocaleLowerCase('tr-TR')}|${(book.publisher || '').toLocaleLowerCase('tr-TR')}`
      )
    );
    const incomingKeys = new Set<string>();

    const normalizedToAdd: {
      title: string;
      author?: string;
      category: string;
      publisher?: string;
      coverUrl?: string;
    }[] = [];

    let invalidLineCount = 0;
    let duplicateCount = 0;

    lines.forEach((line) => {
      const parsed = parseBulkBookLine(line);
      if (!parsed || !parsed.title.trim()) {
        invalidLineCount += 1;
        return;
      }

      const trimmedTitle = parsed.title.trim();
      const trimmedAuthor = parsed.author?.trim() || undefined;
      const normalizedPublisher = parsed.publisher?.trim() || publisherInput.trim() || undefined;
      const key = `${trimmedTitle.toLocaleLowerCase('tr-TR')}|${(trimmedAuthor || '').toLocaleLowerCase('tr-TR')}|${(normalizedPublisher || '').toLocaleLowerCase('tr-TR')}`;

      const resolvedCategories = resolvePresetCategories(parsed.category, categoryInput);
      if (resolvedCategories.length === 0) {
        invalidLineCount += 1;
        return;
      }
      const normalizedCategory = resolvedCategories.join(' / ');
      const normalizedCoverUrl = normalizeCoverUrl(parsed.coverUrl);
      if (parsed.coverUrl?.trim() && !normalizedCoverUrl) {
        invalidLineCount += 1;
        return;
      }
      if (existingKeys.has(key) || incomingKeys.has(key)) {
        duplicateCount += 1;
        return;
      }
      incomingKeys.add(key);
      normalizedToAdd.push({
        title: trimmedTitle,
        author: trimmedAuthor,
        category: normalizedCategory,
        publisher: normalizedPublisher,
        coverUrl: normalizedCoverUrl,
      });
    });

    if (normalizedToAdd.length === 0) {
      Alert.alert(tx('SonuÃ§ Yok', 'No Results'), tx('Eklenebilir yeni kitap bulunamadÄ±.', 'No new books available to add.'));
      return;
    }

    const inferredDates = inferDatesByStatus(selectedStatus, undefined, undefined);
    const now = Date.now();
    const bulkBooks: BookItem[] = normalizedToAdd.map((item, index) => ({
      id: `${now}-${index}-${Math.random()}`,
      title: item.title,
      author: item.author,
      category: item.category,
      publisher: item.publisher,
      status: selectedStatus,
      coverUrl: item.coverUrl,
      createdAt: now - index,
      startedAt: inferredDates.startedAt,
      finishedAt: inferredDates.finishedAt,
    }));

    try {
      await saveBooks([...bulkBooks, ...books]);
      setBulkInput('');
      Keyboard.dismiss();
      Alert.alert(
        tx('Toplu Ekleme TamamlandÄ±', 'Bulk Import Completed'),
        tx(`${bulkBooks.length} kitap eklendi.${duplicateCount > 0 ? ` ${duplicateCount} satÄ±r tekrar olduÄŸu iÃ§in atlandÄ±.` : ''}${invalidLineCount > 0 ? ` ${invalidLineCount} satÄ±r format/link hatasÄ± nedeniyle atlandÄ±.` : ''}`, `${bulkBooks.length} books added.${duplicateCount > 0 ? ` ${duplicateCount} lines skipped as duplicates.` : ''}${invalidLineCount > 0 ? ` ${invalidLineCount} lines skipped due to format/link errors.` : ''}`)
      );
    } catch {
      Alert.alert(tx('Hata', 'Error'), tx('Toplu ekleme sÄ±rasÄ±nda bir sorun oluÅŸtu.', 'An issue occurred during bulk import.'));
    }
  };

  const openEditBookModal = (book: BookItem) => {
    setEditBookId(book.id);
    setEditTitleInput(book.title);
    setEditAuthorInput(book.author || '');
    setEditCategoryInput(book.category || '');
    setEditPublisherInput(book.publisher || '');
    setEditCoverUrlInput(book.coverUrl || '');
    setEditStatus(book.status);
    setEditPersonalRatingInput(book.personalRating ? String(book.personalRating) : '');
    setEditIsFavorite(Boolean(book.isFavorite));
    setEditWouldRevisit(Boolean(book.wouldRevisit));
    setIsEditModalVisible(true);
  };

  const closeEditBookModal = () => {
    setIsEditModalVisible(false);
    setEditBookId(null);
  };

  const handleSaveBookEdits = async () => {
    if (!editBookId) return;

    const trimmedTitle = editTitleInput.trim();
    const trimmedAuthor = editAuthorInput.trim() || undefined;
    const trimmedCategory = editCategoryInput.trim() || 'Genel';
    const trimmedPublisher = editPublisherInput.trim() || undefined;
    const normalizedCoverUrl = normalizeCoverUrl(editCoverUrlInput);

    if (!trimmedTitle) {
      Alert.alert('Eksik Bilgi', 'Kitap adÄ± boÅŸ olamaz.');
      return;
    }

    if (isDuplicateBookExceptId(editBookId, trimmedTitle, trimmedAuthor)) {
      Alert.alert('Tekrar', 'AynÄ± kitap adÄ± ve yazarla baÅŸka kayÄ±t zaten var.');
      return;
    }

    if (editCoverUrlInput.trim() && !normalizedCoverUrl) {
      Alert.alert('HatalÄ± Kapak Linki', 'Kapak gÃ¶rseli iÃ§in geÃ§erli bir http/https linki gir.');
      return;
    }

    try {
      const nextBooks = books.map((book) => {
        if (book.id !== editBookId) return book;
        const inferredDates = inferDatesByStatus(editStatus, book.startedAt, book.finishedAt);
        return {
          ...book,
          title: trimmedTitle,
          author: trimmedAuthor,
          category: trimmedCategory,
          publisher: trimmedPublisher,
          coverUrl: normalizedCoverUrl,
          status: editStatus,
          personalRating: normalizePersonalRating(editPersonalRatingInput),
          isFavorite: editIsFavorite,
          wouldRevisit: editWouldRevisit,
          startedAt: inferredDates.startedAt,
          finishedAt: inferredDates.finishedAt,
        };
      });
      await saveBooks(nextBooks);
      closeEditBookModal();
    } catch {
      Alert.alert('Hata', 'Kitap gÃ¼ncellenemedi.');
    }
  };

  const updateBookPreferences = async (bookId: string, patch: Omit<Partial<BookItem>, 'personalRating'> & { personalRating?: string | number }) => {
    const nextBooks = books.map((book) => (book.id === bookId ? normalizeBook({ ...book, ...patch } as Partial<BookItem>) || book : book));
    await saveBooks(nextBooks);
  };

  const commitInlineRating = async (bookId: string) => {
    const target = books.find((book) => book.id === bookId);
    if (!target) return;
    if (target.status === 'OkuyacaÄŸÄ±m') {
      setListRatingDrafts((prev) => {
        const next = { ...prev };
        delete next[bookId];
        return next;
      });
      return;
    }
    const nextValue = listRatingDrafts[bookId] ?? (target.personalRating ? String(target.personalRating) : '');
    await updateBookPreferences(bookId, { personalRating: nextValue });
    setListRatingDrafts((prev) => {
      const next = { ...prev };
      delete next[bookId];
      return next;
    });
  };

  const getInlineRatingValue = (book: BookItem) => listRatingDrafts[book.id] ?? (book.personalRating ? String(book.personalRating) : '');

  const handleDeleteBook = (bookId: string) => {
    Alert.alert('KitabÄ± Sil', 'Bu kitabÄ± kitaplÄ±ktan kaldÄ±rmak istiyor musun?', [
      { text: 'VazgeÃ§', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: async () => {
          try {
            const targetBook = books.find((book) => book.id === bookId);
            const nextBooks = books.filter((book) => book.id !== bookId);
            await saveBooks(nextBooks);
            if (targetBook) {
              await archiveDeletedBooks([targetBook]);
            }
          } catch {
            Alert.alert('Hata', 'Kitap silinemedi.');
          }
        },
      },
    ]);
  };

  const handleCycleStatus = async (bookId: string) => {
    try {
      const nextBooks = books.map((book) => {
        if (book.id !== bookId) return book;
        const nextStatus = getNextStatus(book.status);
        const inferredDates = inferDatesByStatus(nextStatus, book.startedAt, book.finishedAt);
        return {
          ...book,
          status: nextStatus,
          startedAt: inferredDates.startedAt,
          finishedAt: inferredDates.finishedAt,
        };
      });
      await saveBooks(nextBooks);
    } catch {
      Alert.alert('Hata', 'Kitap durumu gÃ¼ncellenemedi.');
    }
  };

  const handleBulkDeleteFiltered = () => {
    if (filteredBooks.length === 0) {
      Alert.alert('SeÃ§im Yok', 'Toplu silme iÃ§in Ã¶nce filtreye uygun kitap olmalÄ±.');
      return;
    }
    Alert.alert(
      'Toplu Silme',
      `${filteredBooks.length} kitabÄ± silmek istiyor musun?`,
      [
        { text: 'VazgeÃ§', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: async () => {
            try {
              const idsToDelete = new Set(filteredBooks.map((book) => book.id));
              const nextBooks = books.filter((book) => !idsToDelete.has(book.id));
              await saveBooks(nextBooks);
              await archiveDeletedBooks(filteredBooks);
            } catch {
              Alert.alert('Hata', 'Toplu silme sÄ±rasÄ±nda bir sorun oluÅŸtu.');
            }
          },
        },
      ]
    );
  };

  const handleBulkDeleteAll = () => {
    if (books.length === 0) {
      Alert.alert('BoÅŸ KitaplÄ±k', 'Silinecek kitap bulunamadÄ±.');
      return;
    }
    Alert.alert(
      'TÃ¼m KitaplarÄ± Sil',
      `KitaplÄ±ktaki ${books.length} kitabÄ±n tamamÄ± silinecek. Emin misin?`,
      [
        { text: 'VazgeÃ§', style: 'cancel' },
        {
          text: 'Hepsini Sil',
          style: 'destructive',
          onPress: async () => {
            try {
              await archiveDeletedBooks(books);
              await saveBooks([]);
            } catch {
              Alert.alert('Hata', 'TÃ¼m kitaplar silinemedi.');
            }
          },
        },
      ]
    );
  };

  const handleExportFiltered = async () => {
    if (filteredBooks.length === 0) {
      Alert.alert(tx('SonuÃ§ Yok', 'No Results'), tx('DÄ±ÅŸa aktarÄ±lacak kitap bulunamadÄ±.', 'No books to export.'));
      return;
    }
    const header = tx('Her satÄ±r: Kitap AdÄ± | Yazar | TÃ¼r | YayÄ±nevi | URL', 'Each line: Book Title | Author | Genre | Publisher | URL');
    const body = filteredBooks
      .map((book) => {
        return [
          book.title,
          book.author || '-',
          book.category || '-',
          book.publisher || '-',
          book.coverUrl || '-',
        ].join(' | ');
      })
      .join('\n');
    try {
      await Share.share({
        title: tx('KitaplÄ±k DÄ±ÅŸa Aktarma', 'Library Export'),
        message: `${header}\n${body}`,
      });
    } catch {
      Alert.alert(tx('Hata', 'Error'), tx('DÄ±ÅŸa aktarma sÄ±rasÄ±nda bir sorun oluÅŸtu.', 'An error occurred during export.'));
    }
  };

  const categoryFilters = useMemo(() => {
    const allCategories = new Set<string>(['Tümü']);
    PRESET_BOOK_CATEGORIES.forEach((category) => allCategories.add(category));
    books.forEach((book) => {
      splitCategoryTokens(book.category).forEach((token) => allCategories.add(token));
    });
    return Array.from(allCategories);
  }, [books]);

  const { statusCounts, categoryCounts } = useMemo(() => {
    const statusCounts: Record<string, number> = { Tümü: books.length };
    const categoryCounts: Record<string, number> = { Tümü: books.length };
    BOOK_STATUSES.forEach((status) => {
      statusCounts[status] = 0;
    });
    categoryFilters
      .filter((filter) => filter !== 'Tümü')
      .forEach((filter) => {
        categoryCounts[filter] = 0;
      });
    books.forEach((book) => {
      statusCounts[book.status] = (statusCounts[book.status] || 0) + 1;
      splitCategoryTokens(book.category).forEach((token) => {
        categoryCounts[token] = (categoryCounts[token] || 0) + 1;
      });
    });
    return { statusCounts, categoryCounts };
  }, [books, categoryFilters]);

  const filteredBooks = useMemo(() => {
    const normalizedQuery = localSearchQuery.trim().toLocaleLowerCase('tr-TR');
    return books
      .filter((book) => {
        const matchStatus = statusFilter === 'Tümü' || book.status === statusFilter;
        const matchCategory = categoryFilter === 'Tümü' || splitCategoryTokens(book.category).includes(categoryFilter);
        if (!matchStatus || !matchCategory) return false;
        if (!normalizedQuery) return true;
        return (
          book.title.toLocaleLowerCase('tr-TR').includes(normalizedQuery) ||
          (book.author || '').toLocaleLowerCase('tr-TR').includes(normalizedQuery) ||
          book.category.toLocaleLowerCase('tr-TR').includes(normalizedQuery) ||
          (book.publisher || '').toLocaleLowerCase('tr-TR').includes(normalizedQuery)
        );
      })
      .sort((a, b) => {
        if (sortBy === 'oldest') return a.createdAt - b.createdAt;
        if (sortBy === 'title') return a.title.localeCompare(b.title, 'tr');
        if (sortBy === 'author') return (a.author || '').localeCompare(b.author || '', 'tr');
        if (sortBy === 'favoriteFirst') return Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)) || (b.createdAt - a.createdAt);
        if (sortBy === 'rereadFirst') return Number(Boolean(b.wouldRevisit)) - Number(Boolean(a.wouldRevisit)) || (b.createdAt - a.createdAt);
        return b.createdAt - a.createdAt;
      });
  }, [books, categoryFilter, localSearchQuery, sortBy, statusFilter]);

  useEffect(() => {
    setVisibleBookCount(BOOKS_PAGE_SIZE);
  }, [localSearchQuery, statusFilter, categoryFilter, sortBy, books.length]);

  const visibleFilteredBooks = useMemo(
    () => filteredBooks.slice(0, visibleBookCount),
    [filteredBooks, visibleBookCount]
  );
  const hasMoreBooks = visibleBookCount < filteredBooks.length;

  const handleStatusFilterChange = useCallback((value: string) => {
    startFilterTransition(() => setStatusFilter(value as StatusFilter));
  }, [startFilterTransition]);

  const handleCategoryFilterChange = useCallback((value: string) => {
    startFilterTransition(() => setCategoryFilter(value));
  }, [startFilterTransition]);

  const handleSortChange = useCallback((value: string) => {
    startFilterTransition(() => setSortBy(value as SortMode));
  }, [startFilterTransition]);

  const statusFilterOptions = useMemo<BookChipOption[]>(
    () => STATUS_FILTERS.map((filter) => ({
      key: filter,
      label: `${tx(filter, filter === 'Tümü' ? 'All' : getBookStatusLabel(filter, tx))} â€¢ ${statusCounts[filter] ?? 0}`,
    })),
    [statusCounts, tx]
  );

  const categoryFilterOptions = useMemo<BookChipOption[]>(
    () => categoryFilters.map((filter) => ({
      key: filter,
      label: `${filter === 'Tümü' ? tx('Tümü', 'All') : translateText(filter)} â€¢ ${categoryCounts[filter] ?? 0}`,
    })),
    [categoryCounts, categoryFilters, translateText, tx]
  );

  const sortOptions = useMemo<BookChipOption[]>(
    () => ([
      { key: 'newest', tr: 'Yeni', en: 'Newest' },
      { key: 'oldest', tr: 'Eski', en: 'Oldest' },
      { key: 'title', tr: 'Ada GÃ¶re', en: 'By Title' },
      { key: 'author', tr: 'Yazara GÃ¶re', en: 'By Author' },
      { key: 'favoriteFirst', tr: 'Favori Ã–nce', en: 'Favorites First' },
      { key: 'rereadFirst', tr: 'Tekrar Okurum Ã–nce', en: 'Read Again First' },
    ] as const).map((option) => ({ key: option.key, label: tx(option.tr, option.en) })),
    [tx]
  );

  const listHeader = (
    <>
      <AppHeader title={tx('KitaplÄ±k', 'Library')} icon="library-outline" />

      <AppCard style={styles.section}>
        <View style={styles.quickActionRow}>
          <AppButton
            title={isCreatePanelVisible ? tx('Yeni KayÄ±t BÃ¶lÃ¼mÃ¼nÃ¼ Kapat', 'Close New Entry Section') : tx('Yeni KayÄ±t', 'New Entry')}
            variant="secondary"
            onPress={() => {
              if (isCreatePanelVisible) {
                clearCreateForm();
                setIsCreatePanelVisible(false);
                setEntryFormMode('quick');
                return;
              }
              setEntryFormMode('quick');
              setIsCreatePanelVisible(true);
            }}
            leftIcon={<Ionicons name={isCreatePanelVisible ? 'chevron-up-outline' : 'add-circle-outline'} size={18} color="#FFFFFF" />}
          />
        </View>
      </AppCard>

      {isCreatePanelVisible ? (
        <AppCard style={styles.section}>
          <Text style={styles.sectionTitle}>{tx('Yeni KayÄ±t', 'New Entry')}</Text>
          <View style={styles.chipsContainer}>
            <TouchableOpacity style={[styles.chipButton, entryFormMode === 'quick' ? styles.chipButtonActive : null]} onPress={() => setEntryFormMode('quick')}>
              <Text style={[styles.chipButtonText, entryFormMode === 'quick' ? styles.chipButtonTextActive : null]}>{tx('HÄ±zlÄ± Ekle', 'Quick Add')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.chipButton, entryFormMode === 'detail' ? styles.chipButtonActive : null]} onPress={() => setEntryFormMode('detail')}>
              <Text style={[styles.chipButtonText, entryFormMode === 'detail' ? styles.chipButtonTextActive : null]}>{tx('DetaylÄ±', 'Detailed')}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.chipButton, entryFormMode === 'bulk' ? styles.chipButtonActive : null]} onPress={() => setEntryFormMode('bulk')}>
              <Text style={[styles.chipButtonText, entryFormMode === 'bulk' ? styles.chipButtonTextActive : null]}>{tx('Toplu', 'Bulk')}</Text>
            </TouchableOpacity>
          </View>
          {entryFormMode === 'quick' ? (
            <>
              <AppInput style={styles.input} placeholder="Kitap adÄ±" value={titleInput} onChangeText={setTitleInput} />
              <AppInput style={styles.input} placeholder="Yazar (opsiyonel)" value={authorInput} onChangeText={setAuthorInput} />
              <View style={styles.chipsContainer}>
                {BOOK_STATUSES.map((status) => (
                  <TouchableOpacity
                    key={status}
                    style={[styles.chipButton, selectedStatus === status ? styles.chipButtonActive : null]}
                    onPress={() => setSelectedStatus(status)}
                  >
                    <Text style={[styles.chipButtonText, selectedStatus === status ? styles.chipButtonTextActive : null]}>
                      {getBookStatusLabel(status, tx)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              {selectedStatus !== 'OkuyacaÄŸÄ±m' ? (
                <>
                  <Text style={styles.subtleLabel}>{tx('KiÅŸisel PuanÄ±n', 'Your Rating')}</Text>
                  <AppInput style={styles.input} placeholder={tx('Puan (8.1)', 'Rating (8.1)')} value={personalRatingInput} onChangeText={setPersonalRatingInput} keyboardType="decimal-pad" />
                </>
              ) : null}
              <View style={styles.chipsContainer}>
                <TouchableOpacity style={[styles.chipButton, isFavoriteInput ? styles.chipButtonActive : null]} onPress={() => setIsFavoriteInput((current) => !current)}>
                  <Text style={[styles.chipButtonText, isFavoriteInput ? styles.chipButtonTextActive : null]}>{tx('Favori', 'Favorite')}</Text>
                </TouchableOpacity>
                {selectedStatus !== 'OkuyacaÄŸÄ±m' ? (
                  <TouchableOpacity style={[styles.chipButton, wouldRevisitInput ? styles.chipButtonActive : null]} onPress={() => setWouldRevisitInput((current) => !current)}>
                    <Text style={[styles.chipButtonText, wouldRevisitInput ? styles.chipButtonTextActive : null]}>{tx('Tekrar Okurum', 'Read Again')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <View style={styles.dateActionsRow}>
                <AppButton title={isFindingCovers ? 'AranÄ±yor...' : tx('Kitap Bul', 'Find Book')} variant="secondary" style={styles.dateActionButton} onPress={handleFindCoverSuggestions} disabled={isFindingCovers} />
              </View>
              {suggestionApplied ? (
                <View style={styles.suggestionAppliedRow}>
                  <Text style={styles.suggestionAppliedText}>{tx('Ã–neriden dolduruldu.', 'Filled from suggestion.')}</Text>
                  <TouchableOpacity onPress={clearCreateForm}>
                    <Text style={styles.suggestionAppliedLink}>{tx('Temizle', 'Clear')}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              {coverSuggestions.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.coverSuggestionsRow}>
                  {coverSuggestions.map((suggestion) => (
                    <TouchableOpacity
                      key={suggestion.id}
                      style={styles.coverSuggestionCard}
                      onPress={() => handleApplyCoverSuggestion(suggestion)}
                    >
                      <ExpoImage source={{ uri: suggestion.url }} style={styles.coverSuggestionImage} contentFit="cover" />
                      <Text style={styles.coverSuggestionTitle} numberOfLines={2}>
                        {suggestion.title}
                      </Text>
                      {suggestion.subtitle ? (
                        <Text style={styles.coverSuggestionSubtitle} numberOfLines={2}>
                          {suggestion.subtitle}
                        </Text>
                      ) : null}
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              ) : null}
              <AppButton
                title={tx('Kitap Ekle', 'Add Book')}
                style={styles.primaryButton}
                leftIcon={<Ionicons name="add-circle-outline" size={20} color="#FFFFFF" />}
                onPress={handleManualAdd}
              />
            </>
          ) : null}
          {entryFormMode === 'detail' ? (
            <>
              <AppInput style={styles.input} placeholder="Kitap adÄ±" value={titleInput} onChangeText={setTitleInput} />
              <AppInput style={styles.input} placeholder="Yazar (opsiyonel)" value={authorInput} onChangeText={setAuthorInput} />
              <AppInput style={styles.input} placeholder="Kategori (Ã¶r. Roman)" value={categoryInput} onChangeText={setCategoryInput} />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterRow}>
                {PRESET_BOOK_CATEGORIES.map((category) => (
                  <TouchableOpacity
                    key={`manual-category-${category}`}
                    style={[styles.filterButton, categoryInput === category ? styles.filterButtonActive : null]}
                    onPress={() => setCategoryInput(category)}
                  >
                    <Text style={[styles.filterButtonText, categoryInput === category ? styles.filterButtonTextActive : null]}>
                      {translateText(category)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <AppInput style={styles.input} placeholder="YayÄ±nevi (opsiyonel)" value={publisherInput} onChangeText={setPublisherInput} />
              <AppInput
                style={styles.input}
                placeholder="Kapak gÃ¶rseli URL (opsiyonel)"
                value={coverUrlInput}
                onChangeText={(value) => {
                  setCoverUrlInput(value);
                }}
                autoCapitalize="none"
              />
              <AppButton
                title={isFindingCovers ? 'AranÄ±yor...' : tx('Kitap Bul', 'Find Book')}
                variant="secondary"
                style={styles.coverSuggestButton}
                onPress={handleFindCoverSuggestions}
                disabled={isFindingCovers}
              />
              {suggestionApplied ? (
                <View style={styles.suggestionAppliedRow}>
                  <Text style={styles.suggestionAppliedText}>{tx('Ã–neriden dolduruldu.', 'Filled from suggestion.')}</Text>
                  <TouchableOpacity onPress={clearCreateForm}>
                    <Text style={styles.suggestionAppliedLink}>{tx('Temizle', 'Clear')}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              <View style={styles.coverLanguageRow}>
                <TouchableOpacity style={[styles.coverLanguageChip, coverLanguageFilter === 'all' ? styles.coverLanguageChipActive : null]} onPress={() => setCoverLanguageFilter('all')}>
                  <Text style={[styles.coverLanguageChipText, coverLanguageFilter === 'all' ? styles.coverLanguageChipTextActive : null]}>{tx('Tümü', 'All')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.coverLanguageChip, coverLanguageFilter === 'tur' ? styles.coverLanguageChipActive : null]} onPress={() => setCoverLanguageFilter('tur')}>
                  <Text style={[styles.coverLanguageChipText, coverLanguageFilter === 'tur' ? styles.coverLanguageChipTextActive : null]}>{tx('TÃ¼rkÃ§e', 'Turkish')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.coverLanguageChip, coverLanguageFilter === 'eng' ? styles.coverLanguageChipActive : null]} onPress={() => setCoverLanguageFilter('eng')}>
                  <Text style={[styles.coverLanguageChipText, coverLanguageFilter === 'eng' ? styles.coverLanguageChipTextActive : null]}>{tx('Ä°ngilizce', 'English')}</Text>
                </TouchableOpacity>
              </View>
              {coverSuggestions.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.coverSuggestionsRow}>
                  {coverSuggestions.map((suggestion) => (
                    <TouchableOpacity
                      key={suggestion.id}
                      style={styles.coverSuggestionCard}
                      onPress={() => handleApplyCoverSuggestion(suggestion)}
                    >
                      <ExpoImage source={{ uri: suggestion.url }} style={styles.coverSuggestionImage} contentFit="cover" />
                      <Text style={styles.coverSuggestionTitle} numberOfLines={2}>
                        {suggestion.title}
                      </Text>
                      {suggestion.subtitle ? (
                        <Text style={styles.coverSuggestionSubtitle} numberOfLines={2}>
                          {suggestion.subtitle}
                        </Text>
                      ) : null}
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              ) : null}
              <View style={styles.chipsContainer}>
                {BOOK_STATUSES.map((status) => (
                  <TouchableOpacity
                    key={status}
                    style={[styles.chipButton, selectedStatus === status ? styles.chipButtonActive : null]}
                    onPress={() => setSelectedStatus(status)}
                  >
                    <Text style={[styles.chipButtonText, selectedStatus === status ? styles.chipButtonTextActive : null]}>
                      {getBookStatusLabel(status, tx)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              {selectedStatus !== 'OkuyacaÄŸÄ±m' ? (
                <>
                  <Text style={styles.subtleLabel}>{tx('KiÅŸisel PuanÄ±n', 'Your Rating')}</Text>
                  <AppInput style={styles.input} placeholder={tx('Puan (8.1)', 'Rating (8.1)')} value={personalRatingInput} onChangeText={setPersonalRatingInput} keyboardType="decimal-pad" />
                </>
              ) : null}
              <View style={styles.chipsContainer}>
                <TouchableOpacity style={[styles.chipButton, isFavoriteInput ? styles.chipButtonActive : null]} onPress={() => setIsFavoriteInput((current) => !current)}>
                  <Text style={[styles.chipButtonText, isFavoriteInput ? styles.chipButtonTextActive : null]}>{tx('Favori', 'Favorite')}</Text>
                </TouchableOpacity>
                {selectedStatus !== 'OkuyacaÄŸÄ±m' ? (
                  <TouchableOpacity style={[styles.chipButton, wouldRevisitInput ? styles.chipButtonActive : null]} onPress={() => setWouldRevisitInput((current) => !current)}>
                    <Text style={[styles.chipButtonText, wouldRevisitInput ? styles.chipButtonTextActive : null]}>{tx('Tekrar Okurum', 'Read Again')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <View style={styles.dateActionsRow}>
                <AppButton
                  title={`${tx('BaÅŸlama', 'Start')}: ${formatDateTime(manualStartedAt)}`}
                  variant="secondary"
                  style={styles.dateActionButton}
                  onPress={() => openDatePicker('manualStart')}
                />
                <AppButton
                  title={`${tx('BitiÅŸ', 'Finish')}: ${formatDateTime(manualFinishedAt)}`}
                  variant="secondary"
                  style={styles.dateActionButton}
                  onPress={() => openDatePicker('manualEnd')}
                />
              </View>
              <AppButton
                title={tx('BaÅŸlama/BitiÅŸ Tarihini Temizle', 'Clear Start/Finish Dates')}
                variant="secondary"
                style={styles.secondaryButton}
                onPress={() => {
                  setManualStartedAt(undefined);
                  setManualFinishedAt(undefined);
                }}
              />
              <AppButton
                title={tx('Kitap Ekle', 'Add Book')}
                style={styles.primaryButton}
                leftIcon={<Ionicons name="add-circle-outline" size={20} color="#FFFFFF" />}
                onPress={handleManualAdd}
              />
            </>
          ) : null}
        </AppCard>
      ) : null}

      {isCreatePanelVisible && entryFormMode === 'bulk' ? (
        <AppCard style={styles.section}>
          <Text style={styles.sectionTitle}>{tx('PCâ€™den Toplu Ekle', 'Bulk Import from PC')}</Text>
          <Text style={styles.bulkHint}>{tx('Her satÄ±r: Kitap AdÄ± | Yazar | TÃ¼r | YayÄ±nevi | URL (Birden Ã§ok tÃ¼r iÃ§in "/" kullanÄ±n)', 'Each line: Book Title | Author | Genre | Publisher | URL (Use "/" for multiple genres)')}</Text>
          <AppInput
            style={[styles.input, styles.bulkInput]}
            placeholder={tx('Ã–rnek:\nAspidistra | George Orwell | Klasikler / Roman & Edebiyat | Yakamoz YayÄ±nlarÄ± |\nSimyacÄ± | Paulo Coelho | Roman & Edebiyat | Can', 'Example:\nAspidistra | George Orwell | Classics / Novels & Literature | Yakamoz Publishing |\nThe Alchemist | Paulo Coelho | Novels & Literature | HarperCollins')}
            value={bulkInput}
            onChangeText={setBulkInput}
            multiline
            textAlignVertical="top"
          />
          <View style={styles.bulkButtonWrap}>
            <AppButton
              title={tx('SatÄ±rlarÄ± Toplu Ekle', 'Bulk Add Lines')}
              variant="secondary"
              style={styles.secondaryButton}
              leftIcon={<Ionicons name="list-outline" size={20} color="#FFFFFF" />}
              onPress={handleBulkAdd}
            />
          </View>
        </AppCard>
      ) : null}

      <AppCard style={[styles.section, styles.booksListSection]}>
        <Text style={styles.sectionTitle}>{tx('KitaplarÄ±m', 'My Books')}</Text>
        <AppInput
          style={styles.input}
          placeholder="KitaplÄ±k iÃ§inde ara"
          value={localSearchQuery}
          onChangeText={setLocalSearchQuery}
        />
        <View style={styles.filterRow}>
          <BookChipRow options={statusFilterOptions} selectedKey={statusFilter} onSelect={handleStatusFilterChange} />
        </View>
        <View style={styles.filterRow}>
          <BookChipRow options={categoryFilterOptions} selectedKey={categoryFilter} onSelect={handleCategoryFilterChange} />
        </View>
        <View style={styles.filterRow}>
          <BookChipRow options={sortOptions} selectedKey={sortBy} onSelect={handleSortChange} />
        </View>

        <View style={styles.bulkDeleteRow}>
          <AppButton
            title={tx('DÄ±ÅŸa Aktar', 'Export')}
            variant="secondary"
            size="sm"
            style={styles.bulkDeleteButton}
            leftIcon={<Ionicons name="share-social-outline" size={16} color="#FFFFFF" />}
            onPress={handleExportFiltered}
          />
          <AppButton
            title={tx('Filtredekileri Sil', 'Delete Filtered')}
            variant="secondary"
            size="sm"
            style={styles.bulkDeleteButton}
            leftIcon={<Ionicons name="trash-outline" size={16} color="#FFFFFF" />}
            onPress={handleBulkDeleteFiltered}
          />
          <AppButton
            title={tx('TümünÃ¼ Sil', 'Delete All')}
            variant="danger"
            size="sm"
            style={styles.bulkDeleteButton}
            leftIcon={<Ionicons name="alert-circle-outline" size={16} color="#FFFFFF" />}
            onPress={handleBulkDeleteAll}
          />
        </View>
        {isLoading ? <ActivityIndicator size="small" color="#0A84FF" style={styles.loadingIndicator} /> : null}
      </AppCard>
    </>
  );

  const listFooter = hasMoreBooks ? (
    <AppButton
      title={`${tx('Daha Fazla YÃ¼kle', 'Load More')} (${filteredBooks.length - visibleFilteredBooks.length})`}
      variant="secondary"
      style={styles.loadMoreButton}
      onPress={() => setVisibleBookCount((prev) => prev + BOOKS_PAGE_SIZE)}
    />
  ) : (
    <View style={styles.listEndSpacer} />
  );

  const listEmpty = !isLoading ? (
    <AppCard style={styles.section}>
      <Text style={styles.emptyText}>{tx('HenÃ¼z bu filtreye uygun bir kitap yok.', 'No books match this filter yet.')}</Text>
    </AppCard>
  ) : null;

  return (
    <AppScreen contentStyle={styles.screenContent}>
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <FlatList
          data={visibleFilteredBooks}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.inner}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={8}
          maxToRenderPerBatch={6}
          windowSize={5}
          removeClippedSubviews
          ListHeaderComponent={listHeader}
          ListEmptyComponent={listEmpty}
          ListFooterComponent={listFooter}
          renderItem={({ item: book }) => (
            <BookCard
              book={book}
              hasCoverError={Boolean(coverLoadErrors[book.id])}
              ratingDraft={getInlineRatingValue(book)}
              onCoverError={(bookId) => {
                setCoverLoadErrors((prev) => ({ ...prev, [bookId]: true }));
              }}
              onCycleStatus={handleCycleStatus}
              onOpenDatePicker={openDatePicker}
              onOpenEditModal={openEditBookModal}
              onDeleteBook={handleDeleteBook}
              onRatingDraftChange={(bookId, value) => setListRatingDrafts((prev) => ({ ...prev, [bookId]: value }))}
              onCommitInlineRating={(bookId) => void commitInlineRating(bookId)}
              onToggleFavorite={(bookId) => void updateBookPreferences(bookId, { isFavorite: !book.isFavorite })}
              onToggleRevisit={(bookId) => void updateBookPreferences(bookId, { wouldRevisit: !book.wouldRevisit })}
            />
          )}
        />
      </TouchableWithoutFeedback>
      <Modal
        visible={isEditModalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeEditBookModal}
      >
        <View style={styles.editModalOverlay}>
          <View style={styles.editModalCard}>
            <Text style={styles.editModalTitle}>{tx('KitabÄ± DÃ¼zenle', 'Edit Book')}</Text>
            <ScrollView>
              <AppInput
                style={styles.input}
                placeholder="Kitap adÄ±"
                value={editTitleInput}
                onChangeText={setEditTitleInput}
              />
              <AppInput
                style={styles.input}
                placeholder="Yazar (opsiyonel)"
                value={editAuthorInput}
                onChangeText={setEditAuthorInput}
              />
              <AppInput
                style={styles.input}
                placeholder="Kategori"
                value={editCategoryInput}
                onChangeText={setEditCategoryInput}
              />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterRow}>
                {PRESET_BOOK_CATEGORIES.map((category) => (
                  <TouchableOpacity
                    key={`edit-category-${category}`}
                    style={[styles.filterButton, editCategoryInput === category ? styles.filterButtonActive : null]}
                    onPress={() => setEditCategoryInput(category)}
                  >
                    <Text style={[styles.filterButtonText, editCategoryInput === category ? styles.filterButtonTextActive : null]}>
                      {translateText(category)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <AppInput
                style={styles.input}
                placeholder="YayÄ±nevi (opsiyonel)"
                value={editPublisherInput}
                onChangeText={setEditPublisherInput}
              />
              <AppInput
                style={styles.input}
                placeholder="Kapak URL (opsiyonel)"
                value={editCoverUrlInput}
                onChangeText={setEditCoverUrlInput}
                autoCapitalize="none"
              />
              {editStatus !== 'OkuyacaÄŸÄ±m' ? (
                <>
                  <Text style={styles.subtleLabel}>{tx('KiÅŸisel PuanÄ±n', 'Your Rating')}</Text>
                  <AppInput
                    style={styles.input}
                    placeholder={tx('Puan (8.1)', 'Rating (8.1)')}
                    value={editPersonalRatingInput}
                    onChangeText={setEditPersonalRatingInput}
                    keyboardType="decimal-pad"
                  />
                </>
              ) : null}
              <View style={styles.chipsContainer}>
                <TouchableOpacity style={[styles.chipButton, editIsFavorite ? styles.chipButtonActive : null]} onPress={() => setEditIsFavorite((current) => !current)}>
                  <Text style={[styles.chipButtonText, editIsFavorite ? styles.chipButtonTextActive : null]}>{tx('Favori', 'Favorite')}</Text>
                </TouchableOpacity>
                {editStatus !== 'OkuyacaÄŸÄ±m' ? (
                  <TouchableOpacity style={[styles.chipButton, editWouldRevisit ? styles.chipButtonActive : null]} onPress={() => setEditWouldRevisit((current) => !current)}>
                    <Text style={[styles.chipButtonText, editWouldRevisit ? styles.chipButtonTextActive : null]}>{tx('Tekrar Okurum', 'Read Again')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <View style={styles.chipsContainer}>
                {BOOK_STATUSES.map((status) => (
                  <TouchableOpacity
                    key={`edit-${status}`}
                    style={[styles.chipButton, editStatus === status ? styles.chipButtonActive : null]}
                    onPress={() => setEditStatus(status)}
                  >
                    <Text style={[styles.chipButtonText, editStatus === status ? styles.chipButtonTextActive : null]}>
                      {getBookStatusLabel(status, tx)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
            <View style={styles.editModalButtonRow}>
              <AppButton
                title={tx('VazgeÃ§', 'Cancel')}
                variant="secondary"
                style={styles.editModalButton}
                onPress={closeEditBookModal}
              />
              <AppButton
                title={tx('Kaydet', 'Save')}
                style={styles.editModalButton}
                onPress={handleSaveBookEdits}
              />
            </View>
          </View>
        </View>
      </Modal>
      <DateTimePickerModal
        isVisible={isDatePickerVisible}
        mode="datetime"
        onConfirm={handleDateConfirm}
        onCancel={closeDatePicker}
        locale={language === 'en' ? 'en-US' : 'tr-TR'}
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    paddingHorizontal: 0,
    paddingTop: 0,
  },
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  inner: {
    padding: 24,
    paddingBottom: 36,
  },
  section: {
    backgroundColor: '#1C1C1E',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
  },
  quickActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 10,
  },
  summaryBox: {
    backgroundColor: '#1C1C1E',
    borderRadius: 12,
    padding: 14,
    marginBottom: 14,
  },
  summaryTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  summaryText: {
    fontSize: 14,
    color: '#D1D1D6',
    marginBottom: 3,
  },
  input: {
    height: 46,
    borderRadius: 10,
    backgroundColor: '#2C2C2E',
    color: '#FFFFFF',
    paddingHorizontal: 12,
    fontSize: 15,
    marginBottom: 10,
  },
  chipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 10,
    gap: 8,
  },
  chipButton: {
    borderWidth: 1,
    borderColor: '#3A3A3C',
    borderRadius: 16,
    paddingVertical: 7,
    paddingHorizontal: 10,
    backgroundColor: '#2C2C2E',
  },
  chipButtonActive: {
    backgroundColor: '#0A84FF',
    borderColor: '#0A84FF',
  },
  chipButtonText: {
    color: '#D1D1D6',
    fontSize: 13,
    fontWeight: '600',
  },
  chipButtonTextActive: {
    color: '#FFFFFF',
  },
  primaryButton: {
    backgroundColor: '#0A84FF',
    borderRadius: 10,
    paddingVertical: 11,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    marginLeft: 6,
  },
  secondaryButton: {
    backgroundColor: '#2F2F31',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    marginBottom: 10,
  },
  secondaryButtonText: {
    color: '#D1D1D6',
    fontSize: 13,
    fontWeight: '600',
  },
  bulkHint: {
    color: '#8E8E93',
    fontSize: 12,
    marginBottom: 8,
  },
  bulkInput: {
    minHeight: 110,
    paddingTop: 12,
  },
  coverSuggestButton: {
    marginBottom: 10,
  },
  coverLanguageRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  coverLanguageChip: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#3A3A3C',
    backgroundColor: '#2C2C2E',
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  coverLanguageChipActive: {
    borderColor: '#0A84FF',
    backgroundColor: '#0A84FF',
  },
  coverLanguageChipText: {
    color: '#D1D1D6',
    fontSize: 12,
    fontWeight: '600',
  },
  coverLanguageChipTextActive: {
    color: '#FFFFFF',
  },
  coverSuggestionsRow: {
    marginBottom: 10,
  },
  suggestionAppliedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  suggestionAppliedText: {
    color: '#B7C0CE',
    fontSize: 13,
    flex: 1,
  },
  suggestionAppliedLink: {
    color: '#8FB9FF',
    fontSize: 13,
    fontWeight: '700',
  },
  coverSuggestionCard: {
    width: 112,
    backgroundColor: '#2A2A2C',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#3A3A3C',
    padding: 8,
    marginRight: 8,
  },
  coverSuggestionImage: {
    width: '100%',
    height: 140,
    borderRadius: 8,
    backgroundColor: '#1A1A1A',
    marginBottom: 6,
  },
  coverSuggestionTitle: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  coverSuggestionSubtitle: {
    color: '#8E8E93',
    fontSize: 11,
    marginTop: 3,
  },
  bulkButtonWrap: {
    marginTop: 4,
    marginBottom: 2,
  },
  booksListSection: {
    marginTop: 23,
  },
  loadingIndicator: {
    marginTop: 8,
    marginBottom: 4,
  },
  dateActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  dateActionButton: {
    flex: 1,
    backgroundColor: '#2C2C2E',
    borderWidth: 1,
    borderColor: '#3A3A3C',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 8,
  },
  dateActionButtonText: {
    color: '#D1D1D6',
    fontSize: 12,
    textAlign: 'center',
  },
  bookMeta: {
    color: '#9A9AA0',
    fontSize: 12,
    marginTop: 3,
  },
  filterRow: {
    marginBottom: 10,
  },
  filterButton: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#3A3A3C',
    backgroundColor: '#2C2C2E',
    paddingVertical: 7,
    paddingHorizontal: 10,
    marginRight: 8,
  },
  filterButtonActive: {
    backgroundColor: '#0A84FF',
    borderColor: '#0A84FF',
  },
  filterButtonText: {
    color: '#D1D1D6',
    fontSize: 13,
    fontWeight: '600',
  },
  filterButtonTextActive: {
    color: '#FFFFFF',
  },
  bulkDeleteRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
    justifyContent: 'flex-end',
  },
  bulkDeleteButton: {
    flex: 1,
  },
  emptyText: {
    color: '#999999',
    fontSize: 14,
    marginTop: 4,
  },
  bookCard: {
    backgroundColor: '#2C2C2E',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  bookCoverImage: {
    width: 56,
    height: 80,
    borderRadius: 6,
    marginRight: 10,
    backgroundColor: '#1A1A1A',
  },
  bookCoverFallback: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  bookTextContainer: {
    flex: 1,
    marginRight: 8,
  },
  bookTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  bookAuthor: {
    color: '#C7C7CC',
    fontSize: 13,
    marginTop: 3,
  },
  subtleLabel: {
    color: '#9DC3FF',
    fontSize: 12,
    marginTop: 2,
    marginBottom: 6,
    fontWeight: '700',
  },
  preferenceBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
    marginBottom: 2,
  },
  preferenceBadge: {
    color: '#DDE9FF',
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#223652',
    overflow: 'hidden',
  },
  inlinePreferenceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    marginBottom: 2,
  },
  inlineRatingInput: {
    width: 104,
    marginBottom: 0,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  inlinePreferenceHint: {
    color: '#8E8E93',
    fontSize: 11,
    fontWeight: '600',
  },
  bookDate: {
    color: '#8E8E93',
    fontSize: 12,
    marginTop: 4,
  },
  categoryBadge: {
    alignSelf: 'flex-start',
    marginTop: 6,
    backgroundColor: '#0A84FF',
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 999,
  },
  bookActions: {
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
  },
  statusButton: {
    minWidth: 96,
  },
  miniActionButton: {
    marginTop: 6,
    minWidth: 96,
  },
  deleteButton: {
    backgroundColor: '#FF453A',
    borderRadius: 8,
    padding: 8,
    marginTop: 6,
  },
  listEndSpacer: {
    height: 4,
  },
  loadMoreButton: {
    marginTop: 4,
  },
  editModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 18,
  },
  editModalCard: {
    backgroundColor: '#1C1C1E',
    borderRadius: 12,
    padding: 14,
    maxHeight: '84%',
  },
  editModalTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 12,
  },
  editModalButtonRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  editModalButton: {
    flex: 1,
  },
});


