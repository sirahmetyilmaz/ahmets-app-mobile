import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, View } from 'react-native';

import {
  BOOK_MAX_PAGE,
  BOOK_QUICK_PAGE_STEP,
  getBookReadingProgress,
  getBookStatusLabel,
  formatDateShort,
  normalizeBookCurrentPage,
  readBookCurrentPage,
  type BookItem,
  type BookStatus,
  BOOK_STATUSES,
} from '@/components/screens/kitaplik/KitaplikScreenModel';
import { kitaplikColors, statusColors, styles } from '@/components/screens/kitaplik/KitaplikScreenStyles';
import { FieldLabel, SheetButton, StatusSegment } from '@/components/screens/kitaplik/KitaplikUi';
import { AppButton } from '@/components/ui/AppButton';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';

type BookCardProps = {
  book: BookItem;
  hasCoverError: boolean;
  onCoverError: (bookId: string) => void;
  onPress: (book: BookItem) => void;
  onCycleStatus: (bookId: string) => void;
  onOpenMenu: (bookId: string) => void;
  /** "+10 sayfa". */
  onAddPages: (bookId: string, delta: number) => void;
  /** "Okudum yap" once the last page is reached (asked, never automatic). */
  onFinish: (bookId: string) => void;
};

const formatPace = (pagesPerDay: number, locale: string) => pagesPerDay.toLocaleString(locale, { maximumFractionDigits: pagesPerDay < 10 ? 1 : 0 });
const formatFinishDate = (value: number, locale: string) => new Date(value).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });

