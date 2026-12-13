import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Chip, ChipRow, Field, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import {
  GAMES_KEY,
  GAMES_UI_PREFS_KEY,
  GAME_PLAYED_TYPES,
  GAME_SORT_MODES,
  GAME_STATUSES,
  applyGameStatus,
  applyIgdbLookup,
  applyIgdbMatch,
  applyPlayedType,
  backloggdUrl,
  buildGamesJsonExport,
  computeGameStats,
  createGameId,
  findSameGame,
  formatGameHours,
  formatRatingStars,
  gameFromIgdb,
  gameMatchesSearch,
  gameStateLabel,
  mergeImportedGames,
  normalizeGame,
  normalizeGameHours,
  normalizeGames,
  parseGamesImport,
  parseGamesUiPrefs,
  pickGamesToEnrich,
  sortGames,
  statusLabel,
  type GameItem,
  type GameStatus,
  type GamesImportResult,
  type IgdbGame,
} from '@/components/screens/games/gamesCore';
import { GamesServiceError, isIgdbConfigured, lookupIgdbGames, searchIgdbGames } from '@/components/screens/games/igdbClient';
import { homeColors } from '@/components/screens/home/homeTheme';
import { useStoredUnreadable } from '@/components/screens/life/useStoredUnreadable';
import { saveTextFile } from '@/components/screens/notes/saveTextFile';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiFonts, uiRadius } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';

// Synced with the web app ('/oyunlar'). '@Games:list' (synced) + '@Games:uiPrefs' (this device).
// Model + rules in gamesCore.ts (identical on web and mobile). IGDB search/covers go through the Worker.

type Tx = (tr: string, en: string) => string;
type DialogState = { mode: 'new' | 'edit'; game: GameItem } | null;

const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
const FILTERS: ('all' | GameStatus)[] = ['all', 'playing', 'backlog', 'wishlist', 'played'];

