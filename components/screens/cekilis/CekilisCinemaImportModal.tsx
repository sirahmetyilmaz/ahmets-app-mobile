import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { normalizeNameKey } from '@/components/screens/cekilis/cekilisCore';
import { CINEMA_STORAGE_KEY } from '@/components/screens/cekilis/cekilisState';
import { ckColors } from '@/components/screens/cekilis/cekilisTheme';
import { normalizeCinemaList } from '@/components/screens/sinema/cinemaModel';
import { AppButton } from '@/components/ui/AppButton';
import { uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { getStorageJson } from '@/utils/storage';

type CinemaDrawType = 'Film' | 'Dizi';
type FilmLengthFilter = 'Tümü' | 'Kısa Film' | 'Uzun Film';

type CinemaItem = {
  id: string;
  title: string;
  category?: CinemaDrawType;
  year?: string;
  duration?: string;
  genre?: string;
  status?: string;
};

export type CinemaImportPick = { title: string; id: string };

const parseDurationToMinutes = (duration?: string) => {
  if (!duration) return undefined;
  const lower = duration.toLocaleLowerCase('tr-TR').trim();
  const hourMatch = lower.match(/(\d+)\s*(h|sa|saat)/);
  const minuteMatch = lower.match(/(\d+)\s*(m|min|dk|dakika)/);
  const colonMatch = lower.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);
  if (colonMatch) return (Number(colonMatch[1]) * 60) + Number(colonMatch[2]);
  if (hourMatch || minuteMatch) return ((hourMatch ? Number(hourMatch[1]) : 0) * 60) + (minuteMatch ? Number(minuteMatch[1]) : 0);
  const onlyNumber = lower.match(/^(\d+)$/);
  return onlyNumber ? Number(onlyNumber[1]) : undefined;
};

