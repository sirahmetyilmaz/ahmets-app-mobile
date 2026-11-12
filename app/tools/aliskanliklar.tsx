import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, AppState, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Chip, ChipRow, Field, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import {
  HABITS_KEY,
  HABIT_COLORS,
  HABIT_EMOJIS,
  WEEKDAY_LETTER_EN,
  WEEKDAY_LETTER_TR,
  WEEKDAY_SHORT_EN,
  WEEKDAY_SHORT_TR,
  WEEK_ORDER,
  countOn,
  createHabitId,
  currentWeekDays,
  describeFrequency,
  describeStreak,
  habitCompletion,
  habitGoal,
  habitHeatmap,
  habitStreak,
  isCounterHabit,
  isScheduledOn,
  moveHabit,
  normalizeHabitsState,
  removeHabit,
  restoreHabit,
  setCount,
  tapHabit,
  todayItems,
  todayKey,
  todaySummary,
  upsertHabit,
  weekdayOf,
  type Habit,
  type HabitFrequency,
  type HabitsState,
  type HeatCell,
} from '@/components/screens/habits/habitsCore';
import { useStoredObjectUnreadable } from '@/components/screens/habits/storedObjectGuard';
import { homeColors } from '@/components/screens/home/homeTheme';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';

// Synced with the web app ('/aliskanliklar'): '@Habits:state'. Model + logic in habitsCore.ts (identical on web and mobile).

type Tx = (tr: string, en: string) => string;
type Lang = 'tr' | 'en';

