import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  Animated,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

import {
  CEKILIS_LABELED_SLICE_LIMIT,
  CEKILIS_MAX_WEIGHT,
  CEKILIS_SPIN_DURATION_MS,
  appendNamesToText,
  buildCandidates,
  capHistory,
  computeSpinTarget,
  computeWheelSlices,
  countLegacyCinemaLines,
  createDrawId,
  formatChancePercent,
  getSliceIndexAtRotation,
  getTotalWeight,
  mod360,
  normalizeNameKey,
  parseCountInput,
  parseEntries,
  pickWeightedIndex,
  pickWeightedUnique,
  removeNamesFromText,
  setNameWeightInText,
  simplifyLegacyCinemaLines,
  spinEasing,
  type CekilisCandidate,
  type WheelSlice,
} from '@/components/screens/cekilis/cekilisCore';
import { CekilisCinemaImportModal, type CinemaImportPick } from '@/components/screens/cekilis/CekilisCinemaImportModal';
import {
  CEKILIS_STATE_KEY,
  getDefaultCekilisState,
  loadHapticsEnabled,
  mergeCekilisStates,
  onCekilisStoragePatched,
  persistCekilisState,
  readStoredCekilisState,
  registerCekilisLiveState,
  saveHapticsEnabled,
  setCekilisSpinActive,
  updateCekilisState,
  waitForCekilisWrites,
  type CekilisHistoryItem,
  type CekilisState,
  type DrawMode,
} from '@/components/screens/cekilis/cekilisState';
import { styles } from '@/components/screens/cekilis/cekilisStyles';
import { CK_GUTTER, ckColors } from '@/components/screens/cekilis/cekilisTheme';
import { CekilisWheel, SpinTicker, type SpinTickerHandle } from '@/components/screens/cekilis/CekilisWheel';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiGroupColors, uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { haptic } from '@/utils/haptics';

const SAVE_DEBOUNCE_MS = 500;
/** Haptic ticks follow slice passes but never faster than this. */
const MIN_HAPTIC_INTERVAL_MS = 90;
const MIN_TICKER_INTERVAL_MS = 40;

type SpinRun = {
  drawId: string;
  candidates: CekilisCandidate[];
  slices: WheelSlice[];
  from: number;
  to: number;
  startedAt: number;
  duration: number;
  lastIndex: number;
  lastHapticAt: number;
  lastTickerAt: number;
  raf: number | null;
  fallback: ReturnType<typeof setTimeout> | null;
  animation: Animated.CompositeAnimation | null;
};

const getRestingRotation = (state: CekilisState) => {
  if (state.lastDrawMode !== 'wheel' || !state.winners[0]) return 0;
  const candidates = buildCandidates(parseEntries(state.entries), state.duplicateMode || 'weighted');
  const index = candidates.findIndex((item) => item.key === normalizeNameKey(state.winners[0]));
  if (index < 0) return 0;
  const slices = computeWheelSlices(candidates.map((item) => item.weight));
  return mod360(-slices[index].mid);
};

