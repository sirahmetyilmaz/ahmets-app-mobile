import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { isRunningInExpoGo } from 'expo';
import { Asset } from 'expo-asset';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker'; // ImagePicker import edildi
import { useFocusEffect } from 'expo-router';
import * as Speech from 'expo-speech';
import { openDatabaseSync, SQLiteDatabase } from 'expo-sqlite';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    AppState,
    BackHandler,
    FlatList,
    Keyboard,
    KeyboardAvoidingView,
    Platform,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';

import { CeviriQuiz } from '@/components/screens/ceviri/CeviriQuiz';
import { langColors } from '@/components/screens/ceviri/langTheme';
import { LearnedWordsView } from '@/components/screens/ceviri/LearnedWordsView';
import {
    addRecentSearch,
    applyQuizAnswer,
    detectDirectionFromText,
    guessDirection,
    isSameLearnedPair,
    normalizeLearnedWords,
    normalizeRecentSearches,
    RECENT_SEARCHES_LIMIT,
    type LearnedWord,
    type RecentSearch,
} from '@/components/screens/ceviri/learnedWords';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { haptic } from '@/utils/haptics';
import { getStorageItem, getStorageJson, setStorageJson } from '@/utils/storage';
import { DEEPL_TRANSLATE_URL, fetchWithWorkerAuth, isWorkerAuthRequiredError } from '@/utils/workerApi';

const DB_NAME = 'en-tr-sozluk.db';
const LEARNED_WORDS_KEY = '@CeviriScreen:learnedWords';
const RECENT_SEARCHES_KEY = '@CeviriScreen:recentSearches';
/** Device-local hand-off from other screens (e.g. Metin Analizi): text to translate on open. */
const HANDOFF_KEY = '@Handoff:ceviriText';
const LEARNED_WORDS_NOTIFICATION_CHANNEL_ID = 'learned_words_reminder_channel';
// Old daily reminder ids (never actually scheduled because the trigger had no `type`); still cancelled for safety.
const LEGACY_LEARNED_WORD_NOTIFICATION_IDS = ['learned_word_morning_reminder', 'learned_word_evening_reminder'] as const;
// Reminders are scheduled as one-off DATE triggers (a different random word each time), identified by this prefix.
const LEARNED_WORD_REMINDER_PREFIX = 'learned_word_reminder_';
const LEARNED_WORD_REMINDER_TYPE = 'learned_word_reminder';
// 12:00 and 20:30 every day.
const LEARNED_WORD_REMINDER_TIMES = [
  { hour: 12, minute: 0 },
  { hour: 20, minute: 30 },
] as const;
// The tab is lazy, so reminders are only refreshed when it mounts; schedule two weeks ahead.
const LEARNED_WORD_REMINDER_DAYS = 14;
const RECENT_SEARCHES_MAX_COUNT = RECENT_SEARCHES_LIMIT;
const DEEPL_TIMEOUT_MS = 8000;
const SUGGESTION_DEBOUNCE_MS = 250;
// `word = ? COLLATE NOCASE` (exact) and `word LIKE 'x%'` (prefix) both use this index. SQLite's
// LOWER() and NOCASE both fold ASCII only, so results match the old `LOWER(word) = LOWER(?)` query.
const DICTIONARY_INDEX_SQL = 'CREATE INDEX IF NOT EXISTS idx_dictionary_word_nocase ON dictionary(word COLLATE NOCASE)';
// Same for TR→EN lookups (`tr = ? COLLATE NOCASE`, `tr LIKE 'x%'`), which used to scan the whole table.
const DICTIONARY_TR_INDEX_SQL = 'CREATE INDEX IF NOT EXISTS idx_dictionary_tr_nocase ON dictionary(tr COLLATE NOCASE)';
type NotificationsModule = typeof import('expo-notifications');
type TranslationDirection = 'en2tr' | 'tr2en';
type DictionaryRow = { word: string; tr: string };
type LearnedWordItem = LearnedWord;
type RecentSearchItem = RecentSearch;
type ScreenView = 'translate' | 'learned' | 'quiz';

const loadNotificationsModule = async (): Promise<NotificationsModule | null> => {
  if (isRunningInExpoGo()) return null;
  return import('expo-notifications');
};

const isSameDictionaryRow = (a: DictionaryRow, b: DictionaryRow) =>
  a.word?.toLowerCase() === b.word?.toLowerCase() && a.tr?.toLowerCase() === b.tr?.toLowerCase();

/** Exact matches first, then prefix matches (deduplicated). Never throws. */
const queryDictionary = async (
  database: SQLiteDatabase,
  query: string,
  dir: TranslationDirection,
  likeLimit: number
): Promise<{ rows: DictionaryRow[]; hasExactMatch: boolean }> => {
  const exactMatchQuerySql =
    dir === 'en2tr'
      ? 'SELECT word, tr FROM dictionary WHERE word = ? COLLATE NOCASE'
      : 'SELECT word, tr FROM dictionary WHERE tr = ? COLLATE NOCASE';
  const likeQuerySql =
    dir === 'en2tr'
      ? `SELECT word, tr FROM dictionary WHERE word LIKE ? LIMIT ${likeLimit}`
      : `SELECT word, tr FROM dictionary WHERE tr LIKE ? LIMIT ${likeLimit}`;
  const rows: DictionaryRow[] = [];
  let hasExactMatch = false;
  try {
    const exactMatches = await database.getAllAsync<DictionaryRow>(exactMatchQuerySql, [query]);
    hasExactMatch = exactMatches.length > 0;
    rows.push(...exactMatches);
  } catch (error) {
    console.error('DB Tam Eşleşme Arama Hatası (exactMatch):', error);
  }
  try {
    const likeMatches = await database.getAllAsync<DictionaryRow>(likeQuerySql, [`${query}%`]);
    likeMatches.forEach((item) => {
      if (!rows.some((existing) => isSameDictionaryRow(existing, item))) rows.push(item);
    });
  } catch (error) {
    console.error('DB LIKE Arama Hatası (likeResults):', error);
  }
  return { rows, hasExactMatch };
};

const pad2 = (value: number) => String(value).padStart(2, '0');

const shuffleArray = <T,>(items: T[]): T[] => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

/** Reads and removes the hand-off text (plain text or a JSON string / { text }). */
const consumeHandoffText = async (): Promise<string> => {
  try {
    const raw = await AsyncStorage.getItem(HANDOFF_KEY);
    if (raw === null) return '';
    await AsyncStorage.removeItem(HANDOFF_KEY);
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'string') return parsed.trim();
      if (parsed && typeof parsed === 'object' && typeof (parsed as { text?: unknown }).text === 'string') {
        return String((parsed as { text: string }).text).trim();
      }
    } catch {
      // Plain (non-JSON) text.
    }
    return raw.trim();
  } catch {
    return '';
  }
};

const speakWord = (text: string, isEnglish: boolean) => {
  const content = text.trim();
  if (!content) return;
  try {
    Speech.stop();
    Speech.speak(content.slice(0, 600), { language: isEnglish ? 'en-US' : 'tr-TR', rate: 0.95 });
  } catch (error) {
    console.error('Seslendirme hatası:', error);
  }
};

