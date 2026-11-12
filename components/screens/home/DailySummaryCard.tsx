import { useRouter, type Href } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { HABITS_KEY, countOn, normalizeHabitsState, setCount, tapHabit, todayItems, type Habit, type HabitsState, type TodayItem } from '@/components/screens/habits/habitsCore';
import { styles as homeStyles } from '@/components/screens/home/HomeScreenStyles';
import { HText } from '@/components/screens/home/HomeText';
import { homeColors } from '@/components/screens/home/homeTheme';
import {
  MONEY_KEY, addMonthsToKey, billDueDate, billRecordFor, isBillShownIn, isSubscriptionActive, monthKeyOfDate, nextChargeDate, normalizeMoney,
} from '@/components/screens/money/moneyCore';
import {
  REMINDERS_KEY, addWater, dosesOn, formatMl, normalizeRemindersState, nowMinutes, removeLastWater, setDoseStatus, timeToMinutes, waterTotal,
  type DoseItem, type RemindersState,
} from '@/components/screens/reminders/remindersCore';
import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiFonts, uiGroupColors } from '@/constants/uiTheme';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { haptic } from '@/utils/haptics';
import { getStorageItem, setStorageItem, type StorageKey } from '@/utils/storage';

type TranslateFn = (tr: string, en: string) => string;

/** How far ahead "Yaklaşan ödemeler" looks (same as the web card). */
const PAYMENT_HORIZON_DAYS = 10;
const MAX_HABITS = 5;
const MAX_PAYMENTS = 4;

type UpcomingPayment = { id: string; name: string; date: string; amount: number | null };

type Snapshot = {
  habitsLocked: boolean;
  habitsHasAny: boolean;
  dueHabits: TodayItem[];
  remindersLocked: boolean;
  drunk: number;
  goal: number;
  glassMl: number;
  doses: DoseItem[];
  nextDose: DoseItem | null;
  payments: UpcomingPayment[];
};

const EMPTY_SNAPSHOT: Snapshot = {
  habitsLocked: false, habitsHasAny: false, dueHabits: [], remindersLocked: false,
  drunk: 0, goal: 2000, glassMl: 250, doses: [], nextDose: null, payments: [],
};

/** Reads a stored JSON object. `unreadable`: something is stored but it is not a readable object (never overwrite it). */
const readStoredObject = async (key: StorageKey): Promise<{ value: unknown; unreadable: boolean }> => {
  let raw: string | null = null;
  try {
    raw = await getStorageItem(key);
  } catch {
    return { value: null, unreadable: true };
  }
  if (!raw) return { value: null, unreadable: false };
  try {
    const parsed = JSON.parse(raw) as unknown;
    const unreadable = !parsed || typeof parsed !== 'object' || Array.isArray(parsed);
    return { value: unreadable ? null : parsed, unreadable };
  } catch {
    return { value: null, unreadable: true };
  }
};

/**
 * Applies `producer` to the freshly stored state (never an in-memory copy, since the tool screens
 * may have changed it) and saves it. Returns false — writing nothing — when the data cannot be read.
 */
const writeStored = async <T,>(key: StorageKey, normalize: (raw: unknown) => T, producer: (current: T) => T): Promise<boolean> => {
  const stored = await readStoredObject(key);
  if (stored.unreadable) return false;
  await setStorageItem(key, JSON.stringify(producer(normalize(stored.value))));
  return true;
};

const localDateKey = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const addDaysKey = (key: string, days: number) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

const daysBetweenKeys = (from: string, to: string) => {
  const toUtc = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(to) - toUtc(from)) / 86400000);
};

