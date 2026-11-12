import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { FlatList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { langColors } from '@/components/screens/ceviri/langTheme';
import {
  filterLearnedWords,
  getEnglishSide,
  sortLearnedWords,
  type LearnedSort,
  type LearnedWord,
} from '@/components/screens/ceviri/learnedWords';
import { uiFonts, uiMaxFontSizeMultiplier, uiRadius } from '@/constants/uiTheme';
import { haptic } from '@/utils/haptics';

type Tx = (tr: string, en: string) => string;

interface LearnedWordsViewProps {
  words: LearnedWord[];
  tx: Tx;
  onBack: () => void;
  onRemove: (item: LearnedWord) => void;
  onSpeak: (text: string, isEnglish: boolean) => void;
  onStartQuiz: () => void;
}

/** Own screen for the learned (starred) words: search, sorting, direction badge, pronunciation. */
export function LearnedWordsView({ words, tx, onBack, onRemove, onSpeak, onStartQuiz }: LearnedWordsViewProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LearnedSort>('newest');
  const visible = useMemo(() => sortLearnedWords(filterLearnedWords(words, query), sort), [words, query, sort]);
  const missedCount = words.filter((item) => item.lastResult === 'unknown').length;
  const sortOptions: { value: LearnedSort; label: string }[] = [
    { value: 'newest', label: tx('Yeni', 'Newest') },
    { value: 'oldest', label: tx('Eski', 'Oldest') },
    { value: 'alpha', label: 'A–Z' },
    { value: 'hardest', label: tx('Zorlar', 'Hardest') },
  ];

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <AppIconButton
          onPress={onBack}
          accessibilityLabel={tx('Geri', 'Back')}
          icon={<Ionicons name="chevron-back" size={26} color={langColors.textPrimary} />}
        />
        <Text style={styles.headerTitle} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
          {tx('Öğrenilen Kelimeler', 'Learned Words')}
        </Text>
        <Text style={styles.countBadge}>{words.length}</Text>
      </View>

      <TouchableOpacity
        style={[styles.quizButton, words.length === 0 && styles.disabled]}
        onPress={() => { haptic('light'); onStartQuiz(); }}
        disabled={words.length === 0}
        accessibilityRole="button"
      >
        <Ionicons name="albums-outline" size={20} color={langColors.onPrimary} />
        <Text style={styles.quizButtonText}>
          {tx('Kartlarla çalış', 'Study with flashcards')}{missedCount > 0 ? ` (${missedCount})` : ''}
        </Text>
      </TouchableOpacity>

      {words.length > 0 ? (
        <>
          <AppInput
            value={query}
            onChangeText={setQuery}
            placeholder={tx('Kelimelerde ara...', 'Search words...')}
            style={styles.search}
            returnKeyType="search"
            autoCorrect={false}
          />
          <View style={styles.chipRow}>
            {sortOptions.map((option) => (
              <TouchableOpacity
                key={option.value}
                style={[styles.chip, sort === option.value && styles.chipActive]}
                onPress={() => { haptic('selection'); setSort(option.value); }}
                accessibilityRole="button"
                accessibilityState={{ selected: sort === option.value }}
              >
                <Text style={[styles.chipText, sort === option.value && styles.chipTextActive]}>{option.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </>
      ) : null}

      <FlatList
        data={visible}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={(
          <Text style={styles.emptyText}>
            {words.length === 0
              ? tx('Henüz yıldızlanan kelime yok. Bir sonucun yanındaki ☆ ile ekle.', 'No starred words yet. Add one with ☆ next to a result.')
              : tx('Aramana uyan kelime bulunamadı.', 'No words match your search.')}
          </Text>
        )}
        renderItem={({ item }) => {
          const reviews = item.reviewCount ?? 0;
          return (
            <View style={styles.row}>
              <View style={styles.rowMain}>
                <Text style={styles.badge}>{item.direction === 'en2tr' ? 'EN→TR' : 'TR→EN'}</Text>
                <Text style={styles.rowTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{item.originalWord}</Text>
                <Text style={styles.rowSub} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{item.translatedWord}</Text>
                {reviews > 0 ? (
                  <Text style={[styles.rowMeta, item.lastResult === 'unknown' && styles.rowMetaWarn]}>
                    {tx(`${item.correctCount ?? 0}/${reviews} doğru`, `${item.correctCount ?? 0}/${reviews} correct`)}
                    {item.lastResult === 'unknown' ? tx(' • tekrar et', ' • repeat') : ''}
                  </Text>
                ) : null}
              </View>
              <AppIconButton
                onPress={() => onSpeak(getEnglishSide(item), true)}
                accessibilityLabel={tx('İngilizcesini seslendir', 'Pronounce the English word')}
                icon={<Ionicons name="volume-high-outline" size={22} color={langColors.accent} />}
              />
              <AppIconButton
                onPress={() => onRemove(item)}
                accessibilityLabel={tx('Yıldızı kaldır', 'Remove star')}
                icon={<Ionicons name="star" size={22} color={langColors.star} />}
              />
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  headerTitle: { flex: 1, textAlign: 'center', color: langColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold },
  countBadge: {
    minWidth: 44,
    textAlign: 'center',
    color: langColors.chipActiveText,
    fontSize: 12,
    fontFamily: uiFonts.extrabold,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: langColors.chipActive,
    overflow: 'hidden',
  },
  quizButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 46,
    borderRadius: uiRadius.md,
    backgroundColor: langColors.primary,
  },
  quizButtonText: { color: langColors.onPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  disabled: { opacity: 0.5 },
  search: { fontSize: 15, paddingVertical: 10 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 34,
    paddingHorizontal: 12,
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
  listContent: { gap: 8, paddingBottom: 32 },
  emptyText: { color: langColors.textSecondary, fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 20 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    paddingVertical: 6,
    borderRadius: uiRadius.lg,
    backgroundColor: langColors.row,
    borderWidth: 1,
    borderColor: langColors.rowBorder,
  },
  rowMain: { flex: 1, gap: 3, paddingVertical: 4 },
  badge: {
    alignSelf: 'flex-start',
    color: langColors.chipActiveText,
    backgroundColor: langColors.chipActive,
    fontSize: 10,
    fontFamily: uiFonts.extrabold,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  rowTitle: { color: langColors.textPrimary, fontSize: 16, fontFamily: uiFonts.bold },
  rowSub: { color: langColors.textSecondary, fontSize: 14 },
  rowMeta: { color: langColors.textMuted, fontSize: 11, fontFamily: uiFonts.bold },
  rowMetaWarn: { color: langColors.warningText },
});
