import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  InteractionManager,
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
import { fetchWithWorkerAuth, OMDB_API_URL, TMDB_DISCOVER_API_URL } from '@/utils/workerApi';

const CINEMA_STORAGE_KEY = '@Sinema:list';
const CINEMA_PAGE_SIZE = 16;
const STORAGE_WRITE_DELAY_MS = 120;
const OMDB_API_KEY = String(process.env.EXPO_PUBLIC_OMDB_API_KEY || '').trim();

type CinemaType = 'Film' | 'Dizi';
type CinemaStatus = 'İzleyeceğim' | 'İzliyorum' | 'İzledim';
type StatusFilter = 'Tümü' | CinemaStatus;
type EntryFormMode = 'quick' | 'detail' | 'bulk';
type DatePickerMode = 'start' | 'finish' | null;
type SortMode = 'newest' | 'oldest' | 'title' | 'imdbDesc' | 'imdbAsc' | 'yearDesc' | 'yearAsc' | 'favoriteFirst' | 'rewatchFirst';

type OmdbSearchItem = {
  imdbID: string;
  Title: string;
  Year?: string;
  Type?: string;
  Poster?: string;
};

type SuggestionItem = {
  id: string;
  title: string;
  year?: string;
  category: CinemaType;
  imdbId: string;
  poster?: string;
  source?: 'omdb' | 'tmdb';
  genre?: string;
  imdbRating?: string;
  imdbScore?: number;
  yearSort?: number;
};

type SuggestionSortMode = 'relevance' | 'trending' | 'tmdbDesc' | 'tmdbAsc' | 'yearDesc' | 'yearAsc' | 'title';

const buildOmdbUrl = (params: Record<string, string>) => {
  const baseUrl = OMDB_API_URL || 'https://www.omdbapi.com/';
  const url = new URL(baseUrl);
  Object.entries(params).forEach(([key, value]) => {
    if (value) url.searchParams.set(key, value);
  });
  if (!OMDB_API_URL && OMDB_API_KEY) {
    url.searchParams.set('apikey', OMDB_API_KEY);
  }
  return url.toString();
};

interface CinemaItem {
  id: string;
  title: string;
  category: CinemaType;
  year?: string;
  duration?: string;
  genre?: string;
  imdbRating?: string;
  coverUrl?: string;
  status: CinemaStatus;
  personalRating?: number;
  isFavorite?: boolean;
  wouldRevisit?: boolean;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

type CinemaCardProps = {
  item: CinemaItem;
  translatedGenreText?: string;
  ratingDraft: string;
  onRatingDraftChange: (id: string, value: string) => void;
  onCommitInlineRating: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onToggleRevisit: (id: string) => void;
  onCycleStatus: (id: string) => void;
  onOpenDatePicker: (mode: DatePickerMode, id: string) => void;
  onOpenEditModal: (item: CinemaItem) => void;
  onDeleteItem: (id: string) => void;
};

type CinemaChipOption = {
  key: string;
  label: string;
};

const TMDB_MOVIE_GENRES: Record<string, number> = {
  Action: 28, Adventure: 12, Animation: 16, Comedy: 35, Crime: 80, Documentary: 99, Drama: 18,
  Family: 10751, Fantasy: 14, History: 36, Horror: 27, Music: 10402, Mystery: 9648,
  Romance: 10749, 'Sci-Fi': 878, Thriller: 53, War: 10752, Western: 37,
};
const TMDB_TV_GENRES: Record<string, number> = {
  Action: 10759, Adventure: 10759, Animation: 16, Comedy: 35, Crime: 80, Documentary: 99,
  Drama: 18, Family: 10751, Fantasy: 10765, History: 99, Horror: 9648, Music: 10766,
  Mystery: 9648, Romance: 18, 'Sci-Fi': 10765, Thriller: 9648, War: 10768, Western: 37,
};
const SUGGESTION_SORT_LABELS: Record<SuggestionSortMode, string> = {
  relevance: 'Oneri sirasi',
  trending: 'Gundemdekiler',
  tmdbDesc: 'TMDb yuksek',
  tmdbAsc: 'TMDb dusuk',
  yearDesc: 'Yeni cikan',
  yearAsc: 'Eski cikan',
  title: 'Ada gore',
};

const STATUSES: CinemaStatus[] = ['İzleyeceğim', 'İzliyorum', 'İzledim'];
const STATUS_FILTERS: StatusFilter[] = ['Tümü', ...STATUSES];
const CATEGORY_FILTERS: ('Tümü' | CinemaType)[] = ['Tümü', 'Film', 'Dizi'];

const normalizePersonalRating = (value: unknown) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const rounded = Math.round(value * 10) / 10;
    return rounded >= 0 && rounded <= 10 ? rounded : undefined;
  }
  if (typeof value === 'string') {
    const normalized = value.replace(',', '.').trim();
    if (!normalized) return undefined;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return undefined;
    const rounded = Math.round(parsed * 10) / 10;
    return rounded >= 0 && rounded <= 10 ? rounded : undefined;
  }
  return undefined;
};

const normalizeUrl = (url?: string) => {
  if (typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed || trimmed === 'N/A') return undefined;
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  return trimmed.replace('http://', 'https://');
};

const normalizeStatus = (status?: string): CinemaStatus => {
  const normalized = (status || '').trim().toLocaleLowerCase('tr-TR');
  if (normalized === 'i̇zliyorum' || normalized === 'izliyorum' || normalized === 'watching') return 'İzliyorum';
  if (normalized === 'i̇zledim' || normalized === 'izledim' || normalized === 'watched') return 'İzledim';
  return 'İzleyeceğim';
};

const normalizeCategory = (value?: string): CinemaType => {
  if (!value) return 'Film';
  const lower = value.toLocaleLowerCase('tr-TR');
  if (lower.includes('dizi') || lower.includes('series')) return 'Dizi';
  return 'Film';
};

const formatMinutesLabel = (totalMinutes: number) => {
  const safeMinutes = Math.max(0, Math.floor(totalMinutes));
  const hour = Math.floor(safeMinutes / 60);
  const minute = safeMinutes % 60;
  if (hour > 0 && minute > 0) return `${hour}h ${minute}min`;
  if (hour > 0) return `${hour}h`;
  return `${minute}min`;
};

const normalizeDurationByCategory = (value: string | undefined, category: CinemaType) => {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return undefined;
  const lower = raw.toLocaleLowerCase('tr-TR');

  if (category === 'Dizi') {
    const seasonMatch = lower.match(/(\d+)/);
    if (seasonMatch) {
      const seasonCount = Number(seasonMatch[1]);
      if (seasonCount > 0) return `${seasonCount} sezon`;
    }
    return raw;
  }

  const hourMatch = lower.match(/(\d+)\s*(h|sa|saat)/);
  const minuteMatch = lower.match(/(\d+)\s*(m|min|dk|dakika)/);
  const colonMatch = lower.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);

  if (colonMatch) {
    const hour = Number(colonMatch[1]);
    const minute = Number(colonMatch[2]);
    return formatMinutesLabel((hour * 60) + minute);
  }

  if (hourMatch || minuteMatch) {
    const hour = hourMatch ? Number(hourMatch[1]) : 0;
    const minute = minuteMatch ? Number(minuteMatch[1]) : 0;
    return formatMinutesLabel((hour * 60) + minute);
  }

  const onlyNumber = lower.match(/^(\d+)$/);
  if (onlyNumber) {
    return formatMinutesLabel(Number(onlyNumber[1]));
  }

  return raw;
};

