import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { langColors } from '@/components/screens/ceviri/langTheme';
import { buildQuizDeck, getEnglishSide, getTurkishSide, type LearnedWord, type TranslationDir } from '@/components/screens/ceviri/learnedWords';
import { uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { haptic } from '@/utils/haptics';

type Tx = (tr: string, en: string) => string;

interface CeviriQuizProps {
  words: LearnedWord[];
  tx: Tx;
  onAnswer: (id: string, known: boolean) => void;
  onSpeak: (text: string, isEnglish: boolean) => void;
  onClose: () => void;
}

type Phase = 'setup' | 'card' | 'done';
const DECK_SIZES = [10, 20, 0] as const;

/** Flashcards from the learned words: reveal, then "Biliyorum" / "Bilmiyorum". Missed words come first. */
export function CeviriQuiz({ words, tx, onAnswer, onSpeak, onClose }: CeviriQuizProps) {
  const [phase, setPhase] = useState<Phase>('setup');
  const [mode, setMode] = useState<TranslationDir>('en2tr');
  const [deckSize, setDeckSize] = useState<(typeof DECK_SIZES)[number]>(10);
  const [deck, setDeck] = useState<LearnedWord[]>([]);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [knownCount, setKnownCount] = useState(0);
  const [missed, setMissed] = useState<LearnedWord[]>([]);

  const start = (source: LearnedWord[]) => {
    const next = buildQuizDeck(source, deckSize === 0 ? source.length : deckSize);
    if (next.length === 0) return;
    haptic('selection');
    setDeck(next);
    setIndex(0);
    setRevealed(false);
    setKnownCount(0);
    setMissed([]);
    setPhase('card');
  };

  const current = phase === 'card' ? deck[index] : undefined;
  const promptIsEnglish = mode === 'en2tr';
  const prompt = current ? (promptIsEnglish ? getEnglishSide(current) : getTurkishSide(current)) : '';
  const answer = current ? (promptIsEnglish ? getTurkishSide(current) : getEnglishSide(current)) : '';

  const answerCard = (known: boolean) => {
    if (!current || !revealed) return;
    haptic(known ? 'success' : 'light');
    onAnswer(current.id, known);
    if (known) setKnownCount((value) => value + 1);
    else setMissed((prev) => [...prev, current]);
    if (index + 1 >= deck.length) {
      setPhase('done');
    } else {
      setIndex(index + 1);
      setRevealed(false);
    }
  };

  const header = (
    <View style={styles.headerRow}>
      <AppIconButton
        onPress={onClose}
        accessibilityLabel={tx('Geri', 'Back')}
        icon={<Ionicons name="chevron-back" size={26} color={langColors.textPrimary} />}
      />
      <Text style={styles.headerTitle} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
        {tx('Kartlarla Çalış', 'Flashcards')}
      </Text>
      <View style={styles.headerSpacer} />
    </View>
  );

  if (words.length === 0) {
    return (
      <View style={styles.container}>
        {header}
        <Text style={styles.emptyText}>{tx('Kart çalışması için önce birkaç kelimeyi yıldızla.', 'Star a few words first to study with flashcards.')}</Text>
      </View>
    );
  }

  if (phase === 'setup') {
    const reviewed = words.filter((item) => (item.reviewCount ?? 0) > 0).length;
    const missedCount = words.filter((item) => item.lastResult === 'unknown').length;
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
        {header}
        <View style={styles.card}>
          <Text style={styles.introText}>
            {tx(`${words.length} kelime • ${reviewed} çalışıldı`, `${words.length} words • ${reviewed} studied`)}
            {missedCount > 0 ? tx(` • ${missedCount} tekrar bekliyor (önce bunlar gelir)`, ` • ${missedCount} to repeat (shown first)`) : ''}
          </Text>
          <Text style={styles.fieldLabel}>{tx('Soru yönü', 'Direction')}</Text>
          <View style={styles.chipRow}>
            {(['en2tr', 'tr2en'] as const).map((value) => (
              <TouchableOpacity
                key={value}
                style={[styles.chip, mode === value && styles.chipActive]}
                onPress={() => { haptic('selection'); setMode(value); }}
                accessibilityRole="button"
                accessibilityState={{ selected: mode === value }}
              >
                <Text style={[styles.chipText, mode === value && styles.chipTextActive]}>{value === 'en2tr' ? 'EN → TR' : 'TR → EN'}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={styles.fieldLabel}>{tx('Kart sayısı', 'Cards')}</Text>
          <View style={styles.chipRow}>
            {DECK_SIZES.map((value) => (
              <TouchableOpacity
                key={value}
                style={[styles.chip, deckSize === value && styles.chipActive]}
                onPress={() => { haptic('selection'); setDeckSize(value); }}
                accessibilityRole="button"
                accessibilityState={{ selected: deckSize === value }}
              >
                <Text style={[styles.chipText, deckSize === value && styles.chipTextActive]}>{value === 0 ? tx('Tümü', 'All') : String(value)}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <AppButton title={tx('Başla', 'Start')} onPress={() => start(words)} leftIcon={<Ionicons name="play" size={18} color={langColors.textPrimary} />} />
        </View>
      </ScrollView>
    );
  }

  if (phase === 'done') {
    const total = deck.length;
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
        {header}
        <View style={styles.card}>
          <Text style={styles.scoreText}>{knownCount} / {total}</Text>
          <Text style={styles.introText}>
            {knownCount === total
              ? tx('Hepsini bildin, harika!', 'You knew them all, great!')
              : tx(`${total - knownCount} kelime tekrar listesine eklendi.`, `${total - knownCount} words were added to the repeat list.`)}
          </Text>
          {missed.length > 0 ? (
            <AppButton title={tx('Bilmediklerimi tekrar et', 'Repeat missed words')} onPress={() => start(missed)} />
          ) : null}
          <AppButton title={tx('Yeni tur', 'New round')} variant="secondary" onPress={() => setPhase('setup')} />
          <AppButton title={tx('Kapat', 'Close')} variant="secondary" onPress={onClose} />
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      {header}
      <View style={styles.progressRow}>
        <Text style={styles.progressText}>{tx(`Kart ${index + 1} / ${deck.length}`, `Card ${index + 1} / ${deck.length}`)}</Text>
        <Text style={styles.progressText}>{tx(`Bilinen: ${knownCount}`, `Known: ${knownCount}`)}</Text>
      </View>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${Math.round((index / Math.max(1, deck.length)) * 100)}%` as `${number}%` }]} />
      </View>
      <TouchableOpacity
        style={styles.flashcard}
        activeOpacity={0.85}
        onPress={() => { if (!revealed) { haptic('selection'); setRevealed(true); } }}
        accessibilityRole="button"
        accessibilityHint={revealed ? undefined : tx('Cevabı göstermek için dokun', 'Tap to show the answer')}
      >
        <Text style={styles.badge}>{promptIsEnglish ? 'EN' : 'TR'}</Text>
        <Text style={styles.flashcardWord} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{prompt}</Text>
        <AppIconButton
          onPress={() => onSpeak(prompt, promptIsEnglish)}
          variant="surface"
          accessibilityLabel={tx('Seslendir', 'Pronounce')}
          icon={<Ionicons name="volume-high-outline" size={22} color={langColors.accent} />}
        />
        {revealed ? (
          <View style={styles.answerRow}>
            <Text style={[styles.badge, styles.badgeSubtle]}>{promptIsEnglish ? 'TR' : 'EN'}</Text>
            <Text style={styles.answerText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{answer}</Text>
          </View>
        ) : (
          <Text style={styles.tapHint}>{tx('Cevap için dokun', 'Tap to reveal')}</Text>
        )}
      </TouchableOpacity>
      {revealed ? (
        <View style={styles.answerButtons}>
          <AppButton
            title={tx('Bilmiyorum', "Don't know")}
            variant="secondary"
            style={styles.flex1}
            onPress={() => answerCard(false)}
            leftIcon={<Ionicons name="close" size={18} color={langColors.danger} />}
          />
          <AppButton
            title={tx('Biliyorum', 'I know')}
            style={styles.flex1}
            onPress={() => answerCard(true)}
            leftIcon={<Ionicons name="checkmark" size={18} color={langColors.textPrimary} />}
          />
        </View>
      ) : (
        <AppButton title={tx('Cevabı göster', 'Show answer')} onPress={() => { haptic('selection'); setRevealed(true); }} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { gap: 12, paddingBottom: 32 },
  headerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  headerTitle: { flex: 1, textAlign: 'center', color: langColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold },
  headerSpacer: { width: 44 },
  card: {
    gap: 12,
    padding: 16,
    borderRadius: uiRadius.lg,
    backgroundColor: langColors.panel,
    borderWidth: 1,
    borderColor: langColors.panelBorder,
  },
  introText: { color: langColors.textSecondary, fontSize: 14, lineHeight: 20 },
  emptyText: { color: langColors.textSecondary, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 24 },
  fieldLabel: { color: langColors.textMuted, fontSize: 12, fontFamily: uiFonts.bold },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: langColors.chipBorder,
    backgroundColor: langColors.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: langColors.chipActive, borderColor: langColors.chipActiveBorder },
  chipText: { color: langColors.chipText, fontSize: 13, fontFamily: uiFonts.bold },
  chipTextActive: { color: langColors.chipActiveText },
  scoreText: { color: langColors.textPrimary, fontSize: 40, fontFamily: uiFonts.extrabold, textAlign: 'center' },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between' },
  progressText: { color: langColors.textSecondary, fontSize: 13, fontFamily: uiFonts.bold },
  progressTrack: { height: 4, borderRadius: 999, backgroundColor: langColors.surfaceSecondary, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: langColors.accent },
  flashcard: {
    alignItems: 'center',
    gap: 14,
    paddingVertical: 30,
    paddingHorizontal: 18,
    borderRadius: uiRadius.xl,
    backgroundColor: langColors.panel,
    borderWidth: 1,
    borderColor: langColors.panelBorder,
  },
  badge: {
    color: langColors.chipActiveText,
    backgroundColor: langColors.chipActive,
    fontSize: 11,
    fontFamily: uiFonts.extrabold,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: 'hidden',
  },
  badgeSubtle: { backgroundColor: langColors.chip, color: langColors.chipText },
  flashcardWord: { color: langColors.textPrimary, fontSize: 30, fontFamily: uiFonts.bold, textAlign: 'center' },
  answerRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  answerText: { color: langColors.chipActiveText, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center', flexShrink: 1 },
  tapHint: { color: langColors.textMuted, fontSize: 13 },
  answerButtons: { flexDirection: 'row', gap: 10 },
  flex1: { flex: 1 },
});