const formatTry = (amount: number, language: 'tr' | 'en') =>
  `${amount.toLocaleString(language === 'en' ? 'en-US' : 'tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;

async function loadSnapshot(today: string): Promise<Snapshot> {
  const [habitsStored, remindersStored, moneyStored] = await Promise.all([
    readStoredObject(HABITS_KEY), readStoredObject(REMINDERS_KEY), readStoredObject(MONEY_KEY),
  ]);

  const habits: HabitsState = normalizeHabitsState(habitsStored.value);
  const dueHabits = todayItems(habits, today).filter((item) => item.due);

  const reminders: RemindersState = normalizeRemindersState(remindersStored.value);
  const doses = dosesOn(reminders, today);
  const now = nowMinutes();
  const nextDose = doses.find((dose) => dose.status === null && timeToMinutes(dose.time) >= now)
    || doses.find((dose) => dose.status === null)
    || null;

  const money = normalizeMoney(moneyStored.value);
  const horizon = addDaysKey(today, PAYMENT_HORIZON_DAYS);
  const payments: UpcomingPayment[] = [];
  money.subscriptions.forEach((sub) => {
    if (!isSubscriptionActive(sub, today)) return;
    const date = nextChargeDate(sub, today);
    if (date && date <= horizon) payments.push({ id: `s-${sub.id}`, name: sub.name, date, amount: sub.amount });
  });
  const thisMonth = monthKeyOfDate(today);
  [thisMonth, addMonthsToKey(thisMonth, 1)].forEach((period) => {
    money.bills.forEach((bill) => {
      if (!isBillShownIn(bill, period) || billRecordFor(bill, period)) return;
      const date = billDueDate(bill, period);
      if (!date || date > horizon) return;
      // Unpaid bills from this month stay listed (as "Gecikti") until marked paid.
      if (date < today && period !== thisMonth) return;
      payments.push({ id: `b-${bill.id}-${period}`, name: bill.name, date, amount: typeof bill.amount === 'number' ? bill.amount : null });
    });
  });
  payments.sort((a, b) => a.date.localeCompare(b.date));

  return {
    habitsLocked: habitsStored.unreadable,
    habitsHasAny: habits.habits.some((habit) => !habit.archived),
    dueHabits,
    remindersLocked: remindersStored.unreadable,
    drunk: waterTotal(reminders, today),
    goal: Math.max(1, reminders.water.goalMl),
    glassMl: reminders.water.glassMl,
    doses,
    nextDose,
    payments,
  };
}

type Props = {
  /** Home tab focused: re-read on every focus, since the tool screens change this data. */
  active: boolean;
  language: 'tr' | 'en';
  tx: TranslateFn;
};

/**
 * "Günün Özeti" (same as the web card): habits, water & medicine, upcoming payments.
 * Opening it never writes. Quick actions write only on a tap, always onto the freshly stored
 * state, never over unreadable data, and offer "Geri al". Payments are read-only.
 */
function DailySummaryCardComponent({ active, language, tx }: Props) {
  const router = useRouter();
  const { showSnackbar } = useSnackbar();
  const [today, setToday] = useState(localDateKey);
  const [snapshot, setSnapshot] = useState<Snapshot>(EMPTY_SNAPSHOT);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    const key = localDateKey();
    setToday(key);
    void loadSnapshot(key).then((next) => {
      if (alive) setSnapshot(next);
    });
    return () => {
      alive = false;
    };
  }, [active, version]);

  useCloudDataReload([HABITS_KEY, REMINDERS_KEY, MONEY_KEY], refresh);

  const lockedMessage = tx('Kayıtlı veriler okunamadı; değişiklik yapılmadı.', 'Saved data could not be read; nothing was changed.');

  const updateHabits = useCallback(async (producer: (current: HabitsState) => HabitsState) => {
    const ok = await writeStored(HABITS_KEY, normalizeHabitsState, producer).catch(() => false);
    if (!ok) showSnackbar({ message: lockedMessage, tone: 'error' });
    refresh();
    return ok;
  }, [lockedMessage, refresh, showSnackbar]);

  const updateReminders = useCallback(async (producer: (current: RemindersState) => RemindersState) => {
    const ok = await writeStored(REMINDERS_KEY, normalizeRemindersState, producer).catch(() => false);
    if (!ok) showSnackbar({ message: lockedMessage, tone: 'error' });
    refresh();
    return ok;
  }, [lockedMessage, refresh, showSnackbar]);

  const tap = useCallback(async (habit: Habit) => {
    const stored = await readStoredObject(HABITS_KEY);
    const before = countOn(normalizeHabitsState(stored.value), habit.id, today);
    if (!(await updateHabits((current) => tapHabit(current, habit, today)))) return;
    haptic('light');
    const after = countOn(normalizeHabitsState((await readStoredObject(HABITS_KEY)).value), habit.id, today);
    showSnackbar({
      message: after > before
        ? tx(`“${habit.name}” işaretlendi.`, `“${habit.name}” checked.`)
        : tx(`“${habit.name}” işareti kaldırıldı.`, `“${habit.name}” unchecked.`),
      tone: 'success',
      action: { label: tx('Geri al', 'Undo'), onAction: () => { void updateHabits((current) => setCount(current, habit.id, today, before)); } },
    });
  }, [showSnackbar, today, tx, updateHabits]);

  const drink = useCallback(async (glassMl: number) => {
    if (!(await updateReminders((current) => addWater(current, today, glassMl)))) return;
    haptic('light');
    showSnackbar({
      message: tx(`${formatMl(glassMl)} su eklendi.`, `${formatMl(glassMl)} of water added.`),
      tone: 'success',
      action: { label: tx('Geri al', 'Undo'), onAction: () => { void updateReminders((current) => removeLastWater(current, today)); } },
    });
  }, [showSnackbar, today, tx, updateReminders]);

  const takeDose = useCallback(async (dose: DoseItem) => {
    if (!(await updateReminders((current) => setDoseStatus(current, today, dose.slot, 'taken')))) return;
    haptic('success');
    showSnackbar({
      message: tx(`${dose.medicine.name} (${dose.time}) alındı.`, `${dose.medicine.name} (${dose.time}) taken.`),
      tone: 'success',
      action: { label: tx('Geri al', 'Undo'), onAction: () => { void updateReminders((current) => setDoseStatus(current, today, dose.slot, dose.status)); } },
    });
  }, [showSnackbar, today, tx, updateReminders]);

  const relativeDay = (date: string) => {
    const diff = daysBetweenKeys(today, date);
    if (diff < 0) return tx('Gecikti', 'Overdue');
    if (diff === 0) return tx('Bugün', 'Today');
    if (diff === 1) return tx('Yarın', 'Tomorrow');
    return tx(`${diff} gün`, `${diff} days`);
  };

  const { dueHabits, payments } = snapshot;
  const doneHabits = dueHabits.filter((item) => item.done).length;
  const percent = Math.min(100, Math.round((snapshot.drunk / snapshot.goal) * 100));
  const paymentTotal = payments.reduce((sum, item) => sum + (item.amount || 0), 0);

  return (
    <AppCard style={homeStyles.card}>
      <HText style={homeStyles.sectionTitle} accessibilityRole="header">{tx('Günün Özeti', "Today's Summary")}</HText>

      {/* Alışkanlıklar */}
      <View style={styles.section}>
        <SectionHead
          color={uiGroupColors.yasam}
          title={tx('Alışkanlıklar', 'Habits')}
          meta={dueHabits.length ? `${doneHabits}/${dueHabits.length}` : null}
          onPress={() => router.push('/tools/aliskanliklar' as Href)}
        />
        {!snapshot.habitsHasAny ? (
          <HText style={styles.empty}>{tx('Henüz alışkanlık yok.', 'No habits yet.')}</HText>
        ) : dueHabits.length === 0 ? (
          <HText style={styles.empty}>{tx('Bugün planlı alışkanlık yok.', 'No habits planned for today.')}</HText>
        ) : (
          <View style={styles.list}>
            {dueHabits.slice(0, MAX_HABITS).map((item) => {
              const counter = item.goal > 1;
              return (
                <Pressable
                  key={item.habit.id}
                  onPress={() => { void tap(item.habit); }}
                  disabled={snapshot.habitsLocked}
                  style={({ pressed }) => [styles.habitRow, pressed ? homeStyles.pressed : null]}
                  accessibilityRole={counter ? 'button' : 'checkbox'}
                  accessibilityState={counter ? { disabled: snapshot.habitsLocked } : { checked: item.done, disabled: snapshot.habitsLocked }}
                  accessibilityLabel={counter ? `${item.habit.name}: ${item.count}/${item.goal}` : item.habit.name}
                >
                  <View style={[styles.check, item.done ? styles.checkDone : null]}>
                    <HText style={[styles.checkText, item.done ? styles.checkTextDone : null]}>{item.done ? '✓' : counter ? '+' : ''}</HText>
                  </View>
                  <HText style={[styles.habitName, item.done ? styles.habitNameDone : null]} numberOfLines={1}>
                    {item.habit.emoji} {item.habit.name}
                  </HText>
                  {counter ? <HText style={styles.meta}>{item.count}/{item.goal}</HText> : null}
                </Pressable>
              );
            })}
            {dueHabits.length > MAX_HABITS ? (
              <HText style={styles.more}>{tx(`+${dueHabits.length - MAX_HABITS} alışkanlık daha`, `+${dueHabits.length - MAX_HABITS} more`)}</HText>
            ) : null}
          </View>
        )}
      </View>

      {/* Su & İlaç */}
      <View style={[styles.section, styles.sectionDivider]}>
        <SectionHead
          color={uiGroupColors.dil}
          title={tx('Su & İlaç', 'Water & Meds')}
          meta={`${formatMl(snapshot.drunk)} / ${formatMl(snapshot.goal)}`}
          onPress={() => router.push('/tools/hatirlaticilar' as Href)}
        />
        <View
          style={styles.barTrack}
          accessibilityRole="progressbar"
          accessibilityLabel={tx('Günlük su hedefi', 'Daily water goal')}
          accessibilityValue={{ min: 0, max: 100, now: percent }}
        >
          <View style={[styles.barFill, { width: `${percent}%` }]} />
        </View>
        <AppButton
          title={tx(`+1 bardak (${formatMl(snapshot.glassMl)})`, `+1 glass (${formatMl(snapshot.glassMl)})`)}
          variant="secondary"
          size="sm"
          onPress={() => { void drink(snapshot.glassMl); }}
          disabled={snapshot.remindersLocked}
          style={styles.waterButton}
        />
        {snapshot.doses.length > 0 ? (
          <View style={styles.doseRow}>
            <HText style={styles.doseText}>
              {tx('İlaç', 'Meds')} {snapshot.doses.filter((dose) => dose.status === 'taken').length}/{snapshot.doses.length}
            </HText>
            {snapshot.nextDose ? (
              <View style={styles.doseNext}>
                <HText style={styles.meta} numberOfLines={1}>{snapshot.nextDose.medicine.name} · {snapshot.nextDose.time}</HText>
                <Pressable
                  onPress={() => { if (snapshot.nextDose) void takeDose(snapshot.nextDose); }}
                  disabled={snapshot.remindersLocked}
                  style={({ pressed }) => [styles.doseButton, pressed ? homeStyles.pressed : null]}
                  accessibilityRole="button"
                  accessibilityLabel={tx(`${snapshot.nextDose.medicine.name} alındı olarak işaretle`, `Mark ${snapshot.nextDose.medicine.name} as taken`)}
                >
                  <HText style={styles.doseButtonText}>{tx('Aldım', 'Taken')}</HText>
                </Pressable>
              </View>
            ) : (
              <HText style={styles.meta}>{tx('Bugünkü dozlar tamam', "Today's doses done")}</HText>
            )}
          </View>
        ) : null}
      </View>

      {/* Yaklaşan ödemeler (read-only) */}
      <View style={[styles.section, styles.sectionDivider]}>
        <SectionHead
          color={uiGroupColors.hesap}
          title={tx('Yaklaşan ödemeler', 'Upcoming payments')}
          meta={paymentTotal > 0 ? formatTry(paymentTotal, language) : null}
          onPress={() => router.push('/tools/para' as Href)}
        />
        {payments.length === 0 ? (
          <HText style={styles.empty}>{tx(`Önümüzdeki ${PAYMENT_HORIZON_DAYS} günde ödeme yok.`, `No payments in the next ${PAYMENT_HORIZON_DAYS} days.`)}</HText>
        ) : (
          <View style={styles.list}>
            {payments.slice(0, MAX_PAYMENTS).map((item) => {
              const rel = relativeDay(item.date);
              const late = daysBetweenKeys(today, item.date) < 0;
              return (
                <View key={item.id} style={styles.payRow}>
                  <HText style={styles.payName} numberOfLines={1}>{item.name}</HText>
                  <HText style={[styles.payWhen, late ? styles.payLate : null]}>{rel}</HText>
                  <HText style={styles.payAmount} numberOfLines={1}>{item.amount !== null ? formatTry(item.amount, language) : '—'}</HText>
                </View>
              );
            })}
            {payments.length > MAX_PAYMENTS ? (
              <HText style={styles.more}>{tx(`+${payments.length - MAX_PAYMENTS} ödeme daha`, `+${payments.length - MAX_PAYMENTS} more`)}</HText>
            ) : null}
          </View>
        )}
      </View>
    </AppCard>
  );
}

function SectionHead({ color, title, meta, onPress }: { color: string; title: string; meta: string | null; onPress: () => void }) {
  return (
    <View style={styles.head}>
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [styles.headLink, pressed ? homeStyles.pressed : null]}
        accessibilityRole="link"
        accessibilityLabel={title}
        hitSlop={6}
      >
        <View style={[styles.dot, { backgroundColor: color }]} />
        <HText style={styles.headTitle}>{title}</HText>
        <HText style={styles.chevron}>›</HText>
      </Pressable>
      {meta ? <HText style={styles.headMeta} numberOfLines={1}>{meta}</HText> : null}
    </View>
  );
}

export const DailySummaryCard = React.memo(DailySummaryCardComponent);

const styles = StyleSheet.create({
  section: { gap: 8 },
  sectionDivider: { borderTopWidth: 1, borderTopColor: homeColors.border, paddingTop: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 32 },
  headLink: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1, paddingVertical: 4 },
  dot: { width: 8, height: 8, borderRadius: 2 },
  headTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  chevron: { color: homeColors.textMuted, fontSize: 16, fontFamily: uiFonts.bold },
  headMeta: { color: homeColors.textSecondary, fontSize: 12, fontFamily: uiFonts.bold, flexShrink: 0 },
  empty: { color: homeColors.textSecondary, fontSize: 13, lineHeight: 18 },
  list: { gap: 2 },
  more: { color: homeColors.textMuted, fontSize: 12, paddingTop: 2 },
  habitRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  check: {
    width: 26, height: 26, borderRadius: 7, borderWidth: 1.5, borderColor: homeColors.chipBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  checkDone: { backgroundColor: uiGroupColors.yasam, borderColor: uiGroupColors.yasam },
  checkText: { color: homeColors.textSecondary, fontSize: 14, fontFamily: uiFonts.extrabold, lineHeight: 17 },
  checkTextDone: { color: uiColors.onPrimary },
  habitName: { flex: 1, minWidth: 0, color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.semibold },
  habitNameDone: { color: homeColors.textMuted, textDecorationLine: 'line-through' },
  meta: { color: homeColors.textMuted, fontSize: 12, fontFamily: uiFonts.medium, flexShrink: 1 },
  barTrack: { height: 8, borderRadius: 999, backgroundColor: homeColors.row, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 999, backgroundColor: uiGroupColors.dil },
  waterButton: { alignSelf: 'flex-start' },
  doseRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
  doseText: { color: homeColors.textSecondary, fontSize: 13, fontFamily: uiFonts.semibold },
  doseNext: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  doseButton: {
    minHeight: 36, paddingHorizontal: 14, borderRadius: 999, justifyContent: 'center',
    backgroundColor: uiColors.primarySoft, borderWidth: 1, borderColor: 'rgba(242, 169, 59, 0.45)',
  },
  doseButtonText: { color: '#F7C77A', fontSize: 13, fontFamily: uiFonts.bold },
  payRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 34 },
  payName: { flex: 1, minWidth: 0, color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.semibold },
  payWhen: { color: homeColors.textMuted, fontSize: 12, fontFamily: uiFonts.bold },
  payLate: { color: uiColors.danger },
  payAmount: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
});
