import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useMemo, useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

import { CountdownRemainingText } from '@/components/screens/home/CountdownRemainingText';
import { styles } from '@/components/screens/home/HomeScreenStyles';
import { HText } from '@/components/screens/home/HomeText';
import { homeColors } from '@/components/screens/home/homeTheme';
import type { CountdownItem } from '@/components/screens/home/HomeScreenModel';
import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';

type TranslateFn = (tr: string, en: string) => string;

export type CountdownDraft = { id?: string; title: string; targetDate: Date };

type Props = {
  countdowns: CountdownItem[];
  active: boolean;
  language: 'tr' | 'en';
  tx: TranslateFn;
  expiredCollapsed: boolean;
  onToggleExpired: () => void;
  onSave: (draft: CountdownDraft) => Promise<boolean>;
  onDelete: (id: string) => void;
  onArchive: (id: string) => void;
};

const roundToMinute = (date: Date) => {
  const next = new Date(date.valueOf());
  next.setSeconds(0, 0);
  return next;
};

const defaultTarget = () => roundToMinute(new Date(Date.now() + 60 * 60 * 1000));

const formatTime = (date: Date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

const formatTargetDate = (date: Date, language: 'tr' | 'en') => {
  if (Number.isNaN(date.getTime())) return '--';
  const locale = language === 'en' ? 'en-US' : 'tr-TR';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  const day = date.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
  return `${day} ${formatTime(date)}`;
};

type PresetId = 'plus1h' | 'tonight' | 'tomorrow9' | 'plus1w';

const buildPreset = (preset: PresetId) => {
  const now = new Date();
  if (preset === 'plus1h') return roundToMinute(new Date(now.getTime() + 60 * 60 * 1000));
  if (preset === 'plus1w') return roundToMinute(new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000));
  const target = new Date(now.valueOf());
  if (preset === 'tonight') {
    target.setHours(21, 0, 0, 0);
    if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
    return target;
  }
  target.setDate(target.getDate() + 1);
  target.setHours(9, 0, 0, 0);
  return target;
};

const CountdownRow = React.memo(function CountdownRow({
  countdown,
  expired,
  active,
  language,
  tx,
  onEdit,
  onDelete,
  onArchive,
}: {
  countdown: CountdownItem;
  expired: boolean;
  active: boolean;
  language: 'tr' | 'en';
  tx: TranslateFn;
  onEdit: (countdown: CountdownItem) => void;
  onDelete: (id: string) => void;
  onArchive: (id: string) => void;
}) {
  const target = new Date(countdown.targetDate);
  return (
    <View style={[styles.countdownRow, expired ? styles.countdownRowExpired : null]}>
      <Pressable
        style={({ pressed }) => [styles.countdownRowMain, pressed ? { opacity: 0.7 } : null]}
        onPress={expired ? undefined : () => onEdit(countdown)}
        disabled={expired}
        accessibilityRole={expired ? undefined : 'button'}
        accessibilityLabel={expired ? undefined : tx(`${countdown.title} geri sayımını düzenle`, `Edit countdown ${countdown.title}`)}
      >
        <HText style={styles.countdownTitle} numberOfLines={2}>{countdown.title}</HText>
        <HText style={styles.countdownMeta}>{formatTargetDate(target, language)}</HText>
        {expired ? null : (
          <CountdownRemainingText targetDate={target} active={active} tx={tx} style={styles.countdownRemaining} />
        )}
      </Pressable>
      {expired ? (
        <AppIconButton
          onPress={() => onArchive(countdown.id)}
          accessibilityLabel={tx('Arşivle', 'Archive')}
          icon={<Ionicons name="archive-outline" size={20} color={homeColors.accent} />}
        />
      ) : (
        <AppIconButton
          onPress={() => onEdit(countdown)}
          accessibilityLabel={tx('Düzenle', 'Edit')}
          icon={<Ionicons name="create-outline" size={20} color={homeColors.accent} />}
        />
      )}
      <AppIconButton
        onPress={() => onDelete(countdown.id)}
        accessibilityLabel={tx('Geri sayımı sil', 'Delete countdown')}
        icon={<Ionicons name="trash-outline" size={20} color={homeColors.danger} />}
      />
    </View>
  );
});

