import { StyleSheet } from 'react-native';

import { CK_GUTTER, ckColors } from '@/components/screens/cekilis/cekilisTheme';
import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';

const chipBase = {
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  gap: 6,
  minHeight: 36,
  paddingHorizontal: 12,
  paddingVertical: 6,
  borderRadius: 999,
  borderWidth: 1,
  borderColor: ckColors.chipBorder,
  backgroundColor: ckColors.chip,
};

export const styles = StyleSheet.create({
  screenContent: { paddingHorizontal: 0, paddingTop: 0 },
  scrollContent: { flexGrow: 1, paddingBottom: 110 },
  inner: { paddingHorizontal: CK_GUTTER, paddingTop: 4, gap: 14 },

  // Cards
  card: {
    backgroundColor: ckColors.surface,
    borderWidth: 1,
    borderColor: ckColors.border,
    borderRadius: 20,
    padding: CK_GUTTER,
    gap: 12,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 44 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  cardTitle: { color: ckColors.textPrimary, fontSize: 19, fontFamily: uiFonts.bold, flexShrink: 1 },
  countBadge: {
    minWidth: 26,
    textAlign: 'center',
    color: ckColors.chipActiveText,
    fontSize: 12,
    fontFamily: uiFonts.extrabold,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: ckColors.chipActive,
    overflow: 'hidden',
  },
  headActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  roundButton: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ckColors.chip,
    borderWidth: 1,
    borderColor: ckColors.chipBorder,
  },
  roundButtonActive: { backgroundColor: ckColors.chipActive, borderColor: ckColors.chipActiveBorder },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  flex1: { flex: 1 },

  // "Sinemadan aktar" entry point (Medya group pink, same as the web)
  importCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: 'rgba(255, 122, 144, 0.35)',
    backgroundColor: 'rgba(255, 122, 144, 0.08)',
  },
  importCtaIcon: {
    width: 38,
    height: 38,
    borderRadius: uiRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 122, 144, 0.16)',
  },
  importCtaCopy: { flex: 1, minWidth: 0, gap: 2 },
  importCtaTitle: { color: ckColors.textPrimary, fontSize: 15, fontFamily: uiFonts.extrabold },
  importCtaText: { color: ckColors.textSecondary, fontSize: 12.5, lineHeight: 17, fontFamily: uiFonts.medium },

  // Text
  hint: { color: ckColors.textMuted, fontSize: 12.5, lineHeight: 18 },
  hintCenter: { color: ckColors.textMuted, fontSize: 12.5, lineHeight: 18, textAlign: 'center' },
  emptyText: { color: ckColors.textSecondary, fontSize: 14, lineHeight: 20 },
  fieldLabel: { color: ckColors.textSecondary, fontSize: 12, fontFamily: uiFonts.bold },
  code: { color: ckColors.textPrimary, fontFamily: uiFonts.bold },

  // Segmented control
  segmented: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 14, backgroundColor: ckColors.background, borderWidth: 1, borderColor: ckColors.rowBorder },
  segment: { flex: 1, minHeight: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, borderWidth: 1, borderColor: 'transparent' },
  segmentSmall: { minHeight: 36 },
  segmentActive: { backgroundColor: ckColors.chipActive, borderColor: ckColors.chipActiveBorder },
  segmentText: { color: ckColors.textSecondary, fontSize: 14, fontFamily: uiFonts.bold, textAlign: 'center' },
  segmentTextSmall: { fontSize: 13 },
  segmentTextActive: { color: ckColors.chipActiveText },

  // Participants
  textArea: {
    minHeight: 180,
    maxHeight: 360,
    borderRadius: uiRadius.lg,
    padding: 12,
    color: ckColors.textPrimary,
    backgroundColor: ckColors.surfaceSecondary,
    textAlignVertical: 'top',
    fontSize: 16,
    lineHeight: 22,
  },
  textAreaLocked: { opacity: 0.6 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  metaChip: { ...chipBase, minHeight: 28, paddingVertical: 3 },
  metaChipWarn: { borderColor: ckColors.winnerBorder, backgroundColor: ckColors.warningSoft },
  metaChipText: { color: ckColors.chipText, fontSize: 12, fontFamily: uiFonts.bold },
  metaChipStrong: { color: ckColors.textPrimary, fontSize: 12, fontFamily: uiFonts.extrabold },
  notice: { gap: 8, padding: 12, borderRadius: uiRadius.lg, backgroundColor: ckColors.warningSoft, borderWidth: 1, borderColor: ckColors.winnerBorder },
  noticeText: { color: ckColors.warningText, fontSize: 13, lineHeight: 18 },
  smallButton: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: uiRadius.md, backgroundColor: ckColors.chip, alignSelf: 'flex-start', borderWidth: 1, borderColor: ckColors.chipBorder },
  smallButtonText: { color: ckColors.accent, fontSize: 13, fontFamily: uiFonts.bold },

  // Weights
  weightList: { gap: 6 },
  weightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    paddingLeft: 12,
    paddingRight: 6,
    borderRadius: uiRadius.lg,
    backgroundColor: ckColors.row,
    borderWidth: 1,
    borderColor: ckColors.rowBorder,
  },
  weightName: { flex: 1, minWidth: 0 },
  weightNameText: { color: ckColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  weightSub: { color: ckColors.textMuted, fontSize: 11 },
  weightBarTrack: { height: 4, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.08)', marginTop: 5, overflow: 'hidden' },
  weightBarFill: { height: 4, borderRadius: 999, backgroundColor: ckColors.accent },
  weightPercent: { color: ckColors.textPrimary, fontSize: 13, fontFamily: uiFonts.extrabold, minWidth: 46, textAlign: 'right', fontVariant: ['tabular-nums'] },

  // Stepper
  stepper: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: ckColors.chipBorder, backgroundColor: ckColors.chip, overflow: 'hidden' },
  stepperButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  stepperValue: { minWidth: 32, textAlign: 'center', color: ckColors.textPrimary, fontSize: 15, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },

  // Settings panel
  panel: { gap: 12, padding: 12, borderRadius: uiRadius.lg, backgroundColor: ckColors.panel, borderWidth: 1, borderColor: ckColors.panelBorder },
  countsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  countItem: { flexDirection: 'row', alignItems: 'center', gap: 8, flexGrow: 1 },
  warning: { color: ckColors.dangerText, backgroundColor: ckColors.dangerSoft, borderRadius: uiRadius.md, padding: 10, fontSize: 13, fontFamily: uiFonts.bold, overflow: 'hidden' },

  // Primary action
  primaryButton: { minHeight: 54, borderRadius: 16, backgroundColor: ckColors.primary, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 16 },
  primaryButtonText: { color: uiColors.onPrimary, fontSize: 17, fontFamily: uiFonts.extrabold },

  // Wheel stage
  stage: { gap: 10, alignItems: 'center' },

  // Result
  result: { padding: 14, borderRadius: 18, borderWidth: 1, borderStyle: 'dashed', borderColor: ckColors.rowBorder, gap: 10 },
  resultActive: { borderStyle: 'solid', borderColor: ckColors.winnerBorder, backgroundColor: '#211C12' },
  resultHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  resultKicker: { color: ckColors.winner, fontSize: 11, fontFamily: uiFonts.extrabold, letterSpacing: 1.2, textTransform: 'uppercase' },
  resultKickerMuted: { color: ckColors.textSecondary, fontSize: 11, fontFamily: uiFonts.extrabold, letterSpacing: 1.2, textTransform: 'uppercase' },
  resultMeta: { color: ckColors.textMuted, fontSize: 12, fontFamily: uiFonts.bold },
  resultSingle: { color: uiColors.textPrimary, fontSize: 28, lineHeight: 34, fontFamily: uiFonts.extrabold },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  resultRank: {
    width: 26,
    height: 26,
    borderRadius: 13,
    textAlign: 'center',
    lineHeight: 24,
    color: ckColors.winnerText,
    backgroundColor: ckColors.winnerSoft,
    borderWidth: 1,
    borderColor: ckColors.winnerBorder,
    fontSize: 12,
    fontFamily: uiFonts.extrabold,
    overflow: 'hidden',
  },
  resultName: { flex: 1, color: uiColors.textPrimary, fontSize: 19, fontFamily: uiFonts.extrabold },
  backups: { gap: 4, paddingTop: 10, borderTopWidth: 1, borderTopColor: ckColors.rowBorder },
  backupText: { color: ckColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  resultActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  resultEmpty: { color: ckColors.textSecondary, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  linkText: { color: ckColors.accent, fontSize: 13, fontFamily: uiFonts.bold, paddingVertical: 8, paddingHorizontal: 4 },

  // History
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 16, backgroundColor: ckColors.row, borderWidth: 1, borderColor: ckColors.rowBorder },
  historyRowSaved: { borderColor: ckColors.winnerBorder, backgroundColor: '#1F1B14' },
  historyIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: ckColors.chipActive },
  historyIconWheel: { backgroundColor: '#163A2C' },
  historyMain: { flex: 1, minWidth: 0, gap: 2 },
  historyTitle: { color: ckColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  historyMeta: { color: ckColors.textMuted, fontSize: 12, lineHeight: 16 },
  historyActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  iconButton: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },

  // Rename modal
  modalOverlay: { flex: 1, backgroundColor: ckColors.backdrop, justifyContent: 'center', padding: 16 },
  modalCard: { backgroundColor: ckColors.surfaceRaised, borderRadius: 20, borderWidth: 1, borderColor: ckColors.border, padding: 16, gap: 12 },
  modalTitle: { color: ckColors.textPrimary, fontSize: 19, fontFamily: uiFonts.bold },
  input: { fontSize: 16, paddingVertical: 12, backgroundColor: ckColors.surfaceSecondary, color: ckColors.textPrimary, borderRadius: uiRadius.md, paddingHorizontal: 14 },
  modalActions: { flexDirection: 'row', gap: 10 },
});
