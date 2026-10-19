import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Pressable, ScrollView, Share, StyleSheet, Text, TextInput } from 'react-native';

import { AnalysisFrequencySection } from '@/components/screens/analysis/AnalysisFrequencySection';
import { AnalysisStatsSection } from '@/components/screens/analysis/AnalysisStatsSection';
import { AnalysisToolsSection, type TransformKey } from '@/components/screens/analysis/AnalysisToolsSection';
import {
  analyzeText, buildFrequencyCsv, countMatches, getCharTargets, getWordFrequencies, removeLineBreaks, replaceAllText,
  toLowerTr, toSentenceCaseTr, toTitleCaseTr, toUpperTr, trimExtraSpaces, type WordFrequency,
} from '@/components/screens/analysis/analysisCore';
import { analysisStyles, formatCount } from '@/components/screens/analysis/analysisStyles';
import { HOME_GUTTER, homeColors } from '@/components/screens/home/homeTheme';
import { CEVIRI_HANDOFF_KEY, TTS_HANDOFF_KEY } from '@/components/screens/tts/ttsCore';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';
import { getStorageItem, setStorageItem } from '@/utils/storage';

const METIN_ANALIZ_TEXT_KEY = '@MetinAnaliz:text';
/** The text is a synced key: debounce writes while typing. */
const SAVE_DEBOUNCE_MS = 800;
const MAX_UNDO_STEPS = 20;

const TRANSFORMS: Record<TransformKey, (value: string) => string> = {
  upper: toUpperTr,
  lower: toLowerTr,
  sentence: toSentenceCaseTr,
  title: toTitleCaseTr,
  trim: trimExtraSpaces,
  joinLines: removeLineBreaks,
};

