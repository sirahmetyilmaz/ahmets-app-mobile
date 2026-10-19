import { Ionicons } from '@expo/vector-icons';
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';

import { styles } from '@/components/screens/home/HomeScreenStyles';
import { HText } from '@/components/screens/home/HomeText';
import { homeColors } from '@/components/screens/home/homeTheme';
import {
  CHECKLIST_DURATION_PRESETS,
  formatChecklistDuration,
  formatChecklistRemainingTime,
  getChecklistDurationPresetId,
  getChecklistDurationPresetMinutes,
  isChecklistItemOverdue,
  normalizeChecklistCategory,
  type TodaySpecialEvent,
  type WeeklyChecklistItem,
} from '@/components/screens/home/HomeScreenModel';
import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppInput } from '@/components/ui/AppInput';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';

type TranslateFn = (tr: string, en: string) => string;

/** `durationMinutes: undefined` = keep the edited item's duration exactly as it is. */
export type ChecklistDraft = {
  text: string;
  category: string;
  note: string;
  focusToday: boolean;
  durationMinutes: number | null | undefined;
};

export type TodaySummaryHandle = {
  startEdit: (item: WeeklyChecklistItem) => void;
  cancelEditIfMatches: (id: string) => void;
};

type Props = {
  events: TodaySpecialEvent[];
  focusItems: WeeklyChecklistItem[];
  overdueItems: WeeklyChecklistItem[];
  categories: string[];
  todayDateKey: string;
  language: 'tr' | 'en';
  tx: TranslateFn;
  onSubmit: (draft: ChecklistDraft, editingId: string | null) => boolean;
  onToggleDone: (id: string) => void;
  onEdit: (item: WeeklyChecklistItem) => void;
  onOpenDate: (date: string) => void;
};

const MAX_TODAY_ITEMS = 6;
const NO_DURATION = '';

const getEventIcon = (kind: TodaySpecialEvent['kind']): keyof typeof Ionicons.glyphMap => {
  if (kind === 'birthday' || kind === 'myBirthday') return 'gift-outline';
  if (kind === 'annual') return 'star-outline';
  if (kind === 'custom') return 'calendar-outline';
  return 'sparkles-outline';
};

