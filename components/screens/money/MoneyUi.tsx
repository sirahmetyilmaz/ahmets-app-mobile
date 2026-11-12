import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

import { Chip, ChipRow, FText, fStyles } from '@/components/screens/finance/FinanceUi';
import { cardMethod, isIsoDate, methodCardId, resolveCategory, todayIsoLocal, type MoneyCategory, type MoneyKind, type PayMethod } from '@/components/screens/money/moneyCore';
import { homeColors } from '@/components/screens/home/homeTheme';
import { uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';

const isoToDate = (iso: string) => {
  if (!isIsoDate(iso)) return new Date();
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
};

const trDate = (iso: string) => (isIsoDate(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '—');

/** Centered form modal (same look as the debt planner forms). */
export function FormModal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.card}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            <FText style={styles.title} accessibilityRole="header">{title}</FText>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function DateField({ label, hint, value, onChange, optional }: { label: string; hint?: string; value: string; onChange: (iso: string) => void; optional?: boolean }) {
  const { tx } = useLanguage();
  const [visible, setVisible] = useState(false);
  return (
    <View style={fStyles.field}>
      <FText style={fStyles.fieldLabel}>{label}</FText>
      <View style={styles.dateRow}>
        <Pressable
          style={({ pressed }) => [styles.dateButton, pressed ? fStyles.pressed : null]}
          onPress={() => setVisible(true)}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${trDate(value)}`}
        >
          <Ionicons name="calendar-outline" size={18} color={homeColors.accent} />
          <FText style={styles.dateText}>{value ? trDate(value) : tx('Seçilmedi', 'Not set')}</FText>
        </Pressable>
        {optional && value ? (
          <Pressable onPress={() => onChange('')} accessibilityRole="button" accessibilityLabel={tx('Tarihi temizle', 'Clear date')} hitSlop={8}>
            <Ionicons name="close-circle-outline" size={22} color={homeColors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      {hint ? <FText style={fStyles.fieldHint}>{hint}</FText> : null}
      <DateTimePickerModal
        isVisible={visible}
        mode="date"
        date={isoToDate(value || todayIsoLocal())}
        onConfirm={(picked) => {
          setVisible(false);
          onChange(todayIsoLocal(picked));
        }}
        onCancel={() => setVisible(false)}
      />
    </View>
  );
}

export function CategoryChips({ categories, kind, value, onChange, label, allowNone, noneLabel }: {
  categories: MoneyCategory[];
  kind: MoneyKind;
  value: string;
  onChange: (id: string) => void;
  label: string;
  allowNone?: boolean;
  noneLabel?: string;
}) {
  const selected = allowNone && !value ? '' : resolveCategory(categories, value, kind).id;
  return (
    <View style={fStyles.field}>
      <FText style={fStyles.fieldLabel}>{label}</FText>
      <ChipRow>
        {allowNone ? <Chip label={noneLabel || '—'} active={selected === ''} onPress={() => onChange('')} /> : null}
        {categories.filter((category) => category.kind === kind).map((category) => (
          <Chip key={category.id} label={category.name} active={selected === category.id} onPress={() => onChange(category.id)} />
        ))}
      </ChipRow>
    </View>
  );
}

export function MethodChips({ value, cards, onChange, label, allowCards = true }: {
  value: PayMethod;
  cards: { id: string; name: string }[];
  onChange: (method: PayMethod) => void;
  label: string;
  allowCards?: boolean;
}) {
  const { tx } = useLanguage();
  const cardId = methodCardId(value);
  const known = !cardId || cards.some((card) => card.id === cardId);
  return (
    <View style={fStyles.field}>
      <FText style={fStyles.fieldLabel}>{label}</FText>
      <ChipRow>
        <Chip label={tx('Nakit', 'Cash')} active={value === 'cash'} onPress={() => onChange('cash')} />
        <Chip label={tx('Banka / havale', 'Bank')} active={value === 'bank'} onPress={() => onChange('bank')} />
        {allowCards ? cards.map((card) => <Chip key={card.id} label={tx(`Kart · ${card.name}`, `Card · ${card.name}`)} active={value === cardMethod(card.id)} onPress={() => onChange(cardMethod(card.id))} />) : null}
        {!known ? <Chip label={tx('Kart (silinmiş)', 'Card (deleted)')} active tone="warn" /> : null}
      </ChipRow>
    </View>
  );
}

export const moneyStyles = StyleSheet.create({
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  monthText: { flex: 1, textAlign: 'center', color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.bold },
  row: { gap: 6, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  rowMain: { flex: 1, gap: 2, minWidth: 0 },
  rowTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.semibold },
  rowAmount: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  muted: { opacity: 0.7 },
  barHead: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 },
  barTrack: { height: 8, borderRadius: 999, backgroundColor: homeColors.surfaceSecondary, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 999, backgroundColor: homeColors.primary },
  barItem: { gap: 4 },
});

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  card: { maxHeight: '90%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  content: { gap: 12, padding: 18 },
  title: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center' },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dateButton: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: uiRadius.md, backgroundColor: homeColors.surfaceSecondary },
  dateText: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.semibold },
});