export default function CekilisScreen() {
  const { tx, language } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const { width } = useWindowDimensions();
  const dateLocale = language === 'en' ? 'en-US' : 'tr-TR';

  const [state, setState] = useState<CekilisState>(getDefaultCekilisState);
  const [loaded, setLoaded] = useState(false);
  const [spin, setSpin] = useState<{ drawId: string; candidates: CekilisCandidate[] } | null>(null);
  const [entriesView, setEntriesView] = useState<'list' | 'weights'>('list');
  const [cinemaVisible, setCinemaVisible] = useState(false);
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  const [renameTarget, setRenameTarget] = useState<CekilisHistoryItem | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const stateRef = useRef(state);
  stateRef.current = state;
  const hapticsRef = useRef(hapticsEnabled);
  hapticsRef.current = hapticsEnabled;
  const mountedRef = useRef(true);
  const loadedRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<CekilisState | null>(null);
  const persistNowRef = useRef(false);
  const lastPersistedJsonRef = useRef('');
  const lastPersistedEntriesRef = useRef('');
  const reloadPendingRef = useRef(false);
  const rotationValue = useRef(new Animated.Value(0)).current;
  const rotationRef = useRef(0);
  const runRef = useRef<SpinRun | null>(null);
  const tickerRef = useRef<SpinTickerHandle | null>(null);

  const spinning = spin !== null;
  const duplicateMode = state.duplicateMode || 'weighted';
  const parsedLines = useMemo(() => parseEntries(state.entries), [state.entries]);
  const candidates = useMemo(() => buildCandidates(parsedLines, duplicateMode), [parsedLines, duplicateMode]);
  const totalWeight = getTotalWeight(candidates);
  const duplicateLineCount = parsedLines.length - buildCandidates(parsedLines, 'unique').length;
  const hasCustomWeights = parsedLines.some((line) => line.explicitWeight);
  const legacyCinemaLineCount = useMemo(() => countLegacyCinemaLines(state.entries), [state.entries]);
  const existingKeys = useMemo(() => new Set(candidates.map((item) => item.key)), [candidates]);
  const wheelCandidates = spin ? spin.candidates : candidates;
  const history = useMemo(
    () => (state.history || []).filter((item) => item && typeof item === 'object' && typeof item.id === 'string'),
    [state.history],
  );
  const savedCount = history.filter((item) => item.saved).length;
  const unsavedCount = history.length - savedCount;

  const winnerCount = Math.max(1, parseCountInput(state.winnerCount, 1));
  const backupCount = Math.max(0, parseCountInput(state.backupCount, 0));
  const requestedTotal = winnerCount + backupCount;
  const normalShortage = state.drawMode === 'normal' && candidates.length > 0 && requestedTotal > candidates.length;

  const resultHidden = spinning && spin?.drawId === state.lastDrawId;
  const hasResult = !resultHidden && state.winners.length > 0;
  const winnerKey = hasResult && state.lastDrawMode === 'wheel' && state.drawMode === 'wheel' ? normalizeNameKey(state.winners[0]) : null;
  const highlightKey = winnerKey && candidates.some((item) => item.key === winnerKey) ? winnerKey : null;

  const wheelSize = Math.max(240, Math.min(400, width - (CK_GUTTER * 4)));

  // -------------------------------------------------------------------------------------------
  // Persistence: load, debounced save (flushed on unmount / background), cloud reload.
  // -------------------------------------------------------------------------------------------

  const flushSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    const json = JSON.stringify(pending);
    if (json === lastPersistedJsonRef.current) return;
    lastPersistedJsonRef.current = json;
    lastPersistedEntriesRef.current = pending.entries;
    void persistCekilisState(pending);
  }, []);

  const applyLoadedState = useCallback((next: CekilisState) => {
    lastPersistedJsonRef.current = JSON.stringify(next);
    lastPersistedEntriesRef.current = next.entries;
    setState(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        await waitForCekilisWrites();
        const result = await readStoredCekilisState();
        if (cancelled) return;
        if (!result.ok) {
          // Stored data exists but is unreadable: stay read-only (nothing is saved) so it is never overwritten.
          showSnackbar({ message: tx('Çekiliş verisi okunamadı; veriyi korumak için değişiklikler kaydedilmeyecek.', 'Raffle data could not be read; changes will not be saved to protect your data.'), tone: 'error' });
          return;
        }
        const next = result.state;
        const resting = getRestingRotation(next);
        rotationRef.current = resting;
        rotationValue.setValue(resting);
        applyLoadedState(next);
        loadedRef.current = true;
        setLoaded(true);
      } catch (error) {
        console.error('Çekiliş verisi yüklenirken hata:', error);
      }
    })();
    loadHapticsEnabled().then((enabled) => { if (!cancelled) setHapticsEnabled(enabled); });
    return () => {
      cancelled = true;
    };
    // Load once on mount; a language change must not re-read storage over unsaved edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyLoadedState, rotationValue]);

  useEffect(() => {
    if (!loadedRef.current) return;
    pendingRef.current = state;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    if (persistNowRef.current) {
      persistNowRef.current = false;
      flushSave();
      return;
    }
    saveTimerRef.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
  }, [state, flushSave]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') flushSave();
    });
    return () => subscription.remove();
  }, [flushSave]);

  const reloadFromStorage = useCallback(async () => {
    if (runRef.current) {
      reloadPendingRef.current = true;
      return;
    }
    try {
      await waitForCekilisWrites();
      const result = await readStoredCekilisState();
      if (!mountedRef.current || runRef.current) {
        if (runRef.current) reloadPendingRef.current = true;
        return;
      }
      // Unreadable stored data: keep what is shown (and keep saving blocked if it never loaded).
      if (!result.ok) return;
      const cloud = result.state;
      if (!loadedRef.current) {
        // Recovered after a failed first read.
        applyLoadedState(cloud);
        loadedRef.current = true;
        setLoaded(true);
        return;
      }
      const local = stateRef.current;
      let base: CekilisState | null = null;
      try {
        base = lastPersistedJsonRef.current ? (JSON.parse(lastPersistedJsonRef.current) as CekilisState) : null;
      } catch {
        base = null;
      }
      lastPersistedJsonRef.current = JSON.stringify(cloud);
      lastPersistedEntriesRef.current = cloud.entries;
      // Edits not saved yet (typing, weights, counts, mode...) are kept field by field; everything
      // else follows the newer cloud copy. The merged result is saved by the normal debounce.
      setState(base ? mergeCekilisStates(base, local, cloud) : cloud);
    } catch (error) {
      console.error('Çekiliş verisi yenilenirken hata:', error);
    }
  }, [applyLoadedState]);

  useCloudDataReload([CEKILIS_STATE_KEY], () => {
    void reloadFromStorage();
  });

  // A late "Geri al" from an earlier screen instance may patch storage after this one loaded.
  useEffect(() => onCekilisStoragePatched(() => {
    void reloadFromStorage();
  }), [reloadFromStorage]);

  useEffect(() => {
    const unregister = registerCekilisLiveState((updater) => setState(updater));
    return () => {
      mountedRef.current = false;
      const run = runRef.current;
      runRef.current = null;
      if (run) {
        if (run.raf !== null) cancelAnimationFrame(run.raf);
        if (run.fallback) clearTimeout(run.fallback);
        run.animation?.stop();
      }
      // The result was saved when the spin started; flush any pending edit now.
      if (loadedRef.current) {
        pendingRef.current = stateRef.current;
        flushSave();
      }
      unregister();
      setCekilisSpinActive(false);
    };
  }, [flushSave]);

  const toggleHaptics = () => {
    const next = !hapticsEnabled;
    setHapticsEnabled(next);
    saveHapticsEnabled(next);
    if (next) haptic('selection');
  };

  /** Every vibration of this screen respects the "Titreşim" toggle. */
  const buzz = () => {
    if (hapticsRef.current) haptic('selection');
  };

  // -------------------------------------------------------------------------------------------
  // Draws
  // -------------------------------------------------------------------------------------------

  const buildHistoryItem = (mode: DrawMode, winners: string[], backups: string[], entryCount: number, entriesSnapshot: string): CekilisHistoryItem => ({
    id: createDrawId(),
    mode,
    createdAt: Date.now(),
    winners,
    backups,
    entryCount,
    duplicateMode,
    entriesSnapshot,
    saved: false,
  });

  /** Saves the result and its history entry immediately (no debounce). */
  const commitDraw = (item: CekilisHistoryItem) => {
    persistNowRef.current = true;
    setState((prev) => ({
      ...prev,
      drawMode: item.mode,
      winners: item.winners,
      backups: item.backups,
      wheelResult: item.winners.length ? `Kazanan: ${item.winners.join(', ')}` : null,
      lastDrawId: item.id,
      lastDrawMode: item.mode,
      lastDrawAt: item.createdAt,
      history: capHistory([item, ...(prev.history || [])]),
    }));
  };

  const runNormalDraw = (entriesText = state.entries) => {
    if (runRef.current) return;
    const pool = buildCandidates(parseEntries(entriesText), duplicateMode);
    if (pool.length === 0) {
      showSnackbar({ message: tx('Önce katılımcı ekle.', 'Add some entries first.'), tone: 'error' });
      return;
    }
    if (requestedTotal > pool.length) {
      showSnackbar({
        message: tx(
          `${winnerCount} asıl + ${backupCount} yedek için en az ${requestedTotal} farklı isim gerekli (şu an ${pool.length}).`,
          `${winnerCount} winners + ${backupCount} backups need at least ${requestedTotal} different names (now ${pool.length}).`,
        ),
        tone: 'error',
      });
      return;
    }
    const chosen = pickWeightedUnique(pool, requestedTotal).map((item) => item.name);
    const item = buildHistoryItem('normal', chosen.slice(0, winnerCount), chosen.slice(winnerCount), pool.length, entriesText);
    commitDraw(item);
    if (hapticsRef.current) haptic('success');
    AccessibilityInfo.announceForAccessibility(`${tx('Kazanan', 'Winner')}: ${item.winners.join(', ')}`);
  };

  const finishSpin = (run: SpinRun) => {
    if (runRef.current !== run) return;
    runRef.current = null;
    if (run.raf !== null) cancelAnimationFrame(run.raf);
    if (run.fallback) clearTimeout(run.fallback);
    rotationRef.current = run.to;
    rotationValue.setValue(run.to);
    const winnerName = run.candidates[getSliceIndexAtRotation(run.to, run.slices)]?.name || '';
    tickerRef.current?.setText(winnerName);
    setSpin(null);
    setCekilisSpinActive(false);
    if (hapticsRef.current) haptic('success');
    AccessibilityInfo.announceForAccessibility(`${tx('Kazanan', 'Winner')}: ${winnerName}`);
    if (reloadPendingRef.current) {
      reloadPendingRef.current = false;
      void reloadFromStorage();
    }
  };

  const spinFrame = (run: SpinRun) => {
    if (runRef.current !== run) return;
    const now = Date.now();
    const progress = Math.min(1, Math.max(0, (now - run.startedAt) / run.duration));
    const angle = run.from + ((run.to - run.from) * spinEasing(progress));
    const index = getSliceIndexAtRotation(angle, run.slices);
    if (index !== run.lastIndex) {
      run.lastIndex = index;
      if (now - run.lastTickerAt >= MIN_TICKER_INTERVAL_MS || progress > 0.9) {
        run.lastTickerAt = now;
        tickerRef.current?.setText(run.candidates[index]?.name || '');
      }
      if (hapticsRef.current && now - run.lastHapticAt >= MIN_HAPTIC_INTERVAL_MS) {
        run.lastHapticAt = now;
        haptic('selection');
      }
    }
    if (progress < 1) run.raf = requestAnimationFrame(() => spinFrame(run));
  };

  const spinWheel = (entriesText = state.entries) => {
    if (runRef.current) return;
    const pool = buildCandidates(parseEntries(entriesText), duplicateMode);
    if (pool.length < 2) {
      showSnackbar({ message: tx('Çark için en az 2 farklı isim gerekli.', 'The wheel needs at least 2 different names.'), tone: 'error' });
      return;
    }
    const slices = computeWheelSlices(pool.map((item) => item.weight));
    // The winner is decided and saved now; the animation only reveals it.
    const winnerIndex = pickWeightedIndex(pool.map((item) => item.weight));
    const from = rotationRef.current;
    const { rotation: to } = computeSpinTarget(from, slices[winnerIndex]);
    const item = buildHistoryItem('wheel', [pool[winnerIndex].name], [], pool.length, entriesText);
    commitDraw(item);
    setCekilisSpinActive(true);
    const run: SpinRun = {
      drawId: item.id,
      candidates: pool,
      slices,
      from,
      to,
      startedAt: Date.now(),
      duration: CEKILIS_SPIN_DURATION_MS,
      lastIndex: -1,
      lastHapticAt: 0,
      lastTickerAt: 0,
      raf: null,
      fallback: null,
      animation: null,
    };
    runRef.current = run;
    setSpin({ drawId: item.id, candidates: pool });
    // Continue from the current angle (never snap back to 0).
    rotationValue.setValue(from);
    const animation = Animated.timing(rotationValue, {
      toValue: to,
      duration: CEKILIS_SPIN_DURATION_MS,
      easing: spinEasing,
      useNativeDriver: true,
    });
    run.animation = animation;
    // Reveal whether or not the animation finished; finishSpin ignores stale runs.
    animation.start(() => finishSpin(run));
    run.raf = requestAnimationFrame(() => spinFrame(run));
    run.fallback = setTimeout(() => finishSpin(run), CEKILIS_SPIN_DURATION_MS + 800);
  };

  const runPrimary = () => {
    if (state.drawMode === 'wheel') spinWheel();
    else runNormalDraw();
  };

  const removeWinnersAndRedraw = () => {
    if (runRef.current || !state.winners.length) return;
    const keys = new Set(state.winners.map(normalizeNameKey));
    const before = state.entries;
    const removedLines = before.split('\n').filter((raw) => {
      const line = parseEntries(raw)[0];
      return line ? keys.has(line.key) : false;
    });
    const { text: after, removed } = removeNamesFromText(before, keys);
    if (!removed) {
      showSnackbar(tx('Kazanan artık listede değil.', 'The winner is no longer in the list.'));
      return;
    }
    setState((prev) => ({ ...prev, entries: after }));
    showSnackbar({
      message: state.winners.length === 1
        ? tx(`"${state.winners[0]}" listeden çıkarıldı.`, `"${state.winners[0]}" removed from the list.`)
        : tx(`${state.winners.length} kazanan listeden çıkarıldı.`, `${state.winners.length} winners removed from the list.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => updateCekilisState((prev) => {
          if (prev.entries === after) return { ...prev, entries: before };
          const present = new Set(parseEntries(prev.entries).map((line) => line.key));
          const restored = removedLines.filter((raw) => {
            const line = parseEntries(raw)[0];
            return line ? !present.has(line.key) : false;
          });
          if (!restored.length) return prev;
          const base = prev.entries.replace(/\s+$/, '');
          return { ...prev, entries: base ? `${base}\n${restored.join('\n')}` : restored.join('\n') };
        }),
      },
    });
    const remaining = buildCandidates(parseEntries(after), duplicateMode);
    if (state.drawMode === 'wheel') {
      if (remaining.length >= 2) spinWheel(after);
      // Too few names left to spin: the removed winner must not stay on screen as the result.
      else setState((prev) => ({ ...prev, winners: [], backups: [], wheelResult: null }));
    } else if (remaining.length >= requestedTotal) {
      runNormalDraw(after);
    } else {
      setState((prev) => ({ ...prev, winners: [], backups: [], wheelResult: null }));
    }
  };

  const clearResult = () => {
    if (runRef.current) return;
    setState((prev) => ({ ...prev, winners: [], backups: [], wheelResult: null, lastDrawId: undefined }));
  };

  const resultText = () => {
    const date = new Date(state.lastDrawAt || Date.now()).toLocaleString(dateLocale);
    const lines = [`${tx('Çekiliş sonucu', 'Draw result')} (${state.lastDrawMode === 'wheel' ? tx('çark', 'wheel') : tx('normal', 'normal')}) · ${date}`];
    if (state.winners.length === 1) lines.push(`${tx('Kazanan', 'Winner')}: ${state.winners[0]}`);
    else if (state.winners.length > 1) {
      lines.push(`${tx('Kazananlar', 'Winners')}:`);
      state.winners.forEach((name, index) => lines.push(`${index + 1}. ${name}`));
    }
    if (state.backups.length) {
      lines.push(`${tx('Yedekler', 'Backups')}:`);
      state.backups.forEach((name, index) => lines.push(`${index + 1}. ${name}`));
    }
    return lines.join('\n');
  };

  const shareText = async (message: string) => {
    try {
      await Share.share({ message });
    } catch {
      showSnackbar({ message: tx('Paylaşılamadı.', 'Could not share.'), tone: 'error' });
    }
  };

  const copyToClipboard = async (message: string, successText: string) => {
    try {
      await Clipboard.setStringAsync(message);
      showSnackbar({ message: successText, tone: 'success' });
    } catch {
      showSnackbar({ message: tx('Kopyalanamadı.', 'Could not copy.'), tone: 'error' });
    }
  };

  // -------------------------------------------------------------------------------------------
  // List editing
  // -------------------------------------------------------------------------------------------

  const exportList = () => {
    const payload = state.entries.split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
    if (!payload) return;
    Alert.alert(tx('Listeyi dışa aktar', 'Export list'), tx(`${payload.split('\n').length} satır`, `${payload.split('\n').length} lines`), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      { text: tx('Kopyala', 'Copy'), onPress: () => { void copyToClipboard(payload, tx('Liste kopyalandı.', 'List copied.')); } },
      { text: tx('Paylaş', 'Share'), onPress: () => { void shareText(payload); } },
    ]);
  };

  const clearList = () => {
    if (runRef.current || !state.entries.trim()) return;
    Alert.alert(
      tx('Liste temizlensin mi?', 'Clear the list?'),
      tx('Katılımcı listesi ve ekrandaki sonuç temizlenir. Geçmiş ve ayarlar korunur.', 'The entry list and the current result are cleared. History and settings are kept.'),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        {
          text: tx('Temizle', 'Clear'),
          style: 'destructive',
          onPress: () => {
            const current = stateRef.current;
            const snapshot = { entries: current.entries, winners: current.winners, backups: current.backups, wheelResult: current.wheelResult, lastDrawId: current.lastDrawId };
            setState((prev) => ({ ...prev, entries: '', winners: [], backups: [], wheelResult: null, lastDrawId: undefined }));
            showSnackbar({
              message: tx('Liste temizlendi.', 'List cleared.'),
              action: { label: tx('Geri al', 'Undo'), onAction: () => updateCekilisState((prev) => (prev.entries.trim() ? prev : { ...prev, ...snapshot })) },
            });
          },
        },
      ],
    );
  };

  const setWeight = (key: string, weight: number) => {
    if (runRef.current) return;
    const next = Math.min(CEKILIS_MAX_WEIGHT, Math.max(1, weight));
    buzz();
    setState((prev) => ({ ...prev, entries: setNameWeightInText(prev.entries, key, next) }));
  };

  const importCinema = (picks: CinemaImportPick[]) => {
    if (runRef.current) return;
    const before = state.entries;
    const { text: after, added } = appendNamesToText(before, picks.map((pick) => pick.title));
    setCinemaVisible(false);
    if (!added) {
      showSnackbar(tx('Bu başlıkların hepsi zaten listede.', 'All of these titles are already in the list.'));
      return;
    }
    const currentKeys = new Set(parseEntries(after).map((line) => line.key));
    setState((prev) => {
      const links: Record<string, string> = {};
      Object.entries(prev.cinemaLinks || {}).forEach(([key, id]) => { if (currentKeys.has(key)) links[key] = id; });
      picks.forEach((pick) => { links[normalizeNameKey(pick.title)] = pick.id; });
      return { ...prev, entries: after, cinemaLinks: links };
    });
    showSnackbar({
      message: tx(`${added} başlık listeye eklendi.`, `${added} titles added to the list.`),
      tone: 'success',
      action: { label: tx('Geri al', 'Undo'), onAction: () => updateCekilisState((prev) => (prev.entries === after ? { ...prev, entries: before } : prev)) },
    });
  };

  /** Replaces the whole list with the filtered cinema titles (same as the web); undoable. */
  const replaceWithCinema = (picks: CinemaImportPick[]) => {
    if (runRef.current || picks.length === 0) return;
    const before = state.entries;
    const beforeLinks = state.cinemaLinks || {};
    const after = picks.map((pick) => pick.title).join('\n');
    const links: Record<string, string> = {};
    picks.forEach((pick) => { links[normalizeNameKey(pick.title)] = pick.id; });
    setCinemaVisible(false);
    setState((prev) => ({ ...prev, entries: after, cinemaLinks: links }));
    showSnackbar({
      message: tx(`Liste ${picks.length} başlıkla değiştirildi.`, `List replaced with ${picks.length} titles.`),
      tone: 'success',
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => updateCekilisState((prev) => (prev.entries === after ? { ...prev, entries: before, cinemaLinks: beforeLinks } : prev)),
      },
    });
  };

  const simplifyLegacyLines = () => {
    if (runRef.current) return;
    const before = state.entries;
    const after = simplifyLegacyCinemaLines(before);
    setState((prev) => ({ ...prev, entries: after }));
    showSnackbar({
      message: tx(`${legacyCinemaLineCount} sinema satırı sadeleştirildi.`, `${legacyCinemaLineCount} cinema lines simplified.`),
      action: { label: tx('Geri al', 'Undo'), onAction: () => updateCekilisState((prev) => (prev.entries === after ? { ...prev, entries: before } : prev)) },
    });
  };

  // -------------------------------------------------------------------------------------------
  // History
  // -------------------------------------------------------------------------------------------

  const getHistoryEntries = (item: CekilisHistoryItem) => {
    const fallback = [...(item.winners || []), ...(item.backups || [])].filter(Boolean).join('\n');
    return item.entriesSnapshot?.trim() ? item.entriesSnapshot : fallback;
  };

  const applyHistoryEntries = (item: CekilisHistoryItem) => {
    if (runRef.current) return;
    const entries = getHistoryEntries(item);
    if (!entries) return;
    const current = stateRef.current;
    const snapshot = { entries: current.entries, winners: current.winners, backups: current.backups, wheelResult: current.wheelResult, lastDrawId: current.lastDrawId, drawMode: current.drawMode };
    setState((prev) => ({ ...prev, drawMode: item.mode === 'wheel' ? 'wheel' : 'normal', entries, winners: [], backups: [], wheelResult: null, lastDrawId: undefined }));
    showSnackbar({
      message: tx('Çekilişin listesi geri yüklendi.', 'Draw list restored.'),
      action: { label: tx('Geri al', 'Undo'), onAction: () => updateCekilisState((prev) => (prev.entries === entries ? { ...prev, ...snapshot } : prev)) },
    });
  };

  const requestRestore = (item: CekilisHistoryItem) => {
    const entries = getHistoryEntries(item);
    if (!entries || runRef.current) return;
    if (state.entries.trim() && state.entries.trim() !== entries.trim()) {
      Alert.alert(
        tx('Katılımcı listesi değiştirilsin mi?', 'Replace the entry list?'),
        tx(`Mevcut ${parsedLines.length} satırlık liste bu çekilişin listesiyle değiştirilecek. "Geri al" ile dönebilirsin.`, `The current ${parsedLines.length}-line list will be replaced. You can undo it.`),
        [
          { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
          { text: tx('Değiştir', 'Replace'), onPress: () => applyHistoryEntries(item) },
        ],
      );
      return;
    }
    applyHistoryEntries(item);
  };

  const toggleSaved = (id: string) => {
    buzz();
    setState((prev) => ({ ...prev, history: (prev.history || []).map((item) => (item.id === id ? { ...item, saved: !item.saved } : item)) }));
  };

  const commitRename = () => {
    const target = renameTarget;
    setRenameTarget(null);
    if (!target) return;
    const clean = renameDraft.replace(/\s+/g, ' ').trim().slice(0, 60);
    setState((prev) => ({
      ...prev,
      history: (prev.history || []).map((item) => {
        if (item.id !== target.id) return item;
        if (!clean) {
          const next = { ...item };
          delete next.label;
          return next;
        }
        // Naming a draw also saves it, so it is never pruned automatically.
        return { ...item, label: clean, saved: true };
      }),
    }));
  };

  const restoreHistoryItems = (items: CekilisHistoryItem[]) => updateCekilisState((prev) => {
    const current = prev.history || [];
    const ids = new Set(current.map((item) => item.id));
    const missing = items.filter((item) => !ids.has(item.id));
    if (!missing.length) return prev;
    return { ...prev, history: capHistory([...current, ...missing]) };
  });

  const deleteHistoryItem = (id: string) => {
    const removed = history.filter((item) => item.id === id);
    setState((prev) => ({ ...prev, history: (prev.history || []).filter((item) => item.id !== id) }));
    if (removed.length) {
      showSnackbar({
        message: tx('Çekiliş geçmişten silindi.', 'Draw deleted from history.'),
        action: { label: tx('Geri al', 'Undo'), onAction: () => restoreHistoryItems(removed) },
      });
    }
  };

  const clearUnsavedHistory = () => {
    const removed = history.filter((item) => !item.saved && item.id !== spin?.drawId);
    if (!removed.length) return;
    const ids = new Set(removed.map((item) => item.id));
    setState((prev) => ({ ...prev, history: (prev.history || []).filter((item) => !ids.has(item.id)) }));
    showSnackbar({
      message: tx(`${removed.length} kayıtsız çekiliş temizlendi.`, `${removed.length} unsaved draws cleared.`),
      action: { label: tx('Geri al', 'Undo'), onAction: () => restoreHistoryItems(removed) },
    });
  };

  // -------------------------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------------------------

  const setCount = (field: 'winnerCount' | 'backupCount', value: number) => {
    const min = field === 'winnerCount' ? 1 : 0;
    buzz();
    setState((prev) => ({ ...prev, [field]: String(Math.min(99, Math.max(min, value))) }));
  };

  const segment = <T extends string>(options: { value: T; label: string }[], selected: T, onSelect: (value: T) => void, small = false, label?: string) => (
    <View style={styles.segmented} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((option) => {
        const active = option.value === selected;
        return (
          <Pressable
            key={option.value}
            onPress={() => { if (!active) { buzz(); onSelect(option.value); } }}
            disabled={spinning}
            accessibilityRole="radio"
            accessibilityState={{ checked: active, disabled: spinning }}
            style={({ pressed }) => [styles.segment, small && styles.segmentSmall, active && styles.segmentActive, pressed && styles.pressed, spinning && !active && styles.disabled]}
          >
            <Text style={[styles.segmentText, small && styles.segmentTextSmall, active && styles.segmentTextActive]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier} numberOfLines={1}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  const stepper = (value: number, min: number, max: number, onChange: (value: number) => void, label: string) => (
    <View style={styles.stepper} accessibilityLabel={label}>
      <Pressable
        onPress={() => onChange(value - 1)}
        disabled={spinning || value <= min}
        accessibilityRole="button"
        accessibilityLabel={tx(`${label}: azalt`, `${label}: decrease`)}
        style={({ pressed }) => [styles.stepperButton, (spinning || value <= min) && styles.disabled, pressed && styles.pressed]}
      >
        <Ionicons name="remove" size={18} color={ckColors.textPrimary} />
      </Pressable>
      <Text style={styles.stepperValue} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{value}</Text>
      <Pressable
        onPress={() => onChange(value + 1)}
        disabled={spinning || value >= max}
        accessibilityRole="button"
        accessibilityLabel={tx(`${label}: artır`, `${label}: increase`)}
        style={({ pressed }) => [styles.stepperButton, (spinning || value >= max) && styles.disabled, pressed && styles.pressed]}
      >
        <Ionicons name="add" size={18} color={ckColors.textPrimary} />
      </Pressable>
    </View>
  );

  const roundButton = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, disabled = false, active = false, danger = false) => (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected: active }}
      style={({ pressed }) => [styles.roundButton, active && styles.roundButtonActive, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={18} color={danger ? ckColors.dangerText : active ? ckColors.chipActiveText : ckColors.chipText} />
    </Pressable>
  );

  const duplicateHelp = duplicateMode === 'weighted'
    ? tx('Aynı isim birden çok satırdaysa her satır +1 şans sayılır. Kimse iki kez kazanamaz.', 'A name on several lines gets +1 chance per line. Nobody can win twice.')
    : tx('Aynı isim kaç kez yazılırsa yazılsın tek kişi, tek şans sayılır.', 'A repeated name always counts as one person with one chance.');
  const primaryLabel = state.drawMode === 'wheel'
    ? (spinning ? tx('Çark dönüyor…', 'Spinning…') : tx('Çarkı Çevir', 'Spin the Wheel'))
    : tx('Çekilişi Yap', 'Draw');
  const primaryDisabled = !loaded || spinning || (state.drawMode === 'wheel' ? candidates.length < 2 : candidates.length === 0 || normalShortage);
  const tickerIdle = hasResult && state.lastDrawMode === 'wheel'
    ? state.winners[0]
    : wheelCandidates.length >= 2 ? tx('Çevirmeye hazır', 'Ready to spin') : tx('En az 2 isim gerekli', 'At least 2 names needed');

  return (
    <AppScreen contentStyle={styles.screenContent}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.inner}>
          <AppHeader title={tx('Çekiliş', 'Raffle')} icon="aperture-outline" subtitle={tx('Çark ve normal çekiliş', 'Wheel and random draw')} />

          {/* ------------------------------------------------------------- Çekiliş */}
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <Text style={styles.cardTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Çekiliş', 'Draw')}</Text>
              <Pressable
                onPress={toggleHaptics}
                accessibilityRole="switch"
                accessibilityState={{ checked: hapticsEnabled }}
                accessibilityLabel={tx('Titreşim', 'Vibration')}
                style={({ pressed }) => [styles.smallButton, hapticsEnabled && styles.roundButtonActive, pressed && styles.pressed]}
              >
                <Ionicons name={hapticsEnabled ? 'phone-portrait-outline' : 'remove-circle-outline'} size={16} color={hapticsEnabled ? ckColors.chipActiveText : ckColors.textMuted} />
                <Text style={[styles.smallButtonText, !hapticsEnabled && { color: ckColors.textMuted }]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {hapticsEnabled ? tx('Titreşim açık', 'Vibration on') : tx('Titreşim kapalı', 'Vibration off')}
                </Text>
              </Pressable>
            </View>

            {segment(
              [{ value: 'wheel', label: tx('Çark', 'Wheel') }, { value: 'normal', label: tx('Normal çekiliş', 'Random draw') }],
              state.drawMode,
              (mode) => setState((prev) => ({ ...prev, drawMode: mode })),
              false,
              tx('Çekiliş modu', 'Draw mode'),
            )}

            {state.drawMode === 'normal' ? (
            <View style={styles.panel}>
                <View style={styles.countsRow}>
                  <View style={styles.countItem}>
                    <Text style={styles.fieldLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Asıl', 'Winners')}</Text>
                    {stepper(winnerCount, 1, 99, (value) => setCount('winnerCount', value), tx('Asıl sayısı', 'Winner count'))}
                  </View>
                  <View style={styles.countItem}>
                    <Text style={styles.fieldLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Yedek', 'Backups')}</Text>
                    {stepper(backupCount, 0, 99, (value) => setCount('backupCount', value), tx('Yedek sayısı', 'Backup count'))}
                  </View>
                </View>
              {normalShortage ? (
                <Text style={styles.warning} accessibilityRole="alert" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {tx(`${requestedTotal} kişi seçmek için en az ${requestedTotal} farklı isim gerekli; listede ${candidates.length} var.`, `Picking ${requestedTotal} needs at least ${requestedTotal} different names; the list has ${candidates.length}.`)}
                </Text>
              ) : null}
            </View>
            ) : null}

            {state.drawMode === 'wheel' ? (
              <View style={styles.stage}>
                <SpinTicker ref={tickerRef} idleText={tickerIdle} live={spinning} winner={hasResult && state.lastDrawMode === 'wheel'} />
                {wheelCandidates.length > 0 ? (
                  <CekilisWheel
                    candidates={wheelCandidates}
                    size={wheelSize}
                    rotation={rotationValue}
                    highlightKey={spinning ? null : highlightKey}
                    spinning={spinning}
                    canSpin={wheelCandidates.length >= 2 && loaded}
                    onSpin={() => spinWheel()}
                    spinLabel={tx('Çevir', 'Spin')}
                  />
                ) : (
                  <Text style={styles.emptyText}>{tx('Çark için listeye en az 2 isim ekle.', 'Add at least 2 names for the wheel.')}</Text>
                )}
                {wheelCandidates.length > CEKILIS_LABELED_SLICE_LIMIT ? (
                  <Text style={styles.hintCenter} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                    {tx(`${wheelCandidates.length} isim var; dilimler etiketsiz, üstteki kutu o an ibreden geçen ismi gösterir.`, `${wheelCandidates.length} names; slices are unlabeled and the box above shows the name passing the pointer.`)}
                  </Text>
                ) : null}
              </View>
            ) : null}

            <Pressable
              onPress={runPrimary}
              disabled={primaryDisabled}
              accessibilityRole="button"
              accessibilityState={{ disabled: primaryDisabled, busy: spinning }}
              style={({ pressed }) => [styles.primaryButton, primaryDisabled && styles.disabled, pressed && styles.pressed]}
            >
              <Ionicons name={state.drawMode === 'wheel' ? 'sync-outline' : 'shuffle-outline'} size={20} color={uiColors.onPrimary} />
              <Text style={styles.primaryButtonText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{primaryLabel}</Text>
            </Pressable>

            <View style={[styles.result, hasResult && styles.resultActive]}>
              {resultHidden ? (
                <Text style={styles.resultEmpty} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Çark dönüyor… Sonuç kaydedildi, durunca görünecek.', 'Spinning… The result is saved and appears when it stops.')}</Text>
              ) : hasResult ? (
                <>
                  <View style={styles.resultHead}>
                    <Text style={styles.resultKicker} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{state.winners.length > 1 ? tx('Kazananlar', 'Winners') : tx('Kazanan', 'Winner')}</Text>
                    <Text style={styles.resultMeta} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                      {state.lastDrawMode === 'wheel' ? tx('Çark', 'Wheel') : tx('Normal çekiliş', 'Random draw')}
                      {state.lastDrawAt ? ` · ${new Date(state.lastDrawAt).toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit' })}` : ''}
                    </Text>
                  </View>
                  {state.winners.length === 1 ? (
                    <Text style={styles.resultSingle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{state.winners[0]}</Text>
                  ) : (
                    state.winners.map((name, index) => (
                      <View key={`${name}-${index}`} style={styles.resultRow}>
                        <Text style={styles.resultRank} maxFontSizeMultiplier={1}>{index + 1}</Text>
                        <Text style={styles.resultName} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{name}</Text>
                      </View>
                    ))
                  )}
                  {state.backups.length ? (
                    <View style={styles.backups}>
                      <Text style={styles.resultKickerMuted} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Yedekler', 'Backups')}</Text>
                      {state.backups.map((name, index) => (
                        <Text key={`${name}-${index}`} style={styles.backupText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{index + 1}. {name}</Text>
                      ))}
                    </View>
                  ) : null}
                  <AppButton
                    title={state.winners.length > 1
                      ? tx('Kazananları çıkar, tekrar çek', 'Remove winners & draw again')
                      : state.lastDrawMode === 'wheel' ? tx('Çıkar ve tekrar çevir', 'Remove & spin again') : tx('Kazananı çıkar, tekrar çek', 'Remove winner & draw again')}
                    onPress={removeWinnersAndRedraw}
                    disabled={spinning}
                    leftIcon={<Ionicons name="refresh" size={18} color="#fff" />}
                  />
                  <View style={styles.resultActions}>
                    <AppButton title={tx('Paylaş', 'Share')} variant="secondary" size="sm" onPress={() => { void shareText(resultText()); }} style={styles.flex1} />
                    <AppButton title={tx('Kopyala', 'Copy')} variant="secondary" size="sm" onPress={() => { void copyToClipboard(resultText(), tx('Sonuç kopyalandı.', 'Result copied.')); }} style={styles.flex1} />
                    <AppButton title={tx('Temizle', 'Clear')} variant="secondary" size="sm" onPress={clearResult} disabled={spinning} style={styles.flex1} />
                  </View>
                </>
              ) : (
                <Text style={styles.resultEmpty} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {candidates.length === 0
                    ? tx('Başlamak için listeye isim ekle.', 'Add names to the list to start.')
                    : state.drawMode === 'wheel'
                      ? tx('Çarkı çevir; ibre kazananın diliminde durur.', 'Spin the wheel; the pointer stops on the winner.')
                      : tx(`${candidates.length} kişi arasından ${winnerCount} asıl${backupCount ? ` ve ${backupCount} yedek` : ''} seçilecek.`, `${winnerCount} winner(s)${backupCount ? ` and ${backupCount} backup(s)` : ''} from ${candidates.length} people.`)}
                </Text>
              )}
            </View>
          </View>

          {/* ------------------------------------------------------------- Katılımcılar */}
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <View style={styles.titleRow}>
                <Text style={styles.cardTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Katılımcılar', 'Entries')}</Text>
                <Text style={styles.countBadge} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{candidates.length}</Text>
              </View>
              <View style={styles.headActions}>
                {roundButton('share-outline', tx('Listeyi dışa aktar', 'Export list'), exportList, !parsedLines.length)}
                {roundButton('trash-outline', tx('Listeyi temizle', 'Clear list'), clearList, spinning || !state.entries.trim(), false, true)}
              </View>
            </View>

            {/* The most used source (same as the web): one big entry point instead of a small icon. */}
            <Pressable
              onPress={() => setCinemaVisible(true)}
              disabled={spinning}
              accessibilityRole="button"
              accessibilityLabel={tx('Sinemadan aktar', 'Import from cinema')}
              style={({ pressed }) => [styles.importCta, spinning && styles.disabled, pressed && styles.pressed]}
            >
              <View style={styles.importCtaIcon}>
                <Ionicons name="film-outline" size={20} color={uiGroupColors.medya} />
              </View>
              <View style={styles.importCtaCopy}>
                <Text style={styles.importCtaTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Sinemadan aktar', 'Import from cinema')}</Text>
                <Text style={styles.importCtaText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {tx('İzleyeceğim listenden film ya da dizi ekle; türe ve süreye göre süz.', 'Add movies or series from your watchlist; filter by genre and length.')}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={ckColors.textMuted} />
            </Pressable>

            {legacyCinemaLineCount > 0 ? (
              <View style={styles.notice}>
                <Text style={styles.noticeText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {tx(
                    `${legacyCinemaLineCount} satır eski sinema biçiminde ("Başlık [Film] (2014) - Tür • IMDb"). Çarkta sadece başlık görünsün mü?`,
                    `${legacyCinemaLineCount} lines use the old cinema format ("Title [Film] (2014) - Genre • IMDb"). Keep only the title?`,
                  )}
                </Text>
                <Pressable onPress={simplifyLegacyLines} disabled={spinning} accessibilityRole="button" style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}>
                  <Text style={styles.smallButtonText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Sadece başlık', 'Title only')}</Text>
                </Pressable>
              </View>
            ) : null}

            {segment(
              [{ value: 'list', label: tx('Liste', 'List') }, { value: 'weights', label: tx('Ağırlıklar ve şans', 'Weights & odds') }],
              entriesView,
              setEntriesView,
              true,
              tx('Liste görünümü', 'List view'),
            )}

            {entriesView === 'list' ? (
              <>
                <TextInput
                  style={[styles.textArea, spinning && styles.textAreaLocked]}
                  placeholder={tx('Her satıra bir isim\nAli\nAyşe x2\nMehmet | 3', 'One name per line\nAli\nAyşe x2\nMehmet | 3')}
                  placeholderTextColor={ckColors.textMuted}
                  multiline
                  editable={!spinning && loaded}
                  autoCorrect={false}
                  autoCapitalize="words"
                  value={state.entries}
                  onChangeText={(entries) => { if (!runRef.current) setState((prev) => ({ ...prev, entries })); }}
                  onBlur={flushSave}
                  accessibilityLabel={tx('Katılımcı listesi, her satıra bir isim', 'Entry list, one name per line')}
                  maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
                />
                <View style={styles.metaRow}>
                  <View style={styles.metaChip}><Text style={styles.metaChipStrong}>{parsedLines.length}</Text><Text style={styles.metaChipText}>{tx('satır', 'lines')}</Text></View>
                  <View style={styles.metaChip}><Text style={styles.metaChipStrong}>{candidates.length}</Text><Text style={styles.metaChipText}>{tx('kişi', 'people')}</Text></View>
                  {duplicateLineCount > 0 ? (
                    <View style={[styles.metaChip, styles.metaChipWarn]}><Text style={styles.metaChipStrong}>{duplicateLineCount}</Text><Text style={styles.metaChipText}>{tx('tekrar', 'repeats')}</Text></View>
                  ) : null}
                  {hasCustomWeights ? <View style={styles.metaChip}><Text style={styles.metaChipText}>{tx('özel ağırlık var', 'custom weights')}</Text></View> : null}
                </View>
                <Text style={styles.fieldLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Tekrarlanan isimler', 'Repeated names')}</Text>
                {segment(
                  [{ value: 'weighted', label: tx('Ekstra hak', 'Extra chance') }, { value: 'unique', label: tx('Tek kişi say', 'Count once') }],
                  duplicateMode,
                  (mode) => setState((prev) => ({ ...prev, duplicateMode: mode })),
                  true,
                  tx('Tekrarlanan isimler', 'Repeated names'),
                )}
                <Text style={styles.hint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {duplicateHelp} {tx('Ağırlık için', 'For weights use')} <Text style={styles.code}>Ali x3</Text> {tx('veya', 'or')} <Text style={styles.code}>Ali | 3</Text>.
                </Text>
              </>
            ) : (
              <View style={styles.weightList}>
                {candidates.length === 0 ? <Text style={styles.emptyText}>{tx('Listede isim yok.', 'No names in the list.')}</Text> : null}
                {candidates.map((candidate) => {
                  const percent = totalWeight ? (candidate.weight / totalWeight) * 100 : 0;
                  return (
                    <View key={candidate.key} style={styles.weightRow}>
                      <View style={styles.weightName}>
                        <Text style={styles.weightNameText} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{candidate.name}</Text>
                        {candidate.lineCount > 1 ? <Text style={styles.weightSub}>{tx(`${candidate.lineCount} satır`, `${candidate.lineCount} lines`)}</Text> : null}
                        <View style={styles.weightBarTrack}><View style={[styles.weightBarFill, { width: `${Math.max(2, Math.min(100, percent))}%` }]} /></View>
                      </View>
                      <Text style={styles.weightPercent} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>%{formatChancePercent(candidate.weight, totalWeight, dateLocale)}</Text>
                      {stepper(candidate.weight, 1, CEKILIS_MAX_WEIGHT, (value) => setWeight(candidate.key, value), tx(`${candidate.name} ağırlığı`, `${candidate.name} weight`))}
                    </View>
                  );
                })}
                <Text style={styles.hint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {tx('Yüzde, tek çekimde kazanma şansıdır. Ağırlığı değiştirmek o ismin tekrar satırlarını tek satırda birleştirir.', 'The percentage is the chance to win a single pick. Changing a weight merges that name’s repeated lines into one.')}
                </Text>
              </View>
            )}
          </View>

          {/* ------------------------------------------------------------- Geçmiş */}
          <View style={styles.card}>
            <View style={styles.cardHead}>
              <View style={styles.titleRow}>
                <Text style={styles.cardTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Geçmiş', 'History')}</Text>
                {savedCount ? <Text style={styles.countBadge}>{tx(`${savedCount} kayıtlı`, `${savedCount} saved`)}</Text> : null}
              </View>
              {unsavedCount > 0 ? (
                <Pressable onPress={clearUnsavedHistory} disabled={spinning} accessibilityRole="button" hitSlop={6}>
                  <Text style={[styles.linkText, spinning && styles.disabled]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Kayıtsızları temizle', 'Clear unsaved')}</Text>
                </Pressable>
              ) : null}
            </View>
            {history.length === 0 ? (
              <Text style={styles.emptyText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Henüz çekiliş yok. Önemli olanları kaydedip adlandırabilirsin.', 'No draws yet. You can save and name the important ones.')}</Text>
            ) : null}
            {history.map((item) => {
              const winners = Array.isArray(item.winners) ? item.winners : [];
              const backups = Array.isArray(item.backups) ? item.backups : [];
              const hidden = resultHidden && item.id === spin?.drawId;
              const title = item.label?.trim() || (hidden ? tx('Çark dönüyor…', 'Spinning…') : winners.join(', ') || tx('Kazanan yok', 'No winner'));
              let date = '';
              try {
                date = new Date(item.createdAt).toLocaleString(dateLocale, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
              } catch {
                date = '';
              }
              const meta = [
                item.mode === 'wheel' ? tx('Çark', 'Wheel') : tx('Normal', 'Random'),
                date,
                tx(`${item.entryCount ?? 0} kişi`, `${item.entryCount ?? 0} people`),
                item.label?.trim() && !hidden ? `${tx('Kazanan', 'Winner')}: ${winners.join(', ') || '—'}` : '',
                backups.length && !hidden ? `${tx('Yedek', 'Backup')}: ${backups.join(', ')}` : '',
              ].filter(Boolean).join(' · ');
              return (
                <View key={item.id} style={[styles.historyRow, item.saved && styles.historyRowSaved]}>
                  <View style={[styles.historyIcon, item.mode === 'wheel' && styles.historyIconWheel]}>
                    <Ionicons name={item.mode === 'wheel' ? 'aperture-outline' : 'shuffle-outline'} size={16} color={ckColors.chipActiveText} />
                  </View>
                  <Pressable
                    style={styles.historyMain}
                    onPress={() => requestRestore(item)}
                    disabled={spinning}
                    accessibilityRole="button"
                    accessibilityLabel={`${title}. ${meta}`}
                    accessibilityHint={tx('Bu çekilişin listesini geri yükler', 'Restores this draw’s list')}
                  >
                    <Text style={styles.historyTitle} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{title}</Text>
                    <Text style={styles.historyMeta} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{meta}</Text>
                  </Pressable>
                  <View style={styles.historyActions}>
                    <Pressable onPress={() => requestRestore(item)} disabled={spinning} accessibilityRole="button" accessibilityLabel={tx('Listeye al', 'Use list')} style={({ pressed }) => [styles.iconButton, spinning && styles.disabled, pressed && styles.pressed]}>
                      <Ionicons name="arrow-undo-outline" size={18} color={ckColors.chipText} />
                    </Pressable>
                    <Pressable onPress={() => toggleSaved(item.id)} accessibilityRole="button" accessibilityState={{ selected: Boolean(item.saved) }} accessibilityLabel={item.saved ? tx('Kaydı kaldır', 'Unsave') : tx('Kaydet', 'Save')} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
                      <Ionicons name={item.saved ? 'star' : 'star-outline'} size={18} color={item.saved ? ckColors.winner : ckColors.chipText} />
                    </Pressable>
                    <Pressable
                      onPress={() => { setRenameDraft(item.label || ''); setRenameTarget(item); }}
                      accessibilityRole="button"
                      accessibilityLabel={tx('Adlandır', 'Rename')}
                      style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
                    >
                      <Ionicons name="create-outline" size={18} color={ckColors.chipText} />
                    </Pressable>
                    <Pressable onPress={() => deleteHistoryItem(item.id)} accessibilityRole="button" accessibilityLabel={tx('Geçmişten sil', 'Delete from history')} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
                      <Ionicons name="trash-outline" size={18} color={ckColors.dangerText} />
                    </Pressable>
                  </View>
                </View>
              );
            })}
            <Text style={styles.hint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {tx('Son 10 kayıtsız çekiliş tutulur; kaydettiğin veya adlandırdığın çekilişler sen silene kadar kalır (toplam en fazla 50).', 'The last 10 unsaved draws are kept; saved or named draws stay until you delete them (50 max).')}
            </Text>
          </View>
        </View>
      </ScrollView>

      <CekilisCinemaImportModal
        visible={cinemaVisible}
        existingKeys={existingKeys}
        hasEntries={parsedLines.length > 0}
        onClose={() => setCinemaVisible(false)}
        onImport={importCinema}
        onReplace={replaceWithCinema}
      />

      <Modal visible={renameTarget !== null} transparent animationType="fade" onRequestClose={() => setRenameTarget(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Çekilişi adlandır', 'Name this draw')}</Text>
            <TextInput
              style={styles.input}
              value={renameDraft}
              onChangeText={setRenameDraft}
              placeholder={tx('Örn. Cuma film gecesi', 'e.g. Friday movie night')}
              placeholderTextColor={ckColors.textMuted}
              maxLength={60}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={commitRename}
              accessibilityLabel={tx('Çekiliş adı', 'Draw name')}
              maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
            />
            <Text style={styles.hint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Adlandırılan çekiliş otomatik olarak kaydedilir. Boş bırakırsan ad kaldırılır.', 'A named draw is saved automatically. Leave it empty to remove the name.')}</Text>
            <View style={styles.modalActions}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={() => setRenameTarget(null)} style={styles.flex1} />
              <AppButton title={tx('Kaydet', 'Save')} onPress={commitRename} style={styles.flex1} />
            </View>
          </View>
        </View>
      </Modal>
    </AppScreen>
  );
}
