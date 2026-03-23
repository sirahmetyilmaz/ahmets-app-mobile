import { useLanguage } from '@/context/LanguageContext';
import {
    loadNotes,
    loadTrash,
    normalizeNote,
    NOTES_TRASH_RETENTION_MS,
    purgeExpiredTrash,
    saveNotes,
    saveTrash,
    type DeletedNoteItem,
    type NoteItem,
} from '@/utils/notesStorage';
import { setStorageItem } from '@/utils/storage';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router'; // useNavigation eklendi
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'; // useRef eklendi
import {
    ActivityIndicator,
    Alert,
    Keyboard,
    Platform, // Eklendi
    StyleSheet, // Eklendi
    Text,
    TextInput,
    TouchableOpacity,
    TouchableWithoutFeedback,
    View,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view'; // Eklendi
import { SafeAreaView } from 'react-native-safe-area-context';

const CREATE_MODE_ID_IDENTIFIER = 'new'; // Yeni not oluşturma için özel ID

export default function NoteDetailScreen() {
  const router = useRouter();
  const { tx, translateText, language } = useLanguage();
  const { id: routeIdFromParams } = useLocalSearchParams<{ id?: string }>();

  const isCreateMode = routeIdFromParams === CREATE_MODE_ID_IDENTIFIER;
  const noteIdToLoad = isCreateMode ? undefined : routeIdFromParams;

  const [note, setNote] = useState<NoteItem | null>(null); // Yüklenecek not
  const [editedTitle, setEditedTitle] = useState(''); // Başlık için state
  const [editedContent, setEditedContent] = useState('');
  const [initialTitle, setInitialTitle] = useState(''); // Otomatik kaydetme için ilk başlık
  const [initialContent, setInitialContent] = useState(''); // Otomatik kaydetme için ilk içerik
  const [isPinned, setIsPinned] = useState(false); // Header'daki pin ikonu için
  const [isLoading, setIsLoading] = useState(true);
  const scrollViewRef = useRef<KeyboardAwareScrollView>(null); // KeyboardAwareScrollView olarak güncellendi
  const titleInputRef = useRef<TextInput>(null); // Başlık TextInput için ref
  const contentInputRef = useRef<TextInput>(null); // İçerik TextInput için ref
  const hasUnsavedChanges = useMemo(() => {
    return (editedTitle || '').trim() !== (initialTitle || '').trim() || (editedContent || '').trim() !== (initialContent || '').trim();
  }, [editedTitle, initialTitle, editedContent, initialContent]);
  const contentCharCount = editedContent.length;
  const handleFocusContent = () => {
    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd?.(true);
    }, 80);
  };

  useEffect(() => {
    const loadNote = async () => {
      if (isCreateMode) {
        // Yeni not oluşturma modu
        setIsLoading(false);
        setEditedTitle('');
        setEditedContent('');
        setInitialTitle('');
        setInitialContent('');
        setIsPinned(false);
        setNote(null); // Mevcut not yok
        // Yeni not oluştururken içeriğe otomatik odaklan
        setTimeout(() => contentInputRef.current?.focus(), 150);
        return;
      }

      // Düzenleme modu
      if (!noteIdToLoad) {
        Alert.alert('Hata', 'Geçersiz not ID.');
        router.back();
        return;
      }
      try {
        setIsLoading(true);
        const allNotes = await loadNotes();
        const currentNote = allNotes.find(n => n.id === noteIdToLoad);
        if (currentNote) {
          setNote(currentNote);
          setEditedTitle(currentNote.title || '');
          setEditedContent(currentNote.content);
          setInitialTitle(currentNote.title || '');
          setInitialContent(currentNote.content); // İlk içeriği ayarla
          setIsPinned(currentNote.isPinned || false); // Pin durumunu ayarla
          setTimeout(() => {
            if (scrollViewRef.current?.scrollToPosition) { // scrollToPosition metodunun varlığını kontrol et
              scrollViewRef.current.scrollToPosition(0, 0, false); // x=0, y=0, animated=false
            }
          }, 0); // Kısa bir gecikme, render işleminin tamamlanmasını sağlar
        } else {
          Alert.alert('Hata', 'Not yüklenirken bir sorun oluştu veya not bulunamadı.');
          router.back();
        }
      } catch (e) {
        console.error('Not yüklenirken hata:', e);
        Alert.alert('Hata', 'Not yüklenirken bir sorun oluştu.');
        router.back();
      } finally {
        setIsLoading(false);
      }
    };
    loadNote();
  }, [noteIdToLoad, router, isCreateMode]);

  // Notu kaydetme fonksiyonu (hem manuel hem otomatik kayıt için)
  const performSaveNote = useCallback(async (titleToSave: string, contentToSave: string, pinOverride?: boolean): Promise<boolean> => {
    try {
      Keyboard.dismiss();
      const allNotes = await loadNotes();

      const finalTitle = titleToSave.trim();
      const finalContent = contentToSave.trim();

      const effectivePinned = typeof pinOverride === 'boolean' ? pinOverride : isPinned;
      let updatedNotes: NoteItem[];
      let noteToUpdateOrSave: NoteItem;

      if (isCreateMode && !note) { // Gerçekten yeni not, ilk kaydetme
        if (finalContent === '' && finalTitle === '') {
          // Tamamen boş yeni bir notu kaydetme (otomatik kaydetme bunu zaten engeller, manuel için de önlem)
          return false;
        }
        noteToUpdateOrSave = {
          id: Date.now().toString(),
          title: finalTitle,
          content: finalContent,
          createdAt: Date.now(),
          isPinned: effectivePinned,
        };
        updatedNotes = [noteToUpdateOrSave, ...allNotes];
        setNote(noteToUpdateOrSave); // Lokal 'note' state'ini güncelle, böylece artık 'null' değil
      } else { // Düzenleme modu veya aynı oturumda oluşturulup tekrar kaydedilen not
        const noteToModify = note; // 'note' state'i zaten dolu olmalı
        if (!noteToModify) {
          console.error('performSaveNote: Güncellenecek not beklenmedik şekilde null.');
          return false;
        }
        noteToUpdateOrSave = { ...noteToModify, title: finalTitle, content: finalContent, isPinned: effectivePinned };
        updatedNotes = allNotes.map(n =>
          n.id === noteToModify.id ? noteToUpdateOrSave : n
        );
        setNote(noteToUpdateOrSave); // Lokal 'note' state'ini güncelle
      }

      await saveNotes(updatedNotes);
      setInitialTitle(finalTitle);
      setInitialContent(finalContent); // finalContent kullanılmalı
      return true;
    } catch (e) {
      console.error('Not kaydedilirken hata:', e);
      Alert.alert('Hata', 'Not kaydedilirken bir sorun oluştu.');
      return false;
    }
  }, [note, isCreateMode, isPinned]);

  // Manuel kaydetme butonu için
  const handleManualSave = async () => {
    // Eğer hem başlık hem içerik boşsa ve daha önce doluysa (yani kullanıcı sildiyse) veya yeni not ve tamamen boşsa uyarı ver.
    if (editedTitle.trim() === '' && editedContent.trim() === '') {
      Alert.alert('Uyarı', 'Not içeriği boş olamaz. Boş kaydetmek için silme işlemini kullanın veya bir şeyler yazın.');
      return;
    }
    const success = await performSaveNote(editedTitle, editedContent);
    if (success) {
      await setStorageItem('@NotDefteri:lastSavedTick', Date.now().toString());
      router.back();
    }
  };

  const handleDeleteNoteInDetail = async () => {
    if (isCreateMode && !note) { // Yeni not modunda ve hiç kaydedilmemişse, sadece geri git
      router.back();
      return;
    }
    if (!note) return; // Düzenleme modunda ama not yoksa (teorik olarak olmamalı)
    try {
      const allNotes = await loadNotes();
      const updatedNotes = allNotes.filter(n => n.id !== note.id);
      const now = Date.now();
      const loadedTrash = await loadTrash();
      const cleanedTrash = (await purgeExpiredTrash(loadedTrash)).filter(
        (item) => item.note.id !== note.id
      );
      const updatedTrash: DeletedNoteItem[] = [
        { id: `trash-${note.id}-${now}`, note: normalizeNote(note), deletedAt: now },
        ...cleanedTrash.filter((item) => item.deletedAt + NOTES_TRASH_RETENTION_MS > now),
      ];
      await saveNotes(updatedNotes);
      await saveTrash(updatedTrash);
      Alert.alert('Silindi', 'Not çöp kutusuna taşındı.');
      router.back();
    } catch (e) {
      console.error('Not silinirken hata:', e);
      Alert.alert('Hata', 'Not silinirken bir sorun oluştu.');
    }
  };

  const handleTogglePinInDetail = async () => {
    const newPinStatus = !isPinned;
    setIsPinned(newPinStatus); // UI'ı anında güncelle
    const success = await performSaveNote(editedTitle, editedContent, newPinStatus);
    if (!success) {
      setIsPinned(!newPinStatus); // Başarısız olursa UI'ı geri al
    }
  };

  // Otomatik kaydetme için
  const navigation = useNavigation();
  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', async (e) => {
      const titleChanged = (editedTitle || '').trim() !== (initialTitle || '').trim();
      const contentChanged = (editedContent || '').trim() !== (initialContent || '').trim();
      if (titleChanged || contentChanged) {
        if (editedTitle.trim() === '' && editedContent.trim() === '') {
          return; // Tamamen boş bir notu otomatik kaydetme (yeni veya mevcut)
        }
        // Değişiklik var ve boş değilse otomatik kaydet
        e.preventDefault(); // Önce kaydetmeyi dene, sonra gitmesine izin ver
        const success = await performSaveNote(editedTitle, editedContent);
        if (success) navigation.dispatch(e.data.action); // Kayıt başarılıysa geri git
        // Başarısızsa kullanıcı zaten uyarı alacak, sayfada kalacak.
      }
    });
    return unsubscribe;
  }, [navigation, editedTitle, editedContent, initialTitle, initialContent, performSaveNote]);

  if (isLoading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#007AFF" />
          <Text style={styles.loadingText}>{tx('Not yükleniyor...', 'Loading note...')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <Stack.Screen
        options={{
          title: isCreateMode ? tx('Yeni Not', 'New Note') : tx('Not Detayı', 'Note Detail'),
          headerStyle: { backgroundColor: '#1C1C1E' },
          headerTintColor: '#FFFFFF',
          headerTitleStyle: { color: '#FFFFFF' },
          headerRight: () => (
            <View style={styles.headerButtonsContainer}>
              <TouchableOpacity onPress={handleManualSave} style={styles.headerButton}>
                <Ionicons name="save-outline" size={26} color="#007AFF" />
              </TouchableOpacity>
              <TouchableOpacity onPress={handleTogglePinInDetail} style={styles.headerButton}>
                <Ionicons
                  name={isPinned ? "bookmark" : "bookmark-outline"}
                  size={24}
                  color={isPinned ? "#FFD700" : "#007AFF"}
                />
              </TouchableOpacity>
              <TouchableOpacity onPress={handleDeleteNoteInDetail} style={styles.headerButton}>
                <Ionicons name="trash-outline" size={24} color="#ff3b30" />
              </TouchableOpacity>
            </View>
          ),
          headerLeft: () => null,
        }}
      />
      <KeyboardAwareScrollView
        style={styles.keyboardAwareScrollView} // KeyboardAvoidingView yerine
        contentContainerStyle={styles.scrollContentContainer} // ScrollView'ın contentContainerStyle'ı buraya
        enableResetScrollToCoords={false} // Klavye kapanınca başa sarmasını engelle
        enableOnAndroid={true}
        keyboardShouldPersistTaps="handled"
        extraScrollHeight={Platform.OS === 'android' ? 36 : 24}
        enableAutomaticScroll
        ref={scrollViewRef} // 'as any' kaldırıldı
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
          <View style={styles.innerContainer}>
            <View style={styles.metaCard}>
              <View style={styles.metaTopRow}>
                <View style={[styles.metaBadge, isPinned ? styles.metaBadgePinned : null]}>
                  <Ionicons name={isPinned ? "bookmark" : "bookmark-outline"} size={14} color={isPinned ? '#FFD66B' : '#B0B0B5'} />
                  <Text style={[styles.metaBadgeText, isPinned ? styles.metaBadgeTextPinned : null]}>
                    {isPinned ? tx('Sabit', 'Pinned') : tx('Normal', 'Normal')}
                  </Text>
                </View>
                <View style={[styles.metaBadge, hasUnsavedChanges ? styles.metaBadgeDraft : null]}>
                  <Ionicons name={hasUnsavedChanges ? "create-outline" : "checkmark-done-outline"} size={14} color={hasUnsavedChanges ? '#4EA2FF' : '#6ECC8A'} />
                  <Text style={[styles.metaBadgeText, hasUnsavedChanges ? styles.metaBadgeTextDraft : styles.metaBadgeTextSaved]}>
                    {hasUnsavedChanges ? tx('Taslak', 'Draft') : tx('Kaydedildi', 'Saved')}
                  </Text>
                </View>
              </View>
              <Text style={styles.createdAtText}>{tx('Oluşturulma', 'Created')}: {new Date(note?.createdAt || Date.now()).toLocaleString(language === 'en' ? 'en-US' : 'tr-TR')}</Text>
            </View>

            <View style={styles.inputCard}>
              <Text style={styles.inputLabel}>{tx('Başlık', 'Title')}</Text>
              <TextInput
                ref={titleInputRef}
                style={styles.titleInput}
                placeholder={tx('Başlık (Opsiyonel)', 'Title (Optional)')}
                placeholderTextColor="#888"
                value={editedTitle}
                onChangeText={setEditedTitle}
                returnKeyType="next"
                onSubmitEditing={() => contentInputRef.current?.focus()}
                blurOnSubmit={false}
              />
            </View>

            <View style={styles.inputCard}>
              <View style={styles.contentLabelRow}>
                <Text style={styles.inputLabel}>{tx('Not İçeriği', 'Note Content')}</Text>
                <Text style={styles.charCountText}>{contentCharCount} {translateText('karakter')}</Text>
              </View>
              <TextInput
                ref={contentInputRef}
                style={styles.textInput}
                key={note?.id}
                multiline
                scrollEnabled={false}
                value={editedContent}
                autoFocus={isCreateMode}
                onChangeText={setEditedContent}
                onFocus={handleFocusContent}
                placeholder={tx('Notunuzu buraya yazın...', 'Write your note here...')}
                placeholderTextColor="#888"
                textAlignVertical="top"
              />
            </View>
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  keyboardAwareScrollView: { // KeyboardAvoidingView yerine
    backgroundColor: '#000000', // Arka plan rengini koru
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#FFFFFF',
    marginTop: 10,
  },
  innerContainer: {
    flex: 1,
  },
  metaCard: {
    backgroundColor: '#1C1C1E',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#2A2A2D',
  },
  metaTopRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  metaBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#2A2A2D',
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 9,
  },
  metaBadgePinned: {
    backgroundColor: '#3A2E18',
  },
  metaBadgeDraft: {
    backgroundColor: '#16273A',
  },
  metaBadgeText: {
    color: '#B8B8BC',
    fontSize: 12,
    fontWeight: '600',
  },
  metaBadgeTextPinned: {
    color: '#FFD66B',
  },
  metaBadgeTextDraft: {
    color: '#66B1FF',
  },
  metaBadgeTextSaved: {
    color: '#6ECC8A',
  },
  titleInput: { // Başlık için stil
    backgroundColor: '#2A2A2D',
    color: '#FFFFFF',
    paddingVertical: 12, // Dikey padding azaltıldı
    paddingHorizontal: 15, // Yatay padding aynı kalabilir
    borderRadius: 10,
    fontSize: 18, // Font boyutu biraz küçültüldü
    fontWeight: 'bold',
    lineHeight: 24, // Satır yüksekliği font boyutuna göre ayarlandı
  },
  createdAtText: {
    color: '#A0A0A0',
    fontSize: 12,
    marginLeft: 2,
  },
  scrollContentContainer: {
    paddingHorizontal: 15, // KeyboardAwareScrollView'un content'i için
    paddingTop: 10,        // KeyboardAwareScrollView'un content'i için
    paddingBottom: 120,
  },
  inputCard: {
    backgroundColor: '#1C1C1E',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#2A2A2D',
    marginBottom: 12,
  },
  inputLabel: {
    color: '#AEB0B5',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 8,
    marginLeft: 2,
  },
  contentLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  charCountText: {
    color: '#8E8E93',
    fontSize: 12,
    marginBottom: 8,
    marginRight: 2,
  },
  textInput: {
    backgroundColor: '#2A2A2D',
    color: '#FFFFFF',
    padding: 15,
    borderRadius: 10,
    fontSize: 17,
    lineHeight: 24,
    minHeight: 200,
  },
  headerButtonsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerButton: {
    marginRight: 10,
    padding: 6,
  },
});
