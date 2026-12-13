import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Image as ExpoImage } from 'expo-image';
import React, { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Chip, ChipRow, Field, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import {
  GAMES_KEY,
  GAMES_STEAM_ACCOUNTS_KEY,
  GAMES_UI_PREFS_KEY,
  GAME_LENGTH_FILTERS,
  GAME_PLAYED_TYPES,
  GAME_SORT_MODES,
  GAME_STATUSES,
  STEAM_ACCOUNT_KINDS,
  applyGameStatus,
  applyIgdbLookup,
  applyIgdbMatch,
  applyPlatformNames,
  applyPlayedType,
  applySteamPlaytime,
  applySteamWishlist,
  backloggdUrl,
  buildGamesJsonExport,
  combineSteamPlaytime,
  computeGameStats,
  countGamesMissingCover,
  createGameId,
  createSteamAccountId,
  findSameGame,
  formatGameHours,
  formatRatingStars,
  formatReleaseCountdown,
  formatReleaseLabel,
  formatTtb,
  gameFromIgdb,
  gameFromSteam,
  gameFromSteamWishlist,
  gameMatchesSearch,
  gameStateLabel,
  gameTitleKey,
  gameTtbHours,
  isUpcomingGame,
  listUpcomingGames,
  mergeImportedGames,
  normalizeGame,
  normalizeGameHours,
  normalizeGames,
  normalizeSteamAccounts,
  normalizeSteamWishlist,
  parseGamesImport,
  parseGamesUiPrefs,
  pickCandidates,
  pickerPlatforms,
  pickGamesToSync,
  pickPlatformIdsToResolve,
  pickRandomGame,
  planSteamPlaytime,
  planSteamWishlist,
  sortGames,
  statusLabel,
  steamAccountsWithLegacy,
  steamHourRaises,
  steamHours,
  steamMinutesSum,
  steamTitle,
  type GameItem,
  type GameLengthFilter,
  type GameStatus,
  type GamesImportResult,
  type IgdbGame,
  type SteamAccount,
  type SteamAccountKind,
  type SteamGame,
  type SteamGoneAction,
  type SteamPlaytimeUpdate,
  type SteamTotal,
  type SteamWishlistGone,
  type SteamWishlistItem,
  type SteamWishlistLink,
} from '@/components/screens/games/gamesCore';
import { GamesServiceError, fetchSteamGames, fetchSteamWishlist, isIgdbConfigured, lookupIgdbGames, lookupIgdbPlatforms, searchIgdbGames } from '@/components/screens/games/igdbClient';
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

// Synced with the web app ('/oyunlar'). '@Games:list' + '@Games:steamAccounts' (synced) + '@Games:uiPrefs' (this device).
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
  const steamStore = usePersistentJson(GAMES_STEAM_ACCOUNTS_KEY, normalizeSteamAccounts);
  const { unreadable } = useStoredUnreadable(GAMES_KEY, 'array');
  const games = store.value;
  const locked = unreadable || !store.hydrated;
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<DialogState>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [steamOpen, setSteamOpen] = useState(false);
  const [syncing, setSyncing] = useState<{ done: number; total: number } | null>(null);
  const mountedRef = useRef(true);
  const syncAbortRef = useRef<AbortController | null>(null);
  const syncAgainRef = useRef(false);
  const autoSyncedRef = useRef(false);
  // Latest list across awaits (store.value of an old render would be stale).
  const gamesRef = useRef(games);
  gamesRef.current = games;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      syncAbortRef.current?.abort();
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
  // Filtering a long list on every keystroke is deferred so typing stays smooth.
  const deferredQuery = useDeferredValue(query);
  const visible = useMemo(
    () => sortGames(games.filter((game) => (statusFilter === 'all' || game.status === statusFilter) && gameMatchesSearch(game, deferredQuery)), sortBy),
    [games, statusFilter, sortBy, deferredQuery],
  );
  const missingCovers = useMemo(() => countGamesMissingCover(games), [games]);
  const upcoming = useMemo(() => listUpcomingGames(games), [games]);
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

  const toggleFavorite = (game: GameItem) => {
    haptic('selection');
    mutate((current) => current.map((item) => {
      if (item.id !== game.id) return item;
      const next: GameItem = { ...item, updatedAt: Date.now() };
      if (item.isFavorite) delete next.isFavorite;
      else next.isFavorite = true;
      return next;
    }));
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

  /**
   * Refreshes IGDB data (cover, release date, time to beat) for games that are due (see pickGamesToSync;
   * `manual` also retries missing covers), then names the platforms imported from Backloggd. Same as the web page.
   */
  const syncFromIgdb = async (manual: boolean) => {
    if (!isIgdbConfigured() || unreadable) return;
    if (syncAbortRef.current) {
      syncAgainRef.current = true;
      return;
    }
    const now = Date.now();
    const due = new Set(pickGamesToSync(gamesRef.current, now).map((game) => game.id));
    const targets = gamesRef.current.filter((game) => due.has(game.id) || (manual && !game.coverUrl && (game.igdbId || game.slug)));
    if (!targets.length && !pickPlatformIdsToResolve(gamesRef.current).length) {
      if (manual) showSnackbar({ message: tx('Güncellenecek yeni IGDB bilgisi yok.', 'Nothing new to fetch from IGDB.') });
      return;
    }
    const controller = new AbortController();
    syncAbortRef.current = controller;
    setSyncing({ done: 0, total: targets.length });
    let changedTotal = 0;
    let platformsSet = 0;
    let failed: unknown = null;
    try {
      for (let offset = 0; offset < targets.length; offset += 50) {
        const batch = targets.slice(offset, offset + 50);
        const { games: results, complete } = await lookupIgdbGames({
          ids: batch.filter((game) => game.igdbId).map((game) => game.igdbId as number),
          slugs: batch.filter((game) => !game.igdbId && game.slug).map((game) => game.slug as string),
        }, tx, controller.signal);
        if (!mountedRef.current) return;
        // An older Worker (no release dates / time to beat yet) must not mark games as done for a month.
        const queried = complete ? new Set(batch.map((game) => game.id)) : undefined;
        const stamp = Date.now();
        const { next, changed } = applyIgdbLookup(gamesRef.current, results, queried, stamp);
        changedTotal += changed;
        gamesRef.current = next;
        store.update((current) => applyIgdbLookup(current, results, queried, stamp).next);
        setSyncing({ done: Math.min(targets.length, offset + 50), total: targets.length });
      }
      const platformIds = pickPlatformIdsToResolve(gamesRef.current);
      if (platformIds.length) {
        const names = await lookupIgdbPlatforms(platformIds, tx, controller.signal);
        if (!mountedRef.current) return;
        const result = applyPlatformNames(gamesRef.current, names, platformIds);
        platformsSet = result.changed;
        gamesRef.current = result.next;
        store.update((current) => applyPlatformNames(current, names, platformIds).next);
      }
    } catch (error) {
      if ((error as { name?: string } | null)?.name !== 'AbortError') failed = error;
    } finally {
      syncAbortRef.current = null;
      if (mountedRef.current) {
        setSyncing(null);
        const parts = [
          changedTotal ? tx(`${changedTotal} oyunun bilgisi`, `${changedTotal} games`) : '',
          platformsSet ? tx(`${platformsSet} oyunun platformu`, `${platformsSet} platforms`) : '',
        ].filter(Boolean);
        if (failed) {
          if (manual) showSnackbar({ message: `${tx('IGDB bilgileri alınamadı', 'Could not reach IGDB')}: ${serviceMessage(failed, tx)}`, tone: 'error' });
        } else if (manual || parts.length) {
          showSnackbar({
            message: parts.length ? tx(`${parts.join(' ve ')} IGDB’den güncellendi.`, `Updated from IGDB: ${parts.join(', ')}.`) : tx('IGDB’de yeni bilgi bulunamadı.', 'No new IGDB data found.'),
            tone: parts.length ? 'success' : undefined,
          });
        }
        if (syncAgainRef.current && !failed) {
          syncAgainRef.current = false;
          void syncFromIgdb(false);
        }
      }
    }
  };

  // Quiet refresh once the list is loaded (new games, upcoming release dates, monthly time-to-beat update).
  useEffect(() => {
    if (!store.hydrated || unreadable || autoSyncedRef.current) return undefined;
    autoSyncedRef.current = true;
    const timer = setTimeout(() => void syncFromIgdb(false), 1200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit, after hydration
  }, [store.hydrated, unreadable]);

  const openSteam = () => {
    // The first Steam version kept one profile on this device; it becomes the first account.
    const seeded = steamAccountsWithLegacy(steamStore.value, prefsStore.value.steamProfile);
    if (seeded !== steamStore.value) steamStore.update(() => seeded);
    setSteamOpen(true);
  };

  const applySteam = (result: SteamApply) => {
    if (unreadable) return;
    const now = Date.now();
    steamStore.update(() => result.accounts);
    const play = applySteamPlaytime(gamesRef.current, result.updates);
    const wish = applySteamWishlist(play.next, result.links, result.goneActions, now);
    const candidates = [
      ...result.additions.map((total, index) => gameFromSteam(total, now - index)),
      ...result.wishlistAdds.map((item) => gameFromSteamWishlist(item, now)),
    ];
    const fresh: GameItem[] = [];
    candidates.forEach((game) => {
      if (!findSameGame(fresh, game) && !findSameGame(wish.next, game)) fresh.push(game);
    });
    const wishAdded = fresh.filter((game) => game.status === 'wishlist').length;
    const playedAdded = fresh.length - wishAdded;
    const next = [...fresh, ...wish.next];
    gamesRef.current = next;
    store.update(() => next);
    setSteamOpen(false);
    haptic('success');
    const parts = [
      play.raised ? tx(`${play.raised} oyunun saati güncellendi`, `${play.raised} games' hours updated`) : '',
      playedAdded ? tx(`${playedAdded} oynadığın oyun eklendi`, `${playedAdded} played games added`) : '',
      wishAdded ? tx(`istek listesine ${wishAdded} oyun eklendi`, `${wishAdded} added to wishlist`) : '',
      wish.linked ? tx(`${wish.linked} oyun Steam istek listesine bağlandı`, `${wish.linked} linked to the Steam wishlist`) : '',
      wish.moved ? tx(`${wish.moved} oyun Oynayacağım’a taşındı`, `${wish.moved} moved to Backlog`) : '',
      wish.removed ? tx(`${wish.removed} oyun silindi`, `${wish.removed} removed`) : '',
    ].filter(Boolean);
    showSnackbar({ message: parts.length ? `Steam: ${parts.join(', ')}.` : tx('Steam: değişecek bir şey yok.', 'Steam: nothing to change.'), tone: parts.length ? 'success' : undefined });
    if (fresh.length) void syncFromIgdb(false);
  };

  // Stable callbacks for the memoized rows; they always call the latest handlers.
  const rowHandlersRef = useRef({ quickStatus, toggleFavorite });
  rowHandlersRef.current = { quickStatus, toggleFavorite };
  const openRow = useCallback((game: GameItem) => setDialog({ mode: 'edit', game }), []);
  const statusRow = useCallback((game: GameItem, status: GameStatus) => rowHandlersRef.current.quickStatus(game, status), []);
  const favoriteRow = useCallback((game: GameItem) => rowHandlersRef.current.toggleFavorite(game), []);

  const startPlaying = (game: GameItem) => {
    setPickerOpen(false);
    quickStatus(game, 'playing');
  };

  const runImport = (result: GamesImportResult) => {
    if (unreadable) return;
    const merge = mergeImportedGames(gamesRef.current, result.items, result.format === 'own');
    gamesRef.current = merge.next;
    store.update(() => merge.next);
    setImportOpen(false);
    haptic('success');
    const parts = [
      tx(`${merge.added} oyun eklendi`, `${merge.added} games added`),
      merge.merged ? tx(`${merge.merged} oyunun eksikleri dolduruldu`, `${merge.merged} games completed`) : '',
      merge.skipped ? tx(`${merge.skipped} kayıt zaten vardı`, `${merge.skipped} already existed`) : '',
    ].filter(Boolean);
    showSnackbar({ message: `${parts.join(', ')}.`, tone: 'success', durationMs: 7000 });
    if (merge.added || merge.merged) void syncFromIgdb(false);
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
      <FlatList
        data={visible}
        keyExtractor={(game) => game.id}
        renderItem={({ item }) => <GameRow game={item} en={en} tx={tx} disabled={locked} onOpen={openRow} onStatus={statusRow} onFavorite={favoriteRow} />}
        contentContainerStyle={fStyles.scrollContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        ListHeaderComponent={(
      <View style={styles.listHeader}>
        <AppHeader title={tx('Oyunlar', 'Games')} icon="game-controller-outline" subtitle={tx('Oynadığın ve oynayacağın oyunlar; Backloggd içe aktarma.', 'Games you play and want to play; Backloggd import.')} />

        {unreadable ? (
          <Note tone="bad">{tx('Kayıtlı oyun listesi okunamadı. Verini korumak için değişiklikler kaydedilmiyor; senkronu bekle ya da Yedekler’den geri yükle.', 'Saved game list could not be read. To protect it nothing is saved.')}</Note>
        ) : null}

        <KpiRow>
          <Kpi label={tx('Oynuyorum', 'Playing')} value={String(stats.byStatus.playing)} tone={stats.byStatus.playing ? 'accent' : undefined} sub={tx(`${stats.byStatus.backlog} oyun sırada`, `${stats.byStatus.backlog} in backlog`)} />
          <Kpi label={tx('Bu yıl bitirilen', 'Finished this year')} value={String(stats.finishedThisYear)} sub={tx(`toplam ${stats.byStatus.played} oynandı`, `${stats.byStatus.played} played in total`)} />
        </KpiRow>
        <KpiRow>
          <Kpi
            label={tx('İstek listesi', 'Wishlist')}
            value={String(stats.byStatus.wishlist)}
            sub={stats.backlogTtb ? tx(`sıradakiler ~${stats.backlogTtb} sa`, `backlog ~${stats.backlogTtb} h`) : undefined}
          />
          <Kpi
            label={tx('Ortalama puanım', 'My average')}
            value={stats.averageRating ? `${stats.averageRating.toLocaleString(en ? 'en-US' : 'tr-TR')} ★` : '--'}
            sub={stats.ratingCount ? tx(`${stats.ratingCount} puanlı oyun`, `${stats.ratingCount} rated`) + (stats.hours ? ` · ${formatGameHours(stats.hours, en)}` : '') : tx('Henüz puan yok', 'No ratings yet')}
          />
        </KpiRow>

        {upcoming.length ? (
          <FinanceSection title={tx('Yakında çıkacaklar', 'Coming soon')} icon="calendar-outline">
            {upcoming.map((game) => {
              const countdown = formatReleaseCountdown(game, Date.now(), en);
              return (
                <Pressable
                  key={game.id}
                  onPress={() => setDialog({ mode: 'edit', game })}
                  disabled={locked}
                  style={({ pressed }) => [styles.result, pressed ? fStyles.pressed : null]}
                  accessibilityRole="button"
                  accessibilityLabel={`${game.title}, ${formatReleaseLabel(game, en)}`}
                >
                  <GameCover game={game} size="thumb" />
                  <View style={styles.rowMain}>
                    <FText style={styles.resultTitle} numberOfLines={2}>{game.title}</FText>
                    <FText style={styles.upcomingText}>{formatReleaseLabel(game, en)}{countdown ? ` · ${countdown}` : ''}</FText>
                  </View>
                </Pressable>
              );
            })}
          </FinanceSection>
        ) : null}

        <FinanceSection
          title={tx('Oyunlarım', 'My games')}
          icon="game-controller-outline"
          actions={(
            <>
              <SmallButton icon="download-outline" onPress={() => setImportOpen(true)} disabled={locked} accessibilityLabel={tx('İçe aktar', 'Import')} />
              <SmallButton icon="share-outline" onPress={() => void exportJson()} disabled={!games.length} accessibilityLabel={tx('Dışa aktar', 'Export')} />
              <SmallButton icon="logo-steam" onPress={openSteam} disabled={locked || !steamStore.hydrated} accessibilityLabel="Steam" />
              <SmallButton icon="dice-outline" onPress={() => setPickerOpen(true)} disabled={locked || (!stats.byStatus.backlog && !stats.byStatus.wishlist)} accessibilityLabel={tx('Ne oynasam?', 'What to play?')} />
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

          {syncing && syncing.total > 0 ? (
            <View style={styles.banner} accessibilityLiveRegion="polite">
              <FText style={styles.bannerText}>
                {tx(`IGDB’den kapak, çıkış tarihi ve bitirme süreleri alınıyor… ${syncing.done}/${syncing.total}`, `Fetching from IGDB… ${syncing.done}/${syncing.total}`)}
              </FText>
              <ActivityIndicator color={homeColors.accent} />
            </View>
          ) : missingCovers > 0 && isIgdbConfigured() ? (
            <View style={styles.banner}>
              <FText style={styles.bannerText}>{tx(`${missingCovers} oyunun kapağı eksik.`, `${missingCovers} games miss a cover.`)}</FText>
              <SmallButton label={tx('IGDB’den tamamla', 'Fill from IGDB')} onPress={() => void syncFromIgdb(true)} disabled={locked || Boolean(syncing)} />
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
        </FinanceSection>
      </View>
        )}
      />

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
      {pickerOpen ? (
        <PickerModal
          tx={tx}
          en={en}
          games={games}
          onClose={() => setPickerOpen(false)}
          onStart={startPlaying}
          onOpen={(game) => {
            setPickerOpen(false);
            setDialog({ mode: 'edit', game });
          }}
        />
      ) : null}
      {steamOpen ? (
        <SteamModal
          tx={tx}
          en={en}
          games={games}
          accounts={steamStore.value}
          onAccounts={(accounts) => steamStore.update(() => accounts)}
          onClose={() => setSteamOpen(false)}
          onApply={applySteam}
        />
      ) : null}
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

/** Memoized: a status change or a search keystroke only re-renders the rows that changed. */
const GameRow = memo(function GameRow({ game, en, tx, disabled, onOpen, onStatus, onFavorite }: {
  game: GameItem;
  en: boolean;
  tx: Tx;
  disabled: boolean;
  onOpen: (game: GameItem) => void;
  onStatus: (game: GameItem, status: GameStatus) => void;
  onFavorite: (game: GameItem) => void;
}) {
  const meta = [game.year ? String(game.year) : '', game.platform || '', game.hours ? formatGameHours(game.hours, en) : ''].filter(Boolean).join(' · ');
  const upcoming = isUpcomingGame(game);
  const countdown = upcoming ? formatReleaseCountdown(game, Date.now(), en) : '';
  const ttb = gameTtbHours(game);
  const extra = upcoming
    ? `${tx('Çıkış', 'Release')}: ${formatReleaseLabel(game, en)}${countdown ? ` · ${countdown}` : ''}`
    : game.status !== 'played' && ttb ? `${tx('Bitirme', 'To beat')} ${formatTtb(ttb, en)}` : '';
  const statusTone = game.status === 'played' ? styles.statusPlayed : game.status === 'playing' ? styles.statusPlaying : game.status === 'wishlist' ? styles.statusWishlist : null;
  return (
    <Pressable
      onPress={() => onOpen(game)}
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
        {extra ? <FText style={upcoming ? styles.upcomingText : fStyles.mutedText} numberOfLines={1}>{extra}</FText> : null}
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
                onPress={() => onStatus(game, item.id)}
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
          <Pressable
            onPress={() => onFavorite(game)}
            disabled={disabled}
            hitSlop={4}
            style={({ pressed }) => [styles.quickBtn, game.isFavorite ? styles.quickFav : null, pressed ? fStyles.pressed : null]}
            accessibilityRole="button"
            accessibilityLabel={game.isFavorite ? tx('Favorilerden çıkar', 'Remove from favorites') : tx('Favorilere ekle', 'Add to favorites')}
            accessibilityState={{ selected: Boolean(game.isFavorite), disabled }}
          >
            <Ionicons name={game.isFavorite ? 'heart' : 'heart-outline'} size={17} color={game.isFavorite ? FAV_COLOR : homeColors.textSecondary} />
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
});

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
            {gameTtbHours(game) ? <FText style={fStyles.mutedText}>{formatTtb(gameTtbHours(game))}</FText> : null}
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
          <GameFacts game={draft} tx={tx} en={en} />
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

const FAV_COLOR = '#FF6B8A';

/** Release date and IGDB time to beat, read-only (kept fresh by the IGDB sync). */
function GameFacts({ game, tx, en }: { game: GameItem; tx: Tx; en: boolean }) {
  const release = formatReleaseLabel(game, en);
  const countdown = isUpcomingGame(game) ? formatReleaseCountdown(game, Date.now(), en) : '';
  const ttb = game.ttb;
  const ttbText = ttb
    ? [
      ttb.hastily ? `${tx('Hikâye', 'Story')} ${formatTtb(ttb.hastily, en)}` : '',
      ttb.normally ? `${tx('Yan görevlerle', 'With extras')} ${formatTtb(ttb.normally, en)}` : '',
      ttb.completely ? `%100 ${formatTtb(ttb.completely, en)}` : '',
    ].filter(Boolean).join(' · ')
    : '';
  if (!release && !ttbText) return null;
  return (
    <View style={styles.facts}>
      {release ? <FText style={fStyles.mutedText}>{`${tx('Çıkış', 'Release')}: ${release}${countdown ? ` · ${countdown}` : ''}`}</FText> : null}
      {ttbText ? <FText style={fStyles.mutedText}>{`${tx('Bitirme', 'To beat')}: ${ttbText}`}</FText> : null}
    </View>
  );
}

type PickerState = { includeWishlist: boolean; length: GameLengthFilter; platform: string };
const toPickFilters = (state: PickerState) => ({ includeWishlist: state.includeWishlist, length: state.length, platform: state.platform || undefined });

/** "Ne oynasam?": a random backlog game (optionally released wishlist games) within the filters. */
function PickerModal({ tx, en, games, onClose, onStart, onOpen }: {
  tx: Tx;
  en: boolean;
  games: GameItem[];
  onClose: () => void;
  onStart: (game: GameItem) => void;
  onOpen: (game: GameItem) => void;
}) {
  const [filters, setFilters] = useState<PickerState>({ includeWishlist: false, length: 'any', platform: '' });
  const platforms = useMemo(() => pickerPlatforms(games), [games]);
  const candidates = useMemo(() => pickCandidates(games, toPickFilters(filters)), [games, filters]);
  const [pickedId, setPickedId] = useState<string | undefined>(() => pickRandomGame(pickCandidates(games, toPickFilters(filters)))?.id);
  const picked = candidates.find((game) => game.id === pickedId);
  const ttb = picked ? gameTtbHours(picked) : undefined;

  const update = (patch: Partial<PickerState>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    const nextCandidates = pickCandidates(games, toPickFilters(next));
    if (!nextCandidates.some((game) => game.id === pickedId)) setPickedId(pickRandomGame(nextCandidates)?.id);
  };

  const again = () => {
    haptic('selection');
    setPickedId(pickRandomGame(candidates, pickedId)?.id);
  };

  return (
    <SheetModal
      title={tx('Ne oynasam?', 'What should I play?')}
      onClose={onClose}
      footer={(
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Başka', 'Another')} variant="secondary" onPress={again} disabled={candidates.length < 2} style={fStyles.buttonFlex} />
          <AppButton title={tx('Oynamaya başla', 'Start playing')} onPress={() => picked && onStart(picked)} disabled={!picked} style={fStyles.buttonFlex} />
        </View>
      )}
    >
      <ChipRow>
        {GAME_LENGTH_FILTERS.map((item) => <Chip key={item.id} label={tx(item.label, item.labelEn)} active={filters.length === item.id} onPress={() => update({ length: item.id })} />)}
      </ChipRow>
      {platforms.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipScroll}>
          <Chip label={tx('Tüm platformlar', 'All platforms')} active={!filters.platform} tone="info" onPress={() => update({ platform: '' })} />
          {platforms.map((name) => <Chip key={name} label={name} active={filters.platform === name} tone="info" onPress={() => update({ platform: name })} />)}
        </ScrollView>
      ) : null}
      <Chip
        label={filters.includeWishlist ? tx('✓ İstek listesi de dahil', '✓ Wishlist included') : tx('İstek listesini de kat', 'Include wishlist')}
        active={filters.includeWishlist}
        onPress={() => update({ includeWishlist: !filters.includeWishlist })}
      />
      {candidates.length ? <FText style={fStyles.mutedText}>{tx(`${candidates.length} oyun arasından seçildi.`, `Picked from ${candidates.length} games.`)}</FText> : null}

      {picked ? (
        <Pressable onPress={() => onOpen(picked)} style={({ pressed }) => [styles.picked, pressed ? fStyles.pressed : null]} accessibilityRole="button" accessibilityHint={tx('Ayrıntıları aç', 'Open details')}>
          <GameCover game={picked} size="form" />
          <View style={styles.rowMain}>
            <FText style={styles.pickedTitle}>{picked.title}</FText>
            <FText style={fStyles.mutedText}>{[picked.year ? String(picked.year) : '', (picked.genres || []).slice(0, 3).join(', ')].filter(Boolean).join(' · ')}</FText>
            <FText style={ttb ? styles.upcomingText : fStyles.mutedText}>{ttb ? `${tx('Bitirme', 'To beat')} ${formatTtb(ttb, en)}` : tx('Bitirme süresi bilinmiyor', 'Length unknown')}</FText>
            {picked.platform || picked.platforms?.length ? <FText style={fStyles.mutedText} numberOfLines={1}>{picked.platform || (picked.platforms || []).slice(0, 5).join(', ')}</FText> : null}
            {picked.summary ? <FText style={fStyles.mutedText} numberOfLines={5}>{picked.summary}</FText> : null}
          </View>
        </Pressable>
      ) : (
        <Note>
          {tx('Bu filtrelere uyan oyun yok.', 'No game fits these filters.')}
          {filters.length !== 'any' ? tx(' Süre filtresi yalnızca IGDB’de bitirme süresi olan oyunlarda çalışır.', ' The length filter needs IGDB time-to-beat data.') : ''}
        </Note>
      )}
    </SheetModal>
  );
}

type SteamApply = {
  accounts: SteamAccount[];
  updates: SteamPlaytimeUpdate[];
  additions: SteamTotal[];
  links: SteamWishlistLink[];
  goneActions: Map<string, SteamGoneAction>;
  wishlistAdds: SteamWishlistItem[];
};

/** One account's answer: played games (+ owned ids) and, for own accounts, the wishlist. */
type SteamFetch = { games?: SteamGame[]; ownedAppIds?: number[]; wishlist?: SteamWishlistItem[]; error?: string; wishlistError?: string };

const isAbort = (reason: unknown) => (reason as { name?: string } | null)?.name === 'AbortError';

const GONE_ACTIONS: { id: SteamGoneAction; label: string; labelEn: string }[] = [
  { id: 'backlog', label: 'Oynayacağım’a taşı', labelEn: 'Move to Backlog' },
  { id: 'remove', label: 'Sil', labelEn: 'Delete' },
  { id: 'keep', label: 'Kalsın', labelEn: 'Keep' },
];

const defaultGoneAction = (gone: SteamWishlistGone): SteamGoneAction => (gone.owned ? 'backlog' : 'keep');

/**
 * Steam: several accounts (own + friends' you play on). Hours are kept per account and summed; on a friend's
 * account only the games you tick count. Own accounts' wishlists are brought into the app's wishlist.
 */
function SteamModal({ tx, en, games, accounts, onAccounts, onClose, onApply }: {
  tx: Tx;
  en: boolean;
  games: GameItem[];
  accounts: SteamAccount[];
  onAccounts: (accounts: SteamAccount[]) => void;
  onClose: () => void;
  onApply: (result: SteamApply) => void;
}) {
  const [form, setForm] = useState<{ label: string; profile: string; kind: SteamAccountKind }>({ label: '', profile: '', kind: 'mine' });
  const [adding, setAdding] = useState(!accounts.length);
  const [progress, setProgress] = useState('');
  const [results, setResults] = useState<Record<string, SteamFetch> | null>(null);
  const [included, setIncluded] = useState<Record<string, number[]>>({});
  const [addSelected, setAddSelected] = useState<Set<number>>(() => new Set());
  const [wishSkipped, setWishSkipped] = useState<Set<number>>(() => new Set());
  const [goneChoice, setGoneChoice] = useState<Record<string, SteamGoneAction>>({});
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const errorText = (reason: unknown) =>
    (reason instanceof GamesServiceError ? reason.message : tx('Steam’e bağlanılamadı. Biraz sonra tekrar dene.', 'Could not reach Steam. Try again later.'));

  const listKeys = useMemo(() => new Set(games.map((game) => gameTitleKey(game.title))), [games]);
  const listAppIds = useMemo(() => new Set(games.flatMap((game) => (game.steamAppId ? [game.steamAppId] : []))), [games]);
  const inList = (game: SteamGame) => listAppIds.has(game.appId) || listKeys.has(gameTitleKey(steamTitle(game.name)));

  const view = useMemo(() => {
    if (!results) return null;
    const effective = accounts.map((account) => (account.kind === 'friend' && included[account.id] ? { ...account, includedAppIds: included[account.id] } : account));
    const fetched = effective.flatMap((account) => (results[account.id]?.games ? [{ account, games: results[account.id].games as SteamGame[] }] : []));
    const play = planSteamPlaytime(games, combineSteamPlaytime(fetched), fetched.map((entry) => entry.account.id), accounts.map((account) => account.id));
    const mine = accounts.filter((account) => account.kind === 'mine');
    const readWishlists = mine.filter((account) => results[account.id]?.wishlist);
    const wish = readWishlists.length
      ? planSteamWishlist(
        games,
        normalizeSteamWishlist(readWishlists.flatMap((account) => results[account.id].wishlist || [])),
        readWishlists.length === mine.length,
        mine.flatMap((account) => results[account.id]?.ownedAppIds || []),
      )
      : null;
    return {
      effective,
      play,
      raises: steamHourRaises(play.updates),
      addable: play.unmatched.filter((total) => steamMinutesSum(total.byAccount) >= 60),
      wish,
      wishPartial: readWishlists.length > 0 && readWishlists.length < mine.length,
    };
  }, [accounts, games, included, results]);

  const addAccount = () => {
    const profile = form.profile.trim();
    if (!profile) return;
    const count = accounts.filter((account) => account.kind === form.kind).length + 1;
    const fallback = form.kind === 'mine' ? tx(`Steam hesabım ${count}`, `My Steam ${count}`) : tx(`Arkadaşımın hesabı ${count}`, `Friend's account ${count}`);
    onAccounts([...accounts, { id: createSteamAccountId(), label: form.label.trim().slice(0, 40) || fallback, profile, kind: form.kind, createdAt: Date.now() }]);
    setForm({ label: '', profile: '', kind: form.kind });
    setAdding(false);
    setResults(null);
  };

  const removeAccount = (account: SteamAccount) => {
    haptic('selection');
    onAccounts(accounts.filter((item) => item.id !== account.id));
    setResults(null);
  };

  const run = async () => {
    if (!accounts.length) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const next: Record<string, SteamFetch> = {};
    for (const [index, account] of accounts.entries()) {
      setProgress(tx(`${account.label} okunuyor (${index + 1}/${accounts.length})…`, `Reading ${account.label} (${index + 1}/${accounts.length})…`));
      const entry: SteamFetch = {};
      try {
        const response = await fetchSteamGames(account.profile, tx, controller.signal);
        entry.games = response.games;
        entry.ownedAppIds = response.ownedAppIds;
      } catch (reason) {
        if (isAbort(reason)) return;
        entry.error = errorText(reason);
      }
      if (account.kind === 'mine') {
        try {
          entry.wishlist = await fetchSteamWishlist(account.profile, tx, controller.signal);
        } catch (reason) {
          if (isAbort(reason)) return;
          entry.wishlistError = errorText(reason);
        }
      }
      next[account.id] = entry;
    }
    setIncluded(Object.fromEntries(accounts.filter((account) => account.kind === 'friend').map((account) => [account.id, account.includedAppIds || []])));
    setAddSelected(new Set());
    setWishSkipped(new Set());
    setGoneChoice({});
    setResults(next);
    setProgress('');
  };

  const toggleIncluded = (accountId: string, appId: number) => {
    haptic('selection');
    setIncluded((current) => {
      const list = current[accountId] || [];
      return { ...current, [accountId]: list.includes(appId) ? list.filter((id) => id !== appId) : [...list, appId] };
    });
  };

  const toggleIn = (setter: (update: (current: Set<number>) => Set<number>) => void, appId: number) => {
    haptic('selection');
    setter((current) => {
      const next = new Set(current);
      if (next.has(appId)) next.delete(appId);
      else next.add(appId);
      return next;
    });
  };

  const apply = () => {
    if (!view) return;
    onApply({
      accounts: view.effective,
      updates: view.play.updates,
      additions: view.addable.filter((total) => addSelected.has(total.appId)),
      links: view.wish?.toLink || [],
      goneActions: new Map((view.wish?.gone || []).map((gone) => [gone.gameId, goneChoice[gone.gameId] || defaultGoneAction(gone)])),
      wishlistAdds: (view.wish?.toAdd || []).filter((item) => !wishSkipped.has(item.appId)),
    });
  };

  const loading = Boolean(progress);
  const friends = view ? accounts.filter((account) => account.kind === 'friend' && results?.[account.id]?.games) : [];

  const checkRow = (key: string | number, checked: boolean, onPress: () => void, title: string, right?: string, tag?: string) => (
    <Pressable
      key={key}
      onPress={onPress}
      style={({ pressed }) => [styles.steamRow, pressed ? fStyles.pressed : null]}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
    >
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={20} color={checked ? homeColors.accent : homeColors.textSecondary} />
      <FText style={styles.steamRowText} numberOfLines={1}>{title}{tag ? <FText style={fStyles.mutedText}>{`  ${tag}`}</FText> : null}</FText>
      {right ? <FText style={fStyles.mutedText}>{right}</FText> : null}
    </Pressable>
  );

  return (
    <SheetModal
      title="Steam"
      onClose={onClose}
      footer={(
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Kapat', 'Close')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
          <AppButton title={tx('Uygula', 'Apply')} onPress={apply} disabled={!view || loading} style={fStyles.buttonFlex} />
        </View>
      )}
    >
      <FText style={fStyles.mutedText}>
        {tx(
          'Birden fazla Steam hesabı ekleyebilirsin. Saatler her hesap için ayrı tutulup toplanır (hiçbir zaman düşürülmez). Arkadaşının hesabında yalnızca senin oynadığını işaretlediğin oyunlar sayılır. Kendi hesaplarının Steam istek listesi buradaki istek listene aktarılır.',
          'Add as many Steam accounts as you use. Hours are kept per account and summed (never lowered). On a friend’s account only the games you tick count. Your own accounts’ Steam wishlists are brought into your wishlist here.',
        )}
      </FText>

      {accounts.map((account) => {
        const result = results?.[account.id];
        const wishText = account.kind === 'mine' && result && !result.error
          ? (result.wishlistError
            ? tx(` · istek listesi okunamadı: ${result.wishlistError}`, ` · wishlist failed: ${result.wishlistError}`)
            : tx(` · istek listesinde ${result.wishlist?.length || 0} oyun`, ` · ${result.wishlist?.length || 0} on wishlist`))
          : '';
        return (
          <View key={account.id} style={styles.relink}>
            <View style={styles.relinkRow}>
              <View style={styles.rowMain}>
                <FText style={styles.rowTitle} numberOfLines={1}>{account.label}</FText>
                <FText style={fStyles.mutedText} numberOfLines={1}>{`${account.kind === 'mine' ? tx('Benim', 'Mine') : tx('Arkadaşımın', 'Friend’s')} · ${account.profile}`}</FText>
              </View>
              <SmallButton icon="trash-outline" danger onPress={() => removeAccount(account)} disabled={loading} accessibilityLabel={tx(`${account.label} hesabını kaldır`, `Remove ${account.label}`)} />
            </View>
            {result ? (
              <FText style={result.error ? styles.steamBad : fStyles.mutedText}>
                {(result.error || tx(`${result.games?.length || 0} oynanmış oyun`, `${result.games?.length || 0} played games`)) + wishText}
              </FText>
            ) : null}
          </View>
        );
      })}

      {adding ? (
        <View style={styles.relink}>
          <TextInput
            style={styles.search}
            value={form.profile}
            onChangeText={(profile) => setForm({ ...form, profile })}
            placeholder={tx('Profil linki ya da SteamID', 'Profile link or SteamID')}
            placeholderTextColor={uiColors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={200}
            accessibilityLabel={tx('Steam profil linki', 'Steam profile link')}
          />
          <TextInput
            style={styles.search}
            value={form.label}
            onChangeText={(label) => setForm({ ...form, label })}
            placeholder={tx('Ad (ör. Ana hesap, Ali’nin hesabı)', 'Name (e.g. Main, Ali’s account)')}
            placeholderTextColor={uiColors.textMuted}
            maxLength={40}
            accessibilityLabel={tx('Hesap adı', 'Account name')}
          />
          <ChipRow>
            {STEAM_ACCOUNT_KINDS.map((kind) => (
              <Chip key={kind.id} label={kind.id === 'mine' ? tx(kind.label, 'Mine') : tx(kind.label, 'Friend’s')} active={form.kind === kind.id} onPress={() => setForm({ ...form, kind: kind.id })} />
            ))}
          </ChipRow>
          <FText style={fStyles.mutedText}>
            {form.kind === 'mine'
              ? tx(STEAM_ACCOUNT_KINDS[0].hint, 'Every game you played counts; its wishlist is brought in too.')
              : tx(STEAM_ACCOUNT_KINDS[1].hint, 'Only the games you mark as yours count.')}
          </FText>
          <View style={fStyles.buttonRow}>
            {accounts.length ? <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={() => setAdding(false)} style={fStyles.buttonFlex} /> : null}
            <AppButton title={tx('Hesabı ekle', 'Add account')} onPress={addAccount} disabled={!form.profile.trim()} style={fStyles.buttonFlex} />
          </View>
        </View>
      ) : (
        <View style={fStyles.buttonRow}>
          {accounts.length < 10 ? <AppButton title={tx('+ Hesap ekle', '+ Add account')} variant="secondary" onPress={() => setAdding(true)} disabled={loading} style={fStyles.buttonFlex} /> : null}
          <AppButton
            title={loading ? tx('Getiriliyor…', 'Fetching…') : results ? tx('Yeniden getir', 'Fetch again') : tx('Hepsini getir', 'Fetch all')}
            onPress={() => void run()}
            disabled={loading || !accounts.length}
            style={fStyles.buttonFlex}
          />
        </View>
      )}
      {progress ? (
        <View style={styles.relinkRow}>
          <ActivityIndicator color={homeColors.accent} />
          <FText style={fStyles.mutedText}>{progress}</FText>
        </View>
      ) : null}
      <FText style={fStyles.mutedText}>
        {tx(
          'Her hesapta Steam → Profil → Profili düzenle → Gizlilik ayarları → “Oyun ayrıntıları” Herkese açık olmalı (istek listesi de buna bağlı).',
          'Each account needs Steam → Edit profile → Privacy settings → “Game details” set to Public (the wishlist follows it).',
        )}
      </FText>

      {view ? (
        <>
          {friends.map((account) => {
            const playedGames = results?.[account.id]?.games || [];
            const chosen = included[account.id] || [];
            return (
              <View key={account.id} style={styles.facts}>
                <FText style={[styles.steamRowText, { fontFamily: uiFonts.bold }]}>
                  {tx(`${account.label}: hangilerini sen oynadın? (${chosen.length}/${playedGames.length})`, `${account.label}: which ones did you play? (${chosen.length}/${playedGames.length})`)}
                </FText>
                <FText style={fStyles.mutedText}>
                  {tx('Steam kimin oynadığını ayırt edemez; işaretlediklerinin saati senin saatine eklenir. Seçimin hatırlanır.', 'Steam can’t tell who played; ticked games add to your hours. Your choice is remembered.')}
                </FText>
                {playedGames.length
                  ? playedGames.map((game) => checkRow(
                    game.appId,
                    chosen.includes(game.appId),
                    () => toggleIncluded(account.id, game.appId),
                    steamTitle(game.name),
                    formatGameHours(steamHours(game.minutes), en),
                    inList(game) ? tx('listende', 'in list') : undefined,
                  ))
                  : <FText style={fStyles.mutedText}>{tx('Bu hesapta oynanmış oyun yok.', 'No played games on this account.')}</FText>}
              </View>
            );
          })}

          <Note>
            {view.raises.length
              ? tx(`${view.raises.length} oyunun saati artacak.`, `${view.raises.length} games will get more hours.`)
              : tx('Listendeki oyunların saatleri zaten güncel.', 'Hours in your list are already up to date.')}
          </Note>
          {view.raises.slice(0, 10).map((update) => (
            <View key={update.gameId} style={styles.steamRow}>
              <FText style={styles.steamRowText} numberOfLines={1}>{update.title}</FText>
              <FText style={fStyles.mutedText}>{`${update.currentHours ? formatGameHours(update.currentHours, en) : '—'} → ${formatGameHours(update.hours, en)}`}</FText>
            </View>
          ))}
          {view.raises.length > 10 ? <FText style={fStyles.mutedText}>{tx(`… ve ${view.raises.length - 10} oyun daha`, `… and ${view.raises.length - 10} more`)}</FText> : null}

          {view.addable.length ? (
            <>
              <View style={styles.relinkRow}>
                <FText style={[styles.steamRowText, { fontFamily: uiFonts.bold }]}>{tx(`Listende olmayan, 1 saatten fazla oynadıkların (${view.addable.length})`, `Not in your list, played over 1 h (${view.addable.length})`)}</FText>
                <SmallButton
                  label={addSelected.size === view.addable.length ? tx('Kaldır', 'None') : tx('Tümü', 'All')}
                  onPress={() => setAddSelected(addSelected.size === view.addable.length ? new Set() : new Set(view.addable.map((total) => total.appId)))}
                />
              </View>
              {view.addable.map((total) => checkRow(
                total.appId,
                addSelected.has(total.appId),
                () => toggleIn(setAddSelected, total.appId),
                steamTitle(total.name),
                formatGameHours(steamHours(steamMinutesSum(total.byAccount)), en),
              ))}
            </>
          ) : null}

          {view.wish ? (
            <View style={styles.facts}>
              <FText style={[styles.steamRowText, { fontFamily: uiFonts.bold }]}>{tx('Steam istek listesi', 'Steam wishlist')}</FText>
              {view.wishPartial ? (
                <FText style={styles.steamBad}>{tx('Bir hesabın istek listesi okunamadı; Steam’den çıkardıkların bu sefer kontrol edilmedi.', 'One wishlist could not be read; removed games were not checked this time.')}</FText>
              ) : null}
              {view.wish.toAdd.length ? (
                <>
                  <FText style={fStyles.mutedText}>
                    {tx(`Listende olmayan ${view.wish.toAdd.length} oyun istek listene eklenecek (istemediklerinin işaretini kaldır):`, `${view.wish.toAdd.length} games will be added to your wishlist (untick the ones you don’t want):`)}
                  </FText>
                  {view.wish.toAdd.map((item) => checkRow(item.appId, !wishSkipped.has(item.appId), () => toggleIn(setWishSkipped, item.appId), steamTitle(item.name)))}
                </>
              ) : <FText style={fStyles.mutedText}>{tx('Steam istek listendeki her oyun zaten listende.', 'Every Steam wishlist game is already in your list.')}</FText>}
              {view.wish.toLink.length ? (
                <FText style={fStyles.mutedText}>{tx(`${view.wish.toLink.length} oyun zaten istek listende; Steam’e bağlanacak.`, `${view.wish.toLink.length} games already on your wishlist will be linked to Steam.`)}</FText>
              ) : null}
              {view.wish.gone.length ? (
                <>
                  <FText style={fStyles.mutedText}>{tx(`Steam istek listenden çıkmış ${view.wish.gone.length} oyun:`, `${view.wish.gone.length} games left your Steam wishlist:`)}</FText>
                  {view.wish.gone.map((gone) => {
                    const choice = goneChoice[gone.gameId] || defaultGoneAction(gone);
                    return (
                      <View key={gone.gameId} style={styles.relink}>
                        <FText style={styles.steamRowText} numberOfLines={1}>
                          {gone.title}{gone.owned ? <FText style={fStyles.mutedText}>{tx('  satın almışsın', '  you bought it')}</FText> : null}
                        </FText>
                        <ChipRow>
                          {GONE_ACTIONS.map((action) => (
                            <Chip key={action.id} label={tx(action.label, action.labelEn)} active={choice === action.id} onPress={() => setGoneChoice({ ...goneChoice, [gone.gameId]: action.id })} />
                          ))}
                        </ChipRow>
                      </View>
                    );
                  })}
                </>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}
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
  listHeader: { gap: 14 },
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
  quickFav: { borderColor: 'rgba(255, 107, 138, 0.45)', backgroundColor: 'rgba(255, 107, 138, 0.14)' },
  upcomingText: { color: homeColors.accent, fontSize: 12, fontFamily: uiFonts.bold },
  facts: { gap: 2 },
  picked: { flexDirection: 'row', gap: 12, padding: 10, borderRadius: uiRadius.lg, borderWidth: 1, borderColor: homeColors.rowBorder, backgroundColor: homeColors.row },
  pickedTitle: { color: homeColors.textPrimary, fontSize: 17, fontFamily: uiFonts.extrabold },
  steamRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 6, paddingHorizontal: 8, borderRadius: uiRadius.sm, backgroundColor: homeColors.row },
  steamRowText: { flex: 1, color: homeColors.textPrimary, fontSize: 13 },
  steamBad: { color: homeColors.dangerText, fontSize: 12 },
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