const formatDate = (timestamp?: number) => {
  if (!timestamp) return '-';
  return new Date(timestamp).toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const normalizeItem = (item: Partial<CinemaItem>): CinemaItem | null => {
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  if (!title) return null;
  const normalizedCategory = normalizeCategory(item.category);
  const status = normalizeStatus(item.status);
  const startedAt = typeof item.startedAt === 'number' ? item.startedAt : undefined;
  const finishedAt = typeof item.finishedAt === 'number' ? item.finishedAt : undefined;
  return {
    id: typeof item.id === 'string' ? item.id : `${Date.now()}-${Math.random()}`,
    title,
    category: normalizedCategory,
    year: typeof item.year === 'string' ? item.year.trim() || undefined : undefined,
    duration: normalizeDurationByCategory(item.duration, normalizedCategory),
    genre: typeof item.genre === 'string' ? item.genre.trim() || undefined : undefined,
    imdbRating: typeof item.imdbRating === 'string' ? item.imdbRating.trim() || undefined : undefined,
    coverUrl: normalizeUrl(item.coverUrl),
    status,
    personalRating: status === 'İzleyeceğim' ? undefined : normalizePersonalRating(item.personalRating),
    isFavorite: Boolean(item.isFavorite),
    wouldRevisit: Boolean(item.wouldRevisit),
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
    startedAt: status === 'İzleyeceğim' ? undefined : startedAt || Date.now(),
    finishedAt: status === 'İzledim' ? finishedAt || Date.now() : undefined,
  };
};

const nextStatus = (status: CinemaStatus): CinemaStatus => {
  const index = STATUSES.indexOf(status);
  return STATUSES[(index + 1) % STATUSES.length];
};

const CinemaCard = React.memo(function CinemaCard({
  item,
  translatedGenreText,
  ratingDraft,
  onRatingDraftChange,
  onCommitInlineRating,
  onToggleFavorite,
  onToggleRevisit,
  onCycleStatus,
  onOpenDatePicker,
  onOpenEditModal,
  onDeleteItem,
}: CinemaCardProps) {
  const { tx } = useLanguage();
  const canRate = item.status !== STATUSES[0];

  return (
    <View style={styles.itemCard}>
      {item.coverUrl ? (
        <ExpoImage source={{ uri: item.coverUrl }} style={styles.cover} contentFit="cover" transition={0} cachePolicy="memory-disk" />
      ) : (
        <View style={[styles.cover, styles.coverFallback]}>
          <Ionicons name={item.category === 'Dizi' ? 'tv-outline' : 'film-outline'} size={24} color="#8E8E93" />
        </View>
      )}
      <View style={styles.itemInfo}>
        <Text style={styles.itemTitle}>{item.title}</Text>
        <Text style={styles.itemMeta}>{tx(item.category, item.category === 'Film' ? 'Movie' : 'Series')} {item.year ? `• ${item.year}` : ''} {item.duration ? `• ${item.duration}` : ''}</Text>
        {item.personalRating || item.isFavorite || item.wouldRevisit ? (
          <View style={styles.preferenceBadgeRow}>
            {item.personalRating ? <Text style={styles.preferenceBadge}>{item.personalRating}/10</Text> : null}
            {item.isFavorite ? <Text style={styles.preferenceBadge}>{tx('Favori', 'Favorite')}</Text> : null}
            {canRate && item.wouldRevisit ? <Text style={styles.preferenceBadge}>{tx('Tekrar İzlerim', 'Rewatch')}</Text> : null}
          </View>
        ) : null}
        <View style={styles.inlinePreferenceRow}>
          {canRate ? (
            <AppInput
              style={styles.inlineRatingInput}
              placeholder={tx('Puan (8.1)', 'Rating (8.1)')}
              value={ratingDraft}
              onChangeText={(value) => onRatingDraftChange(item.id, value)}
              onBlur={() => onCommitInlineRating(item.id)}
              onSubmitEditing={() => onCommitInlineRating(item.id)}
              keyboardType="decimal-pad"
              returnKeyType="done"
            />
          ) : (
            <Text style={styles.inlinePreferenceHint}>{tx('Puan için durum: İzliyorum / İzledim', 'Rating only for Watching / Watched')}</Text>
          )}
          <TouchableOpacity style={[styles.preferenceChip, item.isFavorite ? styles.preferenceChipActive : null]} onPress={() => onToggleFavorite(item.id)}>
            <Text style={[styles.preferenceChipText, item.isFavorite ? styles.preferenceChipTextActive : null]}>{tx('Favori', 'Favorite')}</Text>
          </TouchableOpacity>
          {canRate ? (
            <TouchableOpacity style={[styles.preferenceChip, item.wouldRevisit ? styles.preferenceChipActive : null]} onPress={() => onToggleRevisit(item.id)}>
              <Text style={[styles.preferenceChipText, item.wouldRevisit ? styles.preferenceChipTextActive : null]}>{tx('Tekrar İzlerim', 'Rewatch')}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        <Text style={styles.itemMeta}>{translatedGenreText || tx('Tür yok', 'No genre')} {item.imdbRating ? `• IMDb ${item.imdbRating}` : ''}</Text>
        <Text style={styles.itemDate}>{tx('Eklenme', 'Added')}: {formatDate(item.createdAt)}</Text>
        <Text style={styles.itemDate}>{tx('Başlama', 'Start')}: {formatDate(item.startedAt)}</Text>
        <Text style={styles.itemDate}>{tx('Bitiş', 'Finish')}: {formatDate(item.finishedAt)}</Text>
      </View>
      <View style={styles.itemActions}>
        <AppButton title={item.status} size="sm" style={styles.actionBtn} onPress={() => onCycleStatus(item.id)} />
        <AppButton title={tx('Başlama', 'Start')} size="sm" variant="secondary" style={styles.actionBtn} onPress={() => onOpenDatePicker('start', item.id)} />
        <AppButton title={tx('Bitiş', 'Finish')} size="sm" variant="secondary" style={styles.actionBtn} onPress={() => onOpenDatePicker('finish', item.id)} />
        <AppButton title={tx('Düzenle', 'Edit')} size="sm" variant="secondary" style={styles.actionBtn} onPress={() => onOpenEditModal(item)} />
        <TouchableOpacity onPress={() => onDeleteItem(item.id)} style={styles.deleteBtn}>
          <Ionicons name="trash-outline" size={18} color="#FFFFFF" />
        </TouchableOpacity>
      </View>
    </View>
  );
}, (prevProps, nextProps) =>
  prevProps.item === nextProps.item &&
  prevProps.ratingDraft === nextProps.ratingDraft &&
  prevProps.translatedGenreText === nextProps.translatedGenreText
);

const CinemaChipRow = React.memo(function CinemaChipRow({
  options,
  selectedKey,
  onSelect,
}: {
  options: CinemaChipOption[];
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
          style={[styles.genreChip, selectedKey === item.key ? styles.genreChipActive : null]}
          onPress={() => onSelect(item.key)}
        >
          <Text style={[styles.genreChipText, selectedKey === item.key ? styles.genreChipTextActive : null]}>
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

export default function SinemaScreen() {
  const { tx, language } = useLanguage();
  const [, startFilterTransition] = useTransition();
  const [items, setItems] = useState<CinemaItem[]>([]);
  const [isLoadingItems, setIsLoadingItems] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('Tümü');
  const [categoryFilter, setCategoryFilter] = useState<'Tümü' | CinemaType>('Tümü');
  const [genreFilter, setGenreFilter] = useState('Tümü');
  const [sortBy, setSortBy] = useState<SortMode>('newest');

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CinemaType>('Film');
  const [year, setYear] = useState('');
  const [duration, setDuration] = useState('');
  const [genre, setGenre] = useState('');
  const [imdbRating, setImdbRating] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [statusInput, setStatusInput] = useState<CinemaStatus>('İzleyeceğim');
  const [personalRatingInput, setPersonalRatingInput] = useState('');
  const [isFavoriteInput, setIsFavoriteInput] = useState(false);
  const [wouldRevisitInput, setWouldRevisitInput] = useState(false);
  const [listRatingDrafts, setListRatingDrafts] = useState<Record<string, string>>({});
  const [editPersonalRatingInput, setEditPersonalRatingInput] = useState('');

  const [bulkInput, setBulkInput] = useState('');
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [suggestionApplied, setSuggestionApplied] = useState(false);
  const [isFetchingSuggestions, setIsFetchingSuggestions] = useState(false);
  const [isDiscoverVisible, setDiscoverVisible] = useState(false);
  const [suggestionSortStack, setSuggestionSortStack] = useState<SuggestionSortMode[]>([]);
  const [suggestionTypeFilter, setSuggestionTypeFilter] = useState<'Tümü' | CinemaType>('Tümü');
  const [suggestionGenreFilter, setSuggestionGenreFilter] = useState('Tümü');
  const [suggestionMinScore, setSuggestionMinScore] = useState('');
  const [suggestionYearFrom, setSuggestionYearFrom] = useState('');
  const [suggestionYearTo, setSuggestionYearTo] = useState('');
  const [suggestionStatus, setSuggestionStatus] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [datePickerMode, setDatePickerMode] = useState<DatePickerMode>(null);
  const [isDatePickerVisible, setDatePickerVisible] = useState(false);
  const [isEditModalVisible, setEditModalVisible] = useState(false);
  const [editingItem, setEditingItem] = useState<CinemaItem | null>(null);
  const [isCreatePanelVisible, setIsCreatePanelVisible] = useState(false);
  const [entryFormMode, setEntryFormMode] = useState<EntryFormMode>('quick');
  const [visibleItemCount, setVisibleItemCount] = useState(CINEMA_PAGE_SIZE);
  const pendingItemsRef = useRef<CinemaItem[] | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const translateGenreToken = (token: string) => {
    if (language !== 'tr') return token;
    const normalized = token.trim().toLocaleLowerCase('tr-TR');
    const genreMap: Record<string, string> = {
      action: 'Aksiyon',
      adventure: 'Macera',
      animation: 'Animasyon',
      biography: 'Biyografi',
      comedy: 'Komedi',
      crime: 'Polisiye',
      documentary: 'Belgesel',
      drama: 'Dram',
      family: 'Aile',
      fantasy: 'Fantastik',
      history: 'Tarih',
      horror: 'Korku',
      music: 'Müzik',
      musical: 'Müzikal',
      mystery: 'Gizem',
      romance: 'Romantik',
      sci: 'Bilim',
      'sci-fi': 'Bilim Kurgu',
      'science fiction': 'Bilim Kurgu',
      thriller: 'Gerilim',
      war: 'Savaş',
      western: 'Western',
      sport: 'Spor',
    };
    return genreMap[normalized] || token;
  };

  const translateGenreText = (genreText?: string) => {
    if (!genreText) return genreText;
    return genreText
      .split(',')
      .map((token) => translateGenreToken(token.trim()))
      .join(', ');
  };

  useEffect(() => {
    let isMounted = true;
    const task = InteractionManager.runAfterInteractions(() => {
      void (async () => {
        try {
          const stored = await getStorageJson<Partial<CinemaItem>[]>(CINEMA_STORAGE_KEY, []);
          if (!isMounted) return;
          setItems((stored || []).map(normalizeItem).filter((item): item is CinemaItem => item !== null));
        } finally {
          if (isMounted) setIsLoadingItems(false);
        }
      })();
    });
    return () => {
      isMounted = false;
      task.cancel();
    };
  }, []);

  const flushPendingItems = useCallback(() => {
    const snapshot = pendingItemsRef.current;
    if (!snapshot) return;
    pendingItemsRef.current = null;
    saveQueueRef.current = saveQueueRef.current
      .catch(() => undefined)
      .then(() => setStorageJson(CINEMA_STORAGE_KEY, snapshot));
  }, []);

  const scheduleItemsPersist = useCallback((nextItems: CinemaItem[]) => {
    pendingItemsRef.current = nextItems;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }
    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = null;
      flushPendingItems();
    }, STORAGE_WRITE_DELAY_MS);
  }, [flushPendingItems]);

  const saveItems = useCallback((nextItems: CinemaItem[]) => {
    setItems(nextItems);
    scheduleItemsPersist(nextItems);
  }, [scheduleItemsPersist]);

  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      if (pendingItemsRef.current) {
        void setStorageJson(CINEMA_STORAGE_KEY, pendingItemsRef.current);
        pendingItemsRef.current = null;
      }
    };
  }, []);

  const archiveDeletedItems = async (entries: CinemaItem[]) => {
    await appendArchiveItems(...entries.map((item) => createArchiveItem({
      source: 'cinema',
      reason: 'deleted',
      title: item.title,
      description: `${item.category}${item.year ? ` • ${item.year}` : ''}`,
      originalId: item.id,
      payload: item,
    })));
  };

  const handleBulkDeleteFiltered = () => {
    if (filteredItems.length === 0) {
      Alert.alert(tx('Silinecek Kayıt Yok', 'No Records to Delete'), tx('Mevcut filtrelerde kayıt bulunmuyor.', 'No records found in current filters.'));
      return;
    }
    Alert.alert(tx('Filtredekileri Sil', 'Delete Filtered'), tx(`${filteredItems.length} kaydı silmek istiyor musun?`, `Do you want to delete ${filteredItems.length} records?`), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      {
        text: tx('Sil', 'Delete'),
        style: 'destructive',
        onPress: async () => {
          const filteredIds = new Set(filteredItems.map((item) => item.id));
          await archiveDeletedItems(filteredItems);
          await saveItems(items.filter((item) => !filteredIds.has(item.id)));
        },
      },
    ]);
  };

  const handleBulkDeleteAll = () => {
    if (items.length === 0) {
      Alert.alert(tx('Liste Boş', 'List is Empty'), tx('Silinecek kayıt bulunmuyor.', 'No records to delete.'));
      return;
    }
    Alert.alert(tx('Tümünü Sil', 'Delete All'), tx('Listedeki tüm kayıtları silmek istiyor musun?', 'Do you want to delete all records in the list?'), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      {
        text: tx('Tümünü Sil', 'Delete All'),
        style: 'destructive',
        onPress: async () => {
          await archiveDeletedItems(items);
          await saveItems([]);
          setGenreFilter('Tümü');
          setStatusFilter('Tümü');
          setCategoryFilter('Tümü');
          setSearch('');
        },
      },
    ]);
  };

  const handleExportFiltered = async () => {
    if (filteredItems.length === 0) {
      Alert.alert(tx('Sonuç Yok', 'No Results'), tx('Dışa aktarılacak kayıt bulunamadı.', 'No records to export.'));
      return;
    }
    const header = tx('Satır formatı: Ad | Film/Dizi | Yıl veya Aralık | Süre/Sezon | Tür | IMDb | Durum | KapakURL', 'Line format: Name | Movie/Series | Year or Range | Duration/Season | Genre | IMDb | Status | CoverURL');
    const body = filteredItems
      .map((item) => {
        return [
          item.title,
          item.category,
          item.year || '-',
          item.duration || '-',
          (item.genre || '-').replace(/\n/g, ' ').trim(),
          item.imdbRating || '-',
          item.status,
          item.coverUrl || '-',
        ].join(' | ');
      })
      .join('\n');
    try {
      await Share.share({
        title: tx('Sinema Dışa Aktarma', 'Cinema Export'),
        message: `${header}\n${body}`,
      });
    } catch {
      Alert.alert(tx('Hata', 'Error'), tx('Dışa aktarma sırasında bir sorun oluştu.', 'An error occurred during export.'));
    }
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr-TR');
    return [...items]
      .filter((item) => (statusFilter === 'Tümü' ? true : item.status === statusFilter))
      .filter((item) => (categoryFilter === 'Tümü' ? true : item.category === categoryFilter))
      .filter((item) => {
        if (genreFilter === 'Tümü') return true;
        return (item.genre || '').toLocaleLowerCase('tr-TR').includes(genreFilter.toLocaleLowerCase('tr-TR'));
      })
      .filter((item) => {
        if (!q) return true;
        return [item.title, item.genre, item.year, item.imdbRating, item.duration]
          .filter(Boolean)
          .join(' ')
          .toLocaleLowerCase('tr-TR')
          .includes(q);
      })
      .sort((a, b) => {
        if (sortBy === 'oldest') return a.createdAt - b.createdAt;
        if (sortBy === 'title') return a.title.localeCompare(b.title, 'tr');
        if (sortBy === 'imdbDesc') return Number(b.imdbRating || 0) - Number(a.imdbRating || 0);
        if (sortBy === 'imdbAsc') return Number(a.imdbRating || 0) - Number(b.imdbRating || 0);
        if (sortBy === 'yearDesc') return Number((b.year || '').match(/\d{4}/)?.[0] || 0) - Number((a.year || '').match(/\d{4}/)?.[0] || 0);
        if (sortBy === 'yearAsc') return Number((a.year || '').match(/\d{4}/)?.[0] || 0) - Number((b.year || '').match(/\d{4}/)?.[0] || 0);
        if (sortBy === 'favoriteFirst') return Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)) || (b.createdAt - a.createdAt);
        if (sortBy === 'rewatchFirst') return Number(Boolean(b.wouldRevisit)) - Number(Boolean(a.wouldRevisit)) || (b.createdAt - a.createdAt);
        return b.createdAt - a.createdAt;
      });
  }, [categoryFilter, genreFilter, items, search, sortBy, statusFilter]);

  const filterStats = useMemo(() => {
    const uniqueGenres = new Set<string>();
    const statusCounts: Record<string, number> = { Tümü: items.length };
    const categoryCounts: Record<string, number> = { Tümü: items.length };
    const genreCounts: Record<string, number> = { Tümü: items.length };

    STATUSES.forEach((status) => {
      statusCounts[status] = 0;
    });
    CATEGORY_FILTERS.filter((filter) => filter !== 'Tümü').forEach((filter) => {
      categoryCounts[filter] = 0;
    });

    items.forEach((item) => {
      statusCounts[item.status] = (statusCounts[item.status] || 0) + 1;
      categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
      (item.genre || '')
        .split(',')
        .map((token) => token.trim())
        .filter(Boolean)
        .forEach((token) => {
          uniqueGenres.add(token);
          genreCounts[token] = (genreCounts[token] || 0) + 1;
        });
    });

    const genreFilters = ['Tümü', ...Array.from(uniqueGenres)];
    return { genreFilters, statusCounts, categoryCounts, genreCounts };
  }, [items]);
  const { genreFilters, statusCounts, categoryCounts, genreCounts } = filterStats;

  useEffect(() => {
    setVisibleItemCount(CINEMA_PAGE_SIZE);
  }, [search, statusFilter, categoryFilter, genreFilter, sortBy, items.length]);

  const visibleFilteredItems = useMemo(
    () => filteredItems.slice(0, visibleItemCount),
    [filteredItems, visibleItemCount]
  );
  const hasMoreItems = visibleItemCount < filteredItems.length;

  const handleStatusFilterChange = useCallback((value: string) => {
    startFilterTransition(() => setStatusFilter(value as StatusFilter));
  }, [startFilterTransition]);

  const handleCategoryFilterChange = useCallback((value: string) => {
    startFilterTransition(() => setCategoryFilter(value as 'Tümü' | CinemaType));
  }, [startFilterTransition]);

  const handleGenreFilterChange = useCallback((value: string) => {
    startFilterTransition(() => setGenreFilter(value));
  }, [startFilterTransition]);

  const handleSortChange = useCallback((value: string) => {
    startFilterTransition(() => setSortBy(value as SortMode));
  }, [startFilterTransition]);

  const statusFilterOptions = useMemo<CinemaChipOption[]>(
    () => STATUS_FILTERS.map((filter) => ({
      key: filter,
      label: `${tx(filter, filter === 'Tümü' ? 'All' : filter === 'İzleyeceğim' ? 'Watchlist' : filter === 'İzliyorum' ? 'Watching' : 'Watched')} • ${statusCounts[filter] ?? 0}`,
    })),
    [statusCounts, tx]
  );

  const categoryFilterOptions = useMemo<CinemaChipOption[]>(
    () => CATEGORY_FILTERS.map((filter) => ({
      key: filter,
      label: `${tx(filter, filter === 'Tümü' ? 'All' : filter === 'Film' ? 'Movie' : 'Series')} • ${categoryCounts[filter] ?? 0}`,
    })),
    [categoryCounts, tx]
  );

  const genreFilterOptions = useMemo<CinemaChipOption[]>(
    () => genreFilters.map((filter) => ({
      key: filter,
      label: `${filter === 'Tümü' ? tx('Tümü', 'All') : translateGenreToken(filter)} • ${genreCounts[filter] ?? 0}`,
    })),
    [genreCounts, genreFilters, tx]
  );

  const sortOptions = useMemo<CinemaChipOption[]>(
    () => ([
      { key: 'newest', tr: 'Yeni', en: 'Newest' },
      { key: 'oldest', tr: 'Eski', en: 'Oldest' },
      { key: 'yearDesc', tr: 'Yıl Yeni→Eski', en: 'Year Newest' },
      { key: 'yearAsc', tr: 'Yıl Eski→Yeni', en: 'Year Oldest' },
      { key: 'title', tr: 'Ada Göre', en: 'By Title' },
      { key: 'imdbDesc', tr: 'IMDb Yüksek', en: 'IMDb High' },
      { key: 'imdbAsc', tr: 'IMDb Düşük', en: 'IMDb Low' },
      { key: 'favoriteFirst', tr: 'Favori Önce', en: 'Favorites First' },
      { key: 'rewatchFirst', tr: 'Tekrar İzlerim Önce', en: 'Rewatch First' },
    ] as const).map((option) => ({ key: option.key, label: tx(option.tr, option.en) })),
    [tx]
  );

  const suggestionGenreOptions = useMemo(() => {
    const tokens = new Set<string>(['Tümü', 'Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Drama', 'Fantasy', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Thriller']);
    genreFilters.forEach((item) => {
      if (item !== 'Tümü') tokens.add(item);
    });
    suggestions.forEach((item) => {
      (item.genre || '').split(',').map((token) => token.trim()).filter(Boolean).forEach((token) => tokens.add(token));
    });
    return Array.from(tokens);
  }, [genreFilters, suggestions]);

  const compareSuggestionBySort = (left: SuggestionItem, right: SuggestionItem, sort: SuggestionSortMode) => {
    if (sort === 'tmdbDesc') return Number(right.imdbScore || right.imdbRating || 0) - Number(left.imdbScore || left.imdbRating || 0);
    if (sort === 'tmdbAsc') return Number(left.imdbScore || left.imdbRating || 0) - Number(right.imdbScore || right.imdbRating || 0);
    if (sort === 'yearDesc') return Number(right.yearSort || right.year || 0) - Number(left.yearSort || left.year || 0);
    if (sort === 'yearAsc') return Number(left.yearSort || left.year || 0) - Number(right.yearSort || right.year || 0);
    if (sort === 'title') return left.title.localeCompare(right.title, 'tr');
    return 0;
  };

  const displayedSuggestions = useMemo(() => {
    const stack: SuggestionSortMode[] = suggestionSortStack.length > 0 ? suggestionSortStack : ['relevance'];
    return [...suggestions].sort((left, right) => {
      for (const sort of stack) {
        const result = compareSuggestionBySort(left, right, sort);
        if (result !== 0) return result;
      }
      return 0;
    });
  }, [suggestionSortStack, suggestions]);

  const clearEntryForm = () => {
    setTitle('');
    setCategory('Film');
    setYear('');
    setDuration('');
    setGenre('');
    setImdbRating('');
    setCoverUrl('');
    setStatusInput('İzleyeceğim');
    setPersonalRatingInput('');
    setIsFavoriteInput(false);
    setWouldRevisitInput(false);
    setSuggestions([]);
    setSuggestionApplied(false);
  };

  const resetForm = () => {
    clearEntryForm();
    setEntryFormMode('quick');
  };

  const handleAdd = async () => {
    const normalized = normalizeItem({
      id: `${Date.now()}`,
      title,
      category,
      year,
      duration,
      genre,
      imdbRating,
      coverUrl,
      status: statusInput,
      personalRating: normalizePersonalRating(personalRatingInput),
      isFavorite: isFavoriteInput,
      wouldRevisit: wouldRevisitInput,
      createdAt: Date.now(),
    });
    if (!normalized) {
      Alert.alert(tx('Eksik Bilgi', 'Missing Information'), tx('Lütfen film/dizi adını girin.', 'Please enter a movie/series name.'));
      return;
    }
    if (items.some((item) => item.title.toLocaleLowerCase('tr-TR') === normalized.title.toLocaleLowerCase('tr-TR') && item.year === normalized.year && item.category === normalized.category)) {
      Alert.alert(tx('Zaten Var', 'Already Exists'), tx('Aynı isim/yıl/kategori kombinasyonu zaten listede var.', 'Same name/year/category combination already exists.'));
      return;
    }
    await saveItems([normalized, ...items]);
    resetForm();
  };

  const updateItemPreferences = async (id: string, patch: Omit<Partial<CinemaItem>, 'personalRating'> & { personalRating?: string | number }) => {
    const nextItems = items.map((item) => (item.id === id ? normalizeItem({ ...item, ...patch } as Partial<CinemaItem>) || item : item));
    await saveItems(nextItems);
  };

  const commitInlineRating = async (id: string) => {
    const target = items.find((item) => item.id === id);
    if (!target) return;
    if (target.status === 'İzleyeceğim') {
      setListRatingDrafts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return;
    }
    const nextValue = listRatingDrafts[id] ?? (target.personalRating ? String(target.personalRating) : '');
    await updateItemPreferences(id, { personalRating: nextValue });
    setListRatingDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const getInlineRatingValue = (item: CinemaItem) => listRatingDrafts[item.id] ?? (item.personalRating ? String(item.personalRating) : '');

  const addSuggestionSort = (sort: SuggestionSortMode) => {
    if (sort === 'relevance') {
      setSuggestionSortStack([]);
      return;
    }
    setSuggestionSortStack((current) => [sort, ...current.filter((item) => item !== sort)]);
  };

  const loadTmdbDiscoverSuggestions = async () => {
    if (!TMDB_DISCOVER_API_URL) {
      setSuggestionStatus('Keşfet için Worker TMDB endpointi tanımlı değil.');
      return;
    }
    setIsFetchingSuggestions(true);
    setSuggestionStatus('Keşif sonuçları getiriliyor...');
    try {
      const mediaTypes = suggestionTypeFilter === 'Film'
        ? ['movie']
        : suggestionTypeFilter === 'Dizi'
          ? ['tv']
          : ['movie', 'tv'];
      const activeSort = suggestionSortStack[0] || 'trending';
      const tmdbSortMap: Record<SuggestionSortMode, string> = {
        relevance: 'popularity.desc',
        trending: 'popularity.desc',
        tmdbDesc: 'vote_average.desc',
        tmdbAsc: 'vote_average.asc',
        yearDesc: 'primary_release_date.desc',
        yearAsc: 'primary_release_date.asc',
        title: 'popularity.desc',
      };
      const rows: SuggestionItem[] = [];
      for (const mediaType of mediaTypes) {
        const params = new URLSearchParams({
          mediaType,
          language: 'en-US',
          page: '1',
          sortBy: tmdbSortMap[activeSort] || 'popularity.desc',
          limit: '40',
        });
        const genreMap = mediaType === 'tv' ? TMDB_TV_GENRES : TMDB_MOVIE_GENRES;
        if (suggestionGenreFilter !== 'Tümü' && genreMap[suggestionGenreFilter]) {
          params.set('withGenres', String(genreMap[suggestionGenreFilter]));
        }
        const score = Number(suggestionMinScore.replace(',', '.'));
        if (Number.isFinite(score) && score > 0) params.set('voteAverageGte', String(score));
        if (/^\d{4}$/.test(suggestionYearFrom)) params.set('yearFrom', suggestionYearFrom);
        if (/^\d{4}$/.test(suggestionYearTo)) params.set('yearTo', suggestionYearTo);
        if (activeSort === 'trending') params.set('mode', 'trending');

        const response = await fetchWithWorkerAuth(`${TMDB_DISCOVER_API_URL}?${params.toString()}`);
        const payload = await response.json().catch(() => null);
        const results = Array.isArray(payload?.results) ? payload.results : [];
        results.forEach((row: any) => {
          const rawTitle = mediaType === 'tv' ? row.name : row.title;
          if (!rawTitle) return;
          const yearText = String((mediaType === 'tv' ? row.first_air_date : row.release_date) || '').slice(0, 4);
          const genreNames = Array.isArray(row.genre_names) ? row.genre_names.join(', ') : '';
          rows.push({
            id: `tmdb-${mediaType}-${row.id}`,
            imdbId: `tmdb-${mediaType}-${row.id}`,
            source: 'tmdb',
            title: String(rawTitle),
            year: yearText || undefined,
            yearSort: Number(yearText) || undefined,
            poster: row.poster_path ? `https://image.tmdb.org/t/p/w342${row.poster_path}` : undefined,
            category: mediaType === 'tv' ? 'Dizi' : 'Film',
            genre: genreNames || undefined,
            imdbRating: typeof row.vote_average === 'number' ? row.vote_average.toFixed(1) : undefined,
            imdbScore: typeof row.vote_average === 'number' ? row.vote_average : undefined,
          });
        });
      }
      const deduped = Array.from(new Map(rows.map((item) => [`${item.category}-${item.title}-${item.year}`, item])).values()).slice(0, 40);
      setSuggestions(deduped);
      setSuggestionStatus(deduped.length === 0 ? 'Bu filtrelerle keşif sonucu bulunamadı.' : `${deduped.length} TMDB önerisi listelendi.`);
    } catch {
      setSuggestions([]);
      setSuggestionStatus('Keşif sonuçları alınamadı. Worker/API ayarını kontrol et.');
    } finally {
      setIsFetchingSuggestions(false);
    }
  };

  const toggleDiscover = async () => {
    if (isDiscoverVisible) {
      setDiscoverVisible(false);
      setSuggestions([]);
      setSuggestionStatus('');
      return;
    }
    setDiscoverVisible(true);
    setSuggestionTypeFilter(categoryFilter === 'Tümü' ? 'Tümü' : categoryFilter);
    setSuggestionGenreFilter(genreFilter === 'Tümü' ? 'Tümü' : genreFilter);
    await loadTmdbDiscoverSuggestions();
  };

  const fetchSuggestions = async () => {
    const q = title.trim();
    if (q.length < 2) {
      Alert.alert(tx('Kısa Arama', 'Short Query'), tx('Öneri için en az 2 karakter girin.', 'Enter at least 2 characters for suggestions.'));
      return;
    }
    setIsFetchingSuggestions(true);
    try {
      if (!OMDB_API_URL && !OMDB_API_KEY) {
        Alert.alert(tx('API AyarÄ± Eksik', 'API Setting Missing'), tx('Film bulma iÃ§in Worker URL veya OMDb anahtarÄ± gerekli.', 'Worker URL or OMDb key is required for movie search.'));
        setSuggestions([]);
        return;
      }
      const url = buildOmdbUrl({ s: q });
      const response = await fetchWithWorkerAuth(url);
      const data = await response.json();
      if (!response.ok || data?.Response === 'False' || !Array.isArray(data?.Search)) {
        setSuggestions([]);
        Alert.alert(tx('Sonuç Yok', 'No Results'), tx('Bu arama için öneri bulunamadı.', 'No suggestions found for this search.'));
        return;
      }
      const mapped: SuggestionItem[] = (data.Search as OmdbSearchItem[])
        .slice(0, 12)
        .map((item) => ({
          id: item.imdbID,
          imdbId: item.imdbID,
          title: item.Title,
          year: item.Year,
          poster: normalizeUrl(item.Poster),
          category: item.Type === 'series' ? 'Dizi' : 'Film',
        }));
      const uniqueMapped = Array.from(
        new Map(mapped.map((item) => [item.id, item])).values()
      );
      setSuggestions(uniqueMapped);
    } catch {
      Alert.alert(tx('Hata', 'Error'), tx('Öneriler alınamadı.', 'Suggestions could not be fetched.'));
    } finally {
      setIsFetchingSuggestions(false);
    }
  };

  const applySuggestion = async (suggestion: SuggestionItem) => {
    setTitle(suggestion.title);
    setCategory(suggestion.category);
    setYear(suggestion.year || '');
    if (suggestion.genre) setGenre(suggestion.genre);
    if (suggestion.imdbRating) setImdbRating(suggestion.imdbRating);
    if (suggestion.poster) setCoverUrl(suggestion.poster);
    setEntryFormMode('detail');
    setSuggestionApplied(true);
    if (suggestion.source === 'tmdb') return;
    try {
      if (!OMDB_API_URL && !OMDB_API_KEY) return;
      const detailUrl = buildOmdbUrl({ i: suggestion.imdbId });
      const response = await fetchWithWorkerAuth(detailUrl);
      const detail = await response.json();
      if (response.ok && detail?.Response !== 'False') {
        if (typeof detail?.Year === 'string' && detail.Year !== 'N/A') setYear(detail.Year);
        if (suggestion.category === 'Dizi') {
          if (typeof detail?.totalSeasons === 'string' && detail.totalSeasons !== 'N/A') {
            setDuration(normalizeDurationByCategory(`${detail.totalSeasons}`, 'Dizi') || '');
          }
        } else if (typeof detail?.Runtime === 'string' && detail.Runtime !== 'N/A') {
          setDuration(normalizeDurationByCategory(detail.Runtime, 'Film') || detail.Runtime);
        }
        if (typeof detail?.Genre === 'string' && detail.Genre !== 'N/A') setGenre(detail.Genre);
        if (typeof detail?.imdbRating === 'string' && detail.imdbRating !== 'N/A') setImdbRating(detail.imdbRating);
        if (typeof detail?.Poster === 'string' && detail.Poster !== 'N/A') setCoverUrl(detail.Poster);
      }
    } catch {
    }
  };

  const handleBulkAdd = async () => {
    const lines = bulkInput
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      Alert.alert(tx('Boş Liste', 'Empty List'), tx('Toplu ekleme için en az bir satır girin.', 'Enter at least one line for bulk add.'));
      return;
    }
    const toAdd: CinemaItem[] = [];
    let invalidCount = 0;
    lines.forEach((line, index) => {
      const [rawTitle, rawCategory, rawYear, rawDuration, rawGenre, rawImdb, rawStatus, rawCover] = line
        .split(/\s*[|\t;]\s*/)
        .map((part) => part.trim());
      const normalized = normalizeItem({
        id: `bulk-${Date.now()}-${index}`,
        title: rawTitle,
        category: normalizeCategory(rawCategory),
        year: rawYear,
        duration: rawDuration,
        genre: rawGenre,
        imdbRating: rawImdb,
        status: normalizeStatus(rawStatus),
        coverUrl: rawCover,
        createdAt: Date.now() + index,
      });
      if (!normalized) {
        invalidCount += 1;
        return;
      }
      toAdd.push(normalized);
    });
    if (toAdd.length === 0) {
      Alert.alert(tx('Hata', 'Error'), tx('Geçerli satır bulunamadı.', 'No valid line found.'));
      return;
    }
    const existingKeySet = new Set(items.map((item) => `${item.title.toLocaleLowerCase('tr-TR')}|${item.year || ''}|${item.category}`));
    const uniqueNew = toAdd.filter((item) => !existingKeySet.has(`${item.title.toLocaleLowerCase('tr-TR')}|${item.year || ''}|${item.category}`));
    await saveItems([...uniqueNew, ...items]);
    setBulkInput('');
    Alert.alert(tx('Tamamlandı', 'Completed'), tx(`${uniqueNew.length} kayıt eklendi.${invalidCount > 0 ? ` ${invalidCount} satır atlandı.` : ''}`, `${uniqueNew.length} records added.${invalidCount > 0 ? ` ${invalidCount} lines skipped.` : ''}`));
  };

  const handleCycleStatus = async (id: string) => {
    const next = items.map((item) => (item.id === id ? { ...item, status: nextStatus(item.status) } : item));
    await saveItems(next.map((item) => normalizeItem(item)!).filter(Boolean));
  };

  const handleDelete = async (id: string) => {
    Alert.alert(tx('Sil', 'Delete'), tx('Bu kaydı silmek istiyor musun?', 'Do you want to delete this record?'), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      {
        text: tx('Sil', 'Delete'),
        style: 'destructive',
        onPress: async () => {
          const target = items.find((item) => item.id === id);
          if (target) {
            await archiveDeletedItems([target]);
          }
          await saveItems(items.filter((item) => item.id !== id));
        },
      },
    ]);
  };

  const openDatePicker = (mode: DatePickerMode, id: string) => {
    setSelectedId(id);
    setDatePickerMode(mode);
    setDatePickerVisible(true);
  };

  const handleConfirmDate = async (date: Date) => {
    setDatePickerVisible(false);
    if (!selectedId || !datePickerMode) return;
    const ts = date.getTime();
    const next = items.map((item) => {
      if (item.id !== selectedId) return item;
      if (datePickerMode === 'start') return { ...item, startedAt: ts };
      return { ...item, finishedAt: ts, status: 'İzledim' as CinemaStatus };
    });
    await saveItems(next);
  };

  const openEditModal = (item: CinemaItem) => {
    setEditingItem(item);
    setEditPersonalRatingInput(item.personalRating ? String(item.personalRating) : '');
    setEditModalVisible(true);
  };

  const saveEdit = async () => {
    if (!editingItem) return;
    const normalized = normalizeItem({ ...editingItem, personalRating: normalizePersonalRating(editPersonalRatingInput) });
    if (!normalized) return;
    const next = items.map((item) => (item.id === normalized.id ? normalized : item));
    await saveItems(next);
    setEditModalVisible(false);
  };

  const listHeader = (
    <>
      <AppHeader title={tx('Sinema', 'Cinema')} icon="film-outline" subtitle={tx('Film ve dizi listeni düzenli takip et.', 'Track your movie and series list easily.')} />

      <AppCard style={styles.section}>
        <View style={styles.quickActionRow}>
          <AppButton
            title={isCreatePanelVisible ? tx('Yeni Kayıt Bölümünü Kapat', 'Close New Entry Section') : tx('Yeni Kayıt', 'New Entry')}
            variant="secondary"
            onPress={() => {
              if (isCreatePanelVisible) {
                resetForm();
                setIsCreatePanelVisible(false);
                return;
              }
              setEntryFormMode('quick');
              setIsCreatePanelVisible(true);
            }}
            leftIcon={<Ionicons name={isCreatePanelVisible ? 'chevron-up-outline' : 'add-circle-outline'} size={18} color="#FFFFFF" />}
            style={styles.quickActionButton}
          />
          <AppButton
            title={isDiscoverVisible ? 'Keşfi Kapat' : 'Keşfet'}
            variant="secondary"
            onPress={toggleDiscover}
            leftIcon={<Ionicons name="sparkles-outline" size={18} color="#FFFFFF" />}
            style={styles.quickActionButton}
          />
        </View>
      </AppCard>

      {isDiscoverVisible ? (
        <AppCard style={styles.section}>
          <Text style={styles.sectionTitle}>Keşfet</Text>
          <View style={styles.filterRow}>
            <CinemaChipRow
              options={(['Tümü', 'Film', 'Dizi'] as const).map((item) => ({ key: item, label: item }))}
              selectedKey={suggestionTypeFilter}
              onSelect={(value) => setSuggestionTypeFilter(value as 'Tümü' | CinemaType)}
            />
          </View>
          <View style={styles.filterRow}>
            <CinemaChipRow
              options={suggestionGenreOptions.map((item) => ({ key: item, label: item }))}
              selectedKey={suggestionGenreFilter}
              onSelect={setSuggestionGenreFilter}
            />
          </View>
          <View style={styles.filterRow}>
            <CinemaChipRow
              options={(Object.keys(SUGGESTION_SORT_LABELS) as SuggestionSortMode[]).map((item) => ({ key: item, label: SUGGESTION_SORT_LABELS[item] }))}
              selectedKey={suggestionSortStack[0] || 'relevance'}
              onSelect={(value) => addSuggestionSort(value as SuggestionSortMode)}
            />
          </View>
          {suggestionSortStack.length > 0 ? (
            <View style={styles.activeSortRow}>
              {suggestionSortStack.map((item) => (
                <TouchableOpacity key={item} style={styles.activeSortChip} onPress={() => setSuggestionSortStack((current) => current.filter((sort) => sort !== item))}>
                  <Text style={styles.activeSortText}>{SUGGESTION_SORT_LABELS[item]} ×</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
          <View style={styles.row}>
            <AppInput style={[styles.input, styles.third]} placeholder="Min TMDb" value={suggestionMinScore} onChangeText={setSuggestionMinScore} keyboardType="decimal-pad" />
            <AppInput style={[styles.input, styles.third]} placeholder="Yıl min" value={suggestionYearFrom} onChangeText={setSuggestionYearFrom} keyboardType="number-pad" />
            <AppInput style={[styles.input, styles.third]} placeholder="Yıl max" value={suggestionYearTo} onChangeText={setSuggestionYearTo} keyboardType="number-pad" />
          </View>
          <AppButton title={isFetchingSuggestions ? 'Getiriliyor...' : 'Sonuçları getir'} onPress={loadTmdbDiscoverSuggestions} />
          {suggestionStatus ? <Text style={styles.hint}>{suggestionStatus}</Text> : null}
          {displayedSuggestions.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.suggestionRow}>
              {displayedSuggestions.map((suggestion, index) => (
                <TouchableOpacity key={`${suggestion.id}-${index}`} style={styles.suggestionCard} onPress={() => applySuggestion(suggestion)}>
                  {suggestion.poster ? (
                    <ExpoImage source={{ uri: suggestion.poster }} style={styles.suggestionImage} contentFit="cover" />
                  ) : (
                    <View style={[styles.suggestionImage, styles.suggestionFallback]}>
                      <Ionicons name="film-outline" size={22} color="#A0A0A0" />
                    </View>
                  )}
                  <Text style={styles.suggestionTitle} numberOfLines={2}>{suggestion.title}</Text>
                  <Text style={styles.suggestionMeta} numberOfLines={3}>
                    {[suggestion.year || suggestion.category, suggestion.genre, suggestion.imdbRating ? `TMDb ${suggestion.imdbRating}` : ''].filter(Boolean).join(' • ')}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}
        </AppCard>
      ) : null}

      {isCreatePanelVisible ? (
        <AppCard style={styles.section}>
          <Text style={styles.sectionTitle}>{tx('Yeni Kayıt', 'New Entry')}</Text>
          <View style={styles.entryModeRow}>
            <AppButton title={tx('Hızlı Ekle', 'Quick Add')} size="sm" variant={entryFormMode === 'quick' ? 'primary' : 'secondary'} onPress={() => setEntryFormMode('quick')} style={styles.entryModeButton} />
            <AppButton title={tx('Detaylı', 'Detailed')} size="sm" variant={entryFormMode === 'detail' ? 'primary' : 'secondary'} onPress={() => setEntryFormMode('detail')} style={styles.entryModeButton} />
            <AppButton title={tx('Toplu', 'Bulk')} size="sm" variant={entryFormMode === 'bulk' ? 'primary' : 'secondary'} onPress={() => setEntryFormMode('bulk')} style={styles.entryModeButton} />
          </View>
          {entryFormMode === 'quick' ? (
            <>
              <AppInput style={styles.input} placeholder={tx('Film/Dizi adı', 'Movie/Series name')} value={title} onChangeText={setTitle} />
              <Text style={styles.subLabel}>{tx('İçerik Tipi', 'Content Type')}</Text>
              <View style={styles.row}>
                <AppButton title={tx('Film', 'Movie')} variant={category === 'Film' ? 'primary' : 'secondary'} onPress={() => setCategory('Film')} style={styles.half} />
                <AppButton title={tx('Dizi', 'Series')} variant={category === 'Dizi' ? 'primary' : 'secondary'} onPress={() => setCategory('Dizi')} style={styles.half} />
              </View>
              <View style={styles.row}>
                {STATUSES.map((status) => (
                  <AppButton
                    key={status}
                    title={status}
                    size="sm"
                    variant={statusInput === status ? 'primary' : 'secondary'}
                    onPress={() => setStatusInput(status)}
                    style={styles.statusBtn}
                  />
                ))}
              </View>
              <View style={styles.row}>
                <AppButton title={isFetchingSuggestions ? tx('Aranıyor...', 'Searching...') : tx('Film Bul', 'Find Movie')} onPress={fetchSuggestions} variant="secondary" style={styles.half} />
              </View>
              {statusInput !== 'İzleyeceğim' ? (
                <>
                  <Text style={styles.subtleLabel}>{tx('Kişisel Puanın', 'Your Rating')}</Text>
                  <AppInput style={styles.input} placeholder={tx('Puan (8.1)', 'Rating (8.1)')} value={personalRatingInput} onChangeText={setPersonalRatingInput} keyboardType="decimal-pad" />
                </>
              ) : null}
              <View style={styles.preferenceRow}>
                <TouchableOpacity style={[styles.preferenceChip, isFavoriteInput ? styles.preferenceChipActive : null]} onPress={() => setIsFavoriteInput((current) => !current)}>
                  <Text style={[styles.preferenceChipText, isFavoriteInput ? styles.preferenceChipTextActive : null]}>{tx('Favori', 'Favorite')}</Text>
                </TouchableOpacity>
                {statusInput !== 'İzleyeceğim' ? (
                  <TouchableOpacity style={[styles.preferenceChip, wouldRevisitInput ? styles.preferenceChipActive : null]} onPress={() => setWouldRevisitInput((current) => !current)}>
                    <Text style={[styles.preferenceChipText, wouldRevisitInput ? styles.preferenceChipTextActive : null]}>{tx('Tekrar İzlerim', 'Rewatch')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              {suggestionApplied ? (
                <View style={styles.suggestionAppliedRow}>
                  <Text style={styles.suggestionAppliedText}>{tx('Öneriden dolduruldu.', 'Filled from suggestion.')}</Text>
                  <TouchableOpacity onPress={clearEntryForm}>
                    <Text style={styles.suggestionAppliedLink}>{tx('Temizle', 'Clear')}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              {suggestions.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.suggestionRow}>
                  {suggestions.map((suggestion, index) => (
                    <TouchableOpacity key={`${suggestion.id}-${index}`} style={styles.suggestionCard} onPress={() => applySuggestion(suggestion)}>
                      {suggestion.poster ? (
                        <ExpoImage source={{ uri: suggestion.poster }} style={styles.suggestionImage} contentFit="cover" />
                      ) : (
                        <View style={[styles.suggestionImage, styles.suggestionFallback]}>
                          <Ionicons name="film-outline" size={22} color="#A0A0A0" />
                        </View>
                      )}
                      <Text style={styles.suggestionTitle} numberOfLines={2}>{suggestion.title}</Text>
                      <Text style={styles.suggestionMeta}>{suggestion.category} {suggestion.year ? `• ${suggestion.year}` : ''}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              ) : null}
              <AppButton title={tx('Ekle', 'Add')} onPress={handleAdd} />
            </>
          ) : null}
          {entryFormMode === 'detail' ? (
            <>
              <AppInput style={styles.input} placeholder={tx('Film/Dizi adı', 'Movie/Series name')} value={title} onChangeText={setTitle} />
              <Text style={styles.subLabel}>{tx('İçerik Tipi', 'Content Type')}</Text>
              <View style={styles.row}>
                <AppButton title={tx('Film', 'Movie')} variant={category === 'Film' ? 'primary' : 'secondary'} onPress={() => setCategory('Film')} style={styles.half} />
                <AppButton title={tx('Dizi', 'Series')} variant={category === 'Dizi' ? 'primary' : 'secondary'} onPress={() => setCategory('Dizi')} style={styles.half} />
              </View>
              <View style={styles.row}>
                <AppInput
                  style={[styles.input, styles.half]}
                  placeholder={category === 'Dizi' ? tx('Yayın aralığı (2017-2020)', 'Release range (2017-2020)') : tx('Yıl', 'Year')}
                  value={year}
                  onChangeText={setYear}
                />
                <AppInput
                  style={[styles.input, styles.half]}
                  placeholder={category === 'Dizi' ? tx('Sezon (3 sezon)', 'Season (3 seasons)') : tx('Süre (1h 30min)', 'Duration (1h 30m)')}
                  value={duration}
                  onChangeText={setDuration}
                />
              </View>
              <Text style={styles.subLabel}>{tx('Tür Kategorisi', 'Genre Category')}</Text>
              <View style={styles.row}>
                <AppInput style={[styles.input, styles.half]} placeholder={tx('Tür (Komedi, Aksiyon)', 'Genre (Comedy, Action)')} value={genre} onChangeText={setGenre} />
                <AppInput style={[styles.input, styles.half]} placeholder="IMDb (8.5)" value={imdbRating} onChangeText={setImdbRating} />
              </View>
              <AppInput style={styles.input} placeholder={tx('Kapak URL (opsiyonel)', 'Cover URL (optional)')} value={coverUrl} onChangeText={setCoverUrl} />
              <View style={styles.row}>
                <AppButton title={isFetchingSuggestions ? tx('Aranıyor...', 'Searching...') : tx('Film Bul', 'Find Movie')} onPress={fetchSuggestions} variant="secondary" style={styles.half} />
              </View>
              {statusInput !== 'İzleyeceğim' ? (
                <>
                  <Text style={styles.subtleLabel}>{tx('Kişisel Puanın', 'Your Rating')}</Text>
                  <AppInput style={styles.input} placeholder={tx('Puan (8.1)', 'Rating (8.1)')} value={personalRatingInput} onChangeText={setPersonalRatingInput} keyboardType="decimal-pad" />
                </>
              ) : null}
              <View style={styles.preferenceRow}>
                <TouchableOpacity style={[styles.preferenceChip, isFavoriteInput ? styles.preferenceChipActive : null]} onPress={() => setIsFavoriteInput((current) => !current)}>
                  <Text style={[styles.preferenceChipText, isFavoriteInput ? styles.preferenceChipTextActive : null]}>{tx('Favori', 'Favorite')}</Text>
                </TouchableOpacity>
                {statusInput !== 'İzleyeceğim' ? (
                  <TouchableOpacity style={[styles.preferenceChip, wouldRevisitInput ? styles.preferenceChipActive : null]} onPress={() => setWouldRevisitInput((current) => !current)}>
                    <Text style={[styles.preferenceChipText, wouldRevisitInput ? styles.preferenceChipTextActive : null]}>{tx('Tekrar İzlerim', 'Rewatch')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              {suggestionApplied ? (
                <View style={styles.suggestionAppliedRow}>
                  <Text style={styles.suggestionAppliedText}>{tx('Öneriden dolduruldu.', 'Filled from suggestion.')}</Text>
                  <TouchableOpacity onPress={clearEntryForm}>
                    <Text style={styles.suggestionAppliedLink}>{tx('Temizle', 'Clear')}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              <View style={styles.row}>
                {STATUSES.map((status) => (
                  <AppButton
                    key={status}
                    title={status}
                    size="sm"
                    variant={statusInput === status ? 'primary' : 'secondary'}
                    onPress={() => setStatusInput(status)}
                    style={styles.statusBtn}
                  />
                ))}
              </View>
              <AppButton title={tx('Ekle', 'Add')} onPress={handleAdd} />
              {suggestions.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.suggestionRow}>
                  {suggestions.map((suggestion, index) => (
                    <TouchableOpacity key={`${suggestion.id}-${index}`} style={styles.suggestionCard} onPress={() => applySuggestion(suggestion)}>
                      {suggestion.poster ? (
                        <ExpoImage source={{ uri: suggestion.poster }} style={styles.suggestionImage} contentFit="cover" />
                      ) : (
                        <View style={[styles.suggestionImage, styles.suggestionFallback]}>
                          <Ionicons name="film-outline" size={22} color="#A0A0A0" />
                        </View>
                      )}
                      <Text style={styles.suggestionTitle} numberOfLines={2}>{suggestion.title}</Text>
                      <Text style={styles.suggestionMeta}>{suggestion.category} {suggestion.year ? `• ${suggestion.year}` : ''}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              ) : null}
            </>
          ) : null}
        </AppCard>
      ) : null}

      {isCreatePanelVisible && entryFormMode === 'bulk' ? (
        <AppCard style={styles.section}>
          <Text style={styles.sectionTitle}>{tx('PC’den Toplu Ekle', 'Bulk Import from PC')}</Text>
          <Text style={styles.hint}>{tx('Satır formatı: Ad | Film/Dizi | Yıl veya Aralık | Süre/Sezon | Tür | IMDb | Durum | KapakURL', 'Line format: Name | Movie/Series | Year or Range | Duration/Season | Genre | IMDb | Status | CoverURL')}</Text>
          <AppInput
            style={[styles.input, styles.bulkInput]}
            multiline
            value={bulkInput}
            onChangeText={setBulkInput}
            placeholder={tx('Interstellar | Film | 2014 | 169 min | Bilim Kurgu | 8.7 | İzledim |\nDark | Dizi | 2017-2020 | 3 sezon | Gerilim | 8.7 | İzliyorum |', 'Interstellar | Movie | 2014 | 169 min | Sci-Fi | 8.7 | Watched |\nDark | Series | 2017-2020 | 3 seasons | Thriller | 8.7 | Watching |')}
          />
          <AppButton title={tx('Toplu Ekle', 'Bulk Add')} onPress={handleBulkAdd} />
        </AppCard>
      ) : null}

      <AppCard style={styles.section}>
        <Text style={styles.sectionTitle}>{tx('Liste', 'List')}</Text>
        <AppInput style={styles.input} placeholder={tx('Ara...', 'Search...')} value={search} onChangeText={setSearch} />
        <View style={styles.filterRow}>
          <CinemaChipRow options={statusFilterOptions} selectedKey={statusFilter} onSelect={handleStatusFilterChange} />
        </View>
        <View style={styles.filterRow}>
          <CinemaChipRow options={categoryFilterOptions} selectedKey={categoryFilter} onSelect={handleCategoryFilterChange} />
        </View>
        <View style={styles.filterRow}>
          <CinemaChipRow options={genreFilterOptions} selectedKey={genreFilter} onSelect={handleGenreFilterChange} />
        </View>
        <View style={styles.filterRow}>
          <CinemaChipRow options={sortOptions} selectedKey={sortBy} onSelect={handleSortChange} />
        </View>
        <View style={styles.bulkDeleteRow}>
          <AppButton
            title={tx('Dışa Aktar', 'Export')}
            variant="secondary"
            size="sm"
            style={styles.bulkDeleteButton}
            onPress={handleExportFiltered}
            leftIcon={<Ionicons name="share-social-outline" size={16} color="#FFFFFF" />}
          />
          <AppButton
            title="Filtredekileri Sil"
            variant="secondary"
            size="sm"
            style={styles.bulkDeleteButton}
            onPress={handleBulkDeleteFiltered}
            leftIcon={<Ionicons name="trash-outline" size={16} color="#FFFFFF" />}
          />
          <AppButton
            title="Tümünü Sil"
            variant="danger"
            size="sm"
            style={styles.bulkDeleteButton}
            onPress={handleBulkDeleteAll}
            leftIcon={<Ionicons name="alert-circle-outline" size={16} color="#FFFFFF" />}
          />
        </View>
        {isLoadingItems ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color="#0A84FF" />
          </View>
        ) : null}
      </AppCard>
    </>
  );

  const listFooter = hasMoreItems ? (
    <AppButton
      title={`${tx('Daha Fazla Yükle', 'Load More')} (${filteredItems.length - visibleFilteredItems.length})`}
      variant="secondary"
      style={styles.loadMoreButton}
      onPress={() => setVisibleItemCount((prev) => prev + CINEMA_PAGE_SIZE)}
    />
  ) : (
    <View style={styles.listEndSpacer} />
  );

  const listEmpty = !isLoadingItems ? (
    <AppCard style={styles.section}>
      <Text style={styles.emptyText}>{tx('Henüz bu filtreye uygun kayıt yok.', 'No entries match this filter yet.')}</Text>
    </AppCard>
  ) : null;

  return (
    <AppScreen>
      <TouchableWithoutFeedback>
        <FlatList
          data={visibleFilteredItems}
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
          renderItem={({ item }) => (
            <CinemaCard
              item={item}
              translatedGenreText={translateGenreText(item.genre)}
              ratingDraft={getInlineRatingValue(item)}
              onRatingDraftChange={(id, value) => setListRatingDrafts((prev) => ({ ...prev, [id]: value }))}
              onCommitInlineRating={(id) => void commitInlineRating(id)}
              onToggleFavorite={() => void updateItemPreferences(item.id, { isFavorite: !item.isFavorite })}
              onToggleRevisit={() => void updateItemPreferences(item.id, { wouldRevisit: !item.wouldRevisit })}
              onCycleStatus={(id) => void handleCycleStatus(id)}
              onOpenDatePicker={openDatePicker}
              onOpenEditModal={openEditModal}
              onDeleteItem={(id) => void handleDelete(id)}
            />
          )}
        />
      </TouchableWithoutFeedback>

      <DateTimePickerModal
        isVisible={isDatePickerVisible}
        mode="date"
        date={new Date()}
        onCancel={() => setDatePickerVisible(false)}
        onConfirm={handleConfirmDate}
      />

      <Modal visible={isEditModalVisible} transparent animationType="fade" onRequestClose={() => setEditModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.sectionTitle}>{tx('Kaydı Düzenle', 'Edit Entry')}</Text>
            <AppInput
              style={styles.input}
              placeholder={tx('Ad', 'Name')}
              value={editingItem?.title || ''}
              onChangeText={(value) => setEditingItem((prev) => (prev ? { ...prev, title: value } : prev))}
            />
            <AppInput
              style={styles.input}
              placeholder={tx('Yıl', 'Year')}
              value={editingItem?.year || ''}
              onChangeText={(value) => setEditingItem((prev) => (prev ? { ...prev, year: value } : prev))}
            />
            <AppInput
              style={styles.input}
              placeholder={editingItem?.category === 'Dizi' ? tx('Sezon (3 sezon)', 'Season (3 seasons)') : tx('Süre (1h 30min)', 'Duration (1h 30m)')}
              value={editingItem?.duration || ''}
              onChangeText={(value) => setEditingItem((prev) => (prev ? { ...prev, duration: value } : prev))}
            />
            <AppInput
              style={styles.input}
              placeholder={tx('Tür', 'Genre')}
              value={editingItem?.genre || ''}
              onChangeText={(value) => setEditingItem((prev) => (prev ? { ...prev, genre: value } : prev))}
            />
            <AppInput
              style={styles.input}
              placeholder="IMDb"
              value={editingItem?.imdbRating || ''}
              onChangeText={(value) => setEditingItem((prev) => (prev ? { ...prev, imdbRating: value } : prev))}
            />
            <AppInput
              style={styles.input}
              placeholder={tx('Kapak URL', 'Cover URL')}
              value={editingItem?.coverUrl || ''}
              onChangeText={(value) => setEditingItem((prev) => (prev ? { ...prev, coverUrl: value } : prev))}
            />
            {editingItem?.status !== 'İzleyeceğim' ? (
              <>
                <Text style={styles.subtleLabel}>{tx('Kişisel Puanın', 'Your Rating')}</Text>
                <AppInput
                  style={styles.input}
                  placeholder={tx('Puan (8.1)', 'Rating (8.1)')}
                  value={editPersonalRatingInput}
                  onChangeText={setEditPersonalRatingInput}
                  keyboardType="decimal-pad"
                />
              </>
            ) : null}
            <View style={styles.preferenceRow}>
              <TouchableOpacity style={[styles.preferenceChip, editingItem?.isFavorite ? styles.preferenceChipActive : null]} onPress={() => setEditingItem((prev) => (prev ? { ...prev, isFavorite: !prev.isFavorite } : prev))}>
                <Text style={[styles.preferenceChipText, editingItem?.isFavorite ? styles.preferenceChipTextActive : null]}>{tx('Favori', 'Favorite')}</Text>
              </TouchableOpacity>
              {editingItem?.status !== 'İzleyeceğim' ? (
                <TouchableOpacity style={[styles.preferenceChip, editingItem?.wouldRevisit ? styles.preferenceChipActive : null]} onPress={() => setEditingItem((prev) => (prev ? { ...prev, wouldRevisit: !prev.wouldRevisit } : prev))}>
                  <Text style={[styles.preferenceChipText, editingItem?.wouldRevisit ? styles.preferenceChipTextActive : null]}>{tx('Tekrar İzlerim', 'Rewatch')}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            <View style={styles.row}>
              <AppButton title={tx('İptal', 'Cancel')} variant="danger" onPress={() => setEditModalVisible(false)} style={styles.half} />
              <AppButton title={tx('Kaydet', 'Save')} onPress={saveEdit} style={styles.half} />
            </View>
          </View>
        </View>
      </Modal>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  inner: { paddingBottom: 36 },
  section: { marginBottom: 16 },
  quickActionRow: { flexDirection: 'row', justifyContent: 'flex-start', gap: 8 },
  quickActionButton: { flex: 1 },
  entryModeRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  entryModeButton: { flex: 1 },
  sectionTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginBottom: 10 },
  subLabel: { color: '#9DC3FF', fontSize: 12, marginBottom: 6, marginTop: 2, fontWeight: '700' },
  subtleLabel: { color: '#9DC3FF', fontSize: 12, marginBottom: 6, marginTop: 2, fontWeight: '700' },
  input: { backgroundColor: '#2C2C2E', color: '#FFFFFF', borderRadius: 10, marginBottom: 10 },
  row: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  half: { flex: 1 },
  third: { flex: 1, minWidth: 90 },
  statusBtn: { flex: 1 },
  hint: { color: '#A0A0A0', fontSize: 12, marginBottom: 8 },
  bulkInput: { minHeight: 130, textAlignVertical: 'top' },
  suggestionRow: { marginTop: 6 },
  activeSortRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  activeSortChip: { borderRadius: 999, borderWidth: 1, borderColor: '#0A84FF', backgroundColor: '#17345c', paddingHorizontal: 10, paddingVertical: 7 },
  activeSortText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  preferenceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  preferenceChip: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#3A3A3C',
    backgroundColor: '#2C2C2E',
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginRight: 8,
  },
  preferenceChipActive: {
    borderColor: '#0A84FF',
    backgroundColor: '#0A84FF',
  },
  preferenceChipText: {
    color: '#D1D1D6',
    fontSize: 12,
    fontWeight: '600',
  },
  preferenceChipTextActive: {
    color: '#FFFFFF',
  },
  suggestionAppliedRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 },
  suggestionAppliedText: { color: '#AEB9C9', fontSize: 13 },
  suggestionAppliedLink: { color: '#8FB9FF', fontSize: 13, fontWeight: '700' },
  suggestionCard: { width: 130, marginRight: 10, backgroundColor: '#262628', borderRadius: 10, padding: 8 },
  suggestionImage: { width: '100%', height: 120, borderRadius: 8, backgroundColor: '#1F1F21' },
  suggestionFallback: { justifyContent: 'center', alignItems: 'center' },
  suggestionTitle: { color: '#FFFFFF', fontSize: 13, fontWeight: '600', marginTop: 6 },
  suggestionMeta: { color: '#9A9AA0', fontSize: 11, marginTop: 2 },
  filterRow: { marginBottom: 8 },
  filterButton: { marginRight: 8 },
  genreChip: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#3A3A3C',
    backgroundColor: '#2C2C2E',
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginRight: 8,
  },
  genreChipActive: {
    borderColor: '#0A84FF',
    backgroundColor: '#0A84FF',
  },
  genreChipText: {
    color: '#D1D1D6',
    fontSize: 12,
    fontWeight: '600',
  },
  genreChipTextActive: {
    color: '#FFFFFF',
  },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  loadingText: { color: '#9A9AA0', fontSize: 12 },
  bulkDeleteRow: { flexDirection: 'row', gap: 8, marginBottom: 10, justifyContent: 'flex-end' },
  bulkDeleteButton: { flex: 1 },
  emptyText: { color: '#9A9AA0', fontSize: 13 },
  loadMoreButton: { marginTop: 6 },
  listEndSpacer: { height: 4 },
  itemCard: { flexDirection: 'row', backgroundColor: '#2C2C2E', borderRadius: 10, padding: 10, marginBottom: 10 },
  cover: { width: 72, height: 104, borderRadius: 8, backgroundColor: '#1F1F21' },
  coverFallback: { justifyContent: 'center', alignItems: 'center' },
  itemInfo: { flex: 1, marginLeft: 10 },
  itemTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  itemMeta: { color: '#B8B8BD', fontSize: 12, marginTop: 2 },
  preferenceBadgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6, marginBottom: 2 },
  preferenceBadge: { color: '#DDE9FF', fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, backgroundColor: '#223652', overflow: 'hidden' },
  inlinePreferenceRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 8, marginBottom: 2 },
  inlineRatingInput: { width: 104, marginBottom: 0, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13 },
  inlinePreferenceHint: { color: '#8E8E93', fontSize: 11, fontWeight: '600' },
  itemDate: { color: '#8E8E93', fontSize: 11, marginTop: 2 },
  itemActions: { width: 100, marginLeft: 8 },
  actionBtn: { marginBottom: 6 },
  deleteBtn: { backgroundColor: '#FF3B30', borderRadius: 8, paddingVertical: 8, alignItems: 'center' },
  modalOverlay: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.7)' },
  modalCard: { width: '90%', backgroundColor: '#1C1C1E', borderRadius: 14, padding: 16 },
});
