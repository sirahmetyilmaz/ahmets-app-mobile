import { StyleSheet } from 'react-native';

import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';

/** Sinema palette: the Home screen's navy accent family on top of uiColors (kept local). */
export const sinemaColors = {
  ...uiColors,
  accent: '#F7C77A',
  panel: uiColors.surface,
  panelBorder: uiColors.border,
  row: uiColors.surfaceRaised,
  rowBorder: uiColors.border,
  chip: uiColors.surfaceSecondary,
  chipBorder: '#323849',
  chipText: '#C5C8D3',
  chipActive: '#3A2F1E',
  chipActiveBorder: uiColors.primary,
  chipActiveText: '#FBE3BC',
  waitingBg: uiColors.surfaceSecondary,
  waitingBorder: '#323849',
  waitingText: uiColors.textPrimary,
  watchingBg: '#3D3A1E',
  watchingBorder: '#7A6A22',
  watchingText: '#FFE7A3',
  doneBg: '#1C3A2A',
  doneBorder: '#2F7A4F',
  doneText: '#B8F5D0',
  dangerSoft: '#4A1F24',
  dangerText: '#FFD5D8',
  rating: '#FDE68A',
  favorite: '#FB7185',
  backdrop: 'rgba(0, 0, 0, 0.7)',
} as const;

export const SINEMA_GUTTER = 16;

const chipBase = {
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  gap: 6,
  minHeight: 36,
  paddingHorizontal: 12,
  paddingVertical: 6,
  borderRadius: 999,
  borderWidth: 1,
  borderColor: sinemaColors.chipBorder,
  backgroundColor: sinemaColors.chip,
};

export const statusColors = (status: string) => {
  if (status === 'İzliyorum') return { backgroundColor: sinemaColors.watchingBg, borderColor: sinemaColors.watchingBorder, color: sinemaColors.watchingText };
  if (status === 'İzledim') return { backgroundColor: sinemaColors.doneBg, borderColor: sinemaColors.doneBorder, color: sinemaColors.doneText };
  return { backgroundColor: sinemaColors.waitingBg, borderColor: sinemaColors.waitingBorder, color: sinemaColors.waitingText };
};

