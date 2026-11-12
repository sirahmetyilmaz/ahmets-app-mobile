import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';

import { formatIsoDateTr, parseUserDate } from '@/components/screens/finance/financeMath';
import { Chip, ChipRow, Field, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { useStoredObjectUnreadable } from '@/components/screens/habits/storedObjectGuard';
import { homeColors } from '@/components/screens/home/homeTheme';
import { syncReminderNotifications, type ReminderSyncResult } from '@/components/screens/reminders/reminderNotifications';
import {
  REMINDERS_KEY,
  WEEKDAY_SHORT_EN,
  WEEKDAY_SHORT_TR,
  WEEK_ORDER,
  addWater,
  adherence,
  createMedicineId,
  describeDays,
  dosesOn,
  formatWater,
  normalizeRemindersState,
  normalizeTimes,
  nowMinutes,
  parseTimeInput,
  removeLastWater,
  removeMedicine,
  restoreMedicine,
  setDoseStatus,
  timeToMinutes,
  todayKey,
  upsertMedicine,
  waterHistory,
  waterReminderTimes,
  isOvernightWindow,
  waterTotal,
  weekdayOf,
  type DoseItem,
  type DoseStatus,
  type Medicine,
  type RemindersState,
  type WaterSettings,
} from '@/components/screens/reminders/remindersCore';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiGroupColors, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';

// Synced with the web app ('/hatirlaticilar'): '@Reminders:state'. Model + logic in remindersCore.ts
// (identical on web and mobile). Local notifications ('reminder-' ids) in reminderNotifications.ts.

type Tx = (tr: string, en: string) => string;
type Lang = 'tr' | 'en';

const WATER = uiGroupColors.dil;
const QUICK_TIMES = ['08:00', '09:00', '13:00', '18:00', '20:00', '22:00'];

function useClock() {
  const [clock, setClock] = useState(() => ({ today: todayKey(), minutes: nowMinutes() }));
  useEffect(() => {
    const tick = () => setClock((current) => {
      const next = { today: todayKey(), minutes: nowMinutes() };
      return next.today === current.today && next.minutes === current.minutes ? current : next;
    });
    const timer = setInterval(tick, 60000);
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return clock;
}

export default function HatirlaticilarScreen() {
  const { tx, language } = useLanguage();
  const lang: Lang = language === 'en' ? 'en' : 'tr';
  const { showSnackbar } = useSnackbar();
  const { today, minutes } = useClock();
  const store = usePersistentJson(REMINDERS_KEY, normalizeRemindersState);
  const guard = useStoredObjectUnreadable(REMINDERS_KEY);
  const disabled = !store.hydrated || !guard.checked || guard.unreadable;
  const state = store.value;
  const [medicineDialog, setMedicineDialog] = useState<{ medicine: Medicine | null } | null>(null);
  const [waterDialog, setWaterDialog] = useState(false);
  const [customAmount, setCustomAmount] = useState('');
  const [notificationStatus, setNotificationStatus] = useState<ReminderSyncResult | null>(null);

  const update = (producer: (current: RemindersState) => RemindersState) => {
    if (disabled) return;
    store.update(producer);
  };

  // Keep the 'reminder-' notifications in line with the data (also after cloud reloads and day changes).
  // Never asks for permission here; that only happens when the user turns a reminder on.
  // Today's dose log is included: "Aldım" / "Atla" drops that dose's one-time notification right away.
  const todayDoseLog = state.doseLog[today];
  const syncKey = useMemo(() => JSON.stringify([state.medicines, state.water, todayDoseLog, lang, today]), [state.medicines, state.water, todayDoseLog, lang, today]);
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    if (!store.hydrated || !guard.checked || guard.unreadable) return;
    let cancelled = false;
    void syncReminderNotifications(stateRef.current, lang).then((result) => {
      if (!cancelled) setNotificationStatus(result);
    });
    return () => {
      cancelled = true;
    };
  }, [syncKey, store.hydrated, guard.checked, guard.unreadable, lang]);

  /** Applies a change that turns a reminder on and asks for notification permission if needed. */
  const enableReminder = (producer: (current: RemindersState) => RemindersState) => {
    if (disabled) return;
    const next = producer(store.value);
    store.update(() => next);
    void syncReminderNotifications(next, lang, true).then((result) => {
      setNotificationStatus(result);
      if (result === 'denied') showSnackbar({ message: tx('Bildirim izni yok. Telefon ayarlarından bu uygulamaya bildirim izni ver.', 'No notification permission. Allow notifications for this app in the phone settings.'), tone: 'error' });
      else if (result === 'unavailable') showSnackbar({ message: tx('Bu sürümde bildirimler kullanılamıyor (Expo Go).', 'Notifications are not available in this build (Expo Go).'), tone: 'error' });
    });
  };

  const water = state.water;
  const total = waterTotal(state, today);
  const percent = water.goalMl > 0 ? Math.round((total / water.goalMl) * 100) : 0;
  const history = useMemo(() => waterHistory(state, today, 7), [state, today]);
  const historyMax = Math.max(water.goalMl, ...history.map((day) => day.total));
  const doses = useMemo(() => dosesOn(state, today), [state, today]);
  const week = useMemo(() => adherence(state, today, 7, minutes), [state, today, minutes]);
  const takenToday = doses.filter((dose) => dose.status === 'taken').length;
  const activeMeds = state.medicines.filter((medicine) => !medicine.archived && (!medicine.endDate || medicine.endDate >= today));
  const endedMeds = state.medicines.filter((medicine) => !activeMeds.includes(medicine));
  const dayNames = lang === 'en' ? WEEKDAY_SHORT_EN : WEEKDAY_SHORT_TR;
  const dayName = (date: string) => (date === today ? tx('Bugün', 'Today') : dayNames[weekdayOf(date)]);
  const anyReminder = water.reminder.enabled || state.medicines.some((medicine) => medicine.remind && !medicine.archived);

  const drink = (amount: number) => {
    if (disabled) return;
    haptic('light');
    update((current) => addWater(current, today, amount));
    showSnackbar({
      message: tx(`${formatWater(amount, water, 'tr')} eklendi.`, `${formatWater(amount, water, 'en')} added.`),
      tone: 'success',
      action: { label: tx('Geri al', 'Undo'), onAction: () => store.update((current) => removeLastWater(current, today)) },
    });
  };

  const addCustom = () => {
    const amount = Number(customAmount.replace(',', '.'));
    const ml = water.unit === 'glass' ? amount * water.glassMl : amount;
    if (!Number.isFinite(ml) || ml <= 0 || ml > 5000) {
      showSnackbar({ message: tx('Geçerli bir miktar gir (en fazla 5 L).', 'Enter a valid amount (max 5 L).'), tone: 'error' });
      return;
    }
    drink(ml);
    setCustomAmount('');
  };

  const undoLastDrink = () => {
    const list = state.waterLog[today] || [];
    const last = list[list.length - 1];
    if (!last) return;
    update((current) => removeLastWater(current, today));
    showSnackbar({
      message: tx(`${formatWater(last, water, 'tr')} geri alındı.`, `${formatWater(last, water, 'en')} removed.`),
      action: { label: tx('Geri al', 'Undo'), onAction: () => store.update((current) => addWater(current, today, last)) },
    });
  };

  const markDose = (dose: DoseItem, status: DoseStatus) => {
    haptic('selection');
    update((current) => setDoseStatus(current, today, dose.slot, dose.status === status ? null : status));
  };

  const saveMedicine = (medicine: Medicine, previous: Medicine | null) => {
    const producer = (current: RemindersState) => upsertMedicine(current, medicine);
    if (medicine.remind && !previous?.remind) enableReminder(producer);
    else update(producer);
    setMedicineDialog(null);
    showSnackbar({ message: previous ? tx('İlaç güncellendi.', 'Medicine updated.') : tx(`“${medicine.name}” eklendi.`, `“${medicine.name}” added.`), tone: 'success' });
  };

  const toggleMedicineReminder = (medicine: Medicine) => {
    const next = { ...medicine };
    if (medicine.remind) {
      delete next.remind;
      update((current) => upsertMedicine(current, next));
      showSnackbar({ message: tx(`“${medicine.name}” bildirimi kapatıldı.`, `Reminder for “${medicine.name}” off.`) });
    } else {
      next.remind = true;
      enableReminder((current) => upsertMedicine(current, next));
      showSnackbar({ message: tx(`“${medicine.name}” için bildirim açıldı.`, `Reminder for “${medicine.name}” on.`), tone: 'success' });
    }
  };

  const deleteMedicine = (medicine: Medicine) => {
    Alert.alert(
      tx('İlaç silinsin mi?', 'Delete medicine?'),
      tx(`“${medicine.name}” ve bildirimleri silinecek. Hemen ardından “Geri al” ile geri alabilirsin.`, `“${medicine.name}” and its reminders will be deleted. You can undo right after.`),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        {
          text: tx('Sil', 'Delete'),
          style: 'destructive',
          onPress: () => {
            const removed = removeMedicine(store.value, medicine.id).removed;
            if (!removed) return;
            update((current) => removeMedicine(current, medicine.id).state);
            setMedicineDialog(null);
            showSnackbar({
              message: tx(`“${medicine.name}” silindi.`, `“${medicine.name}” deleted.`),
              action: { label: tx('Geri al', 'Undo'), onAction: () => store.update((current) => restoreMedicine(current, removed)) },
            });
          },
        },
      ],
    );
  };

  const saveWater = (next: WaterSettings) => {
    const producer = (current: RemindersState) => ({ ...current, water: next });
    if (next.reminder.enabled && !water.reminder.enabled) enableReminder(producer);
    else update(producer);
    setWaterDialog(false);
    showSnackbar({ message: tx('Su ayarları kaydedildi.', 'Water settings saved.'), tone: 'success' });
  };

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled">
        <AppHeader title={tx('Su & İlaç', 'Water & Meds')} icon="water-outline" subtitle={tx('Su takibi ve ilaç hatırlatıcıları.', 'Water tracking and medicine reminders.')} />

        {guard.unreadable ? (
          <Note tone="bad">{tx('Kayıtlı su/ilaç verisi okunamadı. Verini korumak için değişiklikler kapalı; senkronu bekle ya da Yedekler’den geri yükle.', 'Saved data could not be read. Editing is disabled to protect it; wait for sync or restore a backup.')}</Note>
        ) : null}
        {anyReminder && notificationStatus === 'denied' ? (
          <Note tone="warn">{tx('Hatırlatmalar açık ama bildirim izni yok. Telefon ayarlarından bu uygulamaya bildirim izni ver.', 'Reminders are on but notifications are not allowed. Allow them in the phone settings.')}</Note>
        ) : null}
        {anyReminder && notificationStatus === 'unavailable' ? (
          <Note tone="warn">{tx('Bu sürümde bildirimler kullanılamıyor (Expo Go).', 'Notifications are not available in this build (Expo Go).')}</Note>
        ) : null}

        <KpiRow>
          <Kpi label={tx('Su (bugün)', 'Water (today)')} value={formatWater(total, water, lang)} tone={percent >= 100 ? 'good' : 'accent'} sub={`${tx('Hedef', 'Goal')} ${formatWater(water.goalMl, water, lang)} · %${percent}`} />
          <Kpi label={tx('İlaç (bugün)', 'Meds (today)')} value={doses.length ? `${takenToday} / ${doses.length}` : '--'} tone={doses.length && takenToday === doses.length ? 'good' : undefined} sub={doses.length ? tx('alınan doz', 'doses taken') : tx('Planlı doz yok', 'No doses today')} />
          <Kpi label={tx('Uyum (7 gün)', 'Adherence (7d)')} value={week.percent !== null ? `%${week.percent}` : '--'} tone={week.percent === null ? undefined : week.percent >= 80 ? 'good' : week.percent >= 50 ? 'warn' : 'bad'} sub={week.expected ? `${week.taken}/${week.expected}` : undefined} />
        </KpiRow>

        <FinanceSection
          title={tx('Su', 'Water')}
          icon="water-outline"
          actions={<SmallButton label={tx('Ayarlar', 'Settings')} icon="settings-outline" onPress={() => setWaterDialog(true)} disabled={disabled} />}
        >
          <View style={styles.progressTrack} accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.min(100, percent) }}>
            <View style={[styles.progressFill, { width: `${Math.min(100, percent)}%` }]} />
          </View>
          <FText style={styles.waterTotal}>
            {formatWater(total, water, lang)} / {formatWater(water.goalMl, water, lang)}
            <FText style={fStyles.mutedText}>{percent >= 100 ? tx('  · hedef tamam 🎉', '  · goal reached 🎉') : `  · ${formatWater(Math.max(0, water.goalMl - total), water, lang)} ${tx('kaldı', 'left')}`}</FText>
          </FText>
          <AppButton title={tx(`+1 bardak (${water.glassMl} ml)`, `+1 glass (${water.glassMl} ml)`)} onPress={() => drink(water.glassMl)} disabled={disabled} leftIcon={<Ionicons name="water" size={18} color={homeColors.textPrimary} />} />
          <View style={styles.customRow}>
            <View style={fStyles.colFlex}>
              <Field
                label={water.unit === 'glass' ? tx('Bardak sayısı', 'Glasses') : tx('Miktar (ml)', 'Amount (ml)')}
                value={customAmount}
                onChangeText={(text) => setCustomAmount(text.replace(/[^\d.,]/g, '').slice(0, 6))}
                keyboardType="decimal-pad"
                placeholder={water.unit === 'glass' ? '1,5' : '330'}
                onSubmitEditing={addCustom}
              />
            </View>
            <View style={styles.customButtons}>
              <SmallButton label={tx('Ekle', 'Add')} icon="add" onPress={addCustom} disabled={disabled || !customAmount} />
            </View>
          </View>
          <SmallButton label={tx('Sonuncuyu geri al', 'Undo last')} icon="arrow-undo-outline" onPress={undoLastDrink} disabled={disabled || !(state.waterLog[today] || []).length} />
          <View style={styles.bars}>
            {history.map((day) => (
              <View key={day.date} style={styles.bar} accessible accessibilityLabel={`${dayName(day.date)}: ${formatWater(day.total, water, lang)}`}>
                <View style={styles.barTrack}>
                  <View style={[styles.barFill, { height: `${historyMax > 0 ? Math.round((day.total / historyMax) * 100) : 0}%`, opacity: day.percent >= 100 ? 1 : 0.55 }]} />
                </View>
                <FText style={[styles.barLabel, day.date === today ? styles.barLabelToday : null]} numberOfLines={1}>{dayName(day.date)}</FText>
              </View>
            ))}
          </View>
          <View style={styles.reminderRow}>
            <FText style={[fStyles.mutedText, fStyles.colFlex]}>
              {water.reminder.enabled
                ? tx(`Hatırlatma: ${water.reminder.start}–${water.reminder.end}, ${water.reminder.everyHours} saatte bir (${waterReminderTimes(water).length}/gün)`, `Reminder: ${water.reminder.start}–${water.reminder.end}, every ${water.reminder.everyHours} h`)
                : tx('Su hatırlatması kapalı.', 'Water reminder is off.')}
            </FText>
            <Chip
              label={water.reminder.enabled ? tx('Açık', 'On') : tx('Aç', 'Turn on')}
              active={water.reminder.enabled}
              disabled={disabled}
              onPress={() => {
                if (water.reminder.enabled) update((current) => ({ ...current, water: { ...current.water, reminder: { ...current.water.reminder, enabled: false } } }));
                else enableReminder((current) => ({ ...current, water: { ...current.water, reminder: { ...current.water.reminder, enabled: true } } }));
              }}
            />
          </View>
        </FinanceSection>

        <FinanceSection title={tx('Bugünkü ilaçlar', "Today's medicines")} icon="medkit-outline">
          {doses.length === 0 ? (
            <FText style={fStyles.emptyText}>{activeMeds.length ? tx('Bugün için planlı doz yok.', 'No doses planned today.') : tx('İlaç eklediğinde bugünkü dozlar burada listelenir.', 'Add a medicine to see today’s doses here.')}</FText>
          ) : doses.map((dose) => {
            const late = !dose.status && timeToMinutes(dose.time) < minutes;
            return (
              <View key={dose.slot} style={[styles.doseRow, dose.status === 'taken' ? styles.doseTaken : late ? styles.doseLate : null, dose.status === 'skipped' ? styles.doseSkipped : null]}>
                <View style={styles.doseHead}>
                  <FText style={styles.doseTime}>{dose.time}</FText>
                  <View style={fStyles.colFlex}>
                    <FText style={styles.doseName} numberOfLines={2}>{dose.medicine.name}</FText>
                    <FText style={fStyles.mutedText}>
                      {[dose.medicine.dose, dose.status === 'taken' ? tx('alındı', 'taken') : dose.status === 'skipped' ? tx('atlandı', 'skipped') : late ? tx('saati geçti', 'overdue') : ''].filter(Boolean).join(' · ')}
                    </FText>
                  </View>
                </View>
                <ChipRow>
                  <Chip label={tx('Aldım', 'Taken')} active={dose.status === 'taken'} tone={dose.status === 'taken' ? 'ok' : undefined} onPress={() => markDose(dose, 'taken')} disabled={disabled} />
                  <Chip label={tx('Atla', 'Skip')} active={dose.status === 'skipped'} onPress={() => markDose(dose, 'skipped')} disabled={disabled} />
                </ChipRow>
              </View>
            );
          })}
          <View style={styles.adherenceRow}>
            {week.days.map((day) => (
              <View
                key={day.date}
                style={[styles.adhDay, day.expected === 0 ? null : day.taken >= day.expected ? styles.adhFull : day.taken > 0 ? styles.adhPart : styles.adhMiss]}
                accessible
                accessibilityLabel={`${dayName(day.date)}: ${day.taken}/${day.expected}`}
              >
                <FText style={styles.adhLabel} numberOfLines={1}>{dayName(day.date)}</FText>
                <FText style={styles.adhValue}>{day.expected ? `${day.taken}/${day.expected}` : '–'}</FText>
              </View>
            ))}
          </View>
        </FinanceSection>

        <FinanceSection
          title={tx('İlaçlarım', 'My medicines')}
          icon="list-outline"
          actions={<SmallButton label={tx('Ekle', 'Add')} icon="add" onPress={() => setMedicineDialog({ medicine: null })} disabled={disabled} />}
        >
          {store.hydrated && state.medicines.length === 0 ? (
            <View style={styles.empty}>
              <FText style={fStyles.emptyText}>{tx('İlacın adını, dozunu ve saatlerini ekle; istersen saatinde bildirim gelsin.', 'Add a medicine with its dose and times; get a notification on time if you like.')}</FText>
              <AppButton title={tx('İlk ilacı ekle', 'Add the first medicine')} onPress={() => setMedicineDialog({ medicine: null })} disabled={disabled} />
            </View>
          ) : null}
          {[...activeMeds, ...endedMeds].map((medicine) => {
            const ended = endedMeds.includes(medicine);
            return (
              <View key={medicine.id} style={[styles.medRow, ended ? styles.medEnded : null]}>
                <View style={fStyles.colFlex}>
                  <FText style={styles.doseName} numberOfLines={2}>{medicine.name}{medicine.dose ? ` · ${medicine.dose}` : ''}</FText>
                  <FText style={fStyles.mutedText}>
                    {medicine.times.join(', ') || tx('Saat yok', 'No times')} · {describeDays(medicine.days, lang)}
                    {medicine.startDate || medicine.endDate ? ` · ${medicine.startDate ? formatIsoDateTr(medicine.startDate) : '…'} – ${medicine.endDate ? formatIsoDateTr(medicine.endDate) : '…'}` : ''}
                  </FText>
                  {medicine.notes ? <FText style={fStyles.mutedText} numberOfLines={3}>{medicine.notes}</FText> : null}
                  {ended ? <FText style={styles.endedText}>{medicine.archived ? tx('Arşivde', 'Archived') : tx('Bitti', 'Ended')}</FText> : null}
                </View>
                <View style={styles.medButtons}>
                  <SmallButton
                    icon={medicine.remind ? 'notifications' : 'notifications-off-outline'}
                    onPress={() => toggleMedicineReminder(medicine)}
                    disabled={disabled || ended}
                    accessibilityLabel={medicine.remind ? tx('Bildirimi kapat', 'Turn reminder off') : tx('Bildirimi aç', 'Turn reminder on')}
                  />
                  <SmallButton icon="create-outline" onPress={() => setMedicineDialog({ medicine })} disabled={disabled} accessibilityLabel={tx('Düzenle', 'Edit')} />
                  <SmallButton icon="trash-outline" danger onPress={() => deleteMedicine(medicine)} disabled={disabled} accessibilityLabel={tx('Sil', 'Delete')} />
                </View>
              </View>
            );
          })}
        </FinanceSection>

        <FText style={fStyles.disclaimer}>
          {tx('Bu araç hatırlatma amaçlıdır; ilaç kullanımı için doktorunun ve prospektüsün talimatlarına uy. Bildirimler bu telefonda planlanır.', 'This is a reminder tool only; follow your doctor’s instructions. Notifications are scheduled on this phone.')}
        </FText>
      </ScrollView>

      {medicineDialog ? (
        <MedicineFormModal
          initial={medicineDialog.medicine}
          today={today}
          tx={tx}
          lang={lang}
          onClose={() => setMedicineDialog(null)}
          onSave={(medicine) => saveMedicine(medicine, medicineDialog.medicine)}
        />
      ) : null}
      {waterDialog ? <WaterFormModal initial={water} tx={tx} onClose={() => setWaterDialog(false)} onSave={saveWater} /> : null}
    </AppScreen>
  );
}

