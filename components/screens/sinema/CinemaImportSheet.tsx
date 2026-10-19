import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppInput } from '@/components/ui/AppInput';
import { useLanguage } from '@/context/LanguageContext';

import { CINEMA_TEXT_FORMAT_HINT, mergeCinemaImport, parseCinemaJson, parseCinemaTextLines, type CinemaItem, type CinemaMergeResult } from './cinemaModel';
import { Chip, CinemaSheet, FieldLabel, SText } from './SinemaUi';
import { styles } from './sinemaStyles';

type ImportMode = 'text' | 'json';

export function CinemaImportSheet({ visible, items, onClose, onApply }: {
  visible: boolean;
  items: CinemaItem[];
  onClose: () => void;
  onApply: (result: CinemaMergeResult) => void;
}) {
  const { tx } = useLanguage();
  const [mode, setMode] = useState<ImportMode>('text');
  const [text, setText] = useState('');
  const [json, setJson] = useState('');
  // A picked file is kept out of the controlled TextInput (a multi-MB value there freezes the UI).
  const [fileJson, setFileJson] = useState<{ name: string; content: string } | null>(null);
  const [fileMessage, setFileMessage] = useState('');

  useEffect(() => {
    if (!visible) return;
    setText('');
    setJson('');
    setFileJson(null);
    setFileMessage('');
  }, [visible]);

  const jsonSource = fileJson ? fileJson.content : json;

  const preview = useMemo(() => {
    if (mode === 'text') {
      if (!text.trim()) return null;
      const parsed = parseCinemaTextLines(text);
      return { ...mergeCinemaImport(items, parsed.items), skipped: parsed.skipped, invalid: false };
    }
    if (!jsonSource.trim()) return null;
    const parsed = parseCinemaJson(jsonSource);
    if (!parsed) return { next: items, added: 0, enriched: 0, unchanged: 0, skipped: 0, invalid: true };
    return { ...mergeCinemaImport(items, parsed.items), skipped: parsed.skipped, invalid: false };
  }, [items, jsonSource, mode, text]);

  const canApply = Boolean(preview && !preview.invalid && (preview.added > 0 || preview.enriched > 0));

  const pickFile = async () => {
    setFileMessage('');
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain', '*/*'], copyToCacheDirectory: true, multiple: false });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (typeof asset.size === 'number' && asset.size > 10 * 1024 * 1024) {
        setFileMessage(tx('Dosya çok büyük (en fazla 10 MB).', 'File is too large (max 10 MB).'));
        return;
      }
      const content = await FileSystem.readAsStringAsync(asset.uri);
      setFileJson({ name: asset.name || tx('dosya', 'file'), content });
      setFileMessage('');
    } catch {
      setFileMessage(tx('Dosya okunamadı.', 'Could not read the file.'));
    }
  };

  const pasteFromClipboard = async () => {
    try {
      const content = await Clipboard.getStringAsync();
      if (!content) {
        setFileMessage(tx('Pano boş.', 'Clipboard is empty.'));
        return;
      }
      if (mode === 'json') {
        setFileJson(null);
        setJson(content);
      } else setText(content);
    } catch {
      setFileMessage(tx('Panoya erişilemedi.', 'Could not read the clipboard.'));
    }
  };

  return (
    <CinemaSheet
      visible={visible}
      title={tx('İçe aktar', 'Import')}
      onClose={onClose}
      footer={(
        <>
          <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={styles.flex1} />
          <AppButton
            title={preview && !preview.invalid ? `${tx('İçe aktar', 'Import')} (${preview.added})` : tx('İçe aktar', 'Import')}
            onPress={() => {
              if (!preview || preview.invalid) return;
              onApply(preview);
            }}
            disabled={!canApply}
            style={styles.flex1}
          />
        </>
      )}
    >
      <View style={styles.seg}>
        <Chip label={tx('Metin listesi', 'Text list')} active={mode === 'text'} onPress={() => setMode('text')} icon="list-outline" />
        <Chip label={tx('JSON yedeği', 'JSON backup')} active={mode === 'json'} onPress={() => setMode('json')} icon="code-slash-outline" />
      </View>
      {mode === 'text' ? (
        <View style={styles.field}>
          <FieldLabel>{tx('Her satıra bir kayıt', 'One entry per line')}</FieldLabel>
          <AppInput
            style={[styles.input, styles.multilineTall]}
            multiline
            value={text}
            onChangeText={setText}
            autoCorrect={false}
            placeholder={'Interstellar | Film | 2014 | 2h 49min | Sci-Fi | 8.7 | İzledim\nDark | Dizi | 2017–2020 | 3 sezon | Thriller | 8.7 | İzliyorum'}
          />
          <SText style={[styles.hint, { marginTop: 6 }]}>{tx(`Biçim: ${CINEMA_TEXT_FORMAT_HINT}. Yalnızca ad zorunlu; “-” boş sayılır.`, `Format: ${CINEMA_TEXT_FORMAT_HINT}. Only the title is required; “-” counts as empty.`)}</SText>
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <AppButton title={tx('JSON dosyası seç', 'Choose JSON file')} variant="secondary" onPress={() => void pickFile()} />
          {fileJson ? (
            <View style={styles.infoBox}>
              <SText style={styles.infoText}>
                {tx(
                  `Seçilen dosya: ${fileJson.name} (${Math.max(1, Math.round(fileJson.content.length / 1024))} KB)`,
                  `Selected file: ${fileJson.name} (${Math.max(1, Math.round(fileJson.content.length / 1024))} KB)`,
                )}
              </SText>
              <AppButton title={tx('Dosyayı kaldır', 'Remove file')} variant="secondary" size="sm" onPress={() => setFileJson(null)} />
            </View>
          ) : (
            <View style={styles.field}>
              <FieldLabel>{tx('…veya JSON metni', '…or JSON text')}</FieldLabel>
              <AppInput style={[styles.input, styles.multilineTall]} multiline value={json} onChangeText={setJson} autoCorrect={false} autoCapitalize="none" placeholder='{"format":"ahmet-sinema","items":[...]}' />
            </View>
          )}
        </View>
      )}
      <AppButton title={tx('Panodan yapıştır', 'Paste from clipboard')} variant="secondary" size="sm" onPress={() => void pasteFromClipboard()} />
      {fileMessage ? <SText style={styles.hint}>{fileMessage}</SText> : null}
      {preview ? (
        preview.invalid ? (
          <View style={styles.errorBox}><SText style={styles.errorText}>{tx('Bu bir Sinema JSON yedeği değil. “JSON yedeği” ile alınan metni/dosyayı kullan.', 'This is not a Sinema JSON backup.')}</SText></View>
        ) : (
          <View style={styles.infoBox}>
            <SText style={styles.infoText}>
              {tx(
                `${preview.added} yeni kayıt eklenecek${preview.enriched ? `, ${preview.enriched} mevcut kaydın boş alanları doldurulacak` : ''}${preview.unchanged ? `, ${preview.unchanged} kayıt zaten var (dokunulmayacak)` : ''}${preview.skipped ? `, ${preview.skipped} satır okunamadı` : ''}.`,
                `${preview.added} new${preview.enriched ? `, ${preview.enriched} completed` : ''}${preview.unchanged ? `, ${preview.unchanged} already exist` : ''}${preview.skipped ? `, ${preview.skipped} unreadable` : ''}.`,
              )}
            </SText>
            <SText style={styles.hint}>{tx('Mevcut kayıtlar asla silinmez veya üzerine yazılmaz. “Geri al” ile geri alınabilir.', 'Existing entries are never deleted or overwritten. You can undo.')}</SText>
          </View>
        )
      ) : null}
    </CinemaSheet>
  );
}
