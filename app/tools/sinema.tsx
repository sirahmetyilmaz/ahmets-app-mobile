import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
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

const CINEMA_STORAGE_KEY = '@Sinema:list';
const OMDB_API_KEY = String(process.env.EXPO_PUBLIC_OMDB_API_KEY || 'thewdb').trim();

type CinemaType = 'Film' | 'Dizi';
type CinemaStatus = 'İzleyeceğim' | 'İzliyorum' | 'İzledim';
type StatusFilter = 'Tümü' | CinemaStatus;
type EntryFormMode = 'quick' | 'detail' | 'bulk';
type DatePickerMode = 'start' | 'finish' | null;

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
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

const STATUSES: CinemaStatus[] = ['İzleyeceğim', 'İzliyorum', 'İzledim'];
const STATUS_FILTERS: StatusFilter[] = ['Tümü', ...STATUSES];
const CATEGORY_FILTERS: ('Tümü' | CinemaType)[] = ['Tümü', 'Film', 'Dizi'];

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
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
    startedAt: status === 'İzleyeceğim' ? undefined : startedAt || Date.now(),
    finishedAt: status === 'İzledim' ? finishedAt || Date.now() : undefined,
  };
};

const nextStatus = (status: CinemaStatus): CinemaStatus => {
  const index = STATUSES.indexOf(status);
  return STATUSES[(index + 1) % STATUSES.length];
};

