import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { homeColors } from '@/components/screens/home/homeTheme';
import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';

import {
  TTS_LIBRARY_MAX_BYTES, TTS_LIBRARY_WARN_BYTES, countWords, formatKilobytes, formatSpeed, getProgressPercent, normalizeSpeed,
  type TtsBookmark, type TtsLibraryItem,
} from './ttsCore';

export type ResolvedBookmark = { bookmark: TtsBookmark; position: number; preview: string; percent: number };

type TtsLibrarySheetProps = {
  visible: boolean;
  onClose: () => void;
  items: TtsLibraryItem[];
  writable: boolean;
  sizeBytes: number;
  activeId?: string;
  saveState: 'linked' | 'modified' | 'unsaved' | 'empty';
  bookmarks: ResolvedBookmark[];
  /** Inline undo for the last deletion (the app snackbar is hidden behind the sheet). */
  undoLabel: string | null;
  onUndo: () => void;
  onSaveCurrent: () => void;
  onSaveAsNew: () => void;
  onOpen: (id: string) => void;
  /** Opens the item (if needed) from the very beginning and forgets its saved position. */
  onRestartItem: (id: string) => void;
  /** Live reading position of the open, linked text. */
  livePosition?: number;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onJumpBookmark: (position: number) => void;
  onDeleteBookmark: (id: string) => void;
  tx: (tr: string, en: string) => string;
};

