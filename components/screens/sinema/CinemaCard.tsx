import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React from 'react';
import { Pressable, View } from 'react-native';

import { useLanguage } from '@/context/LanguageContext';

import { formatCinemaDate, formatCinemaRating, isDisplayableCover, statusEnglish, translateGenreText, type CinemaItem } from './cinemaModel';
import { SText, StatusPill } from './SinemaUi';
import { sinemaColors, styles } from './sinemaStyles';

export type CinemaCardHandlers = {
  onOpen: (id: string) => void;
  onMenu: (id: string) => void;
  onCycleStatus: (id: string) => void;
};

function Poster({ item, style }: { item: CinemaItem; style: object }) {
  if (isDisplayableCover(item.coverUrl)) {
    return <ExpoImage source={{ uri: item.coverUrl }} style={style} contentFit="cover" transition={0} cachePolicy="memory-disk" accessibilityIgnoresInvertColors />;
  }
  return (
    <View style={[style, styles.posterFallback]}>
      <Ionicons name={item.category === 'Dizi' ? 'tv-outline' : 'film-outline'} size={22} color={sinemaColors.textMuted} />
    </View>
  );
}

function CinemaCardBase({ item, view, handlers }: { item: CinemaItem; view: 'list' | 'grid'; handlers: CinemaCardHandlers }) {
  const { tx, language } = useLanguage();
  const rating = formatCinemaRating(item.personalRating);
  const statusLabel = tx(item.status, statusEnglish(item.status));
  const categoryLabel = tx(item.category, item.category === 'Film' ? 'Movie' : 'Series');
  const meta = [item.year, categoryLabel, item.duration].filter(Boolean).join(' · ');

  if (view === 'grid') {
    return (
      <Pressable
        style={({ pressed }) => [styles.tile, pressed ? styles.pressed : null]}
        onPress={() => handlers.onOpen(item.id)}
        onLongPress={() => handlers.onMenu(item.id)}
        delayLongPress={350}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}, ${statusLabel}`}
        accessibilityHint={tx('Detay için dokun, işlemler için basılı tut', 'Tap for details, long-press for actions')}
      >
        <View>
          <Poster item={item} style={styles.tilePoster} />
          {rating ? <View style={[styles.tileOverlayBadge, { left: 6 }]}><SText style={styles.ratingText}>★ {rating}</SText></View> : null}
          {item.isFavorite ? <View style={[styles.tileOverlayBadge, { right: 6 }]}><Ionicons name="heart" size={12} color={sinemaColors.favorite} /></View> : null}
        </View>
        <View style={styles.tileBody}>
          <SText style={styles.tileTitle} numberOfLines={2}>{item.title}</SText>
          <SText style={styles.cardDim} numberOfLines={1}>{meta || categoryLabel}</SText>
          <View style={styles.tileFoot}>
            <StatusPill status={item.status} label={statusLabel} onPress={() => handlers.onCycleStatus(item.id)} />
            <Pressable onPress={() => handlers.onMenu(item.id)} hitSlop={8} style={styles.cardMenuButton} accessibilityRole="button" accessibilityLabel={tx('İşlemler', 'Actions')}>
              <Ionicons name="ellipsis-horizontal" size={18} color={sinemaColors.textSecondary} />
            </Pressable>
          </View>
        </View>
      </Pressable>
    );
  }

  const dates = [
    item.startedAt ? `${tx('Başladı', 'Started')} ${formatCinemaDate(item.startedAt)}` : '',
    item.finishedAt ? `${tx('Bitti', 'Finished')} ${formatCinemaDate(item.finishedAt)}` : '',
  ].filter(Boolean).join(' · ');
  const genreText = translateGenreText(item.genre, language);

  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
      onPress={() => handlers.onOpen(item.id)}
      onLongPress={() => handlers.onMenu(item.id)}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${meta}, ${statusLabel}`}
      accessibilityHint={tx('Detay için dokun, işlemler için basılı tut', 'Tap for details, long-press for actions')}
    >
      <Poster item={item} style={styles.poster} />
      <View style={styles.cardBody}>
        <View style={styles.cardTitleRow}>
          <SText style={styles.cardTitle} numberOfLines={2}>{item.title}</SText>
          {item.isFavorite ? <Ionicons name="heart" size={14} color={sinemaColors.favorite} accessibilityLabel={tx('Favori', 'Favorite')} /> : null}
        </View>
        {meta ? <SText style={styles.cardMeta} numberOfLines={1}>{meta}</SText> : null}
        {genreText ? <SText style={styles.cardDim} numberOfLines={1}>{genreText}</SText> : null}
        <View style={styles.badgeRow}>
          <StatusPill status={item.status} label={statusLabel} onPress={() => handlers.onCycleStatus(item.id)} />
          {rating ? <View style={styles.badge}><SText style={styles.ratingText}>★ {rating}</SText></View> : null}
          {item.imdbRating ? <View style={styles.badge}><SText style={styles.badgeText}>IMDb {item.imdbRating}</SText></View> : null}
          {item.wouldRevisit ? <View style={styles.badge}><SText style={styles.badgeText}>{tx('Tekrar izlerim', 'Rewatch')}</SText></View> : null}
        </View>
        {dates ? <SText style={styles.cardDim}>{dates}</SText> : null}
        {item.note ? <SText style={styles.notePreview} numberOfLines={2}>{item.note}</SText> : null}
      </View>
      <Pressable onPress={() => handlers.onMenu(item.id)} hitSlop={8} style={styles.cardMenuButton} accessibilityRole="button" accessibilityLabel={tx('İşlemler', 'Actions')}>
        <Ionicons name="ellipsis-horizontal" size={20} color={sinemaColors.textSecondary} />
      </Pressable>
    </Pressable>
  );
}

export const CinemaCard = React.memo(CinemaCardBase);