const CeviriScreen = () => {
  const { tx } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const [input, setInput] = useState('');
  const [results, setResults] = useState<{ word: string; tr: string }[]>([]);
  const [direction, setDirection] = useState<'en2tr' | 'tr2en'>('en2tr');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [db, setDb] = useState<SQLiteDatabase | null>(null);
  const [loadingDb, setLoadingDb] = useState(true);
  const [translationSource, setTranslationSource] = useState<'api' | 'db' | null>(null);
  const [debouncedInput, setDebouncedInput] = useState('');
  const [learnedWords, setLearnedWords] = useState<LearnedWordItem[]>([]);
  const [recentSearches, setRecentSearches] = useState<RecentSearchItem[]>([]);
  const [view, setView] = useState<ScreenView>('translate');
  const [isOcrLoading, setIsOcrLoading] = useState(false); // OCR yükleme durumu için state
  const [isInputFromOcr, setIsInputFromOcr] = useState(false); // OCR ile metin eklendi mi?
  const [hasLoadedLearnedWords, setHasLoadedLearnedWords] = useState(false);
  // True only after '@CeviriScreen:learnedWords' was read as a list (or is empty): see saveLearnedWordsToStorage.
  const learnedWordsWritableRef = useRef(false);
  const [lookupHint, setLookupHint] = useState<string | null>(null);
  const [isLookupPending, setIsLookupPending] = useState(false);
  const lookupRequestIdRef = useRef(0);
  // Set when the user picked the direction by hand; typing auto-detect then waits until the input is cleared.
  const manualDirectionRef = useRef(false);
  // Submit / blur / hand-off: the next result for this text is saved to "Son Aramalar" without the auto rules.
  const pendingExplicitSaveRef = useRef<{ text: string; direction: TranslationDirection } | null>(null);

  const networkOrApiErrorAlertShownSinceLastSuccess = React.useRef(false);

  const recognizeTextFromImage = async (uri: string): Promise<string | null> => {
    if (Platform.OS === 'web') {
      Alert.alert(tx('OCR Desteklenmiyor', 'OCR Not Supported'), tx('Web sürümünde OCR özelliği henüz desteklenmiyor.', 'OCR is not supported on the web version yet.'));
      return null;
    }
    try {
      const textRecognitionModule = await import('@react-native-ml-kit/text-recognition');
      const result = await textRecognitionModule.default.recognize(uri);
      return result.text;
    } catch (error) {
      console.error("ML Kit Text Recognition Hatası:", error);
      Alert.alert(tx('OCR Hatası', 'OCR Error'), tx('Resimden metin okunurken bir sorun oluştu. Lütfen tekrar deneyin.', 'Something went wrong while reading text from the image. Please try again.'));
      return null;
    }
  };

  useEffect(() => {
    const setupDb = async () => {
      setLoadingDb(true); // Yüklemenin başında loadingDb'yi true yap
      try {
        const asset = Asset.fromModule(require('../../assets/sozluk/en-tr-sozluk.db'));
        await asset.downloadAsync();

        const dbDir = FileSystem.documentDirectory + 'SQLite';
        const dbPath = `${dbDir}/${DB_NAME}`;
        const versionPath = `${dbPath}.version`;
        const fileInfo = await FileSystem.getInfoAsync(dbPath);
        // The dictionary is read-only bundled data, so it is safe to replace it when an app
        // update ships a different file (the asset hash changes). User words live elsewhere.
        const bundledVersion = asset.hash || '';
        const versionInfo = fileInfo.exists ? await FileSystem.getInfoAsync(versionPath) : null;
        if (fileInfo.exists && versionInfo && !versionInfo.exists && bundledVersion) {
          // Installs from before version tracking: adopt the existing copy instead of deleting and
          // re-copying 69 MB on the first launch after the update.
          await FileSystem.writeAsStringAsync(versionPath, bundledVersion).catch(() => undefined);
        }
        const installedVersion = fileInfo.exists
          ? await FileSystem.readAsStringAsync(versionPath).catch(() => '')
          : '';
        const needsCopy = !fileInfo.exists || (bundledVersion !== '' && installedVersion !== bundledVersion);

        if (needsCopy) {
          await FileSystem.makeDirectoryAsync(dbDir, { intermediates: true });
          // Copy to a temp file first, so a failed copy (e.g. a full disk) never removes the working dictionary.
          const tempPath = `${dbPath}.tmp`;
          await FileSystem.deleteAsync(tempPath, { idempotent: true });
          await FileSystem.copyAsync({
            from: asset.localUri!,
            to: tempPath,
          });
          if (fileInfo.exists) {
            await FileSystem.deleteAsync(dbPath, { idempotent: true });
            await FileSystem.deleteAsync(`${dbPath}-wal`, { idempotent: true });
            await FileSystem.deleteAsync(`${dbPath}-shm`, { idempotent: true });
          }
          // A rollback journal left by an interrupted index build must never be applied to a fresh copy.
          await FileSystem.deleteAsync(`${dbPath}-journal`, { idempotent: true });
          await FileSystem.moveAsync({ from: tempPath, to: dbPath });
          if (bundledVersion) await FileSystem.writeAsStringAsync(versionPath, bundledVersion);
        }

        const database = openDatabaseSync(DB_NAME);
        setDb(database);
        // Build the lookup indexes once per (re)copied file in the background (a few seconds on the
        // first run; async queries simply wait for them). IF NOT EXISTS makes later opens a no-op.
        database
          .execAsync(DICTIONARY_INDEX_SQL)
          .catch((indexError) => {
            console.error('Sözlük indeksi oluşturulamadı:', indexError);
          })
          .then(() => database.execAsync(DICTIONARY_TR_INDEX_SQL))
          .catch((indexError) => {
            console.error('Türkçe sözlük indeksi oluşturulamadı:', indexError);
          });
      } catch (error) {
        console.error("Veritabanı kurulum hatası:", error);
        setDb(null); // Hata durumunda db'yi null olarak ayarla
        // Kullanıcıya bir hata mesajı gösterilebilir
      } finally {
        setLoadingDb(false);
      }
    };

    setupDb();
  }, []);

  const saveLearnedWordsToStorage = async (words: LearnedWordItem[]) => {
    // Not loaded yet, or the stored value is not a readable list: never overwrite it.
    if (!learnedWordsWritableRef.current) return;
    try {
      await setStorageJson(LEARNED_WORDS_KEY, words);
    } catch (e) {
      console.error("Öğrenilen kelimeler kaydedilirken hata:", e);
    }
  };

  const saveRecentSearchesToStorage = async (items: RecentSearchItem[]) => {
    try {
      await setStorageJson(RECENT_SEARCHES_KEY, items);
    } catch (e) {
      console.error("Son aramalar kaydedilirken hata:", e);
    }
  };

  // Newer learned words / searches from another device replace the loaded copy (the tab stays mounted).
  const reloadTranslationDataRef = useRef<() => void>(() => undefined);
  useCloudDataReload([LEARNED_WORDS_KEY, RECENT_SEARCHES_KEY], () => reloadTranslationDataRef.current());

  useEffect(() => {
    const loadInitialData = async () => {
      try {
        // Raw read: a stored value that exists but is not a readable list must never be overwritten
        // (getStorageJson would turn it into [] and the first star would replace it).
        const rawWords = await getStorageItem(LEARNED_WORDS_KEY);
        let storedWords: unknown = [];
        if (rawWords !== null && rawWords.trim() !== '') {
          try {
            storedWords = JSON.parse(rawWords);
          } catch {
            storedWords = undefined;
          }
          if (storedWords === null) storedWords = [];
        }
        learnedWordsWritableRef.current = Array.isArray(storedWords);
        if (Array.isArray(storedWords)) {
          // One-time, idempotent fix-up: fills missing fields, re-orients old reversed TR→EN entries
          // and merges exact duplicates (all other fields are kept). Written back only if it changed.
          const { words, changed } = normalizeLearnedWords(storedWords);
          setLearnedWords(words);
          if (changed) await saveLearnedWordsToStorage(words);
          // Reminders are only (re)scheduled once the real list is known, so a failed load never cancels them.
          setHasLoadedLearnedWords(true);
        }
        const storedRecentSearches = await getStorageJson<unknown>(RECENT_SEARCHES_KEY, []);
        if (Array.isArray(storedRecentSearches)) {
          const { items, changed } = normalizeRecentSearches(storedRecentSearches);
          setRecentSearches(items);
          if (changed) {
            await setStorageJson(RECENT_SEARCHES_KEY, items);
          }
        }
      } catch (e) {
        console.error("Çeviri başlangıç verileri yüklenirken hata:", e);
      }
    };
    loadInitialData();
    reloadTranslationDataRef.current = () => { void loadInitialData(); };

    // Android için bildirim kanalını ayarla
    if (Platform.OS === 'android') {
      (async () => {
        try {
          const notifications = await loadNotificationsModule();
          if (!notifications) return;
          await notifications.setNotificationChannelAsync(LEARNED_WORDS_NOTIFICATION_CHANNEL_ID, {
            name: 'Öğrenilen Kelime Hatırlatıcıları',
            importance: notifications.AndroidImportance.DEFAULT,
            sound: 'default',
          });
        } catch (error) {
          console.error('Çeviri bildirim kanalı oluşturulamadı:', error);
        }
      })();
    }
  }, []);

  // Hand-off from another screen: prefill, translate and save it as an explicit search (once).
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void consumeHandoffText().then((text) => {
        if (cancelled || !text) return;
        const nextDirection = detectDirectionFromText(text);
        manualDirectionRef.current = true;
        pendingExplicitSaveRef.current = { text, direction: nextDirection };
        setView('translate');
        setIsInputFromOcr(false);
        setSuggestions([]);
        setDirection(nextDirection);
        setInput(text);
      });
      return () => {
        cancelled = true;
      };
    }, [])
  );

  // Android back: the learned words / flashcard views return to the translator first.
  useEffect(() => {
    if (view === 'translate') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setView((current) => (current === 'quiz' ? 'learned' : 'translate'));
      return true;
    });
    return () => subscription.remove();
  }, [view]);

  useEffect(() => {
    // Debounce logic for input
    const handler = setTimeout(() => {
      setDebouncedInput(input.trim());
    }, 500); // Kullanıcı yazmayı bıraktıktan 500ms sonra API'ye git

    return () => {
      clearTimeout(handler);
    };
  }, [input]);

  useEffect(() => {
    // Kelime önerileri için ayrı useEffect (input değiştikçe çalışır)
    // OCR ile metin eklendiyse veya diğer koşullar sağlanmıyorsa önerileri gösterme
    if (isInputFromOcr || !db || loadingDb || !input.trim() || input.trim().length < 2) {
      setSuggestions([]);
      return;
    }

    let cancelled = false;
    const suggestionSearchTerm = input.trim() + '%';
    const suggestionQuerySql =
      direction === 'en2tr'
        ? `SELECT DISTINCT word FROM dictionary WHERE word LIKE ? LIMIT 4`
        : `SELECT DISTINCT tr FROM dictionary WHERE tr LIKE ? LIMIT 4`;
    // Debounced + async so typing never blocks on the (large) dictionary.
    const handler = setTimeout(() => {
      db.getAllAsync<{ word?: string; tr?: string }>(suggestionQuerySql, [suggestionSearchTerm])
        .then((rawSuggestions) => {
          if (cancelled) return;
          setSuggestions(
            rawSuggestions
              .map((item) => (direction === 'en2tr' ? item.word : item.tr))
              .filter((item): item is string => typeof item === 'string' && item.length > 0)
          );
        })
        .catch((error) => {
          console.error('DB Öneri Hatası (suggestions):', error);
          if (!cancelled) setSuggestions([]);
        });
    }, SUGGESTION_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(handler);
    };
  }, [input, direction, db, loadingDb, isInputFromOcr]); // isInputFromOcr bağımlılıklara eklendi

  useEffect(() => {
    // Ana çeviri (debouncedInput değiştikçe çalışır). Offline-first: single words come from the
    // local dictionary; DeepL is only used for phrases or dictionary misses.
    const requestId = ++lookupRequestIdRef.current;
    let cancelled = false;
    // An older response must never overwrite a newer query.
    const isStale = () => cancelled || requestId !== lookupRequestIdRef.current;

    if (loadingDb || !debouncedInput) {
      setResults([]);
      setTranslationSource(null);
      setLookupHint(null);
      setIsLookupPending(false);
      return;
    }

    const query = debouncedInput; // zaten trimlenmiş
    const dir = direction;
    const isSingleWord = !/\s/.test(query);
    const abortController = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;
    let dbRows: DictionaryRow[] = [];
    let hasQueriedDb = false;

    const showDbResults = async (hint: string | null) => {
      if (db && !hasQueriedDb) {
        dbRows = (await queryDictionary(db, query, dir, 20)).rows;
        hasQueriedDb = true;
      }
      if (isStale()) return;
      setResults(dbRows);
      setTranslationSource(db ? 'db' : null);
      setLookupHint(hint);
    };

    const runLookup = async () => {
      setIsLookupPending(true);

      if (db && isSingleWord) {
        const { rows, hasExactMatch } = await queryDictionary(db, query, dir, 20);
        hasQueriedDb = true;
        dbRows = rows;
        if (isStale()) return;
        if (hasExactMatch) {
          setResults(rows);
          setTranslationSource('db');
          setLookupHint(null);
          return;
        }
        // Prefix matches are shown right away while the online translation loads.
        if (rows.length > 0) {
          setResults(rows);
          setTranslationSource('db');
        }
      }

      if (!DEEPL_TRANSLATE_URL) {
        if (!networkOrApiErrorAlertShownSinceLastSuccess.current) {
          Alert.alert(
            tx('Bağlantı Eksik', 'Missing Connection'),
            tx('Çeviri servisi için Worker adresi tanımlı değil. Şimdilik yerel sözlük kullanılacak.', 'No Worker URL is configured for the translation service. The local dictionary will be used for now.')
          );
          networkOrApiErrorAlertShownSinceLastSuccess.current = true;
        }
        await showDbResults(null);
        return;
      }

      try {
        const netState = await NetInfo.fetch();
        if (isStale()) return;
        if (netState.isConnected === false) {
          await showDbResults(tx('Çevrimdışı: yerel sözlük kullanılıyor.', 'Offline: using the local dictionary.'));
          return;
        }
      } catch {
        // NetInfo unavailable: just try the request (it has a timeout).
      }

      const sourceLang = dir === 'en2tr' ? 'EN' : 'TR';
      const targetLang = dir === 'en2tr' ? 'TR' : 'EN';

      const params = new URLSearchParams();
      params.append('text', query); // API'ye debounced ve trimlenmiş metni gönder
      params.append('target_lang', targetLang);
      params.append('source_lang', sourceLang);

      timeoutId = setTimeout(() => {
        timedOut = true;
        abortController.abort();
      }, DEEPL_TIMEOUT_MS);

      try {
        const response = await fetchWithWorkerAuth(DEEPL_TRANSLATE_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          },
          body: params.toString(),
          signal: abortController.signal,
        });
        const data = await response.json().catch(() => null);
        if (isStale()) return;

        if (response.ok && data?.translations && data.translations.length > 0) {
          const translatedText = data.translations[0].text;
          const apiResultItem: DictionaryRow = dir === 'en2tr'
            ? { word: query, tr: translatedText }
            : { word: translatedText, tr: query };
          const mergedResults: DictionaryRow[] = [apiResultItem];
          if (isSingleWord) {
            dbRows.forEach((item) => {
              if (!mergedResults.some((existing) => isSameDictionaryRow(existing, item))) mergedResults.push(item);
            });
          }

          setResults(mergedResults.slice(0, 8));
          setTranslationSource('api');
          setLookupHint(null);
          networkOrApiErrorAlertShownSinceLastSuccess.current = false; // Başarılı API çağrısında bayrağı sıfırla
        } else {
          // API'den geçerli bir yanıt geldi ancak çeviri başarılı değil (örn: 403, 429)
          let detailedErrorMessage = tx('Bilinmeyen API hatası.', 'Unknown API error.');
          if (data && data.message) {
            detailedErrorMessage = data.message;
          } else if (!response.ok) {
            detailedErrorMessage = `${tx('Sunucu hatası', 'Server error')}: ${response.status} ${response.statusText || ''}`.trim();
          } else { // response.ok ama çeviri yok
            detailedErrorMessage = tx('DeepL API yanıtında çeviri bulunamadı.', 'No translation found in the DeepL API response.');
          }
          console.error("DeepL API Error (non-network/fetch):", detailedErrorMessage, response.status, data);

          if (!networkOrApiErrorAlertShownSinceLastSuccess.current) {
            const localFallback = tx('Yerel sözlük kullanılacak.', 'The local dictionary will be used.');
            let alertTitle = tx('API Hatası', 'API Error');
            let alertMessage = `${detailedErrorMessage} ${localFallback}`;

            if (response.status === 403) {
              alertTitle = tx('API Kimlik Doğrulama Hatası', 'API Authentication Error');
              if (detailedErrorMessage.toLowerCase().includes('legacy authentication method')) {
                alertMessage = tx(
                  'DeepL kimlik doğrulama yöntemi güncellendi. İstek artık header tabanlı gönderiliyor. Anahtarı kontrol edip tekrar dene. Yerel sözlük kullanılacak. (Hata: 403)',
                  'The DeepL authentication method was updated. Requests are now sent header-based. Check the key and try again. The local dictionary will be used. (Error: 403)'
                );
              } else {
                alertMessage = tx('Çeviri servisi yetkilendirilemedi. Yerel sözlük kullanılacak. (Hata: 403)', 'The translation service could not be authorized. The local dictionary will be used. (Error: 403)');
              }
            } else if (response.status === 429) {
                alertTitle = tx('API Kullanım Limiti', 'API Rate Limit');
                alertMessage = tx('DeepL API kullanım limitine ulaşıldı. Bir süre sonra tekrar deneyin. Yerel sözlük kullanılacak. (Hata: 429)', 'The DeepL API rate limit was reached. Try again later. The local dictionary will be used. (Error: 429)');
            } else if (response.status === 456) {
                alertTitle = tx('API Kota Hatası', 'API Quota Error');
                alertMessage = tx('DeepL API kotası aşıldı. Yerel sözlük kullanılacak. (Hata: 456)', 'The DeepL API quota was exceeded. The local dictionary will be used. (Error: 456)');
            } else if (!response.ok) {
                alertTitle = tx('Sunucu Taraflı API Hatası', 'Server-side API Error');
                alertMessage = tx(
                  `API sunucusundan beklenmedik bir yanıt alındı (${response.status}). Yerel sözlük kullanılacak.`,
                  `Unexpected response from the API server (${response.status}). The local dictionary will be used.`
                );
            }
            Alert.alert(alertTitle, alertMessage);
            networkOrApiErrorAlertShownSinceLastSuccess.current = true;
          }
          await showDbResults(null);
        }
      } catch (apiError: unknown) {
        if (isStale()) return; // aborted because a newer query started
        if (isWorkerAuthRequiredError(apiError)) {
          // Guest: no online translation, fall back silently with a small hint.
          await showDbResults(tx('Çevrimiçi çeviri için giriş yap. Yerel sözlük kullanılıyor.', 'Sign in for online translation. Using the local dictionary.'));
          return;
        }
        console.error('DeepL API Çeviri Hatası (network/fetch):', timedOut ? 'timeout' : (apiError as { message?: string })?.message);
        await showDbResults(
          timedOut
            ? tx('Çeviri servisi yanıt vermedi. Yerel sözlük kullanılıyor.', 'The translation service did not respond. Using the local dictionary.')
            : tx('Çevrimiçi çeviriye ulaşılamadı. Yerel sözlük kullanılıyor.', 'Online translation is unreachable. Using the local dictionary.')
        );
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    };

    runLookup()
      .catch((error) => console.error('Çeviri araması başarısız:', error))
      .finally(() => {
        if (!isStale()) setIsLookupPending(false);
      });

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
      abortController.abort();
    };
  }, [debouncedInput, direction, db, loadingDb, tx]); // input yerine debouncedInput'a bağlandı

  const scheduleLearnedWordNotifications = useCallback(async (currentLearnedWords: LearnedWordItem[]) => {
    const notifications = await loadNotificationsModule();
    if (!notifications) return;

    // Önce önceden planlanmış tüm kelime hatırlatmalarını iptal et (eski günlük id'ler + DATE hatırlatmaları).
    const idsToCancel = new Set<string>(LEGACY_LEARNED_WORD_NOTIFICATION_IDS);
    try {
      const scheduled = await notifications.getAllScheduledNotificationsAsync();
      scheduled.forEach((item) => {
        const identifier = String(item?.identifier || '');
        const dataType = (item?.content?.data as { type?: unknown } | null | undefined)?.type;
        if (identifier && (identifier.startsWith(LEARNED_WORD_REMINDER_PREFIX) || dataType === LEARNED_WORD_REMINDER_TYPE)) {
          idsToCancel.add(identifier);
        }
      });
    } catch (error) {
      console.log('Planlı kelime hatırlatmaları okunamadı:', error);
    }
    for (const id of idsToCancel) {
      try {
        await notifications.cancelScheduledNotificationAsync(id);
      } catch {
        // ignore stale cancel errors
      }
    }

    if (currentLearnedWords.length === 0) {
      console.log("Hatırlatılacak öğrenilmiş kelime yok.");
      return;
    }

    // A shuffled "bag" so the upcoming reminders show different words (no repeat until all were used).
    let bag: LearnedWordItem[] = [];
    let lastWordId: string | null = null;
    const pickNextWord = () => {
      if (bag.length === 0) bag = shuffleArray(currentLearnedWords);
      let index = bag.length - 1;
      if (bag.length > 1 && bag[index].id === lastWordId) index = 0;
      const [word] = bag.splice(index, 1);
      lastWordId = word.id;
      return word;
    };

    const now = Date.now();
    let scheduledCount = 0;
    for (let dayOffset = 0; dayOffset < LEARNED_WORD_REMINDER_DAYS; dayOffset += 1) {
      for (let slot = 0; slot < LEARNED_WORD_REMINDER_TIMES.length; slot += 1) {
        const { hour, minute } = LEARNED_WORD_REMINDER_TIMES[slot];
        const triggerDate = new Date();
        triggerDate.setHours(0, 0, 0, 0);
        triggerDate.setDate(triggerDate.getDate() + dayOffset);
        triggerDate.setHours(hour, minute, 0, 0);
        if (triggerDate.getTime() <= now + 60 * 1000) continue;

        const word = pickNextWord();
        const identifier = `${LEARNED_WORD_REMINDER_PREFIX}${triggerDate.getFullYear()}${pad2(triggerDate.getMonth() + 1)}${pad2(triggerDate.getDate())}_${slot}`;
        try {
          await notifications.scheduleNotificationAsync({
            identifier,
            content: {
              title: tx('✍️ Kelime Hatırlatma!', '✍️ Word Reminder!'),
              body: `${word.originalWord} ➔ ${word.translatedWord}`,
              sound: 'default',
              data: { screen: 'ceviri', type: LEARNED_WORD_REMINDER_TYPE, wordId: word.id },
            },
            trigger: {
              type: notifications.SchedulableTriggerInputTypes.DATE,
              date: triggerDate,
              ...(Platform.OS === 'android' ? { channelId: LEARNED_WORDS_NOTIFICATION_CHANNEL_ID } : {}),
            },
          });
          scheduledCount += 1;
        } catch (e) {
          console.error(`${identifier} bildirimi planlanırken hata:`, e);
        }
      }
    }
    console.log(`${scheduledCount} kelime hatırlatması planlandı (${LEARNED_WORD_REMINDER_DAYS} gün, 12:00 ve 20:30).`);
  }, [tx]);

  // Runs are chained so two reschedules never interleave their cancel/schedule steps.
  const reminderScheduleQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastReminderScheduleAtRef = useRef(0);
  const learnedWordsRef = useRef<LearnedWordItem[]>([]);
  useEffect(() => {
    learnedWordsRef.current = learnedWords;
  }, [learnedWords]);

  const queueReminderReschedule = useCallback((words: LearnedWordItem[]) => {
    lastReminderScheduleAtRef.current = Date.now();
    reminderScheduleQueueRef.current = reminderScheduleQueueRef.current
      .then(() => scheduleLearnedWordNotifications(words))
      .catch((error) => console.error('Kelime hatırlatmaları planlanamadı:', error));
  }, [scheduleLearnedWordNotifications]);

  // Only the words themselves matter for reminders: flashcard progress fields do not reschedule.
  const reminderSignature = useMemo(
    () => learnedWords.map((word) => `${word.id}\u0001${word.originalWord}\u0001${word.translatedWord}`).join('\u0002'),
    [learnedWords]
  );

  // Uygulama açılışında (sekme yüklendiğinde) ve öğrenilen kelimeler değiştiğinde yeniden planla.
  useEffect(() => {
    if (!hasLoadedLearnedWords) return;
    const handle = setTimeout(() => queueReminderReschedule(learnedWordsRef.current), 1000);
    return () => clearTimeout(handle);
  }, [hasLoadedLearnedWords, reminderSignature, queueReminderReschedule]);

  // App back in the foreground: top the reminder window up (at most every 6 hours).
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !hasLoadedLearnedWords) return;
      if (Date.now() - lastReminderScheduleAtRef.current < 6 * 60 * 60 * 1000) return;
      queueReminderReschedule(learnedWordsRef.current);
    });
    return () => subscription.remove();
  }, [hasLoadedLearnedWords, queueReminderReschedule]);

  const updateRecentSearches = useCallback((updater: (prev: RecentSearchItem[]) => RecentSearchItem[]) => {
    setRecentSearches((prev) => {
      const next = updater(prev);
      if (next !== prev) saveRecentSearchesToStorage(next);
      return next;
    });
  }, []);

  // Saves the shown lookup to "Son Aramalar". Automatic saves need a real result and replace the
  // half-typed prefixes saved a moment earlier ("kit" → "kitap"); submit / blur / hand-off are explicit.
  useEffect(() => {
    const trimmed = debouncedInput.trim();
    if (!trimmed || results.length === 0) return;
    if (trimmed !== input.trim()) return;

    const pending = pendingExplicitSaveRef.current;
    const explicit = Boolean(pending && pending.text === trimmed && pending.direction === direction);
    const normalizedTrimmed = trimmed.toLocaleLowerCase('tr-TR');
    const exactRow = results.find((item) => {
      const sourceText = direction === 'en2tr' ? item.word : item.tr;
      return String(sourceText || '').toLocaleLowerCase('tr-TR') === normalizedTrimmed;
    });
    const hasRealResult = Boolean(exactRow) || translationSource === 'api';

    if (!explicit) {
      if (!trimmed.includes(' ') && trimmed.length < 3) return;
      if (!hasRealResult && !trimmed.includes(' ')) return;
    } else if (isLookupPending && !hasRealResult) {
      // Wait for the online result before saving an explicit search.
      return;
    }
    if (explicit) pendingExplicitSaveRef.current = null;

    const resultRow = exactRow || (translationSource === 'api' ? results[0] : undefined);
    const resultText = resultRow ? String(direction === 'en2tr' ? resultRow.tr : resultRow.word) : undefined;
    updateRecentSearches((prev) => addRecentSearch(prev, trimmed, direction, { result: resultText, explicit }));
  }, [debouncedInput, direction, input, results, translationSource, isLookupPending, updateRecentSearches]);

  const requestExplicitSave = () => {
    const text = input.trim();
    if (!text) return;
    pendingExplicitSaveRef.current = { text, direction };
    // Already showing this lookup: let the save effect run now.
    if (debouncedInput === text && !isLookupPending && results.length > 0) {
      setResults((prev) => [...prev]);
    }
  };

  const handleInputChange = (text: string) => {
    setInput(text);
    if (isInputFromOcr) {
      setIsInputFromOcr(false); // Kullanıcı yazmaya başlarsa OCR bayrağını sıfırla
    }
    if (!text.trim()) {
      manualDirectionRef.current = false;
      return;
    }
    // Typing auto-detect: only switches on a clear signal (Turkish letters, English-only letter groups).
    if (!manualDirectionRef.current) {
      const guessed = guessDirection(text);
      if (guessed && guessed !== direction) setDirection(guessed);
    }
  };

  const handleSwapDirection = () => {
    const oldInput = input.trim();
    const oldDirection = direction;
    const oldResults = [...results]; // Mevcut sonuçların bir kopyasını al
    const currentTranslationSource = translationSource; // Mevcut çeviri kaynağını yakala

    const newDirection = oldDirection === 'en2tr' ? 'tr2en' : 'en2tr';
    let newInputText = '';

    if (oldInput && oldResults.length > 0) {
      const firstResult = oldResults[0];
      if (firstResult) {
        // Hem API hem de DB sonuçları { word: english, tr: turkish } formatında saklandığı için:
        if (currentTranslationSource === 'api' || currentTranslationSource === 'db') {
          if (oldDirection === 'en2tr') { // Önceki yön EN->TR ise, TR çevirisini al
            newInputText = firstResult.tr;
          } else { // Önceki yön TR->EN ise (oldDirection === 'tr2en'), EN karşılığını al
            newInputText = firstResult.word;
          }
        }
      }
    }
    haptic('selection');
    manualDirectionRef.current = Boolean(newInputText);
    setDirection(newDirection);
    setInput(newInputText); // Yeni input, useEffect'i tetikleyerek yeni çeviriyi getirecek
    setIsInputFromOcr(false); // Yön değiştirildiğinde OCR bayrağını sıfırla
    setResults([]); // Önceki sonuçları temizle
    setSuggestions([]); // Önceki önerileri temizle
  };

  const isWordLearned = (original: string, translated: string, dir: 'en2tr' | 'tr2en') => {
    return learnedWords.some((lw) => isSameLearnedPair(lw, original, translated, dir));
  };

  const toggleLearnedWord = (wordItem: { word: string; tr: string }) => {
    // Convention (same as web): originalWord = the source text the user typed, translatedWord = the translation.
    const original = direction === 'en2tr' ? wordItem.word : wordItem.tr;
    const translated = direction === 'en2tr' ? wordItem.tr : wordItem.word;

    if (!learnedWordsWritableRef.current) {
      showSnackbar({ message: tx('Öğrenilen kelimeler okunamadı; veriyi korumak için değişiklik kaydedilmedi.', 'Learned words could not be read; nothing was saved to protect your data.'), tone: 'error' });
      return;
    }
    const dir = direction;
    // Functional update on the latest list (a cloud reload or another tap may have changed it).
    if (isWordLearned(original, translated, dir)) {
      // Kelime zaten öğrenilmiş, çıkar
      setLearnedWords((prev) => {
        const next = prev.filter((lw) => !isSameLearnedPair(lw, original, translated, dir));
        if (next.length === prev.length) return prev;
        saveLearnedWordsToStorage(next);
        return next;
      });
      haptic('light');
      showSnackbar({ message: `"${original}" ${tx('kelimesi öğrenilenlerden kaldırıldı.', 'was removed from learned words.')}` });
    } else {
      // Kelimeyi öğrenilenlere ekle
      const newLearnedWord: LearnedWordItem = {
        id: `${original}-${dir}-${Date.now()}`,
        originalWord: original,
        translatedWord: translated,
        direction: dir,
        createdAt: Date.now(),
      };
      setLearnedWords((prev) => {
        if (prev.some((lw) => isSameLearnedPair(lw, original, translated, dir))) return prev;
        const next = [newLearnedWord, ...prev];
        saveLearnedWordsToStorage(next);
        return next;
      });
      // tone 'success' also fires the success haptic.
      showSnackbar({ message: `"${original}" ${tx('kelimesi öğrenilenlere eklendi.', 'was added to learned words.')}`, tone: 'success' });
      // Starring is a clear "this was my search" signal.
      requestExplicitSave();
    }
  };

  const handleImageSelection = async (source: 'camera' | 'gallery') => {
    let result: ImagePicker.ImagePickerResult | null = null;
    let permissionGranted = false;

    if (source === 'camera') {
      const cameraPermission = await ImagePicker.requestCameraPermissionsAsync();
      if (cameraPermission.granted) {
        permissionGranted = true;
        result = await ImagePicker.launchCameraAsync({
          allowsEditing: true,
          aspect: [4, 3],
          quality: 0.7,
        });
      } else {
        Alert.alert(tx('İzin Gerekli', 'Permission Required'), tx('Kamerayı kullanmak için izin vermelisiniz.', 'You need to allow camera access.'));
      }
    } else { // gallery
      const mediaLibraryPermission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (mediaLibraryPermission.granted) {
        permissionGranted = true;
        result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          allowsEditing: true,
          aspect: [4, 3],
          quality: 0.7,
        });
      } else {
        Alert.alert(tx('İzin Gerekli', 'Permission Required'), tx('Galeriden resim seçmek için izin vermelisiniz.', 'You need to allow photo library access to pick an image.'));
      }
    }

    if (permissionGranted && result && !result.canceled && result.assets && result.assets.length > 0) {
      const imageUri = result.assets[0].uri;
      setIsOcrLoading(true);
      setInput(''); // Önceki metni temizle
      setResults([]);
      setSuggestions([]);
      try {
        const recognizedText = await recognizeTextFromImage(imageUri);
        if (recognizedText && recognizedText.trim() !== '') {
          const normalizedText = recognizedText.trim();
          manualDirectionRef.current = true;
          setDirection(detectDirectionFromText(normalizedText));
          setInput(normalizedText);
          setIsInputFromOcr(true); // OCR ile metin eklendiğini işaretle
        } else if (recognizedText === null) {
          // OCR fonksiyonu içinde uyarı verildi, burada ek bir şey yapmaya gerek yok.
        } else {
          Alert.alert(tx('Metin Bulunamadı', 'No Text Found'), tx('Resimde okunabilir metin bulunamadı.', 'No readable text was found in the image.'));
        }
      } catch (error) {
        console.error("OCR Hatası:", error);
        Alert.alert(tx('OCR Hatası', 'OCR Error'), tx('Metin tanıma sırasında bir sorun oluştu.', 'Something went wrong during text recognition.'));
      } finally {
        setIsOcrLoading(false);
      }
    }
  };

  const removeLearnedWord = (wordToRemove: LearnedWordItem) => {
    const index = learnedWords.findIndex((lw) => lw.id === wordToRemove.id);
    if (index < 0) return;

    // Functional update on the latest list, so words changed meanwhile (cloud reload, quiz) are kept.
    setLearnedWords((prev) => {
      const next = prev.filter((lw) => lw.id !== wordToRemove.id);
      if (next.length === prev.length) return prev;
      saveLearnedWordsToStorage(next);
      return next;
    });
    haptic('light');
    showSnackbar({
      message: `"${wordToRemove.originalWord}" ${tx('kelimesi öğrenilenlerden kaldırıldı.', 'was removed from learned words.')}`,
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          setLearnedWords((prev) => {
            if (prev.some((lw) => lw.id === wordToRemove.id)) return prev;
            const restored = [...prev];
            restored.splice(Math.max(0, Math.min(index, restored.length)), 0, wordToRemove);
            saveLearnedWordsToStorage(restored);
            return restored;
          });
        },
      },
    });
  };

  const answerQuiz = (id: string, known: boolean) => {
    setLearnedWords((prev) => {
      const next = prev.map((item) => (item.id === id ? applyQuizAnswer(item, known) : item));
      saveLearnedWordsToStorage(next);
      return next;
    });
  };

  const copyResultToClipboard = async (item: DictionaryRow) => {
    const source = direction === 'en2tr' ? item.word : item.tr;
    const target = direction === 'en2tr' ? item.tr : item.word;
    try {
      await Clipboard.setStringAsync(`${source} → ${target}`);
      haptic('light');
      showSnackbar({ message: tx('Panoya kopyalandı.', 'Copied to clipboard.') });
    } catch (error) {
      console.error('Kopyalama hatası:', error);
      showSnackbar({ message: tx('Kopyalanamadı.', 'Could not copy.'), tone: 'error' });
    }
  };

  const applyRecentSearch = (item: RecentSearchItem) => {
    haptic('selection');
    manualDirectionRef.current = true;
    setDirection(item.direction);
    setInput(item.query);
    setIsInputFromOcr(false);
    setSuggestions([]);
  };

  const clearRecentSearches = () => {
    const snapshot = recentSearches;
    if (snapshot.length === 0) return;
    setRecentSearches([]);
    saveRecentSearchesToStorage([]);
    haptic('light');
    showSnackbar({
      message: tx('Son aramalar temizlendi.', 'Recent searches cleared.'),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          updateRecentSearches((prev) => [
            ...prev,
            ...snapshot.filter((item) => !prev.some((x) => x.query === item.query && x.direction === item.direction)),
          ].slice(0, RECENT_SEARCHES_MAX_COUNT));
        },
      },
    });
  };

  if (loadingDb) {
    return (
      <AppScreen>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={uiColors.primary} />
          <Text style={styles.loadingText}>{tx('Veritabanı yükleniyor...', 'Database is loading...')}</Text>
        </View>
      </AppScreen>
    );
  }

  const openImagePickerOptions = () => {
    Alert.alert(
      tx('Görsel Seçin', 'Select Image'),
      tx('Metnini çevirmek istediğiniz görseli nereden seçmek istersiniz?', 'Where do you want to select the image to translate text from?'),
      [
        { text: tx('Kameradan Çek', 'Take Photo'), onPress: () => handleImageSelection('camera') },
        { text: tx('Galeriden Seç', 'Choose from Gallery'), onPress: () => handleImageSelection('gallery') },
        { text: tx('İptal', 'Cancel'), style: "cancel" }
      ],
      { cancelable: true }
    );
  };

  if (view === 'learned') {
    return (
      <AppScreen>
        <LearnedWordsView
          words={learnedWords}
          tx={tx}
          onBack={() => setView('translate')}
          onRemove={removeLearnedWord}
          onSpeak={speakWord}
          onStartQuiz={() => setView('quiz')}
        />
      </AppScreen>
    );
  }

  if (view === 'quiz') {
    return (
      <AppScreen>
        <CeviriQuiz
          words={learnedWords}
          tx={tx}
          onAnswer={answerQuiz}
          onSpeak={speakWord}
          onClose={() => setView('learned')}
        />
      </AppScreen>
    );
  }

  const trimmedInput = input.trim();
  const isSearching = trimmedInput.length > 0 && (isLookupPending || debouncedInput !== trimmedInput);
  const sourceLabel = direction === 'en2tr' ? tx('İngilizce', 'English') : tx('Türkçe', 'Turkish');
  const targetLabel = direction === 'en2tr' ? tx('Türkçe', 'Turkish') : tx('İngilizce', 'English');
  const missedCount = learnedWords.filter((item) => item.lastResult === 'unknown').length;

  return (
    <AppScreen>
      <KeyboardAvoidingView
        style={styles.flexGrow}
        // @ts-ignore TODO: style array type issue
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.inner}>
          <AppHeader title={tx('Çeviri Sözlüğü', 'Translation Dictionary')} icon="language-outline" />

          <View style={styles.directionBar}>
            <View style={styles.langPill}>
              <Text style={styles.langPillLabel}>{tx('Kaynak', 'From')}</Text>
              <Text style={styles.langPillText}>{sourceLabel}</Text>
            </View>
            <AppIconButton
              style={styles.swapButton}
              onPress={handleSwapDirection}
              accessibilityLabel={tx('Çeviri yönünü değiştir', 'Swap translation direction')}
              accessibilityHint={tx('Çeviri giriş alanına taşınır', 'The translation moves into the input')}
              icon={<Ionicons name="swap-horizontal" size={22} color={uiColors.onPrimary} />}
            />
            <View style={styles.langPill}>
              <Text style={styles.langPillLabel}>{tx('Hedef', 'To')}</Text>
              <Text style={styles.langPillText}>{targetLabel}</Text>
            </View>
            <AppIconButton
              onPress={openImagePickerOptions}
              variant="surface"
              accessibilityLabel={tx('Görselden metin çevir', 'Translate text from an image')}
              icon={<Ionicons name="camera-outline" size={22} color={langColors.accent} />}
            />
          </View>

          <View style={styles.inputContainer}>
            <AppInput
              style={styles.input}
              placeholder={direction === 'en2tr' ? tx('İngilizce kelime yazın...', 'Type an English word...') : tx('Türkçe kelime yazın...', 'Type a Turkish word...')}
              value={input}
              onChangeText={handleInputChange}
              multiline={true} // Metnin birden fazla satırda gösterilmesini sağlar
              returnKeyType="search"
              submitBehavior="blurAndSubmit"
              onSubmitEditing={requestExplicitSave}
              onBlur={requestExplicitSave}
            />
            {input.length > 0 && (
              <AppIconButton
                style={styles.clearInputButton}
                onPress={() => { handleInputChange(''); }} // Input temizlendiğinde OCR bayrağını sıfırla
                accessibilityLabel={tx('Metni temizle', 'Clear text')}
                icon={<Ionicons name="close-circle" size={22} color={uiColors.textMuted} />}
              />
            )}
          </View>
          <View style={styles.statusRow}>
            <Text style={styles.sourceInfoText} numberOfLines={1}>
              {trimmedInput.length === 0 ? tx('Yazdıkça çevrilir; dil otomatik algılanır.', 'Translates as you type; language is detected automatically.') :
                      isSearching ? tx('Aranıyor…', 'Searching…') :
                      translationSource === 'api' ? tx('Kaynak: DeepL (çevrimiçi)', 'Source: DeepL (online)') :
                      translationSource === 'db' ? tx('Kaynak: yerel sözlük', 'Source: local dictionary') :
                      tx('Kaynak belirleniyor…', 'Determining source…')}
            </Text>
            {isSearching ? <ActivityIndicator size="small" color={langColors.accent} /> : null}
          </View>
          {lookupHint && trimmedInput.length > 0 ? (
            <Text style={styles.lookupHintText}>{lookupHint}</Text>
          ) : null}
          {isOcrLoading && (
            <View style={styles.ocrLoadingContainer}>
              <ActivityIndicator size="small" color={uiColors.primary} />
              <Text style={styles.ocrLoadingText}>{tx('Resimden metin okunuyor...', 'Reading text from image...')}</Text>
            </View>
          )}

          <View style={styles.quickRow}>
            <TouchableOpacity
              style={styles.quickChip}
              onPress={() => { haptic('selection'); setView('learned'); }}
              accessibilityRole="button"
              accessibilityLabel={tx(`Öğrenilen kelimeler, ${learnedWords.length}`, `Learned words, ${learnedWords.length}`)}
            >
              <Ionicons name="star" size={16} color={langColors.star} />
              <Text style={styles.quickChipText}>{tx('Öğrenilenler', 'Learned')}</Text>
              <Text style={styles.quickChipCount}>{learnedWords.length}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.quickChip, learnedWords.length === 0 && styles.disabled]}
              onPress={() => { haptic('selection'); setView('quiz'); }}
              disabled={learnedWords.length === 0}
              accessibilityRole="button"
            >
              <Ionicons name="albums-outline" size={16} color={langColors.accent} />
              <Text style={styles.quickChipText}>{tx('Kartlar', 'Flashcards')}</Text>
              {missedCount > 0 ? <Text style={styles.quickChipCount}>{missedCount}</Text> : null}
            </TouchableOpacity>
          </View>

          {recentSearches.length > 0 ? (
            <View style={styles.recentSearchesContainer}>
              <View style={styles.recentSearchesHeaderRow}>
                <Text style={styles.recentSearchesHeader}>{tx('Son Aramalar', 'Recent Searches')}</Text>
                <TouchableOpacity onPress={clearRecentSearches} style={styles.recentClearButton} accessibilityRole="button">
                  <Text style={styles.recentClearButtonText}>{tx('Temizle', 'Clear')}</Text>
                </TouchableOpacity>
              </View>
              <FlatList
                horizontal
                data={recentSearches}
                keyExtractor={(item) => item.id}
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item }) => (
                  <TouchableOpacity style={styles.recentChip} onPress={() => applyRecentSearch(item)}>
                    <Text style={styles.recentChipDirection}>{item.direction === 'en2tr' ? 'EN→TR' : 'TR→EN'}</Text>
                    <Text style={styles.recentChipText} numberOfLines={1}>{item.query}</Text>
                    {typeof item.result === 'string' && item.result ? (
                      <Text style={styles.recentChipResult} numberOfLines={1}>{item.result}</Text>
                    ) : null}
                  </TouchableOpacity>
                )}
              />
            </View>
          ) : null}
          {/* Öneriler her zaman yerel DB'den gelir, bu yüzden translationSource kontrolüne gerek yok */}
          {suggestions.length > 0 && (
            <>
              <Text style={styles.suggestionsHeader}>{tx('Öneriler (Yerel):', 'Suggestions (Local):')}</Text>
              <View style={styles.suggestionsListContainer}>
                <FlatList
                  data={suggestions}
                  keyExtractor={(item, index) => `suggestion-${index}-${item}`}
                  renderItem={({ item: suggestionText }) => (
                    <TouchableOpacity
                      style={styles.suggestionItem}
                      onPress={() => {
                        pendingExplicitSaveRef.current = { text: suggestionText.trim(), direction };
                        setInput(suggestionText);
                        setSuggestions([]); // Öneriyi seçince listeyi gizle
                        Keyboard.dismiss(); // Klavyeyi kapat
                      }}
                    >
                      <Text style={styles.suggestionText}>{suggestionText}</Text>
                    </TouchableOpacity>
                  )}
                  keyboardShouldPersistTaps="handled"
                />
              </View>
            </>
          )}

          <FlatList
            data={results}
            keyExtractor={(item, index) => `${item.word}-${item.tr}-${index}`} // Daha benzersiz key
            renderItem={({ item }) => {
              const learned = isWordLearned(direction === 'en2tr' ? item.word : item.tr, direction === 'en2tr' ? item.tr : item.word, direction);
              return (
                <View style={styles.resultItem}>
                  <TouchableOpacity
                    style={styles.resultTextContainer}
                    activeOpacity={0.7}
                    delayLongPress={350}
                    onLongPress={() => copyResultToClipboard(item)}
                    accessibilityHint={tx('Kopyalamak için basılı tut', 'Long-press to copy')}
                  >
                    <Text style={styles.word}>{direction === 'en2tr' ? item.word : item.tr}</Text>
                    <Text style={styles.translation}>{direction === 'en2tr' ? item.tr : item.word}</Text>
                  </TouchableOpacity>
                  <AppIconButton
                    onPress={() => speakWord(item.word, true)}
                    accessibilityLabel={tx('İngilizcesini seslendir', 'Pronounce the English word')}
                    icon={<Ionicons name="volume-high-outline" size={21} color={langColors.accent} />}
                  />
                  <AppIconButton
                    onPress={() => copyResultToClipboard(item)}
                    accessibilityLabel={tx('Kopyala', 'Copy')}
                    icon={<Ionicons name="copy-outline" size={20} color={uiColors.textSecondary} />}
                  />
                  <AppIconButton
                    onPress={() => toggleLearnedWord(item)}
                    accessibilityLabel={learned ? tx('Yıldızı kaldır', 'Remove star') : tx('Yıldızla', 'Star')}
                    icon={(
                      <Ionicons
                        name={learned ? "star" : "star-outline"}
                        size={22}
                        color={learned ? langColors.star : uiColors.textMuted}
                      />
                    )}
                  />
                </View>
              );
            }}
            ListEmptyComponent={
              isSearching ? (
                <View style={styles.searchingRow}>
                  <ActivityIndicator size="small" color={langColors.accent} />
                  <Text style={styles.searchingText}>{tx('Aranıyor…', 'Searching…')}</Text>
                </View>
              ) : (
                <Text style={styles.noResultsText}>{trimmedInput ? tx('Sonuç bulunamadı.', 'No results found.') : tx('Aramak için kelime girin.', 'Type a word to search.')}</Text>
              )
            }
            contentContainerStyle={styles.listContentContainer}
            keyboardShouldPersistTaps="handled"
          />
        </View>
      </KeyboardAvoidingView>
    </AppScreen>
  );
};