const formatDate = (timestamp: number) => {
  const date = new Date(timestamp);
  const months = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`;
};

export function TtsLibrarySheet(props: TtsLibrarySheetProps) {
  const {
    visible, onClose, items, writable, sizeBytes, activeId, saveState, bookmarks, undoLabel, onUndo,
    onSaveCurrent, onSaveAsNew, onOpen, onRestartItem, livePosition, onRename, onDelete, onJumpBookmark, onDeleteBookmark, tx,
  } = props;
  const insets = useSafeAreaInsets();
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const sortedItems = [...items].sort((left, right) => right.updatedAt - left.updatedAt);
  const sizeWarn = sizeBytes >= TTS_LIBRARY_WARN_BYTES;

  const submitRename = () => {
    if (renameId && renameValue.trim()) onRename(renameId, renameValue.trim().slice(0, 120));
    setRenameId(null);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={tx('Kapat', 'Close')} />
        <View style={[styles.sheet, { paddingBottom: 12 + insets.bottom }]}>
          <View style={styles.header}>
            <Text style={styles.title} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Kayıtlı metinler', 'Saved texts')}</Text>
            <Text style={[styles.sizeChip, sizeWarn ? styles.sizeChipWarn : null]}>
              {formatKilobytes(sizeBytes)} / ~{formatKilobytes(TTS_LIBRARY_MAX_BYTES)}
            </Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={tx('Kapat', 'Close')} style={({ pressed }) => [styles.closeButton, pressed ? { opacity: 0.7 } : null]}>
              <Ionicons name="close" size={24} color={homeColors.textPrimary} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled">
            {!writable ? (
              <Text style={styles.warning}>{tx('Kayıtlı metinler okunamadı. Veriyi korumak için değişiklik yapılmıyor.', 'Saved texts could not be read; changes are disabled to protect them.')}</Text>
            ) : null}
            {sizeWarn ? (
              <Text style={styles.warnText}>{tx('Kütüphane büyüdü. Senkron sorunsuz kalsın diye eski metinleri silmeyi düşünün.', 'The library is getting large; consider deleting old texts.')}</Text>
            ) : null}
            {undoLabel ? (
              <View style={styles.undoBar}>
                <Text style={styles.undoText} numberOfLines={2}>{undoLabel}</Text>
                <Pressable onPress={onUndo} hitSlop={8} accessibilityRole="button" style={({ pressed }) => [styles.undoButton, pressed ? { opacity: 0.7 } : null]}>
                  <Text style={styles.undoButtonText}>{tx('Geri al', 'Undo')}</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.actionsRow}>
              {saveState === 'linked' ? (
                <View style={styles.savedChip}>
                  <Ionicons name="checkmark-circle" size={16} color={homeColors.successText} />
                  <Text style={styles.savedText}>{tx('Bu metin kayıtlı', 'This text is saved')}</Text>
                </View>
              ) : null}
              {saveState === 'modified' ? (
                <>
                  <Pressable onPress={onSaveCurrent} disabled={!writable} style={({ pressed }) => [styles.primaryPill, !writable ? styles.disabled : null, pressed ? styles.pressed : null]}>
                    <Text style={styles.primaryPillText}>{tx('Değişiklikleri kaydet', 'Save changes')}</Text>
                  </Pressable>
                  <Pressable onPress={onSaveAsNew} disabled={!writable} style={({ pressed }) => [styles.pill, !writable ? styles.disabled : null, pressed ? styles.pressed : null]}>
                    <Text style={styles.pillText}>{tx('Yeni olarak kaydet', 'Save as new')}</Text>
                  </Pressable>
                </>
              ) : null}
              {saveState === 'unsaved' ? (
                <Pressable onPress={onSaveAsNew} disabled={!writable} style={({ pressed }) => [styles.primaryPill, !writable ? styles.disabled : null, pressed ? styles.pressed : null]}>
                  <Text style={styles.primaryPillText}>{tx('Bu metni kaydet', 'Save this text')}</Text>
                </Pressable>
              ) : null}
            </View>

            {sortedItems.length ? sortedItems.map((item) => {
              const isActive = item.id === activeId;
              // The open text's live position is newer than the stored one (stored on pause/stop/switch).
              const itemPosition = isActive && saveState === 'linked' && livePosition !== undefined ? livePosition : (item.lastPosition || 0);
              const percent = getProgressPercent(itemPosition, item.text.length);
              const hasResume = itemPosition > 0 && itemPosition < item.text.length;
              const itemSpeed = typeof item.speed === 'number' && Number.isFinite(item.speed) ? formatSpeed(normalizeSpeed(item.speed)) : '';
              if (renameId === item.id) {
                return (
                  <View key={item.id} style={[styles.item, styles.itemActive]}>
                    <TextInput
                      value={renameValue}
                      onChangeText={setRenameValue}
                      autoFocus
                      maxLength={120}
                      style={styles.renameInput}
                      placeholderTextColor={homeColors.textMuted}
                      selectionColor={homeColors.primary}
                      onSubmitEditing={submitRename}
                      returnKeyType="done"
                      accessibilityLabel={tx('Metin adı', 'Text name')}
                    />
                    <View style={styles.itemActions}>
                      <Pressable onPress={() => setRenameId(null)} style={({ pressed }) => [styles.pill, pressed ? { opacity: 0.7 } : null]}>
                        <Text style={styles.pillText}>{tx('Vazgeç', 'Cancel')}</Text>
                      </Pressable>
                      <Pressable onPress={submitRename} disabled={!renameValue.trim()} style={({ pressed }) => [[styles.primaryPill, !renameValue.trim() ? styles.disabled : null], pressed ? { opacity: 0.7 } : null]}>
                        <Text style={styles.primaryPillText}>{tx('Kaydet', 'Save')}</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              }
              return (
                <View key={item.id} style={[styles.item, isActive ? styles.itemActive : null]}>
                  <Pressable
                    onPress={() => onOpen(item.id)}
                    style={({ pressed }) => [styles.itemMain, pressed ? styles.pressed : null]}
                    accessibilityRole="button"
                    accessibilityLabel={tx(`${item.title} metnini aç`, `Open ${item.title}`)}
                  >
                    <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
                    {hasResume ? (
                      <Text style={styles.resumeChip} numberOfLines={1}>%{percent} · {tx('kaldığın yer', 'where you left off')}</Text>
                    ) : null}
                    <Text style={styles.itemMeta}>
                      {countWords(item.text)} {tx('kelime', 'words')}{hasResume ? '' : ` · %${percent}`}{itemSpeed ? ` · ${itemSpeed}` : ''} · {formatDate(item.updatedAt)}
                      {isActive ? ` · ${tx('açık', 'open')}` : ''}
                    </Text>
                    <View style={styles.miniTrack}><View style={[styles.miniFill, { width: `${percent}%` }]} /></View>
                  </Pressable>
                  <View style={styles.iconActions}>
                    <Pressable
                      onPress={() => {
                        setRenameId(item.id);
                        setRenameValue(item.title);
                      }}
                      disabled={!writable}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={tx('Yeniden adlandır', 'Rename')}
                      style={({ pressed }) => [styles.iconButton, pressed ? { opacity: 0.7 } : null]}
                    >
                      <Ionicons name="pencil-outline" size={18} color={homeColors.chipText} />
                    </Pressable>
                    <Pressable
                      onPress={() => onDelete(item.id)}
                      disabled={!writable}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={tx('Sil', 'Delete')}
                      style={({ pressed }) => [styles.iconButton, pressed ? { opacity: 0.7 } : null]}
                    >
                      <Ionicons name="trash-outline" size={18} color={homeColors.dangerText} />
                    </Pressable>
                  </View>
                  {hasResume ? (
                    <View style={styles.itemActions}>
                      <Pressable
                        onPress={() => onRestartItem(item.id)}
                        accessibilityRole="button"
                        accessibilityLabel={tx(`${item.title} baştan başla`,`Start ${item.title} from the beginning`)}
                        style={({ pressed }) => [styles.pill, pressed ? styles.pressed : null]}
                      >
                        <Text style={styles.pillText}>{tx('Baştan başla', 'Start over')}</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              );
            }) : (
              <Text style={styles.empty}>{tx('Henüz kayıtlı metin yok. Okuduğun metni kaydedersen kaldığın yer de saklanır.', 'No saved texts yet.')}</Text>
            )}

            <View style={styles.sectionHead}>
              <Ionicons name="bookmark-outline" size={18} color={homeColors.accent} />
              <Text style={styles.sectionTitle}>{tx('Bu metindeki yer imleri', 'Bookmarks in this text')}</Text>
            </View>
            {bookmarks.length ? bookmarks.map((entry) => (
              <View key={entry.bookmark.id} style={styles.bookmarkRow}>
                <Pressable
                  onPress={() => onJumpBookmark(entry.position)}
                  style={({ pressed }) => [styles.bookmarkMain, pressed ? styles.pressed : null]}
                  accessibilityRole="button"
                >
                  <Text style={styles.bookmarkPercent}>%{entry.percent}</Text>
                  <Text style={styles.bookmarkPreview} numberOfLines={1}>{entry.preview}</Text>
                </Pressable>
                <Pressable
                  onPress={() => onDeleteBookmark(entry.bookmark.id)}
                  disabled={!writable}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={tx('Yer imini sil', 'Delete bookmark')}
                  style={({ pressed }) => [styles.iconButton, pressed ? { opacity: 0.7 } : null]}
                >
                  <Ionicons name="close" size={18} color={homeColors.textSecondary} />
                </Pressable>
              </View>
            )) : (
              <Text style={styles.empty}>{tx('Oynatıcıdaki yer imi düğmesiyle o anki konumu işaretle.', 'Use the bookmark button in the player to mark a position.')}</Text>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const pillBase = {
  minHeight: 40,
  paddingHorizontal: 14,
  borderRadius: 999,
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
};

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: homeColors.backdrop },
  sheet: {
    maxHeight: '88%',
    paddingTop: 8,
    paddingHorizontal: 16,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: homeColors.surfaceRaised,
    borderWidth: 1,
    borderColor: homeColors.border,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  title: { flex: 1, color: homeColors.textPrimary, fontSize: 19, fontFamily: uiFonts.bold },
  sizeChip: {
    color: homeColors.textSecondary,
    fontSize: 11,
    fontFamily: uiFonts.extrabold,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: homeColors.chipBorder,
  },
  sizeChipWarn: { color: homeColors.warningText, borderColor: homeColors.warning },
  closeButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  body: { flexGrow: 0 },
  bodyContent: { gap: 8, paddingBottom: 12 },
  warning: { color: homeColors.warningText, backgroundColor: homeColors.warningSoft, padding: 10, borderRadius: 12, fontSize: 13 },
  warnText: { color: homeColors.warningText, fontSize: 12 },
  undoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: homeColors.panel,
    borderWidth: 1,
    borderColor: homeColors.panelBorder,
  },
  undoText: { flex: 1, color: homeColors.textPrimary, fontSize: 13 },
  undoButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 8 },
  undoButtonText: { color: homeColors.accent, fontSize: 14, fontFamily: uiFonts.extrabold },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  savedChip: { ...pillBase, flexDirection: 'row', gap: 6, backgroundColor: homeColors.successSoft },
  savedText: { color: homeColors.successText, fontSize: 13, fontFamily: uiFonts.bold },
  pill: { ...pillBase, borderWidth: 1, borderColor: homeColors.chipBorder, backgroundColor: homeColors.chip },
  pillText: { color: homeColors.chipText, fontSize: 13, fontFamily: uiFonts.bold },
  primaryPill: { ...pillBase, backgroundColor: homeColors.primary },
  primaryPillText: { color: uiColors.onPrimary, fontSize: 13, fontFamily: uiFonts.bold },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: homeColors.rowBorder,
    backgroundColor: homeColors.row,
    flexWrap: 'wrap',
  },
  itemActive: { borderColor: homeColors.chipActiveBorder, backgroundColor: homeColors.chipActive },
  itemMain: { flex: 1, gap: 4 },
  itemTitle: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  itemMeta: { color: homeColors.textSecondary, fontSize: 12 },
  resumeChip: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: homeColors.chipActive,
    color: homeColors.accent,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  miniTrack: { height: 4, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden' },
  miniFill: { height: '100%', backgroundColor: homeColors.primary },
  iconActions: { flexDirection: 'row', gap: 4 },
  itemActions: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end', width: '100%' },
  iconButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 999 },
  renameInput: {
    width: '100%',
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: homeColors.surfaceSecondary,
    color: homeColors.textPrimary,
    fontSize: 15,
  },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  sectionTitle: { color: homeColors.primary, fontSize: 16, fontFamily: uiFonts.bold },
  bookmarkRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bookmarkMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: homeColors.rowBorder,
    backgroundColor: homeColors.row,
  },
  bookmarkPercent: { color: homeColors.warningText, fontSize: 12, fontFamily: uiFonts.extrabold },
  bookmarkPreview: { flex: 1, color: homeColors.textPrimary, fontSize: 13 },
  empty: { color: homeColors.textMuted, fontSize: 13, lineHeight: 18, paddingVertical: 6 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
});
