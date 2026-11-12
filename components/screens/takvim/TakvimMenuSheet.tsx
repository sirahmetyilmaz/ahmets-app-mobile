import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';
import type { CalendarCollectionId } from '@/utils/calendar/types';
import { CALENDAR_COLLECTIONS } from '@/utils/calendar/types';
import type { CalendarLayerPrefs } from '@/utils/calendar/uiPrefs';
import { takvimColors } from './takvimTheme';

type TakvimMenuSheetProps = {
  visible: boolean;
  onClose: () => void;
  language: 'tr' | 'en';
  tx: (tr: string, en: string) => string;
  layerPrefs: CalendarLayerPrefs;
  updateLayerPrefs: (updater: (prev: CalendarLayerPrefs) => CalendarLayerPrefs) => void;
  onOpenFixedDates: () => void;
  onAddBirthday: () => void;
  onOpenMyDates: () => void;
  onExportIcs: () => void;
  onImportIcs: () => void;
  icsBusy: boolean;
};

function LayerRow({ label, color, value, onChange }: { label: string; color?: string; value: boolean; onChange: (next: boolean) => void }) {
  return (
    <View style={styles.layerRow}>
      {color ? <View style={[styles.layerDot, { backgroundColor: color }]} /> : <Ionicons name="calendar-number-outline" size={14} color={takvimColors.textMuted} />}
      <Text style={styles.layerLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: uiColors.border, true: takvimColors.selectedFill }}
        thumbColor="#FFFFFF"
        accessibilityLabel={label}
      />
    </View>
  );
}

function ActionRow({ icon, label, onPress, disabled }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.actionRow, pressed && styles.pressed, disabled && styles.disabled]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
    >
      <Ionicons name={icon} size={20} color={takvimColors.accent} />
      <Text style={styles.actionLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
      <Ionicons name="chevron-forward" size={16} color={takvimColors.textMuted} />
    </Pressable>
  );
}

export function TakvimMenuSheet({
  visible,
  onClose,
  language,
  tx,
  layerPrefs,
  updateLayerPrefs,
  onOpenFixedDates,
  onAddBirthday,
  onOpenMyDates,
  onExportIcs,
  onImportIcs,
  icsBusy,
}: TakvimMenuSheetProps) {
  const insets = useSafeAreaInsets();
  const setCollection = (collectionId: CalendarCollectionId, next: boolean) => {
    updateLayerPrefs((prev) => ({ ...prev, collections: { ...prev.collections, [collectionId]: next } }));
  };

  return (
    <Modal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel={tx('Menüyü kapat', 'Close menu')} />
      <View style={[styles.sheet, { paddingBottom: 16 + insets.bottom }]}>
        <View style={styles.handle} />
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
          <Text style={styles.sectionTitle} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Takvimde göster', 'Show on calendar')}</Text>
          <View style={styles.group}>
            {CALENDAR_COLLECTIONS.map((collection) => (
              <LayerRow
                key={collection.id}
                label={language === 'en' ? collection.labelEn : collection.labelTr}
                color={collection.color}
                value={layerPrefs.collections[collection.id]}
                onChange={(next) => setCollection(collection.id, next)}
              />
            ))}
            <LayerRow label={tx('Resmi tatiller (Google)', 'Public holidays (Google)')} color={takvimColors.holiday} value={layerPrefs.holidays} onChange={(next) => updateLayerPrefs((prev) => ({ ...prev, holidays: next }))} />
            <LayerRow label={tx('Sabit tarihler ve doğum günleri', 'Fixed dates & birthdays')} color={takvimColors.fixed} value={layerPrefs.fixedDates} onChange={(next) => updateLayerPrefs((prev) => ({ ...prev, fixedDates: next }))} />
            <LayerRow label={tx('Özel günler', 'Special days')} color={takvimColors.specialDay} value={layerPrefs.specialDays} onChange={(next) => updateLayerPrefs((prev) => ({ ...prev, specialDays: next }))} />
            <LayerRow label={tx('Özel haftalar', 'Special weeks')} color={takvimColors.specialWeek} value={layerPrefs.specialWeeks} onChange={(next) => updateLayerPrefs((prev) => ({ ...prev, specialWeeks: next }))} />
            <LayerRow label={tx('Hafta numaraları', 'Week numbers')} value={layerPrefs.weekNumbers} onChange={(next) => updateLayerPrefs((prev) => ({ ...prev, weekNumbers: next }))} />
          </View>

          <Text style={styles.sectionTitle} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Yönet', 'Manage')}</Text>
          <View style={styles.group}>
            <ActionRow icon="repeat-outline" label={tx('Yıllık sabit tarihlerim', 'My fixed annual dates')} onPress={onOpenFixedDates} />
            <ActionRow icon="gift-outline" label={tx('Doğum günü ekle', 'Add birthday')} onPress={onAddBirthday} />
            <ActionRow icon="albums-outline" label={tx('Tarihlerim ve özel günler', 'My dates & special days')} onPress={onOpenMyDates} />
          </View>

          <Text style={styles.sectionTitle} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Takvim dosyası (.ics)', 'Calendar file (.ics)')}</Text>
          <View style={styles.group}>
            <ActionRow icon="share-outline" label={tx('Dışa aktar (.ics)', 'Export (.ics)')} onPress={onExportIcs} disabled={icsBusy} />
            <ActionRow icon="download-outline" label={tx('İçe aktar (.ics)', 'Import (.ics)')} onPress={onImportIcs} disabled={icsBusy} />
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: takvimColors.backdrop,
  },
  sheet: {
    maxHeight: '86%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    backgroundColor: takvimColors.surfaceRaised,
    borderTopWidth: 1,
    borderColor: takvimColors.panelBorder,
    paddingTop: 8,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#3A4054',
    marginBottom: 6,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 8,
  },
  sectionTitle: {
    color: takvimColors.textMuted,
    fontSize: 12,
    fontFamily: uiFonts.extrabold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 10,
  },
  group: {
    borderRadius: 14,
    backgroundColor: takvimColors.panel,
    borderWidth: 1,
    borderColor: takvimColors.panelBorder,
    paddingHorizontal: 12,
  },
  layerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
  },
  layerDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  layerLabel: {
    flex: 1,
    color: takvimColors.textPrimary,
    fontSize: 15,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 50,
  },
  actionLabel: {
    flex: 1,
    color: takvimColors.textPrimary,
    fontSize: 15,
    fontFamily: uiFonts.semibold,
  },
  pressed: {
    opacity: 0.7,
  },
  disabled: {
    opacity: 0.45,
  },
});
