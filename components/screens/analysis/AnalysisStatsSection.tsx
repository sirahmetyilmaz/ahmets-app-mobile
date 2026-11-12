import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { homeColors } from '@/components/screens/home/homeTheme';
import { uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';

import { ATESMAN_LEVELS, getReadabilityLevel, type CharTarget, type TextStats } from './analysisCore';
import { READABILITY_COLORS, analysisStyles, formatCount, formatDecimal } from './analysisStyles';

const LEVEL_LABELS_EN: Record<string, string> = { great: 'Very easy', good: 'Easy', mid: 'Medium', hard: 'Hard', veryhard: 'Very hard' };

type Props = {
  stats: TextStats;
  targets: CharTarget[];
  onSelectLongest: () => void;
  tx: (tr: string, en: string) => string;
};

export function AnalysisStatsSection({ stats, targets, onSelectLongest, tx }: Props) {
  const tiles: { label: string; value: string; hint?: string }[] = [
    { label: tx('Sözcük', 'Words'), value: formatCount(stats.words) },
    { label: tx('Karakter', 'Characters'), value: formatCount(stats.chars), hint: tx(`${formatCount(stats.charsNoSpaces)} boşluksuz`, `${formatCount(stats.charsNoSpaces)} no spaces`) },
    { label: tx('Cümle', 'Sentences'), value: formatCount(stats.sentences) },
    { label: tx('Paragraf', 'Paragraphs'), value: formatCount(stats.paragraphs), hint: tx('Boş satırla ayrılır', 'Blank-line separated') },
    { label: tx('Satır', 'Lines'), value: formatCount(stats.lines) },
    { label: tx('Okuma süresi', 'Reading time'), value: `${stats.readingMinutes} ${tx('dk', 'min')}`, hint: tx('~200 sözcük/dk', '~200 wpm') },
    { label: tx('Benzersiz', 'Unique'), value: formatCount(stats.uniqueWords), hint: tx(`%${stats.lexicalDiversity} çeşitlilik`, `${stats.lexicalDiversity}% diversity`) },
    { label: tx('Ort. cümle', 'Avg sentence'), value: formatDecimal(stats.avgSentenceWords), hint: tx('sözcük', 'words') },
    { label: tx('Ort. sözcük', 'Avg word'), value: formatDecimal(stats.avgWordLetters), hint: tx('harf', 'letters') },
  ];
  const level = stats.readability !== null ? getReadabilityLevel(stats.readability) : null;
  const scale = [...ATESMAN_LEVELS].reverse();
  const scaleFlex: Record<string, number> = { veryhard: 30, hard: 20, mid: 20, good: 20, great: 10 };

  return (
    <>
      <View style={styles.grid} accessibilityRole="summary">
        {tiles.map((tile) => (
          <View key={tile.label} style={styles.tile}>
            <Text style={styles.tileLabel} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tile.label}</Text>
            <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tile.value}</Text>
            {tile.hint ? <Text style={styles.tileHint} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tile.hint}</Text> : null}
          </View>
        ))}
      </View>

      <View style={analysisStyles.card}>
        <View style={analysisStyles.cardHead}>
          <Text style={analysisStyles.cardTitle}>{tx('Okunabilirlik', 'Readability')}</Text>
          {level ? (
            <Text style={[styles.levelChip, { color: READABILITY_COLORS[level.tone], borderColor: READABILITY_COLORS[level.tone] }]}>
              {tx(level.label, LEVEL_LABELS_EN[level.tone] || level.label)}
            </Text>
          ) : null}
        </View>
        {stats.readability !== null ? (
          <>
            <View style={styles.scoreRow}>
              <Text style={styles.score} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{stats.readability}</Text>
              <Text style={analysisStyles.help}>/ 100 · {tx('Ateşman (Türkçe) formülü', 'Ateşman (Turkish) formula')}</Text>
            </View>
            <View style={styles.scaleWrap}>
              <View style={styles.scale}>
                {scale.map((item) => (
                  <View key={item.tone} style={[styles.scaleSeg, { flex: scaleFlex[item.tone], backgroundColor: READABILITY_COLORS[item.tone] }]} />
                ))}
              </View>
              <View style={[styles.marker, { left: `${stats.readability}%` }]} />
            </View>
            <View style={styles.scaleLabels}>
              <Text style={styles.scaleLabel}>{tx('Çok zor', 'Very hard')}</Text>
              <Text style={styles.scaleLabel}>{tx('Orta', 'Medium')}</Text>
              <Text style={styles.scaleLabel}>{tx('Çok kolay', 'Very easy')}</Text>
            </View>
          </>
        ) : (
          <Text style={analysisStyles.help}>{tx('Okunabilirlik puanı için en az 10 sözcüklük bir metin gerekir.', 'At least 10 words are needed for a readability score.')}</Text>
        )}
        {stats.longestSentence && stats.sentences > 1 ? (
          <View style={styles.longest}>
            <View style={styles.longestHead}>
              <Text style={styles.longestLabel}>{tx(`En uzun cümle · ${stats.longestSentence.words} sözcük`, `Longest sentence · ${stats.longestSentence.words} words`)}</Text>
              <Pressable onPress={onSelectLongest} hitSlop={8} accessibilityRole="button">
                <Text style={styles.link}>{tx('Metinde seç', 'Select')}</Text>
              </Pressable>
            </View>
            <Text style={styles.quote} numberOfLines={6}>{stats.longestSentence.text}</Text>
          </View>
        ) : null}
      </View>

      <View style={analysisStyles.card}>
        <View style={analysisStyles.cardHead}>
          <Text style={analysisStyles.cardTitle}>{tx('Karakter sınırları', 'Character limits')}</Text>
        </View>
        {targets.map((target) => {
          const ratio = target.limit ? target.used / target.limit : 0;
          const color = ratio > 1 ? homeColors.danger : ratio >= 0.9 ? homeColors.warning : homeColors.primary;
          return (
            <View key={target.id} style={styles.limit}>
              <View style={styles.limitHead}>
                <Text style={styles.limitLabel}>{target.label}</Text>
                <Text style={styles.limitValue}>{formatCount(target.used)} / {formatCount(target.limit)}</Text>
              </View>
              <View style={styles.limitTrack}>
                <View style={[styles.limitFill, { width: `${Math.min(100, ratio * 100)}%`, backgroundColor: color }]} />
              </View>
              {ratio > 1 ? <Text style={styles.limitOver}>{tx(`${formatCount(target.used - target.limit)} karakter fazla`, `${formatCount(target.used - target.limit)} over`)}</Text> : null}
              {target.note ? <Text style={analysisStyles.help}>{target.note}</Text> : null}
            </View>
          );
        })}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    flexBasis: '31%',
    flexGrow: 1,
    gap: 2,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: homeColors.panelBorder,
    backgroundColor: homeColors.panel,
  },
  tileLabel: { color: homeColors.textMuted, fontSize: 11, fontFamily: uiFonts.extrabold, letterSpacing: 0.4, textTransform: 'uppercase' },
  tileValue: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
  tileHint: { color: homeColors.textSecondary, fontSize: 11 },
  levelChip: { fontSize: 12, fontFamily: uiFonts.extrabold, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, borderWidth: 1, overflow: 'hidden' },
  scoreRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  score: { color: homeColors.textPrimary, fontSize: 38, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
  scaleWrap: { position: 'relative', justifyContent: 'center', height: 18 },
  scale: { flexDirection: 'row', gap: 3, height: 10 },
  scaleSeg: { borderRadius: 999, opacity: 0.8 },
  marker: { position: 'absolute', top: 0, width: 4, height: 18, marginLeft: -2, borderRadius: 999, backgroundColor: '#FFFFFF' },
  scaleLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  scaleLabel: { color: homeColors.textMuted, fontSize: 11 },
  longest: { gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: homeColors.border },
  longestHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  longestLabel: { flex: 1, color: homeColors.textSecondary, fontSize: 12, fontFamily: uiFonts.bold },
  link: { color: homeColors.accent, fontSize: 13, fontFamily: uiFonts.extrabold },
  quote: {
    color: homeColors.textPrimary,
    fontSize: 13,
    lineHeight: 19,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderLeftWidth: 3,
    borderLeftColor: 'rgba(250, 204, 21, 0.6)',
    backgroundColor: 'rgba(250, 204, 21, 0.06)',
    borderRadius: 8,
  },
  limit: { gap: 6 },
  limitHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  limitLabel: { color: homeColors.textPrimary, fontSize: 14 },
  limitValue: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
  limitTrack: { height: 6, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden' },
  limitFill: { height: '100%', borderRadius: 999 },
  limitOver: { color: homeColors.dangerText, fontSize: 12 },
});
