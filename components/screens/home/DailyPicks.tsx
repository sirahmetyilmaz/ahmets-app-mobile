import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { styles } from '@/components/screens/home/HomeScreenStyles';
import { HText } from '@/components/screens/home/HomeText';
import { homeColors } from '@/components/screens/home/homeTheme';
import {
  KITAPLIK_BOOKS_KEY,
  SINEMA_LIST_KEY,
  getBookCandidates,
  getMovieCandidates,
  getWeekStartDateKey,
  pickDailyStableItem,
  type DailyPickCandidate,
  type HomePickOffset,
} from '@/components/screens/home/HomeScreenModel';
import { AppCard } from '@/components/ui/AppCard';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { getStorageItem } from '@/utils/storage';

type TranslateFn = (tr: string, en: string) => string;
export type DailyPickKind = 'movie' | 'book';

type Props = {
  todayDateKey: string;
  active: boolean;
  reloadTick: number;
  offsets: { movie?: HomePickOffset; book?: HomePickOffset } | undefined;
  tx: TranslateFn;
  onReroll: (kind: DailyPickKind, seed: string, nextOffset: number) => void;
  onOpen: (kind: DailyPickKind) => void;
};

const PickRow = ({
  kind,
  label,
  item,
  emptyText,
  canReroll,
  tx,
  onReroll,
  onOpen,
}: {
  kind: DailyPickKind;
  label: string;
  item: DailyPickCandidate | null;
  emptyText: string;
  canReroll: boolean;
  tx: TranslateFn;
  onReroll: () => void;
  onOpen: (kind: DailyPickKind) => void;
}) => (
  <View style={styles.pickRow}>
    <Pressable
      style={({ pressed }) => [styles.pickMain, pressed ? styles.pressed : null]}
      onPress={() => onOpen(kind)}
      accessibilityRole="button"
      accessibilityLabel={item ? `${label}: ${item.title}` : label}
    >
      <View style={styles.pickIcon}>
        <Ionicons name={kind === 'movie' ? 'film-outline' : 'book-outline'} size={20} color={homeColors.accent} />
      </View>
      <View style={styles.flex1}>
        <HText style={styles.pickLabel}>{label}</HText>
        <HText style={styles.pickTitle} numberOfLines={2}>{item ? item.title : emptyText}</HText>
        {item?.subtitle ? <HText style={styles.mutedText} numberOfLines={1}>{item.subtitle}</HText> : null}
      </View>
    </Pressable>
    {canReroll ? (
      <AppIconButton
        onPress={onReroll}
        accessibilityLabel={tx('Başka öneri', 'Another suggestion')}
        icon={<Ionicons name="shuffle" size={20} color={homeColors.accent} />}
      />
    ) : null}
  </View>
);

function DailyPicksComponent({ todayDateKey, active, reloadTick, offsets, tx, onReroll, onOpen }: Props) {
  const [movies, setMovies] = useState<DailyPickCandidate[]>([]);
  const [books, setBooks] = useState<DailyPickCandidate[]>([]);
  const [localTick, setLocalTick] = useState(0);
  useCloudDataReload([SINEMA_LIST_KEY, KITAPLIK_BOOKS_KEY], () => setLocalTick((value) => value + 1));

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const [rawMovies, rawBooks] = await Promise.all([getStorageItem(SINEMA_LIST_KEY), getStorageItem(KITAPLIK_BOOKS_KEY)]);
        if (cancelled) return;
        setMovies(getMovieCandidates(rawMovies));
        setBooks(getBookCandidates(rawBooks));
      } catch (error) {
        console.warn('Günün önerileri yüklenemedi:', error);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [active, reloadTick, localTick]);

  const weekKey = useMemo(() => getWeekStartDateKey(new Date(`${todayDateKey}T12:00:00`)), [todayDateKey]);
  // Offsets only apply to the day/week they were rolled on, so offset 0 matches the web app's pick.
  const movieOffset = offsets?.movie?.seed === todayDateKey ? offsets.movie.offset : 0;
  const bookOffset = offsets?.book?.seed === weekKey ? offsets.book.offset : 0;
  const movie = useMemo(() => pickDailyStableItem(movies, `${todayDateKey}-movie-${movieOffset}`), [movieOffset, movies, todayDateKey]);
  const book = useMemo(() => pickDailyStableItem(books, `${weekKey}-book-${bookOffset}`), [bookOffset, books, weekKey]);

  return (
    <AppCard style={styles.card}>
      <HText style={styles.sectionTitle} accessibilityRole="header">{tx('Günün Önerileri', 'Picks of the Day')}</HText>
      <PickRow
        kind="movie"
        label={tx('Bugünün filmi', "Today's film")}
        item={movie}
        emptyText={tx('İzleyeceğim listende film yok.', 'No films in your watchlist.')}
        canReroll={movies.length > 1}
        tx={tx}
        onReroll={() => onReroll('movie', todayDateKey, movieOffset + 1)}
        onOpen={onOpen}
      />
      <PickRow
        kind="book"
        label={tx('Haftanın kitabı', 'Book of the week')}
        item={book}
        emptyText={tx('Okuyacağım listende kitap yok.', 'No books in your reading list.')}
        canReroll={books.length > 1}
        tx={tx}
        onReroll={() => onReroll('book', weekKey, bookOffset + 1)}
        onOpen={onOpen}
      />
    </AppCard>
  );
}

export const DailyPicks = React.memo(DailyPicksComponent);
