import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { homeColors } from '@/components/screens/home/homeTheme';
import { uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';

import { toLowerTr, type WordFrequency } from './analysisCore';
import { analysisStyles as s, formatCount, formatDecimal } from './analysisStyles';

const PAGE_SIZE = 25;

type Props = {
  rows: WordFrequency[];
  uniqueWords: number;
  lexicalDiversity: number;
  hideStopwords: boolean;
  onToggleStopwords: () => void;
  onExport: (rows: WordFrequency[]) => void;
  hasText: boolean;
  tx: (tr: string, en: string) => string;
};

export function AnalysisFrequencySection({ rows, uniqueWords, lexicalDiversity, hideStopwords, onToggleStopwords, onExport, hasText, tx }: Props) {
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const filtered = useMemo(() => {
    const query = toLowerTr(search.trim());
    return query ? rows.filter((row) => row.word.includes(query)) : rows;
  }, [rows, search]);
  const visible = filtered.slice(0, visibleCount);
  const maxCount = filtered[0]?.count || 1;

  return (
    <View style={s.card}>
      <View style={s.cardHead}>
        <Text style={s.cardTitle}>{tx('Sözcük sıklığı', 'Word frequency')}</Text>
        <Pressable
          onPress={() => onExport(filtered)}
          disabled={!filtered.length}
          accessibilityRole="button"
          accessibilityLabel={tx('CSV olarak paylaş', 'Share as CSV')}
          style={({ pressed }) => [s.chip, !filtered.length ? s.disabled : null, pressed ? s.pressed : null]}
        >
          <Ionicons name="share-outline" size={16} color={homeColors.chipText} />
          <Text style={s.chipText}>CSV</Text>
        </Pressable>
      </View>
      <TextInput
        style={s.input}
        value={search}
        onChangeText={(value) => {
          setSearch(value);
          setVisibleCount(PAGE_SIZE);
        }}
        placeholder={tx('Sözcük ara', 'Search words')}
        placeholderTextColor={homeColors.textMuted}
        selectionColor={homeColors.primary}
        autoCorrect={false}
        autoCapitalize="none"
        maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
        accessibilityLabel={tx('Sözcük ara', 'Search words')}
      />
      <Pressable onPress={onToggleStopwords} style={s.checkRow} accessibilityRole="checkbox" accessibilityState={{ checked: hideStopwords }}>
        <Ionicons name={hideStopwords ? 'checkbox' : 'square-outline'} size={20} color={homeColors.accent} />
        <Text style={s.checkText}>{tx('Bağlaçları gizle (ve, bir, bu…)', 'Hide stopwords')}</Text>
      </Pressable>
      <Text style={s.help}>
        {tx(`${formatCount(uniqueWords)} benzersiz sözcük · çeşitlilik %${lexicalDiversity}`, `${formatCount(uniqueWords)} unique words · ${lexicalDiversity}% diversity`)}
        {search.trim() ? ` · ${formatCount(filtered.length)} ${tx('sonuç', 'results')}` : ''}
      </Text>
      {visible.length ? (
        <View style={styles.table}>
          {visible.map((row, index) => (
            <View key={row.word} style={styles.row}>
              <Text style={styles.rank}>{index + 1}</Text>
              <View style={styles.wordCell}>
                <Text style={styles.word} numberOfLines={1}>{row.word}</Text>
                <View style={styles.barTrack}><View style={[styles.barFill, { width: `${(row.count / maxCount) * 100}%` }]} /></View>
              </View>
              <Text style={styles.count}>{formatCount(row.count)}</Text>
              <Text style={styles.percent}>%{formatDecimal(row.percent)}</Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={s.empty}>{hasText ? tx('Eşleşen sözcük yok.', 'No matching words.') : tx('Sözcük listesi için metin yazın.', 'Type some text to see words.')}</Text>
      )}
      {filtered.length > visibleCount ? (
        <Pressable onPress={() => setVisibleCount((count) => count + PAGE_SIZE * 2)} style={s.checkRow} accessibilityRole="button">
          <Text style={styles.more}>{tx(`Daha fazla göster (${formatCount(filtered.length - visibleCount)})`, `Show more (${formatCount(filtered.length - visibleCount)})`)}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  table: { borderRadius: 12, borderWidth: 1, borderColor: homeColors.rowBorder, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: homeColors.rowBorder,
    backgroundColor: homeColors.row,
  },
  rank: { width: 26, color: homeColors.textMuted, fontSize: 12, fontVariant: ['tabular-nums'] },
  wordCell: { flex: 1, gap: 4 },
  word: { color: homeColors.textPrimary, fontSize: 14 },
  barTrack: { height: 3, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.06)', overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: 'rgba(242, 169, 59, 0.7)' },
  count: { minWidth: 36, textAlign: 'right', color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
  percent: { minWidth: 48, textAlign: 'right', color: homeColors.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
  more: { color: homeColors.accent, fontSize: 14, fontFamily: uiFonts.bold },
});