const pad2 = (value: number) => String(value).padStart(2, '0');
const formatDateText = (value?: number) => {
  if (!value) return '';
  const date = new Date(value);
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()}`;
};
/** "GG.AA.YYYY" → local midnight; '' → undefined; invalid → null. */
const parseDateText = (text: string): number | undefined | null => {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(trimmed);
  if (!match) return null;
  const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
  return date.getDate() === Number(match[1]) && date.getMonth() === Number(match[2]) - 1 ? date.getTime() : null;
};

const serviceMessage = (error: unknown, tx: Tx) =>
  error instanceof GamesServiceError ? error.message : tx('Oyunlar aranamadı. Biraz sonra tekrar dene.', 'Could not search games. Try again later.');

export default function OyunlarScreen() {
  const { tx, language } = useLanguage();
  const en = language === 'en';
  const { showSnackbar } = useSnackbar();
  const store = usePersistentJson(GAMES_KEY, normalizeGames);
  const prefsStore = usePersistentJson(GAMES_UI_PREFS_KEY, parseGamesUiPrefs);
  const { unreadable } = useStoredUnreadable(GAMES_KEY, 'array');
  const games = store.value;
  const locked = unreadable || !store.hydrated;
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<DialogState>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [enriching, setEnriching] = useState<{ done: number; total: number } | null>(null);
  const mountedRef = useRef(true);
  const enrichAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      enrichAbortRef.current?.abort();
    };
  }, []);

  const mutate = (producer: (current: GameItem[]) => GameItem[]) => {
    if (unreadable) {
      showSnackbar({ message: tx('Kayıtlı oyun listesi okunamadı; değişiklik kaydedilmedi.', 'Saved game list could not be read; nothing was saved.'), tone: 'error' });
      return;
    }
    store.update(producer);
  };

  const statusFilter = prefsStore.value.statusFilter || 'all';
  const sortBy = prefsStore.value.sortBy || 'newest';
  const stats = useMemo(() => computeGameStats(games), [games]);
  const visible = useMemo(
    () => sortGames(games.filter((game) => (statusFilter === 'all' || game.status === statusFilter) && gameMatchesSearch(game, query)), sortBy),
    [games, statusFilter, sortBy, query],
  );
  const missingCovers = useMemo(() => games.filter((game) => !game.coverUrl && (game.igdbId || game.slug)).length, [games]);
  const counts: Record<'all' | GameStatus, number> = { all: games.length, ...stats.byStatus };

  const saveGame = (game: GameItem, mode: 'new' | 'edit') => {
    const duplicate = mode === 'new' ? findSameGame(games, game) : undefined;
    if (duplicate) {
      showSnackbar({ message: tx(`“${duplicate.title}” zaten listende.`, `“${duplicate.title}” is already in your list.`), tone: 'error' });
      setDialog({ mode: 'edit', game: duplicate });
      return;
    }
    mutate((current) => (mode === 'new' ? [game, ...current] : current.map((item) => (item.id === game.id ? game : item))));
    setDialog(null);
    haptic('success');
    showSnackbar({ message: mode === 'new' ? tx(`“${game.title}” eklendi.`, `“${game.title}” added.`) : tx('Oyun güncellendi.', 'Game updated.'), tone: 'success' });
  };

  const deleteGame = (game: GameItem) => {
    const index = games.findIndex((item) => item.id === game.id);
    if (index < 0) return;
    mutate((current) => current.filter((item) => item.id !== game.id));
    setDialog(null);
    showSnackbar({
      message: tx(`“${game.title}” silindi.`, `“${game.title}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => mutate((current) => {
          if (current.some((item) => item.id === game.id)) return current;
          const next = [...current];
          next.splice(Math.min(index, next.length), 0, game);
          return next;
        }),
      },
    });
  };

  /** One tap on a row: saved at once, with "Geri al" restoring the game exactly as it was. */
  const quickStatus = (game: GameItem, status: GameStatus) => {
    if (game.status === status || unreadable) return;
    haptic('selection');
    mutate((current) => current.map((item) => (item.id === game.id ? { ...applyGameStatus(item, status), updatedAt: Date.now() } : item)));
    showSnackbar({
      message: `“${game.title}” → ${statusLabel(status, en)}`,
      tone: 'success',
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => mutate((current) => current.map((item) => (item.id === game.id ? game : item))),
      },
    });
  };

  const pickFromSearch = (igdb: IgdbGame) => {
    const existing = findSameGame(games, { igdbId: igdb.igdbId, slug: igdb.slug, title: igdb.title, year: igdb.year });
    setSearchOpen(false);
    if (existing) {
      showSnackbar({ message: tx(`“${existing.title}” zaten listende; düzenlemek için açıldı.`, `“${existing.title}” is already in your list.`) });
      setDialog({ mode: 'edit', game: existing });
      return;
    }
    setDialog({ mode: 'new', game: gameFromIgdb(igdb, 'backlog') });
  };

  const addManually = (title: string) => {
    setSearchOpen(false);
    setDialog({ mode: 'new', game: { id: createGameId(), title: title.trim(), status: 'backlog', createdAt: Date.now() } });
  };

  /** Fills covers/years/genres from IGDB for games with an IGDB id or a Backloggd slug (50 per call). */
  const enrichFromIgdb = async (source: GameItem[]) => {
    if (!isIgdbConfigured() || enrichAbortRef.current) return;
    const targets = source.filter((game) => !game.coverUrl && (game.igdbId || game.slug));
    if (!targets.length) return;
    const controller = new AbortController();
    enrichAbortRef.current = controller;
    setEnriching({ done: 0, total: targets.length });
    let changedTotal = 0;
    let failed: unknown = null;
    try {
      for (let offset = 0; offset < targets.length; offset += 50) {
        const batch = pickGamesToEnrich(targets.slice(offset, offset + 50));
        const results = await lookupIgdbGames({
          ids: batch.filter((game) => game.igdbId).map((game) => game.igdbId as number),
          slugs: batch.filter((game) => !game.igdbId && game.slug).map((game) => game.slug as string),
        }, tx, controller.signal);
        if (!mountedRef.current) return;
        changedTotal += applyIgdbLookup(store.value, results).changed;
        store.update((current) => {
          const { next, changed } = applyIgdbLookup(current, results);
          return changed ? next : current;
        });
        setEnriching({ done: Math.min(targets.length, offset + 50), total: targets.length });
      }
    } catch (error) {
      if ((error as { name?: string } | null)?.name !== 'AbortError') failed = error;
    } finally {
      enrichAbortRef.current = null;
      if (mountedRef.current) {
        setEnriching(null);
        if (failed) showSnackbar({ message: `${tx('Kapaklar tamamlanamadı', 'Could not fill covers')}: ${serviceMessage(failed, tx)}`, tone: 'error' });
        else showSnackbar({ message: changedTotal ? tx(`${changedTotal} oyunun bilgisi IGDB’den tamamlandı.`, `${changedTotal} games updated from IGDB.`) : tx('IGDB’de eşleşen yeni bilgi bulunamadı.', 'No new IGDB data found.'), tone: changedTotal ? 'success' : undefined });
      }
    }
  };

  const runImport = (result: GamesImportResult) => {
    if (unreadable) return;
    const merge = mergeImportedGames(store.value, result.items, result.format === 'own');
    store.update(() => merge.next);
    setImportOpen(false);
    haptic('success');
    const parts = [
      tx(`${merge.added} oyun eklendi`, `${merge.added} games added`),
      merge.merged ? tx(`${merge.merged} oyunun eksikleri dolduruldu`, `${merge.merged} games completed`) : '',
      merge.skipped ? tx(`${merge.skipped} kayıt zaten vardı`, `${merge.skipped} already existed`) : '',
    ].filter(Boolean);
    showSnackbar({ message: `${parts.join(', ')}.`, tone: 'success', durationMs: 7000 });
    if (merge.added || merge.merged) void enrichFromIgdb(merge.next);
  };

  const exportJson = async () => {
    try {
      const result = await saveTextFile({ fileName: `oyunlar-${new Date().toISOString().slice(0, 10)}.json`, content: buildGamesJsonExport(games), mimeType: 'application/json' });
      if (result !== 'cancelled') showSnackbar({ message: tx('Oyun listesi dışa aktarıldı.', 'Game list exported.'), tone: 'success' });
    } catch {
      showSnackbar({ message: tx('Dosya kaydedilemedi.', 'Could not save the file.'), tone: 'error' });
    }
  };

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Oyunlar', 'Games')} icon="game-controller-outline" subtitle={tx('Oynadığın ve oynayacağın oyunlar; Backloggd içe aktarma.', 'Games you play and want to play; Backloggd import.')} />

        {unreadable ? (
          <Note tone="bad">{tx('Kayıtlı oyun listesi okunamadı. Verini korumak için değişiklikler kaydedilmiyor; senkronu bekle ya da Yedekler’den geri yükle.', 'Saved game list could not be read. To protect it nothing is saved.')}</Note>
        ) : null}

        <KpiRow>
          <Kpi label={tx('Oynuyorum', 'Playing')} value={String(stats.byStatus.playing)} tone={stats.byStatus.playing ? 'accent' : undefined} sub={tx(`${stats.byStatus.backlog} oyun sırada`, `${stats.byStatus.backlog} in backlog`)} />
          <Kpi label={tx('Bu yıl bitirilen', 'Finished this year')} value={String(stats.finishedThisYear)} sub={tx(`toplam ${stats.byStatus.played} oynandı`, `${stats.byStatus.played} played in total`)} />
        </KpiRow>
        <KpiRow>
          <Kpi label={tx('İstek listesi', 'Wishlist')} value={String(stats.byStatus.wishlist)} />
          <Kpi
            label={tx('Ortalama puanım', 'My average')}
            value={stats.averageRating ? `${stats.averageRating.toLocaleString(en ? 'en-US' : 'tr-TR')} ★` : '--'}
            sub={stats.ratingCount ? tx(`${stats.ratingCount} puanlı oyun`, `${stats.ratingCount} rated`) + (stats.hours ? ` · ${formatGameHours(stats.hours, en)}` : '') : tx('Henüz puan yok', 'No ratings yet')}
          />
        </KpiRow>

        <FinanceSection
          title={tx('Oyunlarım', 'My games')}
          icon="game-controller-outline"
          actions={(
            <>
              <SmallButton icon="download-outline" onPress={() => setImportOpen(true)} disabled={locked} accessibilityLabel={tx('İçe aktar', 'Import')} />
              <SmallButton icon="share-outline" onPress={() => void exportJson()} disabled={!games.length} accessibilityLabel={tx('Dışa aktar', 'Export')} />
              <SmallButton label={tx('Ekle', 'Add')} icon="add" onPress={() => setSearchOpen(true)} disabled={locked} />
            </>
          )}
        >
          <TextInput
            style={styles.search}
            value={query}
            onChangeText={setQuery}
            placeholder={tx('Listende ara (ad, platform, tür, not)', 'Search your list')}
            placeholderTextColor={uiColors.textMuted}
            accessibilityLabel={tx('Listende ara', 'Search your list')}
            returnKeyType="search"
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipScroll}>
            {FILTERS.map((id) => (
              <Chip key={id} label={`${id === 'all' ? tx('Tümü', 'All') : statusLabel(id, en)} ${counts[id]}`} active={statusFilter === id} onPress={() => prefsStore.update((current) => ({ ...current, statusFilter: id }))} />
            ))}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipScroll}>
            {GAME_SORT_MODES.map((mode) => (
              <Chip key={mode.id} label={tx(mode.label, mode.labelEn)} active={sortBy === mode.id} tone="info" onPress={() => prefsStore.update((current) => ({ ...current, sortBy: mode.id }))} />
            ))}
          </ScrollView>

          {missingCovers > 0 && isIgdbConfigured() ? (
            <View style={styles.banner}>
              <FText style={styles.bannerText}>
                {enriching
                  ? tx(`IGDB’den bilgiler alınıyor… ${enriching.done}/${enriching.total}`, `Fetching from IGDB… ${enriching.done}/${enriching.total}`)
                  : tx(`${missingCovers} oyunun kapağı ve bilgileri eksik.`, `${missingCovers} games miss cover and details.`)}
              </FText>
              {enriching ? <ActivityIndicator color={homeColors.accent} /> : <SmallButton label={tx('IGDB’den tamamla', 'Fill from IGDB')} onPress={() => void enrichFromIgdb(games)} disabled={locked} />}
            </View>
          ) : null}

          {store.hydrated && games.length === 0 ? (
            <View style={styles.empty}>
              <FText style={styles.emptyTitle}>{tx('Listende henüz oyun yok', 'No games yet')}</FText>
              <FText style={fStyles.emptyText}>{tx('IGDB’de arayarak oyun ekle ya da Backloggd listeni içe aktar.', 'Search IGDB to add a game or import your Backloggd list.')}</FText>
              <AppButton title={tx('Oyun ekle', 'Add game')} onPress={() => setSearchOpen(true)} disabled={locked} leftIcon={<Ionicons name="add" size={20} color={uiColors.textPrimary} />} />
              <AppButton title={tx('Backloggd’dan içe aktar', 'Import from Backloggd')} variant="secondary" onPress={() => setImportOpen(true)} disabled={locked} />
            </View>
          ) : null}
          {games.length > 0 && visible.length === 0 ? <FText style={fStyles.mutedText}>{tx('Bu filtreyle eşleşen oyun yok.', 'No games match this filter.')}</FText> : null}
          {visible.map((game) => (
            <GameRow key={game.id} game={game} en={en} tx={tx} disabled={locked} onOpen={() => setDialog({ mode: 'edit', game })} onStatus={(status) => quickStatus(game, status)} />
          ))}
        </FinanceSection>
      </ScrollView>

      {searchOpen ? <SearchModal tx={tx} onClose={() => setSearchOpen(false)} onPick={pickFromSearch} onManual={addManually} /> : null}
      {dialog ? (
        <GameFormModal
          key={dialog.game.id}
          tx={tx}
          en={en}
          mode={dialog.mode}
          initial={dialog.game}
          onClose={() => setDialog(null)}
          onSave={(game) => saveGame(game, dialog.mode)}
          onDelete={dialog.mode === 'edit' ? () => deleteGame(dialog.game) : undefined}
        />
      ) : null}
      {importOpen ? <ImportModal tx={tx} onClose={() => setImportOpen(false)} onImport={runImport} /> : null}
    </AppScreen>
  );
}

