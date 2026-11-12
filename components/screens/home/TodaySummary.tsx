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

/** Rows shown in the Bugün card before "Tümünü göster" (overdue items come first, like the web's 3-row preview). */
const MAX_TODAY_ITEMS = 4;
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
  const [showAllToday, setShowAllToday] = useState(false);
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
  const shownItems = showAllToday ? todayItems : todayItems.slice(0, MAX_TODAY_ITEMS);
  const hiddenItems = todayItems.length - shownItems.length;
  const openTodayCount = todayItems.filter((item) => !item.done).length;
  const showCustomDuration = Boolean(editingId) && !durationTouched && Boolean(editingDuration) && !getChecklistDurationPresetId(editingDuration);

  return (
    <AppCard style={styles.card}>
      <View style={styles.sectionHeaderRow}>
        <HText style={styles.sectionTitle} accessibilityRole="header">{tx('Bugün', 'Today')}</HText>
        {openTodayCount > 0 ? <HText style={styles.countBadge}>{openTodayCount}</HText> : null}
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
          style={({ pressed }) => [styles.disclosureRow, pressed ? { opacity: 0.7 } : null]}
          onPress={() => setDetailsOpen((open) => !open)}
          accessibilityRole="button"
          accessibilityState={{ expanded: detailsOpen }}
          hitSlop={6}
        >
          <Ionicons name={detailsOpen ? 'chevron-down' : 'chevron-forward'} size={16} color={homeColors.textMuted} />
          <HText style={styles.disclosureText}>{tx('Detay', 'Details')}</HText>
        </Pressable>
        {editingId ? (
          <Pressable style={({ pressed }) => [styles.smallButton, pressed ? { opacity: 0.7 } : null]} onPress={() => { reset(); setDetailsOpen(false); }} accessibilityRole="button" hitSlop={6}>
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
                    style={({ pressed }) => [[styles.chip, isActive ? styles.chipActive : null], pressed ? { opacity: 0.7 } : null]}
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
                  style={({ pressed }) => [[styles.chip, isActive ? styles.chipActive : null], pressed ? { opacity: 0.7 } : null]}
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
            style={({ pressed }) => [[styles.chip, styles.chipSelfStart, focusToday ? styles.chipActive : null], pressed ? { opacity: 0.7 } : null]}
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
            const overdue = !item.done && isChecklistItemOverdue(item);
            // Same as the web: tap the row (or the circle) to tick / untick — a ticked item stays
            // here struck through until the tab is left; the pencil opens the editor.
            return (
              <View key={`today-${item.id}`} style={[styles.todayItemRow, overdue ? styles.checkRowOverdue : null]}>
                <Pressable
                  style={({ pressed }) => [styles.checkbox, pressed ? { opacity: 0.7 } : null]}
                  onPress={() => onToggleDone(item.id)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: item.done }}
                  accessibilityLabel={item.done ? tx('Tamamlanmadı olarak işaretle', 'Mark as not done') : tx('Tamamlandı olarak işaretle', 'Mark as done')}
                >
                  <Ionicons
                    name={item.done ? 'checkmark-circle' : 'ellipse-outline'}
                    size={24}
                    color={item.done ? homeColors.success : overdue ? homeColors.danger : homeColors.accentMuted}
                  />
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.checkRowBody, pressed ? { opacity: 0.7 } : null]}
                  onPress={() => onToggleDone(item.id)}
                  accessibilityRole="button"
                  accessibilityHint={item.done ? tx('İşareti kaldırır', 'Unticks it') : tx('Tamamlandı olarak işaretler', 'Marks it done')}
                >
                  <HText style={[styles.checkText, item.done ? styles.checkTextDone : null]} numberOfLines={2}>{item.text}</HText>
                  <HText style={[styles.checkMeta, { color: item.done ? homeColors.textMuted : overdue ? homeColors.danger : homeColors.warningText }]} numberOfLines={1}>
                    {item.done
                      ? tx('Tamamlandı', 'Done')
                      : overdue
                        ? formatChecklistRemainingTime(item, language) || tx('Süre aşıldı', 'Overdue')
                        : tx('Bugün odağı', 'Today focus')}
                  </HText>
                </Pressable>
                {!item.done ? (
                  <Pressable
                    style={({ pressed }) => [styles.todayEditButton, pressed ? { opacity: 0.7 } : null]}
                    onPress={() => onEdit(item)}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={tx(`"${item.text}" maddesini düzenle`, `Edit "${item.text}"`)}
                  >
                    <Ionicons name="create-outline" size={18} color={homeColors.textMuted} />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
          {hiddenItems > 0 || showAllToday ? (
            <Pressable
              onPress={() => setShowAllToday((value) => !value)}
              hitSlop={6}
              style={({ pressed }) => [styles.todayMoreButton, pressed ? { opacity: 0.7 } : null]}
              accessibilityRole="button"
              accessibilityState={{ expanded: showAllToday }}
            >
              <HText style={styles.linkText}>
                {showAllToday ? tx('Daha az göster', 'Show less') : tx(`Tümünü göster (${todayItems.length})`, `Show all (${todayItems.length})`)}
              </HText>
            </Pressable>
          ) : null}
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
