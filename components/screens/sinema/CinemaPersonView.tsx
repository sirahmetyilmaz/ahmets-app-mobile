import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { useLanguage } from '@/context/LanguageContext';

import {
  CinemaServiceError,
  fetchTmdbPerson,
  formatCinemaRating,
  isDisplayableCover,
  matchPersonCredits,
  statusEnglish,
  type CinemaItem,
  type CinemaPersonCredit,
  type CinemaPersonCredits,
  type CinemaPersonRole,
} from './cinemaModel';
import { SText, StatusPill } from './SinemaUi';
import { sinemaColors, styles } from './sinemaStyles';

/** How many "other works" are shown (actors can have hundreds of credits). */
const OTHER_WORKS_LIMIT = 30;

export type CinemaPersonTarget = { id: number; name: string; role: CinemaPersonRole };

type LoadState =
  | { phase: 'loading' }
  | { phase: 'ready'; data: CinemaPersonCredits }
  | { phase: 'error'; message: string };

/**
 * A director's / actor's works: the ones in the user's list first (with their status and rating),
 * then — collapsed — the other known works with a one-tap "+ İzleyeceğim". Read-only until a tap.
 */
export function CinemaPersonView({ target, items, onOpenItem, onQuickAdd }: {
  target: CinemaPersonTarget;
  items: CinemaItem[];
  onOpenItem: (item: CinemaItem) => void;
  onQuickAdd: (credit: CinemaPersonCredit) => void;
}) {
  const { tx } = useLanguage();
  const [state, setState] = useState<LoadState>({ phase: 'loading' });
  const [othersOpen, setOthersOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setState({ phase: 'loading' });
    setOthersOpen(false);
    fetchTmdbPerson(target.id, target.role, tx)
      .then((data) => { if (alive) setState({ phase: 'ready', data }); })
      .catch((error: unknown) => {
        if (alive) setState({ phase: 'error', message: error instanceof CinemaServiceError ? error.message : tx('Filmografi alınamadı.', 'Could not load the filmography.') });
      });
    return () => {
      alive = false;
    };
    // tx is re-created on language change only; the request depends on the person.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.id, target.role]);

  const matched = useMemo(
    () => (state.phase === 'ready' ? matchPersonCredits(state.data.credits, items) : { inList: [], others: [] }),
    [items, state],
  );

  if (state.phase === 'loading') {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <ActivityIndicator size="small" color={sinemaColors.accent} />
        <SText style={styles.muted}>{tx(`${target.name} için filmografi yükleniyor…`, `Loading filmography for ${target.name}…`)}</SText>
      </View>
    );
  }
  if (state.phase === 'error') {
    return (
      <View style={styles.errorBox}>
        <SText style={styles.errorText}>{state.message}</SText>
      </View>
    );
  }

  const { person } = state.data;
  const roleLabel = target.role === 'director' ? tx('Yönetmen / yaratıcı', 'Director / creator') : tx('Oyuncu', 'Actor');
  const others = matched.others.slice(0, OTHER_WORKS_LIMIT);
  const typeLabel = (credit: CinemaPersonCredit) => (credit.tmdbType === 'tv' ? tx('Dizi', 'Series') : tx('Film', 'Movie'));
  const poster = (url?: string) => (isDisplayableCover(url)
    ? <ExpoImage source={{ uri: url }} style={styles.resultPoster} contentFit="cover" />
    : <View style={[styles.resultPoster, styles.posterFallback]} />);

  return (
    <View style={{ gap: 12 }}>
      <View style={styles.castRow}>
        {person.profileUrl ? <ExpoImage source={{ uri: person.profileUrl }} style={styles.personPhoto} contentFit="cover" /> : <View style={styles.personPhoto} />}
        <View style={styles.flex1}>
          <SText style={styles.sectionTitle}>{person.name || target.name}</SText>
          <SText style={styles.muted}>{roleLabel} · {state.data.credits.length} {tx('iş', 'works')}</SText>
        </View>
      </View>

      <View style={styles.detailsSection}>
        <View style={styles.sectionHeaderRow}>
          <SText style={styles.sectionTitle}>{tx('Listende', 'In your list')}</SText>
          <View style={styles.badge}><SText style={styles.badgeText}>{matched.inList.length}</SText></View>
        </View>
        {matched.inList.length === 0 ? (
          <SText style={styles.muted}>{tx('Listende bu kişinin bir işi yok.', 'None of this person’s works are in your list.')}</SText>
        ) : matched.inList.map(({ credit, item }) => (
          <Pressable
            key={item.id}
            style={({ pressed }) => [styles.resultRow, pressed ? styles.pressed : null]}
            onPress={() => onOpenItem(item)}
            accessibilityRole="button"
            accessibilityLabel={`${item.title}: ${tx('Ayrıntıları aç', 'Open details')}`}
          >
            {poster(item.coverUrl || credit.posterUrl)}
            <View style={styles.flex1}>
              <SText style={styles.resultTitle} numberOfLines={2}>{item.title}</SText>
              <SText style={styles.resultMeta} numberOfLines={2}>{[credit.year, typeLabel(credit), credit.roles[0]].filter(Boolean).join(' · ')}</SText>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              {typeof item.personalRating === 'number' ? <View style={styles.badge}><SText style={styles.badgeText}>★ {formatCinemaRating(item.personalRating)}</SText></View> : null}
              <StatusPill status={item.status} label={tx(item.status, statusEnglish(item.status))} />
            </View>
          </Pressable>
        ))}
      </View>

      {others.length > 0 ? (
        <View style={styles.detailsSection}>
          <Pressable
            style={({ pressed }) => [styles.sectionHeaderRow, pressed ? styles.pressed : null]}
            onPress={() => setOthersOpen((open) => !open)}
            accessibilityRole="button"
            accessibilityState={{ expanded: othersOpen }}
          >
            <SText style={styles.sectionTitle}>{tx('Diğer işleri', 'Other works')}</SText>
            <View style={styles.badge}><SText style={styles.badgeText}>{matched.others.length > OTHER_WORKS_LIMIT ? `${OTHER_WORKS_LIMIT}+` : matched.others.length}</SText></View>
            <View style={styles.flex1} />
            <SText style={styles.link}>{othersOpen ? '▾' : '▸'}</SText>
          </Pressable>
          {othersOpen ? others.map((credit) => (
            <View key={`${credit.tmdbType}-${credit.tmdbId}`} style={styles.resultRow}>
              {poster(credit.posterUrl)}
              <View style={styles.flex1}>
                <SText style={styles.resultTitle} numberOfLines={2}>{credit.title}</SText>
                <SText style={styles.resultMeta} numberOfLines={2}>
                  {[credit.year, typeLabel(credit), credit.roles[0], typeof credit.voteAverage === 'number' && credit.voteAverage > 0 ? `TMDb ${credit.voteAverage.toFixed(1)}` : ''].filter(Boolean).join(' · ')}
                </SText>
              </View>
              <AppButton title={tx('+ İzleyeceğim', '+ Watchlist')} size="sm" variant="secondary" onPress={() => onQuickAdd(credit)} />
            </View>
          )) : null}
        </View>
      ) : null}
    </View>
  );
}