export const styles = StyleSheet.create({
  screenContent: { paddingHorizontal: 0, paddingTop: 0 },
  listContent: { paddingHorizontal: SINEMA_GUTTER, paddingBottom: 96, gap: 10 },
  headerBlock: { gap: 12, marginBottom: 2 },
  gridRow: { gap: 10 },
  pressed: { opacity: 0.7 },
  flex1: { flex: 1 },

  // --- Header actions ---
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  roundButton: {
    width: 46,
    height: 46,
    borderRadius: uiRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: sinemaColors.chip,
    borderWidth: 1,
    borderColor: sinemaColors.chipBorder,
  },
  roundButtonActive: { backgroundColor: sinemaColors.chipActive, borderColor: sinemaColors.chipActiveBorder },

  // --- Panels / cards ---
  panel: {
    gap: 10,
    padding: 14,
    borderRadius: uiRadius.lg,
    backgroundColor: sinemaColors.surface,
    borderWidth: 1,
    borderColor: sinemaColors.border,
  },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 36 },
  sectionTitle: { color: sinemaColors.textPrimary, fontSize: 17, fontFamily: uiFonts.bold },

  // --- Stats ---
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statTile: {
    flexGrow: 1,
    flexBasis: '45%',
    gap: 2,
    padding: 12,
    borderRadius: uiRadius.lg,
    backgroundColor: sinemaColors.panel,
    borderWidth: 1,
    borderColor: sinemaColors.panelBorder,
  },
  statLabel: { color: sinemaColors.chipText, fontSize: 12, fontFamily: uiFonts.bold },
  statValue: { color: sinemaColors.textPrimary, fontSize: 20, fontFamily: uiFonts.extrabold },
  statValueText: { color: sinemaColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold, lineHeight: 19 },
  statHint: { color: sinemaColors.textMuted, fontSize: 12 },

  // --- Chips ---
  chipScroll: { flexGrow: 0 },
  chipScrollRow: { gap: 8, paddingRight: 8 },
  chipWrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: chipBase,
  chipActive: { backgroundColor: sinemaColors.chipActive, borderColor: sinemaColors.chipActiveBorder },
  chipText: { color: sinemaColors.chipText, fontSize: 13, fontFamily: uiFonts.bold, flexShrink: 1 },
  chipTextActive: { color: sinemaColors.chipActiveText },
  chipCount: { color: sinemaColors.textMuted, fontSize: 12, fontFamily: uiFonts.extrabold },

  // --- Inputs ---
  input: { minHeight: 46 },
  inputLabel: { color: sinemaColors.textSecondary, fontSize: 12, fontFamily: uiFonts.bold, marginBottom: 6 },
  field: { gap: 0 },
  fieldRow: { flexDirection: 'row', gap: 10 },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  multilineTall: { minHeight: 160, textAlignVertical: 'top', fontSize: 13 },

  // --- List card ---
  card: {
    flexDirection: 'row',
    gap: 12,
    padding: 10,
    borderRadius: uiRadius.lg,
    backgroundColor: sinemaColors.row,
    borderWidth: 1,
    borderColor: sinemaColors.rowBorder,
  },
  poster: { width: 56, height: 84, borderRadius: 8, backgroundColor: sinemaColors.surfaceSecondary },
  posterFallback: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  posterFallbackText: { color: sinemaColors.textMuted, fontSize: 10, fontFamily: uiFonts.bold },
  cardBody: { flex: 1, minWidth: 0, gap: 3 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { flexShrink: 1, color: sinemaColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  cardMeta: { color: sinemaColors.textSecondary, fontSize: 12.5 },
  cardDim: { color: sinemaColors.textMuted, fontSize: 12 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 3 },
  badge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: sinemaColors.chipBorder,
    backgroundColor: sinemaColors.chip,
  },
  badgeText: { color: sinemaColors.chipText, fontSize: 12, fontFamily: uiFonts.bold },
  ratingText: { color: sinemaColors.rating, fontSize: 12, fontFamily: uiFonts.extrabold },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 28, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1 },
  statusPillText: { fontSize: 12, fontFamily: uiFonts.extrabold },
  notePreview: {
    marginTop: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.04)',
    color: uiColors.textPrimary,
    fontSize: 12.5,
    lineHeight: 17,
  },
  cardMenuButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10, alignSelf: 'flex-start' },

  // --- Grid tile ---
  tile: {
    flex: 1,
    maxWidth: '50%',
    borderRadius: uiRadius.lg,
    backgroundColor: sinemaColors.row,
    borderWidth: 1,
    borderColor: sinemaColors.rowBorder,
    overflow: 'hidden',
  },
  tilePoster: { width: '100%', aspectRatio: 2 / 3, backgroundColor: sinemaColors.surfaceSecondary },
  tileOverlayBadge: { position: 'absolute', top: 6, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.72)' },
  tileBody: { padding: 8, gap: 4 },
  tileTitle: { color: sinemaColors.textPrimary, fontSize: 13.5, fontFamily: uiFonts.bold, lineHeight: 18 },
  tileFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  tileProgressRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },

  // --- Series episode progress ---
  progressBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: sinemaColors.chipActiveBorder,
    backgroundColor: sinemaColors.chipActive,
  },
  progressBadgeText: { color: sinemaColors.chipActiveText, fontSize: 12, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  episodeButton: {
    minHeight: 30,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: sinemaColors.chipActiveBorder,
    backgroundColor: sinemaColors.chip,
  },
  episodeButtonText: { color: sinemaColors.accent, fontSize: 12, fontFamily: uiFonts.extrabold },
  progressInput: { minHeight: 46, width: 84 },
  progressInputsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 },

  // --- Sheets ---
  modalBackdrop: { ...StyleSheet.absoluteFillObject },
  sheetOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: sinemaColors.backdrop },
  sheet: {
    maxHeight: '92%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    backgroundColor: sinemaColors.surfaceRaised,
    borderWidth: 1,
    borderColor: sinemaColors.border,
    paddingTop: 8,
  },
  sheetHandle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#3A4054', marginBottom: 6 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: SINEMA_GUTTER, paddingBottom: 6 },
  sheetTitle: { flex: 1, color: sinemaColors.textPrimary, fontSize: 18, fontFamily: uiFonts.bold },
  sheetScroll: { paddingHorizontal: SINEMA_GUTTER, paddingBottom: 16, gap: 14 },
  sheetFooter: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: SINEMA_GUTTER,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: sinemaColors.border,
  },
  // maxHeight keeps long menus (large font / small screens) scrollable inside the ScrollView.
  menuCard: { margin: 12, padding: 8, gap: 2, maxHeight: '80%', borderRadius: uiRadius.xl, backgroundColor: sinemaColors.surfaceRaised },
  menuTitle: { color: sinemaColors.textSecondary, fontSize: 13, fontFamily: uiFonts.bold, paddingHorizontal: 8, paddingVertical: 6 },
  menuButton: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 8, borderRadius: uiRadius.md },
  menuButtonText: { flex: 1, color: sinemaColors.textPrimary, fontSize: 15, fontFamily: uiFonts.semibold },
  menuDanger: { color: sinemaColors.danger },
  menuDivider: { height: StyleSheet.hairlineWidth, backgroundColor: sinemaColors.border, marginVertical: 4, marginHorizontal: 8 },

  // --- Segmented ---
  seg: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },

  // --- Search results ---
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 6,
    borderRadius: uiRadius.md,
    borderWidth: 1,
    borderColor: sinemaColors.rowBorder,
    backgroundColor: sinemaColors.row,
  },
  resultRowActive: { borderColor: sinemaColors.chipActiveBorder, backgroundColor: sinemaColors.chipActive },
  resultPoster: { width: 34, height: 50, borderRadius: 5, backgroundColor: sinemaColors.surfaceSecondary },
  resultTitle: { color: sinemaColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  resultMeta: { color: sinemaColors.textSecondary, fontSize: 12 },

  // --- Texts ---
  hint: { color: sinemaColors.textMuted, fontSize: 12, lineHeight: 17 },
  muted: { color: sinemaColors.textSecondary, fontSize: 13, lineHeight: 18 },
  body: { color: uiColors.textPrimary, fontSize: 14, lineHeight: 21 },
  link: { color: sinemaColors.accent, fontSize: 13, fontFamily: uiFonts.bold, paddingVertical: 6 },
  errorBox: { padding: 10, borderRadius: uiRadius.md, backgroundColor: sinemaColors.dangerSoft },
  errorText: { color: sinemaColors.dangerText, fontSize: 13, lineHeight: 18 },
  infoBox: { gap: 8, padding: 10, borderRadius: uiRadius.md, backgroundColor: sinemaColors.panel, borderWidth: 1, borderColor: sinemaColors.panelBorder },
  infoText: { color: sinemaColors.chipActiveText, fontSize: 13, lineHeight: 18 },
  emptyBox: { alignItems: 'center', gap: 8, paddingVertical: 28, paddingHorizontal: 12, borderRadius: uiRadius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: sinemaColors.rowBorder },
  emptyTitle: { color: sinemaColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },

  // --- Date rows (entry sheet) ---
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 46,
    paddingLeft: 12,
    borderRadius: uiRadius.md,
    backgroundColor: sinemaColors.surfaceSecondary,
  },
  dateRowText: { flex: 1, color: sinemaColors.textPrimary, fontSize: 15 },
  dateRowPlaceholder: { color: sinemaColors.textMuted },

  // --- Details ---
  detailsHead: { flexDirection: 'row', gap: 12 },
  detailsPoster: { width: 92, height: 138, borderRadius: 10, backgroundColor: sinemaColors.surfaceSecondary },
  detailsSection: { gap: 8, padding: 12, borderRadius: uiRadius.lg, backgroundColor: sinemaColors.panel, borderWidth: 1, borderColor: sinemaColors.panelBorder },
  castRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  castPhoto: { width: 34, height: 34, borderRadius: 17, backgroundColor: sinemaColors.surfaceSecondary },
  personPhoto: { width: 56, height: 56, borderRadius: 28, backgroundColor: sinemaColors.surfaceSecondary },
  directorLink: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: sinemaColors.chip, borderWidth: 1, borderColor: sinemaColors.chipBorder },
  providerChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 10, paddingLeft: 3, paddingVertical: 3, borderRadius: 999, backgroundColor: sinemaColors.chip, borderWidth: 1, borderColor: sinemaColors.chipBorder },
  providerLogo: { width: 24, height: 24, borderRadius: 6 },

  // --- Discover ---
  discoverCard: { width: 120, gap: 4 },
  discoverPoster: { width: 120, height: 180, borderRadius: 10, backgroundColor: sinemaColors.surfaceSecondary },
  discoverTitle: { color: sinemaColors.textPrimary, fontSize: 13, fontFamily: uiFonts.bold, lineHeight: 17 },
  discoverMeta: { color: sinemaColors.textSecondary, fontSize: 11.5 },
  discoverInList: { position: 'absolute', top: 6, left: 6, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.75)' },
  smallInput: { flex: 1, minHeight: 44, paddingVertical: 8 },
});
