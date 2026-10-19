import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BOOK_CATEGORY_PRESETS, DISCOVER_SUBJECTS, bookIdentityKey, discoverBooks, type BookSuggestion, type CoverLanguage } from '@/components/screens/kitaplik/KitaplikScreenModel';
import { kitaplikColors, styles } from '@/components/screens/kitaplik/KitaplikScreenStyles';
import { KChip } from '@/components/screens/kitaplik/KitaplikUi';
import { AppButton } from '@/components/ui/AppButton';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';

type DiscoverSheetProps = {
  visible: boolean;
  initialSubject: string;
  coverLanguage: CoverLanguage;
  libraryKeys: Set<string>;
  onCoverLanguageChange: (value: CoverLanguage) => void;
  onSubjectChange: (subject: string) => void;
  onAdd: (item: BookSuggestion, subject: string) => void;
  onEditAndAdd: (item: BookSuggestion, subject: string) => void;
  onClose: () => void;
};

export function DiscoverSheet(props: DiscoverSheetProps) {
  return props.visible ? <DiscoverBody {...props} /> : null;
}

function DiscoverBody({ initialSubject, coverLanguage, libraryKeys, onCoverLanguageChange, onSubjectChange, onAdd, onEditAndAdd, onClose }: DiscoverSheetProps) {
  const { tx, translateText } = useLanguage();
  const [subject, setSubject] = useState(DISCOVER_SUBJECTS[initialSubject] ? initialSubject : BOOK_CATEGORY_PRESETS[0]);
  const [offset, setOffset] = useState(0);
  const [results, setResults] = useState<BookSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const requestRef = useRef<AbortController | null>(null);

  const load = useCallback(async (nextSubject: string, nextOffset: number, language: CoverLanguage) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setStatus('');
    try {
      const rows = await discoverBooks(nextSubject, language, nextOffset, controller.signal);
      if (controller.signal.aborted) return;
      setResults(rows);
      if (!rows.length) setStatus(tx('Bu konu için sonuç bulunamadı.', 'No results for this subject.'));
    } catch {
      if (controller.signal.aborted) return;
      setResults([]);
      setStatus(tx('Öneriler alınamadı (bağlantı?). Biraz sonra tekrar dene.', 'Could not load suggestions (connection?). Try again later.'));
    } finally {
      if (requestRef.current === controller) setLoading(false);
    }
  }, [tx]);

  useEffect(() => {
    void load(subject, offset, coverLanguage);
  }, [coverLanguage, load, offset, subject]);
  useEffect(() => () => requestRef.current?.abort(), []);

  const languageOptions: { key: CoverLanguage; label: string }[] = [
    { key: 'all', label: tx('Tüm diller', 'All languages') },
    { key: 'tur', label: tx('Türkçe', 'Turkish') },
    { key: 'eng', label: tx('İngilizce', 'English') },
  ];

  const header = (
    <View style={styles.headerBlock}>
      <Text style={styles.hintText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
        {tx('Bir konu seç; Google Books ve Open Library’den öneriler gelir. “Ekle” kitabı Okuyacağım listesine koyar.', 'Pick a subject to get suggestions from Google Books and Open Library. “Add” puts the book on your To Read list.')}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipScrollRow}>
        {BOOK_CATEGORY_PRESETS.map((preset) => (
          <KChip
            key={preset}
            label={translateText(preset)}
            active={subject === preset}
            onPress={() => {
              setSubject(preset);
              setOffset(0);
              onSubjectChange(preset);
            }}
          />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipScrollRow}>
        {languageOptions.map((option) => (
          <KChip key={option.key} label={option.label} active={coverLanguage === option.key} onPress={() => onCoverLanguageChange(option.key)} />
        ))}
      </ScrollView>
      {loading ? <ActivityIndicator color={kitaplikColors.accent} style={styles.loadingIndicator} /> : null}
      {status ? <Text style={styles.mutedText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{status}</Text> : null}
    </View>
  );

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent>
      <SafeAreaView style={styles.formScreen} edges={['top', 'bottom']}>
        <View style={styles.formHeader}>
          <AppIconButton onPress={onClose} accessibilityLabel={tx('Kapat', 'Close')} icon={<Ionicons name="close" size={24} color={kitaplikColors.textPrimary} />} />
          <Text style={styles.formHeaderTitle} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Keşfet', 'Discover')}</Text>
          <AppIconButton
            onPress={() => setOffset((current) => (current >= 60 ? 0 : current + 20))}
            disabled={loading}
            accessibilityLabel={tx('Başka öneriler', 'More suggestions')}
            icon={<Ionicons name="refresh" size={22} color={kitaplikColors.accent} />}
          />
        </View>
        <FlatList
          data={results}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.formContent}
          ListHeaderComponent={header}
          ListFooterComponent={results.length ? (
            <AppButton title={tx('Başka öneriler', 'More suggestions')} variant="secondary" onPress={() => setOffset((current) => (current >= 60 ? 0 : current + 20))} disabled={loading} />
          ) : null}
          renderItem={({ item }) => {
            const inLibrary = libraryKeys.has(bookIdentityKey(item.title, item.author));
            return (
              <View style={styles.discoverItem}>
                {item.coverUrl ? (
                  <ExpoImage source={{ uri: item.coverUrl }} style={styles.cover} contentFit="cover" cachePolicy="memory-disk" />
                ) : (
                  <View style={[styles.cover, styles.coverFallback]}>
                    <Ionicons name="book-outline" size={20} color={kitaplikColors.textMuted} />
                  </View>
                )}
                <View style={styles.discoverBody}>
                  <Text style={styles.cardTitle} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{item.title}</Text>
                  <Text style={styles.mutedText} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                    {[item.author, item.year, item.pageCount ? tx(`${item.pageCount} s.`, `${item.pageCount} p.`) : ''].filter(Boolean).join(' • ') || item.source}
                  </Text>
                  <View style={styles.discoverActions}>
                    {inLibrary ? (
                      <View style={styles.metaChip}>
                        <Ionicons name="checkmark" size={14} color={kitaplikColors.success} />
                        <Text style={styles.metaChipText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Listede', 'In library')}</Text>
                      </View>
                    ) : (
                      <>
                        <Pressable
                          onPress={() => onAdd(item, subject)}
                          style={({ pressed }) => [styles.smallButton, styles.smallButtonPrimary, pressed ? styles.pressed : null]}
                          accessibilityRole="button"
                          accessibilityLabel={tx(`${item.title} ekle`, `Add ${item.title}`)}
                        >
                          <Ionicons name="add" size={16} color={kitaplikColors.textPrimary} />
                          <Text style={[styles.smallButtonText, styles.smallButtonTextPrimary]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Ekle', 'Add')}</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => onEditAndAdd(item, subject)}
                          style={({ pressed }) => [styles.smallButton, pressed ? styles.pressed : null]}
                          accessibilityRole="button"
                        >
                          <Text style={styles.smallButtonText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Düzenleyip ekle', 'Edit & add')}</Text>
                        </Pressable>
                      </>
                    )}
                  </View>
                </View>
              </View>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}