/** Local date; re-read every minute and when the app comes back to the foreground. */
function useToday() {
  const [today, setToday] = useState(todayKey);
  useEffect(() => {
    const tick = () => setToday((current) => (current === todayKey() ? current : todayKey()));
    const timer = setInterval(tick, 60000);
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return today;
}

const withArchived = (habit: Habit, archived: boolean): Habit => {
  const next = { ...habit };
  if (archived) next.archived = true;
  else delete next.archived;
  return next;
};

export default function AliskanliklarScreen() {
  const { tx, language } = useLanguage();
  const lang: Lang = language === 'en' ? 'en' : 'tr';
  const { showSnackbar } = useSnackbar();
  const today = useToday();
  const store = usePersistentJson(HABITS_KEY, normalizeHabitsState);
  const guard = useStoredObjectUnreadable(HABITS_KEY);
  const disabled = !store.hydrated || !guard.checked || guard.unreadable;
  const state = store.value;
  const [dialog, setDialog] = useState<{ habit: Habit | null } | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const update = (producer: (current: HabitsState) => HabitsState) => {
    if (disabled) return;
    store.update(producer);
  };

  const active = useMemo(() => state.habits.filter((habit) => !habit.archived), [state.habits]);
  const archived = state.habits.filter((habit) => habit.archived);
  const items = useMemo(() => todayItems(state, today), [state, today]);
  const summary = useMemo(() => todaySummary(state, today), [state, today]);
  const stats = useMemo(() => {
    const map = new Map<string, HabitStats>();
    active.forEach((habit) => map.set(habit.id, { streak: habitStreak(habit, state, today), completion: habitCompletion(habit, state, today) }));
    return map;
  }, [active, state, today]);

  let best: { habit: Habit; value: number; unit: 'day' | 'week' } | null = null;
  active.forEach((habit) => {
    const streak = stats.get(habit.id)?.streak;
    if (streak && streak.current > 0 && (!best || streak.current > best.value)) best = { habit, value: streak.current, unit: streak.unit };
  });
  const bestActive = best as { habit: Habit; value: number; unit: 'day' | 'week' } | null;
  const percents = active.map((habit) => stats.get(habit.id)?.completion.percent).filter((value): value is number => typeof value === 'number');
  const averagePercent = percents.length ? Math.round(percents.reduce((sum, value) => sum + value, 0) / percents.length) : null;

  const tap = (habit: Habit) => {
    haptic('selection');
    update((current) => tapHabit(current, habit, today));
  };
  const decrement = (habit: Habit) => update((current) => setCount(current, habit.id, today, countOn(current, habit.id, today) - 1));
  const toggleDay = (habit: Habit, date: string) => {
    haptic('selection');
    update((current) => setCount(current, habit.id, date, countOn(current, habit.id, date) >= habitGoal(habit) ? 0 : habitGoal(habit)));
  };

  const saveHabit = (habit: Habit, isNew: boolean) => {
    update((current) => upsertHabit(current, habit));
    setDialog(null);
    showSnackbar({ message: isNew ? tx(`“${habit.name}” eklendi.`, `“${habit.name}” added.`) : tx('Alışkanlık güncellendi.', 'Habit updated.'), tone: 'success' });
  };

  const setArchivedFlag = (habit: Habit, value: boolean) => {
    const apply = (current: HabitsState, archive: boolean) => ({ ...current, habits: current.habits.map((item) => (item.id === habit.id ? withArchived(item, archive) : item)) });
    update((current) => apply(current, value));
    showSnackbar({
      message: value ? tx(`“${habit.name}” arşivlendi.`, `“${habit.name}” archived.`) : tx(`“${habit.name}” arşivden çıkarıldı.`, `“${habit.name}” restored.`),
      action: { label: tx('Geri al', 'Undo'), onAction: () => store.update((current) => apply(current, !value)) },
    });
  };

  const deleteHabit = (habit: Habit) => {
    Alert.alert(
      tx('Alışkanlık silinsin mi?', 'Delete habit?'),
      tx(`“${habit.name}” ve tüm işaretleri silinecek. Hemen ardından “Geri al” ile geri alabilirsin.`, `“${habit.name}” and all its check-ins will be deleted. You can undo right after.`),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        {
          text: tx('Sil', 'Delete'),
          style: 'destructive',
          onPress: () => {
            const removed = removeHabit(store.value, habit.id).removed;
            if (!removed) return;
            update((current) => removeHabit(current, habit.id).state);
            setDialog(null);
            showSnackbar({
              message: tx(`“${habit.name}” silindi.`, `“${habit.name}” deleted.`),
              action: { label: tx('Geri al', 'Undo'), onAction: () => store.update((current) => restoreHabit(current, removed)) },
            });
          },
        },
      ],
    );
  };

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled">
        <AppHeader title={tx('Alışkanlıklar', 'Habits')} icon="checkmark-circle-outline" subtitle={tx('Her gün tek dokunuşla işaretle, serini takip et.', 'Check in with one tap and keep your streak.')} />

        {guard.unreadable ? (
          <Note tone="bad">{tx('Kayıtlı alışkanlık verisi okunamadı. Verini korumak için değişiklikler kapalı; senkronu bekle ya da Yedekler’den geri yükle.', 'Saved habit data could not be read. Editing is disabled to protect it; wait for sync or restore a backup.')}</Note>
        ) : null}

        <KpiRow>
          <Kpi
            label={tx('Bugün', 'Today')}
            value={summary.total ? `${summary.done} / ${summary.total}` : '--'}
            tone={summary.total && summary.done === summary.total ? 'good' : 'accent'}
            sub={summary.total ? (summary.done === summary.total ? tx('Hepsi tamam 🎉', 'All done 🎉') : tx(`${summary.total - summary.done} kaldı`, `${summary.total - summary.done} left`)) : tx('Bugün plan yok', 'Nothing planned')}
          />
          <Kpi label={tx('En uzun seri', 'Best streak')} value={bestActive ? describeStreak(bestActive.value, bestActive.unit, lang) : '--'} sub={bestActive ? `${bestActive.habit.emoji} ${bestActive.habit.name}` : undefined} />
          <Kpi label={tx('Son 30 gün', 'Last 30 days')} value={averagePercent !== null ? `%${averagePercent}` : '--'} sub={tx('Ortalama tamamlama', 'Avg. completion')} />
        </KpiRow>

        <FinanceSection
          title={tx('Bugün', 'Today')}
          icon="today-outline"
          actions={<SmallButton label={tx('Ekle', 'Add')} icon="add" onPress={() => setDialog({ habit: null })} disabled={disabled} />}
        >
          {store.hydrated && active.length === 0 ? (
            <View style={styles.empty}>
              <FText style={styles.emptyTitle}>{tx('Henüz alışkanlık yok', 'No habits yet')}</FText>
              <FText style={fStyles.emptyText}>{tx('Su içmek, yürüyüş, kitap okumak… Takip etmek istediğin alışkanlığı ekle; her gün tek dokunuşla işaretle.', 'Add a habit to track and check it in with one tap every day.')}</FText>
              <AppButton title={tx('İlk alışkanlığı ekle', 'Add the first habit')} onPress={() => setDialog({ habit: null })} disabled={disabled} />
            </View>
          ) : null}
          {items.map((item) => {
            const { habit } = item;
            const streak = stats.get(habit.id)?.streak;
            const counter = isCounterHabit(habit);
            const sub = [
              habit.frequency.type === 'weekly' && item.weekDone !== undefined ? tx(`Bu hafta ${item.weekDone}/${habit.frequency.times}`, `This week ${item.weekDone}/${habit.frequency.times}`) : describeFrequency(habit, lang),
              streak && streak.current > 0 ? `🔥 ${describeStreak(streak.current, streak.unit, lang)}` : '',
              !item.due && !item.done ? (habit.frequency.type === 'weekly' ? tx('haftalık hedef tamam', 'weekly goal met') : tx('bugün plan dışı', 'not planned today')) : '',
            ].filter(Boolean).join(' · ');
            return (
              <View key={habit.id} style={[styles.todayRow, item.done ? { borderColor: habit.color } : null, !item.due ? styles.offRow : null]}>
                <Pressable
                  onPress={() => tap(habit)}
                  disabled={disabled}
                  style={({ pressed }) => [styles.check, { borderColor: habit.color }, item.done ? { backgroundColor: habit.color } : null, pressed ? fStyles.pressed : null]}
                  accessibilityRole={counter ? 'button' : 'checkbox'}
                  accessibilityState={counter ? { disabled } : { checked: item.done, disabled }}
                  accessibilityLabel={counter ? tx(`${habit.name}: bir ekle (${item.count}/${item.goal})`, `${habit.name}: add one (${item.count}/${item.goal})`) : habit.name}
                  hitSlop={4}
                >
                  <FText style={[styles.checkText, item.done ? styles.checkTextDone : null]}>{item.done ? '✓' : habit.emoji}</FText>
                </Pressable>
                <View style={styles.todayInfo}>
                  <FText style={styles.todayTitle} numberOfLines={2}>{habit.name}</FText>
                  <FText style={fStyles.mutedText}>{sub}</FText>
                  {counter ? (
                    <View style={styles.progressTrack}>
                      <View style={[styles.progressFill, { width: `${Math.min(100, (item.count / item.goal) * 100)}%`, backgroundColor: habit.color }]} />
                    </View>
                  ) : null}
                </View>
                {counter ? (
                  <View style={styles.counter}>
                    <SmallButton icon="remove" onPress={() => decrement(habit)} disabled={disabled || item.count === 0} accessibilityLabel={tx('Bir azalt', 'Minus one')} />
                    <FText style={styles.countText}>{item.count}/{item.goal}</FText>
                  </View>
                ) : null}
              </View>
            );
          })}
        </FinanceSection>

        {active.length ? (
          <FinanceSection title={tx('Alışkanlıklarım', 'My habits')} icon="stats-chart-outline">
            {active.map((habit, index) => (
              <HabitCard
                key={habit.id}
                habit={habit}
                state={state}
                today={today}
                stats={stats.get(habit.id)}
                lang={lang}
                tx={tx}
                disabled={disabled}
                isFirst={index === 0}
                isLast={index === active.length - 1}
                onToggleDay={(date) => toggleDay(habit, date)}
                onEdit={() => setDialog({ habit })}
                onMove={(direction) => update((current) => moveHabit(current, habit.id, direction))}
                onArchive={() => setArchivedFlag(habit, true)}
              />
            ))}
          </FinanceSection>
        ) : null}

        {archived.length ? (
          <FinanceSection
            title={`${tx('Arşiv', 'Archive')} (${archived.length})`}
            icon="archive-outline"
            actions={<SmallButton label={showArchived ? tx('Gizle', 'Hide') : tx('Göster', 'Show')} icon={showArchived ? 'chevron-up' : 'chevron-down'} onPress={() => setShowArchived((value) => !value)} />}
          >
            {showArchived ? archived.map((habit) => (
              <View key={habit.id} style={styles.archivedRow}>
                <FText style={styles.archivedName} numberOfLines={2}>{habit.emoji} {habit.name}</FText>
                <View style={styles.rowButtons}>
                  <SmallButton icon="arrow-undo-outline" onPress={() => setArchivedFlag(habit, false)} disabled={disabled} accessibilityLabel={tx('Arşivden çıkar', 'Unarchive')} />
                  <SmallButton icon="trash-outline" danger onPress={() => deleteHabit(habit)} disabled={disabled} accessibilityLabel={tx('Sil', 'Delete')} />
                </View>
              </View>
            )) : <FText style={fStyles.mutedText}>{tx('Arşivdekiler bugün listesinde görünmez; kayıtları saklanır.', 'Archived habits are hidden from today; their history is kept.')}</FText>}
          </FinanceSection>
        ) : null}
      </ScrollView>

      {dialog ? (
        <HabitFormModal
          initial={dialog.habit}
          tx={tx}
          lang={lang}
          onClose={() => setDialog(null)}
          onSave={(habit) => saveHabit(habit, !dialog.habit)}
          onDelete={dialog.habit ? () => deleteHabit(dialog.habit as Habit) : undefined}
        />
      ) : null}
    </AppScreen>
  );
}

