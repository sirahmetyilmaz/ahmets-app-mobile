import { useLanguage } from '@/context/LanguageContext';
import { getStorageItem, setStorageItem, setStorageJson } from '@/utils/storage';
import { Ionicons } from '@expo/vector-icons';
import { Picker } from '@react-native-picker/picker';
import * as Speech from 'expo-speech';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    Alert,
    Keyboard,
    Modal,
    NativeSyntheticEvent,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TextInputSelectionChangeEventData,
    TextStyle,
    TouchableOpacity,
    View,
    ViewStyle
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const TTS_TEXT_KEY = '@TtsScreen:text';
const TTS_SETTINGS_KEY = '@TtsScreen:settings';

const MAX_SPEECH_CHUNK_LENGTH = 3500; // iOS için ~4000, Android için daha düşük olabilir. Güvenli bir değer.

// İkon boyutları için sabitler (StyleSheet dışında)
const controlButtonIconSizes = {
  standard: 28,
  large: 40,
};

export default function TtsScreen() {
  const { tx } = useLanguage();
  const [text, setText] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [availableVoices, setAvailableVoices] = useState<Speech.Voice[]>([]);
  const [selectedVoice, setSelectedVoice] = useState<string | undefined>(undefined);
  const [currentWordRange, setCurrentWordRange] = useState<{ charIndex: number, charLength: number } | null>(null);
  const [lastSpokenCharIndex, setLastSpokenCharIndex] = useState(0);
  const isChangingSpeedRef = useRef(false);
  const textDisplayScrollViewRef = useRef<ScrollView>(null);
  const [userHasScrolled, setUserHasScrolled] = useState(false);
  const [scrollToHighlightedWord, setScrollToHighlightedWord] = useState(true);
  const [selection, setSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const textInputRef = useRef<TextInput>(null);
  const [isEditingText, setIsEditingText] = useState(false);
  const [textBeforeEdit, setTextBeforeEdit] = useState('');

  const [textDisplayActualHeight, setTextDisplayActualHeight] = useState(0); // ScrollView'ın gerçek yüksekliği için
  const [speedModalVisible, setSpeedModalVisible] = useState(false);
  const [tempPlaybackSpeed, setTempPlaybackSpeed] = useState(playbackSpeed);

  const [charCount, setCharCount] = useState(0);
  const [wordCount, setWordCount] = useState(0);

  const playbackSpeedOptions = [
    { label: '0.25x', value: 0.25 },
    { label: '0.5x', value: 0.5 },
    { label: '0.75x', value: 0.75 },
    { label: '1x (Normal)', value: 1.0 },
    { label: '1.25x', value: 1.25 },
    { label: '1.5x', value: 1.5 },
    { label: '2x', value: 2.0 },
  ];

  const lastSpokenCharIndexRef = useRef(lastSpokenCharIndex);
  const isSpeakingRef = useRef(isSpeaking);
  const textRef = useRef(text);
  const playbackSpeedRef = useRef(playbackSpeed);
  const selectedVoiceRef = useRef(selectedVoice);
  const isEditingTextRef = useRef(isEditingText);

  // Chunking için ref'ler
  const currentChunkGlobalOffsetRef = useRef(0);
  const currentChunkLengthRef = useRef(0);

  useEffect(() => { lastSpokenCharIndexRef.current = lastSpokenCharIndex; }, [lastSpokenCharIndex]);
  useEffect(() => { isSpeakingRef.current = isSpeaking; }, [isSpeaking]);
  useEffect(() => { textRef.current = text; }, [text]);
  useEffect(() => { playbackSpeedRef.current = playbackSpeed; }, [playbackSpeed]);
  useEffect(() => { selectedVoiceRef.current = selectedVoice; }, [selectedVoice]);
  useEffect(() => { isEditingTextRef.current = isEditingText; }, [isEditingText]);


  useEffect(() => {
    const loadData = async () => {
      try {
        const savedText = await getStorageItem(TTS_TEXT_KEY);
        if (savedText !== null) {
          setText(savedText);
          textRef.current = savedText;
        }
        const savedSettings = await getStorageItem(TTS_SETTINGS_KEY);
        if (savedSettings !== null) {
          const { speed, voice, lastPosition } = JSON.parse(savedSettings);
          if (speed) {
            setTempPlaybackSpeed(speed); // Modal için de başlangıç değerini ayarla
            setPlaybackSpeed(speed);
            playbackSpeedRef.current = speed;
          }
          if (voice) {
            setSelectedVoice(voice);
            selectedVoiceRef.current = voice;
          }
          const currentTextForLengthCheck = savedText || textRef.current || "";
          if (lastPosition !== undefined && lastPosition < currentTextForLengthCheck.length && lastPosition >= 0) {
            setLastSpokenCharIndex(lastPosition);
            lastSpokenCharIndexRef.current = lastPosition;
            setSelection({ start: lastPosition, end: lastPosition });
          } else {
            setLastSpokenCharIndex(0);
            lastSpokenCharIndexRef.current = 0;
            setSelection({ start: 0, end: 0 });
          }
        }
      } catch (e) {
        console.error('TTS verileri yüklenirken hata:', e);
      }
    };
    loadData();

    Speech.getAvailableVoicesAsync().then(voices => {
      setAvailableVoices(voices);
      const defaultTurkishVoice = voices.find(v => v.language.startsWith('tr'));
      if (defaultTurkishVoice && !selectedVoiceRef.current) {
        setSelectedVoice(defaultTurkishVoice.identifier);
        selectedVoiceRef.current = defaultTurkishVoice.identifier;
      }
    });

    return () => {
      const performUnmountSave = async () => {
        if (isSpeakingRef.current && lastSpokenCharIndexRef.current > 0 && lastSpokenCharIndexRef.current < textRef.current.length) {
          try {
            const existingSettingsString = await getStorageItem(TTS_SETTINGS_KEY);
            const existingSettings = existingSettingsString ? JSON.parse(existingSettingsString) : {};
            const newSettings = { ...existingSettings, lastPosition: lastSpokenCharIndexRef.current };
            await setStorageJson(TTS_SETTINGS_KEY, newSettings);
          } catch (e) { console.error("Unmount acil kayıt hatası (konuşuyordu):", e); }
        } else if (!isSpeakingRef.current && !isEditingTextRef.current && lastSpokenCharIndexRef.current > 0 && lastSpokenCharIndexRef.current < textRef.current.length) {
          try {
            const existingSettingsString = await getStorageItem(TTS_SETTINGS_KEY);
            const existingSettings = existingSettingsString ? JSON.parse(existingSettingsString) : {};
            const newSettings = { ...existingSettings, lastPosition: lastSpokenCharIndexRef.current };
            await setStorageJson(TTS_SETTINGS_KEY, newSettings);
          } catch (e) { console.error("Unmount acil kayıt hatası (duraklatılmış):", e); }
        }
      };
      performUnmountSave();
      Speech.stop();
      setCurrentWordRange(null);
    };
  }, []);

  useEffect(() => {
    const saveText = async () => {
      try {
        if (textRef.current !== undefined) {
            await setStorageItem(TTS_TEXT_KEY, textRef.current);
        }
      } catch (e) {
        console.error('TTS metni kaydedilirken hata:', e);
      }
    };
    const debounceSave = setTimeout(saveText, 1000);
    return () => clearTimeout(debounceSave);
  }, [text]);

  useEffect(() => {
    const saveSettings = async () => {
      try {
        const existingSettingsString = await getStorageItem(TTS_SETTINGS_KEY);
        const existingSettings = existingSettingsString ? JSON.parse(existingSettingsString) : {};
        let positionToSave = existingSettings.lastPosition || 0;

        if (!isSpeakingRef.current && !isEditingTextRef.current) {
          if (lastSpokenCharIndexRef.current >= 0 && lastSpokenCharIndexRef.current < textRef.current.length) {
            positionToSave = lastSpokenCharIndexRef.current;
          } else {
            positionToSave = 0;
          }
        }

        const newSettings = {
          speed: playbackSpeedRef.current,
          voice: selectedVoiceRef.current,
          lastPosition: positionToSave,
        };

        if (
          newSettings.speed !== existingSettings.speed ||
          newSettings.voice !== existingSettings.voice ||
          ((!isSpeakingRef.current && !isEditingTextRef.current) && newSettings.lastPosition !== existingSettings.lastPosition)
        ) {
          await setStorageJson(TTS_SETTINGS_KEY, newSettings);
        }
      } catch (e) {
        console.error('TTS ayarları kaydedilirken hata:', e);
      }
    };
    const settingsDebounce = setTimeout(saveSettings, 500);
    return () => clearTimeout(settingsDebounce);
  }, [playbackSpeed, selectedVoice, lastSpokenCharIndex, isSpeaking, text, isEditingText]);

  // Update character and word counts when text changes
  useEffect(() => {
    setCharCount(text.length);
    const wordsArray = text.trim().split(/\s+/).filter(word => word.length > 0);
    // If text is empty or only whitespace, word count is 0
    setWordCount(text.trim() === '' ? 0 : wordsArray.length);
  }, [text]);

  const saveCurrentSpeakingPosition = useCallback(async (position: number) => {
    if (position >= 0 && position < textRef.current.length) {
      try {
        const existingSettingsString = await getStorageItem(TTS_SETTINGS_KEY);
        const existingSettings = existingSettingsString ? JSON.parse(existingSettingsString) : {};
        if (existingSettings.lastPosition !== position) {
            const newSettings = { ...existingSettings, lastPosition: position };
            await setStorageJson(TTS_SETTINGS_KEY, newSettings);
        }
      } catch (e) {
        console.error('Konuşma sırasında TTS pozisyonu kaydedilirken hata:', e);
      }
    }
  }, []);

  const speechOptions = useCallback((chunkGlobalOffset: number): Speech.SpeechOptions => {
    currentChunkGlobalOffsetRef.current = chunkGlobalOffset;
    return {
      language: selectedVoiceRef.current ? availableVoices.find(v => v.identifier === selectedVoiceRef.current)?.language : 'tr-TR',
      pitch: 1.0,
      rate: playbackSpeedRef.current,
      voice: selectedVoiceRef.current,
      onStart: () => {
        setIsSpeaking(true);
        setUserHasScrolled(false);
        setScrollToHighlightedWord(true);
      },
      onDone: () => {
        const nextGlobalStartIndex = currentChunkGlobalOffsetRef.current + currentChunkLengthRef.current;

        if (isChangingSpeedRef.current) {
          return;
        }

        if (nextGlobalStartIndex < textRef.current.length) {
          const remainingText = textRef.current.substring(nextGlobalStartIndex);
          const nextChunkText = remainingText.substring(0, MAX_SPEECH_CHUNK_LENGTH);
          currentChunkLengthRef.current = nextChunkText.length;

          if (nextChunkText.trim() !== '') {
            Speech.speak(nextChunkText, speechOptions(nextGlobalStartIndex));
          } else {
            setIsSpeaking(false);
            setCurrentWordRange(null);
            setLastSpokenCharIndex(0);
            lastSpokenCharIndexRef.current = 0;
            setSelection({ start: 0, end: 0 });
          }
        } else {
          setIsSpeaking(false);
          setCurrentWordRange(null);
          setLastSpokenCharIndex(0);
          lastSpokenCharIndexRef.current = 0;
          setSelection({ start: 0, end: 0 });
        }
      },
      onStopped: () => {
        const wasSpeakingBeforeStop = isSpeakingRef.current;
        setIsSpeaking(false);

        if (isChangingSpeedRef.current && wasSpeakingBeforeStop) {
          isChangingSpeedRef.current = false;
          const currentPosition = lastSpokenCharIndexRef.current;
          if (currentPosition < textRef.current.length) {
            const remainingTextAfterStop = textRef.current.substring(currentPosition);
            const chunkToRestart = remainingTextAfterStop.substring(0, MAX_SPEECH_CHUNK_LENGTH);
            currentChunkLengthRef.current = chunkToRestart.length;
            
            if (chunkToRestart.trim() !== '') {
              Speech.speak(chunkToRestart, speechOptions(currentPosition));
            }
          } else {
            setLastSpokenCharIndex(0);
            setCurrentWordRange(null);
            setSelection({ start: 0, end: 0 });
          }
        }
        if (!isChangingSpeedRef.current && wasSpeakingBeforeStop) {
          if (lastSpokenCharIndexRef.current < textRef.current.length) {
            setSelection({ start: lastSpokenCharIndexRef.current, end: lastSpokenCharIndexRef.current });
          }
        }
      },
      onError: (error) => {
        console.error('Speech error:', error);
        Alert.alert(tx('Hata', 'Error'), tx('Metin okunurken bir sorun oluştu.', 'An error occurred while reading text.'));
        setIsSpeaking(false);
        setCurrentWordRange(null);
        setLastSpokenCharIndex(0);
        setSelection({ start: 0, end: 0 });
      },
      onBoundary: ({ charIndex, charLength }: { charIndex: number, charLength: number }) => {
        const globalCharIndex = currentChunkGlobalOffsetRef.current + charIndex;
        setCurrentWordRange({ charIndex: globalCharIndex, charLength });
        setLastSpokenCharIndex(globalCharIndex);
        lastSpokenCharIndexRef.current = globalCharIndex;
        if (isSpeakingRef.current) {
            saveCurrentSpeakingPosition(globalCharIndex);
        }
      },
    };
  }, [availableVoices, saveCurrentSpeakingPosition, tx]);

  const handleSpeak = useCallback(() => {
    if (textRef.current.trim() === '') {
      Alert.alert(tx('Uyarı', 'Warning'), tx('Lütfen okunacak bir metin girin.', 'Please enter text to read.'));
      return;
    }
    Keyboard.dismiss();
    
    if (isSpeakingRef.current) {
      isChangingSpeedRef.current = false;
      Speech.stop();
    } else {
      setIsEditingText(false);
      
      let startPosition = selection.start;
      if (lastSpokenCharIndexRef.current > 0 && 
          lastSpokenCharIndexRef.current < textRef.current.length) {
        startPosition = lastSpokenCharIndexRef.current;
      }
      
      if (startPosition >= textRef.current.length || startPosition < 0) {
        startPosition = 0;
      }

      setLastSpokenCharIndex(startPosition);
      lastSpokenCharIndexRef.current = startPosition;
      setSelection({ start: startPosition, end: startPosition });

      const remainingText = textRef.current.substring(startPosition);
      const firstChunkToSpeak = remainingText.substring(0, MAX_SPEECH_CHUNK_LENGTH);
      
      currentChunkLengthRef.current = firstChunkToSpeak.length;

      if (firstChunkToSpeak.trim() !== '') {
        Speech.speak(firstChunkToSpeak, speechOptions(startPosition));
      } else if (startPosition === 0 && textRef.current.trim() === '') {
        Alert.alert(tx('Uyarı', 'Warning'), tx('Okunacak geçerli bir metin bulunmuyor.', 'No valid text found to read.'));
        setIsSpeaking(false);
      } else {
        setLastSpokenCharIndex(0);
        setCurrentWordRange(null);
        setSelection({ start: 0, end: 0 });
        setIsSpeaking(false);
      }
    }
  }, [speechOptions, selection.start, tx]);

  const handleStop = () => {
    isChangingSpeedRef.current = false;
    Speech.stop();
    setIsSpeaking(false);
    setCurrentWordRange(null);
    setLastSpokenCharIndex(0);
    lastSpokenCharIndexRef.current = 0;
    setSelection({ start: 0, end: 0 });
    setIsEditingText(false);
  };

  const handleSpeedChange = (speed: number) => {
    setPlaybackSpeed(speed);
    if (isSpeakingRef.current) {
      isChangingSpeedRef.current = true;
      Speech.stop();
    }
  };

  const handleVoiceChange = (voiceIdentifier: string) => {
    setSelectedVoice(voiceIdentifier);
    if (isSpeakingRef.current) {
      isChangingSpeedRef.current = true;
      Speech.stop();
    }
  };

  const handleOpenSpeedModal = () => {
    setTempPlaybackSpeed(playbackSpeedRef.current); // Modalı açarken mevcut hızı geçici state'e ata
    setSpeedModalVisible(true);
  };

  const handleConfirmSpeedChange = () => {
    handleSpeedChange(tempPlaybackSpeed);
    setSpeedModalVisible(false);
  };

  const handleToggleEditMode = () => {
    if (isSpeakingRef.current) {
        Speech.stop(); 
    }
    const newEditingState = !isEditingText;
    setIsEditingText(newEditingState);

    if (newEditingState) { 
        setTextBeforeEdit(textRef.current); 
        setTimeout(() => textInputRef.current?.focus(), 0);
        const positionToSet = lastSpokenCharIndexRef.current < textRef.current.length ? lastSpokenCharIndexRef.current : textRef.current.length;
        setSelection({ start: positionToSet, end: positionToSet });
    } else { 
        Keyboard.dismiss();
    }
  };

  const handleSaveEdit = () => {
    Keyboard.dismiss();
    setLastSpokenCharIndex(selection.start); 
    lastSpokenCharIndexRef.current = selection.start;
    setIsEditingText(false); 
  };

  const handleCancelEdit = () => {
    Keyboard.dismiss();
    setText(textBeforeEdit); 
    const previousPosition = lastSpokenCharIndexRef.current;
    setSelection({ start: previousPosition, end: previousPosition });
    // lastSpokenCharIndex state'i zaten ref'ten güncelleniyor, tekrar set etmeye gerek yok.
    setIsEditingText(false); 
  };

  const handleClearText = () => {
    if (textRef.current.trim() === '') return; // Metin zaten boşsa bir şey yapma

    Alert.alert(
      "Metni Temizle",
      "Tüm metni silmek istediğinizden emin misiniz? Bu işlem geri alınamaz.",
      [
        { text: "İptal", style: "cancel" },
        {
          text: "Sil",
          onPress: () => {
            setText('');
            // Metin temizlendiğinde imleç ve konuşma pozisyonunu sıfırla
            setLastSpokenCharIndex(0);
            lastSpokenCharIndexRef.current = 0;
            setSelection({ start: 0, end: 0 });
            setCurrentWordRange(null);
            textInputRef.current?.focus(); // Temizledikten sonra input'a odaklan
          },
          style: "destructive",
        },
      ]
    );
  };

  const renderSpokenText = () => {
    if (!currentWordRange || textRef.current.length === 0) {
      return <Text style={styles.displayText}>{textRef.current}</Text>;
    }

    const { charIndex, charLength } = currentWordRange;
    if (charIndex >= textRef.current.length) {
        return <Text style={styles.displayText}>{textRef.current}</Text>;
    }
    const before = textRef.current.substring(0, charIndex);
    const current = textRef.current.substring(charIndex, charIndex + charLength);
    const after = textRef.current.substring(Math.min(charIndex + charLength, textRef.current.length));
    return (
      <Text style={styles.displayText}>
        {before}
        <Text style={styles.highlightedText}>{current}</Text>
        {after}
      </Text>
    );
  };

  const scrollToCurrentWord = useCallback(() => {
    if (currentWordRange && textDisplayScrollViewRef.current && textRef.current.length > 0) {
      // ScrollView'ın yüksekliğini almamız gerekiyor.
      // Bu, textDisplayScrollViewRef.current.measure metodu ile yapılabilir,
      // ancak bu asenkron olabilir ve karmaşıklığı artırabilir.
      // Şimdilik, textAreaOutputContainer'ın maxHeight değerini yaklaşık bir değer olarak kullanabiliriz.
      // Artık onLayout ile aldığımız textDisplayActualHeight'ı kullanıyoruz.
      const scrollViewHeight: number = textDisplayActualHeight > 0 ? textDisplayActualHeight : (typeof styles.textAreaOutputContainer.maxHeight === 'number' ? styles.textAreaOutputContainer.maxHeight : 500);

      const { charIndex } = currentWordRange;

      // Metnin tamamını geçici bir Text bileşeninde render edip yüksekliğini ölçmek ideal olurdu,
      // ama bu karmaşık. Bunun yerine, karakter indeksine göre yaklaşık bir Y pozisyonu hesaplayalım.
      const rawLineHeight = styles.displayText.lineHeight;
      const estimatedLineHeight: number = (typeof rawLineHeight === 'number' ? rawLineHeight : 24);

      // Satır başına karakter sayısını biraz daha düşük tutarak kaydırmanın daha erken başlamasını sağlayalım.
      // Bu değerler hala tahminidir ve font/ekran boyutuna göre ince ayar gerektirebilir.
      // Değerleri düşürerek ScrollView'ın daha erken ve daha fazla kaymasını hedefliyoruz.
      const estimatedCharsPerLine = Platform.OS === 'ios' ? 20 : 22; 

      const currentLineNumber = Math.floor(charIndex / estimatedCharsPerLine);
      // estimatedWordYPosition'ın number tipinde olduğunu belirtiyoruz.
      const estimatedWordYPosition: number = currentLineNumber * estimatedLineHeight;

      const scrollToY = Math.max(0, estimatedWordYPosition - (scrollViewHeight / 2) + (estimatedLineHeight / 2));

      // console.log(`charIndex: ${charIndex}, currentLine: ${currentLineNumber}, wordY: ${estimatedWordYPosition}, scrollVH: ${scrollViewHeight}, scrollToY: ${scrollToY}`);

      textDisplayScrollViewRef.current.scrollTo({ y: scrollToY, animated: true });
    }
  }, [currentWordRange, textDisplayActualHeight]);

  useEffect(() => {
    if (isSpeaking && scrollToHighlightedWord && !userHasScrolled) {
        scrollToCurrentWord();
    }
  }, [isSpeaking, scrollToHighlightedWord, userHasScrolled, scrollToCurrentWord]);


  const handleScrollBeginDrag = () => {
    if (isSpeakingRef.current) {
        setUserHasScrolled(true);
        setScrollToHighlightedWord(false);
    }
  };

  const onSelectionChange = (event: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => {
    const newSelection = event.nativeEvent.selection;
    setSelection(newSelection);
    if (isEditingTextRef.current && !isSpeakingRef.current) { 
        setCurrentWordRange(null);
    }
  };


  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollInner}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.headerRow}>
          <View style={styles.headerContainer}>
            <Ionicons name="volume-medium-outline" size={28} color="#007AFF" />
            <Text style={styles.headerText}>{tx('Metin Okuma (TTS)', 'Text to Speech')}</Text>
          </View>
        </View>

        {/* Metin İstatistikleri */}
        <View style={styles.textStatsContainer}>
          <View style={styles.statsLeft}>
            <Text style={styles.statText}>{tx('Karakter', 'Characters')}: {charCount}</Text>
            <Text style={styles.statText}>{tx('Kelime', 'Words')}: {wordCount}</Text>
          </View>
          <TouchableOpacity onPress={handleOpenSpeedModal} style={styles.settingsIconTouchable}>
            <Ionicons name="speedometer-outline" size={26} color="#007AFF" />
          </TouchableOpacity>
        </View>

        {/* Düzenleme modu ve metin alanı */}
        {isEditingText ? (
          // Edit Modu: TextInput gösterilir
          <View style={styles.textAreaContainer}>
            <TextInput
              ref={textInputRef}
              style={styles.textAreaInput}
              placeholder={tx('Okunacak metni buraya yapıştırın veya yazın...', 'Paste or type the text to read here...')}
              placeholderTextColor="#888"
              multiline
              value={text}
              selection={selection}
              onSelectionChange={onSelectionChange}
              onChangeText={(newText) => {
                setText(newText);
                // Kullanıcı düzenleme modunda yazarken seçim ve imleç doğal olarak yönetilir.
                // lastSpokenCharIndex, konuşma başladığında/durduğunda veya düzenleme kaydedildiğinde/iptal edildiğinde güncellenir.
              }}
              editable={true} // isEditingText her zaman true burada
              scrollEnabled={true} // Düzenleme sırasında TextInput'ın kendi iç kaydırması için
            />
            {text.length > 0 && ( // Sadece metin varsa sil butonunu göster
              <TouchableOpacity onPress={handleClearText} style={styles.clearTextButtonInsideInput}>
                <Ionicons name="close-circle" size={24} color="#888" />
              </TouchableOpacity>
            )}
          </View>
        ) : (
          // Okuma/Görüntüleme Modu (konuşuyor veya duraklatılmış/başlangıç): ScrollView gösterilir.
          // Bu blok, isEditingText false olduğunda çalışır.
          // Bu sayede düzenleme modunda değilken metin her zaman scroll edilebilir bir ScrollView içinde olur.
            <ScrollView
                ref={textDisplayScrollViewRef}
                style={styles.textAreaOutputContainer}
                contentContainerStyle={styles.textAreaOutputContent}
                nestedScrollEnabled={true}
                onScrollBeginDrag={handleScrollBeginDrag}
                scrollEventThrottle={16}
                onLayout={(event) => {
                  const { height } = event.nativeEvent.layout;
                  setTextDisplayActualHeight(height);
                }}
            >
                {isSpeaking ? (
                    renderSpokenText() // Konuşma sırasında vurgulanan metin
                ) : (
                    <Text style={styles.displayText}>{textRef.current}</Text> // Konuşmuyorken normal metin
                )}
            </ScrollView>
        )}


        <View style={styles.controlsContainer}>
          {!isEditingText && !isSpeaking && (
            <TouchableOpacity style={styles.controlButton} onPress={handleToggleEditMode}>
              <Ionicons name={"create-outline"} size={controlButtonIconSizes.large} color="#007AFF" />
              <Text style={styles.controlButtonText}>{tx('Düzenle', 'Edit')}</Text>
            </TouchableOpacity>
          )}
          {isEditingText && (
            <>
              <TouchableOpacity style={styles.controlButton} onPress={handleCancelEdit}>
                <Ionicons name={"close-circle-outline"} size={controlButtonIconSizes.large} color="#ff3b30" />
                <Text style={[styles.controlButtonText, { color: "#ff3b30" }]}>{tx('İptal', 'Cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.controlButton} onPress={handleSaveEdit}>
                <Ionicons name={"save-outline"} size={controlButtonIconSizes.large} color="#007AFF" />
                <Text style={styles.controlButtonText}>{tx('Kaydet', 'Save')}</Text>
              </TouchableOpacity>
            </>
          )}

          {!isEditingText && (
            <>
              <TouchableOpacity style={styles.controlButton} onPress={handleSpeak}>
                <Ionicons name={isSpeaking ? "pause-circle-outline" : "play-circle-outline"} size={controlButtonIconSizes.large} color={"#007AFF"} />
                <Text style={styles.controlButtonText}>
                  {isSpeaking
                    ? tx('Duraklat', 'Pause')
                    : (lastSpokenCharIndexRef.current > 0 && lastSpokenCharIndexRef.current < textRef.current.length && textRef.current.trim().length > 0 ? tx('Devam Et', 'Resume') : tx('Oku', 'Read'))}
                </Text>
              </TouchableOpacity>
              {/* Bitir ve Yazıya Git Butonları */}
              {(isSpeaking || (lastSpokenCharIndexRef.current > 0 && lastSpokenCharIndexRef.current < textRef.current.length)) && textRef.current.trim().length > 0 && !isEditingText && (
                <>
                  <TouchableOpacity style={styles.controlButton} onPress={handleStop}>
                    <Ionicons name="stop-circle-outline" size={controlButtonIconSizes.large} color={"#ff3b30"} />
                    <Text style={[styles.controlButtonText, { color: "#ff3b30" }]}>{tx('Bitir', 'Stop')}</Text>
                  </TouchableOpacity>
                  {userHasScrolled && ( // Yazıya git butonu sadece kullanıcı scroll yaptıysa ve konuşma aktifse/kelime vurguluysa gösterilir
                    <TouchableOpacity style={styles.controlButton} onPress={() => {
                      setScrollToHighlightedWord(true);
                      setUserHasScrolled(false);
                      scrollToCurrentWord();
                    }}>
                      <Ionicons name="locate-outline" size={controlButtonIconSizes.large} color="#007AFF" />
                      <Text style={styles.controlButtonText}>{tx('Yazıya Git', 'Go to Text')}</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}
            </>
          )}
        </View>

        {availableVoices.length > 0 && (
          <>
            <Text style={styles.settingsLabel}>{tx('Ses Seçimi:', 'Voice Selection:')}</Text>
            <View style={styles.pickerContainer}>
              <Picker
                selectedValue={selectedVoice}
                style={styles.pickerStyle}
                itemStyle={styles.pickerItemStyle}
                onValueChange={(itemValue) => handleVoiceChange(itemValue as string)}
                dropdownIconColor="#FFFFFF"
                enabled={!isEditingText}
              >
                {availableVoices.map((voice) => (
                  <Picker.Item key={voice.identifier} label={`${voice.name} (${voice.language})`} value={voice.identifier} />
                ))}
              </Picker>
            </View>
          </>
        )}
      </ScrollView>

      {/* Hız Ayarı Modalı */}
      <Modal
        animationType="fade"
        transparent={true}
        visible={speedModalVisible}
        onRequestClose={() => setSpeedModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPressOut={() => setSpeedModalVisible(false)} // Dışarı tıklayınca kapat
        >
          <View style={styles.modalView} onStartShouldSetResponder={() => true}>
            <Text style={styles.modalTitle}>{tx('Okuma Hızını Seçin', 'Select Reading Speed')}</Text>
            <View style={styles.modalPickerContainer}>
              <Picker
                selectedValue={tempPlaybackSpeed}
                style={styles.pickerStyle} // Mevcut picker stilini kullanabiliriz
                itemStyle={styles.pickerItemStyle} // Mevcut picker item stilini kullanabiliriz
                onValueChange={(itemValue) => setTempPlaybackSpeed(itemValue as number)}
                dropdownIconColor="#FFFFFF"
              >
                {playbackSpeedOptions.map((option) => (
                  <Picker.Item key={option.value} label={option.label} value={option.value} />
                ))}
              </Picker>
            </View>
            <View style={styles.modalButtonRow}>
              <TouchableOpacity style={[styles.modalButton, styles.modalButtonCancel]} onPress={() => setSpeedModalVisible(false)}><Text style={styles.modalButtonText}>{tx('İptal', 'Cancel')}</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.modalButton, styles.modalButtonConfirm]} onPress={handleConfirmSpeedChange}><Text style={styles.modalButtonText}>{tx('Tamam', 'Done')}</Text></TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  } as ViewStyle,
  scrollInner: {
    flexGrow: 1,
    padding: 16,
  } as ViewStyle,
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
    marginTop: 5,
  } as ViewStyle,
  headerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  } as ViewStyle,
  headerText: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginLeft: 10,
  } as TextStyle,
  textStatsContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between', // İstatistikleri sola, ayar ikonunu sağa yasla
    alignItems: 'center', // Dikeyde ortala
    marginBottom: 8,
    paddingLeft: 5, // Metin alanıyla hizalamak için
    paddingRight: 5, // Ayar ikonuna biraz boşluk
  } as ViewStyle,
  statsLeft: {
    flexDirection: 'row',
  } as ViewStyle,
  settingsIconTouchable: {
    padding: 5, // Dokunma alanını artır
  } as ViewStyle,
  statText: {
    color: '#AAAAAA',
    fontSize: 14,
    marginRight: 15,
  } as TextStyle,
  textAreaContainer: {
    backgroundColor: '#1C1C1E',
    borderRadius: 10,
    minHeight: 500, // Düzenleme alanının da varsayılan olarak 500px yüksekliğinde olmasını sağla
    maxHeight: 500, // Metin giriş alanı için maksimum yükseklik
    marginBottom: 20,
    position: 'relative', // İçindeki mutlak konumlandırılmış buton için
    justifyContent: 'flex-start',
  } as ViewStyle,
  textAreaInput: {
    color: '#FFFFFF',
    fontSize: 17,
    textAlignVertical: 'top',
    lineHeight: 24,
    padding: 15,
    // paddingRight: 45, // Bu satırı kaldırarak metnin tam genişliği kullanmasını sağlıyoruz
  } as TextStyle,
  textAreaOutputContainer: {
    backgroundColor: '#1C1C1E',
    borderRadius: 10,
    minHeight: 250,
    maxHeight: 500, // Gösterim alanının maksimum yüksekliğini de tutarlılık için artıralım
    marginBottom: 20,
  } as ViewStyle,
  textAreaOutputContent: {
    padding: 15,
  } as ViewStyle,
  highlightedText: {
    color: '#007AFF',
    fontWeight: 'bold',
  } as TextStyle,
  displayText: {
    color: '#FFFFFF',
    fontSize: 17,
    lineHeight: 24,
  } as TextStyle,
  controlsContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-start',
    marginBottom: 10,
    flexWrap: 'wrap',
  } as ViewStyle,
  controlButton: {
    flexDirection: 'column',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    minWidth: 80,
    marginHorizontal: 5,
  } as ViewStyle,
  controlButtonText: {
    color: '#007AFF',
    fontSize: 13,
    marginTop: 4,
    textAlign: 'center',
  } as TextStyle,
  clearTextButtonInsideInput: {
    position: 'absolute',
    top: 12,
    right: 12,
    zIndex: 1,
    padding: 3,
  } as ViewStyle,
  settingsLabel: {
    fontSize: 18,
    fontWeight: '500',
    color: '#FFFFFF',
    marginTop: 10,
    marginBottom: 10,
  } as TextStyle,
  pickerContainer: {
    backgroundColor: '#1C1C1E',
    borderRadius: 10,
    marginBottom: 20,
    overflow: 'hidden',
    height: Platform.OS === 'ios' ? 200 : 60,
  } as ViewStyle,
  pickerStyle: {
    color: '#FFFFFF',
  } as TextStyle,
  pickerItemStyle: {
    color: '#FFFFFF',
    backgroundColor: '#1C1C1E',
    ...(Platform.OS === 'ios' && { height: 150 }),
  } as TextStyle,
  // Modal Styles
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
  } as ViewStyle,
  modalView: {
    margin: 20,
    backgroundColor: '#2C2C2E', // Biraz daha açık bir koyu tema
    borderRadius: 15,
    padding: 25,
    alignItems: 'stretch',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 5,
    width: '90%',
  } as ViewStyle,
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 20,
    textAlign: 'center',
  } as TextStyle,
  modalPickerContainer: { // Modal içindeki Picker için sarmalayıcı
    backgroundColor: '#1C1C1E',
    borderRadius: 10,
    marginBottom: 20,
    overflow: 'hidden',
    height: Platform.OS === 'ios' ? 180 : 60, // iOS için biraz daha kısa
  } as ViewStyle,
  modalButtonRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginTop: 10,
  } as ViewStyle,
  modalButton: {
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 25,
    elevation: 2,
  } as ViewStyle,
  modalButtonCancel: { backgroundColor: '#555555' } as ViewStyle,
  modalButtonConfirm: { backgroundColor: '#007AFF' } as ViewStyle,
  modalButtonText: {
    color: 'white',
    fontWeight: 'bold',
    textAlign: 'center',
  } as TextStyle,
});
