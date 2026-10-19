import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { kitaplikColors, statusColors, styles } from '@/components/screens/kitaplik/KitaplikScreenStyles';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';

export function KChip({
  label,
  active,
  count,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  active?: boolean;
  count?: number;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.chip, active ? styles.chipActive : null, pressed ? styles.pressed : null]}
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(active) }}
      accessibilityLabel={accessibilityLabel ?? (count !== undefined ? `${label} ${count}` : label)}
    >
      <Text style={[styles.chipText, active ? styles.chipTextActive : null]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
      {count !== undefined ? <Text style={styles.chipCount} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{count}</Text> : null}
    </Pressable>
  );
}

/** Three-way status selector used by the form, the action sheet and the bulk dialog. */
export function StatusSegment<T extends string>({
  options,
  value,
  labelFor,
  onChange,
}: {
  options: readonly T[];
  value: T;
  labelFor: (option: T) => string;
  onChange: (option: T) => void;
}) {
  return (
    <View style={styles.segmentRow} accessibilityRole="radiogroup">
      {options.map((option) => {
        const active = option === value;
        const colors = statusColors(option);
        return (
          <Pressable
            key={option}
            onPress={() => onChange(option)}
            style={({ pressed }) => [
              styles.segmentChip,
              active ? { backgroundColor: colors.backgroundColor, borderColor: colors.borderColor } : null,
              pressed ? styles.pressed : null,
            ]}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            accessibilityLabel={labelFor(option)}
          >
            <Text style={[styles.segmentText, active ? { color: colors.color } : null]} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {labelFor(option)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SheetButton({
  icon,
  label,
  meta,
  danger,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  meta?: string;
  danger?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.sheetButton, pressed ? styles.pressed : null]}
      accessibilityRole="button"
      accessibilityLabel={meta ? `${label}, ${meta}` : label}
    >
      <Ionicons name={icon} size={20} color={danger ? kitaplikColors.danger : kitaplikColors.accent} />
      <Text style={[styles.sheetButtonText, danger ? styles.sheetDangerText : null]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
      {meta ? <Text style={styles.sheetButtonMeta} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{meta}</Text> : null}
    </Pressable>
  );
}

export function FieldLabel({ children }: { children: string }) {
  return <Text style={styles.fieldLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{children}</Text>;
}