export const BookCard = React.memo(function BookCard({ book, hasCoverError, onCoverError, onPress, onCycleStatus, onOpenMenu, onAddPages, onFinish }: BookCardProps) {
  const { tx } = useLanguage();
  const canRate = book.status !== 'Okuyacağım';
  const colors = statusColors(book.status);
  const statusLabel = getBookStatusLabel(book.status, tx);
  const progress = getBookReadingProgress(book);
  const showProgress = book.status === 'Okuyorum';
  const progressText = progress.currentPage
    ? `${progress.currentPage}${progress.pageCount ? ` / ${progress.pageCount}` : ''} ${tx('sayfa', 'pages')}${progress.percent !== undefined ? ` · %${progress.percent}` : ''}`
    : progress.pageCount ? tx(`${progress.pageCount} sayfa · henüz sayfa girilmedi`, `${progress.pageCount} pages · no page yet`) : tx('Kaldığın sayfa: ⋯ menüsünden gir', 'Set your page from the ⋯ menu');
  return (
    <Pressable
      onPress={() => onPress(book)}
      onLongPress={() => onOpenMenu(book.id)}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}
      accessibilityRole="button"
      accessibilityLabel={`${book.title}${book.author ? `, ${book.author}` : ''}, ${statusLabel}`}
      accessibilityHint={tx('Düzenlemek için dokun, işlemler için basılı tut', 'Tap to edit, long press for actions')}
    >
      {book.coverUrl && !hasCoverError ? (
        <ExpoImage
          source={{ uri: book.coverUrl }}
          style={styles.cover}
          contentFit="cover"
          transition={0}
          cachePolicy="memory-disk"
          onError={() => onCoverError(book.id)}
        />
      ) : (
        <View style={[styles.cover, styles.coverFallback]}>
          <Ionicons name="book-outline" size={20} color={kitaplikColors.textMuted} />
        </View>
      )}
      <View style={styles.cardBody}>
        <Text style={styles.cardTitle} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{book.title}</Text>
        {book.author ? <Text style={styles.cardAuthor} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{book.author}</Text> : null}
        <View style={styles.cardMetaRow}>
          <Pressable
            onPress={() => onCycleStatus(book.id)}
            hitSlop={6}
            style={({ pressed }) => [styles.statusPill, { backgroundColor: colors.backgroundColor, borderColor: colors.borderColor }, pressed ? styles.pressed : null]}
            accessibilityRole="button"
            accessibilityLabel={tx(`Durum: ${statusLabel}. Sıradaki duruma geç`, `Status: ${statusLabel}. Switch to next status`)}
          >
            <Text style={[styles.statusPillText, { color: colors.color }]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{statusLabel}</Text>
            <Ionicons name="sync-outline" size={12} color={colors.color} />
          </Pressable>
          {canRate && book.personalRating ? (
            <View style={styles.metaChip}>
              <Ionicons name="star" size={12} color={kitaplikColors.rating} />
              <Text style={[styles.metaChipText, styles.ratingText]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{book.personalRating}</Text>
            </View>
          ) : null}
          {book.isFavorite ? (
            <View style={styles.metaChip} accessibilityLabel={tx('Favori', 'Favorite')}>
              <Ionicons name="heart" size={12} color={kitaplikColors.favorite} />
            </View>
          ) : null}
          {canRate && book.wouldRevisit ? (
            <View style={styles.metaChip}>
              <Text style={styles.metaChipText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Tekrar okurum', 'Read again')}</Text>
            </View>
          ) : null}
        </View>
        {showProgress ? (
          <View style={styles.progressBlock}>
            {progress.percent !== undefined ? (
              <View
                style={styles.readingTrack}
                accessibilityRole="progressbar"
                accessibilityLabel={tx('Okuma ilerlemesi', 'Reading progress')}
                accessibilityValue={{ min: 0, max: 100, now: progress.percent }}
              >
                <View style={[styles.readingFill, { width: `${progress.percent}%` }]} />
              </View>
            ) : null}
            <View style={styles.progressRow}>
              <Text style={styles.progressText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{progressText}</Text>
              {!progress.reachedEnd ? (
                <Pressable
                  onPress={() => {
                    haptic('light');
                    onAddPages(book.id, BOOK_QUICK_PAGE_STEP);
                  }}
                  hitSlop={6}
                  style={({ pressed }) => [styles.pageButton, pressed ? styles.pressed : null]}
                  accessibilityRole="button"
                  accessibilityLabel={tx(`${book.title}: ${BOOK_QUICK_PAGE_STEP} sayfa ekle`, `${book.title}: add ${BOOK_QUICK_PAGE_STEP} pages`)}
                >
                  <Text style={styles.pageButtonText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx(`+${BOOK_QUICK_PAGE_STEP} sayfa`, `+${BOOK_QUICK_PAGE_STEP} pages`)}</Text>
                </Pressable>
              ) : null}
            </View>
            {progress.reachedEnd ? (
              <View style={styles.progressRow}>
                <Text style={styles.progressDoneText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Son sayfaya geldin.', 'You reached the last page.')}</Text>
                <Pressable
                  onPress={() => onFinish(book.id)}
                  hitSlop={6}
                  style={({ pressed }) => [styles.pageButton, styles.pageButtonDone, pressed ? styles.pressed : null]}
                  accessibilityRole="button"
                >
                  <Text style={[styles.pageButtonText, styles.pageButtonDoneText]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('“Okudum” yap', 'Mark as read')}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}
        {book.note ? <Text style={styles.cardNote} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{book.note}</Text> : null}
      </View>
      <AppIconButton
        onPress={() => onOpenMenu(book.id)}
        accessibilityLabel={tx(`${book.title} işlemleri`, `${book.title} actions`)}
        icon={<Ionicons name="ellipsis-horizontal" size={20} color={kitaplikColors.textSecondary} />}
      />
    </Pressable>
  );
});

export type BookMenuAction =
  | { type: 'edit' }
  | { type: 'status'; status: BookStatus }
  | { type: 'date'; field: 'startedAt' | 'finishedAt' }
  | { type: 'clearDate'; field: 'startedAt' | 'finishedAt' }
  | { type: 'toggle'; field: 'isFavorite' | 'wouldRevisit' }
  | { type: 'page' }
  | { type: 'delete' };

/**
 * "Kaldığım sayfa" sheet: set / clear the current page, with pace and estimated finish.
 * `onSave(undefined)` clears the page. Validation: whole number 1–100000 and ≤ page count.
 */
export function BookPageSheet({ book, onClose, onSave }: { book: BookItem | null; onClose: () => void; onSave: (bookId: string, page: number | undefined) => void }) {
  const { tx, language } = useLanguage();
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const bookId = book?.id;
  const storedPage = book ? readBookCurrentPage(book) : undefined;
  useEffect(() => {
    setDraft(storedPage ? String(storedPage) : '');
    setError('');
  }, [bookId, storedPage]);

  const progress = book ? getBookReadingProgress(book) : null;
  const save = () => {
    if (!book) return;
    const text = draft.trim();
    if (!text) {
      onSave(book.id, undefined);
      return;
    }
    const page = normalizeBookCurrentPage(text);
    if (!page) {
      setError(tx(`Sayfa 1 ile ${BOOK_MAX_PAGE} arasında bir tam sayı olmalı.`, `The page must be a whole number between 1 and ${BOOK_MAX_PAGE}.`));
      return;
    }
    if (book.pageCount && page > book.pageCount) {
      setError(tx(`Bu kitap ${book.pageCount} sayfa; en fazla ${book.pageCount} girilebilir.`, `This book has ${book.pageCount} pages; enter at most ${book.pageCount}.`));
      return;
    }
    onSave(book.id, page);
  };

  return (
    <Modal animationType="fade" transparent visible={book !== null} onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.sheetOverlay}>
          <Pressable style={styles.modalBackdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel={tx('Kapat', 'Close')} />
          {book && progress ? (
            <View style={styles.sheetCard}>
              <Text style={styles.sheetTitle} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{book.title}</Text>
              <View style={styles.pageSheetBody}>
                <FieldLabel>{book.pageCount ? tx(`Kaldığım sayfa (1–${book.pageCount})`, `Current page (1–${book.pageCount})`) : tx('Kaldığım sayfa', 'Current page')}</FieldLabel>
                <AppInput
                  style={styles.input}
                  value={draft}
                  onChangeText={(value) => {
                    setDraft(value.replace(/\D/g, ''));
                    setError('');
                  }}
                  onSubmitEditing={save}
                  keyboardType="number-pad"
                  returnKeyType="done"
                  maxLength={6}
                  placeholder={tx('ör. 120', 'e.g. 120')}
                  accessibilityLabel={tx('Kaldığım sayfa', 'Current page')}
                />
                {error ? <Text style={styles.errorText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{error}</Text> : null}
                {progress.pagesPerDay ? (
                  <Text style={styles.pageSheetHint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                    {tx(`Günde ~${formatPace(progress.pagesPerDay, locale)} sayfa`, `~${formatPace(progress.pagesPerDay, locale)} pages/day`)}
                    {progress.estimatedFinishAt ? tx(` · tahmini bitiş ${formatFinishDate(progress.estimatedFinishAt, locale)}`, ` · estimated finish ${formatFinishDate(progress.estimatedFinishAt, locale)}`) : ''}
                  </Text>
                ) : null}
                {!book.pageCount ? (
                  <Text style={styles.pageSheetHint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Sayfa sayısını “Düzenle”den eklersen yüzde ve tahmini bitiş görünür.', 'Add the page count via “Edit” to see the percentage and estimated finish.')}</Text>
                ) : null}
                {book.status === 'Okuyacağım' ? (
                  <Text style={styles.pageSheetHint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Kaydedince durum “Okuyorum” olur.', 'Saving sets the status to “Reading”.')}</Text>
                ) : null}
                <View style={styles.pageSheetActions}>
                  <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" size="sm" onPress={onClose} />
                  {storedPage ? <AppButton title={tx('Sayfayı sil', 'Clear page')} variant="secondary" size="sm" onPress={() => onSave(book.id, undefined)} /> : null}
                  <AppButton title={tx('Kaydet', 'Save')} size="sm" onPress={save} />
                </View>
              </View>
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** The card's "⋯" menu as a bottom sheet (same pattern as the Home checklist sheet). */
export function BookActionSheet({ book, onClose, onAction }: { book: BookItem | null; onClose: () => void; onAction: (book: BookItem, action: BookMenuAction) => void }) {
  const { tx, language } = useLanguage();
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  const run = (action: BookMenuAction) => {
    if (!book) return;
    onClose();
    onAction(book, action);
  };
  return (
    <Modal animationType="fade" transparent visible={book !== null} onRequestClose={onClose}>
      <View style={styles.sheetOverlay}>
        <Pressable style={styles.modalBackdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel={tx('Kapat', 'Close')} />
        {book ? (
          <View style={styles.sheetCard}>
            <Text style={styles.sheetTitle} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{book.title}</Text>
            <View style={styles.sheetStatusRow}>
              <StatusSegment
                options={BOOK_STATUSES}
                value={book.status}
                labelFor={(status) => getBookStatusLabel(status, tx)}
                onChange={(status) => run({ type: 'status', status })}
              />
            </View>
            <SheetButton icon="create-outline" label={tx('Düzenle (not, puan, bilgiler)', 'Edit (note, rating, details)')} onPress={() => run({ type: 'edit' })} />
            {book.status !== 'Okudum' || readBookCurrentPage(book) ? (
              <SheetButton
                icon="bookmark-outline"
                label={tx('Kaldığım sayfa', 'Current page')}
                meta={readBookCurrentPage(book) ? `${readBookCurrentPage(book)}${book.pageCount ? ` / ${book.pageCount}` : ''}` : tx('Gir', 'Set')}
                onPress={() => run({ type: 'page' })}
              />
            ) : null}
            <SheetButton
              icon="play-outline"
              label={tx('Başlama tarihi', 'Start date')}
              meta={book.startedAt ? formatDateShort(book.startedAt, locale) : tx('Ekle', 'Add')}
              onPress={() => run({ type: 'date', field: 'startedAt' })}
            />
            <SheetButton
              icon="flag-outline"
              label={tx('Bitiş tarihi', 'Finish date')}
              meta={book.finishedAt ? formatDateShort(book.finishedAt, locale) : tx('Ekle', 'Add')}
              onPress={() => run({ type: 'date', field: 'finishedAt' })}
            />
            {book.startedAt ? <SheetButton icon="close-circle-outline" label={tx('Başlama tarihini sil', 'Clear start date')} onPress={() => run({ type: 'clearDate', field: 'startedAt' })} /> : null}
            {book.finishedAt ? <SheetButton icon="close-circle-outline" label={tx('Bitiş tarihini sil', 'Clear finish date')} onPress={() => run({ type: 'clearDate', field: 'finishedAt' })} /> : null}
            <SheetButton icon={book.isFavorite ? 'heart' : 'heart-outline'} label={book.isFavorite ? tx('Favoriden çıkar', 'Remove favorite') : tx('Favori yap', 'Mark favorite')} onPress={() => run({ type: 'toggle', field: 'isFavorite' })} />
            {book.status !== 'Okuyacağım' ? (
              <SheetButton icon="repeat-outline" label={book.wouldRevisit ? tx('“Tekrar okurum”u kaldır', 'Unmark “read again”') : tx('Tekrar okurum', 'Read again')} onPress={() => run({ type: 'toggle', field: 'wouldRevisit' })} />
            ) : null}
            <SheetButton icon="trash-outline" label={tx('Sil', 'Delete')} danger onPress={() => run({ type: 'delete' })} />
          </View>
        ) : null}
      </View>
    </Modal>
  );
}