type HabitStats = { streak: ReturnType<typeof habitStreak>; completion: ReturnType<typeof habitCompletion> };

function HabitCard({ habit, state, today, stats, lang, tx, disabled, isFirst, isLast, onToggleDay, onEdit, onMove, onArchive }: {
  habit: Habit;
  state: HabitsState;
  today: string;
  stats: HabitStats | undefined;
  lang: Lang;
  tx: Tx;
  disabled: boolean;
  isFirst: boolean;
  isLast: boolean;
  onToggleDay: (date: string) => void;
  onEdit: () => void;
  onMove: (direction: -1 | 1) => void;
  onArchive: () => void;
}) {
  const week = currentWeekDays(today);
  const heatmap = useMemo(() => habitHeatmap(habit, state, today, 12), [habit, state, today]);
  const goal = habitGoal(habit);
  const dayNames = lang === 'en' ? WEEKDAY_SHORT_EN : WEEKDAY_SHORT_TR;
  return (
    <View style={[styles.card, { borderLeftColor: habit.color }]}>
      <View style={styles.cardHead}>
        <View style={[styles.badge, { backgroundColor: `${habit.color}2E` }]}>
          <FText style={styles.badgeText}>{habit.emoji}</FText>
        </View>
        <View style={styles.todayInfo}>
          <FText style={styles.todayTitle} numberOfLines={2}>{habit.name}</FText>
          <FText style={fStyles.mutedText}>{describeFrequency(habit, lang)}{goal > 1 ? ` · ${tx('günde', 'per day')} ${goal}${habit.unit ? ` ${habit.unit}` : ''}` : ''}</FText>
        </View>
      </View>
      <View style={styles.statsRow}>
        <Stat label={tx('Seri', 'Streak')} value={stats ? describeStreak(stats.streak.current, stats.streak.unit, lang) : '--'} />
        <Stat label={tx('En iyi', 'Best')} value={stats ? describeStreak(stats.streak.best, stats.streak.unit, lang) : '--'} />
        <Stat label={tx('30 gün', '30 days')} value={stats && stats.completion.percent !== null ? `%${stats.completion.percent}` : '--'} />
      </View>
      <View style={styles.weekRow}>
        {week.map((date) => {
          const count = countOn(state, habit.id, date);
          const done = count >= goal;
          const future = date > today;
          const planned = isScheduledOn(habit, date);
          return (
            <Pressable
              key={date}
              onPress={() => onToggleDay(date)}
              disabled={disabled || future}
              style={({ pressed }) => [
                styles.day,
                !planned ? styles.dayUnplanned : null,
                date === today ? { borderColor: habit.color } : null,
                count > 0 && !done ? { backgroundColor: `${habit.color}38` } : null,
                done ? { backgroundColor: habit.color, borderColor: habit.color } : null,
                future ? fStyles.disabled : null,
                pressed ? fStyles.pressed : null,
              ]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: done, disabled: disabled || future }}
              accessibilityLabel={`${dayNames[weekdayOf(date)]} ${date.slice(8, 10)}`}
            >
              <FText style={[styles.dayName, done ? styles.dayTextDone : null]}>{dayNames[weekdayOf(date)]}</FText>
              <FText style={[styles.dayValue, done ? styles.dayTextDone : null]}>{done ? '✓' : count > 0 ? String(count) : date.slice(8, 10)}</FText>
            </Pressable>
          );
        })}
      </View>
      <Heatmap columns={heatmap} color={habit.color} today={today} lang={lang} />
      <View style={styles.rowButtons}>
        <SmallButton icon="create-outline" label={tx('Düzenle', 'Edit')} onPress={onEdit} disabled={disabled} />
        <SmallButton icon="arrow-up" onPress={() => onMove(-1)} disabled={disabled || isFirst} accessibilityLabel={tx('Yukarı taşı', 'Move up')} />
        <SmallButton icon="arrow-down" onPress={() => onMove(1)} disabled={disabled || isLast} accessibilityLabel={tx('Aşağı taşı', 'Move down')} />
        <SmallButton icon="archive-outline" onPress={onArchive} disabled={disabled} accessibilityLabel={tx('Arşivle', 'Archive')} />
      </View>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <FText style={styles.statValue}>{value}</FText>
      <FText style={styles.statLabel}>{label}</FText>
    </View>
  );
}

