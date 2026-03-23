import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Alert,
    FlatList,
    ListRenderItem,
    Modal,
    StyleSheet,
    Text,
    TouchableOpacity,
    View
} from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { uiColors, uiRadius } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import {
    type DeletedNoteItem,
    NOTES_TRASH_RETENTION_MS,
    type NoteItem,
    loadNotes,
    loadTrash,
    normalizeNote,
    purgeExpiredTrash,
    saveNotes,
    saveTrash,
} from '@/utils/notesStorage';
import { getStorageItem, removeStorageItem } from '@/utils/storage';

const formatDateTime = (timestamp?: number) => {
  if (!timestamp) return 'Oluşturulma tarihi bilinmiyor';
  return new Date(timestamp).toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

interface NoteRowProps {
  item: NoteItem;
  onOpen: (id: string) => void;
  onTogglePin: (id: string) => void;
  onDelete: (id: string) => void;
}

const NoteRow = React.memo(function NoteRow({ item, onOpen, onTogglePin, onDelete }: NoteRowProps) {
  const { tx } = useLanguage();
  return (
    <TouchableOpacity style={styles.noteItemContainer} onPress={() => onOpen(item.id)} activeOpacity={0.9}>
      <View style={styles.noteTouchableContent}>
        <View style={styles.noteTopMetaRow}>
          <Text style={styles.noteDateText}>{formatDateTime(item.createdAt)}</Text>
          {item.isPinned ? (
            <View style={styles.pinBadge}>
              <Ionicons name="bookmark" size={12} color="#66B1FF" />
              <Text style={styles.pinBadgeText}>{tx('Sabit', 'Pinned')}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.noteContentWrapper}>
          <View style={styles.noteTextContainer}>
            {item.title ? (
              <Text style={styles.noteTitleOnList} numberOfLines={1} ellipsizeMode="tail">
                {item.title}
              </Text>
            ) : null}
            <Text style={styles.noteContent} numberOfLines={item.title ? 2 : 3} ellipsizeMode="tail">
              {item.content}
            </Text>
          </View>
        </View>
      </View>
      <View style={styles.noteActions}>
        <Ionicons name="chevron-forward" size={18} color="#5A5A5F" style={styles.noteChevronIcon} />
        <AppIconButton
          onPress={() => onTogglePin(item.id)}
          style={styles.actionButton}
          icon={(
            <Ionicons
              name={item.isPinned ? "bookmark" : "bookmark-outline"}
              size={22}
              color={item.isPinned ? "#007AFF" : "#A0A0A0"}
            />
          )}
        />
        <AppIconButton
          onPress={() => onDelete(item.id)}
          style={styles.actionButton}
          icon={<Ionicons name="trash-outline" size={22} color="#ff3b30" />}
        />
      </View>
    </TouchableOpacity>
  );
});

export default function NotDefteriScreen() {
  const { tx } = useLanguage();
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [trashNotes, setTrashNotes] = useState<DeletedNoteItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isTrashModalVisible, setIsTrashModalVisible] = useState(false);
  const [status, setStatus] = useState('Not Defteri 1.0');
  const router = useRouter();

  const loadAllNotesState = useCallback(async () => {
    try {
      const loadedNotes = await loadNotes();
      setNotes(loadedNotes);
      const loadedTrash = await loadTrash();
      const cleanedTrash = await purgeExpiredTrash(loadedTrash);
      setTrashNotes(cleanedTrash);
    } catch (e) {
      console.error('Notlar yüklenirken hata oluştu', e);
      setStatus(tx('Notlar yüklenemedi.', 'Notes could not be loaded.'));
    }
  }, [tx]);

  useEffect(() => {
    loadAllNotesState();
  }, [loadAllNotesState]);

  useFocusEffect(
    useCallback(() => {
      loadAllNotesState();
      const checkSavedFlag = async () => {
        const lastSavedTick = await getStorageItem('@NotDefteri:lastSavedTick');
        if (lastSavedTick) {
          setStatus(tx('Kaydedildi ✓', 'Saved ✓'));
          setTimeout(() => setStatus(tx('Hazır', 'Ready')), 1800);
          await removeStorageItem('@NotDefteri:lastSavedTick');
        }
      };
      checkSavedFlag();
    }, [loadAllNotesState, tx])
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
    return [...filtered].sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return b.createdAt - a.createdAt;
    });
  }, [notes, searchQueryNormalized]);

  const saveNotesToStorage = useCallback(async (updatedNotes: NoteItem[]) => {
    try {
      await saveNotes(updatedNotes);
    } catch (e) {
      console.error('Notlar kaydedilirken hata oluştu', e);
      setStatus(tx('Notlar kaydedilemedi!', 'Notes could not be saved!'));
    }
  }, [tx]);

  const handleDeleteNote = useCallback(async (idToDelete: string) => {
    const noteToDelete = notes.find((note) => note.id === idToDelete);
    if (!noteToDelete) return;
    const updatedNotes = notes.filter((note) => note.id !== idToDelete);
    const now = Date.now();
    const cleanedTrash = trashNotes.filter((item) => item.deletedAt + NOTES_TRASH_RETENTION_MS > now);
    const updatedTrash: DeletedNoteItem[] = [
      { id: `trash-${noteToDelete.id}-${now}`, note: normalizeNote(noteToDelete), deletedAt: now },
      ...cleanedTrash,
    ];
    setNotes(updatedNotes);
    setTrashNotes(updatedTrash);
    await saveNotesToStorage(updatedNotes);
    await saveTrash(updatedTrash);
    setStatus(tx('Not çöp kutusuna taşındı ✓', 'Note moved to trash ✓'));
    setTimeout(() => setStatus(tx('Hazır', 'Ready')), 3000);
  }, [notes, saveNotesToStorage, trashNotes, tx]);

  const handleTogglePinNote = useCallback((idToPin: string) => {
    setNotes((prevNotes) => {
      const updatedNotes = prevNotes.map(note =>
        note.id === idToPin ? { ...note, isPinned: !note.isPinned } : note
      );
      saveNotesToStorage(updatedNotes);
      const noteToUpdate = updatedNotes.find(n => n.id === idToPin);
      if (noteToUpdate) {
        setStatus(noteToUpdate.isPinned ? tx('Not sabitlendi ✓', 'Note pinned ✓') : tx('Not sabitlemesi kaldırıldı ✓', 'Note unpinned ✓'));
        setTimeout(() => setStatus(tx('Hazır', 'Ready')), 3000);
      }
      return updatedNotes;
    });
  }, [saveNotesToStorage, tx]);

  const handleRestoreFromTrash = useCallback(async (trashId: string) => {
    const trashItem = trashNotes.find((item) => item.id === trashId);
    if (!trashItem) return;
    const restoredNote = normalizeNote({
      ...trashItem.note,
      id: notes.some((note) => note.id === trashItem.note.id) ? `${Date.now()}` : trashItem.note.id,
      isPinned: false,
    });
    const updatedNotes = [restoredNote, ...notes];
    const updatedTrash = trashNotes.filter((item) => item.id !== trashId);
    setNotes(updatedNotes);
    setTrashNotes(updatedTrash);
    await saveNotes(updatedNotes);
    await saveTrash(updatedTrash);
    setStatus(tx('Not geri yüklendi ✓', 'Note restored ✓'));
    setTimeout(() => setStatus(tx('Hazır', 'Ready')), 3000);
  }, [notes, trashNotes, tx]);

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
            const updatedTrash = trashNotes.filter((item) => item.id !== trashId);
            setTrashNotes(updatedTrash);
            await saveTrash(updatedTrash);
            setStatus(tx('Çöp kutusundan silindi ✓', 'Deleted from trash ✓'));
            setTimeout(() => setStatus(tx('Hazır', 'Ready')), 3000);
          },
        },
      ]
    );
  }, [trashNotes, tx]);

  const handleClearTrash = useCallback(() => {
    if (trashNotes.length === 0) {
      setStatus(tx('Çöp kutusu zaten boş', 'Trash is already empty'));
      setTimeout(() => setStatus(tx('Hazır', 'Ready')), 3000);
      return;
    }
    Alert.alert(
      tx('Çöp Kutusunu Boşalt', 'Empty Trash'),
      tx('Çöp kutusundaki tüm notlar kalıcı olarak silinecek. Emin misiniz?', 'All notes in trash will be permanently deleted. Are you sure?'),
      [
        { text: tx('İptal', 'Cancel'), style: 'cancel' },
        {
          text: tx('Toplu Sil', 'Clear All'),
          style: 'destructive',
          onPress: async () => {
            setTrashNotes([]);
            await saveTrash([]);
            setIsTrashModalVisible(false);
            setStatus(tx('Çöp kutusu boşaltıldı ✓', 'Trash cleared ✓'));
            setTimeout(() => setStatus(tx('Hazır', 'Ready')), 3000);
          },
        },
      ]
    );
  }, [trashNotes, tx]);

  const handleOpenNote = useCallback((id: string) => {
    router.push({ pathname: "/note/[id]", params: { id } });
  }, [router]);

  const renderNoteItem: ListRenderItem<NoteItem> = useCallback(
    ({ item }) => (
      <NoteRow item={item} onOpen={handleOpenNote} onTogglePin={handleTogglePinNote} onDelete={handleDeleteNote} />
    ),
    [handleDeleteNote, handleOpenNote, handleTogglePinNote]
  );

  const keyExtractor = useCallback((item: NoteItem) => item.id, []);

  return (
    <AppScreen>
      <View style={styles.inner}>
        <View style={styles.headerOffset}>
          <AppHeader title={tx('Not Defteri', 'Notes')} icon="reader-outline" subtitle={tx('Düşüncelerini düzenli tut, hızlıca geri dön.', 'Keep your thoughts organized and return quickly.')} />
        </View>

        <AppButton
          title="Yeni Not Ekle"
          onPress={() => router.push({ pathname: "/note/[id]", params: { id: "new" } })}
          leftIcon={<Ionicons name="add-circle-outline" size={22} color={uiColors.textPrimary} />}
          style={styles.addNewNoteButton}
        />
        <View style={styles.topActionRow}>
          <AppInput
            style={styles.searchInput}
            placeholder={tx('Notlarda ara...', 'Search notes...')}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          <AppButton
            title={`Çöp Kutusu (${trashNotes.length})`}
            variant="secondary"
            style={styles.trashButton}
            onPress={() => setIsTrashModalVisible(true)}
          />
        </View>

        <FlatList
          data={sortedNotes}
          renderItem={renderNoteItem}
          keyExtractor={keyExtractor}
          removeClippedSubviews
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          windowSize={11}
          updateCellsBatchingPeriod={50}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.emptyListContainer}>
              <Ionicons name="document-text-outline" size={44} color="#5F5F66" />
              <Text style={styles.emptyListTitle}>
                {searchQueryNormalized ? tx('Sonuç bulunamadı', 'No results found') : tx('Henüz not yok', 'No notes yet')}
              </Text>
              <Text style={styles.emptyListText}>
                {searchQueryNormalized
                  ? tx('Aramana uygun not bulunamadı.', 'No notes match your search.')
                  : tx('İlk notunu ekleyip burada görmeye başla.', 'Add your first note and it will appear here.')}
              </Text>
            </View>
          }
          contentContainerStyle={styles.listContentContainer}
          keyboardShouldPersistTaps="handled"
        />

        <Text style={styles.statusText}>{status}</Text>
      </View>
      <Modal
        animationType="slide"
        transparent
        visible={isTrashModalVisible}
        onRequestClose={() => setIsTrashModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>{tx('Çöp Kutusu (30 gün)', 'Trash (30 days)')}</Text>
              <View style={styles.modalHeaderActions}>
                <TouchableOpacity onPress={handleClearTrash} style={styles.clearTrashButton}>
                  <Ionicons name="trash-outline" size={14} color="#FF8A8A" />
                  <Text style={styles.clearTrashButtonText}>{tx('Toplu Sil', 'Clear All')}</Text>
                </TouchableOpacity>
                <AppIconButton
                  onPress={() => setIsTrashModalVisible(false)}
                  icon={<Ionicons name="close-circle" size={24} color="#9A9AA0" />}
                />
              </View>
            </View>
            <FlatList
              data={trashNotes}
              keyExtractor={(item) => item.id}
              ListEmptyComponent={<Text style={styles.emptyTrashText}>{tx('Çöp kutusu boş.', 'Trash is empty.')}</Text>}
              renderItem={({ item }) => (
                <View style={styles.trashRow}>
                  <View style={styles.trashTextWrap}>
                    <Text style={styles.trashTitle} numberOfLines={1}>{item.note.title || 'Başlıksız Not'}</Text>
                    {item.note.content ? (
                      <Text style={styles.trashPreview} numberOfLines={2}>{item.note.content}</Text>
                    ) : null}
                    <Text style={styles.trashMeta}>Silinme: {formatDateTime(item.deletedAt)}</Text>
                  </View>
                  <AppIconButton
                    onPress={() => handleRestoreFromTrash(item.id)}
                    icon={<Ionicons name="arrow-undo-outline" size={20} color="#4CAF50" />}
                  />
                  <AppIconButton
                    onPress={() => handlePermanentDeleteFromTrash(item.id)}
                    icon={<Ionicons name="trash-outline" size={20} color="#ff3b30" />}
                  />
                </View>
              )}
            />
          </View>
        </View>
      </Modal>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  inner: {
    flex: 1,
  },
  headerOffset: {
    marginTop: 8,
  },
  addNewNoteButton: {
    marginBottom: 12,
  },
  topActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    marginRight: 8,
  },
  trashButton: {
    minWidth: 138,
  },
  listContentContainer: {
    paddingBottom: 20,
  },
  noteItemContainer: {
    backgroundColor: uiColors.surface,
    padding: 14,
    borderRadius: uiRadius.lg,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: uiColors.border,
  },
  noteTouchableContent: {
    flex: 1,
    marginRight: 10,
  },
  noteTopMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  pinBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#142941',
    borderRadius: 20,
    paddingVertical: 4,
    paddingHorizontal: 9,
    gap: 4,
  },
  pinBadgeText: {
    color: '#6CB5FF',
    fontSize: 11,
    fontWeight: '600',
  },
  noteContentWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  noteTextContainer: {
    flex: 1,
  },
  noteTitleOnList: {
    color: uiColors.textPrimary,
    fontSize: 17,
    fontWeight: 'bold',
    marginBottom: 2,
    lineHeight: 23,
  },
  noteContent: {
    color: uiColors.textPrimary,
    fontSize: 16,
    lineHeight: 22,
  },
  noteChevronIcon: {
    marginLeft: 4,
    marginRight: 2,
  },
  noteDateText: {
    color: uiColors.textSecondary,
    fontSize: 11,
  },
  noteActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionButton: {
    marginLeft: 8,
  },
  emptyListContainer: {
    marginTop: 70,
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  emptyListTitle: {
    marginTop: 12,
    color: uiColors.textPrimary,
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 6,
  },
  emptyListText: {
    textAlign: 'center',
    color: '#888A90',
    fontSize: 14,
    lineHeight: 20,
  },
  statusText: {
    textAlign: 'center',
    color: uiColors.textMuted,
    marginTop: 10,
    fontSize: 12,
    height: 20,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#1C1C1E',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#33343A',
    padding: 12,
    maxHeight: '75%',
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  modalHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  clearTrashButton: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#4E3131',
    backgroundColor: '#2A2020',
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 8,
    marginRight: 8,
  },
  clearTrashButtonText: {
    color: '#FF8A8A',
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 4,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
  emptyTrashText: {
    color: '#9A9AA0',
    textAlign: 'center',
    marginTop: 14,
    marginBottom: 10,
  },
  trashRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2B2B30',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
  },
  trashTextWrap: {
    flex: 1,
    marginRight: 6,
  },
  trashTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  trashMeta: {
    color: '#9A9AA0',
    fontSize: 11,
    marginTop: 2,
  },
  trashPreview: {
    color: '#D1D1D6',
    fontSize: 12,
    marginTop: 2,
  },
});
