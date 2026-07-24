import { Ionicons } from '@expo/vector-icons';
import { isRunningInExpoGo } from 'expo';
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker'; // ImagePicker import edildi
import { openDatabaseSync, SQLiteDatabase } from 'expo-sqlite';
import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Keyboard,
    KeyboardAvoidingView,
    Platform,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';

import { AppHeader } from '@/components/ui/AppHeader';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { uiColors } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { getStorageJson, setStorageJson } from '@/utils/storage';
import { DEEPL_TRANSLATE_URL, fetchWithWorkerAuth } from '@/utils/workerApi';

const DB_NAME = 'en-tr-sozluk.db';
const DEEPL_API_KEY = String(process.env.EXPO_PUBLIC_DEEPL_API_KEY || '').trim();
const DIRECT_DEEPL_API_URL = 'https://api-free.deepl.com/v2/translate';
const LEARNED_WORDS_KEY = '@CeviriScreen:learnedWords';
const RECENT_SEARCHES_KEY = '@CeviriScreen:recentSearches';
const LEARNED_WORDS_NOTIFICATION_CHANNEL_ID = 'learned_words_reminder_channel';
const LEARNED_WORD_NOTIFICATION_IDS = ['learned_word_morning_reminder', 'learned_word_evening_reminder'] as const;
const RECENT_SEARCHES_MAX_COUNT = 12;
type NotificationsModule = typeof import('expo-notifications');

const loadNotificationsModule = async (): Promise<NotificationsModule | null> => {
  if (isRunningInExpoGo()) return null;
  return import('expo-notifications');
};

interface LearnedWordItem {
  id: string;
  originalWord: string;
  translatedWord: string;
  direction: 'en2tr' | 'tr2en';
  createdAt: number;
}

interface RecentSearchItem {
  id: string;
  query: string;
  direction: 'en2tr' | 'tr2en';
  createdAt: number;
}