export default function SinemaScreen() {
  const { tx, language } = useLanguage();
  const [items, setItems] = useState<CinemaItem[]>([]);
  const [isLoadingItems, setIsLoadingItems] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('Tümü');
  const [categoryFilter, setCategoryFilter] = useState<'Tümü' | CinemaType>('Tümü');
  const [genreFilter, setGenreFilter] = useState('Tümü');

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CinemaType>('Film');
  const [year, setYear] = useState('');
  const [duration, setDuration] = useState('');
  const [genre, setGenre] = useState('');
  const [imdbRating, setImdbRating] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [statusInput, setStatusInput] = useState<CinemaStatus>('İzleyeceğim');

  const [bulkInput, setBulkInput] = useState('');
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [suggestionApplied, setSuggestionApplied] = useState(false);
  const [isFetchingSuggestions, setIsFetchingSuggestions] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [datePickerMode, setDatePickerMode] = useState<DatePickerMode>(null);
  const [isDatePickerVisible, setDatePickerVisible] = useState(false);
  const [isEditModalVisible, setEditModalVisible] = useState(false);
  const [editingItem, setEditingItem] = useState<CinemaItem | null>(null);
  const [isCreatePanelVisible, setIsCreatePanelVisible] = useState(false);
  const [entryFormMode, setEntryFormMode] = useState<EntryFormMode>('quick');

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
    const load = async () => {
      try {
        const stored = await getStorageJson<Partial<CinemaItem>[]>(CINEMA_STORAGE_KEY, []);
        setItems((stored || []).map(normalizeItem).filter((item): item is CinemaItem => item !== null));
      } finally {
        setIsLoadingItems(false);
      }
    };
    load();
  }, []);

  const saveItems = async (nextItems: CinemaItem[]) => {
    setItems(nextItems);
    await setStorageJson(CINEMA_STORAGE_KEY, nextItems);
  };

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
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [categoryFilter, genreFilter, items, search, statusFilter]);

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

  const clearEntryForm = () => {
    setTitle('');
    setCategory('Film');
    setYear('');
    setDuration('');
    setGenre('');
    setImdbRating('');
    setCoverUrl('');
    setStatusInput('İzleyeceğim');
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

  const fetchSuggestions = async () => {
    const q = title.trim();
    if (q.length < 2) {
      Alert.alert(tx('Kısa Arama', 'Short Query'), tx('Öneri için en az 2 karakter girin.', 'Enter at least 2 characters for suggestions.'));
      return;
    }
    setIsFetchingSuggestions(true);
    try {
      const url = `https://www.omdbapi.com/?apikey=${encodeURIComponent(OMDB_API_KEY)}&s=${encodeURIComponent(q)}`;
      const response = await fetch(url);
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
    if (suggestion.poster) setCoverUrl(suggestion.poster);
    setEntryFormMode('detail');
    setSuggestionApplied(true);
    try {
      const detailUrl = `https://www.omdbapi.com/?apikey=${encodeURIComponent(OMDB_API_KEY)}&i=${encodeURIComponent(suggestion.imdbId)}`;
      const response = await fetch(detailUrl);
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
    setEditModalVisible(true);
  };

  const saveEdit = async () => {
    if (!editingItem) return;
    const normalized = normalizeItem(editingItem);
    if (!normalized) return;
    const next = items.map((item) => (item.id === normalized.id ? normalized : item));
    await saveItems(next);
    setEditModalVisible(false);
  };

  return (
    <AppScreen>
      <TouchableWithoutFeedback>
        <ScrollView contentContainerStyle={styles.inner}>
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
              />
            </View>
          </AppCard>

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
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterRow}>
              {STATUS_FILTERS.map((filter) => (
                <TouchableOpacity
                  key={filter}
                  style={[styles.genreChip, statusFilter === filter ? styles.genreChipActive : null]}
                  onPress={() => setStatusFilter(filter)}
                >
                  <Text style={[styles.genreChipText, statusFilter === filter ? styles.genreChipTextActive : null]}>
                    {tx(filter, filter === 'Tümü' ? 'All' : filter === 'İzleyeceğim' ? 'Watchlist' : filter === 'İzliyorum' ? 'Watching' : 'Watched')} · {statusCounts[filter] ?? 0}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterRow}>
              {CATEGORY_FILTERS.map((filter) => (
                <TouchableOpacity
                  key={filter}
                  style={[styles.genreChip, categoryFilter === filter ? styles.genreChipActive : null]}
                  onPress={() => setCategoryFilter(filter)}
                >
                  <Text style={[styles.genreChipText, categoryFilter === filter ? styles.genreChipTextActive : null]}>
                    {tx(filter, filter === 'Tümü' ? 'All' : filter === 'Film' ? 'Movie' : 'Series')} · {categoryCounts[filter] ?? 0}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={styles.filterRow}>
              <FlatList
                data={genreFilters}
                keyExtractor={(item) => item}
                horizontal
                showsHorizontalScrollIndicator={false}
                removeClippedSubviews
                initialNumToRender={10}
                maxToRenderPerBatch={12}
                windowSize={7}
                renderItem={({ item: filter }) => (
                  <TouchableOpacity
                    style={[styles.genreChip, genreFilter === filter ? styles.genreChipActive : null]}
                    onPress={() => setGenreFilter(filter)}
                  >
                    <Text style={[styles.genreChipText, genreFilter === filter ? styles.genreChipTextActive : null]}>
                      {filter === 'Tümü' ? tx('Tümü', 'All') : translateGenreToken(filter)} · {genreCounts[filter] ?? 0}
                    </Text>
                  </TouchableOpacity>
                )}
              />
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
            <FlatList
              data={filteredItems}
              keyExtractor={(item) => item.id}
              scrollEnabled={false}
              initialNumToRender={12}
              maxToRenderPerBatch={10}
              windowSize={9}
              removeClippedSubviews
              renderItem={({ item }) => (
                <View style={styles.itemCard}>
                  {item.coverUrl ? (
                    <ExpoImage source={{ uri: item.coverUrl }} style={styles.cover} contentFit="cover" />
                  ) : (
                    <View style={[styles.cover, styles.coverFallback]}>
                      <Ionicons name={item.category === 'Dizi' ? 'tv-outline' : 'film-outline'} size={24} color="#8E8E93" />
                    </View>
                  )}
                  <View style={styles.itemInfo}>
                    <Text style={styles.itemTitle}>{item.title}</Text>
                    <Text style={styles.itemMeta}>{tx(item.category, item.category === 'Film' ? 'Movie' : 'Series')} {item.year ? `• ${item.year}` : ''} {item.duration ? `• ${item.duration}` : ''}</Text>
                    <Text style={styles.itemMeta}>{translateGenreText(item.genre) || tx('Tür yok', 'No genre')} {item.imdbRating ? `• IMDb ${item.imdbRating}` : ''}</Text>
                    <Text style={styles.itemDate}>{tx('Eklenme', 'Added')}: {formatDate(item.createdAt)}</Text>
                    <Text style={styles.itemDate}>{tx('Başlama', 'Start')}: {formatDate(item.startedAt)}</Text>
                    <Text style={styles.itemDate}>{tx('Bitiş', 'Finish')}: {formatDate(item.finishedAt)}</Text>
                  </View>
                  <View style={styles.itemActions}>
                    <AppButton title={item.status} size="sm" style={styles.actionBtn} onPress={() => handleCycleStatus(item.id)} />
                    <AppButton title={tx('Başlama', 'Start')} size="sm" variant="secondary" style={styles.actionBtn} onPress={() => openDatePicker('start', item.id)} />
                    <AppButton title={tx('Bitiş', 'Finish')} size="sm" variant="secondary" style={styles.actionBtn} onPress={() => openDatePicker('finish', item.id)} />
                    <AppButton title={tx('Düzenle', 'Edit')} size="sm" variant="secondary" style={styles.actionBtn} onPress={() => openEditModal(item)} />
                    <TouchableOpacity onPress={() => handleDelete(item.id)} style={styles.deleteBtn}>
                      <Ionicons name="trash-outline" size={18} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            />
          </AppCard>
        </ScrollView>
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
  quickActionRow: { flexDirection: 'row', justifyContent: 'flex-start' },
  entryModeRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  entryModeButton: { flex: 1 },
  sectionTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginBottom: 10 },
  subLabel: { color: '#9DC3FF', fontSize: 12, marginBottom: 6, marginTop: 2, fontWeight: '700' },
  input: { backgroundColor: '#2C2C2E', color: '#FFFFFF', borderRadius: 10, marginBottom: 10 },
  row: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  half: { flex: 1 },
  statusBtn: { flex: 1 },
  hint: { color: '#A0A0A0', fontSize: 12, marginBottom: 8 },
  bulkInput: { minHeight: 130, textAlignVertical: 'top' },
  suggestionRow: { marginTop: 6 },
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
  itemCard: { flexDirection: 'row', backgroundColor: '#2C2C2E', borderRadius: 10, padding: 10, marginBottom: 10 },
  cover: { width: 72, height: 104, borderRadius: 8, backgroundColor: '#1F1F21' },
  coverFallback: { justifyContent: 'center', alignItems: 'center' },
  itemInfo: { flex: 1, marginLeft: 10 },
  itemTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  itemMeta: { color: '#B8B8BD', fontSize: 12, marginTop: 2 },
  itemDate: { color: '#8E8E93', fontSize: 11, marginTop: 2 },
  itemActions: { width: 100, marginLeft: 8 },
  actionBtn: { marginBottom: 6 },
  deleteBtn: { backgroundColor: '#FF3B30', borderRadius: 8, paddingVertical: 8, alignItems: 'center' },
  modalOverlay: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.7)' },
  modalCard: { width: '90%', backgroundColor: '#1C1C1E', borderRadius: 14, padding: 16 },
});
