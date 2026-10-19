import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, View } from 'react-native';

import { getGoalPace, type BookStats } from '@/components/screens/kitaplik/KitaplikScreenModel';
import { styles } from '@/components/screens/kitaplik/KitaplikScreenStyles';
import { AppButton } from '@/components/ui/AppButton';
import { AppInput } from '@/components/ui/AppInput';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';

export function KitaplikStatsCard({ stats, total, goal, onEditGoal }: { stats: BookStats; total: number; goal?: number; onEditGoal: () => void }) {
  const { tx, translateText } = useLanguage();
  const pace = goal ? getGoalPace(goal, stats.readThisYear) : null;
  const paceText = pace
    ? pace.remaining
      ? `${tx(`${pace.remaining} kitap kaldı`, `${pace.remaining} books to go`)} • ${pace.diff >= 0
        ? (pace.diff ? tx(`plana göre ${pace.diff} önde`, `${pace.diff} ahead of plan`) : tx('tam zamanında', 'on track'))
        : tx(`plana göre ${-pace.diff} geride`, `${-pace.diff} behind plan`)}`
      : tx('Hedef tamamlandı 🎉', 'Goal reached 🎉')
    : '';
  return (
    <View style={styles.statsGrid} accessibilityLabel={tx('Kitaplık istatistikleri', 'Library statistics')}>
      <Pressable
        style={({ pressed }) => [styles.statTile, styles.statTileGoal, pressed ? styles.pressed : null]}
        onPress={onEditGoal}
        accessibilityRole="button"
        accessibilityLabel={goal
          ? tx(`${stats.currentYear} hedefi: ${goal} kitabın ${stats.readThisYear} tanesi okundu. Düzenle`, `${stats.currentYear} goal: ${stats.readThisYear} of ${goal} books read. Edit`)
          : tx(`Bu yıl ${stats.readThisYear} kitap bitirildi. Yıllık hedef belirle`, `${stats.readThisYear} books finished this year. Set a yearly goal`)}
      >
        <View style={styles.goalHeaderRow}>
          <Text style={styles.statLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx(`${stats.currentYear} okuma hedefi`, `${stats.currentYear} reading goal`)}</Text>
          <Text style={styles.linkText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{goal ? tx('Düzenle', 'Edit') : tx('Hedef belirle', 'Set goal')}</Text>
        </View>
        {goal && pace ? (
          <>
            <Text style={styles.statValue} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {stats.readThisYear}<Text style={styles.statOf}> / {goal}</Text>
            </Text>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${pace.percent}%` }]} />
            </View>
            <Text style={styles.statHint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{paceText}</Text>
          </>
        ) : (
          <>
            <Text style={styles.statValue} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{stats.readThisYear}</Text>
            <Text style={styles.statHint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx(`Bu yıl bitirilen • bu ay ${stats.readThisMonth}`, `Finished this year • this month ${stats.readThisMonth}`)}</Text>
          </>
        )}
      </Pressable>
      <View style={styles.statTile}>
        <Text style={styles.statLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Toplam kitap', 'Total books')}</Text>
        <Text style={styles.statValue} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{total}</Text>
        <Text style={styles.statHint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
          {tx(`${stats.byStatus['Okuyacağım']} okunacak • ${stats.byStatus.Okuyorum} okunuyor • ${stats.byStatus.Okudum} okundu`, `${stats.byStatus['Okuyacağım']} to read • ${stats.byStatus.Okuyorum} reading • ${stats.byStatus.Okudum} read`)}
        </Text>
      </View>
      <View style={styles.statTile}>
        <Text style={styles.statLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('Ortalama puanım', 'My average rating')}</Text>
        <Text style={styles.statValue} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{stats.averageRating ?? '–'}</Text>
        <Text style={styles.statHint} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx(`${stats.ratingCount} puanlı kitap`, `${stats.ratingCount} rated books`)}</Text>
      </View>
      {stats.topCategories.length ? (
        <View style={[styles.statTile, styles.statTileGoal]}>
          <Text style={styles.statLabel} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx('En çok okunan türler', 'Top categories')}</Text>
          <Text style={styles.statValueSmall} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{stats.topCategories.map((name) => translateText(name)).join(', ')}</Text>
        </View>
      ) : null}
    </View>
  );
}

export function GoalModal({
  visible,
  year,
  currentGoal,
  readThisYear,
  onClose,
  onSave,
}: {
  visible: boolean;
  year: number;
  currentGoal?: number;
  readThisYear: number;
  onClose: () => void;
  onSave: (value: number | undefined) => void;
}) {
  const { tx } = useLanguage();
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!visible) return;
    setInput(currentGoal ? String(currentGoal) : '');
    setError('');
  }, [currentGoal, visible]);

  const submit = () => {
    const numeric = Number(input.trim());
    if (!Number.isFinite(numeric) || numeric < 1 || numeric > 10000) {
      setError(tx('Hedef 1 ile 10000 arasında bir sayı olmalı.', 'The goal must be a number between 1 and 10000.'));
      return;
    }
    onSave(Math.round(numeric));
  };

  return (
    <Modal animationType="fade" transparent visible={visible} onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={styles.flex1} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalOverlay}>
          <Pressable style={styles.modalBackdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel={tx('Kapat', 'Close')} />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle} accessibilityRole="header" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{tx(`${year} okuma hedefi`, `${year} reading goal`)}</Text>
            <Text style={styles.hintText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {tx(
                `Bu yıl kaç kitap okumak istiyorsun? İlerleme, bitiş tarihi ${year} olan “Okudum” kitaplardan hesaplanır (şu an ${readThisYear}). Hedef web ile eşitlenir.`,
                `How many books do you want to read this year? Progress counts “Read” books finished in ${year} (now ${readThisYear}). Syncs with the web app.`,
              )}
            </Text>
            <AppInput
              style={styles.input}
              value={input}
              onChangeText={(value) => { setError(''); setInput(value.replace(/[^\d]/g, '')); }}
              keyboardType="number-pad"
              placeholder="24"
              autoFocus
              onSubmitEditing={submit}
            />
            {error ? <Text style={styles.errorText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{error}</Text> : null}
            <View style={styles.modalButtonRow}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" style={styles.modalButtonHalf} onPress={onClose} />
              <AppButton title={tx('Kaydet', 'Save')} style={styles.modalButtonHalf} onPress={submit} />
            </View>
            {currentGoal ? <AppButton title={tx('Hedefi kaldır', 'Remove goal')} variant="secondary" size="sm" onPress={() => onSave(undefined)} /> : null}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