const TodaySummaryComponent = forwardRef<TodaySummaryHandle, Props>(function TodaySummary({
  events,
  focusItems,
  overdueItems,
  categories,
  todayDateKey,
  language,
  tx,
  onSubmit,
  onToggleDone,
  onEdit,
  onOpenDate,
}, ref) {
  const inputRef = useRef<TextInput>(null);
  const [text, setText] = useState('');
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [focusToday, setFocusToday] = useState(false);
  const [durationPreset, setDurationPreset] = useState<string>(NO_DURATION);
  const [durationTouched, setDurationTouched] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDuration, setEditingDuration] = useState<number | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const editingIdRef = useRef<string | null>(null);
  useEffect(() => {
    editingIdRef.current = editingId;
  }, [editingId]);

  const reset = useCallback(() => {
    editingIdRef.current = null;
    setEditingId(null);
    setEditingDuration(null);
    setText('');
    setCategory('');
    setNote('');
    setFocusToday(false);
    setDurationPreset(NO_DURATION);
    setDurationTouched(false);
  }, []);

  useImperativeHandle(ref, () => ({
    startEdit: (item: WeeklyChecklistItem) => {
      setEditingId(item.id);
      editingIdRef.current = item.id;
      setEditingDuration(item.durationMinutes ?? null);
      setText(item.text);
      setCategory(item.category || '');
      setNote(item.note || '');
      setFocusToday(Boolean(item.focusToday));
      // Unknown (custom) durations show no preset; they are kept unless the user picks another one.
      setDurationPreset(getChecklistDurationPresetId(item.durationMinutes));
      setDurationTouched(false);
      setDetailsOpen(true);
      setTimeout(() => inputRef.current?.focus(), 300);
    },
    cancelEditIfMatches: (id: string) => {
      if (editingIdRef.current === id) reset();
    },
  }), [reset]);

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const ok = onSubmit({
      text: trimmed,
      category: normalizeChecklistCategory(category),
      note,
      focusToday,
      durationMinutes: editingId && !durationTouched ? undefined : getChecklistDurationPresetMinutes(durationPreset),
    }, editingId);
    if (!ok) return;
    const wasEditing = Boolean(editingId);
    reset();
    if (wasEditing) {
      setDetailsOpen(false);
      inputRef.current?.blur();
    }
  };

  const selectDuration = (presetId: string) => {
    setDurationTouched(true);
    setDurationPreset(presetId);
  };

  const todayItems = useMemo(() => {
    const seen = new Set<string>();
    const merged: WeeklyChecklistItem[] = [];
    [...overdueItems, ...focusItems].forEach((item) => {
      if (seen.has(item.id)) return;
      seen.add(item.id);
      merged.push(item);
    });
    return merged;
  }, [focusItems, overdueItems]);
  const shownItems = todayItems.slice(0, MAX_TODAY_ITEMS);
  const hiddenItems = todayItems.length - shownItems.length;
  const showCustomDuration = Boolean(editingId) && !durationTouched && Boolean(editingDuration) && !getChecklistDurationPresetId(editingDuration);

  return (
    <AppCard style={styles.card}>
      <View style={styles.sectionHeaderRow}>
        <HText style={styles.sectionTitle} accessibilityRole="header">{tx('Bugün', 'Today')}</HText>
        {todayItems.length > 0 ? <HText style={styles.countBadge}>{todayItems.length}</HText> : null}
      </View>

      <View style={styles.inlineInputRow}>
        <TextInput
          ref={inputRef}
          style={[styles.input, styles.flexInput]}
          placeholder={editingId ? tx('Maddeyi düzenle', 'Edit item') : tx('Checklist maddesi ekle...', 'Add a checklist item...')}
          placeholderTextColor={homeColors.textMuted}
          selectionColor={homeColors.primary}
          maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
          value={text}
          onChangeText={setText}
          returnKeyType="done"
          onSubmitEditing={submit}
          blurOnSubmit={false}
          accessibilityLabel={tx('Checklist maddesi', 'Checklist item')}
        />
        <AppButton
          title={editingId ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')}
          onPress={submit}
          disabled={!text.trim()}
          style={styles.inlineButton}
        />
      </View>
      <View style={styles.composerMetaRow}>
        <Pressable
          style={styles.disclosureRow}
          onPress={() => setDetailsOpen((open) => !open)}
          accessibilityRole="button"
          accessibilityState={{ expanded: detailsOpen }}
          hitSlop={6}
        >
          <Ionicons name={detailsOpen ? 'chevron-down' : 'chevron-forward'} size={16} color={homeColors.textMuted} />
          <HText style={styles.disclosureText}>{tx('Detay', 'Details')}</HText>
        </Pressable>
        {editingId ? (
          <Pressable style={styles.smallButton} onPress={() => { reset(); setDetailsOpen(false); }} accessibilityRole="button" hitSlop={6}>
            <HText style={styles.smallButtonText}>{tx('Düzenlemeyi iptal et', 'Cancel editing')}</HText>
          </Pressable>
        ) : null}
      </View>

      {detailsOpen ? (
        <View style={styles.panel}>
          <AppInput
            style={styles.input}
            placeholder={tx('Kategori', 'Category')}
            value={category}
            onChangeText={setCategory}
            returnKeyType="done"
          />
          {categories.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow}>
              {categories.map((entry) => {
                const isActive = normalizeChecklistCategory(category) === entry;
                return (
                  <Pressable
                    key={entry}
                    style={[styles.chip, isActive ? styles.chipActive : null]}
                    onPress={() => setCategory(isActive ? '' : entry)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isActive }}
                  >
                    <HText style={[styles.chipText, isActive ? styles.chipTextActive : null]}>{entry}</HText>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}
          <AppInput
            style={[styles.input, styles.noteInput]}
            placeholder={tx('Not (opsiyonel)', 'Note (optional)')}
            value={note}
            onChangeText={setNote}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
          />
          <HText style={styles.fieldLabel}>{tx('Süre', 'Duration')}</HText>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow}>
            {showCustomDuration ? (
              <View style={[styles.chip, styles.chipActive]}>
                <HText style={[styles.chipText, styles.chipTextActive]}>{formatChecklistDuration(editingDuration, language)}</HText>
              </View>
            ) : null}
            {[{ id: NO_DURATION, label: tx('Süre yok', 'No duration') }, ...CHECKLIST_DURATION_PRESETS.map((preset) => ({
              id: preset.id as string,
              label: language === 'en' ? preset.labelEn : preset.labelTr,
            }))].map((preset) => {
              const isActive = !showCustomDuration && durationPreset === preset.id;
              return (
                <Pressable
                  key={preset.id || 'none'}
                  style={[styles.chip, isActive ? styles.chipActive : null]}
                  onPress={() => selectDuration(preset.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isActive }}
                >
                  <HText style={[styles.chipText, isActive ? styles.chipTextActive : null]}>{preset.label}</HText>
                </Pressable>
              );
            })}
          </ScrollView>
          <Pressable
            style={[styles.chip, styles.chipSelfStart, focusToday ? styles.chipActive : null]}
            onPress={() => setFocusToday((current) => !current)}
            accessibilityRole="switch"
            accessibilityState={{ checked: focusToday }}
          >
            <Ionicons name="sunny-outline" size={14} color={focusToday ? homeColors.chipActiveText : homeColors.chipText} />
            <HText style={[styles.chipText, focusToday ? styles.chipTextActive : null]}>{tx('Bugün odağı', 'Today focus')}</HText>
          </Pressable>
        </View>
      ) : null}

      {events.length > 0 ? (
        <View style={styles.listGap}>
          {events.map((event) => (
            <Pressable
              key={event.id}
              style={({ pressed }) => [styles.todayEventRow, pressed ? styles.pressed : null]}
              onPress={() => onOpenDate(todayDateKey)}
              accessibilityRole="button"
              accessibilityHint={tx('Takvimde bugünü açar', 'Opens today in the calendar')}
            >
              <Ionicons name={getEventIcon(event.kind)} size={18} color={homeColors.warningText} />
              <HText style={styles.todayEventText} numberOfLines={2}>{event.title}</HText>
            </Pressable>
          ))}
        </View>
      ) : null}

      {shownItems.length > 0 ? (
        <View style={styles.listGap}>
          {shownItems.map((item) => {
            const overdue = isChecklistItemOverdue(item);
            return (
              <View key={`today-${item.id}`} style={[styles.todayItemRow, overdue ? styles.checkRowOverdue : null]}>
                <Pressable
                  style={styles.checkbox}
                  onPress={() => onToggleDone(item.id)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: false }}
                  accessibilityLabel={tx('Tamamlandı olarak işaretle', 'Mark as done')}
                >
                  <Ionicons name="ellipse-outline" size={24} color={overdue ? homeColors.danger : homeColors.accentMuted} />
                </Pressable>
                <Pressable style={styles.checkRowBody} onPress={() => onEdit(item)} accessibilityRole="button" accessibilityHint={tx('Düzenle', 'Edit')}>
                  <HText style={styles.checkText} numberOfLines={2}>{item.text}</HText>
                  <HText style={[styles.checkMeta, { color: overdue ? homeColors.danger : homeColors.warningText }]} numberOfLines={1}>
                    {overdue
                      ? formatChecklistRemainingTime(item, language) || tx('Süre aşıldı', 'Overdue')
                      : tx('Bugün odağı', 'Today focus')}
                  </HText>
                </Pressable>
              </View>
            );
          })}
          {hiddenItems > 0 ? <HText style={styles.mutedText}>{tx(`+${hiddenItems} madde daha`, `+${hiddenItems} more`)}</HText> : null}
        </View>
      ) : null}

      {events.length === 0 && shownItems.length === 0 ? (
        <HText style={styles.emptyText}>
          {tx('Bugün için özel gün veya odak maddesi yok. Bir madde ekleyip "Bugün odağı" seçebilirsin.', 'Nothing special or focused for today. Add an item and pick "Today focus".')}
        </HText>
      ) : null}
    </AppCard>
  );
});

export const TodaySummary = React.memo(TodaySummaryComponent);