function FormModal({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.modalCard}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
          <FText style={styles.modalTitle} accessibilityRole="header">{title}</FText>
          {children}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

function WaterFormModal({ initial, tx, onClose, onSave }: { initial: WaterSettings; tx: Tx; onClose: () => void; onSave: (water: WaterSettings) => void }) {
  const [unit, setUnit] = useState<'ml' | 'glass'>(initial.unit);
  const [glass, setGlass] = useState(String(initial.glassMl));
  const [goal, setGoal] = useState(String(initial.goalMl));
  const [enabled, setEnabled] = useState(initial.reminder.enabled);
  const [everyHours, setEveryHours] = useState(initial.reminder.everyHours);
  const [start, setStart] = useState(initial.reminder.start);
  const [end, setEnd] = useState(initial.reminder.end);
  const [submitted, setSubmitted] = useState(false);

  const glassValue = Number(glass);
  const glassError = !Number.isInteger(glassValue) || glassValue < 50 || glassValue > 2000 ? tx('50–2000 ml arası gir.', 'Enter 50–2000 ml.') : undefined;
  const goalValue = Number(goal);
  const goalError = !Number.isInteger(goalValue) || goalValue < 250 || goalValue > 10000 ? tx('250–10.000 ml arası gir.', 'Enter 250–10,000 ml.') : undefined;
  const startTime = parseTimeInput(start);
  const endTime = parseTimeInput(end);
  // An end earlier than the start is fine: the window crosses midnight (e.g. 15:00 → 07:00).
  const timeError = !startTime || !endTime
    ? tx('SS:DD biçiminde gir (örn. 09:00).', 'Use HH:MM (e.g. 09:00).')
    : endTime === startTime ? tx('Başlangıç ve bitiş aynı olamaz.', 'Start and end cannot be the same.') : undefined;
  const previewTimes = timeError || !startTime || !endTime
    ? []
    : waterReminderTimes({ ...initial, reminder: { ...initial.reminder, everyHours, start: startTime, end: endTime } });
  const timeHint = timeError || !startTime || !endTime
    ? undefined
    : `${isOvernightWindow(startTime, endTime) ? tx('Gece yarısını geçer · ', 'Crosses midnight · ') : ''}${previewTimes.join(', ')}`;

  const submit = () => {
    setSubmitted(true);
    if (glassError || goalError || (enabled && timeError)) return;
    onSave({
      ...initial,
      unit,
      glassMl: glassValue,
      goalMl: goalValue,
      reminder: { ...initial.reminder, enabled, everyHours, start: timeError ? initial.reminder.start : (startTime as string), end: timeError ? initial.reminder.end : (endTime as string) },
    });
  };

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <FormModal title={tx('Su ayarları', 'Water settings')}>
        <View style={fStyles.field}>
          <FText style={fStyles.fieldLabel}>{tx('Gösterim', 'Show as')}</FText>
          <ChipRow>
            <Chip label={tx('Mililitre', 'Millilitres')} active={unit === 'ml'} onPress={() => setUnit('ml')} />
            <Chip label={tx('Bardak', 'Glasses')} active={unit === 'glass'} onPress={() => setUnit('glass')} />
          </ChipRow>
        </View>
        <Field label={tx('Bardak boyu (ml)', 'Glass size (ml)')} value={glass} onChangeText={(text) => setGlass(text.replace(/[^\d]/g, '').slice(0, 4))} keyboardType="number-pad" error={submitted || glass ? glassError : undefined} />
        <Field
          label={tx('Günlük hedef (ml)', 'Daily goal (ml)')}
          value={goal}
          onChangeText={(text) => setGoal(text.replace(/[^\d]/g, '').slice(0, 5))}
          keyboardType="number-pad"
          error={submitted || goal ? goalError : undefined}
          hint={!goalError && !glassError ? tx(`≈ ${Math.round((goalValue / glassValue) * 10) / 10} bardak`, `≈ ${Math.round((goalValue / glassValue) * 10) / 10} glasses`) : undefined}
        />
        <View style={fStyles.field}>
          <FText style={fStyles.fieldLabel}>{tx('Su hatırlatması', 'Water reminder')}</FText>
          <ChipRow>
            <Chip label={tx('Kapalı', 'Off')} active={!enabled} onPress={() => setEnabled(false)} />
            <Chip label={tx('Açık', 'On')} active={enabled} onPress={() => setEnabled(true)} />
          </ChipRow>
        </View>
        {enabled ? (
          <>
            <ChipRow>
              {[1, 2, 3, 4].map((hours) => <Chip key={hours} label={tx(`${hours} saatte bir`, `Every ${hours} h`)} active={everyHours === hours} onPress={() => setEveryHours(hours)} />)}
            </ChipRow>
            <View style={fStyles.twoCol}>
              <View style={fStyles.colFlex}>
                <Field label={tx('Başlangıç', 'From')} value={start} onChangeText={setStart} keyboardType="numbers-and-punctuation" placeholder="09:00" maxLength={5} error={submitted ? timeError : undefined} />
              </View>
              <View style={fStyles.colFlex}>
                <Field label={tx('Bitiş', 'To')} value={end} onChangeText={setEnd} keyboardType="numbers-and-punctuation" placeholder="21:00" maxLength={5} hint={timeHint} />
              </View>
            </View>
            <FText style={fStyles.mutedText}>{tx('Açtığında bildirim izni istenir.', 'Notification permission is asked when you turn it on.')}</FText>
          </>
        ) : null}
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
          <AppButton title={tx('Kaydet', 'Save')} onPress={submit} style={fStyles.buttonFlex} />
        </View>
      </FormModal>
    </Modal>
  );
}