function Heatmap({ columns, color, today, lang }: { columns: HeatCell[][]; color: string; today: string; lang: Lang }) {
  const letters = lang === 'en' ? WEEKDAY_LETTER_EN : WEEKDAY_LETTER_TR;
  const cellColor = (cell: HeatCell) => {
    switch (cell.state) {
      case 'done':
        return color;
      case 'partial':
        return `${color}73`;
      case 'missed':
        return 'rgba(239, 68, 68, 0.24)';
      case 'off':
        return 'rgba(255, 255, 255, 0.05)';
      default:
        return 'transparent';
    }
  };
  return (
    <View style={styles.heatmap} accessible accessibilityLabel={lang === 'en' ? 'Last 12 weeks' : 'Son 12 hafta'}>
      <View style={styles.heatCol}>
        {WEEK_ORDER.map((day, index) => <FText key={day} style={styles.heatLetter}>{index % 2 === 0 ? letters[day] : ''}</FText>)}
      </View>
      {columns.map((column) => (
        <View key={column[0].date} style={styles.heatCol}>
          {column.map((cell) => (
            <View
              key={cell.date}
              style={[
                styles.heatCell,
                { backgroundColor: cellColor(cell) },
                cell.state === 'before' || cell.state === 'future' ? styles.heatEmpty : null,
                cell.date === today ? styles.heatToday : null,
              ]}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

type FrequencyType = HabitFrequency['type'];

function HabitFormModal({ initial, tx, lang, onClose, onSave, onDelete }: { initial: Habit | null; tx: Tx; lang: Lang; onClose: () => void; onSave: (habit: Habit) => void; onDelete?: () => void }) {
  const [name, setName] = useState(initial?.name || '');
  const [emoji, setEmoji] = useState(initial?.emoji || HABIT_EMOJIS[0]);
  const [color, setColor] = useState(initial?.color || HABIT_COLORS[0]);
  const [type, setType] = useState<FrequencyType>(initial?.frequency.type || 'daily');
  const [days, setDays] = useState<number[]>(initial?.frequency.type === 'weekdays' ? initial.frequency.days : [1, 2, 3, 4, 5]);
  const [times, setTimes] = useState(initial?.frequency.type === 'weekly' ? initial.frequency.times : 3);
  const [target, setTarget] = useState(initial?.target ? String(initial.target) : '');
  const [unit, setUnit] = useState(initial?.unit || '');
  const [submitted, setSubmitted] = useState(false);
  const dayNames = lang === 'en' ? WEEKDAY_SHORT_EN : WEEKDAY_SHORT_TR;

  const nameError = !name.trim() ? tx('Bir ad yaz.', 'Enter a name.') : undefined;
  const daysError = type === 'weekdays' && days.length === 0 ? tx('En az bir gün seç.', 'Pick at least one day.') : undefined;
  const targetValue = target.trim() ? Number(target.trim()) : null;
  const targetError = targetValue !== null && (!Number.isInteger(targetValue) || targetValue < 1 || targetValue > 999) ? tx('1 ile 999 arasında tam sayı gir.', 'Enter a whole number 1–999.') : undefined;

  const submit = () => {
    setSubmitted(true);
    if (nameError || daysError || targetError) return;
    const frequency: HabitFrequency = type === 'weekdays'
      ? (days.length === 7 ? { type: 'daily' } : { type: 'weekdays', days: [...days].sort((a, b) => a - b) })
      : type === 'weekly' ? { type: 'weekly', times } : { type: 'daily' };
    const habit = {
      ...(initial || {}),
      id: initial?.id || createHabitId(),
      name: name.trim().slice(0, 80),
      emoji: emoji.trim().slice(0, 16) || '✅',
      color,
      frequency,
      createdAt: initial?.createdAt || Date.now(),
    } as Habit;
    if (!initial) habit.startDate = todayKey();
    if (targetValue !== null && targetValue >= 2) habit.target = targetValue;
    else delete habit.target;
    const trimmedUnit = unit.trim().slice(0, 20);
    if (trimmedUnit && habit.target) habit.unit = trimmedUnit;
    else delete habit.unit;
    onSave(habit);
  };

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <FText style={styles.modalTitle} accessibilityRole="header">{initial ? tx('Alışkanlığı düzenle', 'Edit habit') : tx('Yeni alışkanlık', 'New habit')}</FText>
            <Field label={tx('Ad', 'Name')} value={name} onChangeText={setName} maxLength={80} placeholder={tx('Örn: Su iç, 20 dk yürü', 'Ex: Drink water')} error={submitted ? nameError : undefined} />
            <View style={fStyles.field}>
              <FText style={fStyles.fieldLabel}>{tx('Simge', 'Icon')}</FText>
              <View style={styles.pickRow}>
                {HABIT_EMOJIS.map((item) => (
                  <Pressable key={item} onPress={() => setEmoji(item)} style={({ pressed }) => [[styles.emojiPick, emoji === item ? styles.emojiPickActive : null], pressed ? { opacity: 0.7 } : null]} accessibilityRole="button" accessibilityState={{ selected: emoji === item }} accessibilityLabel={item}>
                    <FText style={styles.emojiText}>{item}</FText>
                  </Pressable>
                ))}
              </View>
              <Field label={tx('Ya da kendi emojin', 'Or your own emoji')} value={emoji} onChangeText={setEmoji} maxLength={16} />
            </View>
            <View style={fStyles.field}>
              <FText style={fStyles.fieldLabel}>{tx('Renk', 'Color')}</FText>
              <View style={styles.pickRow}>
                {HABIT_COLORS.map((item) => (
                  <Pressable key={item} onPress={() => setColor(item)} style={({ pressed }) => [[styles.colorPick, { backgroundColor: item }, color === item ? styles.colorPickActive : null], pressed ? { opacity: 0.7 } : null]} accessibilityRole="radio" accessibilityState={{ checked: color === item }} accessibilityLabel={item} />
                ))}
              </View>
            </View>
            <View style={fStyles.field}>
              <FText style={fStyles.fieldLabel}>{tx('Sıklık', 'Frequency')}</FText>
              <ChipRow>
                <Chip label={tx('Her gün', 'Every day')} active={type === 'daily'} onPress={() => setType('daily')} />
                <Chip label={tx('Belirli günler', 'Chosen days')} active={type === 'weekdays'} onPress={() => setType('weekdays')} />
                <Chip label={tx('Haftada N kez', 'N times a week')} active={type === 'weekly'} onPress={() => setType('weekly')} />
              </ChipRow>
              {type === 'weekdays' ? (
                <ChipRow>
                  {WEEK_ORDER.map((day) => (
                    <Chip key={day} label={dayNames[day]} active={days.includes(day)} onPress={() => setDays((current) => (current.includes(day) ? current.filter((item) => item !== day) : [...current, day]))} />
                  ))}
                </ChipRow>
              ) : null}
              {type === 'weekly' ? (
                <ChipRow>
                  {[1, 2, 3, 4, 5, 6].map((value) => <Chip key={value} label={tx(`${value} kez`, `${value}×`)} active={times === value} onPress={() => setTimes(value)} />)}
                </ChipRow>
              ) : null}
              {submitted && daysError ? <FText style={fStyles.fieldError}>{daysError}</FText> : null}
            </View>
            <Field
              label={tx('Günlük hedef (opsiyonel)', 'Daily target (optional)')}
              value={target}
              onChangeText={(text) => setTarget(text.replace(/[^\d]/g, '').slice(0, 3))}
              keyboardType="number-pad"
              placeholder={tx('Örn: 8', 'Ex: 8')}
              error={targetError}
              hint={tx('Örn. 8 bardak: sayı 8’e ulaşınca gün tamamlanır. Boş = tek dokunuş.', 'Ex. 8 glasses: the day is done at 8. Empty = one tap.')}
            />
            {targetValue && targetValue >= 2 ? (
              <Field label={tx('Birim (opsiyonel)', 'Unit (optional)')} value={unit} onChangeText={setUnit} maxLength={20} placeholder={tx('Örn: bardak', 'Ex: glasses')} />
            ) : null}
            <View style={fStyles.buttonRow}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
              <AppButton title={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} onPress={submit} style={fStyles.buttonFlex} />
            </View>
            {onDelete ? <AppButton title={tx('Alışkanlığı sil', 'Delete habit')} variant="danger" onPress={onDelete} leftIcon={<Ionicons name="trash-outline" size={18} color={homeColors.textPrimary} />} /> : null}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  empty: { gap: 10 },
  emptyTitle: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold },
  todayRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  offRow: { opacity: 0.7 },
  check: { width: 48, height: 48, borderRadius: 24, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  checkText: { fontSize: 22, color: homeColors.textPrimary },
  checkTextDone: { color: '#000000', fontFamily: uiFonts.extrabold },
  todayInfo: { flex: 1, minWidth: 0, gap: 3 },
  todayTitle: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  progressTrack: { height: 6, borderRadius: 999, overflow: 'hidden', backgroundColor: homeColors.surfaceSecondary },
  progressFill: { height: '100%', borderRadius: 999 },
  counter: { alignItems: 'center', gap: 4 },
  countText: { color: homeColors.textPrimary, fontSize: 13, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  card: { gap: 12, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder, borderLeftWidth: 3 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  badge: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 20 },
  statsRow: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, minWidth: 0, alignItems: 'center', gap: 2, paddingVertical: 8, borderRadius: uiRadius.md, backgroundColor: homeColors.surfaceSecondary },
  statValue: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  statLabel: { color: homeColors.textMuted, fontSize: 11 },
  weekRow: { flexDirection: 'row', gap: 4 },
  day: { flex: 1, minWidth: 0, alignItems: 'center', gap: 2, paddingVertical: 6, borderRadius: uiRadius.md, borderWidth: 1, borderColor: homeColors.border },
  dayUnplanned: { borderStyle: 'dashed', opacity: 0.7 },
  dayName: { color: homeColors.textMuted, fontSize: 10 },
  dayValue: { color: homeColors.textPrimary, fontSize: 13, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  dayTextDone: { color: '#000000' },
  heatmap: { flexDirection: 'row', gap: 3 },
  heatCol: { gap: 3 },
  heatLetter: { height: 12, width: 12, color: homeColors.textMuted, fontSize: 9, lineHeight: 12 },
  heatCell: { width: 12, height: 12, borderRadius: 3 },
  heatEmpty: { borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.05)' },
  heatToday: { borderWidth: 1, borderColor: homeColors.textPrimary },
  rowButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  archivedRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: homeColors.border },
  archivedName: { flex: 1, minWidth: 0, color: homeColors.textPrimary, fontSize: 14 },
  pickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  emojiPick: { width: 40, height: 40, borderRadius: uiRadius.md, borderWidth: 1, borderColor: homeColors.border, alignItems: 'center', justifyContent: 'center' },
  emojiPickActive: { borderColor: homeColors.chipActiveBorder, backgroundColor: homeColors.chipActive },
  emojiText: { fontSize: 20 },
  colorPick: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: 'transparent' },
  colorPickActive: { borderColor: homeColors.textPrimary },
  modalOverlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '90%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  modalContent: { gap: 12, padding: 18 },
  modalTitle: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center' },
});