const CeviriScreen = () => {
  const { tx } = useLanguage();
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
  const [isLearnedWordsExpanded, setIsLearnedWordsExpanded] = useState(false); // Yeni state
  const [isOcrLoading, setIsOcrLoading] = useState(false); // OCR yükleme durumu için state
  const [isInputFromOcr, setIsInputFromOcr] = useState(false); // OCR ile metin eklendi mi?

  const networkOrApiErrorAlertShownSinceLastSuccess = React.useRef(false);

  const detectDirectionFromText = (text: string): 'en2tr' | 'tr2en' => {
    const normalized = text.toLocaleLowerCase('tr-TR');
    const turkishCharMatches = normalized.match(/[çğıöşü]/g)?.length || 0;
    const asciiLetterMatches = normalized.match(/[a-z]/g)?.length || 0;
    const turkishWordHits = [' ve ', ' bir ', ' için ', ' değil ', 'çok ', ' ile '].reduce(
      (acc, word) => (normalized.includes(word) ? acc + 1 : acc),
      0
    );
    if (turkishCharMatches > 0 || turkishWordHits >= 2) return 'tr2en';
    if (asciiLetterMatches > 0) return 'en2tr';
    return 'en2tr';
  };

  const recognizeTextFromImage = async (uri: string): Promise<string | null> => {
    if (Platform.OS === 'web') {
      Alert.alert('OCR Desteklenmiyor', 'Web sürümünde OCR özelliği henüz desteklenmiyor.');
      return null;
    }
    try {
      const textRecognitionModule = await import('@react-native-ml-kit/text-recognition');
      const result = await textRecognitionModule.default.recognize(uri);
      return result.text;
    } catch (error) {
      console.error("ML Kit Text Recognition Hatası:", error);
      Alert.alert("OCR Hatası", "Resimden metin okunurken bir sorun oluştu. Lütfen tekrar deneyin.");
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
        const fileInfo = await FileSystem.getInfoAsync(dbPath);

        if (!fileInfo.exists) {
          await FileSystem.makeDirectoryAsync(dbDir, { intermediates: true });
          await FileSystem.copyAsync({
            from: asset.localUri!,
            to: dbPath,
          });
        }

        const database = openDatabaseSync(DB_NAME);
        setDb(database);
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

  useEffect(() => {
    const loadInitialData = async () => {
      try {
        const storedWords = await getStorageJson<LearnedWordItem[]>(LEARNED_WORDS_KEY, []);
        if (Array.isArray(storedWords)) setLearnedWords(storedWords);
        const storedRecentSearches = await getStorageJson<RecentSearchItem[]>(RECENT_SEARCHES_KEY, []);
        if (Array.isArray(storedRecentSearches)) {
          const normalizedRecentSearches = storedRecentSearches.slice(0, RECENT_SEARCHES_MAX_COUNT);
          setRecentSearches(normalizedRecentSearches);
          if (normalizedRecentSearches.length !== storedRecentSearches.length) {
            await setStorageJson(RECENT_SEARCHES_KEY, normalizedRecentSearches);
          }
        }
      } catch (e) {
        console.error("Çeviri başlangıç verileri yüklenirken hata:", e);
      }
    };
    loadInitialData();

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

    const fetchSuggestionsFromDb = () => {
      const currentTrimmedInput = input.trim();
      const suggestionSearchTerm = currentTrimmedInput + '%';
      const suggestionQuerySql =
        direction === 'en2tr'
          ? `SELECT DISTINCT word FROM dictionary WHERE word LIKE ? LIMIT 4`
          : `SELECT DISTINCT tr FROM dictionary WHERE tr LIKE ? LIMIT 4`;
      try {
        const rawSuggestions = db.getAllSync(suggestionQuerySql, [suggestionSearchTerm]);
        const processedSuggestions = rawSuggestions.map((item: any) =>
          direction === 'en2tr' ? item.word : item.tr
        );
        setSuggestions(processedSuggestions);
      } catch (error) {
        console.error('DB Öneri Hatası (suggestions):', error);
        setSuggestions([]);
      }
    };

    fetchSuggestionsFromDb();
  }, [input, direction, db, loadingDb, isInputFromOcr]); // isInputFromOcr bağımlılıklara eklendi

  useEffect(() => {
    // Ana çeviri için useEffect (debouncedInput değiştikçe çalışır)
    if (loadingDb) {
      setResults([]);
      setTranslationSource(null);
      return;
    }

    // debouncedInput zaten trimlenmiş olarak geliyor.
    if (!debouncedInput) {
      setResults([]);
      setTranslationSource(null);
      return;
    }

    const fetchResultsFromDbOnly = () => {
      console.log("Yerel veritabanı ana sonuçlar için kullanılıyor.");
      if (!db) {
        setResults([]);
        if (debouncedInput) setTranslationSource('api');
        else setTranslationSource(null);
        return;
      }
      let finalResults: { word: string; tr: string }[] = [];
      // debouncedInput zaten useEffect başında kontrol edildiği için boş olmamalı,
      // ama yine de bir güvenlik kontrolü eklenebilir.
      if (!debouncedInput) {
        setResults([]);
        setTranslationSource(null);
        return;
      }
      const searchTermForResults = debouncedInput + '%'; // debouncedInput zaten trimlenmiş

      
      // 1. Tam eşleşmeyi ara
      const exactMatchQuerySql =
        direction === 'en2tr'
          ? 'SELECT word, tr FROM dictionary WHERE LOWER(word) = LOWER(?)'
          : 'SELECT word, tr FROM dictionary WHERE LOWER(tr) = LOWER(?)';
      try {
        const exactMatchResult = db.getAllSync(exactMatchQuerySql, [debouncedInput]) as { word: string; tr: string }[];
        if (exactMatchResult.length > 0) {
          exactMatchResult.forEach(match => finalResults.push(match));
        }
      } catch (error) {
        console.error('DB Tam Eşleşme Arama Hatası (exactMatch):', error);
      }
      // 2. Benzer sonuçları (LIKE) ara.
      const likeQueryLimit = 20;
      const resultsQuerySql =
        direction === 'en2tr'
          ? `SELECT word, tr FROM dictionary WHERE word LIKE ? LIMIT ${likeQueryLimit}`
          : `SELECT word, tr FROM dictionary WHERE tr LIKE ? LIMIT ${likeQueryLimit}`;
      const queryParams = [searchTermForResults];

      try {
        const likeResults = db.getAllSync(resultsQuerySql, queryParams) as { word: string; tr: string }[];
        likeResults.forEach(likeItem => {
          const isDuplicateOfExactMatch = finalResults.some(
            exactItem =>
              (exactItem.word?.toLowerCase() === likeItem.word?.toLowerCase()) && // Null check eklendi
              (exactItem.tr?.toLowerCase() === likeItem.tr?.toLowerCase())   // Null check eklendi
          );
          if (!isDuplicateOfExactMatch) {
            finalResults.push(likeItem);
          }
        });
        setResults(finalResults);
        if (finalResults.length === 0 && debouncedInput.includes(" ")) { // Eğer boşluk varsa ve DB'den sonuç yoksa API'yi zorla (cümle çevirisi için)
            console.log("DB'de cümle için sonuç bulunamadı, API denemesi yapıldı (veya yapılacak).");
        }
      } catch (error) {
        console.error('DB LIKE Arama Hatası (likeResults):', error);
        setResults([]); // Hata durumunda sonuçları temizle
      }
      // Çeviri kaynağını ayarla
      if (debouncedInput) setTranslationSource('db');
      else setTranslationSource(null);
    };

    const fetchFromApi = async () => {
      console.log("DeepL API kullanılıyor.");
      const useWorkerDeepL = Boolean(DEEPL_TRANSLATE_URL);
      const hasDirectDeepLKey = Boolean(DEEPL_API_KEY && !DEEPL_API_KEY.startsWith("YOUR_") && DEEPL_API_KEY.length >= 30);
      if (!useWorkerDeepL && !hasDirectDeepLKey) {
        Alert.alert("API Anahtarı Eksik", "Lütfen .env içindeki EXPO_PUBLIC_DEEPL_API_KEY değerini ayarlayın. Şimdilik yerel sözlük kullanılacak.");
        fetchResultsFromDbOnly();
        return; // API anahtarı yoksa veya hatalıysa burada dur
      }


      const sourceLang = direction === 'en2tr' ? 'EN' : 'TR';
      const targetLang = direction === 'en2tr' ? 'TR' : 'EN';

      const params = new URLSearchParams();
      params.append('text', debouncedInput); // API'ye debounced ve trimlenmiş metni gönder
      params.append('target_lang', targetLang);
      params.append('source_lang', sourceLang);

      try {
        const response = await fetchWithWorkerAuth(useWorkerDeepL ? DEEPL_TRANSLATE_URL : DIRECT_DEEPL_API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            ...(useWorkerDeepL ? {} : { Authorization: `DeepL-Auth-Key ${DEEPL_API_KEY}` }),
          },
          body: params.toString(),
        });
        const data = await response.json();

        if (response.ok && data.translations && data.translations.length > 0) {
          const translatedText = data.translations[0].text;
          let apiResultItem: { word: string; tr: string };
          if (direction === 'en2tr') {
            apiResultItem = { word: debouncedInput, tr: translatedText };
          } else { // tr2en
            apiResultItem = { word: translatedText, tr: debouncedInput };
          } 
          const mergedResults: { word: string; tr: string }[] = [apiResultItem];
          const shouldFetchAlternatives = !debouncedInput.includes(' ');

          if (shouldFetchAlternatives && db) {
            const appendIfUnique = (item: { word: string; tr: string }) => {
              const exists = mergedResults.some(
                (existing) =>
                  existing.word?.toLowerCase() === item.word?.toLowerCase() &&
                  existing.tr?.toLowerCase() === item.tr?.toLowerCase()
              );
              if (!exists) mergedResults.push(item);
            };

            const exactMatchQuerySql =
              direction === 'en2tr'
                ? 'SELECT word, tr FROM dictionary WHERE LOWER(word) = LOWER(?)'
                : 'SELECT word, tr FROM dictionary WHERE LOWER(tr) = LOWER(?)';
            const likeQuerySql =
              direction === 'en2tr'
                ? 'SELECT word, tr FROM dictionary WHERE word LIKE ? LIMIT 8'
                : 'SELECT word, tr FROM dictionary WHERE tr LIKE ? LIMIT 8';

            try {
              const exactMatches = db.getAllSync(exactMatchQuerySql, [debouncedInput]) as { word: string; tr: string }[];
              exactMatches.forEach(appendIfUnique);

              const likeMatches = db.getAllSync(likeQuerySql, [`${debouncedInput}%`]) as { word: string; tr: string }[];
              likeMatches.forEach(appendIfUnique);
            } catch (error) {
              console.error('API sonrası alternatif anlamlar alınırken hata:', error);
            }
          }

          setResults(mergedResults.slice(0, 8));
          setTranslationSource('api');
          networkOrApiErrorAlertShownSinceLastSuccess.current = false; // Başarılı API çağrısında bayrağı sıfırla
        } else {
          // API'den geçerli bir yanıt geldi ancak çeviri başarılı değil (örn: 403, 429)
          let detailedErrorMessage = 'Bilinmeyen API hatası.';
          if (data && data.message) {
            detailedErrorMessage = data.message;
          } else if (!response.ok) {
            detailedErrorMessage = `Sunucu hatası: ${response.status} ${response.statusText || ''}`.trim();
          } else { // response.ok ama çeviri yok
            detailedErrorMessage = 'DeepL API yanıtında çeviri bulunamadı.';
          }
          console.error("DeepL API Error (non-network/fetch):", detailedErrorMessage, response.status, data);

          if (!networkOrApiErrorAlertShownSinceLastSuccess.current) {
            let alertTitle = "API Hatası";
            let alertMessage = `${detailedErrorMessage} Yerel sözlük kullanılacak.`;

            if (response.status === 403) {
              alertTitle = "API Kimlik Doğrulama Hatası";
              if (detailedErrorMessage.toLowerCase().includes('legacy authentication method')) {
                alertMessage = 'DeepL kimlik doğrulama yöntemi güncellendi. İstek artık header tabanlı gönderiliyor. Anahtarı kontrol edip tekrar dene. Yerel sözlük kullanılacak. (Hata: 403)';
              } else {
                alertMessage = `DeepL API anahtarı geçersiz veya yetkilendirme başarısız oldu. Lütfen anahtarınızı kontrol edin. Yerel sözlük kullanılacak. (Hata: 403)`;
              }
            } else if (response.status === 429) {
                alertTitle = "API Kullanım Limiti";
                alertMessage = `DeepL API kullanım limitine ulaşıldı. Bir süre sonra tekrar deneyin. Yerel sözlük kullanılacak. (Hata: 429)`;
            } else if (response.status === 456) {
                alertTitle = "API Kota Hatası";
                alertMessage = `DeepL API kotası aşıldı. Yerel sözlük kullanılacak. (Hata: 456)`;
            } else if (!response.ok) {
                alertTitle = "Sunucu Taraflı API Hatası";
                alertMessage = `API sunucusundan beklenmedik bir yanıt alındı (${response.status}). Yerel sözlük kullanılacak.`;
            }
            Alert.alert(alertTitle, alertMessage);
            networkOrApiErrorAlertShownSinceLastSuccess.current = true;
          }
          fetchResultsFromDbOnly();
        }
      } catch (apiError: any) {
        console.error("DeepL API Çeviri Hatası (network/fetch):", apiError.message);
        if (!networkOrApiErrorAlertShownSinceLastSuccess.current) {
          Alert.alert("API Bağlantı Hatası", `Çevrimiçi çeviri yapılırken bir bağlantı sorunu oluştu. İnternet bağlantınızı kontrol edin. Yerel sözlük kullanılacak.`);
          networkOrApiErrorAlertShownSinceLastSuccess.current = true;
        }
        fetchResultsFromDbOnly();
      }
    };
    fetchFromApi(); // Her zaman önce API'yi dene

  }, [debouncedInput, direction, db, loadingDb]); // input yerine debouncedInput'a bağlandı

  const saveLearnedWordsToStorage = async (words: LearnedWordItem[]) => {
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

  const scheduleLearnedWordNotifications = useCallback(async (currentLearnedWords: LearnedWordItem[]) => {
    const notifications = await loadNotificationsModule();
    if (!notifications) return;
    for (const id of LEARNED_WORD_NOTIFICATION_IDS) {
      try {
        await notifications.cancelScheduledNotificationAsync(id);
      } catch {
      }
    }

    if (currentLearnedWords.length === 0) {
      console.log("Hatırlatılacak öğrenilmiş kelime yok.");
      return;
    }

    const scheduleNotificationForTime = async (hour: number, minute: number, identifier: string) => {
      const randomIndex = Math.floor(Math.random() * currentLearnedWords.length);
      const randomWord = currentLearnedWords[randomIndex];
      const notificationBody = `${randomWord.originalWord} ➔ ${randomWord.translatedWord}`;

      try {
        await notifications.scheduleNotificationAsync({
          content: {
            title: tx('✍️ Kelime Hatırlatma!', '✍️ Word Reminder!'),
            body: notificationBody,
            sound: 'default',
            data: { wordId: randomWord.id },
            ...(Platform.OS === 'android' && { channelId: LEARNED_WORDS_NOTIFICATION_CHANNEL_ID }),
          },
          trigger: {
            hour: hour,     // Bildirimin saati
            minute: minute, // Bildirimin dakikası
            // repeats: true, // DailyTrigger için 'repeats' gerekli değil, zaten günlük tekrarlar.
          } as any, // Genel tipe cast et
          identifier: identifier,
        });
        console.log(`${identifier} için bildirim planlandı: ${hour}:${minute} - ${notificationBody}`);
      } catch (e) {
        console.error(`${identifier} bildirimi planlanırken hata:`, e);
      }
    };

    // Sabah 09:00 için
    await scheduleNotificationForTime(12, 0, LEARNED_WORD_NOTIFICATION_IDS[0]); // Sabah 12:00
    // Akşam 19:00 için
    await scheduleNotificationForTime(20, 30, LEARNED_WORD_NOTIFICATION_IDS[1]); // Akşam 20:30
  }, [tx]);

  // learnedWords değiştiğinde bildirimleri yeniden planla
  useEffect(() => {
    // Uygulama ilk açıldığında ve learnedWords yüklendiğinde hemen planlama yapma,
    // bunun yerine kullanıcı bir kelime eklediğinde/çıkardığında tetiklensin
    // veya belirli aralıklarla/app focus olduğunda güncellensin.
    // Şimdilik, her learnedWords değişiminde güncelleyelim.
    scheduleLearnedWordNotifications(learnedWords);
  }, [learnedWords, scheduleLearnedWordNotifications]);

  useEffect(() => {
    const trimmed = debouncedInput.trim();
    if (!trimmed || results.length === 0) return;
    if (trimmed !== input.trim()) return;
    if (!trimmed.includes(' ') && trimmed.length < 3) return;

    const normalizedTrimmed = trimmed.toLocaleLowerCase('tr-TR');
    const hasExactResult = results.some((item) => {
      const sourceText = direction === 'en2tr' ? item.word : item.tr;
      return String(sourceText || '').toLocaleLowerCase('tr-TR') === normalizedTrimmed;
    });

    if (!hasExactResult && translationSource !== 'api' && !trimmed.includes(' ')) return;

    setRecentSearches((prev) => {
      if (prev[0] && prev[0].query === trimmed && prev[0].direction === direction) {
        return prev;
      }
      const filtered = prev.filter((item) => !(item.query === trimmed && item.direction === direction));
      const next: RecentSearchItem[] = [
        { id: `${direction}-${Date.now()}`, query: trimmed, direction, createdAt: Date.now() },
        ...filtered,
      ].slice(0, RECENT_SEARCHES_MAX_COUNT);
      saveRecentSearchesToStorage(next);
      return next;
    });
  }, [debouncedInput, direction, input, results, translationSource]);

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
    setDirection(newDirection);
    setInput(newInputText); // Yeni input, useEffect'i tetikleyerek yeni çeviriyi getirecek
    setIsInputFromOcr(false); // Yön değiştirildiğinde OCR bayrağını sıfırla
    setResults([]); // Önceki sonuçları temizle
    setSuggestions([]); // Önceki önerileri temizle
  };

  const isWordLearned = (original: string, translated: string, dir: 'en2tr' | 'tr2en') => {
    return learnedWords.some(
      lw => lw.originalWord === original && lw.translatedWord === translated && lw.direction === dir
    );
  };

  const toggleLearnedWord = (wordItem: { word: string; tr: string }) => {
    const original = direction === 'en2tr' ? wordItem.word : wordItem.tr;
    const translated = direction === 'en2tr' ? wordItem.tr : wordItem.word;

    let updatedLearnedWords;
    if (isWordLearned(original, translated, direction)) {
      // Kelime zaten öğrenilmiş, çıkar
      updatedLearnedWords = learnedWords.filter(
        lw => !(lw.originalWord === original && lw.translatedWord === translated && lw.direction === direction)
      );
      Alert.alert(tx("Kaldırıldı", "Removed"), `"${original}" ${tx('kelimesi öğrenilenlerden kaldırıldı.', 'was removed from learned words.')}`);
    } else {
      // Kelimeyi öğrenilenlere ekle
      const newLearnedWord: LearnedWordItem = {
        id: `${original}-${direction}-${Date.now()}`,
        originalWord: original,
        translatedWord: translated,
        direction: direction,
        createdAt: Date.now(),
      };
      updatedLearnedWords = [newLearnedWord, ...learnedWords];
      Alert.alert(tx("Eklendi", "Added"), `"${original}" ${tx('kelimesi öğrenilenlere eklendi.', 'was added to learned words.')}`);
    }
    setLearnedWords(updatedLearnedWords);
    saveLearnedWordsToStorage(updatedLearnedWords);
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
        Alert.alert('İzin Gerekli', 'Kamerayı kullanmak için izin vermelisiniz.');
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
        Alert.alert('İzin Gerekli', 'Galeriden resim seçmek için izin vermelisiniz.');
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
          setDirection(detectDirectionFromText(normalizedText));
          setInput(normalizedText);
          setIsInputFromOcr(true); // OCR ile metin eklendiğini işaretle
        } else if (recognizedText === null) {
          // OCR fonksiyonu içinde uyarı verildi, burada ek bir şey yapmaya gerek yok.
        } else {
          Alert.alert('Metin Bulunamadı', 'Resimde okunabilir metin bulunamadı.');
        }
      } catch (error) {
        console.error("OCR Hatası:", error);
        Alert.alert('OCR Hatası', 'Metin tanıma sırasında bir sorun oluştu.');
      } finally {
        setIsOcrLoading(false);
      }
    }
  };

  const removeLearnedWordById = (idToRemove: string) => {
    const wordToRemove = learnedWords.find(lw => lw.id === idToRemove);
    if (!wordToRemove) return;

    const updatedLearnedWords = learnedWords.filter(lw => lw.id !== idToRemove);
    setLearnedWords(updatedLearnedWords);
    saveLearnedWordsToStorage(updatedLearnedWords);
    // Yıldızlanan kelime listesi boşaldıysa ve açıksa, bölümü kapat
    if (updatedLearnedWords.length === 0 && isLearnedWordsExpanded) {
      setIsLearnedWordsExpanded(false);
    }
    Alert.alert(tx("Kaldırıldı", "Removed"), `"${wordToRemove.originalWord}" ${tx('kelimesi öğrenilenlerden kaldırıldı.', 'was removed from learned words.')}`);
  };

  const applyRecentSearch = (item: RecentSearchItem) => {
    setDirection(item.direction);
    setInput(item.query);
    setIsInputFromOcr(false);
    setSuggestions([]);
  };

  const clearRecentSearches = () => {
    setRecentSearches([]);
    saveRecentSearchesToStorage([]);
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


  return (
    <AppScreen>
      <KeyboardAvoidingView
        style={styles.flexGrow}
        // @ts-ignore TODO: style array type issue
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.inner}>
          <AppHeader title={tx('Çeviri Sözlüğü', 'Translation Dictionary')} icon="language-outline" />
          <View style={styles.headerActionsContainer}>
            <AppIconButton
              style={styles.headerActionButton}
              onPress={openImagePickerOptions}
              icon={<Ionicons name="camera-outline" size={26} color="#007AFF" />}
            />
            <AppIconButton
              style={styles.headerActionButton}
              onPress={handleSwapDirection}
              icon={<Ionicons name="swap-horizontal-outline" size={26} color="#007AFF" />}
            />
          </View>

          <View style={styles.directionInfoContainer}>
            <Text style={styles.directionInfoText}>
              {direction === 'en2tr' ? tx('İngilizce → Türkçe', 'English → Turkish') : tx('Türkçe → İngilizce', 'Turkish → English')}
            </Text>
            </View>
            <Text style={styles.sourceInfoText}>
              {tx('Kaynak', 'Source')}: {input.trim().length === 0 ? tx('Aramak için kelime girin', 'Type a word to search') :
                      translationSource === 'api' ? tx('DeepL API (Çevrimiçi)', 'DeepL API (Online)') :
                      translationSource === 'db' ? tx('Yerel Sözlük', 'Local Dictionary') :
                      tx('Kaynak Belirleniyor...', 'Determining source...')}
            </Text>
          {isOcrLoading && (
            <View style={styles.ocrLoadingContainer}>
              <ActivityIndicator size="small" color="#007AFF" />
              <Text style={styles.ocrLoadingText}>{tx('Resimden metin okunuyor...', 'Reading text from image...')}</Text>
            </View>
          )}


          <View style={styles.inputContainer}>
            <AppInput
              style={styles.input}
              placeholder={direction === 'en2tr' ? tx('İngilizce kelime yazın...', 'Type an English word...') : tx('Türkçe kelime yazın...', 'Type a Turkish word...')}
              value={input}
              onChangeText={(text) => {
                setInput(text);
                if (isInputFromOcr) {
                  setIsInputFromOcr(false); // Kullanıcı yazmaya başlarsa OCR bayrağını sıfırla
                }
              }}
              multiline={true} // Metnin birden fazla satırda gösterilmesini sağlar
            />
            {input.length > 0 && (
              <AppIconButton
                style={styles.clearInputButton}
                onPress={() => { setInput(''); setIsInputFromOcr(false); }} // Input temizlendiğinde OCR bayrağını sıfırla
                icon={<Ionicons name="close-circle-outline" size={24} color="#888" />}
              />
            )}
          </View>
          {recentSearches.length > 0 ? (
            <View style={styles.recentSearchesContainer}>
              <View style={styles.recentSearchesHeaderRow}>
                <Text style={styles.recentSearchesHeader}>{tx('Son Aramalar', 'Recent Searches')}</Text>
                <TouchableOpacity onPress={clearRecentSearches} style={styles.recentClearButton}>
                  <Text style={styles.recentClearButtonText}>{tx('Temizle', 'Clear')}</Text>
                </TouchableOpacity>
              </View>
              <FlatList
                horizontal
                data={recentSearches}
                keyExtractor={(item) => item.id}
                showsHorizontalScrollIndicator={false}
                renderItem={({ item }) => (
                  <TouchableOpacity style={styles.recentChip} onPress={() => applyRecentSearch(item)}>
                    <Text style={styles.recentChipDirection}>{item.direction === 'en2tr' ? 'EN→TR' : 'TR→EN'}</Text>
                    <Text style={styles.recentChipText} numberOfLines={1}>{item.query}</Text>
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
            renderItem={({ item }) => (
              <View style={styles.resultItem}>
                <View style={styles.resultTextContainer}>
                  <Text style={styles.word}>{direction === 'en2tr' ? item.word : item.tr}</Text>
                  <Text style={styles.translation}>{direction === 'en2tr' ? item.tr : item.word}</Text>
                </View>
                <AppIconButton
                  onPress={() => toggleLearnedWord(item)}
                  style={styles.learnButton}
                  icon={(
                    <Ionicons
                      name={isWordLearned(direction === 'en2tr' ? item.word : item.tr, direction === 'en2tr' ? item.tr : item.word, direction) ? "star" : "star-outline"}
                      size={24}
                      color={isWordLearned(direction === 'en2tr' ? item.word : item.tr, direction === 'en2tr' ? item.tr : item.word, direction) ? "#FFD700" : "#888"}
                    />
                  )}
                />
              </View>
            )}
            ListEmptyComponent={<Text style={styles.noResultsText}>{input ? tx('Sonuç bulunamadı.', 'No results found.') : tx('Aramak için kelime girin.', 'Type a word to search.')}</Text>}
            contentContainerStyle={styles.listContentContainer}
            keyboardShouldPersistTaps="handled"
          />

          {/* Yıldızlanan Kelimeler Bölümü */}
          {learnedWords.length > 0 && (
            <View style={styles.learnedWordsSection}>
              <TouchableOpacity
                style={styles.learnedWordsHeaderTouchable}
                onPress={() => setIsLearnedWordsExpanded(!isLearnedWordsExpanded)}
                activeOpacity={0.7}
              >
                <Text style={styles.learnedWordsHeaderText}>{tx('⭐ Yıldızlanan Kelimelerim', '⭐ Starred Words')} ({learnedWords.length})</Text>
                <Ionicons
                  name={isLearnedWordsExpanded ? "chevron-up-outline" : "chevron-down-outline"}
                  size={24}
                  color="#FFFFFF"
                />
              </TouchableOpacity>

              {isLearnedWordsExpanded && (
                <FlatList
                  data={learnedWords}
                  keyExtractor={(item) => item.id}
                  renderItem={({ item: learnedItem }) => (
                    <View style={styles.learnedWordItem}>
                      <View style={styles.learnedWordTextContainer}>
                        <Text style={styles.learnedOriginalWord}>
                          {learnedItem.direction === 'en2tr' ? learnedItem.originalWord : learnedItem.translatedWord}
                        </Text>
                        <Text style={styles.learnedTranslatedWord}>
                          {learnedItem.direction === 'en2tr' ? learnedItem.translatedWord : learnedItem.originalWord}
                        </Text>
                      </View>
                      <AppIconButton onPress={() => removeLearnedWordById(learnedItem.id)} style={styles.learnButton} icon={<Ionicons name="star" size={22} color="#FFD700" />} />
                    </View>
                  )}/>
              )}
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </AppScreen>
  );
};

export default CeviriScreen;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  flexGrow: {
    flex: 1,
  },
  inner: {
    flex: 1,
    padding: 16,
  },
  headerActionsContainer: { // Sağdaki ikonlar için
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    marginBottom: 8,
  },
  headerActionButton: {
    marginLeft: 8, // İkonlar arası boşluk
  },
  directionInfoContainer: {
    alignItems: 'center',
    marginBottom: 15,
    paddingVertical: 8,
    backgroundColor: '#1C1C1E',
    borderRadius: 8,
  },
  directionInfoText: {
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  sourceInfoText: {
    fontSize: 12,
    color: '#888',
    textAlign: 'center',
    marginBottom: 10,
  },
  ocrLoadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  ocrLoadingText: {
    marginLeft: 10,
    color: '#007AFF',
    fontSize: 14,
  },
  inputContainer: { // Yeni stil
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1C1C1E',
    borderRadius: 10,
    marginBottom: 15,
  },
  input: {
    flex: 1, // Input alanının genişlemesi için
    // height: 50, // Sabit yükseklik kaldırıldı
    minHeight: 50, // Minimum yükseklik
    maxHeight: 150, // Maksimum yükseklik (örn: 5-6 satır), sonra kaydırma çubuğu çıkar
    // backgroundColor: '#1C1C1E', // Artık inputContainer'da
    color: '#FFFFFF',
    paddingHorizontal: 16,
    // borderRadius: 10, // Artık inputContainer'da
    fontSize: 16,
    textAlignVertical: 'top', // Multiline input için metni yukarıdan başlatır
  },
  clearInputButton: { // Yeni stil
    padding: 0,
  },
  recentSearchesContainer: {
    marginBottom: 10,
  },
  recentSearchesHeader: {
    color: '#AAAAAA',
    fontSize: 14,
  },
  recentSearchesHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    marginLeft: 4,
  },
  recentClearButton: {
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#3A3A3C',
    marginRight: 4,
  },
  recentClearButtonText: {
    color: '#8FB9FF',
    fontSize: 12,
    fontWeight: '600',
  },
  recentChip: {
    backgroundColor: '#1C1C1E',
    borderWidth: 1,
    borderColor: '#33343A',
    borderRadius: 18,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginRight: 8,
    minWidth: 120,
  },
  recentChipDirection: {
    color: '#6EA8FF',
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 2,
  },
  recentChipText: {
    color: '#E0E0E0',
    fontSize: 13,
  },
  suggestionsHeader: {
    color: '#AAAAAA',
    fontSize: 14,
    marginBottom: 6,
    marginLeft: 4, // Input padding'i ile hizalamak için
  },
  suggestionsListContainer: {
    backgroundColor: '#1C1C1E', // Input ile aynı arka plan
    borderRadius: 8,
    maxHeight: 180, // Öneri listesinin maksimum yüksekliği
    marginBottom: 10, // Ana sonuç listesiyle arasında boşluk
    // Öneriler inputun hemen altında ve diğer içeriklerin üzerinde görünebilir
    // Eğer inputun altına tam yapışık ve overlay gibi istenirse:
    // position: 'absolute',
    // top: 200, // Bu değeri inputun pozisyonuna göre ayarlamanız gerekir
    // left: 16, right: 16, // inner padding ile aynı
    // zIndex: 1,
  },
  suggestionItem: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#3A3A3C', // Ayırıcı için daha yumuşak bir renk
  },
  suggestionText: {
    color: '#C0C0C0', // Sonuçlardaki ana kelimeden biraz daha sönük bir renk
    fontSize: 16,
  },
  listContentContainer: {
    paddingBottom: 20,
  },
  resultItem: {
    backgroundColor: '#1C1C1E',
    paddingVertical: 12,
    paddingHorizontal: 16,
    marginBottom: 10,
    borderRadius: 8,
    flexDirection: 'row', // İkonu metnin sağına almak için
    justifyContent: 'space-between', // Metin ve ikon arasını açmak için
    alignItems: 'center', // Dikeyde ortalamak için
  },
  resultTextContainer: {
    flex: 1, // Metin alanının genişlemesini sağlar
  },
  word: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#E0E0E0',
  },
  translation: {
    fontSize: 14,
    color: '#b0b0b0',
    marginTop: 4,
  },
  noResultsText: {
    textAlign: 'center',
    color: '#888',
    fontSize: 16,
    marginTop: 20,
    fontStyle: 'italic',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#000000',
  },
  loadingText: {
    marginTop: 10,
    color: '#FFFFFF',
    fontSize: 16,
  },
  learnButton: {
    paddingLeft: 15, // Metinle arasında boşluk
    paddingVertical: 0,
  },
  learnedWordsSection: {
    marginTop: 20,
    // borderTopWidth: 1, // Kaldırıldı, header kendi başına ayırıcı olacak
    // borderTopColor: '#3A3A3C',
  },
  learnedWordsHeaderTouchable: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#1C1C1E',
    paddingVertical: 12,
    paddingHorizontal: 15,
    borderRadius: 8,
    // marginBottom: isLearnedWordsExpanded ? 10 : 0, // Bu stil içinde dinamik olamaz, FlatList'e margin verilebilir
  },
  learnedWordsHeaderText: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#FFFFFF',
    // marginBottom: 10, // Touchable'ın padding'i yeterli
    // textAlign: 'center', // Artık flex ile hizalanıyor
  },
  learnedWordItem: {
    backgroundColor: '#1C1C1E',
    paddingVertical: 10,
    paddingHorizontal: 15,
    borderRadius: 8,
    marginBottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8, // Header ile liste arasında boşluk (eğer header'a marginBottom verilmezse)
  },
  learnedWordTextContainer: {
    flex: 1,
  },
  learnedOriginalWord: {
    fontSize: 15, fontWeight: 'bold', color: '#E0E0E0'
  },
  learnedTranslatedWord: { fontSize: 13, color: '#b0b0b0', marginTop: 3 },
});
