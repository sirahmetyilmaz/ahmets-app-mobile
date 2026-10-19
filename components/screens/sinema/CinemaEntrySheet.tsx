import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

import { AppButton } from '@/components/ui/AppButton';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { useLanguage } from '@/context/LanguageContext';

import {
  CINEMA_STATUSES,
  CinemaServiceError,
  fetchOmdbDetail,
  formatCinemaDate,
  isDisplayableCover,
  isSameDay,
  normalizeCinemaItem,
  normalizeCinemaRating,
  pickedDateToTimestamp,
  searchOmdb,
  statusEnglish,
  type CinemaItem,
  type CinemaStatus,
  type CinemaSuggestion,
  type CinemaType,
} from './cinemaModel';
import { Chip, CinemaSheet, FieldLabel, SText } from './SinemaUi';
import { sinemaColors, styles } from './sinemaStyles';

type FormState = {
  title: string;
  category: CinemaType;
  status: CinemaStatus;
  year: string;
  duration: string;
  genre: string;
  imdbRating: string;
  coverUrl: string;
  note: string;
  rating: string;
  isFavorite: boolean;
  wouldRevisit: boolean;
  startedAt?: number;
  finishedAt?: number;
  imdbId?: string;
  tmdbId?: number;
  tmdbType?: 'movie' | 'tv';
};

const emptyForm = (): FormState => ({
  title: '', category: 'Film', status: 'İzleyeceğim', year: '', duration: '', genre: '', imdbRating: '', coverUrl: '', note: '',
  rating: '', isFavorite: false, wouldRevisit: false,
});

const formFromItem = (item: Partial<CinemaItem>): FormState => ({
  ...emptyForm(),
  title: item.title || '',
  category: item.category === 'Dizi' ? 'Dizi' : 'Film',
  status: item.status && CINEMA_STATUSES.includes(item.status) ? item.status : 'İzleyeceğim',
  year: item.year || '',
  duration: item.duration || '',
  genre: item.genre || '',
  imdbRating: item.imdbRating || '',
  coverUrl: item.coverUrl || '',
  note: item.note || '',
  rating: typeof item.personalRating === 'number' ? String(item.personalRating) : '',
  isFavorite: Boolean(item.isFavorite),
  wouldRevisit: Boolean(item.wouldRevisit),
  startedAt: item.startedAt,
  finishedAt: item.finishedAt,
  imdbId: item.imdbId,
  tmdbId: item.tmdbId,
  tmdbType: item.tmdbType,
});

const todayNoon = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0).getTime();
};

export type CinemaEntrySheetProps = {
  visible: boolean;
  editing: CinemaItem | null;
  prefill: Partial<CinemaItem> | null;
  items: CinemaItem[];
  onClose: () => void;
  onSubmit: (item: CinemaItem, previous: CinemaItem | null) => void;
};

