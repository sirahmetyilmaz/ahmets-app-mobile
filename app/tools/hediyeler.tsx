import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Chip, ChipRow, Field, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { homeColors } from '@/components/screens/home/homeTheme';
import {
  FIXED_EVENTS_KEY,
  GIFTS_KEY,
  GIFT_STATUSES,
  activeIdeas,
  buildBirthdayEvent,
  createGiftId,
  daysLeftLabel,
  findDuplicateBirthday,
  formatMonthDay,
  giftCounts,
  giftHistory,
  isValidMonthDay,
  listBirthdayPeople,
  normalizeGiftLink,
  normalizeGiftsState,
  orphanedPeople,
  parseFixedEventsRaw,
  removeIdea,
  restoreIdea,
  todayIsoLocal,
  updateIdea,
  upsertIdea,
  withStatus,
  type BirthdayPerson,
  type GiftIdea,
  type GiftPerson,
  type GiftStatus,
  type GiftsState,
} from '@/components/screens/life/giftsCore';
import { isRawUnreadable, useStoredUnreadable } from '@/components/screens/life/useStoredUnreadable';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { firebaseEnabled } from '@/firebaseConfig';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { transactManagedJsonValue } from '@/utils/cloudSync';
import { haptic } from '@/utils/haptics';
import { formatNumberTr, formatTry, parseLocaleNumber } from '@/utils/numberFormat';
import { getStorageItem, notifyCloudDataUpdated, setStorageJson } from '@/utils/storage';

// Synced with the web app ('/hediyeler'). People = the calendar's birthdays ('@TakvimScreen:fixedAnnualEvents');
// gift data = '@Gifts:state' keyed by the calendar event id. Model + logic in giftsCore.ts (identical on web and mobile).

type Tx = (tr: string, en: string) => string;
type IdeaDialogState = { personId: string; person: BirthdayPerson | null; name: string; idea: GiftIdea | null };

const personName = (person: Pick<BirthdayPerson, 'title' | 'isMine'>, tx: Tx) => (person.isMine ? tx('Benim doğum günüm', 'My birthday') : person.title || tx('İsimsiz', 'Unnamed'));

