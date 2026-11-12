import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  ListRenderItem,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import { NoteActionsMenu, type NoteMenuItem } from '@/components/screens/notes/NoteActionsMenu';
import { getTaskStats, toPlainPreview } from '@/components/screens/notes/noteMarkdown';
import {
  NOTE_SORT_OPTIONS,
  buildNotesExport,
  buildSingleNoteText,
  formatNoteDate,
  formatRelativeTime,
  getNoteActivityAt,
  getNoteColorHex,
  getNoteDisplayTitle,
  getNotesExportFileName,
  loadNewNoteDraft,
  loadNoteSortMode,
  saveNoteSortMode,
  sortNotes,
  type NewNoteDraft,
  type NoteSortMode,
} from '@/components/screens/notes/noteUtils';
import { saveTextFile, shareText } from '@/components/screens/notes/saveTextFile';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { haptic } from '@/utils/haptics';
import {
  type DeletedNoteItem,
  NOTES_ARRAY_KEY,
  NOTES_TRASH_KEY,
  NOTES_TRASH_RETENTION_MS,
  type NoteItem,
  loadNotes,
  loadTrash,
  normalizeNote,
  purgeExpiredTrash,
  restoreNoteFromTrash,
  saveNotes,
  saveTrash,
  subscribeNotesChanged,
} from '@/utils/notesStorage';

const PIN_COLOR = '#FFD66B';

interface NoteRowProps {
  item: NoteItem;
  language: string;
  onOpen: (id: string) => void;
  onTogglePin: (id: string) => void;
  onLongPress: (item: NoteItem) => void;
}