function GameCover({ game, size }: { game: Pick<GameItem, 'title' | 'coverUrl'>; size: 'row' | 'thumb' | 'form' }) {
  const [failed, setFailed] = useState(false);
  const style = size === 'form' ? styles.coverForm : size === 'thumb' ? styles.coverThumb : styles.coverRow;
  if (game.coverUrl && !failed) {
    return <ExpoImage source={{ uri: game.coverUrl }} style={style} contentFit="cover" transition={150} onError={() => setFailed(true)} accessibilityIgnoresInvertColors />;
  }
  const initials = game.title.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toLocaleUpperCase('tr-TR');
  return (
    <View style={[style, styles.coverEmpty]}>
      <FText style={styles.coverInitials}>{initials || '?'}</FText>
    </View>
  );
}

function GameRow({ game, en, tx, disabled, onOpen, onStatus }: { game: GameItem; en: boolean; tx: Tx; disabled: boolean; onOpen: () => void; onStatus: (status: GameStatus) => void }) {
  const meta = [game.year ? String(game.year) : '', game.platform || '', game.hours ? formatGameHours(game.hours, en) : ''].filter(Boolean).join(' · ');
  const statusTone = game.status === 'played' ? styles.statusPlayed : game.status === 'playing' ? styles.statusPlaying : game.status === 'wishlist' ? styles.statusWishlist : null;
  return (
    <Pressable
      onPress={onOpen}
      disabled={disabled}
      style={({ pressed }) => [styles.row, pressed ? fStyles.pressed : null]}
      accessibilityRole="button"
      accessibilityLabel={`${game.title}, ${gameStateLabel(game, en)}`}
      accessibilityHint={tx('Düzenlemek için dokun', 'Tap to edit')}
    >
      <GameCover game={game} size="row" />
      <View style={styles.rowMain}>
        <FText style={styles.rowTitle} numberOfLines={2}>
          {game.title}
          {game.isFavorite ? <FText style={styles.fav}>{'  ♥'}</FText> : null}
        </FText>
        {meta ? <FText style={fStyles.mutedText} numberOfLines={1}>{meta}</FText> : null}
        <View style={styles.rowFoot}>
          <View style={[styles.status, statusTone]}>
            <FText style={[styles.statusText, statusTone ? { color: (statusTone as { color?: string }).color } : null]}>{gameStateLabel(game, en)}</FText>
          </View>
          {game.rating ? <FText style={styles.stars}>{formatRatingStars(game.rating)}</FText> : null}
        </View>
        <View style={styles.quick} accessibilityRole="toolbar" accessibilityLabel={tx('Durumu değiştir', 'Change status')}>
          {QUICK_STATUSES.map((item) => {
            const active = game.status === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => onStatus(item.id)}
                disabled={disabled}
                hitSlop={4}
                style={({ pressed }) => [styles.quickBtn, active ? QUICK_ACTIVE[item.id] : null, pressed ? fStyles.pressed : null]}
                accessibilityRole="button"
                accessibilityLabel={statusLabel(item.id, en)}
                accessibilityState={{ selected: active, disabled }}
              >
                <Ionicons name={active ? item.iconActive : item.icon} size={17} color={active ? QUICK_COLORS[item.id] : homeColors.textSecondary} />
              </Pressable>
            );
          })}
        </View>
      </View>
    </Pressable>
  );
}

