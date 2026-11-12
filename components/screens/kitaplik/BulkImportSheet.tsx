import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import React, { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BOOK_STATUSES, getBookStatusLabel, parseBooksJson, parseBulkBookText, type BookStatus } from '@/components/screens/kitaplik/KitaplikScreenModel';
import { kitaplikColors, styles } from '@/components/screens/kitaplik/KitaplikScreenStyles';
import { FieldLabel, StatusSegment } from '@/components/screens/kitaplik/KitaplikUi';
import { AppButton } from '@/components/ui/AppButton';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';

/** Picked import files larger than this are rejected before reading. */
const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

type BulkImportSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** Imports the text (lines or JSON); returns an error message or null on success. */
  onImport: (text: string, defaultStatus: BookStatus) => string | null;
};

export function BulkImportSheet({ visible, onClose, onImport }: BulkImportSheetProps) {
  const { tx } = useLanguage();
  const [text, setText] = useState('');
  const [defaultStatus, setDefaultStatus] = useState<BookStatus>('Okuyacağım');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const isJson = useMemo(() => parseBooksJson(text) !== null, [text]);
  const preview = useMemo(() => {
    if (!text.trim()) return '';
    const json = parseBooksJson(text);
    if (json) return tx(`JSON yedeği: ${json.length} kitap (id ile birleştirilir, kopya oluşmaz).`, `JSON backup: ${json.length} books (merged by id, no duplicates).`);
    if (/^\s*[[{]/.test(text)) return tx('JSON okunamadı — metnin tamamını yapıştırdığından emin ol.', 'Could not read the JSON — make sure the whole text is pasted.');
    const { items, skippedLines } = parseBulkBookText(text);
    return tx(
      `${items.length} kitap satırı algılandı${skippedLines ? `, ${skippedLines} satır okunamadı` : ''}.`,
      `${items.length} book lines detected${skippedLines ? `, ${skippedLines} unreadable` : ''}.`,
    );
  }, [text, tx]);

  const pickFile = async () => {
    setBusy(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/plain', 'text/*', '*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      // Size cap before reading: a huge file would freeze the app (the picker size can be missing).
      let size = typeof asset.size === 'number' ? asset.size : undefined;
      if (size === undefined) {
        const info = await FileSystem.getInfoAsync(asset.uri);
        size = info.exists && typeof info.size === 'number' ? info.size : undefined;
      }
      if (size === undefined || size > MAX_IMPORT_FILE_BYTES) {
        setError(size === undefined
          ? tx('Dosyanın boyutu okunamadı; içeriği kopyalayıp “Panodan yapıştır” ile ekleyebilirsin.', 'Could not read the file size; copy its content and use “Paste” instead.')
          : tx('Dosya çok büyük (en fazla 5 MB). Daha küçük bir dosya seç ya da listeyi parça parça yapıştır.', 'The file is too large (max 5 MB). Pick a smaller file or paste the list in parts.'));
        return;
      }
      const content = await FileSystem.readAsStringAsync(asset.uri);
      setError('');
      setText(content);
    } catch {
      setError(tx('Dosya okunamadı.', 'Could not read the file.'));
    } finally {
      setBusy(false);
    }
  };

  const paste = async () => {
    try {
      const content = await Clipboard.getStringAsync();
      if (!content.trim()) {
        setError(tx('Pano boş.', 'Clipboard is empty.'));
        return;
      }
      setError('');
      setText((current) => (current.trim() ? `${current.trimEnd()}\n${content}` : content));
    } catch {
      setError(tx('Panodan okunamadı.', 'Could not read the clipboard.'));
    }
  };

  const submit = () => {
    const result = onImport(text, defaultStatus);
    if (result) {
      setError(result);
      return;
    }
    setText('');
    setError('');
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent>
      <SafeAreaView style={styles.formScreen} edges={['top', 'bottom']}>
        {/* Android: the translucent full-screen modal is not resized by the window, so shrink the content ourselves. */}
        <KeyboardAvoidingView style={styles.flex1} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={styles.formHeader}>
            <AppIconButton onPress={onClose} accessibilityLabel={tx('Kapat', 'Close')} icon={<Ionicons name="close" size={24} color={kitaplikColors.textPrimary} />} />
            <Text style={styles.formHeaderTitle} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Toplu içe aktar', 'Bulk import')}</Text>
          </View>
          <ScrollView style={styles.formScroll} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
            <Text style={styles.hintText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {tx(
                'Her satıra bir kitap: Kitap | Yazar | Kategori | Yayınevi | Durum | KapakURL | Not. Eski “Kitap | Yazar | Tür | Yayınevi | URL” biçimi, “-” boş alanlar ve JSON yedeği de kabul edilir. Her kategori kabul edilir.',
                'One book per line: Title | Author | Category | Publisher | Status | CoverURL | Note. The older “Title | Author | Genre | Publisher | URL” format, “-” placeholders and the JSON backup are accepted too. Any category is accepted.',
              )}
            </Text>
            <AppInput
              style={[styles.input, styles.bulkInput]}
              value={text}
              onChangeText={(value) => { setError(''); setText(value); }}
              multiline
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={tx('Simyacı | Paulo Coelho | Roman & Edebiyat | Can | Okudum', 'The Alchemist | Paulo Coelho | Roman & Edebiyat | HarperCollins | Okudum')}
            />
            <View style={styles.inlineRow}>
              <AppButton title={tx('Dosya seç', 'Pick file')} variant="secondary" size="sm" style={styles.flex1} onPress={() => void pickFile()} loading={busy} leftIcon={<Ionicons name="document-outline" size={16} color={kitaplikColors.textPrimary} />} />
              <AppButton title={tx('Panodan yapıştır', 'Paste')} variant="secondary" size="sm" style={styles.flex1} onPress={() => void paste()} leftIcon={<Ionicons name="clipboard-outline" size={16} color={kitaplikColors.textPrimary} />} />
            </View>
            {preview ? <Text style={styles.mutedText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{preview}</Text> : null}
            {!isJson ? (
              <View style={styles.field}>
                <FieldLabel>{tx('Durumu yazılmayan satırlar', 'Lines without a status')}</FieldLabel>
                <StatusSegment options={BOOK_STATUSES} value={defaultStatus} labelFor={(status) => getBookStatusLabel(status, tx)} onChange={setDefaultStatus} />
                <Text style={styles.hintText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {tx('“Okudum” olarak aktarılan kitaplara bitiş tarihi uydurulmaz (yıllık hedefe sayılmaları için tarihi sonra ekleyebilirsin).', 'Books imported as “Read” get no invented finish date (add one later to count them toward the yearly goal).')}
                </Text>
              </View>
            ) : null}
            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{error}</Text>
              </View>
            ) : null}
          </ScrollView>
          <View style={styles.formFooter}>
            <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" style={styles.flex1} onPress={onClose} />
            <AppButton title={tx('İçe aktar', 'Import')} style={styles.flex1} onPress={submit} disabled={!text.trim()} />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