function MedicineFormModal({ initial, today, tx, lang, onClose, onSave }: { initial: Medicine | null; today: string; tx: Tx; lang: Lang; onClose: () => void; onSave: (medicine: Medicine) => void }) {
  const [name, setName] = useState(initial?.name || '');
  const [dose, setDose] = useState(initial?.dose || '');
  const [times, setTimes] = useState<string[]>(initial?.times || ['09:00']);
  const [newTime, setNewTime] = useState('');
  const [everyDay, setEveryDay] = useState(!initial || initial.days.length === 0);
  const [days, setDays] = useState<number[]>(initial?.days.length ? initial.days : [1, 2, 3, 4, 5]);
  const [startText, setStartText] = useState(initial?.startDate ? formatIsoDateTr(initial.startDate) : initial ? '' : formatIsoDateTr(today));
  const [endText, setEndText] = useState(initial?.endDate ? formatIsoDateTr(initial.endDate) : '');
  const [notes, setNotes] = useState(initial?.notes || '');
  const [remind, setRemind] = useState(Boolean(initial?.remind));
  const [archived, setArchived] = useState(Boolean(initial?.archived));
  const [submitted, setSubmitted] = useState(false);
  const dayNames = lang === 'en' ? WEEKDAY_SHORT_EN : WEEKDAY_SHORT_TR;

  const startDate = startText.trim() ? parseUserDate(startText) : null;
  const endDate = endText.trim() ? parseUserDate(endText) : null;
  const nameError = !name.trim() ? tx('İlacın adını yaz.', 'Enter the name.') : undefined;
  const timesError = times.length === 0 ? tx('En az bir saat ekle.', 'Add at least one time.') : undefined;
  const daysError = !everyDay && days.length === 0 ? tx('En az bir gün seç.', 'Pick at least one day.') : undefined;
  const startError = startText.trim() && !startDate ? tx('GG.AA.YYYY biçiminde gir.', 'Use DD.MM.YYYY.') : undefined;
  const endError = endText.trim() && !endDate
    ? tx('GG.AA.YYYY biçiminde gir.', 'Use DD.MM.YYYY.')
    : startDate && endDate && endDate < startDate ? tx('Bitiş başlangıçtan önce olamaz.', 'End cannot be before start.') : undefined;
  const newTimeParsed = newTime.trim() ? parseTimeInput(newTime) : null;

  const addTime = (time: string | null) => {
    if (!time) return;
    setTimes((current) => normalizeTimes([...current, time]));
    setNewTime('');
  };

  const submit = () => {
    setSubmitted(true);
    if (nameError || timesError || daysError || startError || endError) return;
    const medicine = {
      ...(initial || {}),
      id: initial?.id || createMedicineId(),
      name: name.trim().slice(0, 80),
      times: normalizeTimes(times),
      days: everyDay || days.length === 7 ? [] : [...days].sort((a, b) => a - b),
      createdAt: initial?.createdAt || Date.now(),
    } as Medicine;
    const setOptional = (field: 'dose' | 'notes' | 'startDate' | 'endDate', value: string | null) => {
      if (value) medicine[field] = value;
      else delete medicine[field];
    };
    setOptional('dose', dose.trim().slice(0, 60));
    setOptional('notes', notes.trim().slice(0, 300));
    setOptional('startDate', startDate);
    setOptional('endDate', endDate);
    if (remind) medicine.remind = true;
    else delete medicine.remind;
    if (archived) medicine.archived = true;
    else delete medicine.archived;
    onSave(medicine);
  };

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <FormModal title={initial ? tx('İlacı düzenle', 'Edit medicine') : tx('İlaç ekle', 'Add medicine')}>
        <Field label={tx('İlaç adı', 'Name')} value={name} onChangeText={setName} maxLength={80} placeholder={tx('Örn: D vitamini', 'Ex: Vitamin D')} error={submitted ? nameError : undefined} />
        <Field label={tx('Doz (opsiyonel)', 'Dose (optional)')} value={dose} onChangeText={setDose} maxLength={60} placeholder={tx('Örn: 1 tablet', 'Ex: 1 tablet')} />
        <View style={fStyles.field}>
          <FText style={fStyles.fieldLabel}>{tx('Saatler (dokununca kaldırılır)', 'Times (tap to remove)')}</FText>
          <ChipRow>
            {times.map((time) => <Chip key={time} label={`${time}  ✕`} active onPress={() => setTimes((current) => current.filter((item) => item !== time))} />)}
          </ChipRow>
          <View style={styles.customRow}>
            <View style={fStyles.colFlex}>
              <Field
                label={tx('Yeni saat', 'New time')}
                value={newTime}
                onChangeText={setNewTime}
                keyboardType="numbers-and-punctuation"
                placeholder="SS:DD"
                maxLength={5}
                error={newTime.trim() && !newTimeParsed ? tx('Örn. 08:30', 'Ex. 08:30') : undefined}
                onSubmitEditing={() => addTime(newTimeParsed)}
              />
            </View>
            <View style={styles.customButtons}>
              <SmallButton label={tx('Ekle', 'Add')} icon="add" onPress={() => addTime(newTimeParsed)} disabled={!newTimeParsed} />
            </View>
          </View>
          <ChipRow>
            {QUICK_TIMES.filter((time) => !times.includes(time)).map((time) => <Chip key={time} label={`+ ${time}`} onPress={() => addTime(time)} />)}
          </ChipRow>
          {submitted && timesError ? <FText style={fStyles.fieldError}>{timesError}</FText> : null}
        </View>
        <View style={fStyles.field}>
          <FText style={fStyles.fieldLabel}>{tx('Günler', 'Days')}</FText>
          <ChipRow>
            <Chip label={tx('Her gün', 'Every day')} active={everyDay} onPress={() => setEveryDay(true)} />
            <Chip label={tx('Belirli günler', 'Chosen days')} active={!everyDay} onPress={() => setEveryDay(false)} />
          </ChipRow>
          {!everyDay ? (
            <ChipRow>
              {WEEK_ORDER.map((day) => (
                <Chip key={day} label={dayNames[day]} active={days.includes(day)} onPress={() => setDays((current) => (current.includes(day) ? current.filter((item) => item !== day) : [...current, day]))} />
              ))}
            </ChipRow>
          ) : null}
          {submitted && daysError ? <FText style={fStyles.fieldError}>{daysError}</FText> : null}
        </View>
        <View style={fStyles.twoCol}>
          <View style={fStyles.colFlex}>
            <Field label={tx('Başlangıç', 'Start')} value={startText} onChangeText={setStartText} keyboardType="numbers-and-punctuation" placeholder="GG.AA.YYYY" error={startError} />
          </View>
          <View style={fStyles.colFlex}>
            <Field label={tx('Bitiş (ops.)', 'End (opt.)')} value={endText} onChangeText={setEndText} keyboardType="numbers-and-punctuation" placeholder="GG.AA.YYYY" error={endError} />
          </View>
        </View>
        <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={notes} onChangeText={setNotes} maxLength={300} placeholder={tx('Örn: Tok karnına', 'Ex: After a meal')} />
        <View style={fStyles.field}>
          <FText style={fStyles.fieldLabel}>{tx('Bildirim', 'Notification')}</FText>
          <ChipRow>
            <Chip label={tx('Kapalı', 'Off')} active={!remind} onPress={() => setRemind(false)} />
            <Chip label={tx('Saatinde hatırlat', 'Remind on time')} active={remind} onPress={() => setRemind(true)} />
          </ChipRow>
          {remind && !initial?.remind ? <FText style={fStyles.mutedText}>{tx('Kaydedince bildirim izni istenir.', 'Notification permission is asked on save.')}</FText> : null}
        </View>
        {initial ? (
          <ChipRow>
            <Chip label={tx('Arşivle (artık kullanmıyorum)', 'Archive (no longer taking)')} active={archived} onPress={() => setArchived((value) => !value)} />
          </ChipRow>
        ) : null}
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
          <AppButton title={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} onPress={submit} style={fStyles.buttonFlex} />
        </View>
      </FormModal>
    </Modal>
  );
}