const QUICK_STATUSES: { id: GameStatus; icon: React.ComponentProps<typeof Ionicons>['name']; iconActive: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { id: 'playing', icon: 'play-outline', iconActive: 'play' },
  { id: 'backlog', icon: 'time-outline', iconActive: 'time' },
  { id: 'wishlist', icon: 'bookmark-outline', iconActive: 'bookmark' },
  { id: 'played', icon: 'checkmark-done-outline', iconActive: 'checkmark-done' },
];

const QUICK_COLORS: Record<GameStatus, string> = {
  playing: homeColors.chipActiveText,
  backlog: homeColors.accent,
  wishlist: '#C3C9FF',
  played: homeColors.successText,
};

function SheetModal({ title, children, onClose, footer }: { title: string; children: React.ReactNode; onClose: () => void; footer?: React.ReactNode }) {
  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <FText style={styles.modalTitle} accessibilityRole="header">{title}</FText>
            {children}
          </ScrollView>
          {footer ? <View style={styles.modalFooter}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function ResultList({ results, onPick }: { results: IgdbGame[]; onPick: (game: IgdbGame) => void }) {
  return (
    <View style={styles.results}>
      {results.map((game) => (
        <Pressable key={game.igdbId} onPress={() => onPick(game)} style={({ pressed }) => [styles.result, pressed ? fStyles.pressed : null]} accessibilityRole="button" accessibilityLabel={`${game.title}${game.year ? ` (${game.year})` : ''}`}>
          <GameCover game={game} size="thumb" />
          <View style={styles.rowMain}>
            <FText style={styles.resultTitle} numberOfLines={2}>
              {game.title}
              {game.year ? <FText style={styles.resultYear}>{` (${game.year})`}</FText> : null}
            </FText>
            {game.platforms.length ? <FText style={fStyles.mutedText} numberOfLines={1}>{game.platforms.slice(0, 6).join(', ')}</FText> : null}
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** Debounced IGDB search (400 ms); `autoSearch` false = search on submit only. */
function useIgdbSearch(tx: Tx, query: string, autoSearch: boolean) {
  const [results, setResults] = useState<IgdbGame[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(0);
  const configured = isIgdbConfigured();

  useEffect(() => {
    const trimmed = query.trim();
    if (!configured || trimmed.length < 2 || (!autoSearch && submitted === 0)) {
      if (autoSearch) {
        setResults([]);
        setState('idle');
      }
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setState('loading');
      searchIgdbGames(trimmed, tx, controller.signal)
        .then((rows) => {
          setResults(rows);
          setState('done');
        })
        .catch((reason: unknown) => {
          if ((reason as { name?: string } | null)?.name === 'AbortError') return;
          setError(serviceMessage(reason, tx));
          setState('error');
        });
    }, autoSearch ? 400 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `tx` only changes with the language; re-running then is harmless.
  }, [query, configured, autoSearch, submitted, tx]);

  return { results, state, error, configured, submit: () => setSubmitted((value) => value + 1) };
}

function SearchModal({ tx, onClose, onPick, onManual }: { tx: Tx; onClose: () => void; onPick: (game: IgdbGame) => void; onManual: (title: string) => void }) {
  const [query, setQuery] = useState('');
  const search = useIgdbSearch(tx, query, true);
  return (
    <SheetModal
      title={tx('Oyun ekle', 'Add game')}
      onClose={onClose}
      footer={(
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Kapat', 'Close')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
          <AppButton title={tx('Elle ekle', 'Add manually')} variant="secondary" onPress={() => onManual(query)} style={fStyles.buttonFlex} />
        </View>
      )}
    >
      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder={tx('Oyun adı (örn. Elden Ring)', 'Game title (e.g. Elden Ring)')}
        placeholderTextColor={uiColors.textMuted}
        accessibilityLabel={tx('Oyun ara', 'Search games')}
        autoFocus
        returnKeyType="search"
      />
      {!search.configured ? <Note tone="warn">{tx('Oyun arama bu sürümde kapalı; oyunu elle ekleyebilirsin.', 'Game search is off in this build; add the game manually.')}</Note> : null}
      {search.state === 'loading' ? <ActivityIndicator color={homeColors.accent} /> : null}
      {search.state === 'error' ? <Note tone="bad">{search.error}</Note> : null}
      {search.state === 'done' && !search.results.length ? <FText style={fStyles.mutedText}>{tx('IGDB’de sonuç bulunamadı.', 'No results on IGDB.')}</FText> : null}
      <ResultList results={search.results} onPick={onPick} />
    </SheetModal>
  );
}

function RatingInput({ value, onChange, tx }: { value?: number; onChange: (value: number | undefined) => void; tx: Tx }) {
  // Tap a star: that many stars; tap the same star again: half a star less.
  const press = (star: number) => {
    haptic('selection');
    if (value === star) onChange(star - 0.5 > 0 ? star - 0.5 : undefined);
    else onChange(star);
  };
  return (
    <View style={styles.ratingRow} accessibilityRole="adjustable" accessibilityLabel={tx('Puanım', 'My rating')} accessibilityValue={{ text: value ? `${value}/5` : tx('Puan yok', 'No rating') }}>
      {[1, 2, 3, 4, 5].map((star) => {
        const icon = value && value >= star ? 'star' : value && value >= star - 0.5 ? 'star-half' : 'star-outline';
        return (
          <Pressable key={star} onPress={() => press(star)} hitSlop={6} accessibilityRole="button" accessibilityLabel={tx(`${star} yıldız`, `${star} stars`)}>
            <Ionicons name={icon} size={30} color={homeColors.accent} />
          </Pressable>
        );
      })}
      {value ? <SmallButton label={tx('Temizle', 'Clear')} onPress={() => onChange(undefined)} /> : null}
    </View>
  );
}

function GameFormModal({ tx, en, mode, initial, onClose, onSave, onDelete }: {
  tx: Tx;
  en: boolean;
  mode: 'new' | 'edit';
  initial: GameItem;
  onClose: () => void;
  onSave: (game: GameItem) => void;
  onDelete?: () => void;
}) {
  const [draft, setDraft] = useState<GameItem>(initial);
  const [hours, setHours] = useState(initial.hours ? String(initial.hours).replace('.', ',') : '');
  const [started, setStarted] = useState(formatDateText(initial.startedAt));
  const [finished, setFinished] = useState(formatDateText(initial.finishedAt));
  const [relinkOpen, setRelinkOpen] = useState(false);
  const [relinkQuery, setRelinkQuery] = useState(initial.title);
  const relink = useIgdbSearch(tx, relinkQuery, false);
  const [submitted, setSubmitted] = useState(false);

  const showDates = draft.status === 'playing' || draft.status === 'played';
  const startedValue = showDates ? parseDateText(started) : undefined;
  const finishedValue = draft.status === 'played' ? parseDateText(finished) : undefined;
  const titleError = !draft.title.trim() ? tx('Oyunun adını yaz.', 'Enter the game title.') : undefined;
  const hoursValue = hours.trim() ? normalizeGameHours(hours) : undefined;
  const hoursError = hours.trim() && hoursValue === undefined ? tx('Geçerli bir saat gir (örn. 12,5).', 'Enter valid hours (e.g. 12.5).') : undefined;
  const startedError = startedValue === null ? tx('Tarihi GG.AA.YYYY olarak yaz.', 'Use DD.MM.YYYY.') : undefined;
  const finishedError = finishedValue === null
    ? tx('Tarihi GG.AA.YYYY olarak yaz.', 'Use DD.MM.YYYY.')
    : finishedValue && startedValue && finishedValue < startedValue ? tx('Bitiş tarihi başlangıçtan önce olamaz.', 'Finish date is before start date.') : undefined;
  const link = backloggdUrl(draft);

  const patch = (values: Partial<GameItem>) => setDraft((current) => ({ ...current, ...values }));

  const setStatus = (status: GameStatus) => {
    const next = applyGameStatus(draft, status);
    setDraft(next);
    setStarted(formatDateText(next.startedAt));
    setFinished(formatDateText(next.finishedAt));
  };

  const submit = () => {
    setSubmitted(true);
    if (titleError || hoursError || startedError || finishedError) return;
    const next = normalizeGame({
      ...draft,
      title: draft.title.trim(),
      hours: hoursValue,
      startedAt: showDates ? startedValue || undefined : undefined,
      finishedAt: draft.status === 'played' ? finishedValue || undefined : undefined,
      updatedAt: mode === 'edit' ? Date.now() : undefined,
    });
    if (next) onSave(next);
  };

  return (
    <SheetModal
      title={mode === 'new' ? tx('Oyunu listeye ekle', 'Add to list') : tx('Oyunu düzenle', 'Edit game')}
      onClose={onClose}
      footer={(
        <View style={fStyles.buttonRow}>
          {onDelete ? <SmallButton icon="trash-outline" danger onPress={onDelete} accessibilityLabel={tx('Sil', 'Delete')} /> : null}
          <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
          <AppButton title={mode === 'new' ? tx('Ekle', 'Add') : tx('Kaydet', 'Save')} onPress={submit} style={fStyles.buttonFlex} />
        </View>
      )}
    >
      <View style={styles.formHead}>
        <GameCover game={draft} size="form" />
        <View style={styles.rowMain}>
          <Field label={tx('Oyun', 'Game')} value={draft.title} onChangeText={(title) => patch({ title })} maxLength={200} error={submitted ? titleError : undefined} />
          <FText style={fStyles.mutedText}>{[draft.year ? String(draft.year) : '', (draft.genres || []).join(', ')].filter(Boolean).join(' · ') || tx('IGDB ile eşleşmedi', 'Not linked to IGDB')}</FText>
        </View>
      </View>
      <View style={styles.inlineActions}>
        {isIgdbConfigured() ? <SmallButton label={draft.igdbId ? tx('Başka oyunla eşleştir', 'Link another game') : tx('IGDB ile eşleştir', 'Link to IGDB')} icon="search-outline" onPress={() => setRelinkOpen((open) => !open)} /> : null}
        {link ? <SmallButton label="Backloggd" icon="open-outline" onPress={() => void Linking.openURL(link).catch(() => undefined)} /> : null}
      </View>

      {relinkOpen ? (
        <View style={styles.relink}>
          <View style={styles.relinkRow}>
            <TextInput
              style={[styles.search, styles.relinkInput]}
              value={relinkQuery}
              onChangeText={setRelinkQuery}
              onSubmitEditing={relink.submit}
              returnKeyType="search"
              placeholderTextColor={uiColors.textMuted}
              accessibilityLabel={tx('IGDB’de ara', 'Search IGDB')}
            />
            <SmallButton label={tx('Ara', 'Search')} onPress={relink.submit} />
          </View>
          {relink.state === 'loading' ? <ActivityIndicator color={homeColors.accent} /> : null}
          {relink.state === 'error' ? <Note tone="bad">{relink.error}</Note> : null}
          {relink.state === 'done' && !relink.results.length ? <FText style={fStyles.mutedText}>{tx('Sonuç yok.', 'No results.')}</FText> : null}
          <ResultList
            results={relink.results}
            onPick={(igdb) => {
              setDraft((current) => applyIgdbMatch({ ...current, title: current.title.trim() ? current.title : igdb.title }, igdb, true));
              setRelinkOpen(false);
            }}
          />
        </View>
      ) : null}

      <View style={fStyles.field}>
        <FText style={fStyles.fieldLabel}>{tx('Durum', 'Status')}</FText>
        <ChipRow>
          {GAME_STATUSES.map((item) => <Chip key={item.id} label={tx(item.label, item.labelEn)} active={draft.status === item.id} onPress={() => setStatus(item.id)} />)}
        </ChipRow>
      </View>
      {draft.status === 'played' ? (
        <View style={fStyles.field}>
          <FText style={fStyles.fieldLabel}>{tx('Nasıl bitti?', 'How did it end?')}</FText>
          <ChipRow>
            {GAME_PLAYED_TYPES.map((item) => <Chip key={item.id} label={tx(item.label, item.labelEn)} active={draft.playedType === item.id} onPress={() => setDraft((current) => applyPlayedType(current, item.id))} />)}
          </ChipRow>
          <FText style={fStyles.mutedText}>{GAME_PLAYED_TYPES.find((item) => item.id === draft.playedType)?.hint}</FText>
        </View>
      ) : null}

      <View style={fStyles.field}>
        <FText style={fStyles.fieldLabel}>{tx('Puanım', 'My rating')}</FText>
        <RatingInput value={draft.rating} onChange={(rating) => patch({ rating })} tx={tx} />
      </View>
      <Field label={tx('Platform (oynadığın)', 'Platform (played on)')} value={draft.platform || ''} onChangeText={(platform) => patch({ platform: platform || undefined })} maxLength={60} placeholder={tx('Örn. PC, PS5, Switch', 'e.g. PC, PS5, Switch')} />
      {draft.platforms?.length ? (
        <ChipRow>
          {draft.platforms.slice(0, 8).map((name) => <Chip key={name} label={name} active={draft.platform === name} onPress={() => patch({ platform: name })} />)}
        </ChipRow>
      ) : null}
      {showDates ? (
        <View style={fStyles.twoCol}>
          <View style={fStyles.colFlex}>
            <Field label={tx('Başladığım', 'Started')} value={started} onChangeText={setStarted} maxLength={10} keyboardType="numbers-and-punctuation" placeholder="GG.AA.YYYY" error={submitted ? startedError : undefined} />
          </View>
          {draft.status === 'played' ? (
            <View style={fStyles.colFlex}>
              <Field label={tx('Bitirdiğim', 'Finished')} value={finished} onChangeText={setFinished} maxLength={10} keyboardType="numbers-and-punctuation" placeholder="GG.AA.YYYY" error={submitted ? finishedError : undefined} />
            </View>
          ) : null}
        </View>
      ) : null}
      <Field label={tx('Oynama süresi (saat)', 'Hours played')} value={hours} onChangeText={(text) => setHours(text.replace(/[^\d.,]/g, ''))} maxLength={8} keyboardType="decimal-pad" placeholder={tx('Örn. 42', 'e.g. 42')} error={hoursError} />
      <Chip label={draft.isFavorite ? tx('♥ Favorilerimden', '♥ Favorite') : tx('♡ Favorilere ekle', '♡ Add to favorites')} active={Boolean(draft.isFavorite)} onPress={() => patch({ isFavorite: draft.isFavorite ? undefined : true })} />
      <Field label={tx('Notum / incelemem', 'My note / review')} value={draft.note || ''} onChangeText={(note) => patch({ note: note || undefined })} maxLength={4000} multiline style={styles.noteInput} placeholder={tx('Ne düşündün?', 'What did you think?')} />
      {draft.summary ? <FText style={fStyles.mutedText}>{draft.summary}</FText> : null}
    </SheetModal>
  );
}

function ImportModal({ tx, onClose, onImport }: { tx: Tx; onClose: () => void; onImport: (result: GamesImportResult) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const result = useMemo(() => (text.trim() ? parseGamesImport(text) : null), [text]);
  const summary = useMemo(() => {
    if (!result) return '';
    const byStatus: Record<GameStatus, number> = { playing: 0, backlog: 0, wishlist: 0, played: 0 };
    result.items.forEach((item) => {
      if (item.status) byStatus[item.status] += 1;
    });
    const parts = GAME_STATUSES.filter((status) => byStatus[status.id]).map((status) => `${byStatus[status.id]} ${tx(status.label, status.labelEn).toLocaleLowerCase('tr-TR')}`);
    const source = result.format === 'own' ? tx('Oyunlar yedeği', 'Games backup') : result.format === 'backloggd' ? tx('Backloggd dosyası', 'Backloggd file') : result.format === 'json' ? tx('JSON dosyası', 'JSON file') : tx('CSV dosyası', 'CSV file');
    return `${source}: ${result.items.length} ${tx('oyun', 'games')} (${parts.join(', ')})${result.skipped ? tx(`; ${result.skipped} satır adı olmadığı için atlanacak`, `; ${result.skipped} rows without a title are skipped`) : ''}.`;
  }, [result, tx]);

  const pickFile = async () => {
    setBusy(true);
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'application/json', 'text/plain', '*/*'], copyToCacheDirectory: true, multiple: false });
      if (picked.canceled || !picked.assets[0]) return;
      const asset = picked.assets[0];
      let size = typeof asset.size === 'number' ? asset.size : undefined;
      if (size === undefined) {
        const info = await FileSystem.getInfoAsync(asset.uri);
        size = info.exists && typeof info.size === 'number' ? info.size : undefined;
      }
      if (size === undefined || size > MAX_IMPORT_FILE_BYTES) {
        setError(size === undefined
          ? tx('Dosyanın boyutu okunamadı; içeriği kopyalayıp “Panodan yapıştır” ile ekleyebilirsin.', 'Could not read the file size; paste its content instead.')
          : tx('Dosya çok büyük (en fazla 5 MB).', 'The file is too large (max 5 MB).'));
        return;
      }
      setText(await FileSystem.readAsStringAsync(asset.uri));
      setError('');
    } catch {
      setError(tx('Dosya okunamadı.', 'Could not read the file.'));
    } finally {
      setBusy(false);
    }
  };

  const paste = async () => {
    try {
      const content = await Clipboard.getStringAsync();
      if (!content.trim()) {
        setError(tx('Pano boş.', 'Clipboard is empty.'));
        return;
      }
      setText(content);
      setError('');
    } catch {
      setError(tx('Panodan okunamadı.', 'Could not read the clipboard.'));
    }
  };

  return (
    <SheetModal
      title={tx('Oyunları içe aktar', 'Import games')}
      onClose={onClose}
      footer={(
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
          <AppButton title={result ? tx(`${result.items.length} oyunu aktar`, `Import ${result.items.length}`) : tx('İçe aktar', 'Import')} onPress={() => result && onImport(result)} disabled={!result} style={fStyles.buttonFlex} />
        </View>
      )}
    >
      <FText style={fStyles.mutedText}>
        {tx(
          'Backloggd’un kendi dışa aktarma özelliği yok. En kolayı bilgisayarda: web uygulamasında Oyunlar → İçe aktar’daki “Betiği kopyala” adımlarıyla listeni indirip orada yükle; oyunlar senkronla buraya da gelir. İndirdiğin .json dosyasını telefona atıp burada da seçebilirsin. Toolkittd eklentisinin dosyaları ve bu ekranın dışa aktarma yedeği de buradan yüklenir.',
          'Backloggd has no export of its own. Easiest on a computer: in the web app go to Games → Import, follow the “Copy script” steps and import there; the games sync here. You can also pick the downloaded .json file here.',
        )}
      </FText>
      <View style={styles.inlineActions}>
        <SmallButton label={tx('Dosya seç', 'Pick file')} icon="document-outline" onPress={() => void pickFile()} disabled={busy} />
        <SmallButton label={tx('Panodan yapıştır', 'Paste')} icon="clipboard-outline" onPress={() => void paste()} disabled={busy} />
        {text ? <SmallButton label={tx('Temizle', 'Clear')} onPress={() => setText('')} /> : null}
      </View>
      {busy ? <ActivityIndicator color={homeColors.accent} /> : null}
      {error ? <Note tone="bad">{error}</Note> : null}
      {text.trim() && !result ? <Note tone="bad">{tx('Bu içerikte oyun bulunamadı. Dosyanın ilk satırında “Title” ya da “Name” sütunu olmalı.', 'No games found. The first row needs a “Title” or “Name” column.')}</Note> : null}
      {result ? <Note>{`${summary} ${tx('Listende zaten olan oyunların yalnızca boş alanları doldurulur, hiçbir şey silinmez.', 'Games already in your list only get their empty fields filled; nothing is deleted.')}`}</Note> : null}
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  search: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: uiRadius.md,
    borderWidth: 1,
    borderColor: homeColors.border,
    backgroundColor: homeColors.row,
    color: homeColors.textPrimary,
    fontFamily: uiFonts.regular,
    fontSize: 15,
  },
  chipScroll: { gap: 6, paddingVertical: 2 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: uiRadius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: homeColors.border },
  bannerText: { flex: 1, color: homeColors.textSecondary, fontSize: 13 },
  empty: { gap: 10 },
  emptyTitle: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold },
  row: { flexDirection: 'row', gap: 12, padding: 10, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  rowMain: { flex: 1, minWidth: 0, gap: 4 },
  rowTitle: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  rowFoot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  quick: { flexDirection: 'row', gap: 6, marginTop: 4 },
  quickBtn: { flex: 1, maxWidth: 56, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: uiRadius.sm, borderWidth: 1, borderColor: homeColors.chipBorder, backgroundColor: homeColors.chip },
  quickPlaying: { borderColor: homeColors.chipActiveBorder, backgroundColor: homeColors.chipActive },
  quickBacklog: { borderColor: homeColors.accent, backgroundColor: 'rgba(247, 199, 122, 0.14)' },
  quickWishlist: { borderColor: 'rgba(126, 140, 255, 0.4)', backgroundColor: 'rgba(126, 140, 255, 0.14)' },
  quickPlayed: { borderColor: 'rgba(76, 201, 160, 0.4)', backgroundColor: homeColors.successSoft },
  fav: { color: '#FF6B8A', fontSize: 14 },
  status: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: homeColors.chipBorder, backgroundColor: homeColors.chip },
  statusText: { color: homeColors.chipText, fontSize: 11, fontFamily: uiFonts.bold },
  statusPlaying: { borderColor: homeColors.chipActiveBorder, backgroundColor: homeColors.chipActive, color: homeColors.chipActiveText },
  statusPlayed: { borderColor: 'rgba(76, 201, 160, 0.4)', backgroundColor: homeColors.successSoft, color: homeColors.successText },
  statusWishlist: { borderColor: 'rgba(126, 140, 255, 0.4)', backgroundColor: 'rgba(126, 140, 255, 0.14)', color: '#C3C9FF' },
  stars: { color: homeColors.accent, fontSize: 14 },
  coverRow: { width: 60, height: 80, borderRadius: uiRadius.sm, backgroundColor: homeColors.chip },
  coverThumb: { width: 42, height: 56, borderRadius: uiRadius.sm, backgroundColor: homeColors.chip },
  coverForm: { width: 84, height: 112, borderRadius: uiRadius.md, backgroundColor: homeColors.chip },
  coverEmpty: { alignItems: 'center', justifyContent: 'center' },
  coverInitials: { color: homeColors.textMuted, fontSize: 16, fontFamily: uiFonts.extrabold },
  results: { gap: 4 },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 6, borderRadius: uiRadius.md },
  resultTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  resultYear: { color: homeColors.textSecondary, fontSize: 13, fontFamily: uiFonts.regular },
  formHead: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  inlineActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  relink: { gap: 8, padding: 10, borderRadius: uiRadius.md, borderWidth: 1, borderColor: homeColors.border, backgroundColor: homeColors.row },
  relinkRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  relinkInput: { flex: 1 },
  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' },
  noteInput: { minHeight: 88, textAlignVertical: 'top' },
  modalOverlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '92%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border, overflow: 'hidden' },
  modalContent: { gap: 12, padding: 18 },
  modalFooter: { paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderTopColor: homeColors.border },
  modalTitle: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center' },
});

const QUICK_ACTIVE: Record<GameStatus, object> = {
  playing: styles.quickPlaying,
  backlog: styles.quickBacklog,
  wishlist: styles.quickWishlist,
  played: styles.quickPlayed,
};