/** Titles only; remakes sharing a title get their year so both stay distinct names. */
const buildPicks = (items: CinemaItem[]): CinemaImportPick[] => {
  const counts = new Map<string, number>();
  items.forEach((item) => {
    const key = normalizeNameKey(item.title);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return items.map((item) => {
    const title = item.title.replace(/\s+/g, ' ').trim();
    const needsYear = (counts.get(normalizeNameKey(title)) || 0) > 1 && item.year;
    return { title: needsYear ? `${title} (${item.year})` : title, id: String(item.id) };
  });
};

type Props = {
  visible: boolean;
  existingKeys: Set<string>;
  /** The participant list already has lines (then "replace" is offered next to "add"). */
  hasEntries: boolean;
  onClose: () => void;
  onImport: (picks: CinemaImportPick[]) => void;
  /** Replace the whole list with these titles (undoable by the screen). */
  onReplace: (picks: CinemaImportPick[]) => void;
};

/** Reads @Sinema:list ("İzleyeceğim" items) only; never writes it. */
export function CekilisCinemaImportModal({ visible, existingKeys, hasEntries, onClose, onImport, onReplace }: Props) {
  const { tx } = useLanguage();
  const [items, setItems] = useState<CinemaItem[]>([]);
  const [typeFilter, setTypeFilter] = useState<CinemaDrawType>('Film');
  const [genreFilter, setGenreFilter] = useState('Tümü');
  const [lengthFilter, setLengthFilter] = useState<FilmLengthFilter>('Tümü');

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setTypeFilter('Film');
    setGenreFilter('Tümü');
    setLengthFilter('Tümü');
    getStorageJson<unknown>(CINEMA_STORAGE_KEY, [])
      .then((list) => {
        if (cancelled) return;
        // Same normalization as the Sinema screen (status/category aliases, number ids, legacy items).
        const valid = normalizeCinemaList(list).filter((item) => item.status === 'İzleyeceğim');
        setItems(valid);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const typeCounts = useMemo(() => ({
    Film: items.filter((item) => item.category === 'Film').length,
    Dizi: items.filter((item) => item.category === 'Dizi').length,
  }), [items]);

  const genreCounts = useMemo(() => {
    const counts: Record<string, number> = { Tümü: 0 };
    items.filter((item) => item.category === typeFilter).forEach((item) => {
      counts.Tümü += 1;
      (item.genre || '').split(',').map((token) => token.trim()).filter(Boolean).forEach((token) => {
        counts[token] = (counts[token] || 0) + 1;
      });
    });
    return counts;
  }, [items, typeFilter]);

  const lengthCounts = useMemo(() => {
    const counts: Record<FilmLengthFilter, number> = { Tümü: 0, 'Kısa Film': 0, 'Uzun Film': 0 };
    items.filter((item) => item.category === 'Film').forEach((item) => {
      counts.Tümü += 1;
      const minutes = parseDurationToMinutes(item.duration);
      if (!minutes) return;
      if (minutes < 105) counts['Kısa Film'] += 1;
      if (minutes > 105) counts['Uzun Film'] += 1;
    });
    return counts;
  }, [items]);

  const pool = useMemo(() => items.filter((item) => {
    if (item.category !== typeFilter) return false;
    if (genreFilter !== 'Tümü') {
      const haystack = (item.genre || '').toLocaleLowerCase('tr-TR');
      if (!haystack.includes(genreFilter.toLocaleLowerCase('tr-TR'))) return false;
    }
    if (typeFilter === 'Film' && lengthFilter !== 'Tümü') {
      const minutes = parseDurationToMinutes(item.duration);
      if (!minutes) return false;
      if (lengthFilter === 'Kısa Film' && minutes >= 105) return false;
      if (lengthFilter === 'Uzun Film' && minutes <= 105) return false;
    }
    return true;
  }), [genreFilter, items, lengthFilter, typeFilter]);

  const picks = useMemo(() => buildPicks(pool), [pool]);
  const newCount = picks.filter((pick) => !existingKeys.has(normalizeNameKey(pick.title))).length;

  const typeLabel = (type: CinemaDrawType) => (type === 'Film' ? tx('Film', 'Movie') : tx('Dizi', 'Series'));
  const lengthLabel = (filter: FilmLengthFilter) => (filter === 'Kısa Film' ? tx('Kısa', 'Short') : filter === 'Uzun Film' ? tx('Uzun', 'Long') : tx('Her süre', 'Any length'));

  const chip = (key: string, label: string, count: number, active: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && styles.pressed]}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
      <Text style={styles.chipCount} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{count}</Text>
    </Pressable>
  );

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Sinemadan aktar', 'Import from cinema')}</Text>
          <Text style={styles.hint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            {tx('"İzleyeceğim" listenden, yalnızca başlıklarıyla eklenir. Sinema listen değişmez.', 'From your watchlist, title only. Your cinema list is not changed.')}
          </Text>
          {items.length === 0 ? (
            <Text style={styles.hint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Sinema listende "İzleyeceğim" kaydı yok.', 'No watchlist items in your cinema list.')}</Text>
          ) : (
            <>
              <View style={styles.chipRow}>
                {(['Film', 'Dizi'] as CinemaDrawType[]).map((type) => chip(type, typeLabel(type), typeCounts[type], typeFilter === type, () => { setTypeFilter(type); setGenreFilter('Tümü'); setLengthFilter('Tümü'); }))}
              </View>
              {typeFilter === 'Film' ? (
                <View style={styles.chipRow}>
                  {(['Tümü', 'Kısa Film', 'Uzun Film'] as FilmLengthFilter[]).map((filter) => chip(filter, lengthLabel(filter), lengthCounts[filter], lengthFilter === filter, () => setLengthFilter(filter)))}
                </View>
              ) : null}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipScroll} style={styles.chipScrollView}>
                {Object.keys(genreCounts).map((genre) => chip(genre, genre === 'Tümü' ? tx('Tümü', 'All') : genre, genreCounts[genre] || 0, genreFilter === genre, () => setGenreFilter(genre)))}
              </ScrollView>
              <Text style={styles.hint} numberOfLines={3} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                {pool.length === 0
                  ? tx('Bu filtrede kayıt yok.', 'No items for this filter.')
                  : `${pool.length} ${tx('kayıt', 'items')}: ${picks.slice(0, 4).map((pick) => pick.title).join(', ')}${pool.length > 4 ? ` +${pool.length - 4}` : ''}`}
              </Text>
            </>
          )}
          <AppButton
            title={newCount > 0 ? tx(`${newCount} başlığı ekle`, `Add ${newCount} titles`) : tx('Yeni başlık yok', 'Nothing new')}
            onPress={() => onImport(picks)}
            disabled={newCount === 0}
          />
          <View style={styles.actions}>
            <AppButton title={tx('Kapat', 'Close')} variant="secondary" onPress={onClose} style={styles.flex1} />
            {hasEntries && picks.length > 0 ? (
              <AppButton
                title={tx('Listeyi bunlarla değiştir', 'Replace the list')}
                variant="secondary"
                onPress={() => onReplace(picks)}
                style={styles.flex1}
              />
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: ckColors.backdrop, justifyContent: 'center', padding: 16 },
  card: { backgroundColor: ckColors.surfaceRaised, borderRadius: 20, borderWidth: 1, borderColor: ckColors.border, padding: 16, gap: 12 },
  title: { color: ckColors.textPrimary, fontSize: 19, fontFamily: uiFonts.bold },
  hint: { color: ckColors.textMuted, fontSize: 13, lineHeight: 18 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chipScrollView: { flexGrow: 0 },
  chipScroll: { gap: 8, paddingRight: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: ckColors.chipBorder, backgroundColor: ckColors.chip },
  chipActive: { backgroundColor: ckColors.chipActive, borderColor: ckColors.chipActiveBorder },
  chipText: { color: ckColors.chipText, fontSize: 13, fontFamily: uiFonts.bold },
  chipTextActive: { color: ckColors.chipActiveText },
  chipCount: { color: ckColors.textMuted, fontSize: 12, fontFamily: uiFonts.bold },
  actions: { flexDirection: 'row', gap: 10 },
  flex1: { flex: 1, borderRadius: uiRadius.lg },
  pressed: { opacity: 0.7 },
});
