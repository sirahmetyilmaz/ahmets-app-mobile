import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React from 'react';
import { Modal, Pressable, Text, View } from 'react-native';

import { getBookStatusLabel, formatDateShort, type BookItem, type BookStatus, BOOK_STATUSES } from '@/components/screens/kitaplik/KitaplikScreenModel';
import { kitaplikColors, statusColors, styles } from '@/components/screens/kitaplik/KitaplikScreenStyles';
import { SheetButton, StatusSegment } from '@/components/screens/kitaplik/KitaplikUi';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';

type BookCardProps = {
  book: BookItem;
  hasCoverError: boolean;
  onCoverError: (bookId: string) => void;
  onPress: (book: BookItem) => void;
  onCycleStatus: (bookId: string) => void;
  onOpenMenu: (bookId: string) => void;
};

export const BookCard = React.memo(function BookCard({ book, hasCoverError, onCoverError, onPress, onCycleStatus, onOpenMenu }: BookCardProps) {
  const { tx } = useLanguage();
  const canRate = book.status !== 'Okuyacağım';
  const colors = statusColors(book.status);
  const statusLabel = getBookStatusLabel(book.status, tx);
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
  | { type: 'delete' };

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