function CountdownSectionComponent({
  countdowns,
  active,
  language,
  tx,
  expiredCollapsed,
  onToggleExpired,
  onSave,
  onDelete,
  onArchive,
}: Props) {
  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [targetDate, setTargetDate] = useState<Date>(defaultTarget);
  const [pickerMode, setPickerMode] = useState<'date' | 'time'>('date');
  const [pickerVisible, setPickerVisible] = useState(false);
  const [saving, setSaving] = useState(false);

  // Render-only: sorted by target, expired ones split off.
  const { upcoming, expired } = useMemo(() => {
    const now = Date.now();
    const sorted = [...countdowns].sort((a, b) => {
      const left = new Date(a.targetDate).getTime();
      const right = new Date(b.targetDate).getTime();
      return (Number.isFinite(left) ? left : Infinity) - (Number.isFinite(right) ? right : Infinity);
    });
    return {
      upcoming: sorted.filter((item) => !(new Date(item.targetDate).getTime() <= now)),
      expired: sorted.filter((item) => new Date(item.targetDate).getTime() <= now),
    };
  }, [countdowns]);

  const openCreate = useCallback(() => {
    setEditingId(null);
    setTitle('');
    setTargetDate(defaultTarget());
    setModalVisible(true);
  }, []);

  const openEdit = useCallback((countdown: CountdownItem) => {
    setEditingId(countdown.id);
    setTitle(countdown.title);
    const existing = new Date(countdown.targetDate);
    setTargetDate(Number.isNaN(existing.getTime()) ? defaultTarget() : existing);
    setModalVisible(true);
  }, []);

  const closeModal = useCallback(() => {
    setModalVisible(false);
    setPickerVisible(false);
  }, []);

  const handleConfirmPicker = (selected: Date) => {
    if (pickerMode === 'date') {
      const next = new Date(selected.valueOf());
      next.setHours(targetDate.getHours(), targetDate.getMinutes(), 0, 0);
      setTargetDate(next);
    } else {
      const next = new Date(targetDate.valueOf());
      next.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
      // Only roll over to the next day when the chosen time would otherwise be in the past.
      if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
      setTargetDate(next);
    }
    setPickerVisible(false);
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const ok = await onSave({
        id: editingId || undefined,
        title: title.trim() || tx('Yeni Geri Sayım', 'New Countdown'),
        targetDate: new Date(targetDate.valueOf()),
      });
      if (ok) setModalVisible(false);
    } finally {
      setSaving(false);
    }
  };

  const presets: { id: PresetId; label: string }[] = [
    { id: 'plus1h', label: tx('+1 saat', '+1 hour') },
    { id: 'tonight', label: tx('Bu akşam 21:00', 'Tonight 21:00') },
    { id: 'tomorrow9', label: tx('Yarın 09:00', 'Tomorrow 09:00') },
    { id: 'plus1w', label: tx('+1 hafta', '+1 week') },
  ];
  const locale = language === 'en' ? 'en-US' : 'tr-TR';

  return (
    <AppCard style={styles.card}>
      <View style={styles.sectionHeaderRow}>
        <HText style={styles.sectionTitle} accessibilityRole="header">{tx('Geri Sayım', 'Countdown')}</HText>
        <AppIconButton
          onPress={openCreate}
          variant="surface"
          accessibilityLabel={tx('Yeni geri sayım ekle', 'Add new countdown')}
          icon={<Ionicons name="add" size={22} color={homeColors.textPrimary} />}
        />
      </View>
      {upcoming.length === 0 && expired.length === 0 ? (
        <HText style={styles.emptyText}>{tx('Geri sayım ayarlanmamış.', 'No countdown set.')}</HText>
      ) : null}
      {upcoming.map((countdown) => (
        <CountdownRow
          key={countdown.id}
          countdown={countdown}
          expired={false}
          active={active}
          language={language}
          tx={tx}
          onEdit={openEdit}
          onDelete={onDelete}
          onArchive={onArchive}
        />
      ))}
      {expired.length > 0 ? (
        <View style={styles.subsection}>
          <Pressable
            style={({ pressed }) => [styles.disclosureRow, pressed ? { opacity: 0.7 } : null]}
            onPress={onToggleExpired}
            accessibilityRole="button"
            accessibilityState={{ expanded: !expiredCollapsed }}
          >
            <Ionicons name={expiredCollapsed ? 'chevron-forward' : 'chevron-down'} size={16} color={homeColors.textMuted} />
            <HText style={styles.disclosureText}>{tx(`Süresi dolanlar (${expired.length})`, `Expired (${expired.length})`)}</HText>
          </Pressable>
          {expiredCollapsed ? null : expired.map((countdown) => (
            <CountdownRow
              key={countdown.id}
              countdown={countdown}
              expired
              active={false}
              language={language}
              tx={tx}
              onEdit={openEdit}
              onDelete={onDelete}
              onArchive={onArchive}
            />
          ))}
        </View>
      ) : null}

      <Modal animationType="fade" transparent visible={modalVisible} onRequestClose={closeModal}>
        <View style={styles.modalOverlay}>
          <Pressable style={styles.modalBackdrop} onPress={closeModal} accessibilityRole="button" accessibilityLabel={tx('Kapat', 'Close')} />
          <View style={styles.modalCard}>
            <HText style={styles.modalTitle}>{editingId ? tx('Geri Sayımı Düzenle', 'Edit Countdown') : tx('Geri Sayım Ayarla', 'Set Countdown')}</HText>
            <AppInput
              style={styles.modalInput}
              placeholder={tx('Geri Sayım Başlığı', 'Countdown Title')}
              value={title}
              onChangeText={setTitle}
              returnKeyType="done"
            />
            <View style={styles.chipWrapRow}>
              {presets.map((preset) => (
                <Pressable
                  key={preset.id}
                  style={({ pressed }) => [styles.chip, pressed ? { opacity: 0.7 } : null]}
                  onPress={() => setTargetDate(buildPreset(preset.id))}
                  accessibilityRole="button"
                >
                  <HText style={styles.chipText}>{preset.label}</HText>
                </Pressable>
              ))}
            </View>
            <View style={styles.modalPickerRow}>
              <Pressable
                style={({ pressed }) => [[styles.modalPickerButton, styles.modalPickerButtonWide], pressed ? { opacity: 0.7 } : null]}
                onPress={() => { setPickerMode('date'); setPickerVisible(true); }}
                accessibilityRole="button"
                accessibilityLabel={tx('Tarih seç', 'Pick date')}
              >
                <Ionicons name="calendar-outline" size={18} color={homeColors.accent} />
                <HText style={styles.modalPickerText} numberOfLines={1}>
                  {targetDate.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}
                </HText>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.modalPickerButton, pressed ? { opacity: 0.7 } : null]}
                onPress={() => { setPickerMode('time'); setPickerVisible(true); }}
                accessibilityRole="button"
                accessibilityLabel={tx('Saat seç', 'Pick time')}
              >
                <Ionicons name="time-outline" size={18} color={homeColors.accent} />
                <HText style={styles.modalPickerText}>{formatTime(targetDate)}</HText>
              </Pressable>
            </View>
            <View style={styles.modalButtonRow}>
              <AppButton title={tx('İptal', 'Cancel')} variant="secondary" onPress={closeModal} style={styles.modalButtonHalf} />
              <AppButton
                title={editingId ? tx('Kaydet', 'Save') : tx('Ayarla', 'Set')}
                onPress={() => { void handleSave(); }}
                loading={saving}
                style={styles.modalButtonHalf}
              />
            </View>
          </View>
        </View>
      </Modal>
      <DateTimePickerModal
        isVisible={pickerVisible}
        mode={pickerMode}
        date={targetDate}
        onConfirm={handleConfirmPicker}
        onCancel={() => setPickerVisible(false)}
        minimumDate={pickerMode === 'date' ? new Date() : undefined}
        is24Hour
      />
    </AppCard>
  );
}

export const CountdownSection = React.memo(CountdownSectionComponent);
