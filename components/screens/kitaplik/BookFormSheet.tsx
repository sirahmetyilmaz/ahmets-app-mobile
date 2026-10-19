import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  BOOK_CATEGORY_PRESETS, BOOK_STATUSES, applyStatusToFormDates, categoryHasToken, formatDateTime, getBookStatusLabel,
  searchBookSuggestions, setFormDate, toggleCategoryToken,
  type BookItem, type BookStatus, type BookSuggestion, type CoverLanguage,
} from '@/components/screens/kitaplik/KitaplikScreenModel';
import { kitaplikColors, styles } from '@/components/screens/kitaplik/KitaplikScreenStyles';
import { FieldLabel, KChip, StatusSegment } from '@/components/screens/kitaplik/KitaplikUi';
import { AppButton } from '@/components/ui/AppButton';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';

export type BookFormValues = {
  title: string;
  author: string;
  category: string;
  publisher: string;
  coverUrl: string;
  pageCount: string;
  note: string;
  rating: string;
  isFavorite: boolean;
  wouldRevisit: boolean;
  status: BookStatus;
  startedAt?: number;
  finishedAt?: number;
};

export type BookFormTarget = { session: number; editingId: string | null; prefill?: Partial<BookItem> };

const emptyValues = (): BookFormValues => ({
  title: '', author: '', category: '', publisher: '', coverUrl: '', pageCount: '', note: '', rating: '',
  isFavorite: false, wouldRevisit: false, status: 'Okuyacağım', startedAt: undefined, finishedAt: undefined,
});

const valuesFromBook = (book: Partial<BookItem>): BookFormValues => ({
  title: book.title || '',
  author: book.author || '',
  category: book.category && book.category !== 'Genel' ? book.category : '',
  publisher: book.publisher || '',
  coverUrl: book.coverUrl || '',
  pageCount: book.pageCount ? String(book.pageCount) : '',
  note: book.note || '',
  rating: book.personalRating ? String(book.personalRating) : '',
  isFavorite: Boolean(book.isFavorite),
  wouldRevisit: Boolean(book.wouldRevisit),
  status: book.status || 'Okuyacağım',
  startedAt: book.startedAt,
  finishedAt: book.finishedAt,
});

type BookFormSheetProps = {
  target: BookFormTarget | null;
  editingBook: BookItem | null;
  coverLanguage: CoverLanguage;
  onCoverLanguageChange: (value: CoverLanguage) => void;
  onCancel: () => void;
  /** Returns an error message, or null when the book was saved. */
  onSubmit: (values: BookFormValues) => string | null;
};

export function BookFormSheet(props: BookFormSheetProps) {
  return props.target ? <BookFormBody key={props.target.session} {...props} target={props.target} /> : null;
}

