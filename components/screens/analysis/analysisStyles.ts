import { StyleSheet } from 'react-native';

import { HOME_GUTTER, homeColors } from '@/components/screens/home/homeTheme';
import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';

export const READABILITY_COLORS: Record<string, string> = {
  great: '#4ADE80',
  good: '#A3E635',
  mid: '#FACC15',
  hard: '#FB923C',
  veryhard: '#F87171',
};

export const formatCount = (value: number) => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
export const formatDecimal = (value: number) => (Math.round(value * 10) / 10).toString().replace('.', ',');

const chipBase = {
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  gap: 6,
  minHeight: 40,
  paddingHorizontal: 12,
  borderRadius: 999,
  borderWidth: 1,
  borderColor: homeColors.chipBorder,
  backgroundColor: homeColors.chip,
};

export const analysisStyles = StyleSheet.create({
  card: {
    gap: 10,
    padding: HOME_GUTTER,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: homeColors.border,
    backgroundColor: homeColors.surface,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 36 },
  cardTitle: { flexShrink: 1, color: homeColors.primary, fontSize: 18, fontFamily: uiFonts.bold },
  help: { color: homeColors.textMuted, fontSize: 12, lineHeight: 17 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: chipBase,
  chipActive: { backgroundColor: homeColors.chipActive, borderColor: homeColors.chipActiveBorder },
  chipText: { color: homeColors.chipText, fontSize: 13, fontFamily: uiFonts.bold },
  chipTextActive: { color: homeColors.chipActiveText },
  primaryChip: { ...chipBase, backgroundColor: homeColors.primary, borderColor: homeColors.primary },
  primaryChipText: { color: uiColors.onPrimary, fontSize: 13, fontFamily: uiFonts.bold },
  input: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: uiRadius.md,
    backgroundColor: homeColors.surfaceSecondary,
    color: homeColors.textPrimary,
    fontSize: 15,
  },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 },
  checkText: { color: homeColors.textSecondary, fontSize: 13 },
  empty: { color: homeColors.textMuted, fontSize: 13, paddingVertical: 6 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
});
