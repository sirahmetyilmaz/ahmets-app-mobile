import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { ALL_QUICK_TOOLS, DEFAULT_TAB_SLUGS, getQuickTool, MAX_CUSTOM_TABS } from '@/constants/quickTools';
import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { resetCustomTabs, saveCustomTabs, useQuickAccess } from '@/utils/quickAccess';

interface Props {
  visible: boolean;
  onClose: () => void;
}

/** "Alt menüyü düzenle": choose and order up to MAX_CUSTOM_TABS bottom-bar slots (Ana sayfa and Araçlar are always there). */
export function TabBarEditorModal({ visible, onClose }: Props) {
  const { tx } = useLanguage();
  const { customTabs } = useQuickAccess();
  const [draft, setDraft] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // Re-seed from the stored choice (or today's default bar) each time the dialog opens.
  useEffect(() => {
    if (visible) setDraft((customTabs ?? DEFAULT_TAB_SLUGS).filter((slug) => Boolean(getQuickTool(slug))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const overLimit = draft.length > MAX_CUSTOM_TABS;
  const atLimit = draft.length >= MAX_CUSTOM_TABS;
  const available = ALL_QUICK_TOOLS.filter((tool) => !draft.includes(tool.slug));

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= draft.length) return;
    const next = [...draft];
    [next[index], next[target]] = [next[target], next[index]];
    setDraft(next);
  };

  const run = async (action: () => Promise<boolean>) => {
    setBusy(true);
    try {
      const ok = await action();
      if (ok) onClose();
      else Alert.alert(tx('Kaydedilemedi', 'Not saved'), tx('Kayıtlı ayar okunamadı; üzerine yazılmadı.', 'The stored setting is unreadable; it was not overwritten.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>{tx('Alt menüyü düzenle', 'Edit bottom bar')}</Text>
            <Text style={styles.desc}>
              {tx(`Ana sayfa ve Araçlar her zaman görünür. En fazla ${MAX_CUSTOM_TABS} sekme seç.`, `Home and Tools are always shown. Pick up to ${MAX_CUSTOM_TABS} tabs.`)}
            </Text>

            <Text style={styles.section}>{tx('Seçilenler', 'Selected')} ({draft.length}/{MAX_CUSTOM_TABS})</Text>
            {overLimit ? <Text style={styles.warn}>{tx(`Fazla sekme var; ${MAX_CUSTOM_TABS} olacak şekilde birini kaldır.`, `Too many tabs; remove one to get to ${MAX_CUSTOM_TABS}.`)}</Text> : null}
            {draft.length === 0 ? <Text style={styles.desc}>{tx('Hiç ek sekme yok.', 'No extra tabs.')}</Text> : null}
            {draft.map((slug, index) => {
              const tool = getQuickTool(slug);
              if (!tool) return null;
              const name = tx(tool.name.tr, tool.name.en);
              return (
                <View key={slug} style={styles.row}>
                  <Ionicons name={tool.icon} size={20} color={uiColors.primary} />
                  <Text style={styles.rowText} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{name}</Text>
                  <TouchableOpacity style={[styles.iconBtn, index === 0 ? styles.disabled : null]} disabled={index === 0} onPress={() => move(index, -1)} accessibilityRole="button" accessibilityLabel={tx(`${name} yukarı taşı`, `Move ${name} up`)}>
                    <Ionicons name="arrow-up" size={16} color={uiColors.textSecondary} />
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.iconBtn, index === draft.length - 1 ? styles.disabled : null]} disabled={index === draft.length - 1} onPress={() => move(index, 1)} accessibilityRole="button" accessibilityLabel={tx(`${name} aşağı taşı`, `Move ${name} down`)}>
                    <Ionicons name="arrow-down" size={16} color={uiColors.textSecondary} />
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.iconBtn} onPress={() => setDraft(draft.filter((item) => item !== slug))} accessibilityRole="button" accessibilityLabel={tx(`${name} kaldır`, `Remove ${name}`)}>
                    <Ionicons name="close" size={16} color={uiColors.textSecondary} />
                  </TouchableOpacity>
                </View>
              );
            })}

            <Text style={[styles.section, styles.sectionSpaced]}>{tx('Eklenebilecekler', 'Available')}</Text>
            <View style={styles.chips}>
              {available.map((tool) => {
                const name = tx(tool.name.tr, tool.name.en);
                return (
                  <TouchableOpacity
                    key={tool.slug}
                    style={[styles.chip, atLimit ? styles.disabled : null]}
                    disabled={atLimit}
                    onPress={() => setDraft([...draft, tool.slug])}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: false, disabled: atLimit }}
                    accessibilityLabel={name}
                  >
                    <Ionicons name="square-outline" size={16} color={uiColors.textSecondary} />
                    <Text style={styles.chipText} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{name}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <AppButton title={tx('Kaydet', 'Save')} disabled={busy || overLimit} onPress={() => { void run(() => saveCustomTabs(draft)); }} style={styles.button} />
            <AppButton title={tx('Varsayılana dön', 'Reset to default')} variant="secondary" disabled={busy} onPress={() => { void run(() => resetCustomTabs()); }} style={styles.button} />
            <AppButton title={tx('Kapat', 'Close')} variant="secondary" onPress={onClose} style={styles.button} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 40 },
  card: { maxHeight: '100%', backgroundColor: uiColors.surface, borderRadius: uiRadius.md, borderWidth: 1, borderColor: uiColors.border },
  content: { padding: 16 },
  title: { color: uiColors.textPrimary, fontSize: 18, fontFamily: uiFonts.bold, marginBottom: 6 },
  desc: { color: uiColors.textSecondary, fontSize: 13, lineHeight: 18, marginBottom: 10 },
  warn: { color: '#F5AD44', fontSize: 12, marginBottom: 8 },
  section: { color: uiColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold, marginBottom: 8 },
  sectionSpaced: { marginTop: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: uiColors.surfaceSecondary, borderRadius: uiRadius.md, paddingVertical: 6, paddingLeft: 10, paddingRight: 6, marginBottom: 6 },
  rowText: { flex: 1, color: uiColors.textPrimary, fontSize: 14, fontFamily: uiFonts.semibold },
  iconBtn: { width: 34, height: 34, borderRadius: uiRadius.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: uiColors.surface },
  disabled: { opacity: 0.35 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', backgroundColor: uiColors.surfaceSecondary, borderRadius: 999, borderWidth: 1, borderColor: uiColors.border, paddingVertical: 8, paddingHorizontal: 12 },
  chipText: { flexShrink: 1, color: uiColors.textPrimary, fontSize: 13, fontFamily: uiFonts.semibold },
  button: { marginTop: 8 },
});