const styles = StyleSheet.create({
  empty: { gap: 10 },
  progressTrack: { height: 14, borderRadius: 999, overflow: 'hidden', backgroundColor: homeColors.surfaceSecondary },
  progressFill: { height: '100%', borderRadius: 999, backgroundColor: WATER },
  waterTotal: { color: homeColors.textPrimary, fontSize: 18, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  customRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  customButtons: { paddingBottom: 4 },
  bars: { flexDirection: 'row', gap: 6, alignItems: 'flex-end' },
  bar: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4 },
  barTrack: { width: '100%', maxWidth: 28, height: 70, justifyContent: 'flex-end', borderRadius: 6, overflow: 'hidden', backgroundColor: homeColors.surfaceSecondary },
  barFill: { width: '100%', backgroundColor: WATER },
  barLabel: { color: homeColors.textMuted, fontSize: 10 },
  barLabelToday: { color: homeColors.textPrimary, fontFamily: uiFonts.extrabold },
  reminderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  doseRow: { gap: 8, padding: 10, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  doseTaken: { borderColor: '#1F7A3D' },
  doseLate: { borderColor: '#7A5A1A' },
  doseSkipped: { opacity: 0.7 },
  doseHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  doseTime: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  doseName: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  adherenceRow: { flexDirection: 'row', gap: 4 },
  adhDay: { flex: 1, minWidth: 0, alignItems: 'center', gap: 2, paddingVertical: 6, borderRadius: uiRadius.md, backgroundColor: homeColors.surfaceSecondary },
  adhFull: { backgroundColor: homeColors.successSoft },
  adhPart: { backgroundColor: homeColors.warningSoft },
  adhMiss: { backgroundColor: homeColors.dangerSoft },
  adhLabel: { color: homeColors.textMuted, fontSize: 10 },
  adhValue: { color: homeColors.textPrimary, fontSize: 12, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  medRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 10, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  medEnded: { opacity: 0.7 },
  medButtons: { gap: 6 },
  endedText: { color: homeColors.warning, fontSize: 12, fontFamily: uiFonts.bold },
  modalOverlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '90%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  modalContent: { gap: 12, padding: 18 },
  modalTitle: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center' },
});