export default function MetinAnalizScreen() {
  const { tx } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const router = useRouter();
  const [text, setTextState] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [undoStack, setUndoStack] = useState<{ before: string; after: string }[]>([]);
  const [findValue, setFindValue] = useState('');
  const [replaceValue, setReplaceValue] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [hideStopwords, setHideStopwords] = useState(true);
  const [selectionOverride, setSelectionOverride] = useState<{ start: number; end: number } | undefined>(undefined);

  const textRef = useRef('');
  const loadedRef = useRef(false);
  const mountedRef = useRef(true);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectionRef = useRef({ start: 0, end: 0 });
  const inputRef = useRef<TextInput>(null);
  const scrollRef = useRef<ScrollView>(null);

  const transformLabels: Record<TransformKey, string> = {
    upper: tx('BÜYÜK HARF', 'UPPERCASE'),
    lower: tx('küçük harf', 'lowercase'),
    sentence: tx('Cümle düzeni', 'Sentence case'),
    title: tx('Başlık Düzeni', 'Title Case'),
    trim: tx('Fazla boşlukları temizle', 'Trim extra spaces'),
    joinLines: tx('Satır sonlarını kaldır', 'Remove line breaks'),
  };

  // ---------------------------------------------------------------- persistence

  const flushSave = () => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    if (!dirtyRef.current || !loadedRef.current) return;
    dirtyRef.current = false;
    setStorageItem(METIN_ANALIZ_TEXT_KEY, textRef.current).catch((error) => {
      console.error('Metin analizi verisi kaydedilirken hata:', error);
    });
  };

  const setText = (next: string, immediate = false) => {
    textRef.current = next;
    setTextState(next);
    dirtyRef.current = true;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    if (immediate) flushSave();
    else saveTimerRef.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
  };

  const flushRef = useRef(flushSave);
  flushRef.current = flushSave;

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    getStorageItem(METIN_ANALIZ_TEXT_KEY)
      .then((saved) => {
        if (cancelled) return;
        if (saved !== null) {
          textRef.current = saved;
          setTextState(saved);
        }
        loadedRef.current = true;
        setLoaded(true);
      })
      .catch((error) => {
        // Not marked as loaded: nothing is written, so stored data cannot be overwritten.
        console.error('Metin analizi verisi yüklenirken hata:', error);
      });
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') flushRef.current();
    });
    return () => {
      cancelled = true;
      mountedRef.current = false;
      subscription.remove();
      flushRef.current();
    };
  }, []);

  // ---------------------------------------------------------------- analysis

  const deferredText = useDeferredValue(text);
  const stats = useMemo(() => analyzeText(deferredText), [deferredText]);
  const frequencies = useMemo(
    () => getWordFrequencies(deferredText, { hideStopwords, minLength: hideStopwords ? 2 : 1 }),
    [deferredText, hideStopwords],
  );
  const targets = useMemo(() => getCharTargets(deferredText), [deferredText]);
  const matchCount = useMemo(() => countMatches(deferredText, findValue, matchCase), [deferredText, findValue, matchCase]);

  // ---------------------------------------------------------------- actions

  // Each step remembers the text before AND after the change: undo only applies while the text is still
  // exactly the "after" text, so it can never throw away typing done after a transform.
  const pushUndo = (before: string, after: string) => setUndoStack((stack) => [...stack.slice(-(MAX_UNDO_STEPS - 1)), { before, after }]);
  const undoTop = undoStack[undoStack.length - 1];
  const canUndo = undoTop !== undefined && undoTop.after === text;

  const commitChange = (next: string, label: string) => {
    const previous = textRef.current;
    if (next === previous) {
      showSnackbar({ message: tx('Değişecek bir şey bulunamadı.', 'Nothing to change.') });
      return;
    }
    pushUndo(previous, next);
    setText(next, true);
    haptic('success');
    showSnackbar({
      message: tx(`${label} uygulandı.`, `${label} applied.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          if (!mountedRef.current || textRef.current !== next) return;
          setUndoStack((stack) => {
            const top = stack[stack.length - 1];
            return top && top.before === previous && top.after === next ? stack.slice(0, -1) : stack;
          });
          setText(previous, true);
        },
      },
    });
  };

  const getSelection = () => {
    const { start, end } = selectionRef.current;
    const length = textRef.current.length;
    return end > start && end <= length ? { start, end } : null;
  };

  const handleTransform = (key: TransformKey) => {
    const current = textRef.current;
    if (!current) return;
    const apply = TRANSFORMS[key];
    const selection = getSelection();
    if (selection) {
      commitChange(
        current.slice(0, selection.start) + apply(current.slice(selection.start, selection.end)) + current.slice(selection.end),
        `${transformLabels[key]} (${tx('seçim', 'selection')})`,
      );
      return;
    }
    commitChange(apply(current), transformLabels[key]);
  };

  const handleReplaceAll = () => {
    if (!findValue || !matchCount) return;
    commitChange(replaceAllText(textRef.current, findValue, replaceValue, matchCase), tx(`${matchCount} eşleşme değiştirme`, `Replacing ${matchCount} matches`));
  };

  const handleUndo = () => {
    const top = undoStack[undoStack.length - 1];
    if (top === undefined) return;
    // The text was edited after this step: undoing would discard that typing.
    if (textRef.current !== top.after) {
      setUndoStack([]);
      return;
    }
    setUndoStack((stack) => stack.slice(0, -1));
    setText(top.before, true);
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
    if (!textRef.current.trim()) return;
    Alert.alert(tx('Metni Temizle', 'Clear Text'), tx('Tüm metni silmek istiyor musun?', 'Do you want to clear all text?'), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      {
        text: tx('Sil', 'Delete'),
        style: 'destructive',
        onPress: () => {
          const previous = textRef.current;
          pushUndo(previous, '');
          setText('', true);
          showSnackbar({
            message: tx('Metin temizlendi.', 'Text cleared.'),
            action: {
              label: tx('Geri al', 'Undo'),
              // Kullanıcı bu arada yeni bir şey yazdıysa üzerine yazma.
              onAction: () => {
                if (mountedRef.current) {
                  if (textRef.current) return;
                  setUndoStack((stack) => {
                    const top = stack[stack.length - 1];
                    return top && top.before === previous && top.after === '' ? stack.slice(0, -1) : stack;
                  });
                  setText(previous, true);
                  return;
                }
                getStorageItem(METIN_ANALIZ_TEXT_KEY)
                  .then((stored) => (stored ? undefined : setStorageItem(METIN_ANALIZ_TEXT_KEY, previous)))
                  .catch(() => undefined);
              },
            },
          });
        },
      },
    ]);
  };

  const getHandoffText = () => {
    const selection = getSelection();
    return selection ? textRef.current.slice(selection.start, selection.end) : textRef.current;
  };

  const handleSpeak = async () => {
    const value = getHandoffText();
    if (!value.trim()) return;
    flushSave();
    try {
      await AsyncStorage.setItem(TTS_HANDOFF_KEY, value);
      router.push('/tools/tts');
    } catch {
      showSnackbar({ message: tx('Metin aktarılamadı.', 'Could not hand over the text.'), tone: 'error' });
    }
  };

  const handleTranslate = async () => {
    const value = getHandoffText();
    if (!value.trim()) return;
    flushSave();
    try {
      await AsyncStorage.setItem(CEVIRI_HANDOFF_KEY, value);
      router.push('/(tabs)/ceviri');
    } catch {
      showSnackbar({ message: tx('Metin aktarılamadı.', 'Could not hand over the text.'), tone: 'error' });
    }
  };

  const handleSelectLongest = () => {
    const sentence = stats.longestSentence;
    if (!sentence || textRef.current.slice(sentence.start, sentence.end) !== sentence.text) return;
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    inputRef.current?.focus();
    setSelectionOverride({ start: sentence.start, end: sentence.end });
    selectionRef.current = { start: sentence.start, end: sentence.end };
    setTimeout(() => {
      if (mountedRef.current) setSelectionOverride(undefined);
    }, 500);
  };

  const handleExport = async (rows: WordFrequency[]) => {
    if (!rows.length) return;
    try {
      await Share.share({ message: buildFrequencyCsv(rows).replace(/^﻿/, ''), title: 'sozcuk-frekansi.csv' });
    } catch {
      showSnackbar({ message: tx('Paylaşılamadı.', 'Could not share.'), tone: 'error' });
    }
  };

  const actionChip = (key: string, icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, disabled: boolean, danger = false) => (
    <Pressable
      key={key}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [analysisStyles.chip, disabled ? analysisStyles.disabled : null, pressed ? analysisStyles.pressed : null]}
    >
      <Ionicons name={icon} size={16} color={danger ? homeColors.dangerText : homeColors.chipText} />
      <Text style={analysisStyles.chipText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
    </Pressable>
  );

  return (
    <AppScreen contentStyle={styles.screen}>
      <ScrollView ref={scrollRef} contentContainerStyle={styles.inner} keyboardShouldPersistTaps="handled">
        <AppHeader title={tx('Metin Analizi', 'Text Analysis')} icon="document-text-outline" />
        <TextInput
          ref={inputRef}
          style={styles.editor}
          placeholder={tx('Metninizi buraya yazınız...', 'Type your text here...')}
          placeholderTextColor={homeColors.textMuted}
          selectionColor={homeColors.primary}
          multiline
          value={text}
          editable={loaded}
          selection={selectionOverride}
          onChangeText={(value) => setText(value)}
          onSelectionChange={(event) => {
            selectionRef.current = event.nativeEvent.selection;
          }}
          textAlignVertical="top"
          maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
          accessibilityLabel={tx('Metin', 'Text')}
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.actions} keyboardShouldPersistTaps="handled">
          {actionChip('copy', 'copy-outline', tx('Kopyala', 'Copy'), () => void handleCopy(), !text)}
          {actionChip('speak', 'volume-medium-outline', tx('Sesli oku', 'Read aloud'), () => void handleSpeak(), !text.trim())}
          {actionChip('translate', 'language-outline', tx('Çevir', 'Translate'), () => void handleTranslate(), !text.trim())}
          {actionChip('undo', 'arrow-undo-outline', canUndo ? `${tx('Geri al', 'Undo')} (${undoStack.length})` : tx('Geri al', 'Undo'), handleUndo, !canUndo)}
          {actionChip('clear', 'trash-outline', tx('Toplu Sil', 'Clear All'), handleClear, !text.trim(), true)}
        </ScrollView>
        <Text style={styles.subline} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
          {text.trim()
            ? tx(`${formatCount(stats.words)} sözcük · ${formatCount(stats.chars)} karakter · ~${stats.readingMinutes} dk okuma`, `${formatCount(stats.words)} words · ${formatCount(stats.chars)} chars · ~${stats.readingMinutes} min`)
            : tx('İstatistikler yazdıkça güncellenir. Seçim varsa “Sesli oku” ve “Çevir” yalnızca seçili kısmı gönderir.', 'Stats update as you type.')}
        </Text>

        <AnalysisStatsSection stats={stats} targets={targets} onSelectLongest={handleSelectLongest} tx={tx} />

        <AnalysisToolsSection
          disabled={!text || !loaded}
          findValue={findValue}
          replaceValue={replaceValue}
          matchCase={matchCase}
          matchCount={matchCount}
          onFindChange={setFindValue}
          onReplaceChange={setReplaceValue}
          onToggleMatchCase={() => setMatchCase((value) => !value)}
          onReplaceAll={handleReplaceAll}
          onTransform={handleTransform}
          labels={transformLabels}
          tx={tx}
        />

        <AnalysisFrequencySection
          rows={frequencies}
          uniqueWords={stats.uniqueWords}
          lexicalDiversity={stats.lexicalDiversity}
          hideStopwords={hideStopwords}
          onToggleStopwords={() => setHideStopwords((value) => !value)}
          onExport={(rows) => void handleExport(rows)}
          hasText={Boolean(text.trim())}
          tx={tx}
        />
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingHorizontal: 0, paddingTop: 0 },
  inner: { paddingHorizontal: HOME_GUTTER, paddingBottom: 40, gap: 12 },
  editor: {
    minHeight: 180,
    maxHeight: 340,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: homeColors.border,
    backgroundColor: homeColors.surface,
    color: homeColors.textPrimary,
    fontSize: 16,
    lineHeight: 23,
  },
  actions: { gap: 8, paddingRight: 8 },
  subline: { color: homeColors.textSecondary, fontSize: 12, lineHeight: 17 },
});
