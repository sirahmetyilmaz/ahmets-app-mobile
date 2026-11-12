import { Ionicons } from '@expo/vector-icons';
import { useHeaderHeight } from '@react-navigation/elements';
import * as Clipboard from 'expo-clipboard';
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { NoteActionsMenu, type NoteMenuItem } from '@/components/screens/notes/NoteActionsMenu';
import { NoteMarkdownView } from '@/components/screens/notes/NoteMarkdownView';
import {
  continueListOnEnter,
  getTaskStats,
  toggleLineFormat,
  toggleTaskLine,
  wrapSelection,
  type EditResult,
  type LineFormat,
} from '@/components/screens/notes/noteMarkdown';
import {
  NOTE_COLORS,
  buildSingleNoteText,
  clearNewNoteDraft,
  formatNoteDate,
  formatRelativeTime,
  getNoteColorHex,
  loadNewNoteDraft,
  saveNewNoteDraft,
} from '@/components/screens/notes/noteUtils';
import { shareText } from '@/components/screens/notes/saveTextFile';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { haptic } from '@/utils/haptics';
import {
  NOTES_ARRAY_KEY,
  NOTES_TRASH_RETENTION_MS,
  loadNotes,
  loadTrash,
  normalizeNote,
  notifyNotesChanged,
  purgeExpiredTrash,
  restoreNoteFromTrash,
  saveNotes,
  saveTrash,
  type DeletedNoteItem,
  type NoteItem,
} from '@/utils/notesStorage';

const CREATE_MODE_ID_IDENTIFIER = 'new';
const AUTOSAVE_DELAY_MS = 900;

type EditorFields = { title: string; content: string; isPinned: boolean; color?: string };
type SaveState = 'saved' | 'dirty' | 'saving' | 'draft';

const sameFields = (left: EditorFields, right: EditorFields) =>
  left.title.trim() === right.title.trim() &&
  left.content.trim() === right.content.trim() &&
  left.isPinned === right.isPinned &&
  (left.color || undefined) === (right.color || undefined);

const fieldsOf = (note: NoteItem | null): EditorFields => ({
  title: note?.title || '',
  content: note?.content || '',
  isPinned: Boolean(note?.isPinned),
  color: getNoteColorHex(note?.color) ? note?.color : undefined,
});

/** First index where two strings differ (used to detect a single inserted newline). */
const firstDiffIndex = (left: string, right: string) => {
  const max = Math.min(left.length, right.length);
  for (let index = 0; index < max; index += 1) {
    if (left[index] !== right[index]) return index;
  }
  return max;
};

