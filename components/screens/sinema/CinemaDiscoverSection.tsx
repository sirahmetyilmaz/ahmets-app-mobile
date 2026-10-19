import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppInput } from '@/components/ui/AppInput';
import { useLanguage } from '@/context/LanguageContext';

import {
  CinemaServiceError,
  DEFAULT_DISCOVER_FILTERS,
  DISCOVER_GENRES,
  DISCOVER_SORT_OPTIONS,
  isDisplayableCover,
  loadDiscoverSuggestions,
  translateGenreToken,
  type CinemaSuggestion,
  type DiscoverFilters,
} from './cinemaModel';
import { Chip, SText } from './SinemaUi';
import { sinemaColors, styles } from './sinemaStyles';

export function CinemaDiscoverSection({ initial, isInList, onPick, onClose }: {
  initial: Partial<DiscoverFilters>;
  isInList: (suggestion: CinemaSuggestion) => boolean;
  onPick: (suggestion: CinemaSuggestion) => void;
  onClose: () => void;
}) {
  const { tx, language } = useLanguage();
  // The initial filters are taken once, when the section opens (not stale later).
  const [filters, setFilters] = useState<DiscoverFilters>(() => ({ ...DEFAULT_DISCOVER_FILTERS, ...initial }));
  const [rows, setRows] = useState<CinemaSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const requestRef = useRef(0);
  const txRef = useRef(tx);
  txRef.current = tx;

  const load = useCallback(async (next: DiscoverFilters) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setMessage('');
    try {
      const result = await loadDiscoverSuggestions(next, txRef.current);
      if (requestId !== requestRef.current) return;
      setRows(result.rows);
      setMessage(result.note || (result.rows.length ? '' : txRef.current('Bu filtrelerle sonuç bulunamadı.', 'No results for these filters.')));
    } catch (error) {
      if (requestId !== requestRef.current) return;
      setRows([]);
      setMessage(error instanceof CinemaServiceError ? error.message : txRef.current('Keşif sonuçları alınamadı.', 'Could not load suggestions.'));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, []);

  const initialFiltersRef = useRef(filters);
  useEffect(() => {
    void load(initialFiltersRef.current);
    return () => {
      requestRef.current += 1;
    };
  }, [load]);

  const apply = (patch: Partial<DiscoverFilters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    void load(next);
  };

  return (
    <View style={styles.panel}>
      <View style={styles.sectionHeaderRow}>
        <SText style={styles.sectionTitle}>{tx('Keşfet', 'Discover')}</SText>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <SText style={styles.link}>{tx('Kapat', 'Close')}</SText>
        </Pressable>
      </View>
      <View style={styles.seg}>
        {(['Tümü', 'Film', 'Dizi'] as const).map((value) => (
          <Chip key={value} label={value === 'Tümü' ? tx('Tümü', 'All') : tx(value, value === 'Film' ? 'Movie' : 'Series')} active={filters.type === value} onPress={() => apply({ type: value })} />
        ))}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow} keyboardShouldPersistTaps="handled">
        {DISCOVER_GENRES.map((genre) => (
          <Chip key={genre} label={genre === 'Tümü' ? tx('Tüm türler', 'All genres') : translateGenreToken(genre, language)} active={filters.genre === genre} onPress={() => apply({ genre })} />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow} keyboardShouldPersistTaps="handled">
        {DISCOVER_SORT_OPTIONS.map((option) => (
          <Chip key={option.key} label={tx(option.tr, option.en)} active={filters.sort === option.key} onPress={() => apply({ sort: option.key })} />
        ))}
      </ScrollView>
      <View style={styles.fieldRow}>
        <AppInput style={styles.smallInput} placeholder="Min TMDb" value={filters.minScore} onChangeText={(value) => setFilters((current) => ({ ...current, minScore: value }))} keyboardType="decimal-pad" />
        <AppInput style={styles.smallInput} placeholder={tx('Yıl min', 'Year from')} value={filters.yearFrom} onChangeText={(value) => setFilters((current) => ({ ...current, yearFrom: value }))} keyboardType="number-pad" maxLength={4} />
        <AppInput style={styles.smallInput} placeholder={tx('Yıl max', 'Year to')} value={filters.yearTo} onChangeText={(value) => setFilters((current) => ({ ...current, yearTo: value }))} keyboardType="number-pad" maxLength={4} />
      </View>
      <View style={styles.actionRow}>
        <AppButton title={tx('Uygula', 'Apply')} variant="secondary" size="sm" onPress={() => void load(filters)} loading={loading} style={styles.flex1} />
        <AppButton title={tx('Sıfırla', 'Reset')} variant="secondary" size="sm" onPress={() => apply({ ...DEFAULT_DISCOVER_FILTERS })} style={styles.flex1} />
      </View>
      {message ? <SText style={styles.hint}>{message}</SText> : null}
      {loading && rows.length === 0 ? <ActivityIndicator color={sinemaColors.accent} /> : null}
      {rows.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingRight: 8 }}>
          {rows.map((row) => {
            const inList = isInList(row);
            return (
              <Pressable
                key={row.key}
                style={({ pressed }) => [styles.discoverCard, pressed ? styles.pressed : null, inList ? { opacity: 0.7 } : null]}
                onPress={() => onPick(row)}
                accessibilityRole="button"
                accessibilityLabel={`${row.title}${inList ? `, ${tx('listende', 'in your list')}` : ''}`}
              >
                <View>
                  {isDisplayableCover(row.poster)
                    ? <ExpoImage source={{ uri: row.poster }} style={styles.discoverPoster} contentFit="cover" />
                    : <View style={[styles.discoverPoster, styles.posterFallback]}><Ionicons name="film-outline" size={22} color={sinemaColors.textMuted} /></View>}
                  {inList ? <View style={styles.discoverInList}><SText style={[styles.badgeText, { color: sinemaColors.doneText }]}>{tx('Listende', 'In list')}</SText></View> : null}
                </View>
                <SText style={styles.discoverTitle} numberOfLines={2}>{row.title}</SText>
                <SText style={styles.discoverMeta} numberOfLines={2}>{[row.year, tx(row.category, row.category === 'Film' ? 'Movie' : 'Series'), row.tmdbRating ? `TMDb ${row.tmdbRating}` : ''].filter(Boolean).join(' · ')}</SText>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );
}