export function CinemaEntrySheet({ visible, editing, prefill, items, onClose, onSubmit }: CinemaEntrySheetProps) {
  const { tx } = useLanguage();
  const [form, setForm] = useState<FormState>(emptyForm);
  const [error, setError] = useState('');
  const [search, setSearch] = useState<{ loading: boolean; message: string; results: CinemaSuggestion[] }>({ loading: false, message: '', results: [] });
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [datePicker, setDatePicker] = useState<'start' | 'finish' | null>(null);
  const requestRef = useRef(0);
  const isEdit = Boolean(editing);

  useEffect(() => {
    if (!visible) return;
    requestRef.current += 1;
    setError('');
    setPickedKey(null);
    setSearch({ loading: false, message: '', results: [] });
    setDatePicker(null);
    if (editing) {
      setForm(formFromItem(editing));
      setDetailsOpen(true);
    } else if (prefill) {
      setForm(formFromItem(prefill));
      setDetailsOpen(Boolean(prefill.year || prefill.genre));
    } else {
      setForm(emptyForm());
      setDetailsOpen(false);
    }
  }, [visible, editing, prefill]);

  const update = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));

  const setStatus = (status: CinemaStatus) => setForm((current) => {
    if (current.status === status) return current;
    return {
      ...current,
      status,
      // Visible defaults the user can change or clear; nothing is stored until "Kaydet".
      startedAt: status === 'İzliyorum' && !current.startedAt ? todayNoon() : current.startedAt,
      finishedAt: status === 'İzledim' && !current.finishedAt ? todayNoon() : current.finishedAt,
    };
  });

  const runSearch = async () => {
    const query = form.title.trim();
    if (query.length < 2) {
      setSearch({ loading: false, message: tx('Aramak için en az 2 karakter yaz.', 'Type at least 2 characters to search.'), results: [] });
      return;
    }
    const requestId = ++requestRef.current;
    setSearch({ loading: true, message: '', results: [] });
    try {
      const results = await searchOmdb(query, tx);
      if (requestId !== requestRef.current) return;
      setSearch({ loading: false, message: results.length ? '' : tx('Sonuç bulunamadı. Bilgileri elle girebilirsin.', 'No results. You can fill in the details manually.'), results });
    } catch (searchError) {
      if (requestId !== requestRef.current) return;
      setSearch({ loading: false, message: searchError instanceof CinemaServiceError ? searchError.message : tx('Arama yapılamadı.', 'Search failed.'), results: [] });
    }
  };

  const pickResult = async (result: CinemaSuggestion) => {
    setPickedKey(result.key);
    const fillEmptyOnly = isEdit;
    const take = (current: FormState, field: keyof FormState, value: string | undefined) =>
      (value && (!fillEmptyOnly || !String(current[field] || '').trim()) ? value : current[field]) as string;
    setForm((current) => ({
      ...current,
      title: fillEmptyOnly ? current.title : result.title,
      category: fillEmptyOnly ? current.category : result.category,
      year: take(current, 'year', result.year),
      coverUrl: take(current, 'coverUrl', result.poster),
      imdbId: result.imdbId || current.imdbId,
    }));
    setDetailsOpen(true);
    if (!result.imdbId) return;
    const requestId = ++requestRef.current;
    setSearch((current) => ({ ...current, loading: true, message: tx('Ayrıntılar alınıyor…', 'Fetching details…') }));
    try {
      const fill = await fetchOmdbDetail(result.imdbId, result.category, tx);
      if (requestId !== requestRef.current) return;
      setForm((current) => ({
        ...current,
        year: take(current, 'year', fill.year),
        duration: take(current, 'duration', fill.duration),
        genre: take(current, 'genre', fill.genre),
        imdbRating: take(current, 'imdbRating', fill.imdbRating),
        coverUrl: take(current, 'coverUrl', fill.coverUrl),
      }));
      setSearch((current) => ({ ...current, loading: false, message: tx('Bilgiler forma işlendi. Kontrol edip kaydet.', 'Details filled in. Check and save.') }));
    } catch {
      if (requestId !== requestRef.current) return;
      setSearch((current) => ({ ...current, loading: false, message: tx('Ayrıntılar alınamadı; elle tamamlayabilirsin.', 'Could not fetch details; fill them in manually.') }));
    }
  };

  const ratingVisible = form.status !== 'İzleyeceğim';

  const submit = () => {
    const title = form.title.trim();
    if (!title) {
      setError(tx('Film veya dizi adını yaz.', 'Enter a movie or series name.'));
      return;
    }
    const ratingText = form.rating.trim();
    const useRating = ratingVisible || isEdit;
    const rating = useRating && ratingText ? normalizeCinemaRating(ratingText) : undefined;
    if (useRating && ratingText && rating === undefined) {
      setError(tx('Puan 0 ile 10 arasında bir sayı olmalı (ör. 8 veya 7,5).', 'Rating must be a number between 0 and 10.'));
      return;
    }
    const startedAt = form.status === 'İzleyeceğim' ? undefined : form.startedAt;
    const finishedAt = form.status === 'İzledim' ? form.finishedAt : undefined;
    if (startedAt && finishedAt && finishedAt < startedAt && !isSameDay(startedAt, finishedAt)) {
      setError(tx('Bitiş tarihi başlama tarihinden önce olamaz.', 'Finish date cannot be before the start date.'));
      return;
    }
    const base: Partial<CinemaItem> = editing ? { ...editing } : { id: `${Date.now()}`, createdAt: Date.now() };
    const next = normalizeCinemaItem({
      ...base,
      title,
      category: form.category,
      status: form.status,
      year: form.year,
      duration: form.duration,
      genre: form.genre,
      imdbRating: form.imdbRating,
      coverUrl: form.coverUrl,
      note: form.note,
      personalRating: rating,
      isFavorite: form.isFavorite,
      wouldRevisit: ratingVisible || isEdit ? form.wouldRevisit : false,
      startedAt,
      finishedAt,
      imdbId: form.imdbId,
      tmdbId: form.tmdbId,
      tmdbType: form.tmdbType,
    });
    if (!next) {
      setError(tx('Film veya dizi adını yaz.', 'Enter a movie or series name.'));
      return;
    }
    const duplicate = items.some((item) => item.id !== next.id
      && item.title.toLocaleLowerCase('tr-TR') === next.title.toLocaleLowerCase('tr-TR')
      && (item.year || '') === (next.year || '')
      && item.category === next.category);
    if (duplicate) {
      setError(tx('Aynı ad, yıl ve formatta bir kayıt zaten var.', 'An entry with the same name, year and type already exists.'));
      return;
    }
    onSubmit(next, editing);
  };

  const close = () => {
    requestRef.current += 1;
    onClose();
  };

  const pickerOriginal = datePicker === 'start' ? form.startedAt : datePicker === 'finish' ? form.finishedAt : undefined;

  const dateRow = (mode: 'start' | 'finish') => {
    const value = mode === 'start' ? form.startedAt : form.finishedAt;
    return (
      <View style={styles.field}>
        <FieldLabel>{mode === 'start' ? tx('Başlama tarihi', 'Start date') : tx('Bitiş tarihi', 'Finish date')}</FieldLabel>
        <View style={styles.dateRow}>
          <Pressable style={styles.flex1} onPress={() => setDatePicker(mode)} accessibilityRole="button" accessibilityLabel={mode === 'start' ? tx('Başlama tarihi seç', 'Pick start date') : tx('Bitiş tarihi seç', 'Pick finish date')}>
            <SText style={[styles.dateRowText, !value ? styles.dateRowPlaceholder : null]}>{value ? formatCinemaDate(value) : tx('Tarih seç', 'Pick a date')}</SText>
          </Pressable>
          {value ? (
            <AppIconButton
              onPress={() => update(mode === 'start' ? { startedAt: undefined } : { finishedAt: undefined })}
              accessibilityLabel={tx('Tarihi kaldır', 'Remove date')}
              icon={<Ionicons name="close-circle" size={20} color={sinemaColors.textMuted} />}
            />
          ) : (
            <AppIconButton onPress={() => setDatePicker(mode)} accessibilityLabel={tx('Tarih seç', 'Pick a date')} icon={<Ionicons name="calendar-outline" size={20} color={sinemaColors.accent} />} />
          )}
        </View>
      </View>
    );
  };

  return (
    <CinemaSheet
      visible={visible}
      title={isEdit ? tx('Kaydı düzenle', 'Edit entry') : tx('Film / dizi ekle', 'Add movie / series')}
      onClose={close}
      footer={(
        <>
          <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={close} style={styles.flex1} />
          <AppButton title={isEdit ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} onPress={submit} style={styles.flex1} />
        </>
      )}
    >
      <View style={styles.field}>
        <FieldLabel>{tx('Ad', 'Title')}</FieldLabel>
        <View style={styles.fieldRow}>
          <AppInput
            style={[styles.input, styles.flex1]}
            value={form.title}
            onChangeText={(value) => update({ title: value })}
            placeholder={tx('Film veya dizi adı', 'Movie or series name')}
            returnKeyType="search"
            onSubmitEditing={() => void runSearch()}
            autoCorrect={false}
          />
          <AppButton title={tx('Ara', 'Search')} variant="secondary" onPress={() => void runSearch()} loading={search.loading && !pickedKey} />
        </View>
        <SText style={[styles.hint, { marginTop: 6 }]}>
          {isEdit
            ? tx('Ararsan seçtiğin kayıt yalnızca boş alanları doldurur.', 'Picking a result only fills empty fields.')
            : tx('Önce ara ve listeden seç; bilgiler otomatik dolar. Bulamazsan elle doldur.', 'Search first and pick a result to fill details automatically.')}
        </SText>
      </View>

      {search.results.length > 0 ? (
        <View style={{ gap: 6 }}>
          {search.results.map((result) => (
            <Pressable
              key={result.key}
              style={({ pressed }) => [styles.resultRow, pickedKey === result.key ? styles.resultRowActive : null, pressed ? styles.pressed : null]}
              onPress={() => void pickResult(result)}
              accessibilityRole="button"
              accessibilityState={{ selected: pickedKey === result.key }}
            >
              {isDisplayableCover(result.poster) ? <ExpoImage source={{ uri: result.poster }} style={styles.resultPoster} contentFit="cover" /> : <View style={[styles.resultPoster, styles.posterFallback]}><Ionicons name="film-outline" size={16} color={sinemaColors.textMuted} /></View>}
              <View style={styles.flex1}>
                <SText style={styles.resultTitle} numberOfLines={2}>{result.title}</SText>
                <SText style={styles.resultMeta}>{[result.year, tx(result.category, result.category === 'Film' ? 'Movie' : 'Series')].filter(Boolean).join(' · ')}</SText>
              </View>
              {pickedKey === result.key ? <Ionicons name="checkmark-circle" size={20} color={sinemaColors.accent} /> : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      {search.message ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {search.loading ? <ActivityIndicator size="small" color={sinemaColors.accent} /> : null}
          <SText style={styles.hint}>{search.message}</SText>
        </View>
      ) : null}

      <View style={styles.field}>
        <FieldLabel>{tx('Format', 'Type')}</FieldLabel>
        <View style={styles.seg}>
          {(['Film', 'Dizi'] as const).map((value) => (
            <Chip key={value} label={tx(value, value === 'Film' ? 'Movie' : 'Series')} active={form.category === value} onPress={() => update({ category: value })} icon={value === 'Film' ? 'film-outline' : 'tv-outline'} />
          ))}
        </View>
      </View>

      <View style={styles.field}>
        <FieldLabel>{tx('Durum', 'Status')}</FieldLabel>
        <View style={styles.seg}>
          {CINEMA_STATUSES.map((value) => (
            <Chip key={value} label={tx(value, statusEnglish(value))} active={form.status === value} onPress={() => setStatus(value)} />
          ))}
        </View>
      </View>

      {form.status !== 'İzleyeceğim' ? dateRow('start') : null}
      {form.status === 'İzledim' ? dateRow('finish') : null}

      {ratingVisible ? (
        <View style={styles.field}>
          <FieldLabel>{tx('Puanım (0–10)', 'My rating (0–10)')}</FieldLabel>
          <AppInput style={styles.input} value={form.rating} onChangeText={(value) => update({ rating: value })} placeholder={tx('ör. 8,5', 'e.g. 8.5')} keyboardType="decimal-pad" />
        </View>
      ) : null}

      <View style={styles.seg}>
        <Chip label={tx('Favori', 'Favorite')} icon={form.isFavorite ? 'heart' : 'heart-outline'} active={form.isFavorite} onPress={() => update({ isFavorite: !form.isFavorite })} />
        {ratingVisible ? <Chip label={tx('Tekrar izlerim', 'Rewatch')} icon="repeat-outline" active={form.wouldRevisit} onPress={() => update({ wouldRevisit: !form.wouldRevisit })} /> : null}
      </View>

      <View style={styles.infoBox}>
        <Pressable style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36 }} onPress={() => setDetailsOpen((current) => !current)} accessibilityRole="button" accessibilityState={{ expanded: detailsOpen }}>
          <Ionicons name={detailsOpen ? 'chevron-down' : 'chevron-forward'} size={16} color={sinemaColors.textSecondary} />
          <SText style={styles.muted}>{tx('Ayrıntılar (yıl, süre, tür, IMDb, kapak)', 'Details (year, length, genre, IMDb, cover)')}</SText>
        </Pressable>
        {detailsOpen ? (
          <View style={{ gap: 10 }}>
            <View style={styles.fieldRow}>
              <View style={styles.flex1}>
                <FieldLabel>{form.category === 'Dizi' ? tx('Yayın yılı', 'Years') : tx('Yıl', 'Year')}</FieldLabel>
                <AppInput style={styles.input} value={form.year} onChangeText={(value) => update({ year: value })} placeholder={form.category === 'Dizi' ? '2017–2020' : '2014'} />
              </View>
              <View style={styles.flex1}>
                <FieldLabel>{form.category === 'Dizi' ? tx('Sezon', 'Seasons') : tx('Süre', 'Length')}</FieldLabel>
                <AppInput style={styles.input} value={form.duration} onChangeText={(value) => update({ duration: value })} placeholder={form.category === 'Dizi' ? tx('3 sezon', '3 seasons') : '2h 49min'} />
              </View>
            </View>
            <View style={styles.fieldRow}>
              <View style={styles.flex1}>
                <FieldLabel>{tx('Tür', 'Genre')}</FieldLabel>
                <AppInput style={styles.input} value={form.genre} onChangeText={(value) => update({ genre: value })} placeholder="Drama, Sci-Fi" />
              </View>
              <View style={styles.flex1}>
                <FieldLabel>IMDb</FieldLabel>
                <AppInput style={styles.input} value={form.imdbRating} onChangeText={(value) => update({ imdbRating: value })} placeholder="8.7" keyboardType="decimal-pad" />
              </View>
            </View>
            <View>
              <FieldLabel>{tx('Kapak görseli (URL)', 'Cover image (URL)')}</FieldLabel>
              <AppInput style={styles.input} value={form.coverUrl} onChangeText={(value) => update({ coverUrl: value })} placeholder="https://…" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
            </View>
          </View>
        ) : null}
      </View>

      <View style={styles.field}>
        <FieldLabel>{tx('Not', 'Note')}</FieldLabel>
        <AppInput style={[styles.input, styles.multiline]} value={form.note} onChangeText={(value) => update({ note: value })} placeholder={tx('Kim önerdi, neden eklendi, aklında kalanlar…', 'Who recommended it, why you added it…')} multiline />
      </View>

      {error ? <View style={styles.errorBox} accessibilityLiveRegion="polite"><SText style={styles.errorText}>{error}</SText></View> : null}

      <DateTimePickerModal
        isVisible={datePicker !== null}
        mode="date"
        date={new Date(pickerOriginal || Date.now())}
        minimumDate={datePicker === 'finish' && form.startedAt ? new Date(form.startedAt) : undefined}
        maximumDate={datePicker === 'start' && form.finishedAt && form.status === 'İzledim' ? new Date(form.finishedAt) : undefined}
        onCancel={() => setDatePicker(null)}
        onConfirm={(date) => {
          const mode = datePicker;
          setDatePicker(null);
          if (!mode) return;
          const timestamp = pickedDateToTimestamp(date, mode === 'start' ? form.startedAt : form.finishedAt);
          update(mode === 'start' ? { startedAt: timestamp } : { finishedAt: timestamp });
          setError('');
        }}
      />
    </CinemaSheet>
  );
}
