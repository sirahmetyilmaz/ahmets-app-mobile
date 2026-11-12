import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import React, { useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Chip, ChipRow, Field, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { homeColors } from '@/components/screens/home/homeTheme';
import {
  PACK_CATEGORIES,
  PACK_TEMPLATES,
  TRAVEL_KEY,
  applyPackTemplate,
  countdownLabel,
  createTravelId,
  defaultTripId,
  formatDayMonthTr,
  formatTrDate,
  formatTripRange,
  groupTrips,
  hasPackItem,
  isValidTime,
  normalizeTrips,
  packingByCategory,
  packingListText,
  packingProgress,
  parseTrDate,
  planByDay,
  todayIso,
  tripDayCount,
  tripPhase,
  weekdayTr,
  type PackCategory,
  type PackItem,
  type PlanItem,
  type Trip,
} from '@/components/screens/life/travelCore';
import { useStoredUnreadable } from '@/components/screens/life/useStoredUnreadable';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';
import { formatNumberTr, formatTry, parseLocaleNumber } from '@/utils/numberFormat';

// Synced with the web app ('/seyahat'): '@Travel:trips' = Trip[]. Model + logic in travelCore.ts (identical on web and mobile).

type Tx = (tr: string, en: string) => string;

export default function SeyahatScreen() {
  const { tx, language } = useLanguage();
  const en = language === 'en';
  const { showSnackbar } = useSnackbar();
  const store = usePersistentJson(TRAVEL_KEY, normalizeTrips);
  const { unreadable } = useStoredUnreadable(TRAVEL_KEY, 'array');
  const trips = store.value;
  const today = todayIso();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [tripDialog, setTripDialog] = useState<{ trip: Trip | null } | null>(null);
  const [planDialog, setPlanDialog] = useState<{ item: PlanItem | null; date?: string } | null>(null);
  const locked = unreadable || !store.hydrated;

  /** Every write goes through here: nothing is saved over unreadable stored data. */
  const mutate = (producer: (current: Trip[]) => Trip[]) => {
    if (unreadable) {
      showSnackbar({ message: tx('Kayıtlı seyahatler okunamadı; değişiklik kaydedilmedi.', 'Saved trips could not be read; nothing was saved.'), tone: 'error' });
      return;
    }
    store.update(producer);
  };

  const groups = useMemo(() => groupTrips(trips, today), [trips, today]);
  const effectiveId = selectedId ?? defaultTripId(trips, today);
  const selected = trips.find((trip) => trip.id === effectiveId) || null;
  const nextTrip = groups.upcoming.find((trip) => tripPhase(trip, today) !== 'undated') || null;
  const nextProgress = nextTrip ? packingProgress(nextTrip.packing) : null;

  const updateTrip = (id: string, producer: (trip: Trip) => Trip) => mutate((current) => current.map((trip) => (trip.id === id ? producer(trip) : trip)));

  const saveTrip = (trip: Trip, isNew: boolean) => {
    mutate((current) => (current.some((item) => item.id === trip.id) ? current.map((item) => (item.id === trip.id ? trip : item)) : [...current, trip]));
    setTripDialog(null);
    if (isNew) setSelectedId(trip.id);
    haptic('success');
    showSnackbar({ message: isNew ? tx(`“${trip.name}” eklendi.`, `“${trip.name}” added.`) : tx('Seyahat güncellendi.', 'Trip updated.'), tone: 'success' });
  };

  const deleteTrip = (trip: Trip) => {
    const index = trips.findIndex((item) => item.id === trip.id);
    if (index < 0) return;
    mutate((current) => current.filter((item) => item.id !== trip.id));
    setSelectedId('');
    showSnackbar({
      message: tx(`“${trip.name}” silindi.`, `“${trip.name}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          mutate((current) => {
            if (current.some((item) => item.id === trip.id)) return current;
            const next = [...current];
            next.splice(Math.min(index, next.length), 0, trip);
            return next;
          });
          setSelectedId(trip.id);
        },
      },
    });
  };

  const confirmDeleteTrip = (trip: Trip) =>
    Alert.alert(tx('Seyahat silinsin mi?', 'Delete trip?'), tx(`“${trip.name}” planı ve valiz listesiyle birlikte silinecek.`, `“${trip.name}” will be deleted with its plan and packing list.`), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => deleteTrip(trip) },
    ]);

  const removeFromTrip = (tripId: string, field: 'plan' | 'packing', itemId: string, message: string) => {
    const trip = trips.find((item) => item.id === tripId);
    const list = (trip?.[field] || []) as { id: string }[];
    const index = list.findIndex((item) => item.id === itemId);
    if (!trip || index < 0) return;
    const removed = list[index];
    mutate((current) => current.map((item) => (item.id === tripId ? { ...item, [field]: (item[field] as { id: string }[]).filter((entry) => entry.id !== itemId) } : item)));
    showSnackbar({
      message,
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () =>
          mutate((current) =>
            current.map((item) => {
              if (item.id !== tripId) return item;
              const entries = item[field] as { id: string }[];
              if (entries.some((entry) => entry.id === itemId)) return item;
              const next = [...entries];
              next.splice(Math.min(index, next.length), 0, removed);
              return { ...item, [field]: next };
            })),
      },
    });
  };

  const savePlanItem = (item: PlanItem) => {
    if (!selected) return;
    updateTrip(selected.id, (trip) => ({
      ...trip,
      plan: trip.plan.some((entry) => entry.id === item.id) ? trip.plan.map((entry) => (entry.id === item.id ? item : entry)) : [...trip.plan, item],
    }));
    setPlanDialog(null);
  };

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Seyahat', 'Travel')} icon="airplane-outline" subtitle={tx('Gezi planı, geri sayım ve valiz listesi.', 'Trip plan, countdown and packing list.')} />

        {unreadable ? (
          <Note tone="bad">{tx('Kayıtlı seyahat verisi okunamadı. Verini korumak için değişiklikler kaydedilmiyor; senkronu bekle ya da Yedekler’den geri yükle.', 'Saved trips could not be read. To protect them nothing is saved; wait for sync or restore a backup.')}</Note>
        ) : null}

        <KpiRow>
          <Kpi
            label={tx('Sıradaki seyahat', 'Next trip')}
            value={nextTrip ? countdownLabel(nextTrip, today, en) : '--'}
            tone={nextTrip ? 'accent' : undefined}
            sub={nextTrip ? `${nextTrip.name} · ${formatTripRange(nextTrip.startDate, nextTrip.endDate)}` : tx('Planlanmış seyahat yok', 'No trip planned')}
          />
          <Kpi
            label={tx('Valiz', 'Packing')}
            value={nextProgress && nextProgress.total ? `%${nextProgress.percent}` : '--'}
            sub={nextProgress && nextProgress.total ? tx(`${nextProgress.done}/${nextProgress.total} eşya hazır`, `${nextProgress.done}/${nextProgress.total} packed`) : undefined}
          />
        </KpiRow>

        <FinanceSection
          title={tx('Seyahatlerim', 'My trips')}
          icon="airplane-outline"
          actions={<SmallButton label={tx('Yeni', 'New')} icon="add" onPress={() => setTripDialog({ trip: null })} disabled={locked} />}
        >
          {store.hydrated && trips.length === 0 ? (
            <View style={styles.empty}>
              <FText style={styles.emptyTitle}>{tx('Henüz seyahat yok', 'No trips yet')}</FText>
              <FText style={fStyles.emptyText}>{tx('Bir gezi ekle; geri sayımı, gün gün planı ve valiz listesini burada tut.', 'Add a trip to keep its countdown, daily plan and packing list here.')}</FText>
              <AppButton title={tx('İlk seyahati ekle', 'Add the first trip')} onPress={() => setTripDialog({ trip: null })} disabled={locked} leftIcon={<Ionicons name="add" size={20} color={uiColors.textPrimary} />} />
            </View>
          ) : null}
          {groups.upcoming.length ? <FText style={fStyles.subtitle}>{tx('Yaklaşan', 'Upcoming')}</FText> : null}
          {groups.upcoming.map((trip) => <TripRow key={trip.id} trip={trip} today={today} en={en} active={trip.id === selected?.id} onPress={() => setSelectedId(trip.id)} />)}
          {groups.past.length ? (
            <SmallButton
              label={showPast ? tx('Geçmişi gizle', 'Hide past') : `${tx('Geçmiş seyahatler', 'Past trips')} (${groups.past.length})`}
              icon={showPast ? 'chevron-up' : 'chevron-down'}
              onPress={() => setShowPast((value) => !value)}
            />
          ) : null}
          {showPast ? groups.past.map((trip) => <TripRow key={trip.id} trip={trip} today={today} en={en} active={trip.id === selected?.id} onPress={() => setSelectedId(trip.id)} />) : null}
        </FinanceSection>

        {selected ? (
          <>
            <FinanceSection
              title={selected.name}
              icon="location-outline"
              actions={(
                <>
                  <SmallButton icon="create-outline" onPress={() => setTripDialog({ trip: selected })} disabled={locked} accessibilityLabel={tx('Düzenle', 'Edit')} />
                  <SmallButton icon="trash-outline" danger onPress={() => confirmDeleteTrip(selected)} disabled={locked} accessibilityLabel={tx('Sil', 'Delete')} />
                </>
              )}
            >
              <ChipRow>
                <Chip label={countdownLabel(selected, today, en)} tone={tripPhase(selected, today) === 'past' ? 'info' : 'ok'} />
                {selected.destination ? <Chip label={selected.destination} /> : null}
                {selected.startDate ? <Chip label={`${formatTripRange(selected.startDate, selected.endDate)} · ${tripDayCount(selected)} ${tx('gün', 'days')}`} /> : null}
                {selected.budget ? <Chip label={`${tx('Bütçe', 'Budget')} ${formatTry(selected.budget)}`} /> : null}
              </ChipRow>
              {selected.notes ? <FText style={styles.notes} selectable>{selected.notes}</FText> : null}
            </FinanceSection>

            <PlanSection
              trip={selected}
              tx={tx}
              disabled={locked}
              onAdd={(date) => setPlanDialog({ item: null, date })}
              onEdit={(item) => setPlanDialog({ item })}
              onDelete={(item) => removeFromTrip(selected.id, 'plan', item.id, tx(`“${item.title}” plandan silindi.`, `“${item.title}” removed.`))}
            />

            <PackingSection
              trip={selected}
              tx={tx}
              en={en}
              disabled={locked}
              onChange={(producer) => updateTrip(selected.id, (trip) => ({ ...trip, packing: producer(trip.packing) }))}
              onDelete={(item) => removeFromTrip(selected.id, 'packing', item.id, tx(`“${item.name}” listeden silindi.`, `“${item.name}” removed.`))}
              onUncheckAll={() => {
                const checkedIds = new Set(selected.packing.filter((item) => item.checked).map((item) => item.id));
                updateTrip(selected.id, (trip) => ({ ...trip, packing: trip.packing.map((item) => (item.checked ? { ...item, checked: false } : item)) }));
                showSnackbar({
                  message: tx('Tüm işaretler kaldırıldı.', 'All checks cleared.'),
                  action: {
                    label: tx('Geri al', 'Undo'),
                    onAction: () => updateTrip(selected.id, (trip) => ({ ...trip, packing: trip.packing.map((item) => (checkedIds.has(item.id) ? { ...item, checked: true } : item)) })),
                  },
                });
              }}
              onTemplate={(templateId) => {
                const result = applyPackTemplate(selected.packing, templateId);
                if (result.added) updateTrip(selected.id, (trip) => ({ ...trip, packing: applyPackTemplate(trip.packing, templateId).items }));
                haptic(result.added ? 'success' : 'selection');
                showSnackbar({
                  message: result.added
                    ? tx(`${result.added} eşya eklendi${result.skipped ? `, ${result.skipped} tanesi zaten listedeydi` : ''}.`, `${result.added} items added.`)
                    : tx('Bu şablondaki her şey zaten listede.', 'Everything in this template is already listed.'),
                  tone: result.added ? 'success' : 'info',
                });
              }}
              onCopy={async () => {
                try {
                  await Clipboard.setStringAsync(packingListText(selected, en));
                  haptic('success');
                  showSnackbar({ message: tx('Valiz listesi kopyalandı.', 'Packing list copied.'), tone: 'success' });
                } catch {
                  showSnackbar({ message: tx('Kopyalanamadı.', 'Could not copy.'), tone: 'error' });
                }
              }}
            />
          </>
        ) : null}
      </ScrollView>

      {tripDialog ? <TripFormModal initial={tripDialog.trip} tx={tx} onClose={() => setTripDialog(null)} onSave={(trip) => saveTrip(trip, !tripDialog.trip)} /> : null}
      {planDialog && selected ? (
        <PlanFormModal trip={selected} initial={planDialog.item} initialDate={planDialog.date} tx={tx} onClose={() => setPlanDialog(null)} onSave={savePlanItem} />
      ) : null}
    </AppScreen>
  );
}

function TripRow({ trip, today, en, active, onPress }: { trip: Trip; today: string; en: boolean; active: boolean; onPress: () => void }) {
  const phase = tripPhase(trip, today);
  const progress = packingProgress(trip.packing);
  const meta = [trip.destination && trip.destination !== trip.name ? trip.destination : '', formatTripRange(trip.startDate, trip.endDate), progress.total ? `${progress.done}/${progress.total}` : '']
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, active ? styles.rowActive : null, pressed ? fStyles.pressed : null]}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <View style={styles.rowMain}>
        <FText style={styles.rowTitle} numberOfLines={2}>{trip.name}</FText>
        {meta ? <FText style={fStyles.mutedText}>{meta}</FText> : null}
      </View>
      <Chip label={countdownLabel(trip, today, en)} tone={phase === 'ongoing' ? 'ok' : phase === 'past' ? 'info' : 'warn'} />
    </Pressable>
  );
}

function PlanSection({ trip, tx, disabled, onAdd, onEdit, onDelete }: {
  trip: Trip;
  tx: Tx;
  disabled: boolean;
  onAdd: (date?: string) => void;
  onEdit: (item: PlanItem) => void;
  onDelete: (item: PlanItem) => void;
}) {
  const days = planByDay(trip);
  const total = tripDayCount(trip);
  return (
    <FinanceSection title={tx('Gün gün plan', 'Daily plan')} icon="map-outline" actions={<SmallButton label={tx('Ekle', 'Add')} icon="add" onPress={() => onAdd()} disabled={disabled} />}>
      {days.length === 0 ? <FText style={fStyles.emptyText}>{tx('Tarih ekleyince günler burada listelenir.', 'Days appear once the trip has dates.')}</FText> : null}
      {days.map((day) => (
        <View key={day.date || 'undated'} style={styles.day}>
          <View style={styles.dayHead}>
            <FText style={styles.dayTitle}>
              {day.date
                ? `${day.dayIndex !== null && day.dayIndex >= 1 && day.dayIndex <= total ? `${day.dayIndex}. ${tx('gün', 'day')} · ` : ''}${formatDayMonthTr(day.date)} ${weekdayTr(day.date)}`
                : tx('Tarihsiz', 'No date')}
            </FText>
            <SmallButton icon="add" onPress={() => onAdd(day.date)} disabled={disabled} accessibilityLabel={tx('Bu güne plan ekle', 'Add to this day')} />
          </View>
          {day.items.length === 0 ? <FText style={fStyles.mutedText}>{tx('Plan yok.', 'Nothing planned.')}</FText> : null}
          {day.items.map((item) => (
            <View key={item.id} style={styles.planItem}>
              <FText style={styles.planTime}>{item.time || '—'}</FText>
              <View style={styles.rowMain}>
                <FText style={styles.planTitle}>{item.title}</FText>
                {item.place ? <FText style={fStyles.mutedText}>{item.place}</FText> : null}
                {item.note ? <FText style={fStyles.mutedText}>{item.note}</FText> : null}
              </View>
              <View style={styles.inlineButtons}>
                <SmallButton icon="create-outline" onPress={() => onEdit(item)} disabled={disabled} accessibilityLabel={tx('Düzenle', 'Edit')} />
                <SmallButton icon="trash-outline" danger onPress={() => onDelete(item)} disabled={disabled} accessibilityLabel={tx('Sil', 'Delete')} />
              </View>
            </View>
          ))}
        </View>
      ))}
    </FinanceSection>
  );
}

function PackingSection({ trip, tx, en, disabled, onChange, onDelete, onUncheckAll, onTemplate, onCopy }: {
  trip: Trip;
  tx: Tx;
  en: boolean;
  disabled: boolean;
  onChange: (producer: (items: PackItem[]) => PackItem[]) => void;
  onDelete: (item: PackItem) => void;
  onUncheckAll: () => void;
  onTemplate: (templateId: string) => void;
  onCopy: () => void;
}) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<PackCategory>('giyim');
  const [error, setError] = useState('');
  const progress = packingProgress(trip.packing);
  const groups = packingByCategory(trip.packing);

  const add = () => {
    const trimmed = name.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!trimmed) return;
    if (hasPackItem(trip.packing, trimmed)) {
      setError(tx('Bu eşya zaten listede.', 'Already on the list.'));
      return;
    }
    onChange((items) => [...items, { id: createTravelId('pack'), name: trimmed, category, checked: false }]);
    setName('');
    setError('');
  };

  return (
    <FinanceSection
      title={tx('Valiz listesi', 'Packing list')}
      icon="briefcase-outline"
      actions={trip.packing.length ? <SmallButton label={tx('Kopyala', 'Copy')} icon="copy-outline" onPress={onCopy} /> : undefined}
    >
      {progress.total ? (
        <View style={styles.progressBox}>
          <View style={styles.progressTrack} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: progress.percent }}>
            <View style={[styles.progressFill, { width: `${progress.percent}%` }]} />
          </View>
          <FText style={fStyles.mutedText}>{tx(`${progress.done}/${progress.total} hazır · %${formatNumberTr(progress.percent, 0)}`, `${progress.done}/${progress.total} packed`)}</FText>
        </View>
      ) : null}

      <View style={fStyles.field}>
        <FText style={fStyles.fieldLabel}>{tx('Hızlı şablon', 'Quick template')}</FText>
        <ChipRow>
          {PACK_TEMPLATES.map((template) => <Chip key={template.id} label={`+ ${en ? template.labelEn : template.label}`} onPress={() => onTemplate(template.id)} disabled={disabled} />)}
        </ChipRow>
      </View>

      <Field
        label={tx('Eşya ekle', 'Add item')}
        value={name}
        onChangeText={(text) => { setName(text); setError(''); }}
        maxLength={80}
        placeholder={tx('Örn: Şarj aleti', 'Ex: Charger')}
        error={error || undefined}
        returnKeyType="done"
        onSubmitEditing={add}
        editable={!disabled}
      />
      <ChipRow>
        {PACK_CATEGORIES.map((item) => <Chip key={item.id} label={en ? item.labelEn : item.label} active={category === item.id} onPress={() => setCategory(item.id)} />)}
      </ChipRow>
      <SmallButton label={tx('Listeye ekle', 'Add to list')} icon="add" onPress={add} disabled={disabled || !name.trim()} />

      {groups.length === 0 ? <FText style={fStyles.emptyText}>{tx('Liste boş. Şablonla başla ya da eşya ekle.', 'Empty. Start with a template or add items.')}</FText> : null}
      {groups.map((group) => (
        <View key={group.id} style={styles.packGroup}>
          <FText style={fStyles.subtitle}>
            {en ? group.labelEn : group.label} <FText style={fStyles.mutedText}>{group.items.filter((item) => item.checked).length}/{group.items.length}</FText>
          </FText>
          {group.items.map((item) => (
            <View key={item.id} style={styles.packItem}>
              <Pressable
                style={({ pressed }) => [styles.packCheck, pressed ? fStyles.pressed : null]}
                onPress={() => {
                  haptic('selection');
                  onChange((items) => items.map((entry) => (entry.id === item.id ? { ...entry, checked: !entry.checked } : entry)));
                }}
                disabled={disabled}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: item.checked, disabled }}
                accessibilityLabel={item.name}
              >
                <Ionicons name={item.checked ? 'checkbox' : 'square-outline'} size={22} color={item.checked ? homeColors.success : homeColors.textSecondary} />
                <FText style={[styles.packName, item.checked ? styles.packDone : null]}>{item.name}</FText>
              </Pressable>
              <SmallButton icon="trash-outline" danger onPress={() => onDelete(item)} disabled={disabled} accessibilityLabel={tx(`${item.name} sil`, `Delete ${item.name}`)} />
            </View>
          ))}
        </View>
      ))}
      {progress.done ? <SmallButton label={tx('İşaretleri kaldır', 'Clear checks')} icon="refresh" onPress={onUncheckAll} disabled={disabled} /> : null}
    </FinanceSection>
  );
}

function FormModal({ title, children, onClose, onSubmit, submitLabel, tx }: { title: string; children: React.ReactNode; onClose: () => void; onSubmit: () => void; submitLabel: string; tx: Tx }) {
  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <FText style={styles.modalTitle} accessibilityRole="header">{title}</FText>
            {children}
            <View style={fStyles.buttonRow}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
              <AppButton title={submitLabel} onPress={onSubmit} style={fStyles.buttonFlex} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function TripFormModal({ initial, tx, onClose, onSave }: { initial: Trip | null; tx: Tx; onClose: () => void; onSave: (trip: Trip) => void }) {
  const [name, setName] = useState(initial?.name || '');
  const [destination, setDestination] = useState(initial?.destination || '');
  const [startText, setStartText] = useState(initial?.startDate ? formatTrDate(initial.startDate) : '');
  const [endText, setEndText] = useState(initial?.endDate && initial.endDate !== initial.startDate ? formatTrDate(initial.endDate) : '');
  const [budget, setBudget] = useState(initial?.budget ? formatNumberTr(initial.budget, 2).replace(/,00$/, '') : '');
  const [notes, setNotes] = useState(initial?.notes || '');
  const [submitted, setSubmitted] = useState(false);

  const startDate = parseTrDate(startText);
  const endDate = endText.trim() ? parseTrDate(endText) : null;
  const nameError = !name.trim() && !destination.trim() ? tx('Bir ad ya da yer gir.', 'Enter a name or place.') : undefined;
  const startError = !startText.trim() ? tx('Gidiş tarihi gerekli.', 'Start date is required.') : !startDate ? tx('GG.AA.YYYY biçiminde gir.', 'Use DD.MM.YYYY.') : undefined;
  const endError = endText.trim() && !endDate ? tx('GG.AA.YYYY biçiminde gir.', 'Use DD.MM.YYYY.') : endDate && startDate && endDate < startDate ? tx('Dönüş, gidişten önce olamaz.', 'Return cannot be before start.') : undefined;
  const budgetValue = budget.trim() ? parseLocaleNumber(budget) : null;
  const budgetError = budgetValue !== null && (!Number.isFinite(budgetValue) || budgetValue <= 0 || budgetValue > 1e10) ? tx('Geçerli bir tutar gir.', 'Enter a valid amount.') : undefined;

  const submit = () => {
    setSubmitted(true);
    if (nameError || startError || endError || budgetError || !startDate) return;
    const trip: Trip & Record<string, unknown> = {
      ...(initial || { plan: [], packing: [] }),
      id: initial?.id || createTravelId('trip'),
      name: (name.trim() || destination.trim()).slice(0, 80),
      destination: destination.trim().slice(0, 80),
      startDate,
      endDate: endDate || startDate,
      createdAt: initial?.createdAt || Date.now(),
      plan: initial?.plan || [],
      packing: initial?.packing || [],
    };
    if (budgetValue !== null) trip.budget = Math.round(budgetValue * 100) / 100;
    else delete trip.budget;
    if (notes.trim()) trip.notes = notes.trim().slice(0, 1000);
    else delete trip.notes;
    onSave(trip);
  };

  return (
    <FormModal title={initial ? tx('Seyahati düzenle', 'Edit trip') : tx('Yeni seyahat', 'New trip')} onClose={onClose} onSubmit={submit} submitLabel={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} tx={tx}>
      <Field label={tx('Seyahat adı', 'Trip name')} value={name} onChangeText={setName} maxLength={80} placeholder={tx('Örn: Roma tatili', 'Ex: Rome holiday')} error={submitted ? nameError : undefined} />
      <Field label={tx('Nereye?', 'Where?')} value={destination} onChangeText={setDestination} maxLength={80} placeholder={tx('Örn: Roma, İtalya', 'Ex: Rome, Italy')} />
      <Field label={tx('Gidiş', 'Start')} value={startText} onChangeText={setStartText} keyboardType="numbers-and-punctuation" placeholder="GG.AA.YYYY" error={submitted || startText ? startError : undefined} />
      <Field label={tx('Dönüş (opsiyonel)', 'Return (optional)')} value={endText} onChangeText={setEndText} keyboardType="numbers-and-punctuation" placeholder="GG.AA.YYYY" error={endError} hint={tx('Boş bırakırsan tek günlük sayılır.', 'Empty = one-day trip.')} />
      <Field label={tx('Bütçe (TL, opsiyonel)', 'Budget (TL, optional)')} value={budget} onChangeText={setBudget} amountDecimals={2} keyboardType="decimal-pad" placeholder={tx('Örn: 25.000', 'Ex: 25000')} error={budgetError} />
      <Field label={tx('Notlar (opsiyonel)', 'Notes (optional)')} value={notes} onChangeText={setNotes} maxLength={1000} multiline placeholder={tx('Uçuş saati, otel adresi…', 'Flight time, hotel address…')} style={styles.multiline} />
    </FormModal>
  );
}

function PlanFormModal({ trip, initial, initialDate, tx, onClose, onSave }: {
  trip: Trip;
  initial: PlanItem | null;
  initialDate?: string;
  tx: Tx;
  onClose: () => void;
  onSave: (item: PlanItem) => void;
}) {
  const days = planByDay(trip).map((day) => day.date).filter(Boolean);
  const [date, setDate] = useState(initial ? initial.date : initialDate ?? (days[0] || ''));
  const [time, setTime] = useState(initial?.time || '');
  const [title, setTitle] = useState(initial?.title || '');
  const [place, setPlace] = useState(initial?.place || '');
  const [note, setNote] = useState(initial?.note || '');
  const [submitted, setSubmitted] = useState(false);
  const titleError = !title.trim() ? tx('Ne yapılacağını yaz.', 'Enter what to do.') : undefined;
  const timeError = time.trim() && !isValidTime(time.trim()) ? tx('SS:DD biçiminde gir (örn. 09:30).', 'Use HH:MM (e.g. 09:30).') : undefined;
  const dateOptions = date && !days.includes(date) ? [...days, date].sort() : days;

  const submit = () => {
    setSubmitted(true);
    if (titleError || timeError) return;
    const item: PlanItem & Record<string, unknown> = { ...(initial || {}), id: initial?.id || createTravelId('plan'), date, title: title.trim().slice(0, 120) };
    if (time.trim()) item.time = time.trim();
    else delete item.time;
    if (place.trim()) item.place = place.trim().slice(0, 120);
    else delete item.place;
    if (note.trim()) item.note = note.trim().slice(0, 500);
    else delete item.note;
    onSave(item);
  };

  return (
    <FormModal title={initial ? tx('Planı düzenle', 'Edit plan') : tx('Plana ekle', 'Add to plan')} onClose={onClose} onSubmit={submit} submitLabel={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} tx={tx}>
      <View style={fStyles.field}>
        <FText style={fStyles.fieldLabel}>{tx('Gün', 'Day')}</FText>
        <ChipRow>
          {dateOptions.map((value) => <Chip key={value} label={formatDayMonthTr(value)} active={date === value} onPress={() => setDate(value)} />)}
          <Chip label={tx('Tarihsiz', 'No date')} active={!date} onPress={() => setDate('')} />
        </ChipRow>
      </View>
      <Field label={tx('Saat (opsiyonel)', 'Time (optional)')} value={time} onChangeText={setTime} maxLength={5} keyboardType="numbers-and-punctuation" placeholder="09:30" error={timeError} />
      <Field label={tx('Ne yapılacak?', 'What?')} value={title} onChangeText={setTitle} maxLength={120} placeholder={tx('Örn: Kolezyum turu', 'Ex: Colosseum tour')} error={submitted ? titleError : undefined} />
      <Field label={tx('Yer (opsiyonel)', 'Place (optional)')} value={place} onChangeText={setPlace} maxLength={120} />
      <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={note} onChangeText={setNote} maxLength={500} />
    </FormModal>
  );
}

const styles = StyleSheet.create({
  empty: { gap: 10 },
  emptyTitle: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  rowActive: { backgroundColor: homeColors.chipActive, borderColor: homeColors.chipActiveBorder },
  rowMain: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  notes: { color: homeColors.textSecondary, fontSize: 14, lineHeight: 20 },
  day: { gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: homeColors.border },
  dayHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dayTitle: { flex: 1, color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.extrabold },
  planItem: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 10, borderRadius: uiRadius.md, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  planTime: { width: 44, color: homeColors.textSecondary, fontSize: 13, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  planTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  inlineButtons: { flexDirection: 'row', gap: 4 },
  progressBox: { gap: 6 },
  progressTrack: { height: 8, borderRadius: 999, overflow: 'hidden', backgroundColor: homeColors.surfaceSecondary },
  progressFill: { height: '100%', borderRadius: 999, backgroundColor: homeColors.accent },
  packGroup: { gap: 4 },
  packItem: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  packCheck: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  packName: { flex: 1, color: homeColors.textPrimary, fontSize: 15 },
  packDone: { color: homeColors.textMuted, textDecorationLine: 'line-through' },
  multiline: { minHeight: 80, textAlignVertical: 'top' },
  modalOverlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '90%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  modalContent: { gap: 12, padding: 18 },
  modalTitle: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center' },
});