function BookFormBody({ target, editingBook, coverLanguage, onCoverLanguageChange, onCancel, onSubmit }: BookFormSheetProps & { target: BookFormTarget }) {
  const { tx, language } = useLanguage();
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  const isEdit = Boolean(editingBook);
  const [initialValues] = useState<BookFormValues>(() => {
    if (editingBook) return valuesFromBook(editingBook);
    if (target.prefill) return { ...emptyValues(), ...valuesFromBook(target.prefill) };
    return emptyValues();
  });
  const [values, setValues] = useState<BookFormValues>(initialValues);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<BookSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchStatus, setSearchStatus] = useState('');
  const [searchOpen, setSearchOpen] = useState(!isEdit && !target.prefill);
  const [appliedSnapshot, setAppliedSnapshot] = useState<BookFormValues | null>(null);
  const [error, setError] = useState('');
  const [pickerField, setPickerField] = useState<'startedAt' | 'finishedAt' | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => requestRef.current?.abort(), []);

  const update = (patch: Partial<BookFormValues>) => {
    setError('');
    setValues((current) => ({ ...current, ...patch }));
  };

  const isDirty = JSON.stringify(values) !== JSON.stringify(initialValues);

  const requestClose = () => {
    if (!isDirty) {
      onCancel();
      return;
    }
    Alert.alert(
      tx('Değişiklikler kaydedilmedi', 'Unsaved changes'),
      tx('Formu kapatırsan yazdıkların silinir.', 'Closing the form discards what you typed.'),
      [
        { text: tx('Düzenlemeye dön', 'Keep editing'), style: 'cancel' },
        { text: tx('Kapat', 'Discard'), style: 'destructive', onPress: onCancel },
      ],
    );
  };

  const runSearch = async () => {
    const q = query.trim() || values.title.trim();
    if (q.length < 2) {
      setSearchStatus(tx('Aramak için en az 2 karakter yaz.', 'Type at least 2 characters to search.'));
      return;
    }
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setSearching(true);
    setSearchStatus('');
    try {
      const rows = await searchBookSuggestions({ query: q, language: coverLanguage, signal: controller.signal });
      if (controller.signal.aborted) return;
      setResults(rows);
      setSearchStatus(rows.length ? '' : tx('Sonuç bulunamadı. Bilgileri elle girebilirsin.', 'No results. You can enter the details manually.'));
    } catch {
      if (controller.signal.aborted) return;
      setSearchStatus(tx('Arama yapılamadı (bağlantı?). Bilgileri elle girebilirsin.', 'Search failed (connection?). You can enter the details manually.'));
    } finally {
      if (requestRef.current === controller) setSearching(false);
    }
  };

  const applySuggestion = (item: BookSuggestion) => {
    haptic('selection');
    setAppliedSnapshot(values);
    setValues((current) => {
      // New book: take the suggestion's data. Edit: never overwrite what is already there, except the cover.
      const take = (existing: string, incoming?: string) => (isEdit ? existing || incoming || '' : incoming || existing);
      return {
        ...current,
        title: take(current.title, item.title),
        author: take(current.author, item.author),
        publisher: take(current.publisher, item.publisher),
        category: current.category || item.category || '',
        coverUrl: item.coverUrl || current.coverUrl,
        pageCount: isEdit ? current.pageCount || (item.pageCount ? String(item.pageCount) : '') : item.pageCount ? String(item.pageCount) : current.pageCount,
      };
    });
    setSearchOpen(false);
  };

  const submit = () => {
    if (!values.title.trim()) {
      setError(tx('Kitap adı gerekli.', 'Book title is required.'));
      return;
    }
    if (values.coverUrl.trim() && !/^https?:\/\//i.test(values.coverUrl.trim())) {
      setError(tx('Kapak için http/https ile başlayan bir bağlantı gir.', 'Enter a cover link starting with http/https.'));
      return;
    }
    const result = onSubmit(values);
    if (result) setError(result);
  };

  const setStatus = (status: BookStatus) => {
    setError('');
    setValues((current) => ({ ...current, ...applyStatusToFormDates(current, status) }));
  };

  const setDate = (field: 'startedAt' | 'finishedAt', value: number | undefined) => {
    setValues((current) => ({ ...current, ...setFormDate(current, field, value) }));
  };

  const canRate = values.status !== 'Okuyacağım';
  const languageOptions: { key: CoverLanguage; label: string }[] = [
    { key: 'all', label: tx('Tüm diller', 'All languages') },
    { key: 'tur', label: tx('Türkçe', 'Turkish') },
    { key: 'eng', label: tx('İngilizce', 'English') },
  ];

  const renderDateButton = (field: 'startedAt' | 'finishedAt') => {
    const value = values[field];
    const label = field === 'startedAt' ? tx('Başlama', 'Start') : tx('Bitiş', 'Finish');
    return (
      <View style={styles.field}>
        <FieldLabel>{label}</FieldLabel>
        <View style={styles.inlineRow}>
          <Pressable
            onPress={() => setPickerField(field)}
            style={({ pressed }) => [styles.dateButton, pressed ? styles.pressed : null]}
            accessibilityRole="button"
            accessibilityLabel={`${label}: ${value ? formatDateTime(value, locale) : tx('seçilmedi', 'not set')}`}
          >
            <Ionicons name="calendar-outline" size={18} color={kitaplikColors.accent} />
            <Text style={[styles.dateButtonText, value ? null : styles.dateButtonPlaceholder]} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {value ? formatDateTime(value, locale) : tx('Tarih seç', 'Pick a date')}
            </Text>
          </Pressable>
          {value ? (
            <AppIconButton
              variant="surface"
              onPress={() => setDate(field, undefined)}
              accessibilityLabel={tx(`${label} tarihini temizle`, `Clear ${label.toLowerCase()} date`)}
              icon={<Ionicons name="close" size={18} color={kitaplikColors.textSecondary} />}
            />
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <Modal visible animationType="slide" onRequestClose={requestClose} presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent>
    <SafeAreaView style={styles.formScreen} edges={['top', 'bottom']}>
      {/* Android: the translucent full-screen modal is not resized by the window, so shrink the content ourselves. */}
      <KeyboardAvoidingView style={styles.flex1} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={styles.formHeader}>
          <AppIconButton onPress={requestClose} accessibilityLabel={tx('Kapat', 'Close')} icon={<Ionicons name="close" size={24} color={kitaplikColors.textPrimary} />} />
          <Text style={styles.formHeaderTitle} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            {isEdit ? tx('Kitabı düzenle', 'Edit book') : tx('Kitap ekle', 'Add book')}
          </Text>
        </View>
        <ScrollView style={styles.formScroll} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
          <View style={styles.panel}>
            <Pressable
              onPress={() => setSearchOpen((current) => !current)}
              style={styles.panelTitleRow}
              accessibilityRole="button"
              accessibilityState={{ expanded: searchOpen }}
            >
              <Ionicons name="search-outline" size={18} color={kitaplikColors.accent} />
              <Text style={styles.panelTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                {isEdit ? tx('Kapak / bilgi ara', 'Search cover / details') : tx('Önce ara: Google Books ve Open Library', 'Search first: Google Books & Open Library')}
              </Text>
              <Ionicons name={searchOpen ? 'chevron-up' : 'chevron-down'} size={18} color={kitaplikColors.textMuted} />
            </Pressable>
            {searchOpen ? (
              <>
                <View style={styles.inlineRow}>
                  <AppInput
                    style={[styles.input, styles.flex1]}
                    placeholder={tx('Kitap adı, yazar veya ISBN', 'Title, author or ISBN')}
                    value={query}
                    onChangeText={setQuery}
                    onSubmitEditing={() => void runSearch()}
                    returnKeyType="search"
                    autoFocus={!isEdit && !target.prefill}
                  />
                  <AppButton title={tx('Ara', 'Search')} size="sm" onPress={() => void runSearch()} loading={searching} />
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipScrollRow} keyboardShouldPersistTaps="handled">
                  {languageOptions.map((option) => (
                    <KChip key={option.key} label={option.label} active={coverLanguage === option.key} onPress={() => onCoverLanguageChange(option.key)} />
                  ))}
                </ScrollView>
                {searching && !results.length ? <ActivityIndicator color={kitaplikColors.accent} /> : null}
                {searchStatus ? <Text style={styles.hintText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{searchStatus}</Text> : null}
                {results.length ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestionRow} keyboardShouldPersistTaps="handled">
                    {results.map((item) => (
                      <Pressable
                        key={item.id}
                        onPress={() => applySuggestion(item)}
                        style={({ pressed }) => [styles.suggestionCard, pressed ? styles.pressed : null]}
                        accessibilityRole="button"
                        accessibilityLabel={tx(`${item.title} bilgilerini doldur`, `Fill details from ${item.title}`)}
                      >
                        {item.coverUrl ? (
                          <ExpoImage source={{ uri: item.coverUrl }} style={styles.suggestionCover} contentFit="cover" />
                        ) : (
                          <View style={[styles.suggestionCover, styles.coverFallback]}>
                            <Ionicons name="book-outline" size={22} color={kitaplikColors.textMuted} />
                          </View>
                        )}
                        <Text style={styles.suggestionTitle} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{item.title}</Text>
                        <Text style={styles.suggestionSub} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                          {[item.author, item.year, item.pageCount ? tx(`${item.pageCount} s.`, `${item.pageCount} p.`) : ''].filter(Boolean).join(' • ') || item.source}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : null}
              </>
            ) : null}
            {appliedSnapshot ? (
              <View style={styles.appliedRow}>
                <Text style={styles.appliedText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Seçilen sonuçla dolduruldu.', 'Filled from the selected result.')}</Text>
                <Pressable onPress={() => { setValues(appliedSnapshot); setAppliedSnapshot(null); }} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.linkText}>{tx('Geri al', 'Undo')}</Text>
                </Pressable>
                <Pressable onPress={() => setSearchOpen(true)} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.linkText}>{tx('Başka sonuç', 'Other result')}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          <View style={styles.field}>
            <FieldLabel>{tx('Kitap adı *', 'Title *')}</FieldLabel>
            <AppInput style={styles.input} value={values.title} onChangeText={(title) => update({ title })} placeholder={tx('ör. Kürk Mantolu Madonna', 'e.g. Madonna in a Fur Coat')} />
          </View>
          <View style={styles.field}>
            <FieldLabel>{tx('Yazar', 'Author')}</FieldLabel>
            <AppInput style={styles.input} value={values.author} onChangeText={(author) => update({ author })} />
          </View>
          <View style={styles.field}>
            <FieldLabel>{tx('Kategori (birden çok için “/”)', 'Category (use “/” for several)')}</FieldLabel>
            <AppInput style={styles.input} value={values.category} onChangeText={(category) => update({ category })} placeholder="Genel" />
            <View style={styles.chipWrapRow}>
              {BOOK_CATEGORY_PRESETS.map((preset) => (
                <KChip key={preset} label={preset} active={categoryHasToken(values.category, preset)} onPress={() => update({ category: toggleCategoryToken(values.category, preset) })} />
              ))}
            </View>
          </View>
          <View style={styles.field}>
            <FieldLabel>{tx('Yayınevi', 'Publisher')}</FieldLabel>
            <AppInput style={styles.input} value={values.publisher} onChangeText={(publisher) => update({ publisher })} />
          </View>
          <View style={styles.inlineRow}>
            <View style={[styles.field, styles.flex1]}>
              <FieldLabel>{tx('Sayfa sayısı', 'Pages')}</FieldLabel>
              <AppInput style={styles.input} value={values.pageCount} onChangeText={(text) => update({ pageCount: text.replace(/[^\d]/g, '') })} keyboardType="number-pad" placeholder="320" />
            </View>
            {canRate ? (
              <View style={[styles.field, styles.flex1]}>
                <FieldLabel>{tx('Puanım (1–10)', 'My rating (1–10)')}</FieldLabel>
                <AppInput style={styles.input} value={values.rating} onChangeText={(rating) => update({ rating })} keyboardType="decimal-pad" placeholder="8.1" />
              </View>
            ) : null}
          </View>
          <View style={styles.field}>
            <FieldLabel>{tx('Kapak görseli (URL)', 'Cover image (URL)')}</FieldLabel>
            <AppInput style={styles.input} value={values.coverUrl} onChangeText={(coverUrl) => update({ coverUrl })} autoCapitalize="none" keyboardType="url" placeholder="https://…" />
          </View>

          <View style={styles.field}>
            <FieldLabel>{tx('Durum', 'Status')}</FieldLabel>
            <StatusSegment options={BOOK_STATUSES} value={values.status} labelFor={(status) => getBookStatusLabel(status, tx)} onChange={setStatus} />
          </View>
          {renderDateButton('startedAt')}
          {renderDateButton('finishedAt')}
          <View style={styles.chipWrapRow}>
            <KChip label={tx('♥ Favori', '♥ Favorite')} active={values.isFavorite} onPress={() => update({ isFavorite: !values.isFavorite })} />
            {canRate ? <KChip label={tx('Tekrar okurum', 'Read again')} active={values.wouldRevisit} onPress={() => update({ wouldRevisit: !values.wouldRevisit })} /> : null}
          </View>
          <View style={styles.field}>
            <FieldLabel>{tx('Not', 'Note')}</FieldLabel>
            <AppInput
              style={[styles.input, styles.noteInput]}
              value={values.note}
              onChangeText={(note) => update({ note })}
              multiline
              placeholder={tx('Kim önerdi, neden eklendi, nerede kaldım…', 'Who recommended it, why, where I left off…')}
            />
          </View>
          {error ? (
            <View style={styles.errorBox} accessibilityLiveRegion="polite">
              <Text style={styles.errorText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{error}</Text>
            </View>
          ) : null}
        </ScrollView>
        <View style={styles.formFooter}>
          <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" style={styles.flex1} onPress={requestClose} />
          <AppButton title={isEdit ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} style={styles.flex1} onPress={submit} />
        </View>
      </KeyboardAvoidingView>
      <DateTimePickerModal
        isVisible={pickerField !== null}
        mode="datetime"
        date={new Date((pickerField && values[pickerField]) || Date.now())}
        onConfirm={(date) => {
          const field = pickerField;
          setPickerField(null);
          if (field) setDate(field, date.getTime());
        }}
        onCancel={() => setPickerField(null)}
        locale={locale}
      />
    </SafeAreaView>
    </Modal>
  );
}
