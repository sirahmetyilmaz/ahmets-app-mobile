import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import * as Speech from 'expo-speech';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { HOME_GUTTER, homeColors } from '@/components/screens/home/homeTheme';
import { TtsLibrarySheet, type ResolvedBookmark } from '@/components/screens/tts/TtsLibrarySheet';
import { TtsPlayerBar } from '@/components/screens/tts/TtsPlayerBar';
import { TtsReader } from '@/components/screens/tts/TtsReader';
import { TtsVoiceSheet } from '@/components/screens/tts/TtsVoiceSheet';
import { pickTextFile } from '@/components/screens/tts/textFileImport';
import {
  TTS_CURRENT_TEXT_ID, TTS_HANDOFF_KEY, TTS_LIBRARY_KEY, TTS_LIBRARY_MAX_BYTES, TTS_LIBRARY_WARN_BYTES, TTS_MAX_BOOKMARKS,
  buildTextBlocks, clampPosition, countWords, createEmptyLibrary, deriveTitle, detectTextLanguage, estimateListenMinutes,
  findItemByText, findNextSentenceStart, findPreviousSentenceStart, formatKilobytes, formatSpeed, getActiveItem,
  getBookmarkOwnerId, getFallbackSpeechLang, getLanguageLabel, getProgressPercent, getSentenceStarts, getUtf8ByteLength,
  getVoicePreviewText, getWordRangeAt, langBase, makeSnippet, makeTtsId, normalizeSpeed, parseTtsLibrary, parseTtsSettings,
  resolveBookmarkPosition, resolveVoice, serializeTtsLibrary, type TextLanguage, type TtsBookmark, type TtsLibrary, type TtsLibraryItem,
  type TtsSettings, type VoiceOption,
} from '@/components/screens/tts/ttsCore';
import { useNativeSpeech } from '@/components/screens/tts/useNativeSpeech';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';
import { getStorageItem, setStorageItem, setStorageJson, subscribeToCloudDataUpdates } from '@/utils/storage';

const TTS_TEXT_KEY = '@TtsScreen:text';
const TTS_SETTINGS_KEY = '@TtsScreen:settings';
/**
 * While speaking, the word position lives in a ref; the synced settings document is written at most
 * this often (plus on pause/stop/finish/background/unmount). 5 s meant ~720 uploads per hour.
 */
const POSITION_PERSIST_INTERVAL_MS = 60_000;
const TEXT_SAVE_DEBOUNCE_MS = 700;
/** '@TtsScreen:text' is a synced document too (~900KB limit). */
const MAX_TEXT_BYTES = 700 * 1024;

type LibraryState = { library: TtsLibrary; ok: boolean };
type SaveState = 'linked' | 'modified' | 'unsaved' | 'empty';

const toVoiceOption = (voice: Speech.Voice): VoiceOption => ({
  id: voice.identifier,
  name: voice.name || voice.identifier,
  lang: voice.language,
  quality: String(voice.quality) === 'Enhanced' ? 1 : 0,
});

const withoutActiveId = (library: TtsLibrary): TtsLibrary => {
  const next = { ...library };
  delete next.activeId;
  return next;
};

const getLinkedItem = (library: TtsLibrary, text: string) => {
  const active = getActiveItem(library);
  if (active && active.text === text) return active;
  return findItemByText(library, text);
};

/**
 * Per-item progress: `lastPosition` (core field) plus an optional `speed` (extra field, kept by
 * parseTtsLibrary like any unknown field). Items without them start at 0 / use the global speed.
 */
const getItemSpeed = (item: TtsLibraryItem) =>
  (typeof item.speed === 'number' && Number.isFinite(item.speed) && item.speed > 0 ? normalizeSpeed(item.speed) : undefined);

/** A speed difference alone triggers a write only after the user changed the speed (`speedChanged`). */
const itemNeedsUpdate = (item: TtsLibraryItem, position: number, speed: number, speedChanged: boolean) =>
  (item.lastPosition || 0) !== position || (speedChanged && getItemSpeed(item) !== speed);

const withItemProgress = (item: TtsLibraryItem, position: number, speed: number): TtsLibraryItem =>
  ({ ...item, lastPosition: position, speed });

const moveCurrentBookmarks =(bookmarks: TtsBookmark[], text: string, toId: string) =>
  bookmarks.map((bookmark) =>
    bookmark.itemId === TTS_CURRENT_TEXT_ID && resolveBookmarkPosition(text, bookmark) !== null ? { ...bookmark, itemId: toId } : bookmark);

