import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppInput } from '@/components/ui/AppInput';
import { useLanguage } from '@/context/LanguageContext';

import {
  CINEMA_PROGRESS_MAX_EPISODE,
  CINEMA_PROGRESS_MAX_SEASON,
  CinemaServiceError,
  fetchTmdbDetails,
  formatCinemaDate,
  formatCinemaProgress,
  formatCinemaRating,
  formatTmdbLength,
  isDisplayableCover,
  advanceEpisodeProgress,
  hasNextCinemaSeason,
  knownSeasonEpisodes,
  nextSeasonProgress,
  seasonEpisodesFromDetails,
  normalizeCinemaRating,
  normalizeDurationByCategory,
  normalizeProgressNumber,
  readCinemaProgress,
  searchTmdb,
  statusEnglish,
  translateGenreText,
  type CinemaItem,
  type CinemaPersonCredit,
  type CinemaPersonRole,
  type CinemaProgress,
  type CinemaProvider,
  type CinemaTmdbDetails,
  type TmdbSearchResult,
} from './cinemaModel';
import { CinemaPersonView, type CinemaPersonTarget } from './CinemaPersonView';
import { CinemaSheet, FieldLabel, SText, StatusPill } from './SinemaUi';
import { sinemaColors, styles } from './sinemaStyles';

const NOTE_AUTOSAVE_DELAY_MS = 1200;

/** Only https links from TMDb data are opened (no other URL schemes / deep links). */
const safeHttpsUrl = (value?: string) => (typeof value === 'string' && /^https:\/\//i.test(value.trim()) ? value.trim() : undefined);

type DetailsState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'ready'; details: CinemaTmdbDetails }
  | { phase: 'error'; message: string; kind?: CinemaServiceError['kind'] };

function ProviderGroup({ label, providers }: { label: string; providers: CinemaProvider[] }) {
  if (!providers.length) return null;
  return (
    <View style={{ gap: 6 }}>
      <SText style={styles.inputLabel}>{label}</SText>
      <View style={styles.chipWrapRow}>
        {providers.map((provider) => (
          <View key={provider.name} style={styles.providerChip}>
            {provider.logoUrl ? <ExpoImage source={{ uri: provider.logoUrl }} style={styles.providerLogo} contentFit="cover" /> : <View style={styles.providerLogo} />}
            <SText style={styles.badgeText}>{provider.name}</SText>
          </View>
        ))}
      </View>
    </View>
  );
}

