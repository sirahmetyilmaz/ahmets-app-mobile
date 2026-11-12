import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { homeColors } from '@/components/screens/home/homeTheme';
import { uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';

import { getLanguageLabel, getVoicesForLanguage, langBase, type TextLanguage, type VoiceOption } from './ttsCore';

type TtsVoiceSheetProps = {
  visible: boolean;
  onClose: () => void;
  voices: VoiceOption[];
  selectedId?: string;
  effectiveId?: string;
  textLanguage: TextLanguage;
  previewDisabled: boolean;
  onSelect: (id: string | undefined) => void;
  onPreview: (id: string) => void;
  tx: (tr: string, en: string) => string;
};

export function TtsVoiceSheet({ visible, onClose, voices, selectedId, effectiveId, textLanguage, previewDisabled, onSelect, onPreview, tx }: TtsVoiceSheetProps) {
  const insets = useSafeAreaInsets();
  const languages = useMemo(() => {
    const counts = new Map<string, number>();
    voices.forEach((voice) => counts.set(langBase(voice.lang), (counts.get(langBase(voice.lang)) || 0) + 1));
    return Array.from(counts.entries()).sort((left, right) => {
      if (left[0] === 'tr') return -1;
      if (right[0] === 'tr') return 1;
      if (left[0] === 'en') return -1;
      if (right[0] === 'en') return 1;
      return getLanguageLabel(left[0]).localeCompare(getLanguageLabel(right[0]), 'tr');
    });
  }, [voices]);
  const [language, setLanguage] = useState<string>('tr');

  useEffect(() => {
    if (!visible) return;
    const current = voices.find((voice) => voice.id === (selectedId || effectiveId));
    setLanguage(current ? langBase(current.lang) : textLanguage || 'tr');
    // Only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const visibleVoices = useMemo(
    () => (language === 'all' ? [...voices].sort((left, right) => left.name.localeCompare(right.name, 'tr')) : getVoicesForLanguage(voices, language)),
    [language, voices],
  );

  const renderChip = (key: string, label: string, count: number) => {
    const active = language === key;
    return (
      <Pressable
        key={key}
        onPress={() => setLanguage(key)}
        accessibilityRole="tab"
        accessibilityState={{ selected: active }}
        style={({ pressed }) => [styles.chip, active ? styles.chipActive : null, pressed ? styles.pressed : null]}
      >
        <Text style={[styles.chipText, active ? styles.chipTextActive : null]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
        <Text style={styles.chipCount}>{count}</Text>
      </Pressable>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={tx('Kapat', 'Close')} />
        <View style={[styles.sheet, { paddingBottom: 12 + insets.bottom }]}>
          <View style={styles.header}>
            <Text style={styles.title} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Ses seçimi', 'Voice')}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={tx('Kapat', 'Close')} style={({ pressed }) => [styles.closeButton, pressed ? { opacity: 0.7 } : null]}>
              <Ionicons name="close" size={24} color={homeColors.textPrimary} />
            </Pressable>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow} style={styles.chipScroll}>
            {languages.map(([base, count]) => renderChip(base, getLanguageLabel(base), count))}
            {renderChip('all', tx('Tümü', 'All'), voices.length)}
          </ScrollView>
          <FlatList
            data={visibleVoices}
            keyExtractor={(item) => item.id}
            style={styles.list}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={(
              <Pressable
                onPress={() => onSelect(undefined)}
                accessibilityRole="radio"
                accessibilityState={{ selected: !selectedId }}
                style={({ pressed }) => [styles.row, !selectedId ? styles.rowActive : null, pressed ? styles.pressed : null]}
              >
                <Ionicons name={!selectedId ? 'radio-button-on' : 'radio-button-off'} size={20} color={homeColors.accent} />
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle}>{tx('Otomatik', 'Automatic')}</Text>
                  <Text style={styles.rowMeta}>{tx('Metnin diline göre en iyi ses (Türkçe metinde Türkçe ses)', 'Best voice for the text language')}</Text>
                </View>
              </Pressable>
            )}
            ListEmptyComponent={(
              <Text style={styles.empty}>{tx('Bu dilde ses yok. Cihaz ayarlarından ses paketi indirebilirsiniz.', 'No voices for this language.')}</Text>
            )}
            renderItem={({ item }) => {
              const active = selectedId === item.id;
              return (
                <View style={[styles.row, active ? styles.rowActive : null]}>
                  <Pressable
                    style={({ pressed }) => [styles.rowPick, pressed ? { opacity: 0.7 } : null]}
                    onPress={() => onSelect(item.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`${item.name} ${item.lang}`}
                  >
                    <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={20} color={homeColors.accent} />
                    <View style={styles.rowText}>
                      <Text style={styles.rowTitle} numberOfLines={1}>{item.name}</Text>
                      <Text style={styles.rowMeta} numberOfLines={1}>
                        {item.lang}
                        {item.quality ? ` · ${tx('Gelişmiş', 'Enhanced')}` : ''}
                        {!selectedId && effectiveId === item.id ? ` · ${tx('şu an kullanılıyor', 'in use')}` : ''}
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable
                    onPress={() => onPreview(item.id)}
                    disabled={previewDisabled}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={tx(`${item.name} sesini dinle`, `Preview ${item.name}`)}
                    style={({ pressed }) => [styles.previewButton, previewDisabled ? styles.disabled : null, pressed ? styles.pressed : null]}
                  >
                    <Ionicons name="play" size={16} color={homeColors.textPrimary} />
                  </Pressable>
                </View>
              );
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: homeColors.backdrop },
  sheet: {
    maxHeight: '82%',
    paddingTop: 8,
    paddingHorizontal: 16,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: homeColors.surfaceRaised,
    borderWidth: 1,
    borderColor: homeColors.border,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 },
  title: { color: homeColors.textPrimary, fontSize: 19, fontFamily: uiFonts.bold },
  closeButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  chipScroll: { flexGrow: 0, marginBottom: 10 },
  chipRow: { gap: 8, paddingRight: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: homeColors.chipBorder,
    backgroundColor: homeColors.chip,
  },
  chipActive: { backgroundColor: homeColors.chipActive, borderColor: homeColors.chipActiveBorder },
  chipText: { color: homeColors.chipText, fontSize: 13, fontFamily: uiFonts.bold },
  chipTextActive: { color: homeColors.chipActiveText },
  chipCount: { color: homeColors.textMuted, fontSize: 12, fontFamily: uiFonts.bold },
  list: { flexGrow: 0 },
  listContent: { gap: 8, paddingBottom: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: homeColors.rowBorder,
    backgroundColor: homeColors.row,
  },
  rowActive: { borderColor: homeColors.chipActiveBorder, backgroundColor: homeColors.chipActive },
  rowPick: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.semibold },
  rowMeta: { color: homeColors.textSecondary, fontSize: 12 },
  previewButton: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: homeColors.chip,
    borderWidth: 1,
    borderColor: homeColors.chipBorder,
  },
  empty: { color: homeColors.textMuted, fontSize: 14, paddingVertical: 12 },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
});
