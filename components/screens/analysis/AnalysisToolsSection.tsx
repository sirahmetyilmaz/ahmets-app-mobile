import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { homeColors } from '@/components/screens/home/homeTheme';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';

import { analysisStyles as s, formatCount } from './analysisStyles';

export type TransformKey = 'upper' | 'lower' | 'sentence' | 'title' | 'trim' | 'joinLines';

type Props = {
  disabled: boolean;
  findValue: string;
  replaceValue: string;
  matchCase: boolean;
  matchCount: number;
  onFindChange: (value: string) => void;
  onReplaceChange: (value: string) => void;
  onToggleMatchCase: () => void;
  onReplaceAll: () => void;
  onTransform: (key: TransformKey) => void;
  labels: Record<TransformKey, string>;
  tx: (tr: string, en: string) => string;
};

export function AnalysisToolsSection(props: Props) {
  const { disabled, findValue, replaceValue, matchCase, matchCount, onFindChange, onReplaceChange, onToggleMatchCase, onReplaceAll, onTransform, labels, tx } = props;
  const pill = (key: TransformKey) => (
    <Pressable
      key={key}
      onPress={() => onTransform(key)}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [s.chip, disabled ? s.disabled : null, pressed ? s.pressed : null]}
    >
      <Text style={s.chipText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{labels[key]}</Text>
    </Pressable>
  );

  return (
    <View style={s.card}>
      <View style={s.cardHead}>
        <Text style={s.cardTitle}>{tx('Metin araçları', 'Text tools')}</Text>
      </View>
      <Text style={s.help}>{tx('Metinde seçim varsa yalnızca seçili kısma uygulanır.', 'Applies to the selection when there is one.')}</Text>
      <View style={s.chipRow}>{(['upper', 'lower', 'sentence', 'title'] as const).map(pill)}</View>
      <View style={s.chipRow}>{(['trim', 'joinLines'] as const).map(pill)}</View>
      <TextInput
        style={s.input}
        value={findValue}
        onChangeText={onFindChange}
        placeholder={tx('Bul', 'Find')}
        placeholderTextColor={homeColors.textMuted}
        selectionColor={homeColors.primary}
        autoCorrect={false}
        autoCapitalize="none"
        maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
        accessibilityLabel={tx('Bulunacak metin', 'Text to find')}
      />
      <TextInput
        style={s.input}
        value={replaceValue}
        onChangeText={onReplaceChange}
        placeholder={tx('Yerine', 'Replace with')}
        placeholderTextColor={homeColors.textMuted}
        selectionColor={homeColors.primary}
        autoCorrect={false}
        autoCapitalize="none"
        maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
        accessibilityLabel={tx('Yerine yazılacak metin', 'Replacement text')}
      />
      <View style={[s.chipRow, { alignItems: 'center', justifyContent: 'space-between' }]}>
        <Pressable onPress={onToggleMatchCase} style={s.checkRow} accessibilityRole="checkbox" accessibilityState={{ checked: matchCase }}>
          <Ionicons name={matchCase ? 'checkbox' : 'square-outline'} size={20} color={homeColors.accent} />
          <Text style={s.checkText}>{tx('Büyük/küçük harf duyarlı', 'Match case')}</Text>
        </Pressable>
        <Pressable
          onPress={onReplaceAll}
          disabled={!findValue || !matchCount}
          accessibilityRole="button"
          style={({ pressed }) => [s.primaryChip, !findValue || !matchCount ? s.disabled : null, pressed ? s.pressed : null]}
        >
          <Text style={s.primaryChipText}>{tx('Tümünü değiştir', 'Replace all')}</Text>
        </Pressable>
      </View>
      {findValue ? (
        <Text style={s.help}>{matchCount ? tx(`${formatCount(matchCount)} eşleşme`, `${formatCount(matchCount)} matches`) : tx('Eşleşme yok', 'No matches')}</Text>
      ) : null}
    </View>
  );
}