export function CinemaDetailsSheet({ item, allItems, onClose, onPatch, onEdit, onCycleStatus, onSetProgress, onOpenItem, onQuickAdd }: {
  item: CinemaItem | null;
  /** The whole list (the person view shows which of their works are already in it). */
  allItems: CinemaItem[];
  /** Opens another list item's details (from the person view). */
  onOpenItem: (item: CinemaItem) => void;
  /** One-tap "+ İzleyeceğim" of a person's other work. */
  onQuickAdd: (credit: CinemaPersonCredit) => void;
  onClose: () => void;
  onPatch: (id: string, patch: Partial<CinemaItem>, message?: string) => void;
  onEdit: (item: CinemaItem) => void;
  onCycleStatus: (id: string) => void;
  /** Series episode progress (undefined clears it). */
  onSetProgress: (id: string, progress: CinemaProgress | undefined, message?: string) => void;
}) {
  const { tx, language } = useLanguage();
  const [state, setState] = useState<DetailsState>({ phase: 'idle' });
  const [seasonDraft, setSeasonDraft] = useState('');
  const [episodeDraft, setEpisodeDraft] = useState('');
  const [progressError, setProgressError] = useState('');
  const storedProgress = item && item.category === 'Dizi' ? readCinemaProgress(item) : undefined;
  const storedProgressKey = storedProgress ? `${storedProgress.season}|${storedProgress.episode}` : '';
  const progressItemId = item?.id;

  // The drafts follow the stored progress (quick buttons, another device, opening another item).
  useEffect(() => {
    const [season, episode] = storedProgressKey ? storedProgressKey.split('|') : ['', ''];
    setSeasonDraft(season);
    setEpisodeDraft(episode);
    setProgressError('');
  }, [progressItemId, storedProgressKey]);
  const [person, setPerson] = useState<CinemaPersonTarget | null>(null);
  const [ratingDraft, setRatingDraft] = useState('');
  const ratingDraftRef = useRef(ratingDraft);
  ratingDraftRef.current = ratingDraft;
  const [ratingError, setRatingError] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [matchOpen, setMatchOpen] = useState(false);
  const [matchQuery, setMatchQuery] = useState('');
  const [match, setMatch] = useState<{ loading: boolean; message: string; results: TmdbSearchResult[] }>({ loading: false, message: '', results: [] });
  const requestRef = useRef(0);
  const loadedRef = useRef<CinemaTmdbDetails | null>(null);
  const itemRef = useRef(item);
  itemRef.current = item;
  const onPatchRef = useRef(onPatch);
  onPatchRef.current = onPatch;
  const noteDraftRef = useRef('');
  const noteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const txRef = useRef(tx);
  txRef.current = tx;
  const itemId = item?.id;
  const tmdbKey = item ? `${item.tmdbId || ''}|${item.tmdbType || ''}|${item.imdbId || ''}` : '';

  // The note draft belongs to one item (noteOwnerRef); it is committed to that item only.
  const noteOwnerRef = useRef<string | null>(null);
  const noteBaseRef = useRef('');
  const commitNote = () => {
    if (noteTimerRef.current) {
      clearTimeout(noteTimerRef.current);
      noteTimerRef.current = null;
    }
    const owner = noteOwnerRef.current;
    if (!owner) return;
    if (noteDraftRef.current.trim() !== noteBaseRef.current.trim()) {
      noteBaseRef.current = noteDraftRef.current;
      onPatchRef.current(owner, { note: noteDraftRef.current });
    }
  };
  const commitNoteRef = useRef(commitNote);
  commitNoteRef.current = commitNote;

  // The rating text the draft started from: an untouched draft never overwrites a newer rating
  // (e.g. one changed on another device while this sheet is open), and it follows such a change.
  const ratingBaseRef = useRef('');
  const storedRatingText = typeof item?.personalRating === 'number' ? String(item.personalRating) : '';
  useEffect(() => {
    if (storedRatingText === ratingBaseRef.current) return;
    const untouched = ratingDraftRef.current.trim() === ratingBaseRef.current.trim();
    ratingBaseRef.current = storedRatingText;
    if (untouched) {
      setRatingDraft(storedRatingText);
      setRatingError('');
    }
  }, [storedRatingText]);

  useEffect(() => {
    if (!itemId) return;
    const current = itemRef.current;
    const ratingText = typeof current?.personalRating === 'number' ? String(current.personalRating) : '';
    ratingBaseRef.current = ratingText;
    setRatingDraft(ratingText);
    setRatingError('');
    setNoteDraft(current?.note || '');
    noteDraftRef.current = current?.note || '';
    noteBaseRef.current = current?.note || '';
    noteOwnerRef.current = itemId;
    setPerson(null);
    setMatchOpen(false);
    setMatchQuery(current?.title || '');
    setMatch({ loading: false, message: '', results: [] });
    return () => commitNoteRef.current();
  }, [itemId]);

  useEffect(() => {
    const current = itemRef.current;
    if (!current) return;
    const loaded = loadedRef.current;
    if (loaded && loaded.tmdbId === current.tmdbId && loaded.tmdbType === current.tmdbType) return;
    loadedRef.current = null;
    const requestId = ++requestRef.current;
    const canLoad = Boolean((current.tmdbId && current.tmdbType) || (current.imdbId && /^tt\d{5,12}$/.test(current.imdbId)));
    if (!canLoad) {
      setState({ phase: 'idle' });
      return;
    }
    setState({ phase: 'loading' });
    fetchTmdbDetails({ tmdbId: current.tmdbId, tmdbType: current.tmdbType, imdbId: current.imdbId }, txRef.current)
      .then((details) => {
        if (requestId !== requestRef.current) return;
        loadedRef.current = details;
        setState({ phase: 'ready', details });
        const latest = itemRef.current;
        if (latest && (latest.tmdbId !== details.tmdbId || latest.tmdbType !== details.tmdbType || (!latest.imdbId && details.imdbId))) {
          onPatchRef.current(latest.id, { tmdbId: details.tmdbId, tmdbType: details.tmdbType, ...(latest.imdbId ? {} : details.imdbId ? { imdbId: details.imdbId } : {}) });
        }
      })
      .catch((error: unknown) => {
        if (requestId !== requestRef.current) return;
        setState({
          phase: 'error',
          message: error instanceof CinemaServiceError ? error.message : txRef.current('Ayrıntılar alınamadı.', 'Could not load details.'),
          kind: error instanceof CinemaServiceError ? error.kind : undefined,
        });
      });
  }, [itemId, tmdbKey]);

  const close = () => {
    commitNote();
    requestRef.current += 1;
    onClose();
  };

  if (!item) return <CinemaSheet visible={false} title="" onClose={onClose}>{null}</CinemaSheet>;

  const commitRating = () => {
    const text = ratingDraft.trim();
    const current = typeof item.personalRating === 'number' ? String(item.personalRating) : '';
    // Untouched since it was loaded (or already equal): never revert a newer stored rating.
    if (text === current || text === ratingBaseRef.current.trim()) {
      setRatingError('');
      return;
    }
    const value = text ? normalizeCinemaRating(text) : undefined;
    if (text && value === undefined) {
      setRatingError(tx('Puan 0 ile 10 arasında olmalı.', 'Rating must be between 0 and 10.'));
      return;
    }
    setRatingError('');
    ratingBaseRef.current = text;
    onPatch(item.id, { personalRating: value }, value === undefined ? tx('Puan kaldırıldı.', 'Rating removed.') : tx('Puan kaydedildi.', 'Rating saved.'));
  };

  const runMatchSearch = async () => {
    const query = matchQuery.trim();
    if (query.length < 2) {
      setMatch({ loading: false, message: tx('En az 2 karakter yaz.', 'Type at least 2 characters.'), results: [] });
      return;
    }
    setMatch({ loading: true, message: '', results: [] });
    try {
      const results = await searchTmdb(query, item.category, tx);
      setMatch({ loading: false, message: results.length ? '' : tx('TMDb’de sonuç bulunamadı.', 'No TMDb results.'), results });
    } catch (error) {
      setMatch({ loading: false, message: error instanceof CinemaServiceError ? error.message : tx('Arama yapılamadı.', 'Search failed.'), results: [] });
    }
  };

  const details = state.phase === 'ready' ? state.details : null;
  const poster = isDisplayableCover(item.coverUrl) ? item.coverUrl : details?.posterUrl;
  const missingFill: Partial<CinemaItem> = {};
  if (details) {
    if (!isDisplayableCover(item.coverUrl) && details.posterUrl) missingFill.coverUrl = details.posterUrl;
    if (!item.year && details.year) missingFill.year = details.year;
    if (!item.duration) {
      const length = details.tmdbType === 'movie'
        ? (details.runtime ? normalizeDurationByCategory(String(details.runtime), 'Film') : undefined)
        : (details.seasons ? `${details.seasons} sezon` : undefined);
      if (length) missingFill.duration = length;
    }
  }
  const missingKeys = Object.keys(missingFill);
  const meta = [item.year, tx(item.category, item.category === 'Film' ? 'Movie' : 'Series'), item.duration].filter(Boolean).join(' · ');
  const dates = [
    item.startedAt ? `${tx('Başladı', 'Started')}: ${formatCinemaDate(item.startedAt)}` : '',
    item.finishedAt ? `${tx('Bitti', 'Finished')}: ${formatCinemaDate(item.finishedAt)}` : '',
  ].filter(Boolean).join(' · ');
  const showMatchToggle = Boolean(details || item.tmdbId || (state.phase === 'error' && state.kind !== 'not-deployed'));
  const providerLink = safeHttpsUrl(details?.providers.link);

  const tvTotals = (): Partial<CinemaProgress> => {
    if (!details || details.tmdbType !== 'tv') return {};
    const totalSeasons = normalizeProgressNumber(details.seasons, CINEMA_PROGRESS_MAX_SEASON);
    const totalEpisodes = normalizeProgressNumber(details.episodes, CINEMA_PROGRESS_MAX_EPISODE);
    const seasonEpisodes = seasonEpisodesFromDetails(details);
    return { ...(totalSeasons ? { totalSeasons } : {}), ...(totalEpisodes ? { totalEpisodes } : {}), ...(seasonEpisodes ? { seasonEpisodes } : {}) };
  };
  const effectiveProgress = (): CinemaProgress | undefined => (storedProgress ? { ...storedProgress, ...tvTotals() } : undefined);
  const episodeLetter = tx('B', 'E');
  const saveProgress = (next: CinemaProgress | null, message: string) => {
    if (!next) {
      setProgressError(tx('Bu değer üst sınırı aşıyor.', 'This value is over the limit.'));
      return;
    }
    setProgressError('');
    onSetProgress(item.id, { ...next, ...tvTotals() }, message);
  };
  const commitProgressDraft = () => {
    const season = normalizeProgressNumber(seasonDraft, CINEMA_PROGRESS_MAX_SEASON);
    const episode = normalizeProgressNumber(episodeDraft, CINEMA_PROGRESS_MAX_EPISODE);
    if (!season || !episode) {
      setProgressError(tx(
        `Sezon 1–${CINEMA_PROGRESS_MAX_SEASON}, bölüm 1–${CINEMA_PROGRESS_MAX_EPISODE} arasında tam sayı olmalı.`,
        `Season must be 1–${CINEMA_PROGRESS_MAX_SEASON} and episode 1–${CINEMA_PROGRESS_MAX_EPISODE} (whole numbers).`,
      ));
      return;
    }
    const known = knownSeasonEpisodes({ season, episode, ...tvTotals() }, season) ?? knownSeasonEpisodes(storedProgress, season);
    if (known && episode > known) {
      setProgressError(tx(`${season}. sezon ${known} bölüm.`, `Season ${season} has ${known} episodes.`));
      return;
    }
    if (storedProgress && storedProgress.season === season && storedProgress.episode === episode) {
      setProgressError('');
      return;
    }
    const label = formatCinemaProgress({ season, episode }, episodeLetter);
    saveProgress({ season, episode }, tx(`İlerleme kaydedildi: ${label}.`, `Progress saved: ${label}.`));
  };
  const totalsForHint = { ...storedProgress, ...tvTotals() };
  const totalsHint = [
    totalsForHint.totalSeasons ? tx(`${totalsForHint.totalSeasons} sezon`, `${totalsForHint.totalSeasons} seasons`) : '',
    totalsForHint.totalEpisodes ? tx(`${totalsForHint.totalEpisodes} bölüm`, `${totalsForHint.totalEpisodes} episodes`) : '',
  ].filter(Boolean).join(' · ');

  if (person) {
    return (
      <CinemaSheet
        visible
        title={person.name}
        onClose={close}
        footer={(
          <>
            <AppButton title={`‹ ${item.title}`} variant="secondary" onPress={() => setPerson(null)} style={styles.flex1} />
            <AppButton title={tx('Kapat', 'Close')} onPress={close} style={styles.flex1} />
          </>
        )}
      >
        <CinemaPersonView
          target={person}
          items={allItems}
          onOpenItem={(next) => {
            if (next.id === item.id) setPerson(null);
            else onOpenItem(next);
          }}
          onQuickAdd={onQuickAdd}
        />
      </CinemaSheet>
    );
  }

  const personLink = (entry: { id?: number; name: string }, role: CinemaPersonRole, children: React.ReactNode, style: StyleProp<ViewStyle>) => (
    entry.id ? (
      <Pressable
        onPress={() => setPerson({ id: entry.id as number, name: entry.name, role })}
        style={({ pressed }) => [style, pressed ? styles.pressed : null]}
        accessibilityRole="button"
        accessibilityLabel={entry.name}
        accessibilityHint={tx('Listendeki ve diğer işlerini göster', 'Show works in your list and others')}
      >
        {children}
      </Pressable>
    ) : <View style={style}>{children}</View>
  );

  return (
    <CinemaSheet
      visible
      title={item.title}
      onClose={close}
      footer={(
        <>
          <AppButton title={tx('Kapat', 'Close')} variant="secondary" onPress={close} style={styles.flex1} />
          <AppButton title={tx('Düzenle', 'Edit')} onPress={() => { commitNote(); onEdit(item); }} style={styles.flex1} />
        </>
      )}
    >
      <View style={styles.detailsHead}>
        {poster ? <ExpoImage source={{ uri: poster }} style={styles.detailsPoster} contentFit="cover" /> : <View style={[styles.detailsPoster, styles.posterFallback]}><Ionicons name={item.category === 'Dizi' ? 'tv-outline' : 'film-outline'} size={28} color={sinemaColors.textMuted} /></View>}
        <View style={[styles.flex1, { gap: 4 }]}>
          {details?.originalTitle && details.originalTitle !== item.title ? <SText style={styles.cardDim}>{details.originalTitle}</SText> : null}
          {meta ? <SText style={styles.cardMeta}>{meta}</SText> : null}
          {item.genre ? <SText style={styles.cardDim}>{translateGenreText(item.genre, language)}</SText> : null}
          <View style={styles.badgeRow}>
            <StatusPill status={item.status} label={tx(item.status, statusEnglish(item.status))} onPress={() => onCycleStatus(item.id)} />
            {item.imdbRating ? <View style={styles.badge}><SText style={styles.badgeText}>IMDb {item.imdbRating}</SText></View> : null}
            {typeof details?.voteAverage === 'number' && details.voteAverage > 0 ? <View style={styles.badge}><SText style={styles.badgeText}>TMDb {details.voteAverage.toFixed(1)}</SText></View> : null}
            {item.isFavorite ? <View style={styles.badge}><SText style={styles.badgeText}>♥ {tx('Favori', 'Favorite')}</SText></View> : null}
            {item.wouldRevisit ? <View style={styles.badge}><SText style={styles.badgeText}>{tx('Tekrar izlerim', 'Rewatch')}</SText></View> : null}
          </View>
          {dates ? <SText style={styles.cardDim}>{dates}</SText> : null}
        </View>
      </View>

      <View style={styles.detailsSection}>
        <FieldLabel>{tx('Puanım (0–10)', 'My rating (0–10)')}</FieldLabel>
        <View style={styles.fieldRow}>
          <AppInput
            style={[styles.input, { width: 110 }]}
            value={ratingDraft}
            onChangeText={setRatingDraft}
            onBlur={commitRating}
            onSubmitEditing={commitRating}
            keyboardType="decimal-pad"
            returnKeyType="done"
            placeholder="–"
          />
          {typeof item.personalRating === 'number' ? <SText style={[styles.muted, { alignSelf: 'center' }]}>{tx('Kayıtlı', 'Saved')}: ★ {formatCinemaRating(item.personalRating)}</SText> : null}
        </View>
        {ratingError ? <SText style={styles.errorText}>{ratingError}</SText> : null}
        <FieldLabel>{tx('Not', 'Note')}</FieldLabel>
        <AppInput
          style={[styles.input, styles.multiline]}
          value={noteDraft}
          multiline
          placeholder={tx('Bu kayıtla ilgili not…', 'A note about this entry…')}
          onChangeText={(value) => {
            setNoteDraft(value);
            noteDraftRef.current = value;
            if (noteTimerRef.current) clearTimeout(noteTimerRef.current);
            noteTimerRef.current = setTimeout(commitNote, NOTE_AUTOSAVE_DELAY_MS);
          }}
          onBlur={commitNote}
        />
      </View>

      {item.category === 'Dizi' ? (
        <View style={styles.detailsSection}>
          <View style={styles.sectionHeaderRow}>
            <SText style={[styles.sectionTitle, styles.flex1]}>{tx('İzleme ilerlemesi', 'Watch progress')}</SText>
            {storedProgress ? (
              <View style={styles.progressBadge}>
                <SText style={styles.progressBadgeText}>{formatCinemaProgress(storedProgress, episodeLetter)}</SText>
              </View>
            ) : <SText style={styles.cardDim}>{tx('Henüz yok', 'None yet')}</SText>}
          </View>
          <View style={styles.progressInputsRow}>
            <View>
              <FieldLabel>{tx('Sezon', 'Season')}</FieldLabel>
              <AppInput
                style={[styles.input, styles.progressInput]}
                value={seasonDraft}
                onChangeText={(value) => setSeasonDraft(value.replace(/\D/g, ''))}
                onSubmitEditing={commitProgressDraft}
                keyboardType="number-pad"
                returnKeyType="done"
                maxLength={2}
                placeholder="1"
                accessibilityLabel={tx('Sezon', 'Season')}
              />
            </View>
            <View>
              <FieldLabel>{tx('Bölüm', 'Episode')}</FieldLabel>
              <AppInput
                style={[styles.input, styles.progressInput]}
                value={episodeDraft}
                onChangeText={(value) => setEpisodeDraft(value.replace(/\D/g, ''))}
                onSubmitEditing={commitProgressDraft}
                keyboardType="number-pad"
                returnKeyType="done"
                maxLength={4}
                placeholder="1"
                accessibilityLabel={tx('Bölüm', 'Episode')}
              />
            </View>
            <AppButton title={tx('Kaydet', 'Save')} size="sm" variant="secondary" onPress={commitProgressDraft} />
          </View>
          {progressError ? <SText style={styles.errorText}>{progressError}</SText> : null}
          <View style={styles.chipWrapRow}>
            <AppButton
              title={tx('+1 bölüm', '+1 episode')}
              size="sm"
              variant="secondary"
              onPress={() => {
                const effective = effectiveProgress();
                const result = advanceEpisodeProgress(effective);
                if (result.kind === 'finished') {
                  setProgressError(tx('Dizinin son bölümünü izledin.', 'You watched the last episode of the series.'));
                  return;
                }
                const next = result.kind === 'next' ? { ...result.progress, ...(effective ? {} : tvTotals()) } : null;
                const label = next ? formatCinemaProgress(next, episodeLetter) : '';
                saveProgress(next, tx(`${label} izlendi.`, `${label} watched.`));
              }}
            />
            {storedProgress ? (
              <AppButton
                title={tx('Sonraki sezon', 'Next season')}
                size="sm"
                variant="secondary"
                disabled={!hasNextCinemaSeason(effectiveProgress())}
                onPress={() => {
                  const next = nextSeasonProgress(effectiveProgress());
                  const label = next ? formatCinemaProgress(next, episodeLetter) : '';
                  saveProgress(next, tx(`Sonraki sezon: ${label}.`, `Next season: ${label}.`));
                }}
              />
            ) : null}
            {storedProgress ? (
              <AppButton
                title={tx('İlerlemeyi sil', 'Clear progress')}
                size="sm"
                variant="secondary"
                onPress={() => onSetProgress(item.id, undefined, tx('Bölüm ilerlemesi silindi.', 'Episode progress cleared.'))}
              />
            ) : null}
          </View>
          <SText style={styles.hint}>
            {tx('İzlediğin son bölümü gir.', 'Enter the last episode you watched.')}
            {totalsHint ? ` ${tx('Toplam', 'Total')}: ${totalsHint}.` : ''}
            {storedProgress && knownSeasonEpisodes(totalsForHint as CinemaProgress, storedProgress.season)
              ? ` ${tx('Bu sezon', 'This season')}: ${storedProgress.episode}/${knownSeasonEpisodes(totalsForHint as CinemaProgress, storedProgress.season)}.`
              : ''}
            {item.status === 'İzleyeceğim' ? tx(' Kaydedince durum “İzliyorum” olur.', ' Saving sets the status to “Watching”.') : ''}
          </SText>
        </View>
      ) : null}

      <View style={styles.detailsSection}>
        <View style={styles.sectionHeaderRow}>
          <SText style={styles.sectionTitle}>{tx('Hakkında', 'About')}</SText>
          {showMatchToggle ? (
            <Pressable onPress={() => setMatchOpen((current) => !current)} accessibilityRole="button" hitSlop={8}>
              <SText style={styles.link}>{matchOpen ? tx('Vazgeç', 'Cancel') : tx('Eşleşmeyi değiştir', 'Change match')}</SText>
            </Pressable>
          ) : null}
        </View>
        {state.phase === 'loading' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator size="small" color={sinemaColors.accent} />
            <SText style={styles.muted}>{tx('TMDb bilgileri yükleniyor…', 'Loading TMDb info…')}</SText>
          </View>
        ) : null}
        {state.phase === 'error' ? (
          <View style={state.kind === 'not-deployed' ? styles.infoBox : styles.errorBox}>
            <SText style={state.kind === 'not-deployed' ? styles.infoText : styles.errorText}>{state.message}</SText>
          </View>
        ) : null}
        {state.phase === 'idle' && !matchOpen ? (
          <View style={styles.infoBox}>
            <SText style={styles.infoText}>{tx('Bu kayıt henüz TMDb ile eşleştirilmedi. Özet, oyuncular ve Türkiye’de nerede izlenebileceği için eşleştir.', 'Not matched with TMDb yet. Match it to see the overview, cast and where to watch in Türkiye.')}</SText>
            <AppButton title={tx('TMDb’de eşleştir', 'Match on TMDb')} size="sm" variant="secondary" onPress={() => { setMatchOpen(true); void runMatchSearch(); }} />
          </View>
        ) : null}
        {matchOpen ? (
          <View style={{ gap: 8 }}>
            <View style={styles.fieldRow}>
              <AppInput style={[styles.input, styles.flex1]} value={matchQuery} onChangeText={setMatchQuery} returnKeyType="search" onSubmitEditing={() => void runMatchSearch()} />
              <AppButton title={tx('Ara', 'Search')} variant="secondary" onPress={() => void runMatchSearch()} loading={match.loading} />
            </View>
            {match.message ? <SText style={styles.hint}>{match.message}</SText> : null}
            {match.results.map((result) => (
              <Pressable
                key={`${result.tmdbType}-${result.tmdbId}`}
                style={({ pressed }) => [styles.resultRow, item.tmdbId === result.tmdbId && item.tmdbType === result.tmdbType ? styles.resultRowActive : null, pressed ? styles.pressed : null]}
                onPress={() => {
                  setMatchOpen(false);
                  onPatch(item.id, { tmdbId: result.tmdbId, tmdbType: result.tmdbType }, tx('TMDb ile eşleştirildi.', 'Matched with TMDb.'));
                }}
                accessibilityRole="button"
              >
                {result.posterUrl ? <ExpoImage source={{ uri: result.posterUrl }} style={styles.resultPoster} contentFit="cover" /> : <View style={[styles.resultPoster, styles.posterFallback]} />}
                <View style={styles.flex1}>
                  <SText style={styles.resultTitle} numberOfLines={2}>{result.title}</SText>
                  <SText style={styles.resultMeta}>{[result.year, result.tmdbType === 'tv' ? tx('Dizi', 'Series') : tx('Film', 'Movie'), result.originalTitle && result.originalTitle !== result.title ? result.originalTitle : ''].filter(Boolean).join(' · ')}</SText>
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}
        {details ? (
          <View style={{ gap: 10 }}>
            {details.tagline ? <SText style={[styles.muted, { fontStyle: 'italic' }]}>“{details.tagline}”</SText> : null}
            {details.overview ? (
              <SText style={styles.body}>
                {details.overview}
                {details.overviewLanguage === 'en' ? <SText style={styles.cardDim}>{tx(' (Türkçe özet yok; İngilizce)', ' (English overview)')}</SText> : null}
              </SText>
            ) : <SText style={styles.muted}>{tx('Özet bulunamadı.', 'No overview.')}</SText>}
            {formatTmdbLength(details, tx) ? <SText style={styles.muted}>{tx('Süre', 'Length')}: {formatTmdbLength(details, tx)}</SText> : null}
            {details.genres.length ? <SText style={styles.muted}>{tx('Tür', 'Genre')}: {details.genres.join(', ')}</SText> : null}
            {details.directors.length ? (
              <View style={{ gap: 6 }}>
                <SText style={styles.inputLabel}>{details.tmdbType === 'tv' ? tx('Yaratıcı', 'Creator') : tx('Yönetmen', 'Director')}</SText>
                {/* Same row as a cast member (photo + name + role), so it reads as a person, not plain text. */}
                {details.directors.map((director) => (
                  <React.Fragment key={`${director.id || director.name}`}>
                    {personLink(director, 'director', (
                      <>
                        {director.profileUrl ? <ExpoImage source={{ uri: director.profileUrl }} style={styles.castPhoto} contentFit="cover" /> : <View style={styles.castPhoto} />}
                        <View style={styles.flex1}>
                          <SText style={styles.resultTitle}>{director.name}</SText>
                          <SText style={styles.resultMeta} numberOfLines={1}>{details.tmdbType === 'tv' ? tx('Yaratıcı', 'Creator') : tx('Yönetmen', 'Director')}</SText>
                        </View>
                      </>
                    ), styles.castRow)}
                  </React.Fragment>
                ))}
              </View>
            ) : null}
            {details.cast.length ? (
              <View style={{ gap: 6 }}>
                <SText style={styles.inputLabel}>{tx('Oyuncular', 'Cast')}</SText>
                {details.cast.map((member) => (
                  <React.Fragment key={`${member.name}-${member.character || ''}`}>
                    {personLink(member, 'cast', (
                      <>
                        {member.profileUrl ? <ExpoImage source={{ uri: member.profileUrl }} style={styles.castPhoto} contentFit="cover" /> : <View style={styles.castPhoto} />}
                        <View style={styles.flex1}>
                          <SText style={styles.resultTitle}>{member.name}</SText>
                          {member.character ? <SText style={styles.resultMeta} numberOfLines={1}>{member.character}</SText> : null}
                        </View>
                      </>
                    ), styles.castRow)}
                  </React.Fragment>
                ))}
                {details.cast.some((member) => member.id) || details.directors.some((director) => director.id) ? (
                  <SText style={styles.hint}>{tx('Bir isme dokun: listendeki ve diğer işleri.', 'Tap a name: works in your list and others.')}</SText>
                ) : null}
              </View>
            ) : null}
            <View style={{ gap: 8 }}>
              <SText style={styles.inputLabel}>{tx('Türkiye’de nerede izlenir?', 'Where to watch in Türkiye')}</SText>
              {details.providers.flatrate.length || details.providers.rent.length || details.providers.buy.length ? (
                <>
                  <ProviderGroup label={tx('Abonelik', 'Subscription')} providers={details.providers.flatrate} />
                  <ProviderGroup label={tx('Kirala', 'Rent')} providers={details.providers.rent} />
                  <ProviderGroup label={tx('Satın al', 'Buy')} providers={details.providers.buy} />
                </>
              ) : <SText style={styles.muted}>{tx('Türkiye için yayın bilgisi yok.', 'No streaming info for Türkiye.')}</SText>}
              {providerLink ? (
                <Pressable onPress={() => { void Linking.openURL(providerLink).catch(() => undefined); }} accessibilityRole="link" hitSlop={6}>
                  <SText style={styles.link}>{tx('TMDb izleme sayfası ↗', 'TMDb watch page ↗')}</SText>
                </Pressable>
              ) : null}
              <SText style={styles.hint}>{tx('Yayın bilgisi: TMDb / JustWatch.', 'Streaming data: TMDb / JustWatch.')}</SText>
            </View>
            {missingKeys.length ? (
              <AppButton
                title={`${tx('Eksik bilgileri doldur', 'Fill missing info')} (${missingKeys.map((key) => (key === 'coverUrl' ? tx('kapak', 'cover') : key === 'year' ? tx('yıl', 'year') : tx('süre', 'length'))).join(', ')})`}
                size="sm"
                variant="secondary"
                onPress={() => onPatch(item.id, missingFill, tx('Eksik bilgiler TMDb’den dolduruldu.', 'Missing info filled from TMDb.'))}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </CinemaSheet>
  );
}