const NoteRow = React.memo(function NoteRow({ item, language, onOpen, onTogglePin, onLongPress }: NoteRowProps) {
  const { tx } = useLanguage();
  const preview = useMemo(() => toPlainPreview(item.content), [item.content]);
  const stats = useMemo(() => getTaskStats(item.content), [item.content]);
  const colorHex = getNoteColorHex(item.color);
  const activityAt = getNoteActivityAt(item);
  return (
    <TouchableOpacity
      style={[styles.noteCard, item.isPinned ? styles.noteCardPinned : null]}
      onPress={() => onOpen(item.id)}
      onLongPress={() => onLongPress(item)}
      delayLongPress={350}
      activeOpacity={0.85}
      accessibilityRole="button"
      accessibilityLabel={getNoteDisplayTitle(item, language)}
      accessibilityHint={tx('Açmak için dokun, işlemler için basılı tut', 'Tap to open, long press for actions')}
    >
      {colorHex ? <View style={[styles.colorStripe, { backgroundColor: colorHex }]} /> : null}
      <View style={styles.noteCardBody}>
        <View style={styles.noteCardHead}>
          {item.title ? (
            <Text style={styles.noteTitle} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{item.title}</Text>
          ) : (
            <View style={styles.flex} />
          )}
          <TouchableOpacity
            onPress={() => onTogglePin(item.id)}
            hitSlop={10}
            style={styles.pinButton}
            accessibilityRole="button"
            accessibilityState={{ selected: Boolean(item.isPinned) }}
            accessibilityLabel={item.isPinned ? tx('Sabitlemeyi kaldır', 'Unpin note') : tx('Notu sabitle', 'Pin note')}
          >
            <Ionicons name={item.isPinned ? 'bookmark' : 'bookmark-outline'} size={19} color={item.isPinned ? PIN_COLOR : uiColors.textMuted} />
          </TouchableOpacity>
        </View>
        {preview ? (
          <Text style={styles.notePreview} numberOfLines={item.title ? 3 : 4} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            {preview}
          </Text>
        ) : null}
        <View style={styles.noteFoot}>
          <Text style={styles.noteDate} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            {item.updatedAt ? `${tx('Düzenlendi', 'Edited')} ` : ''}{formatRelativeTime(activityAt, language)}
          </Text>
          {stats.total ? (
            <View style={[styles.taskChip, stats.done === stats.total ? styles.taskChipDone : null]}>
              <Ionicons name="checkbox-outline" size={12} color={stats.done === stats.total ? uiColors.success : '#C5C8D3'} />
              <Text style={[styles.taskChipText, stats.done === stats.total ? styles.taskChipTextDone : null]}>{stats.done}/{stats.total}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </TouchableOpacity>
  );
});

export default function NotDefteriScreen() {
  const { tx, language } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const router = useRouter();
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [trashNotes, setTrashNotes] = useState<DeletedNoteItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<NoteSortMode>('updated');
  const [isTrashModalVisible, setIsTrashModalVisible] = useState(false);
  const [draft, setDraft] = useState<NewNoteDraft | null>(null);
  const [menuNote, setMenuNote] = useState<NoteItem | null>(null);

  const loadAllNotesState = useCallback(async () => {
    try {
      const [loadedNotes, loadedTrash, loadedDraft] = await Promise.all([loadNotes(), loadTrash(), loadNewNoteDraft()]);
      setNotes(loadedNotes);
      setTrashNotes(await purgeExpiredTrash(loadedTrash));
      setDraft(loadedDraft);
    } catch (e) {
      console.error('Notlar yüklenirken hata oluştu', e);
      showSnackbar({ message: tx('Notlar yüklenemedi.', 'Notes could not be loaded.'), tone: 'error' });
    }
  }, [showSnackbar, tx]);

  useEffect(() => {
    void loadAllNotesState();
    void loadNoteSortMode().then(setSortMode);
  }, [loadAllNotesState]);

  useCloudDataReload([NOTES_ARRAY_KEY, NOTES_TRASH_KEY], () => {
    void loadAllNotesState();
  });

  // e.g. "Geri al" after deleting a note in the editor restores it while this screen is already shown.
  useEffect(() => subscribeNotesChanged(() => {
    void loadAllNotesState();
  }), [loadAllNotesState]);

  useFocusEffect(
    useCallback(() => {
      void loadAllNotesState();
    }, [loadAllNotesState])
  );

  const searchQueryNormalized = searchQuery.trim().toLocaleLowerCase('tr-TR');

  const sortedNotes = useMemo(() => {
    const filtered = searchQueryNormalized
      ? notes.filter((note) => {
          const title = (note.title || '').toLocaleLowerCase('tr-TR');
          const content = (note.content || '').toLocaleLowerCase('tr-TR');
          return title.includes(searchQueryNormalized) || content.includes(searchQueryNormalized);
        })
      : notes;
    return sortNotes(filtered, sortMode);
  }, [notes, searchQueryNormalized, sortMode]);

  const changeSortMode = (mode: NoteSortMode) => {
    haptic('selection');
    setSortMode(mode);
    void saveNoteSortMode(mode);
  };

  const handleDeleteNote = useCallback(async (idToDelete: string) => {
    try {
      // Fresh read: never write back a stale copy of the list.
      const [currentNotes, currentTrash] = await Promise.all([loadNotes(), loadTrash()]);
      const noteToDelete = currentNotes.find((note) => note.id === idToDelete);
      if (!noteToDelete) {
        void loadAllNotesState();
        return;
      }
      const now = Date.now();
      const trashId = `trash-${noteToDelete.id}-${now}`;
      const updatedNotes = currentNotes.filter((note) => note.id !== idToDelete);
      const updatedTrash: DeletedNoteItem[] = [
        { id: trashId, note: normalizeNote(noteToDelete), deletedAt: now },
        ...currentTrash.filter((item) => item.deletedAt + NOTES_TRASH_RETENTION_MS > now),
      ];
      setNotes(updatedNotes);
      setTrashNotes(updatedTrash);
      await saveNotes(updatedNotes);
      await saveTrash(updatedTrash);
      haptic('light');
      showSnackbar({
        message: tx('Not çöp kutusuna taşındı.', 'Note moved to trash.'),
        action: {
          label: tx('Geri al', 'Undo'),
          onAction: () => {
            // Restores from storage and refreshes this list via subscribeNotesChanged.
            restoreNoteFromTrash(trashId).catch((error) => {
              console.error('Not geri alınamadı:', error);
              showSnackbar({ message: tx('Not geri alınamadı.', 'Could not restore the note.'), tone: 'error' });
            });
          },
        },
      });
    } catch (error) {
      console.error('Not silinemedi:', error);
      showSnackbar({ message: tx('Not silinemedi.', 'Could not delete the note.'), tone: 'error' });
    }
  }, [loadAllNotesState, showSnackbar, tx]);

  const handleTogglePinNote = useCallback(async (idToPin: string) => {
    haptic('selection');
    try {
      const currentNotes = await loadNotes();
      const target = currentNotes.find((note) => note.id === idToPin);
      if (!target) return;
      const updatedNotes = currentNotes.map((note) => (note.id === idToPin ? { ...note, isPinned: !note.isPinned } : note));
      setNotes(updatedNotes);
      await saveNotes(updatedNotes);
      showSnackbar({ message: target.isPinned ? tx('Sabitleme kaldırıldı.', 'Note unpinned.') : tx('Not sabitlendi.', 'Note pinned.') });
    } catch (error) {
      console.error('Not sabitlenemedi:', error);
      showSnackbar({ message: tx('Notlar kaydedilemedi.', 'Notes could not be saved.'), tone: 'error' });
    }
  }, [showSnackbar, tx]);

  const handleRestoreFromTrash = useCallback(async (trashId: string) => {
    try {
      // Same rule as the web app: original id and pin state come back.
      const restored = await restoreNoteFromTrash(trashId);
      if (!restored) {
        showSnackbar({ message: tx('Not çöp kutusunda bulunamadı.', 'Note not found in trash.'), tone: 'error' });
        void loadAllNotesState();
        return;
      }
      showSnackbar({ message: tx('Not geri yüklendi.', 'Note restored.'), tone: 'success' });
    } catch (error) {
      console.error('Not geri yüklenemedi:', error);
      showSnackbar({ message: tx('Not geri yüklenemedi.', 'Could not restore the note.'), tone: 'error' });
    }
  }, [loadAllNotesState, showSnackbar, tx]);

  const handlePermanentDeleteFromTrash = useCallback((trashId: string) => {
    Alert.alert(
      tx('Kalıcı Sil', 'Delete Permanently'),
      tx('Bu not çöp kutusundan kalıcı olarak silinecek. Emin misiniz?', 'This note will be permanently deleted from trash. Are you sure?'),
      [
        { text: tx('İptal', 'Cancel'), style: 'cancel' },
        {
          text: tx('Sil', 'Delete'),
          style: 'destructive',
          onPress: async () => {
            const currentTrash = await loadTrash();
            const updatedTrash = currentTrash.filter((item) => item.id !== trashId);
            setTrashNotes(updatedTrash);
            await saveTrash(updatedTrash);
            showSnackbar({ message: tx('Çöp kutusundan silindi.', 'Deleted from trash.') });
          },
        },
      ]
    );
  }, [showSnackbar, tx]);

  const handleClearTrash = useCallback(() => {
    if (trashNotes.length === 0) {
      showSnackbar({ message: tx('Çöp kutusu zaten boş.', 'Trash is already empty.') });
      return;
    }
    Alert.alert(
      tx('Çöp Kutusunu Boşalt', 'Empty Trash'),
      tx(`Çöp kutusundaki ${trashNotes.length} not kalıcı olarak silinecek. Emin misiniz?`, `${trashNotes.length} notes in trash will be permanently deleted. Are you sure?`),
      [
        { text: tx('İptal', 'Cancel'), style: 'cancel' },
        {
          text: tx('Toplu Sil', 'Clear All'),
          style: 'destructive',
          onPress: async () => {
            // Re-read the trash and remove only what was shown: a note trashed meanwhile (e.g. on
            // another device) is not deleted without the user ever seeing it.
            const shownIds = new Set(trashNotes.map((item) => item.id));
            try {
              const fresh = await loadTrash();
              const remaining = fresh.filter((item) => !shownIds.has(item.id));
              await saveTrash(remaining);
              setTrashNotes(remaining);
              setIsTrashModalVisible(false);
              showSnackbar({
                message: remaining.length
                  ? tx(`Çöp kutusu boşaltıldı; bu arada eklenen ${remaining.length} not korundu.`, `Trash cleared; ${remaining.length} newly trashed notes were kept.`)
                  : tx('Çöp kutusu boşaltıldı.', 'Trash cleared.'),
              });
            } catch (error) {
              console.error('Çöp kutusu boşaltılamadı:', error);
              showSnackbar({ message: tx('Çöp kutusu boşaltılamadı.', 'Could not clear the trash.'), tone: 'error' });
            }
          },
        },
      ]
    );
  }, [showSnackbar, trashNotes, tx]);

  const handleOpenNote = useCallback((id: string) => {
    router.push({ pathname: '/note/[id]', params: { id } });
  }, [router]);

  const handleCopyNote = useCallback(async (note: NoteItem) => {
    try {
      await Clipboard.setStringAsync(buildSingleNoteText(note));
      showSnackbar({ message: tx('Not panoya kopyalandı.', 'Note copied to clipboard.'), tone: 'success' });
    } catch {
      showSnackbar({ message: tx('Not kopyalanamadı.', 'Could not copy the note.'), tone: 'error' });
    }
  }, [showSnackbar, tx]);

  const exportAllNotes = useCallback(async (format: 'md' | 'txt') => {
    try {
      const currentNotes = await loadNotes();
      if (!currentNotes.length) {
        showSnackbar({ message: tx('Dışa aktarılacak not yok.', 'There are no notes to export.') });
        return;
      }
      const result = await saveTextFile({
        fileName: getNotesExportFileName(format),
        content: buildNotesExport(currentNotes, format, language),
        mimeType: format === 'md' ? 'text/markdown' : 'text/plain',
      });
      if (result === 'saved') showSnackbar({ message: tx(`${currentNotes.length} not dosyaya kaydedildi.`, `${currentNotes.length} notes saved to a file.`), tone: 'success' });
      else if (result === 'shared') showSnackbar({ message: tx('Dışa aktarma hazır.', 'Export ready.'), tone: 'success' });
    } catch (error) {
      console.error('Notlar dışa aktarılamadı:', error);
      showSnackbar({ message: tx('Notlar dışa aktarılamadı.', 'Could not export notes.'), tone: 'error' });
    }
  }, [language, showSnackbar, tx]);

  const handleExportPress = () => {
    Alert.alert(
      tx('Tüm notları dışa aktar', 'Export all notes'),
      tx(`${notes.length} not tek dosyada kaydedilir.`, `${notes.length} notes are saved in one file.`),
      [
        { text: tx('İptal', 'Cancel'), style: 'cancel' },
        { text: tx('Düz metin (.txt)', 'Plain text (.txt)'), onPress: () => void exportAllNotes('txt') },
        { text: 'Markdown (.md)', onPress: () => void exportAllNotes('md') },
      ],
    );
  };

  const menuItems: NoteMenuItem[] = menuNote ? [
    {
      key: 'pin',
      label: menuNote.isPinned ? tx('Sabitlemeyi kaldır', 'Unpin') : tx('Sabitle', 'Pin'),
      icon: menuNote.isPinned ? 'bookmark' : 'bookmark-outline',
      onPress: () => void handleTogglePinNote(menuNote.id),
    },
    { key: 'copy', label: tx('Kopyala', 'Copy'), icon: 'copy-outline', onPress: () => void handleCopyNote(menuNote) },
    {
      key: 'share',
      label: tx('Paylaş', 'Share'),
      icon: 'share-social-outline',
      onPress: () => void shareText(buildSingleNoteText(menuNote), menuNote.title).catch(() => undefined),
    },
    { key: 'delete', label: tx('Çöp kutusuna taşı', 'Move to trash'), icon: 'trash-outline', destructive: true, onPress: () => void handleDeleteNote(menuNote.id) },
  ] : [];

  const handleRowTogglePin = useCallback((id: string) => {
    void handleTogglePinNote(id);
  }, [handleTogglePinNote]);

  const handleRowLongPress = useCallback((note: NoteItem) => {
    haptic('medium');
    setMenuNote(note);
  }, []);

  const renderNoteItem: ListRenderItem<NoteItem> = useCallback(
    ({ item }) => (
      <NoteRow
        item={item}
        language={language}
        onOpen={handleOpenNote}
        onTogglePin={handleRowTogglePin}
        onLongPress={handleRowLongPress}
      />
    ),
    [handleOpenNote, handleRowLongPress, handleRowTogglePin, language]
  );

  const keyExtractor = useCallback((item: NoteItem) => item.id, []);
  const pinnedCount = notes.filter((note) => note.isPinned).length;

  const listHeader = (
    <View>
      <View style={styles.headerOffset}>
        <AppHeader title={tx('Not Defteri', 'Notes')} icon="reader-outline" subtitle={tx('Düşüncelerini düzenli tut, hızlıca geri dön.', 'Keep your thoughts organized and return quickly.')} />
      </View>

      <View style={styles.topActionRow}>
        <AppButton
          title={tx('Yeni Not', 'New Note')}
          onPress={() => router.push({ pathname: '/note/[id]', params: { id: 'new' } })}
          leftIcon={<Ionicons name="add-circle-outline" size={22} color={uiColors.textPrimary} />}
          style={styles.addNewNoteButton}
        />
        <AppIconButton
          variant="surface"
          onPress={handleExportPress}
          accessibilityLabel={tx('Tüm notları dışa aktar', 'Export all notes')}
          icon={<Ionicons name="download-outline" size={21} color={uiColors.textPrimary} />}
        />
        <View>
          <AppIconButton
            variant="surface"
            onPress={() => setIsTrashModalVisible(true)}
            accessibilityLabel={tx(`Çöp kutusu, ${trashNotes.length} not`, `Trash, ${trashNotes.length} notes`)}
            icon={<Ionicons name="trash-outline" size={21} color={uiColors.textPrimary} />}
          />
          {trashNotes.length ? (
            <View style={styles.countBadge} pointerEvents="none">
              <Text style={styles.countBadgeText}>{trashNotes.length > 99 ? '99+' : trashNotes.length}</Text>
            </View>
          ) : null}
        </View>
      </View>

      {draft ? (
        <TouchableOpacity
          style={styles.draftBanner}
          onPress={() => router.push({ pathname: '/note/[id]', params: { id: 'new' } })}
          accessibilityRole="button"
          accessibilityLabel={tx('Kaydedilmemiş taslağa devam et', 'Continue unsaved draft')}
        >
          <Ionicons name="create-outline" size={18} color="#F7C77A" />
          <View style={styles.flex}>
            <Text style={styles.draftTitle}>{tx('Kaydedilmemiş taslak', 'Unsaved draft')}</Text>
            <Text style={styles.draftText} numberOfLines={1}>{draft.title.trim() || toPlainPreview(draft.content).split('\n')[0]}</Text>
          </View>
          <Text style={styles.draftAction}>{tx('Devam et', 'Continue')}</Text>
        </TouchableOpacity>
      ) : null}

      <AppInput
        style={styles.searchInput}
        placeholder={tx('Notlarda ara...', 'Search notes...')}
        value={searchQuery}
        onChangeText={setSearchQuery}
        returnKeyType="search"
        clearButtonMode="while-editing"
      />

      <View style={styles.sortRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.sortChips}>
          {NOTE_SORT_OPTIONS.map((option) => (
            <TouchableOpacity
              key={option.id}
              style={[styles.sortChip, sortMode === option.id ? styles.sortChipActive : null]}
              onPress={() => changeSortMode(option.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: sortMode === option.id }}
            >
              <Text style={[styles.sortChipText, sortMode === option.id ? styles.sortChipTextActive : null]}>
                {language === 'en' ? option.en : option.tr}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        <Text style={styles.countText}>
          {searchQueryNormalized ? `${sortedNotes.length}/${notes.length}` : `${notes.length}`} {tx('not', 'notes')}{pinnedCount ? ` · ${pinnedCount} ${tx('sabit', 'pinned')}` : ''}
        </Text>
      </View>
    </View>
  );

  return (
    <AppScreen>
      <FlatList
        data={sortedNotes}
        renderItem={renderNoteItem}
        keyExtractor={keyExtractor}
        ListHeaderComponent={listHeader}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        windowSize={11}
        updateCellsBatchingPeriod={50}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View style={styles.emptyListContainer}>
            <Ionicons name="document-text-outline" size={44} color={uiColors.textMuted} />
            <Text style={styles.emptyListTitle}>
              {searchQueryNormalized ? tx('Sonuç bulunamadı', 'No results found') : tx('Henüz not yok', 'No notes yet')}
            </Text>
            <Text style={styles.emptyListText}>
              {searchQueryNormalized
                ? tx('Aramana uygun not bulunamadı.', 'No notes match your search.')
                : tx('İlk notunu ekle. "- [ ] " ile başlayan satırlar işaretlenebilir listeye dönüşür.', 'Add your first note. Lines starting with "- [ ] " become a tickable checklist.')}
            </Text>
          </View>
        }
        contentContainerStyle={styles.listContentContainer}
        keyboardShouldPersistTaps="handled"
      />

      <NoteActionsMenu
        visible={menuNote !== null}
        onClose={() => setMenuNote(null)}
        items={menuItems}
        title={menuNote ? getNoteDisplayTitle(menuNote, language) : undefined}
        placement="sheet"
      />

      <Modal
        animationType="slide"
        transparent
        visible={isTrashModalVisible}
        onRequestClose={() => setIsTrashModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <View style={styles.flex}>
                <Text style={styles.modalTitle}>{tx('Çöp Kutusu', 'Trash')}</Text>
                <Text style={styles.modalSubtitle}>{tx('Notlar 30 gün sonra kalıcı olarak silinir.', 'Notes are deleted permanently after 30 days.')}</Text>
              </View>
              <AppIconButton
                onPress={() => setIsTrashModalVisible(false)}
                accessibilityLabel={tx('Kapat', 'Close')}
                icon={<Ionicons name="close" size={24} color={uiColors.textSecondary} />}
              />
            </View>
            <FlatList
              data={trashNotes}
              keyExtractor={(item) => item.id}
              ListEmptyComponent={<Text style={styles.emptyTrashText}>{tx('Çöp kutusu boş.', 'Trash is empty.')}</Text>}
              renderItem={({ item }) => {
                const daysLeft = Math.max(0, Math.ceil((item.deletedAt + NOTES_TRASH_RETENTION_MS - Date.now()) / 86_400_000));
                return (
                  <View style={styles.trashRow}>
                    <View style={styles.trashTextWrap}>
                      <Text style={styles.trashTitle} numberOfLines={1}>{getNoteDisplayTitle(item.note, language)}</Text>
                      {item.note.content ? (
                        <Text style={styles.trashPreview} numberOfLines={2}>{toPlainPreview(item.note.content)}</Text>
                      ) : null}
                      <Text style={styles.trashMeta}>
                        {tx('Silinme', 'Deleted')}: {formatNoteDate(item.deletedAt, language)} · {tx(`${daysLeft} gün kaldı`, `${daysLeft} days left`)}
                      </Text>
                    </View>
                    <AppIconButton
                      onPress={() => void handleRestoreFromTrash(item.id)}
                      accessibilityLabel={tx('Notu geri yükle', 'Restore note')}
                      icon={<Ionicons name="arrow-undo-outline" size={20} color={uiColors.success} />}
                    />
                    <AppIconButton
                      onPress={() => handlePermanentDeleteFromTrash(item.id)}
                      accessibilityLabel={tx('Kalıcı olarak sil', 'Delete permanently')}
                      icon={<Ionicons name="trash-outline" size={20} color={uiColors.danger} />}
                    />
                  </View>
                );
              }}
            />
            {trashNotes.length ? (
              <AppButton
                title={tx('Çöp Kutusunu Boşalt', 'Empty Trash')}
                variant="secondary"
                onPress={handleClearTrash}
                style={styles.clearTrashButton}
                leftIcon={<Ionicons name="trash-outline" size={16} color={uiColors.danger} />}
              />
            ) : null}
          </View>
        </View>
      </Modal>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerOffset: {
    marginTop: 8,
  },
  topActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  addNewNoteButton: {
    flex: 1,
  },
  countBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: uiColors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadgeText: {
    color: uiColors.onPrimary,
    fontSize: 10,
    fontFamily: uiFonts.extrabold,
  },
  draftBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    marginBottom: 12,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: '#323849',
    backgroundColor: uiColors.surface,
  },
  draftTitle: {
    color: uiColors.textPrimary,
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  draftText: {
    color: uiColors.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  draftAction: {
    color: '#F7C77A',
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  searchInput: {
    marginBottom: 10,
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  sortChips: {
    gap: 6,
    paddingRight: 6,
  },
  sortChip: {
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#323849',
    backgroundColor: uiColors.surfaceSecondary,
    paddingHorizontal: 12,
  },
  sortChipActive: {
    borderColor: 'rgba(242, 169, 59, 0.45)',
    backgroundColor: uiColors.primarySoft,
  },
  sortChipText: {
    color: '#C5C8D3',
    fontSize: 12,
    fontFamily: uiFonts.semibold,
  },
  sortChipTextActive: {
    color: '#FBE3BC',
    fontFamily: uiFonts.bold,
  },
  countText: {
    marginLeft: 'auto',
    color: uiColors.textMuted,
    fontSize: 12,
  },
  listContentContainer: {
    paddingBottom: 24,
  },
  noteCard: {
    flexDirection: 'row',
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.lg,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: uiColors.border,
    overflow: 'hidden',
  },
  noteCardPinned: {
    borderColor: 'rgba(255, 214, 107, 0.35)',
  },
  colorStripe: {
    width: 4,
  },
  noteCardBody: {
    flex: 1,
    paddingVertical: 12,
    paddingLeft: 14,
    paddingRight: 8,
  },
  noteCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  noteTitle: {
    flex: 1,
    color: uiColors.textPrimary,
    fontSize: 17,
    fontFamily: uiFonts.bold,
    lineHeight: 23,
  },
  pinButton: {
    width: 32,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notePreview: {
    color: uiColors.textSecondary,
    fontSize: 15,
    lineHeight: 21,
    marginTop: 2,
    paddingRight: 6,
  },
  noteFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  noteDate: {
    color: uiColors.textMuted,
    fontSize: 12,
  },
  taskChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    backgroundColor: uiColors.surfaceSecondary,
  },
  taskChipDone: {
    backgroundColor: '#1C3A2A',
  },
  taskChipText: {
    color: '#C5C8D3',
    fontSize: 11,
    fontFamily: uiFonts.bold,
  },
  taskChipTextDone: {
    color: uiColors.success,
  },
  emptyListContainer: {
    marginTop: 50,
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  emptyListTitle: {
    marginTop: 12,
    color: uiColors.textPrimary,
    fontSize: 18,
    fontFamily: uiFonts.semibold,
    marginBottom: 6,
  },
  emptyListText: {
    textAlign: 'center',
    color: uiColors.textMuted,
    fontSize: 14,
    lineHeight: 20,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.xl,
    borderWidth: 1,
    borderColor: uiColors.border,
    padding: 12,
    maxHeight: '80%',
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  modalTitle: {
    color: uiColors.textPrimary,
    fontSize: 18,
    fontFamily: uiFonts.bold,
  },
  modalSubtitle: {
    color: uiColors.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  emptyTrashText: {
    color: uiColors.textSecondary,
    textAlign: 'center',
    marginTop: 14,
    marginBottom: 10,
  },
  trashRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: uiColors.surfaceSecondary,
    borderRadius: uiRadius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
  },
  trashTextWrap: {
    flex: 1,
    marginRight: 6,
  },
  trashTitle: {
    color: uiColors.textPrimary,
    fontSize: 14,
    fontFamily: uiFonts.semibold,
  },
  trashMeta: {
    color: uiColors.textSecondary,
    fontSize: 11,
    marginTop: 3,
  },
  trashPreview: {
    color: uiColors.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  clearTrashButton: {
    marginTop: 4,
  },
});