export default function NoteDetailScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const headerHeight = useHeaderHeight();
  const { tx, translateText, language } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const { id: routeIdFromParams } = useLocalSearchParams<{ id?: string }>();
  const isCreateMode = routeIdFromParams === CREATE_MODE_ID_IDENTIFIER;
  const noteIdToLoad = isCreateMode ? undefined : routeIdFromParams;

  const [note, setNote] = useState<NoteItem | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [isPinned, setIsPinned] = useState(false);
  const [color, setColor] = useState<string | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'edit' | 'view'>('edit');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [menuVisible, setMenuVisible] = useState(false);
  const [colorMenuVisible, setColorMenuVisible] = useState(false);
  const [forcedSelection, setForcedSelection] = useState<{ start: number; end: number } | undefined>(undefined);

  const contentInputRef = useRef<TextInput>(null);
  const noteRef = useRef<NoteItem | null>(null);
  const savedFieldsRef = useRef<EditorFields>({ title: '', content: '', isPinned: false });
  const latestFieldsRef = useRef<EditorFields>({ title: '', content: '', isPinned: false });
  const selectionRef = useRef({ start: 0, end: 0 });
  const saveChainRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedRef = useRef(false);
  // Set once the note was moved to trash / the draft discarded, so leaving never saves it back.
  const isDeletedRef = useRef(false);
  const txRef = useRef(tx);
  txRef.current = tx;
  const showSnackbarRef = useRef(showSnackbar);
  showSnackbarRef.current = showSnackbar;
  // The one-time load must never re-run (it would replace what is being typed).
  const routerRef = useRef(router);
  routerRef.current = router;

  latestFieldsRef.current = { title, content, isPinned, color };

  const applyFields = useCallback((fields: EditorFields) => {
    setTitle(fields.title);
    setContent(fields.content);
    setIsPinned(fields.isPinned);
    setColor(fields.color);
  }, []);

  // ---------------------------------------------------------------- load
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (loadedRef.current) return;
      if (isCreateMode) {
        const draft = await loadNewNoteDraft();
        if (cancelled) return;
        if (draft) {
          applyFields({ title: draft.title, content: draft.content, isPinned: draft.isPinned, color: draft.color });
          showSnackbarRef.current({
            message: txRef.current('Kaydedilmemiş taslağın geri getirildi.', 'Your unsaved draft was restored.'),
            action: {
              label: txRef.current('Temizle', 'Clear'),
              onAction: () => {
                applyFields({ title: '', content: '', isPinned: false });
                void clearNewNoteDraft();
              },
            },
          });
        }
        setSaveState('draft');
        loadedRef.current = true;
        setIsLoading(false);
        setTimeout(() => contentInputRef.current?.focus(), 250);
        return;
      }
      if (!noteIdToLoad) {
        Alert.alert(txRef.current('Hata', 'Error'), txRef.current('Geçersiz not ID.', 'Invalid note ID.'));
        routerRef.current.back();
        return;
      }
      try {
        const allNotes = await loadNotes();
        if (cancelled) return;
        const currentNote = allNotes.find((item) => item.id === noteIdToLoad);
        if (!currentNote) {
          Alert.alert(txRef.current('Hata', 'Error'), txRef.current('Not bulunamadı (silinmiş olabilir).', 'The note was not found (it may have been deleted).'));
          routerRef.current.back();
          return;
        }
        noteRef.current = currentNote;
        setNote(currentNote);
        const fields = fieldsOf(currentNote);
        savedFieldsRef.current = fields;
        applyFields(fields);
        // Checklists open in the tap-to-toggle view; everything else opens ready to type.
        setViewMode(getTaskStats(currentNote.content).total > 0 ? 'view' : 'edit');
        setSaveState('saved');
        loadedRef.current = true;
      } catch (error) {
        console.error('Not yüklenirken hata:', error);
        Alert.alert(txRef.current('Hata', 'Error'), txRef.current('Not yüklenirken bir sorun oluştu.', 'Something went wrong while loading the note.'));
        routerRef.current.back();
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [applyFields, isCreateMode, noteIdToLoad]);

  // ---------------------------------------------------------------- save
  /** Writes the current fields into the notes list. Serialized through saveChainRef. */
  const persist = useCallback(async (): Promise<boolean> => {
    if (isDeletedRef.current || !loadedRef.current) return true;
    const fields = latestFieldsRef.current;
    const saved = savedFieldsRef.current;
    const current = noteRef.current;
    if (current && sameFields(fields, saved)) {
      setSaveState('saved');
      return true;
    }
    const finalTitle = fields.title.trim();
    const finalContent = fields.content.trim();
    if (!finalTitle && !finalContent) {
      // Never store an empty note; an existing note keeps its last saved text.
      return true;
    }
    try {
      setSaveState('saving');
      const allNotes = await loadNotes();
      const now = Date.now();
      let nextNote: NoteItem;
      let nextNotes: NoteItem[];
      let reinserted = false;
      if (!current) {
        nextNote = normalizeNote({
          id: `${now}`,
          createdAt: now,
          content: finalContent,
          isPinned: fields.isPinned,
          ...(finalTitle ? { title: finalTitle } : {}),
          ...(fields.color ? { color: fields.color } : {}),
        });
        nextNotes = [nextNote, ...allNotes];
      } else {
        const stored = allNotes.find((item) => item.id === current.id);
        const base = stored ?? current;
        const textChanged =
          finalTitle !== saved.title.trim() || finalContent !== saved.content.trim() || (fields.color || undefined) !== (saved.color || undefined);
        const candidate: NoteItem = {
          ...base,
          title: finalTitle || undefined,
          content: finalContent,
          isPinned: fields.isPinned,
          color: fields.color,
          updatedAt: textChanged ? now : base.updatedAt,
        };
        if (!candidate.title) delete candidate.title;
        if (!candidate.color) delete candidate.color;
        if (candidate.updatedAt === undefined) delete candidate.updatedAt;
        nextNote = candidate;
        if (stored) {
          nextNotes = allNotes.map((item) => (item.id === current.id ? nextNote : item));
        } else {
          // Deleted on another device meanwhile: put it back instead of silently dropping the edit.
          nextNotes = [nextNote, ...allNotes];
          reinserted = true;
        }
      }
      await saveNotes(nextNotes);
      if (!current) await clearNewNoteDraft();
      noteRef.current = nextNote;
      setNote(nextNote);
      savedFieldsRef.current = { title: finalTitle, content: finalContent, isPinned: fields.isPinned, color: fields.color };
      setSaveState(sameFields(latestFieldsRef.current, savedFieldsRef.current) ? 'saved' : 'dirty');
      notifyNotesChanged();
      if (reinserted) {
        showSnackbarRef.current({
          message: txRef.current('Bu not başka bir cihazda silinmişti; düzenlemen yeniden kaydedildi.', 'This note was deleted on another device; your edit was saved again.'),
        });
      }
      return true;
    } catch (error) {
      console.error('Not kaydedilirken hata:', error);
      setSaveState('dirty');
      showSnackbarRef.current({ message: txRef.current('Not kaydedilemedi.', 'The note could not be saved.'), tone: 'error' });
      return false;
    }
  }, []);

  const queueSave = useCallback(() => {
    saveChainRef.current = saveChainRef.current.then(persist, persist);
    return saveChainRef.current;
  }, [persist]);

  /** Saves now: a real note when one exists, otherwise the device-local new-note draft. */
  const flush = useCallback(async () => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (isDeletedRef.current || !loadedRef.current) return true;
    if (!noteRef.current) {
      // Queued on the same chain as real saves, so a late draft write can never land after the note was created.
      const writeDraft = async () => {
        if (isDeletedRef.current || noteRef.current) return true;
        const fields = latestFieldsRef.current;
        await saveNewNoteDraft({ title: fields.title, content: fields.content, isPinned: fields.isPinned, color: fields.color });
        return true;
      };
      saveChainRef.current = saveChainRef.current.then(writeDraft, writeDraft);
      return saveChainRef.current;
    }
    return queueSave();
  }, [queueSave]);

  // Debounced autosave while typing.
  useEffect(() => {
    if (!loadedRef.current || isDeletedRef.current) return;
    const fields = { title, content, isPinned, color };
    if (noteRef.current) setSaveState(sameFields(fields, savedFieldsRef.current) ? 'saved' : 'dirty');
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      void flush();
    }, AUTOSAVE_DELAY_MS);
  }, [title, content, isPinned, color, flush]);

  useEffect(() => () => {
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
  }, []);

  // App going to the background: save right away (the process may be killed).
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background' || state === 'inactive') void flush();
    });
    return () => subscription.remove();
  }, [flush]);

  // Leaving the screen: create/update the note (a new note becomes a real note here).
  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (event) => {
      if (isDeletedRef.current || !loadedRef.current) return;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      const fields = latestFieldsRef.current;
      const isEmpty = !fields.title.trim() && !fields.content.trim();
      if (!noteRef.current && isEmpty) {
        const clear = async () => {
          await clearNewNoteDraft();
          return true;
        };
        saveChainRef.current = saveChainRef.current.then(clear, clear);
        return;
      }
      if (noteRef.current && sameFields(fields, savedFieldsRef.current)) return;
      if (noteRef.current && isEmpty) {
        showSnackbarRef.current({ message: txRef.current('Boş not kaydedilmedi; önceki hali korundu.', 'An empty note was not saved; the previous version was kept.') });
        return;
      }
      event.preventDefault();
      void queueSave().then((success) => {
        if (success) navigation.dispatch(event.data.action);
      });
    });
    return unsubscribe;
  }, [navigation, queueSave]);

  // Newer data from another device: take it over when there are no local edits.
  useCloudDataReload([NOTES_ARRAY_KEY], () => {
    const current = noteRef.current;
    if (!current || isDeletedRef.current) return;
    if (!sameFields(latestFieldsRef.current, savedFieldsRef.current)) return;
    void loadNotes().then((allNotes) => {
      const stored = allNotes.find((item) => item.id === current.id);
      if (!stored) {
        showSnackbarRef.current({ message: txRef.current('Bu not başka bir cihazda silindi. Düzenlersen yeniden kaydedilir.', 'This note was deleted on another device. Editing it will save it again.') });
        return;
      }
      if (!sameFields(latestFieldsRef.current, savedFieldsRef.current)) return;
      noteRef.current = stored;
      setNote(stored);
      const fields = fieldsOf(stored);
      savedFieldsRef.current = fields;
      applyFields(fields);
    });
  });

  // ---------------------------------------------------------------- actions
  const handleHeaderBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/notdefteri');
  };

  const handleTogglePin = () => {
    haptic('selection');
    setIsPinned((prev) => !prev);
  };

  const handleDelete = () => {
    const fields = latestFieldsRef.current;
    if (!noteRef.current) {
      const discard = () => {
        isDeletedRef.current = true;
        const clear = async () => {
          await clearNewNoteDraft();
          return true;
        };
        saveChainRef.current = saveChainRef.current.then(clear, clear);
        handleHeaderBack();
      };
      if (!fields.title.trim() && !fields.content.trim()) {
        discard();
        return;
      }
      Alert.alert(tx('Taslağı sil', 'Discard draft'), tx('Bu yeni not kaydedilmeden silinecek.', 'This new note will be discarded without saving.'), [
        { text: tx('İptal', 'Cancel'), style: 'cancel' },
        { text: tx('Sil', 'Discard'), style: 'destructive', onPress: discard },
      ]);
      return;
    }
    void (async () => {
      const current = noteRef.current;
      if (!current) return;
      try {
        if (autosaveTimerRef.current) {
          clearTimeout(autosaveTimerRef.current);
          autosaveTimerRef.current = null;
        }
        await saveChainRef.current;
        const [allNotes, loadedTrash] = await Promise.all([loadNotes(), loadTrash()]);
        const now = Date.now();
        const stored = allNotes.find((item) => item.id === current.id) ?? current;
        // The trashed copy carries any unsaved edit, so "Geri al" brings back exactly what was on screen.
        let trashedNote: NoteItem = stored;
        if (!sameFields(fields, savedFieldsRef.current) && (fields.title.trim() || fields.content.trim())) {
          trashedNote = { ...stored, title: fields.title.trim() || undefined, content: fields.content.trim(), isPinned: fields.isPinned, color: fields.color, updatedAt: now };
          if (!trashedNote.title) delete trashedNote.title;
          if (!trashedNote.color) delete trashedNote.color;
        }
        const cleanedTrash = (await purgeExpiredTrash(loadedTrash)).filter((item) => item.deletedAt + NOTES_TRASH_RETENTION_MS > now);
        const trashId = `trash-${current.id}-${now}`;
        const updatedTrash: DeletedNoteItem[] = [{ id: trashId, note: normalizeNote(trashedNote), deletedAt: now }, ...cleanedTrash];
        await saveNotes(allNotes.filter((item) => item.id !== current.id));
        await saveTrash(updatedTrash);
        isDeletedRef.current = true;
        notifyNotesChanged();
        haptic('light');
        showSnackbar({
          message: tx('Not çöp kutusuna taşındı.', 'Note moved to trash.'),
          action: {
            label: tx('Geri al', 'Undo'),
            onAction: () => {
              // Works on storage, so it also works after this screen closed.
              restoreNoteFromTrash(trashId).catch((error) => {
                console.error('Not geri alınamadı:', error);
                showSnackbar({ message: tx('Not geri alınamadı.', 'Could not restore the note.'), tone: 'error' });
              });
            },
          },
        });
        handleHeaderBack();
      } catch (error) {
        console.error('Not silinirken hata:', error);
        Alert.alert(tx('Hata', 'Error'), tx('Not silinirken bir sorun oluştu.', 'Something went wrong while deleting the note.'));
      }
    })();
  };

  const handleShare = async () => {
    const text = buildSingleNoteText({ title, content });
    if (!text) {
      showSnackbar({ message: tx('Paylaşılacak bir şey yok.', 'Nothing to share yet.') });
      return;
    }
    try {
      await shareText(text, title.trim() || undefined);
    } catch (error) {
      console.error('Not paylaşılamadı:', error);
    }
  };

  const handleCopy = async () => {
    const text = buildSingleNoteText({ title, content });
    if (!text) {
      showSnackbar({ message: tx('Kopyalanacak bir şey yok.', 'Nothing to copy yet.') });
      return;
    }
    try {
      await Clipboard.setStringAsync(text);
      showSnackbar({ message: tx('Not panoya kopyalandı.', 'Note copied to clipboard.'), tone: 'success' });
    } catch {
      showSnackbar({ message: tx('Not kopyalanamadı.', 'Could not copy the note.'), tone: 'error' });
    }
  };

  const applyEdit = (result: EditResult) => {
    setContent(result.content);
    selectionRef.current = { start: result.selectionStart, end: result.selectionEnd };
    setForcedSelection({ start: result.selectionStart, end: result.selectionEnd });
  };

  const handleFormat = (format: LineFormat | 'bold') => {
    haptic('selection');
    if (viewMode !== 'edit' && (format === 'task' || format === 'bullet')) {
      // From the preview, add a fresh item at the end instead of reformatting a random line.
      const prefix = format === 'task' ? '- [ ] ' : '- ';
      const separator = content && !content.endsWith('\n') ? '\n' : '';
      const nextContent = `${content}${separator}${prefix}`;
      setViewMode('edit');
      applyEdit({ content: nextContent, selectionStart: nextContent.length, selectionEnd: nextContent.length });
      setTimeout(() => contentInputRef.current?.focus(), 120);
      return;
    }
    const { start, end } = viewMode === 'edit' ? selectionRef.current : { start: content.length, end: content.length };
    if (format === 'bold') applyEdit(wrapSelection(content, start, end, '**'));
    else applyEdit(toggleLineFormat(content, start, end, format));
    if (viewMode !== 'edit') setViewMode('edit');
  };

  const handleContentChange = (next: string) => {
    const previous = content;
    if (forcedSelection) setForcedSelection(undefined);
    // A single newline typed at the end of a list line continues the list (or ends it on an empty item).
    if (next.length === previous.length + 1) {
      const index = firstDiffIndex(previous, next);
      if (next[index] === '\n' && next.slice(index + 1) === previous.slice(index)) {
        const result = continueListOnEnter(previous, index);
        if (result) {
          applyEdit(result);
          return;
        }
      }
    }
    setContent(next);
  };

  const handleToggleTask = (line: number) => {
    haptic('selection');
    setContent((prev) => toggleTaskLine(prev, line));
  };

  const switchToEdit = () => {
    setViewMode('edit');
    setTimeout(() => contentInputRef.current?.focus(), 120);
  };

  // ---------------------------------------------------------------- render
  if (isLoading) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <Stack.Screen options={{ title: tx('Not', 'Note'), headerStyle: { backgroundColor: uiColors.surface }, headerTintColor: uiColors.textPrimary }} />
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={uiColors.primary} />
          <Text style={styles.loadingText}>{tx('Not yükleniyor...', 'Loading note...')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  const colorHex = getNoteColorHex(color);
  const stats = getTaskStats(content);
  const metaParts: string[] = [];
  if (note) {
    metaParts.push(note.updatedAt
      ? `${tx('Düzenlendi', 'Edited')} ${formatRelativeTime(note.updatedAt, language)}`
      : `${tx('Oluşturuldu', 'Created')} ${formatRelativeTime(note.createdAt, language)}`);
  } else {
    metaParts.push(tx('Yeni not', 'New note'));
  }
  if (stats.total) metaParts.push(`☑ ${stats.done}/${stats.total}`);
  metaParts.push(`${content.length} ${translateText('karakter')}`);

  const saveLabel =
    saveState === 'saving' ? tx('Kaydediliyor…', 'Saving…')
      : saveState === 'dirty' ? tx('Değişiklik var', 'Unsaved')
        : saveState === 'draft' ? tx('Taslak', 'Draft')
          : tx('Kaydedildi', 'Saved');

  const menuItems: NoteMenuItem[] = [
    {
      key: 'mode',
      label: viewMode === 'edit' ? tx('Önizleme (işaretlenebilir liste)', 'Preview (tap to tick)') : tx('Düzenle', 'Edit'),
      icon: viewMode === 'edit' ? 'eye-outline' : 'create-outline',
      onPress: () => (viewMode === 'edit' ? setViewMode('view') : switchToEdit()),
    },
    { key: 'color', label: tx('Renk etiketi', 'Colour label'), icon: 'color-palette-outline', onPress: () => setColorMenuVisible(true) },
    { key: 'share', label: tx('Paylaş', 'Share'), icon: 'share-social-outline', onPress: () => void handleShare() },
    { key: 'copy', label: tx('Kopyala', 'Copy'), icon: 'copy-outline', onPress: () => void handleCopy() },
    {
      key: 'delete',
      label: note ? tx('Çöp kutusuna taşı', 'Move to trash') : tx('Taslağı sil', 'Discard draft'),
      icon: 'trash-outline',
      destructive: true,
      onPress: handleDelete,
    },
  ];

  const colorItems: NoteMenuItem[] = [
    { key: 'none', label: tx('Renk yok', 'No colour'), icon: color ? 'ellipse-outline' : 'checkmark-circle', onPress: () => setColor(undefined) },
    ...NOTE_COLORS.map((entry) => ({
      key: entry.id,
      label: language === 'en' ? entry.en : entry.tr,
      icon: (color === entry.id ? 'checkmark-circle' : 'ellipse') as NoteMenuItem['icon'],
      iconColor: entry.hex,
      onPress: () => setColor(entry.id),
    })),
  ];

  const headerTitle = title.trim() || (note ? tx('Not', 'Note') : tx('Yeni not', 'New note'));

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <Stack.Screen
        options={{
          title: headerTitle,
          headerStyle: { backgroundColor: uiColors.surface },
          headerTintColor: uiColors.textPrimary,
          headerTitleStyle: { color: uiColors.textPrimary },
          headerLeft: () => (
            <TouchableOpacity
              onPress={handleHeaderBack}
              style={styles.headerBackButton}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={tx('Geri', 'Back')}
            >
              <Ionicons name="arrow-back" size={24} color={uiColors.textPrimary} />
            </TouchableOpacity>
          ),
          headerRight: () => (
            <View style={styles.headerButtonsContainer}>
              <TouchableOpacity
                onPress={handleTogglePin}
                style={styles.headerButton}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityState={{ selected: isPinned }}
                accessibilityLabel={isPinned ? tx('Sabitlemeyi kaldır', 'Unpin note') : tx('Notu sabitle', 'Pin note')}
              >
                <Ionicons name={isPinned ? 'bookmark' : 'bookmark-outline'} size={23} color={isPinned ? '#FFD66B' : uiColors.textPrimary} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setMenuVisible(true)}
                style={styles.headerButton}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={tx('Diğer işlemler', 'More actions')}
              >
                <Ionicons name="ellipsis-vertical" size={22} color={uiColors.textPrimary} />
              </TouchableOpacity>
            </View>
          ),
        }}
      />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        // Android is edge-to-edge (the window is not resized): the content starts below the header,
        // so the offset is needed there too or the caret ends up behind the keyboard.
        keyboardVerticalOffset={headerHeight}
      >
        <View style={styles.top}>
          <TextInput
            style={styles.titleInput}
            placeholder={tx('Başlık', 'Title')}
            placeholderTextColor={uiColors.textMuted}
            value={title}
            onChangeText={setTitle}
            returnKeyType="next"
            onSubmitEditing={switchToEdit}
            submitBehavior="submit"
            maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
            accessibilityLabel={tx('Not başlığı', 'Note title')}
          />
          <View style={styles.metaRow}>
            <TouchableOpacity
              onPress={() => setColorMenuVisible(true)}
              style={[styles.colorDot, colorHex ? { backgroundColor: colorHex, borderColor: colorHex } : null]}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={tx('Renk etiketi seç', 'Choose colour label')}
            >
              {!colorHex ? <Ionicons name="color-palette-outline" size={13} color={uiColors.textMuted} /> : null}
            </TouchableOpacity>
            <Text style={styles.metaText} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {metaParts.join(' · ')}
            </Text>
            <View style={[styles.savePill, saveState === 'dirty' || saveState === 'saving' ? styles.savePillPending : null]}>
              <Text style={[styles.savePillText, saveState === 'dirty' || saveState === 'saving' ? styles.savePillTextPending : null]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                {saveLabel}
              </Text>
            </View>
          </View>
          {note?.updatedAt ? (
            <Text style={styles.createdText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {tx('Oluşturma', 'Created')}: {formatNoteDate(note.createdAt, language)} · {tx('Son düzenleme', 'Last edit')}: {formatNoteDate(note.updatedAt, language)}
            </Text>
          ) : null}
          <View style={styles.toolbar}>
            <View style={styles.segment}>
              <TouchableOpacity
                style={[styles.segmentButton, viewMode === 'edit' ? styles.segmentButtonActive : null]}
                onPress={switchToEdit}
                accessibilityRole="button"
                accessibilityState={{ selected: viewMode === 'edit' }}
              >
                <Text style={[styles.segmentText, viewMode === 'edit' ? styles.segmentTextActive : null]}>{tx('Yaz', 'Write')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.segmentButton, viewMode === 'view' ? styles.segmentButtonActive : null]}
                onPress={() => setViewMode('view')}
                accessibilityRole="button"
                accessibilityState={{ selected: viewMode === 'view' }}
              >
                <Text style={[styles.segmentText, viewMode === 'view' ? styles.segmentTextActive : null]}>{tx('Önizle', 'Preview')}</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.formatButtons}>
              <TouchableOpacity style={styles.formatButton} onPress={() => handleFormat('task')} accessibilityRole="button" accessibilityLabel={tx('Görev listesi ekle', 'Add checklist item')}>
                <Ionicons name="checkbox-outline" size={19} color={uiColors.textPrimary} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.formatButton} onPress={() => handleFormat('bullet')} accessibilityRole="button" accessibilityLabel={tx('Madde işaretli liste', 'Bulleted list')}>
                <Ionicons name="list-outline" size={20} color={uiColors.textPrimary} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.formatButton} onPress={() => handleFormat('heading')} accessibilityRole="button" accessibilityLabel={tx('Başlık satırı', 'Heading')}>
                <Text style={styles.formatButtonText}>H</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.formatButton} onPress={() => handleFormat('bold')} accessibilityRole="button" accessibilityLabel={tx('Kalın', 'Bold')}>
                <Text style={[styles.formatButtonText, styles.formatButtonBold]}>B</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {viewMode === 'edit' ? (
          <TextInput
            ref={contentInputRef}
            style={styles.contentInput}
            multiline
            scrollEnabled
            value={content}
            onChangeText={handleContentChange}
            onSelectionChange={(event) => {
              selectionRef.current = event.nativeEvent.selection;
              if (forcedSelection) setForcedSelection(undefined);
            }}
            selection={forcedSelection}
            placeholder={tx('Notunu yaz…\n\n"- [ ] " ile işaretlenebilir liste başlat.', 'Write your note…\n\nStart a line with "- [ ] " for a checklist.')}
            placeholderTextColor={uiColors.textMuted}
            textAlignVertical="top"
            selectionColor={uiColors.primary}
            maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
            accessibilityLabel={tx('Not içeriği', 'Note content')}
          />
        ) : (
          <ScrollView style={styles.flex} contentContainerStyle={styles.previewContent} keyboardShouldPersistTaps="handled">
            <Pressable onPress={switchToEdit} accessibilityHint={tx('Düzenlemek için dokun', 'Tap to edit')}>
              <NoteMarkdownView
                content={content}
                onToggleTask={handleToggleTask}
                emptyText={tx('Boş not. Yazmak için dokun.', 'Empty note. Tap to write.')}
                checkboxLabel={(checked) => (checked ? tx('Tamamlandı, geri almak için dokun', 'Done, tap to undo') : tx('Tamamlamak için dokun', 'Tap to complete'))}
              />
              <Text style={styles.previewHint}>{tx('Kutucuklara dokunarak işaretle · metne dokunarak düzenle', 'Tap boxes to tick · tap text to edit')}</Text>
            </Pressable>
          </ScrollView>
        )}
      </KeyboardAvoidingView>

      <NoteActionsMenu visible={menuVisible} onClose={() => setMenuVisible(false)} items={menuItems} />
      <NoteActionsMenu
        visible={colorMenuVisible}
        onClose={() => setColorMenuVisible(false)}
        items={colorItems}
        title={tx('Renk etiketi', 'Colour label')}
        placement="sheet"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: uiColors.background,
  },
  flex: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: uiColors.textPrimary,
    marginTop: 10,
  },
  top: {
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  titleInput: {
    color: uiColors.textPrimary,
    fontSize: 22,
    fontFamily: uiFonts.extrabold,
    paddingVertical: 6,
    paddingHorizontal: 0,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  colorDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: uiColors.border,
    backgroundColor: uiColors.surfaceSecondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaText: {
    flex: 1,
    color: uiColors.textMuted,
    fontSize: 12,
  },
  createdText: {
    color: uiColors.textMuted,
    fontSize: 11,
    marginTop: 4,
  },
  savePill: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
    backgroundColor: 'rgba(48, 209, 88, 0.12)',
  },
  savePillPending: {
    backgroundColor: uiColors.primarySoft,
  },
  savePillText: {
    color: uiColors.success,
    fontSize: 11,
    fontFamily: uiFonts.bold,
  },
  savePillTextPending: {
    color: '#F7C77A',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 12,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: uiColors.border,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.md,
    borderWidth: 1,
    borderColor: uiColors.border,
    padding: 2,
  },
  segmentButton: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: uiRadius.sm,
    justifyContent: 'center',
  },
  segmentButtonActive: {
    backgroundColor: uiColors.primarySoft,
  },
  segmentText: {
    color: uiColors.textSecondary,
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  segmentTextActive: {
    color: uiColors.textPrimary,
  },
  formatButtons: {
    flexDirection: 'row',
    gap: 4,
  },
  formatButton: {
    width: 40,
    height: 40,
    borderRadius: uiRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: uiColors.surface,
    borderWidth: 1,
    borderColor: uiColors.border,
  },
  formatButtonText: {
    color: uiColors.textPrimary,
    fontSize: 16,
    fontFamily: uiFonts.bold,
  },
  formatButtonBold: {
    fontFamily: uiFonts.extrabold,
  },
  contentInput: {
    flex: 1,
    color: uiColors.textPrimary,
    fontSize: 17,
    lineHeight: 25,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 24,
  },
  previewContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 48,
  },
  previewHint: {
    color: uiColors.textMuted,
    fontSize: 12,
    marginTop: 18,
    textAlign: 'center',
  },
  headerButtonsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerButton: {
    padding: 8,
    marginLeft: 2,
  },
  headerBackButton: {
    padding: 6,
    marginRight: 12,
  },
});