const formatCount = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export default function TtsScreen() {
  const { tx } = useLanguage();
  const { showSnackbar } = useSnackbar();

  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [text, setTextState] = useState('');
  const [settings, setSettingsState] = useState<TtsSettings>(() => parseTtsSettings(null));
  const [libraryState, setLibraryState] = useState<LibraryState>(() => ({ library: createEmptyLibrary(), ok: true }));
  const [position, setPositionState] = useState(0);
  const [voices, setVoices] = useState<Speech.Voice[]>([]);
  const [isEditing, setIsEditing] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [errorText, setErrorText] = useState('');
  const [voiceSheetOpen, setVoiceSheetOpen] = useState(false);
  const [librarySheetOpen, setLibrarySheetOpen] = useState(false);
  const [sheetUndo, setSheetUndo] = useState<{ label: string; run: () => void } | null>(null);

  const textRef = useRef('');
  const settingsRef = useRef(settings);
  const libraryRef = useRef(libraryState);
  const positionRef = useRef(0);
  const positionDirtyRef = useRef(false);
  const itemPositionDirtyRef = useRef(false);
  /** The user changed the speed since the linked item was last written. */
  const itemSpeedDirtyRef = useRef(false);
  const persistedAtRef = useRef(Date.now());
  const textDirtyRef = useRef(false);
  const textSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writeChainRef = useRef<Promise<void>>(Promise.resolve());
  const loadedRef = useRef(false);
  const mountedRef = useRef(true);
  const isEditingRef = useRef(false);
  const editSnapshotRef = useRef<{ text: string; position: number } | null>(null);
  const selectionRef = useRef({ start: 0, end: 0 });
  const caretTouchedRef = useRef(false);
  const textLanguageRef = useRef<TextLanguage>(null);
  const voiceOptionsRef = useRef<VoiceOption[]>([]);

  isEditingRef.current = isEditing;

  // ---------------------------------------------------------------- persistence (serialized writes)

  const enqueueWrite = useCallback((task: () => Promise<void>) => {
    writeChainRef.current = writeChainRef.current.then(task).catch((error) => {
      console.warn('TTS kayıt hatası:', error);
    });
    return writeChainRef.current;
  }, []);

  const flushText = () => {
    if (textSaveTimerRef.current) clearTimeout(textSaveTimerRef.current);
    textSaveTimerRef.current = null;
    if (!textDirtyRef.current || !loadedRef.current) return;
    textDirtyRef.current = false;
    const value = textRef.current;
    void enqueueWrite(() => setStorageItem(TTS_TEXT_KEY, value));
    // A cloud update skipped while typing can be applied now (it runs after this write).
    applyPendingCloudReloadRef.current();
  };

  const setText = (next: string, immediate = false) => {
    textRef.current = next;
    setTextState(next);
    textDirtyRef.current = true;
    if (textSaveTimerRef.current) clearTimeout(textSaveTimerRef.current);
    if (immediate) flushText();
    else textSaveTimerRef.current = setTimeout(flushText, TEXT_SAVE_DEBOUNCE_MS);
  };

  /** Read-modify-write so fields written by the web app (voiceWeb, …) are kept. */
  const persistSettings = (patch: Partial<TtsSettings>) => {
    const next: TtsSettings = { ...settingsRef.current, ...patch };
    const removed = (Object.keys(patch) as (keyof TtsSettings)[]).filter((key) => patch[key] === undefined);
    removed.forEach((key) => delete next[key]);
    settingsRef.current = next;
    if (mountedRef.current) setSettingsState(next);
    if (!loadedRef.current) return;
    void enqueueWrite(async () => {
      const stored = parseTtsSettings(await getStorageItem(TTS_SETTINGS_KEY));
      const merged: TtsSettings = { ...stored, ...patch };
      removed.forEach((key) => delete merged[key]);
      await setStorageJson(TTS_SETTINGS_KEY, merged);
    });
  };

  // lastPosition is synced: word progress stays in a ref, written at most every 60 s and on pause/stop/background/unmount.
  const commitPosition = () => {
    positionDirtyRef.current = false;
    persistedAtRef.current = Date.now();
    if (settingsRef.current.lastPosition !== positionRef.current) persistSettings({ lastPosition: positionRef.current });
  };

  const movePosition = (next: number, persist: 'now' | 'throttle' | 'none') => {
    positionRef.current = next;
    positionDirtyRef.current = true;
    itemPositionDirtyRef.current = true;
    if (mountedRef.current) setPositionState(next);
    if (persist === 'now' || (persist === 'throttle' && Date.now() - persistedAtRef.current >= POSITION_PERSIST_INTERVAL_MS)) {
      commitPosition();
    }
  };

  const commitLibrary = (next: TtsLibrary, options: { quiet?: boolean } = {}) => {
    if (!loadedRef.current || !libraryRef.current.ok) {
      if (!options.quiet) showSnackbar({ message: tx('Kayıtlı metinler okunamadığı için değişiklik yapılmadı.', 'Saved texts could not be read; nothing was changed.'), tone: 'error' });
      return false;
    }
    const serialized = serializeTtsLibrary(next);
    const bytes = getUtf8ByteLength(serialized);
    const previousBytes = getUtf8ByteLength(serializeTtsLibrary(libraryRef.current.library));
    if (bytes > TTS_LIBRARY_MAX_BYTES && bytes > previousBytes) {
      if (!options.quiet) {
        showSnackbar({ message: tx(`Kütüphane senkron sınırına ulaştı (${formatKilobytes(bytes)}). Önce eski metinleri silin.`, `The library reached the sync limit (${formatKilobytes(bytes)}).`), tone: 'error' });
      }
      return false;
    }
    libraryRef.current = { library: next, ok: true };
    if (mountedRef.current) setLibraryState(libraryRef.current);
    void enqueueWrite(() => setStorageItem(TTS_LIBRARY_KEY, serialized));
    return true;
  };

  const syncItemPosition = () => {
    if (!loadedRef.current || !libraryRef.current.ok) return;
    const library = libraryRef.current.library;
    const linked = getLinkedItem(library, textRef.current);
    const speedChanged = itemSpeedDirtyRef.current;
    itemPositionDirtyRef.current = false;
    itemSpeedDirtyRef.current = false;
    if (!linked || !itemNeedsUpdate(linked, positionRef.current, settingsRef.current.speed, speedChanged)) return;
    commitLibrary({
      ...library,
      items: library.items.map((item) => (item.id === linked.id ? withItemProgress(item, positionRef.current, settingsRef.current.speed) : item)),
    }, { quiet: true });
  };

  const warnIfLarge = (bytes: number) => {
    if (bytes >= TTS_LIBRARY_WARN_BYTES) {
      showSnackbar({ message: tx(`Kütüphane ${formatKilobytes(bytes)} oldu; senkron için ~900 KB sınırı var.`, `Library is ${formatKilobytes(bytes)}; the sync limit is ~900 KB.`) });
    }
  };

  // ---------------------------------------------------------------- speech engine

  const engine = useNativeSpeech({
    getText: () => textRef.current,
    getRate: () => settingsRef.current.speed,
    getVoice: () => {
      const resolved = resolveVoice(voiceOptionsRef.current, {
        preferredId: settingsRef.current.voiceMobile,
        legacyId: settingsRef.current.voice,
        textLanguage: textLanguageRef.current,
      });
      return resolved.voice ? { identifier: resolved.voice.id, language: resolved.voice.lang } : null;
    },
    getFallbackLang: () => getFallbackSpeechLang(textLanguageRef.current),
    onProgress: (next) => movePosition(next, 'throttle'),
    onFinished: () => {
      movePosition(0, 'now');
      syncItemPosition();
      setStatusText(tx('Okuma tamamlandı.', 'Finished reading.'));
    },
    onFailed: (message) => {
      setErrorText(tx(message, 'Speech failed. Check the device text-to-speech settings.'));
      commitPosition();
      syncItemPosition();
    },
    onInterrupted: () => {
      commitPosition();
      syncItemPosition();
      setStatusText(tx('Okuma durdu; kaldığın yer saklandı.', 'Reading stopped; position saved.'));
    },
  });
  const isActive = engine.status === 'speaking' || engine.status === 'starting';
  const engineStatusRef = useRef(engine.status);
  engineStatusRef.current = engine.status;

  const voiceOptions = useMemo(() => voices.map(toVoiceOption), [voices]);
  voiceOptionsRef.current = voiceOptions;
  const textLanguage = useMemo(() => detectTextLanguage(text), [text]);
  textLanguageRef.current = textLanguage;
  const resolvedVoice = useMemo(
    () => resolveVoice(voiceOptions, { preferredId: settings.voiceMobile, legacyId: settings.voice, textLanguage }),
    [settings.voice, settings.voiceMobile, textLanguage, voiceOptions],
  );
  const blocks = useMemo(() => buildTextBlocks(text), [text]);
  const sentenceStarts = useMemo(() => getSentenceStarts(text), [text]);
  const wordCount = useMemo(() => countWords(text), [text]);
  const library = libraryState.library;
  const libraryBytes = useMemo(() => getUtf8ByteLength(serializeTtsLibrary(library)), [library]);
  const activeItem = getActiveItem(library);
  const linkedItem = getLinkedItem(library, text);
  const saveState: SaveState = !text.trim() ? 'empty' : linkedItem ? 'linked' : activeItem ? 'modified' : 'unsaved';
  const bookmarkOwnerId = linkedItem ? linkedItem.id : getBookmarkOwnerId(library, text);

  const resolvedBookmarks: ResolvedBookmark[] = useMemo(() => library.bookmarks
    .filter((bookmark) => bookmark.itemId === bookmarkOwnerId)
    .map((bookmark) => ({ bookmark, position: resolveBookmarkPosition(text, bookmark) }))
    .filter((entry): entry is { bookmark: TtsBookmark; position: number } => entry.position !== null)
    .sort((left, right) => left.position - right.position)
    .map((entry) => ({
      ...entry,
      preview: `${text.slice(entry.position, entry.position + 70).replace(/\s+/g, ' ').trim()}…`,
      percent: getProgressPercent(entry.position, text.length),
    })), [bookmarkOwnerId, library.bookmarks, text]);
  const bookmarkPositions = useMemo(() => resolvedBookmarks.map((entry) => entry.position), [resolvedBookmarks]);

  // ---------------------------------------------------------------- lifecycle

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    const load = async () => {
      try {
        const [rawText, rawSettings, rawLibrary] = await Promise.all([
          getStorageItem(TTS_TEXT_KEY),
          getStorageItem(TTS_SETTINGS_KEY),
          getStorageItem(TTS_LIBRARY_KEY),
        ]);
        let handoff: string | null = null;
        try {
          handoff = await AsyncStorage.getItem(TTS_HANDOFF_KEY);
          if (handoff !== null) await AsyncStorage.removeItem(TTS_HANDOFF_KEY);
        } catch {
          handoff = null;
        }
        if (cancelled) return;
        const loadedText = rawText ?? '';
        const parsedSettings = parseTtsSettings(rawSettings);
        const parsedLibrary = parseTtsLibrary(rawLibrary);
        textRef.current = loadedText;
        setTextState(loadedText);
        settingsRef.current = parsedSettings;
        setSettingsState(parsedSettings);
        libraryRef.current = parsedLibrary;
        setLibraryState(parsedLibrary);
        const start = clampPosition(parsedSettings.lastPosition, loadedText.length);
        positionRef.current = start;
        setPositionState(start);
        loadedRef.current = true;
        setLoaded(true);
        if (handoff && handoff.trim()) {
          replaceTextRef.current(handoff, { autoSavePrevious: true, message: tx('Metin Analizi’nden gelen metin açıldı.', 'Opened the text from Text Analysis.') });
        } else if (!loadedText.trim()) {
          setIsEditing(true);
        }
      } catch (error) {
        console.error('TTS verileri yüklenirken hata:', error);
        if (!cancelled) setLoadError(true);
      }
    };
    void load();

    let voiceRetry: ReturnType<typeof setTimeout> | null = null;
    const loadVoices = (attempt: number) => {
      Speech.getAvailableVoicesAsync()
        .then((list) => {
          if (cancelled) return;
          if (list.length) setVoices(list);
          else if (attempt < 3) voiceRetry = setTimeout(() => loadVoices(attempt + 1), 1200);
        })
        .catch(() => undefined);
    };
    loadVoices(0);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (voiceRetry) clearTimeout(voiceRetry);
    };
    // Mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Flush everything on unmount (text debounce, throttled position, item position).
  useEffect(() => () => {
    if (!loadedRef.current) return;
    if (textSaveTimerRef.current) clearTimeout(textSaveTimerRef.current);
    if (textDirtyRef.current) {
      const value = textRef.current;
      void enqueueWrite(() => setStorageItem(TTS_TEXT_KEY, value));
    }
    const finalPosition = positionRef.current;
    if (positionDirtyRef.current) {
      void enqueueWrite(async () => {
        const stored = parseTtsSettings(await getStorageItem(TTS_SETTINGS_KEY));
        await setStorageJson(TTS_SETTINGS_KEY, { ...stored, lastPosition: finalPosition });
      });
    }
    if (itemPositionDirtyRef.current) {
      const finalText = textRef.current;
      const finalSpeed = settingsRef.current.speed;
      const speedChanged = itemSpeedDirtyRef.current;
      void enqueueWrite(async () => {
        const stored = parseTtsLibrary(await getStorageItem(TTS_LIBRARY_KEY));
        if (!stored.ok) return;
        const linked = getLinkedItem(stored.library, finalText);
        if (!linked || !itemNeedsUpdate(linked, finalPosition, finalSpeed, speedChanged)) return;
        await setStorageItem(TTS_LIBRARY_KEY, serializeTtsLibrary({
          ...stored.library,
          items: stored.library.items.map((item) => (item.id === linked.id ? withItemProgress(item, finalPosition, finalSpeed) : item)),
        }));
      });
    }
  }, [enqueueWrite]);

  // App goes to background: persist position and text right away.
  const flushRef = useRef<() => void>(() => undefined);
  flushRef.current = () => {
    flushText();
    commitPosition();
    syncItemPosition();
  };
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') flushRef.current();
    });
    return () => subscription.remove();
  }, []);

  const pendingCloudReloadRef = useRef(false);
  const isTtsBusy = () => isEditingRef.current || textDirtyRef.current || engineStatusRef.current === 'speaking' || engineStatusRef.current === 'starting';
  const reloadTextAndSettings = () => {
    pendingCloudReloadRef.current = false;
    void enqueueWrite(async () => {
      const [rawText, rawSettings] = await Promise.all([getStorageItem(TTS_TEXT_KEY), getStorageItem(TTS_SETTINGS_KEY)]);
      // Became busy again while reading: keep the local state and retry when idle.
      if (!mountedRef.current) return;
      if (isTtsBusy()) {
        pendingCloudReloadRef.current = true;
        return;
      }
      const nextText = rawText ?? '';
      const nextSettings = parseTtsSettings(rawSettings);
      textRef.current = nextText;
      setTextState(nextText);
      settingsRef.current = nextSettings;
      setSettingsState(nextSettings);
      const next = clampPosition(nextSettings.lastPosition, nextText.length);
      positionRef.current = next;
      positionDirtyRef.current = false;
      itemPositionDirtyRef.current = false;
      itemSpeedDirtyRef.current = false;
      setPositionState(next);
    });
  };
  const applyPendingCloudReloadRef = useRef<() => void>(() => undefined);
  applyPendingCloudReloadRef.current = () => {
    if (!pendingCloudReloadRef.current || !loadedRef.current || isTtsBusy()) return;
    reloadTextAndSettings();
  };

  // Newer data from the cloud while the screen is open (the screen is not remounted on mobile).
  useEffect(() => subscribeToCloudDataUpdates((keys) => {
    if (!loadedRef.current) return;
    if (keys.includes(TTS_LIBRARY_KEY)) {
      void enqueueWrite(async () => {
        const parsed = parseTtsLibrary(await getStorageItem(TTS_LIBRARY_KEY));
        if (!mountedRef.current) return;
        libraryRef.current = parsed;
        setLibraryState(parsed);
      });
    }
    if (keys.includes(TTS_TEXT_KEY) || keys.includes(TTS_SETTINGS_KEY)) {
      // While editing/speaking the reload is remembered and applied once the screen is idle.
      pendingCloudReloadRef.current = true;
      applyPendingCloudReloadRef.current();
    }
  }), [enqueueWrite]);

  // Apply a cloud update that arrived while busy, as soon as editing/speaking ends.
  useEffect(() => {
    applyPendingCloudReloadRef.current();
  }, [isEditing, engine.status, text]);

  // ---------------------------------------------------------------- playback actions

  const startFrom = (start: number) => {
    setErrorText('');
    setStatusText('');
    const safe = start >= 0 && start < textRef.current.length ? start : 0;
    movePosition(safe, 'now');
    void engine.start(safe);
  };

  const pauseReading = (message?: string) => {
    engine.pause();
    commitPosition();
    syncItemPosition();
    if (message) setStatusText(message);
  };

  const handlePlayPause = () => {
    if (isActive) {
      haptic('light');
      pauseReading(tx('Duraklatıldı.', 'Paused.'));
      return;
    }
    if (!textRef.current.trim()) {
      showSnackbar({ message: tx('Lütfen okunacak bir metin girin.', 'Please enter text to read.') });
      return;
    }
    haptic('light');
    if (isEditingRef.current) finishEditing();
    startFrom(positionRef.current < textRef.current.length ? positionRef.current : 0);
  };

  const handleStop = () => {
    engine.stop();
    commitPosition();
    syncItemPosition();
    setStatusText(positionRef.current > 0 ? tx('Durduruldu. Kaldığın yer saklandı.', 'Stopped. Position saved.') : tx('Durduruldu.', 'Stopped.'));
  };

  const handleRestart = () => {
    if (isActive) {
      startFrom(0);
      return;
    }
    // The library item's position (a large synced document) is written on pause/stop/finish/background/unmount only.
    movePosition(0, 'now');
    setStatusText(tx('Başa dönüldü.', 'Back to the start.'));
  };

  const seekTo = (target: number, options: { autoplay?: boolean } = {}) => {
    const clamped = clampPosition(target, textRef.current.length);
    const snapped = getWordRangeAt(textRef.current, clamped)?.start ?? clamped;
    if (isActive || options.autoplay) {
      startFrom(snapped);
      return;
    }
    // The library item's position is synced later (pause/stop/finish/background/unmount), not on every seek.
    movePosition(snapped, 'now');
  };

  const wordPressRef = useRef<(position: number) => void>(() => undefined);
  wordPressRef.current = (wordStart: number) => {
    haptic('selection');
    seekTo(wordStart, { autoplay: true });
  };
  const handleWordPress = useCallback((wordStart: number) => wordPressRef.current(wordStart), []);

  const handlePrev = () => seekTo(findPreviousSentenceStart(sentenceStarts, positionRef.current));
  const handleNext = () => {
    const next = findNextSentenceStart(sentenceStarts, positionRef.current);
    if (next === null) {
      setStatusText(tx('Son cümledesin.', 'This is the last sentence.'));
      return;
    }
    seekTo(next);
  };

  const handleSpeedChange = (speed: number) => {
    if (speed === settingsRef.current.speed) return;
    haptic('selection');
    persistSettings({ speed });
    // Remembered per saved text; written with the position on pause/stop/switch/background.
    itemPositionDirtyRef.current = true;
    itemSpeedDirtyRef.current = true;
    engine.restartIfActive();
  };

  const handleVoiceSelect = (id: string | undefined) => {
    haptic('selection');
    persistSettings({ voiceMobile: id });
    engine.restartIfActive();
  };

  const handleVoicePreview = (id: string) => {
    const voice = voiceOptions.find((item) => item.id === id);
    if (voice) engine.preview({ identifier: voice.id, language: voice.lang }, getVoicePreviewText(voice.lang), settingsRef.current.speed);
  };

  // ---------------------------------------------------------------- editing

  const beginEditing = () => {
    if (isActive) pauseReading();
    editSnapshotRef.current = { text: textRef.current, position: positionRef.current };
    caretTouchedRef.current = false;
    setIsEditing(true);
  };

  function finishEditing() {
    const caret = selectionRef.current.start;
    const length = textRef.current.length;
    editSnapshotRef.current = null;
    setIsEditing(false);
    flushText();
    // A caret the user placed becomes the start point; caret at the very end means "from the beginning".
    if (caretTouchedRef.current) movePosition(caret >= length ? 0 : clampPosition(caret, length), 'now');
    else movePosition(clampPosition(positionRef.current, length), 'now');
  }

  const cancelEditing = () => {
    const snapshot = editSnapshotRef.current;
    editSnapshotRef.current = null;
    if (snapshot) {
      setText(snapshot.text, true);
      movePosition(clampPosition(snapshot.position, snapshot.text.length), 'now');
    }
    setIsEditing(false);
  };

  const handleEditorChange = (value: string) => {
    if (getUtf8ByteLength(value) > MAX_TEXT_BYTES) {
      showSnackbar({ message: tx('Metin çok uzun (senkron sınırı).', 'Text is too long (sync limit).'), tone: 'error' });
      return;
    }
    setText(value);
  };

  // ---------------------------------------------------------------- replacing the text

  const replaceTextRef = useRef<(newText: string, options: { position?: number; activeId?: string; autoSavePrevious?: boolean; message: string }) => void>(() => undefined);
  replaceTextRef.current = (newText, options) => {
    if (!loadedRef.current) return;
    const previousText = textRef.current;
    const previousPosition = positionRef.current;
    const previousActiveId = libraryRef.current.library.activeId;
    if (getUtf8ByteLength(newText) > MAX_TEXT_BYTES) {
      showSnackbar({ message: tx(`Metin çok uzun (${formatKilobytes(getUtf8ByteLength(newText))}).`, 'Text is too long.'), tone: 'error' });
      return;
    }
    engine.stop();
    commitPosition();
    syncItemPosition();
    let savedPrevious = false;
    if (options.autoSavePrevious && previousText.trim() && previousText !== newText && !findItemByText(libraryRef.current.library, previousText)) {
      const current = libraryRef.current.library;
      const now = Date.now();
      const id = makeTtsId();
      const item: TtsLibraryItem = { id, title: deriveTitle(previousText), text: previousText, lastPosition: previousPosition, createdAt: now, updatedAt: now };
      savedPrevious = commitLibrary({ ...current, items: [item, ...current.items], bookmarks: moveCurrentBookmarks(current.bookmarks, previousText, id) }, { quiet: true });
    }
    const afterSave = libraryRef.current.library;
    const nextLibrary = options.activeId ? { ...afterSave, activeId: options.activeId } : withoutActiveId(afterSave);
    if (nextLibrary.activeId !== afterSave.activeId) commitLibrary(nextLibrary, { quiet: true });
    editSnapshotRef.current = null;
    setIsEditing(false);
    setErrorText('');
    setStatusText('');
    setText(newText, true);
    movePosition(clampPosition(options.position ?? 0, newText.length), 'now');
    // Opening a text is not progress: the opened item's stored position must not be rewritten on mere open.
    itemPositionDirtyRef.current = false;
    itemSpeedDirtyRef.current = false;
    const canUndo = Boolean(previousText.trim()) && !savedPrevious;
    showSnackbar({
      message: savedPrevious ? `${options.message} ${tx('Önceki metin kütüphaneye kaydedildi.', 'The previous text was saved to the library.')}` : options.message,
      tone: 'success',
      action: canUndo ? {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          if (mountedRef.current) {
            if (textRef.current !== newText) return;
            engine.stop();
            setText(previousText, true);
            movePosition(clampPosition(previousPosition, previousText.length), 'now');
            const latest = libraryRef.current.library;
            if (previousActiveId && latest.items.some((item) => item.id === previousActiveId)) {
              commitLibrary({ ...latest, activeId: previousActiveId }, { quiet: true });
            }
            return;
          }
          // The snackbar outlived the screen: write storage only when nothing changed meanwhile.
          void enqueueWrite(async () => {
            if (((await getStorageItem(TTS_TEXT_KEY)) ?? '') !== newText) return;
            await setStorageItem(TTS_TEXT_KEY, previousText);
            const stored = parseTtsSettings(await getStorageItem(TTS_SETTINGS_KEY));
            await setStorageJson(TTS_SETTINGS_KEY, { ...stored, lastPosition: previousPosition });
          });
        },
      } : undefined,
    });
  };

  const handleImport = async () => {
    if (!loadedRef.current) return;
    const result = await pickTextFile();
    if (result.status === 'canceled') return;
    if (result.status === 'error') {
      showSnackbar({ message: tx(result.message, 'Could not read the file.'), tone: 'error' });
      return;
    }
    if (!result.text.trim()) {
      showSnackbar({ message: tx('Dosya boş görünüyor.', 'The file looks empty.'), tone: 'error' });
      return;
    }
    replaceTextRef.current(result.text, {
      message: result.legacyEncoding
        ? tx(`“${result.name}” içe aktarıldı (Windows-1254).`, `Imported “${result.name}” (Windows-1254).`)
        : tx(`“${result.name}” içe aktarıldı.`, `Imported “${result.name}”.`),
    });
  };

  const handlePaste = async () => {
    try {
      const clip = ((await Clipboard.getStringAsync()) || '').replace(/\r\n?/g, '\n');
      if (!clip.trim()) {
        showSnackbar({ message: tx('Pano boş.', 'Clipboard is empty.') });
        return;
      }
      if (isEditingRef.current) {
        // Insert at the caret while editing.
        const { start, end } = selectionRef.current;
        const current = textRef.current;
        handleEditorChange(current.slice(0, start) + clip + current.slice(end));
        return;
      }
      replaceTextRef.current(clip, { message: tx('Panodaki metin yapıştırıldı.', 'Pasted from clipboard.') });
    } catch {
      showSnackbar({ message: tx('Panoya erişilemedi.', 'Could not access the clipboard.'), tone: 'error' });
    }
  };

  const handleCopy = async () => {
    try {
      await Clipboard.setStringAsync(textRef.current);
      showSnackbar({ message: tx('Metin kopyalandı.', 'Text copied.'), tone: 'success' });
    } catch {
      showSnackbar({ message: tx('Metin kopyalanamadı.', 'Could not copy the text.'), tone: 'error' });
    }
  };

  const handleClear = () => {
    if (!textRef.current) return;
    Alert.alert(tx('Metni Temizle', 'Clear Text'), tx('Tüm metni silmek istediğinizden emin misiniz?', 'Are you sure you want to clear all text?'), [
      { text: tx('İptal', 'Cancel'), style: 'cancel' },
      {
        text: tx('Sil', 'Delete'),
        style: 'destructive',
        onPress: () => {
          const previousText = textRef.current;
          const previousPosition = positionRef.current;
          const previousActiveId = libraryRef.current.library.activeId;
          engine.stop();
          syncItemPosition();
          setText('', true);
          movePosition(0, 'now');
          if (previousActiveId) commitLibrary(withoutActiveId(libraryRef.current.library), { quiet: true });
          editSnapshotRef.current = null;
          setStatusText('');
          setErrorText('');
          setIsEditing(true);
          showSnackbar({
            message: tx('Metin temizlendi.', 'Text cleared.'),
            action: {
              label: tx('Geri al', 'Undo'),
              onAction: () => {
                if (mountedRef.current) {
                  if (textRef.current) return;
                  setText(previousText, true);
                  movePosition(clampPosition(previousPosition, previousText.length), 'now');
                  setIsEditing(false);
                  const latest = libraryRef.current.library;
                  if (previousActiveId && latest.items.some((item) => item.id === previousActiveId)) {
                    commitLibrary({ ...latest, activeId: previousActiveId }, { quiet: true });
                  }
                  return;
                }
                void enqueueWrite(async () => {
                  if ((await getStorageItem(TTS_TEXT_KEY)) ?? '') return;
                  await setStorageItem(TTS_TEXT_KEY, previousText);
                });
              },
            },
          });
        },
      },
    ]);
  };

  // ---------------------------------------------------------------- library

  const saveAsNew = () => {
    const current = libraryRef.current.library;
    const value = textRef.current;
    if (!value.trim()) return;
    const now = Date.now();
    const id = makeTtsId();
    const item: TtsLibraryItem = { id, title: deriveTitle(value), text: value, lastPosition: positionRef.current, speed: settingsRef.current.speed, createdAt: now, updatedAt: now };
    const next: TtsLibrary = { ...current, items: [item, ...current.items], bookmarks: moveCurrentBookmarks(current.bookmarks, value, id), activeId: id };
    if (commitLibrary(next)) {
      haptic('success');
      showSnackbar({ message: tx(`“${item.title}” kaydedildi.`, `Saved “${item.title}”.`), tone: 'success' });
      warnIfLarge(getUtf8ByteLength(serializeTtsLibrary(next)));
    }
  };

  const saveChanges = () => {
    const current = libraryRef.current.library;
    const active = getActiveItem(current);
    const value = textRef.current;
    if (!active || !value.trim()) {
      saveAsNew();
      return;
    }
    const next: TtsLibrary = {
      ...current,
      items: current.items.map((item) => (item.id === active.id ? { ...item, text: value, lastPosition: positionRef.current, updatedAt: Date.now() } : item)),
      bookmarks: moveCurrentBookmarks(current.bookmarks, value, active.id),
    };
    if (commitLibrary(next)) {
      haptic('success');
      showSnackbar({ message: tx(`“${active.title}” güncellendi.`, `Updated “${active.title}”.`), tone: 'success' });
      warnIfLarge(getUtf8ByteLength(serializeTtsLibrary(next)));
    }
  };

  const openItem = (id: string) => {
    const item = libraryRef.current.library.items.find((entry) => entry.id === id);
    if (!item) return;
    setLibrarySheetOpen(false);
    if (getLinkedItem(libraryRef.current.library, textRef.current)?.id === id) {
      if (libraryRef.current.library.activeId !== id) commitLibrary({ ...libraryRef.current.library, activeId: id }, { quiet: true });
      return;
    }
    replaceTextRef.current(item.text, {
      position: item.lastPosition || 0,
      activeId: item.id,
      autoSavePrevious: true,
      message: tx(`“${item.title}” açıldı.`, `Opened “${item.title}”.`),
    });
    applyItemSpeed(item);
  };

  /** Resumes the text at its own speed (items saved before per-item speed keep the global speed). */
  const applyItemSpeed = (item: TtsLibraryItem) => {
    const itemSpeed = getItemSpeed(item);
    if (textRef.current !== item.text || itemSpeed === undefined || itemSpeed === settingsRef.current.speed) return;
    persistSettings({ speed: itemSpeed });
  };

  /** "Baştan başla": opens the item at 0 and stores 0 as its position (explicit user action). */
  const restartItem = (id: string) => {
    const item = libraryRef.current.library.items.find((entry) => entry.id === id);
    if (!item) return;
    setLibrarySheetOpen(false);
    if (getLinkedItem(libraryRef.current.library, textRef.current)?.id === id) {
      if (isActive) startFrom(0);
      else {
        engine.stop();
        movePosition(0, 'now');
      }
      itemPositionDirtyRef.current = true;
      syncItemPosition();
      setStatusText(tx('Başa dönüldü.', 'Back to the start.'));
      return;
    }
    replaceTextRef.current(item.text, {
      position: 0,
      activeId: item.id,
      autoSavePrevious: true,
      message: tx(`“${item.title}” baştan açıldı.`, `Opened “${item.title}” from the start.`),
    });
    if (textRef.current !== item.text) return;
    applyItemSpeed(item);
    itemPositionDirtyRef.current = true;
    syncItemPosition();
  };

  const renameItem = (id: string, title: string) => {
    const current = libraryRef.current.library;
    commitLibrary({ ...current, items: current.items.map((item) => (item.id === id ? { ...item, title, updatedAt: Date.now() } : item)) });
  };

  const restoreDeleted = (item: TtsLibraryItem, removedBookmarks: TtsBookmark[], wasActive: boolean) => {
    const apply = (latest: TtsLibrary, currentText: string) => {
      if (latest.items.some((entry) => entry.id === item.id)) return null;
      const existing = new Set(latest.bookmarks.map((bookmark) => bookmark.id));
      const restored: TtsLibrary = {
        ...latest,
        items: [...latest.items, item],
        bookmarks: [...latest.bookmarks, ...removedBookmarks.filter((bookmark) => !existing.has(bookmark.id))],
      };
      if (wasActive && !latest.activeId && currentText === item.text) restored.activeId = item.id;
      return restored;
    };
    if (mountedRef.current) {
      const restored = apply(libraryRef.current.library, textRef.current);
      if (restored) commitLibrary(restored);
      return;
    }
    void enqueueWrite(async () => {
      const stored = parseTtsLibrary(await getStorageItem(TTS_LIBRARY_KEY));
      if (!stored.ok) return;
      const restored = apply(stored.library, (await getStorageItem(TTS_TEXT_KEY)) ?? '');
      if (restored) await setStorageItem(TTS_LIBRARY_KEY, serializeTtsLibrary(restored));
    });
  };

  const deleteItem = (id: string) => {
    const current = libraryRef.current.library;
    const item = current.items.find((entry) => entry.id === id);
    if (!item) return;
    const removedBookmarks = current.bookmarks.filter((bookmark) => bookmark.itemId === id);
    const wasActive = current.activeId === id;
    const base: TtsLibrary = {
      ...current,
      items: current.items.filter((entry) => entry.id !== id),
      bookmarks: current.bookmarks.filter((bookmark) => bookmark.itemId !== id),
    };
    if (!commitLibrary(wasActive ? withoutActiveId(base) : base)) return;
    haptic('warning');
    const undo = () => {
      setSheetUndo(null);
      restoreDeleted(item, removedBookmarks, wasActive);
    };
    const label = tx(`“${item.title}” silindi.`, `Deleted “${item.title}”.`);
    setSheetUndo({ label, run: undo });
    showSnackbar({ message: label, action: { label: tx('Geri al', 'Undo'), onAction: undo } });
  };

  const addBookmark = () => {
    const value = textRef.current;
    if (!value.trim()) return;
    const current = libraryRef.current.library;
    const at = getWordRangeAt(value, positionRef.current < value.length ? positionRef.current : 0)?.start ?? 0;
    if (resolvedBookmarks.some((entry) => Math.abs(entry.position - at) < 2)) {
      showSnackbar({ message: tx('Bu konumda zaten bir yer imi var.', 'There is already a bookmark here.') });
      return;
    }
    const owner = bookmarkOwnerId;
    const kept = current.bookmarks.filter((bookmark) => bookmark.itemId !== TTS_CURRENT_TEXT_ID || owner !== TTS_CURRENT_TEXT_ID || resolveBookmarkPosition(value, bookmark) !== null);
    if (kept.length >= TTS_MAX_BOOKMARKS) {
      showSnackbar({ message: tx('Yer imi sınırına ulaşıldı. Eski yer imlerini silin.', 'Bookmark limit reached.'), tone: 'error' });
      return;
    }
    const bookmark: TtsBookmark = { id: makeTtsId(), itemId: owner, position: at, snippet: makeSnippet(value, at), createdAt: Date.now() };
    if (commitLibrary({ ...current, bookmarks: [...kept, bookmark] })) {
      haptic('success');
      showSnackbar({ message: tx(`Yer imi eklendi (%${getProgressPercent(at, value.length)}).`, `Bookmark added (${getProgressPercent(at, value.length)}%).`), tone: 'success' });
    }
  };

  const deleteBookmark = (id: string) => {
    const current = libraryRef.current.library;
    const bookmark = current.bookmarks.find((entry) => entry.id === id);
    if (!bookmark) return;
    if (!commitLibrary({ ...current, bookmarks: current.bookmarks.filter((entry) => entry.id !== id) })) return;
    const undo = () => {
      setSheetUndo(null);
      if (!mountedRef.current) return;
      const latest = libraryRef.current.library;
      if (latest.bookmarks.some((entry) => entry.id === id)) return;
      commitLibrary({ ...latest, bookmarks: [...latest.bookmarks, bookmark] });
    };
    const label = tx('Yer imi silindi.', 'Bookmark deleted.');
    setSheetUndo({ label, run: undo });
    showSnackbar({ message: label, action: { label: tx('Geri al', 'Undo'), onAction: undo } });
  };

  // ---------------------------------------------------------------- render

  const progressPercent = getProgressPercent(position, text.length);
  const canResume = position > 0 && position < text.length;
  const highlightStart = isActive && engine.currentRange ? engine.currentRange.start : canResume ? position : -1;
  const effectiveVoice = resolvedVoice.voice;
  const voiceLabel = effectiveVoice
    ? `${settings.voiceMobile && resolvedVoice.source === 'preferred' ? '' : `${tx('Otomatik', 'Auto')} · `}${effectiveVoice.name}`
    : voices.length ? tx('Sistem sesi', 'System voice') : tx('Sistem sesi (Türkçe)', 'System voice');
  const voiceMismatch = Boolean(
    settings.voiceMobile && effectiveVoice && textLanguage && resolvedVoice.source === 'preferred' && langBase(effectiveVoice.lang) !== textLanguage,
  );
  const listenMinutes = estimateListenMinutes(wordCount, settings.speed);
  const engineStatusText = engine.status === 'starting'
    ? tx('Okuma hazırlanıyor…', 'Preparing…')
    : engine.status === 'speaking'
      ? `${tx('Okunuyor', 'Reading')} · ${formatSpeed(settings.speed)}`
      : statusText;

  const toolbarChip = (key: string, icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, options: { disabled?: boolean; primary?: boolean; danger?: boolean } = {}) => (
    <Pressable
      key={key}
      onPress={onPress}
      disabled={options.disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.chip, options.primary ? styles.chipPrimary : null, options.disabled ? styles.disabled : null, pressed ? styles.pressed : null]}
    >
      <Ionicons name={icon} size={16} color={options.primary ? uiColors.onPrimary : options.danger ? homeColors.dangerText : homeColors.chipText} />
      <Text style={[styles.chipText, options.primary ? styles.chipTextPrimary : null]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
    </Pressable>
  );

  const saveChip = saveState === 'unsaved'
    ? toolbarChip('save', 'bookmarks-outline', tx('Kaydet', 'Save'), saveAsNew, { disabled: !libraryState.ok })
    : saveState === 'modified'
      ? toolbarChip('save', 'save-outline', tx('Güncelle', 'Update'), saveChanges, { disabled: !libraryState.ok })
      : saveState === 'linked'
        ? toolbarChip('save', 'checkmark-circle-outline', tx('Kayıtlı', 'Saved'), () => setLibrarySheetOpen(true))
        : null;

  return (
    <AppScreen contentStyle={styles.screen}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.top}>
          <AppHeader title={tx('Metin Okuma (TTS)', 'Text to Speech')} icon="volume-medium-outline" />
          <Text style={styles.subline} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            {text.trim()
              ? `${formatCount(wordCount)} ${tx('kelime', 'words')} · ${formatCount(text.length)} ${tx('karakter', 'chars')} · ~${listenMinutes} ${tx('dk', 'min')}${linkedItem ? ` · “${linkedItem.title}”` : ''}`
              : tx('Metni yaz, yapıştır ya da .txt dosyası içe aktar.', 'Type, paste or import a .txt file.')}
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolbar} keyboardShouldPersistTaps="handled">
            {isEditing ? (
              <>
                {toolbarChip('done', 'checkmark', tx('Bitti', 'Done'), finishEditing, { primary: true, disabled: !text.trim() })}
                {editSnapshotRef.current ? toolbarChip('cancel', 'close', tx('İptal', 'Cancel'), cancelEditing) : null}
                {toolbarChip('paste', 'clipboard-outline', tx('Yapıştır', 'Paste'), () => void handlePaste())}
                {toolbarChip('import', 'document-text-outline', tx('Dosya', 'File'), () => void handleImport())}
                {toolbarChip('library', 'library-outline', `${tx('Kütüphane', 'Library')}${library.items.length ? ` ${library.items.length}` : ''}`, () => setLibrarySheetOpen(true))}
              </>
            ) : (
              <>
                {toolbarChip('edit', 'create-outline', tx('Düzenle', 'Edit'), beginEditing, { disabled: !loaded })}
                {toolbarChip('import', 'document-text-outline', tx('Dosya', 'File'), () => void handleImport(), { disabled: !loaded })}
                {toolbarChip('paste', 'clipboard-outline', tx('Yapıştır', 'Paste'), () => void handlePaste(), { disabled: !loaded })}
                {saveChip}
                {toolbarChip('library', 'library-outline', `${tx('Kütüphane', 'Library')}${library.items.length ? ` ${library.items.length}` : ''}`, () => setLibrarySheetOpen(true), { disabled: !loaded })}
                {toolbarChip('copy', 'copy-outline', tx('Kopyala', 'Copy'), () => void handleCopy(), { disabled: !text.trim() })}
                {toolbarChip('clear', 'trash-outline', tx('Temizle', 'Clear'), handleClear, { disabled: !text, danger: true })}
              </>
            )}
          </ScrollView>
        </View>

        {loadError ? (
          <Text style={styles.loadError}>{tx('Kayıtlı veriler okunamadı. Veri kaybını önlemek için değişiklikler kaydedilmiyor.', 'Saved data could not be read; changes are not saved to protect it.')}</Text>
        ) : null}

        <View style={styles.body}>
          {isEditing ? (
            <TextInput
              style={styles.editor}
              multiline
              value={text}
              onChangeText={handleEditorChange}
              onSelectionChange={(event) => {
                selectionRef.current = event.nativeEvent.selection;
                caretTouchedRef.current = true;
              }}
              placeholder={tx('Okunacak metni buraya yazın veya yapıştırın…', 'Type or paste the text to read here…')}
              placeholderTextColor={homeColors.textMuted}
              selectionColor={homeColors.primary}
              textAlignVertical="top"
              autoFocus={Boolean(editSnapshotRef.current)}
              scrollEnabled
              maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
              accessibilityLabel={tx('Okunacak metin', 'Text to read')}
            />
          ) : (
            <TtsReader
              text={text}
              blocks={blocks}
              highlightStart={highlightStart}
              live={isActive}
              bookmarkPositions={bookmarkPositions}
              onWordPress={handleWordPress}
              emptyLabel={loaded ? tx('Metin burada görünecek.', 'The text will appear here.') : tx('Yükleniyor…', 'Loading…')}
              followLabel={tx('Okunan yere git', 'Go to current word')}
            />
          )}
          {voiceMismatch && effectiveVoice && !isEditing ? (
            <View style={styles.hint}>
              <Text style={styles.hintText}>
                {tx(
                  `Metin ${getLanguageLabel(textLanguage || 'tr')} görünüyor, seçili ses ${getLanguageLabel(langBase(effectiveVoice.lang))}.`,
                  'The text language differs from the selected voice.',
                )}
              </Text>
              <Pressable onPress={() => handleVoiceSelect(undefined)} hitSlop={8} accessibilityRole="button">
                <Text style={styles.hintAction}>{tx('Otomatik ses', 'Auto voice')}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {!isEditing ? (
          <TtsPlayerBar
            status={engine.status}
            disabled={!loaded || !text.trim()}
            progressPercent={progressPercent}
            canResume={canResume}
            speed={settings.speed}
            voiceLabel={voiceLabel}
            statusText={engineStatusText}
            errorText={errorText}
            bottomInset={0}
            labels={{
              play: tx('Oku', 'Play'),
              pause: tx('Duraklat', 'Pause'),
              resume: tx('Devam et', 'Resume'),
              prev: tx('Önceki cümle', 'Previous sentence'),
              next: tx('Sonraki cümle', 'Next sentence'),
              stop: tx('Durdur (konum korunur)', 'Stop (keeps position)'),
              restart: tx('Başa dön', 'Restart'),
              bookmark: tx('Yer imi ekle', 'Add bookmark'),
              voice: tx('Ses', 'Voice'),
              speed: tx('Hız', 'Speed'),
              progress: tx('Okuma ilerlemesi', 'Reading progress'),
            }}
            onPlayPause={handlePlayPause}
            onStop={handleStop}
            onRestart={handleRestart}
            onPrev={handlePrev}
            onNext={handleNext}
            onSeekPercent={(percent) => seekTo(Math.round((percent / 100) * textRef.current.length))}
            onSpeedChange={handleSpeedChange}
            onOpenVoices={() => setVoiceSheetOpen(true)}
            onBookmark={addBookmark}
          />
        ) : null}
      </KeyboardAvoidingView>

      <TtsVoiceSheet
        visible={voiceSheetOpen}
        onClose={() => setVoiceSheetOpen(false)}
        voices={voiceOptions}
        selectedId={settings.voiceMobile && voiceOptions.some((voice) => voice.id === settings.voiceMobile) ? settings.voiceMobile : undefined}
        effectiveId={effectiveVoice?.id}
        textLanguage={textLanguage}
        previewDisabled={isActive}
        onSelect={handleVoiceSelect}
        onPreview={handleVoicePreview}
        tx={tx}
      />
      <TtsLibrarySheet
        visible={librarySheetOpen}
        onClose={() => {
          setLibrarySheetOpen(false);
          setSheetUndo(null);
        }}
        items={library.items}
        writable={libraryState.ok && loaded}
        sizeBytes={libraryBytes}
        activeId={linkedItem?.id ?? activeItem?.id}
        saveState={saveState}
        bookmarks={resolvedBookmarks}
        undoLabel={sheetUndo?.label ?? null}
        onUndo={() => sheetUndo?.run()}
        onSaveCurrent={saveChanges}
        onSaveAsNew={saveAsNew}
        onOpen={openItem}
        onRestartItem={restartItem}
        livePosition={position}
        onRename={renameItem}
        onDelete={deleteItem}
        onJumpBookmark={(target) => {
          setLibrarySheetOpen(false);
          seekTo(target);
        }}
        onDeleteBookmark={deleteBookmark}
        tx={tx}
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingHorizontal: 0, paddingTop: 0 },
  flex: { flex: 1 },
  top: { paddingHorizontal: HOME_GUTTER, gap: 6 },
  subline: { color: homeColors.textSecondary, fontSize: 13, textAlign: 'center', marginTop: -8 },
  toolbar: { gap: 8, paddingVertical: 6, paddingRight: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: homeColors.chipBorder,
    backgroundColor: homeColors.chip,
  },
  chipPrimary: { backgroundColor: homeColors.primary, borderColor: homeColors.primary },
  chipText: { color: homeColors.chipText, fontSize: 13, fontFamily: uiFonts.bold },
  chipTextPrimary: { color: uiColors.onPrimary },
  loadError: {
    marginHorizontal: HOME_GUTTER,
    marginBottom: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: homeColors.dangerSoft,
    color: homeColors.dangerText,
    fontSize: 13,
  },
  body: { flex: 1, paddingHorizontal: HOME_GUTTER, paddingTop: 4, paddingBottom: 10, gap: 8 },
  editor: {
    flex: 1,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: homeColors.chipActiveBorder,
    backgroundColor: homeColors.surface,
    color: homeColors.textPrimary,
    fontSize: 17,
    lineHeight: 26,
  },
  hint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: homeColors.warningSoft,
  },
  hintText: { flex: 1, color: homeColors.warningText, fontSize: 12 },
  hintAction: { color: homeColors.accent, fontSize: 13, fontFamily: uiFonts.extrabold },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
});