export default function HediyelerScreen() {
  const { tx, language } = useLanguage();
  const en = language === 'en';
  const { user } = useAuth();
  const { showSnackbar } = useSnackbar();
  const store = usePersistentJson(GIFTS_KEY, normalizeGiftsState);
  const { unreadable: giftsUnreadable } = useStoredUnreadable(GIFTS_KEY, 'object');
  const gifts = store.value;
  const [calendarRaw, setCalendarRaw] = useState<unknown>([]);
  const [calendarLoaded, setCalendarLoaded] = useState(false);
  const [calendarUnreadable, setCalendarUnreadable] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [ideaDialog, setIdeaDialog] = useState<IdeaDialogState | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const mountedRef = useRef(true);
  const today = todayIsoLocal();
  const currentYear = Number(today.slice(0, 4));
  const locked = giftsUnreadable || !store.hydrated;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadCalendar = useCallback(async () => {
    let raw: string | null = null;
    try {
      raw = await getStorageItem(FIXED_EVENTS_KEY);
    } catch {
      raw = null;
    }
    if (!mountedRef.current) return;
    const parsed = parseFixedEventsRaw(raw);
    setCalendarUnreadable(isRawUnreadable(raw, 'array'));
    setCalendarRaw(parsed.ok ? parsed.list : []);
    setCalendarLoaded(true);
  }, []);

  // The calendar tab may have changed while this screen was in the background: re-read on focus.
  useFocusEffect(
    useCallback(() => {
      void loadCalendar();
    }, [loadCalendar]),
  );
  useCloudDataReload([FIXED_EVENTS_KEY], () => void loadCalendar());

  const mutate = (producer: (current: GiftsState) => GiftsState) => {
    if (giftsUnreadable) {
      showSnackbar({ message: tx('Kayıtlı hediye verisi okunamadı; değişiklik kaydedilmedi.', 'Saved gift data could not be read; nothing was saved.'), tone: 'error' });
      return;
    }
    store.update(producer);
  };

  const people = useMemo(() => listBirthdayPeople(calendarRaw, today), [calendarRaw, today]);
  const orphans = useMemo(() => (calendarLoaded && !calendarUnreadable ? orphanedPeople(gifts, people) : []), [calendarLoaded, calendarUnreadable, gifts, people]);
  const next = people.find((person) => !person.isMine) || people[0] || null;
  const within30 = people.filter((person) => person.daysLeft <= 30).length;
  const totals = Object.values(gifts.people).reduce(
    (sum, person) => {
      const counts = giftCounts(person);
      return { ideas: sum.ideas + counts.ideas, bought: sum.bought + counts.bought };
    },
    { ideas: 0, bought: 0 },
  );

  const toggle = (id: string) =>
    setExpanded((current) => {
      const nextSet = new Set(current);
      if (nextSet.has(id)) nextSet.delete(id);
      else nextSet.add(id);
      return nextSet;
    });

  const saveIdea = (state: IdeaDialogState, idea: GiftIdea) => {
    mutate((current) => (state.person ? upsertIdea(current, state.person, idea) : updateIdea(current, state.personId, idea.id, () => idea)));
    setExpanded((current) => new Set(current).add(state.personId));
    setIdeaDialog(null);
    haptic('success');
    showSnackbar({ message: state.idea ? tx('Hediye güncellendi.', 'Gift updated.') : tx(`“${idea.title}” eklendi.`, `“${idea.title}” added.`), tone: 'success' });
  };

  const setStatus = (personId: string, idea: GiftIdea, status: GiftStatus) => {
    haptic('selection');
    mutate((current) => updateIdea(current, personId, idea.id, (item) => withStatus(item, status, currentYear)));
  };

  const deleteIdea = (personId: string, idea: GiftIdea) => {
    const snapshot = gifts.people[personId];
    const result = removeIdea(gifts, personId, idea.id);
    if (!result.removed) return;
    const { index } = result;
    mutate((current) => removeIdea(current, personId, idea.id).state);
    showSnackbar({
      message: tx(`“${idea.title}” silindi.`, `“${idea.title}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => mutate((current) => restoreIdea(current, personId, idea, index, snapshot ? { name: snapshot.name, month: snapshot.month, day: snapshot.day } : undefined)),
      },
    });
  };

  /**
   * Appends a birthday to the calendar's list in its exact format: fresh read of the stored value (refused
   * when it is not a readable array), the calendar's Firestore transaction when signed in, then the local
   * copy via setStorageJson (marks the key for sync) and a reload signal for the open calendar tab.
   */
  const addBirthday = async (input: { title: string; month: number; day: number; birthYear: number | null }) => {
    let raw: string | null;
    try {
      raw = await getStorageItem(FIXED_EVENTS_KEY);
    } catch {
      showSnackbar({ message: tx('Takvim verisi okunamadı; hiçbir şey yazılmadı.', 'Calendar data could not be read; nothing was written.'), tone: 'error' });
      return false;
    }
    const parsed = parseFixedEventsRaw(raw);
    if (!parsed.ok) {
      setCalendarUnreadable(true);
      showSnackbar({ message: tx('Kayıtlı takvim verisi okunamadı. Verini korumak için doğum günü eklenmedi.', 'Saved calendar data could not be read. To protect it nothing was added.'), tone: 'error' });
      return false;
    }
    if (findDuplicateBirthday(parsed.list, input.title, input.month, input.day)) {
      showSnackbar({ message: tx('Bu kişi bu tarihle zaten takvimde.', 'This person is already in the calendar on that date.'), tone: 'error' });
      return false;
    }
    let addedId = '';
    const append = (list: unknown[]) => {
      const event = buildBirthdayEvent(list, input);
      addedId = event.id;
      return [...list, event];
    };
    setAdding(true);
    try {
      const nextList = user?.uid && firebaseEnabled
        ? await transactManagedJsonValue<unknown[]>(user.uid, FIXED_EVENTS_KEY, parsed.list, (current) => {
          if (!Array.isArray(current)) throw new Error('fixed-events-unreadable');
          return append(current);
        })
        : append(parsed.list);
      await setStorageJson(FIXED_EVENTS_KEY, nextList);
      // Open screens (Takvim, Ana Sayfa…) reload; otherwise their next save would drop the new birthday.
      notifyCloudDataUpdated([FIXED_EVENTS_KEY]);
      haptic('success');
      showSnackbar({ message: tx(`${input.title} takvime eklendi.`, `${input.title} added to the calendar.`), tone: 'success' });
      if (addedId && mountedRef.current) setExpanded((current) => new Set(current).add(addedId));
      return true;
    } catch (error) {
      const unreadableCloud = error instanceof Error && error.message === 'fixed-events-unreadable';
      showSnackbar({
        message: unreadableCloud
          ? tx('Buluttaki takvim verisi okunamadı; doğum günü eklenmedi.', 'Calendar data in the cloud could not be read; nothing was added.')
          : tx('Doğum günü takvime eklenemedi. Bağlantını kontrol edip tekrar dene.', 'Could not add to the calendar. Check your connection and retry.'),
        tone: 'error',
      });
      return false;
    } finally {
      if (mountedRef.current) setAdding(false);
    }
  };

  const openCalendar = (date: string) => router.push({ pathname: '/(tabs)/takvim', params: { date } });

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Doğum Günleri & Hediyeler', 'Birthdays & Gifts')} icon="gift-outline" subtitle={tx('Takvimdeki doğum günleri ve hediye fikirleri.', 'Birthdays from your calendar and gift ideas.')} />

        {giftsUnreadable ? (
          <Note tone="bad">{tx('Kayıtlı hediye verisi okunamadı. Verini korumak için değişiklikler kaydedilmiyor; senkronu bekle ya da Yedekler’den geri yükle.', 'Saved gift data could not be read. To protect it nothing is saved.')}</Note>
        ) : null}
        {calendarUnreadable ? (
          <Note tone="bad">{tx('Takvimdeki yıllık tarihler okunamadı; doğum günleri gösterilemiyor ve yeni doğum günü eklenmiyor.', 'Calendar yearly dates could not be read; birthdays cannot be shown or added.')}</Note>
        ) : null}

        <KpiRow>
          <Kpi
            label={tx('Sıradaki', 'Next')}
            value={next ? daysLeftLabel(next.daysLeft, en) : '--'}
            tone={next ? 'accent' : undefined}
            sub={next ? `${personName(next, tx)} · ${formatMonthDay(next.month, next.day, en)}` : tx('Takvimde doğum günü yok', 'No birthdays in calendar')}
          />
          <Kpi label={tx('Hediye fikri', 'Gift ideas')} value={String(totals.ideas)} sub={tx(`${within30} doğum günü 30 gün içinde · ${totals.bought} alındı`, `${within30} birthdays in 30 days · ${totals.bought} bought`)} />
        </KpiRow>

        <FinanceSection
          title={tx('Doğum günleri', 'Birthdays')}
          icon="gift-outline"
          actions={<SmallButton label={tx('Ekle', 'Add')} icon="add" onPress={() => setAddOpen(true)} disabled={!calendarLoaded || calendarUnreadable || adding} />}
        >
          <FText style={fStyles.mutedText}>{tx('Liste takvimdeki doğum günlerinden gelir. İsim/tarih değiştirmek veya silmek için takvimde aç.', 'The list comes from your calendar. Rename or delete people in the calendar.')}</FText>
          {calendarLoaded && people.length === 0 && !calendarUnreadable ? (
            <View style={styles.empty}>
              <FText style={styles.emptyTitle}>{tx('Takvimde doğum günü yok', 'No birthdays in the calendar')}</FText>
              <FText style={fStyles.emptyText}>{tx('Buradan ya da Takvim’den “Doğum günü” türünde yıllık tarih ekle; hediye fikirlerini burada tutarsın.', 'Add a yearly “Birthday” date here or in the calendar.')}</FText>
              <AppButton title={tx('Doğum günü ekle', 'Add birthday')} onPress={() => setAddOpen(true)} disabled={adding} leftIcon={<Ionicons name="add" size={20} color={uiColors.textPrimary} />} />
            </View>
          ) : null}
          {people.map((person) => (
            <PersonCard
              key={person.id}
              tx={tx}
              title={personName(person, tx)}
              meta={[formatMonthDay(person.month, person.day, en), person.turningAge !== null ? tx(`${person.turningAge} yaşına giriyor`, `turns ${person.turningAge}`) : ''].filter(Boolean).join(' · ')}
              badge={daysLeftLabel(person.daysLeft, en)}
              badgeWarn={person.daysLeft <= 7}
              gift={gifts.people[person.id]}
              open={expanded.has(person.id)}
              disabled={locked}
              onToggle={() => toggle(person.id)}
              onAdd={() => setIdeaDialog({ personId: person.id, person, name: personName(person, tx), idea: null })}
              onEdit={(idea) => setIdeaDialog({ personId: person.id, person, name: personName(person, tx), idea })}
              onStatus={(idea, status) => setStatus(person.id, idea, status)}
              onDelete={(idea) => deleteIdea(person.id, idea)}
              onCalendar={() => openCalendar(person.nextDate)}
            />
          ))}
        </FinanceSection>

        {orphans.length ? (
          <FinanceSection title={tx('Takvimden silinenler', 'Removed from calendar')} icon="archive-outline">
            <FText style={fStyles.mutedText}>{tx('Bu kişilerin doğum günü takvimden silinmiş; hediye kayıtları kaybolmasın diye burada duruyor.', 'These birthdays were deleted from the calendar; their gift records are kept here.')}</FText>
            {orphans.map(({ id, person }) => {
              const md = person.month && person.day && isValidMonthDay(Number(person.month), Number(person.day)) ? formatMonthDay(Number(person.month), Number(person.day), en) : '';
              const name = person.name || tx('İsimsiz', 'Unnamed');
              return (
                <PersonCard
                  key={id}
                  tx={tx}
                  title={name}
                  meta={md ? `${tx('Eski tarih', 'Former date')}: ${md}` : tx('Takvimde yok', 'Not in calendar')}
                  gift={person}
                  open={expanded.has(id)}
                  disabled={locked}
                  onToggle={() => toggle(id)}
                  onEdit={(idea) => setIdeaDialog({ personId: id, person: null, name, idea })}
                  onStatus={(idea, status) => setStatus(id, idea, status)}
                  onDelete={(idea) => deleteIdea(id, idea)}
                />
              );
            })}
          </FinanceSection>
        ) : null}
      </ScrollView>

      {ideaDialog ? <IdeaFormModal name={ideaDialog.name} initial={ideaDialog.idea} currentYear={currentYear} tx={tx} onClose={() => setIdeaDialog(null)} onSave={(idea) => saveIdea(ideaDialog, idea)} /> : null}
      {addOpen ? (
        <AddBirthdayModal
          currentYear={currentYear}
          busy={adding}
          tx={tx}
          onClose={() => setAddOpen(false)}
          onSave={async (input) => {
            if (await addBirthday(input)) setAddOpen(false);
          }}
        />
      ) : null}
    </AppScreen>
  );
}

function PersonCard({ tx, title, meta, badge, badgeWarn, gift, open, disabled, onToggle, onAdd, onEdit, onStatus, onDelete, onCalendar }: {
  tx: Tx;
  title: string;
  meta: string;
  badge?: string;
  badgeWarn?: boolean;
  gift: GiftPerson | undefined;
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onAdd?: () => void;
  onEdit: (idea: GiftIdea) => void;
  onStatus: (idea: GiftIdea, status: GiftStatus) => void;
  onDelete: (idea: GiftIdea) => void;
  onCalendar?: () => void;
}) {
  const counts = giftCounts(gift);
  const ideas = activeIdeas(gift);
  const history = giftHistory(gift);
  const summary = [counts.ideas ? tx(`${counts.ideas} fikir`, `${counts.ideas} ideas`) : '', counts.bought ? tx(`${counts.bought} alındı`, `${counts.bought} bought`) : '', history[0] ? tx(`son: ${history[0].label}`, `last: ${history[0].idea.title}`) : '']
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={[styles.person, open ? styles.personOpen : null]}>
      <Pressable onPress={onToggle} style={({ pressed }) => [styles.personHead, pressed ? fStyles.pressed : null]} accessibilityRole="button" accessibilityState={{ expanded: open }}>
        <View style={styles.rowMain}>
          <FText style={styles.personTitle} numberOfLines={2}>{title}</FText>
          <FText style={fStyles.mutedText}>{meta}</FText>
          {summary ? <FText style={fStyles.mutedText}>{summary}</FText> : null}
        </View>
        {badge ? <Chip label={badge} tone={badgeWarn ? 'warn' : 'info'} /> : null}
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={homeColors.textSecondary} />
      </Pressable>
      {open ? (
        <View style={styles.personBody}>
          {ideas.length === 0 ? <FText style={fStyles.mutedText}>{tx('Henüz hediye fikri yok.', 'No gift ideas yet.')}</FText> : null}
          {ideas.map((idea) => (
            <View key={idea.id} style={styles.idea}>
              <FText style={styles.ideaTitle}>
                {idea.title}
                {idea.status === 'bought' ? <FText style={styles.boughtTag}>{`  ${tx('Alındı', 'Bought')}`}</FText> : null}
              </FText>
              {idea.price || idea.note ? <FText style={fStyles.mutedText}>{[idea.price ? `≈ ${formatTry(idea.price)}` : '', idea.note || ''].filter(Boolean).join(' · ')}</FText> : null}
              {idea.link ? (
                <Pressable onPress={() => void Linking.openURL(idea.link as string).catch(() => undefined)} accessibilityRole="link" hitSlop={4}>
                  <FText style={styles.link} numberOfLines={1}>{idea.link.replace(/^https:\/\/(www\.)?/, '')}</FText>
                </Pressable>
              ) : null}
              <View style={styles.ideaActions}>
                {idea.status === 'idea' ? <SmallButton label={tx('Alındı', 'Bought')} icon="bag-check-outline" onPress={() => onStatus(idea, 'bought')} disabled={disabled} /> : null}
                <SmallButton label={tx('Verildi', 'Given')} icon="gift-outline" onPress={() => onStatus(idea, 'given')} disabled={disabled} />
                <SmallButton icon="create-outline" onPress={() => onEdit(idea)} disabled={disabled} accessibilityLabel={tx('Düzenle', 'Edit')} />
                <SmallButton icon="trash-outline" danger onPress={() => onDelete(idea)} disabled={disabled} accessibilityLabel={tx('Sil', 'Delete')} />
              </View>
            </View>
          ))}
          {history.length ? (
            <View style={styles.history}>
              <FText style={fStyles.subtitle}>{tx('Geçmiş hediyeler', 'Past gifts')}</FText>
              {history.map(({ idea, label }) => (
                <View key={idea.id} style={styles.historyRow}>
                  <FText style={styles.historyText}>{label}</FText>
                  <SmallButton icon="create-outline" onPress={() => onEdit(idea)} disabled={disabled} accessibilityLabel={tx('Düzenle', 'Edit')} />
                  <SmallButton icon="trash-outline" danger onPress={() => onDelete(idea)} disabled={disabled} accessibilityLabel={tx('Sil', 'Delete')} />
                </View>
              ))}
            </View>
          ) : null}
          <View style={styles.ideaActions}>
            {onAdd ? <SmallButton label={tx('Hediye fikri', 'Gift idea')} icon="add" onPress={onAdd} disabled={disabled} /> : null}
            {onCalendar ? <SmallButton label={tx('Takvimde aç', 'Open in calendar')} icon="calendar-outline" onPress={onCalendar} /> : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function FormModal({ title, children, onClose, onSubmit, submitLabel, busy, tx }: { title: string; children: React.ReactNode; onClose: () => void; onSubmit: () => void; submitLabel: string; busy?: boolean; tx: Tx }) {
  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <FText style={styles.modalTitle} accessibilityRole="header">{title}</FText>
            {children}
            <View style={fStyles.buttonRow}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
              <AppButton title={submitLabel} onPress={onSubmit} loading={busy} style={fStyles.buttonFlex} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function IdeaFormModal({ name, initial, currentYear, tx, onClose, onSave }: { name: string; initial: GiftIdea | null; currentYear: number; tx: Tx; onClose: () => void; onSave: (idea: GiftIdea) => void }) {
  const [title, setTitle] = useState(initial?.title || '');
  const [price, setPrice] = useState(initial?.price ? formatNumberTr(initial.price, 2).replace(/,00$/, '') : '');
  const [link, setLink] = useState(initial?.link || '');
  const [note, setNote] = useState(initial?.note || '');
  const [status, setStatus] = useState<GiftStatus>(initial?.status || 'idea');
  const [year, setYear] = useState(String(initial?.year || currentYear));
  const [submitted, setSubmitted] = useState(false);

  const titleError = !title.trim() ? tx('Hediyeyi yaz.', 'Enter the gift.') : undefined;
  const priceValue = price.trim() ? parseLocaleNumber(price) : null;
  const priceError = priceValue !== null && (!Number.isFinite(priceValue) || priceValue <= 0 || priceValue > 1e9) ? tx('Geçerli bir tutar gir.', 'Enter a valid amount.') : undefined;
  const normalizedLink = link.trim() ? normalizeGiftLink(link) : null;
  const linkError = link.trim() && !normalizedLink ? tx('Yalnızca https:// ile başlayan bağlantılar kaydedilir.', 'Only https:// links are saved.') : undefined;
  const yearValue = Number(year);
  const yearError = status === 'given' && (!/^\d{4}$/.test(year.trim()) || yearValue < 1900 || yearValue > currentYear + 1) ? tx('Geçerli bir yıl gir.', 'Enter a valid year.') : undefined;

  const submit = () => {
    setSubmitted(true);
    if (titleError || priceError || linkError || yearError) return;
    const idea: GiftIdea & Record<string, unknown> = { ...(initial || {}), id: initial?.id || createGiftId(), title: title.trim().slice(0, 120), status, createdAt: initial?.createdAt || Date.now() };
    if (priceValue !== null) idea.price = Math.round(priceValue * 100) / 100;
    else delete idea.price;
    if (normalizedLink) idea.link = normalizedLink;
    else delete idea.link;
    if (note.trim()) idea.note = note.trim().slice(0, 300);
    else delete idea.note;
    if (status === 'given') idea.year = yearValue;
    else delete idea.year;
    onSave(idea);
  };

  return (
    <FormModal title={`${initial ? tx('Hediyeyi düzenle', 'Edit gift') : tx('Hediye fikri', 'Gift idea')} · ${name}`} onClose={onClose} onSubmit={submit} submitLabel={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} tx={tx}>
      <Field label={tx('Hediye', 'Gift')} value={title} onChangeText={setTitle} maxLength={120} placeholder={tx('Örn: Kitap, parfüm', 'Ex: Book, perfume')} error={submitted ? titleError : undefined} />
      <Field label={tx('Yaklaşık fiyat (TL)', 'Approx. price (TL)')} value={price} onChangeText={setPrice} amountDecimals={2} keyboardType="decimal-pad" placeholder={tx('Örn: 750', 'Ex: 750')} error={priceError} />
      <Field label={tx('Bağlantı (opsiyonel)', 'Link (optional)')} value={link} onChangeText={setLink} maxLength={500} keyboardType="url" autoCapitalize="none" autoCorrect={false} placeholder="https://…" error={linkError} />
      <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={note} onChangeText={setNote} maxLength={300} />
      <View style={fStyles.field}>
        <FText style={fStyles.fieldLabel}>{tx('Durum', 'Status')}</FText>
        <ChipRow>
          {GIFT_STATUSES.map((item) => <Chip key={item.id} label={tx(item.label, item.labelEn)} active={status === item.id} onPress={() => setStatus(item.id)} />)}
        </ChipRow>
      </View>
      {status === 'given' ? <Field label={tx('Verildiği yıl', 'Year given')} value={year} onChangeText={(text) => setYear(text.replace(/\D/g, ''))} maxLength={4} keyboardType="number-pad" error={yearError} /> : null}
    </FormModal>
  );
}

function AddBirthdayModal({ currentYear, busy, tx, onClose, onSave }: {
  currentYear: number;
  busy: boolean;
  tx: Tx;
  onClose: () => void;
  onSave: (input: { title: string; month: number; day: number; birthYear: number | null }) => void;
}) {
  const [title, setTitle] = useState('');
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const titleError = !title.trim() ? tx('İsim gerekli.', 'Name is required.') : undefined;
  const dateError = !day || !month ? tx('Gün ve ayı gir.', 'Enter day and month.') : !isValidMonthDay(Number(month), Number(day)) ? tx('Geçersiz tarih (gün 1-31, ay 1-12).', 'Invalid date.') : undefined;
  const yearValue = birthYear.trim() ? Number(birthYear) : null;
  const yearError = yearValue !== null && (!/^\d{4}$/.test(birthYear.trim()) || yearValue < 1900 || yearValue > currentYear) ? tx('Geçerli bir yıl gir.', 'Enter a valid year.') : undefined;

  const submit = () => {
    setSubmitted(true);
    if (titleError || dateError || yearError || busy) return;
    onSave({ title: title.trim().slice(0, 80), month: Number(month), day: Number(day), birthYear: yearValue });
  };

  return (
    <FormModal title={tx('Doğum günü ekle', 'Add birthday')} onClose={onClose} onSubmit={submit} submitLabel={tx('Takvime ekle', 'Add to calendar')} busy={busy} tx={tx}>
      <Field label={tx('Kimin?', 'Whose?')} value={title} onChangeText={setTitle} maxLength={80} placeholder={tx('Örn: Ayşe', 'Ex: Ayşe')} error={submitted ? titleError : undefined} />
      <View style={fStyles.twoCol}>
        <View style={fStyles.colFlex}>
          <Field label={tx('Gün', 'Day')} value={day} onChangeText={(text) => setDay(text.replace(/\D/g, ''))} maxLength={2} keyboardType="number-pad" placeholder="1-31" />
        </View>
        <View style={fStyles.colFlex}>
          <Field label={tx('Ay', 'Month')} value={month} onChangeText={(text) => setMonth(text.replace(/\D/g, ''))} maxLength={2} keyboardType="number-pad" placeholder="1-12" />
        </View>
      </View>
      {submitted && dateError ? <FText style={fStyles.fieldError}>{dateError}</FText> : null}
      <Field label={tx('Doğum yılı (opsiyonel)', 'Birth year (optional)')} value={birthYear} onChangeText={(text) => setBirthYear(text.replace(/\D/g, ''))} maxLength={4} keyboardType="number-pad" placeholder={tx('Örn: 1990', 'Ex: 1990')} error={yearError} hint={tx('Girersen kaç yaşına gireceği gösterilir.', 'Shows the age they turn.')} />
      <FText style={fStyles.mutedText}>{tx('Takvime yıllık “Doğum günü” olarak eklenir.', 'Added to the calendar as a yearly “Birthday”.')}</FText>
    </FormModal>
  );
}

const styles = StyleSheet.create({
  empty: { gap: 10 },
  emptyTitle: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold },
  rowMain: { flex: 1, minWidth: 0, gap: 2 },
  person: { borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  personOpen: { borderColor: homeColors.chipActiveBorder },
  personHead: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12 },
  personTitle: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  personBody: { gap: 10, paddingHorizontal: 12, paddingBottom: 12 },
  idea: { gap: 4, paddingTop: 8, borderTopWidth: 1, borderTopColor: homeColors.border },
  ideaTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold },
  boughtTag: { color: homeColors.success, fontSize: 12, fontFamily: uiFonts.extrabold },
  link: { color: homeColors.accent, fontSize: 12, textDecorationLine: 'underline' },
  ideaActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  history: { gap: 4, paddingTop: 8, borderTopWidth: 1, borderTopColor: homeColors.border },
  historyRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  historyText: { flex: 1, color: homeColors.textSecondary, fontSize: 14 },
  modalOverlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '90%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  modalContent: { gap: 12, padding: 18 },
  modalTitle: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center' },
});