export default CeviriScreen;

const styles = StyleSheet.create({
  flexGrow: {
    flex: 1,
  },
  inner: {
    flex: 1,
    paddingHorizontal: 2,
  },
  directionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  langPill: {
    flex: 1,
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: langColors.panelBorder,
    backgroundColor: langColors.panel,
  },
  langPillLabel: {
    color: langColors.textMuted,
    fontSize: 11,
    fontFamily: uiFonts.bold,
  },
  langPillText: {
    color: langColors.chipActiveText,
    fontSize: 15,
    fontFamily: uiFonts.bold,
  },
  swapButton: {
    borderRadius: 999,
    backgroundColor: uiColors.primary,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 22,
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  sourceInfoText: {
    flexShrink: 1,
    fontSize: 12,
    color: uiColors.textMuted,
  },
  lookupHintText: {
    fontSize: 12,
    color: langColors.accent,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  ocrLoadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  ocrLoadingText: {
    marginLeft: 10,
    color: langColors.accent,
    fontSize: 14,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: uiColors.border,
    marginBottom: 6,
  },
  input: {
    flex: 1, // Input alanının genişlemesi için
    minHeight: 52, // Minimum yükseklik
    maxHeight: 150, // Maksimum yükseklik (örn: 5-6 satır), sonra kaydırma çubuğu çıkar
    backgroundColor: 'transparent',
    color: uiColors.textPrimary,
    paddingHorizontal: 16,
    paddingTop: 14,
    fontSize: 17,
    textAlignVertical: 'top', // Multiline input için metni yukarıdan başlatır
  },
  clearInputButton: {
    padding: 0,
  },
  quickRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: langColors.chipBorder,
    backgroundColor: langColors.chip,
  },
  quickChipText: {
    color: langColors.chipText,
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  quickChipCount: {
    minWidth: 22,
    textAlign: 'center',
    color: langColors.chipActiveText,
    fontSize: 11,
    fontFamily: uiFonts.extrabold,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: langColors.chipActive,
    overflow: 'hidden',
  },
  disabled: {
    opacity: 0.5,
  },
  recentSearchesContainer: {
    marginBottom: 10,
  },
  recentSearchesHeader: {
    color: uiColors.textSecondary,
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  recentSearchesHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    marginLeft: 4,
  },
  recentClearButton: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: langColors.chipBorder,
    marginRight: 4,
  },
  recentClearButtonText: {
    color: langColors.accent,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  recentChip: {
    backgroundColor: langColors.row,
    borderWidth: 1,
    borderColor: langColors.rowBorder,
    borderRadius: uiRadius.lg,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginRight: 8,
    minWidth: 120,
    maxWidth: 200,
  },
  recentChipDirection: {
    color: langColors.accent,
    fontSize: 10,
    fontFamily: uiFonts.extrabold,
    marginBottom: 2,
  },
  recentChipText: {
    color: uiColors.textPrimary,
    fontSize: 14,
    fontFamily: uiFonts.semibold,
  },
  recentChipResult: {
    color: uiColors.textSecondary,
    fontSize: 12,
    marginTop: 1,
  },
  suggestionsHeader: {
    color: uiColors.textSecondary,
    fontSize: 13,
    marginBottom: 6,
    marginLeft: 4, // Input padding'i ile hizalamak için
  },
  suggestionsListContainer: {
    backgroundColor: uiColors.surface, // Input ile aynı arka plan
    borderRadius: uiRadius.md,
    maxHeight: 180, // Öneri listesinin maksimum yüksekliği
    marginBottom: 10, // Ana sonuç listesiyle arasında boşluk
  },
  suggestionItem: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: uiColors.border,
  },
  suggestionText: {
    color: uiColors.textSecondary, // Sonuçlardaki ana kelimeden biraz daha sönük bir renk
    fontSize: 16,
  },
  listContentContainer: {
    paddingBottom: 20,
  },
  resultItem: {
    backgroundColor: langColors.row,
    borderWidth: 1,
    borderColor: langColors.rowBorder,
    paddingVertical: 6,
    paddingLeft: 14,
    marginBottom: 8,
    borderRadius: uiRadius.lg,
    flexDirection: 'row', // İkonu metnin sağına almak için
    alignItems: 'center', // Dikeyde ortalamak için
  },
  resultTextContainer: {
    flex: 1, // Metin alanının genişlemesini sağlar
    paddingVertical: 6,
  },
  word: {
    fontSize: 16,
    fontFamily: uiFonts.bold,
    color: uiColors.textPrimary,
  },
  translation: {
    fontSize: 14,
    color: uiColors.textSecondary,
    marginTop: 3,
  },
  noResultsText: {
    textAlign: 'center',
    color: uiColors.textMuted,
    fontSize: 15,
    marginTop: 20,
  },
  searchingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 20,
  },
  searchingText: {
    color: uiColors.textSecondary,
    fontSize: 15,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: uiColors.background,
  },
  loadingText: {
    marginTop: 10,
    color: uiColors.textPrimary,
    fontSize: 16,
  },
});
