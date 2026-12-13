import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';

import { readAmount } from '@/components/screens/finance/financeInput';
import {
  calcCardPeriod,
  calcMinimumPayment,
  cardPersonId,
  createId,
  currentStatementMonthIndex,
  DEFAULT_PERSON_ID,
  daysInMonth,
  formatIsoDateTr,
  formatMonthIndexTr,
  MAX_INSTALLMENTS,
  monthFromIndex,
  parseIsoDate,
  pickRateTier,
  sortNewestFirst,
  toIsoDate,
  type CardChainContext,
  type CardRateInfo,
  type DebtCard,
  type DebtExpense,
  type DebtPayment,
  type DebtPerson,
} from '@/components/screens/finance/financeMath';
import {
  Chip,
  ChipRow,
  describeTierRange,
  Disclosure,
  Field,
  FinanceSection,
  formatRate,
  FText,
  fStyles,
  Note,
  ResultRow,
  SmallButton,
} from '@/components/screens/finance/FinanceUi';
import { homeColors } from '@/components/screens/home/homeTheme';
import { CsvImportModal } from '@/components/screens/money/CsvImportModal';
import { CategoryChips } from '@/components/screens/money/MoneyUi';
import { categoryName, withSubscriptionCharges, type MoneyCategory, type MoneySubscription } from '@/components/screens/money/moneyCore';
import { AppButton } from '@/components/ui/AppButton';
import { uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr, formatTry, parseIntegerStrict } from '@/utils/numberFormat';

type Tx = (tr: string, en: string) => string;

export const amountText = (value: number | undefined | null) => (value === undefined || value === null ? '' : formatNumberTr(value));

function readDay(text: string, tx: Tx): { value: number | null; error?: string } {
  if (!text.trim()) return { value: null };
  const value = parseIntegerStrict(text);
  if (!Number.isFinite(value) || value < 1 || value > 31) return { value: null, error: tx('1–31 arası bir gün girin.', 'Enter a day between 1 and 31.') };
  return { value };
}

function defaultDateForPeriod(card: DebtCard, monthIndex: number, today: string, currentIndex: number): string {
  if (monthIndex === currentIndex) return today;
  const { year, month } = monthFromIndex(monthIndex);
  const day = card.statementDay ? Math.min(card.statementDay, daysInMonth(year, month)) : 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const isoToDate = (iso: string) => {
  const parsed = parseIsoDate(iso);
  return parsed ? new Date(parsed.year, parsed.month - 1, parsed.day, 12) : new Date();
};

export const chainContext = (info: CardRateInfo, today: string): CardChainContext => ({ today, rule: info.minPaymentRule, tiers: info.tiers });

export type CardFormValues = { name: string; limit: number; carriedBalance: number | null; statementDay: number | null; dueDay: number | null; personId: string };

// Same rules as the web app (DebtPlannerPage.applyCardValues).
export function applyCardValues(card: DebtCard, values: CardFormValues, today: string): DebtCard {
  const next: DebtCard = { ...card, name: values.name, limit: values.limit };
  if (values.personId && values.personId !== DEFAULT_PERSON_ID) next.personId = values.personId;
  else delete next.personId;
  if (values.statementDay) next.statementDay = values.statementDay;
  else delete next.statementDay;
  if (values.dueDay) next.dueDay = values.dueDay;
  else delete next.dueDay;
  if (values.carriedBalance && values.carriedBalance > 0) {
    // Pinned to the statement it was entered for, so it does not follow every new month.
    if (values.carriedBalance !== card.carriedBalance || card.carriedMonth === undefined) {
      next.carriedMonth = currentStatementMonthIndex(next, today);
    }
    next.carriedBalance = values.carriedBalance;
  } else {
    delete next.carriedBalance;
    delete next.carriedMonth;
  }
  return next;
}

export function PersonFormModal({ initial, isRename, onClose, onSave }: { initial: string; isRename: boolean; onClose: () => void; onSave: (name: string) => void }) {
  const { tx } = useLanguage();
  const [name, setName] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const error = name.trim() ? undefined : tx('İsim gerekli.', 'Name is required.');
  const submit = () => {
    setSubmitted(true);
    if (error) return;
    onSave(name.trim().replace(/\s+/g, ' ').slice(0, 40));
  };
  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={localStyles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={localStyles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={localStyles.modalContent}>
            <FText style={localStyles.modalTitle} accessibilityRole="header">{isRename ? tx('Adını değiştir', 'Rename') : tx('Kişi ekle', 'Add person')}</FText>
            <Field
              label={tx('İsim', 'Name')}
              hint={isRename ? undefined : tx('Kartlarını ve ödemelerini bu kişi adına ayrı takip edersin. Veriler senin hesabında durur.', "Track this person's cards and payments separately. Data stays in your account.")}
              error={submitted ? error : undefined}
              value={name}
              maxLength={40}
              onChangeText={setName}
              placeholder={tx('Örn: Mehmet', 'Ex: Alex')}
              autoFocus
            />
            <View style={fStyles.buttonRow}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
              <AppButton title={tx('Kaydet', 'Save')} onPress={submit} style={fStyles.buttonFlex} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function CardFormModal({ visible, initial, people, defaultPersonId, onClose, onSave }: {
  visible: boolean;
  initial: DebtCard | null;
  people: DebtPerson[];
  defaultPersonId: string;
  onClose: () => void;
  onSave: (values: CardFormValues) => void;
}) {
  const { tx } = useLanguage();
  const [personId, setPersonId] = useState(initial ? cardPersonId(initial) : defaultPersonId);
  const [name, setName] = useState(initial?.name || '');
  const [limit, setLimit] = useState(amountText(initial?.limit || null));
  const [carried, setCarried] = useState(amountText(initial?.carriedBalance));
  const [statementDay, setStatementDay] = useState(initial?.statementDay ? String(initial.statementDay) : '');
  const [dueDay, setDueDay] = useState(initial?.dueDay ? String(initial.dueDay) : '');
  const [submitted, setSubmitted] = useState(false);

  const limitValue = readAmount(limit, tx);
  const limitError = !limit.trim() ? tx('Bu alan gerekli.', 'Required.') : limitValue.error;
  const carriedValue = readAmount(carried, tx, true);
  const statementValue = readDay(statementDay, tx);
  const dueValue = readDay(dueDay, tx);
  const nameError = name.trim() ? undefined : tx('Kart adı gerekli.', 'Card name is required.');

  const submit = () => {
    setSubmitted(true);
    if (nameError || limitError || limitValue.value === null || carriedValue.error || statementValue.error || dueValue.error) return;
    onSave({ name: name.trim().slice(0, 80), limit: limitValue.value, carriedBalance: carriedValue.value, statementDay: statementValue.value, dueDay: dueValue.value, personId });
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={localStyles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={localStyles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={localStyles.modalContent}>
            <FText style={localStyles.modalTitle} accessibilityRole="header">{initial ? tx('Kartı düzenle', 'Edit card') : tx('Kart ekle', 'Add card')}</FText>
            <Field label={tx('Kart adı', 'Card name')} error={submitted ? nameError : undefined} value={name} maxLength={80} onChangeText={setName} placeholder={tx('Örn: Bonus', 'Ex: Bonus')} />
            <Field label={tx('Kart limiti (TL)', 'Card limit (TL)')} error={submitted || limit ? limitError : undefined} value={limit} onChangeText={setLimit} amountDecimals={2} keyboardType="decimal-pad" placeholder={tx('Örn: 85.000', 'Ex: 85000')} />
            <View style={fStyles.twoCol}>
              <View style={fStyles.colFlex}>
                <Field label={tx('Hesap kesim günü', 'Statement day')} hint={tx('Opsiyonel', 'Optional')} error={statementValue.error} value={statementDay} onChangeText={setStatementDay} keyboardType="number-pad" placeholder="15" />
              </View>
              <View style={fStyles.colFlex}>
                <Field label={tx('Son ödeme günü', 'Due day')} hint={tx('Opsiyonel', 'Optional')} error={dueValue.error} value={dueDay} onChangeText={setDueDay} keyboardType="number-pad" placeholder="25" />
              </View>
            </View>
            <Field
              label={tx('Başlangıç devreden borcu (opsiyonel, TL)', 'Opening carried balance (optional, TL)')}
              hint={tx('Ödemelerini girmeye başlamadan önceki aydan kalan borç; açık ekstreye eklenir. Sonraki aylarda devreden tutar ödemelerinden otomatik hesaplanır.', 'Balance from before you started entering payments; added to the open statement. Later carry-overs are calculated from your payments.')}
              error={carriedValue.error}
              value={carried}
              onChangeText={setCarried}
              amountDecimals={2} keyboardType="decimal-pad"
              placeholder={tx('Örn: 2.500', 'Ex: 2500')}
            />
            {people.length > 1 ? (
              <View style={fStyles.field}>
                <FText style={fStyles.fieldLabel}>{tx('Kimin kartı?', 'Whose card?')}</FText>
                <ChipRow>
                  {people.map((person) => <Chip key={person.id} label={person.name} active={personId === person.id} onPress={() => setPersonId(person.id)} />)}
                </ChipRow>
              </View>
            ) : null}
            <View style={fStyles.buttonRow}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
              <AppButton title={tx('Kaydet', 'Save')} onPress={submit} style={fStyles.buttonFlex} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

type CardSectionProps = {
  card: DebtCard;
  info: CardRateInfo;
  today: string;
  onEdit: () => void;
  onDelete: () => void;
  onChange: (producer: (card: DebtCard) => DebtCard) => void;
  onDeletedExpense: (expense: DebtExpense, restore: () => void) => void;
  onDeletedPayment: (payment: DebtPayment, restore: () => void) => void;
  /** Para subscriptions (card-paid ones show as read-only charges) and shared categories. */
  subscriptions: MoneySubscription[];
  categories: MoneyCategory[];
  onImported: (count: number, restore: () => void) => void;
  onOpenPara: () => void;
};

type OpenForm = { kind: 'expense'; item: DebtExpense | null } | { kind: 'payment'; item: DebtPayment | null } | null;

// Same layout and numbers as the web app's DebtCardPanel (DebtPlannerPage.tsx).
export function DebtCardSection({ card, info, today, onEdit, onDelete, onChange, onDeletedExpense, onDeletedPayment, subscriptions, categories, onImported, onOpenPara }: CardSectionProps) {
  const { tx } = useLanguage();
  const currentIndex = currentStatementMonthIndex(card, today);
  const [offset, setOffset] = useState(0);
  const monthIndex = currentIndex + offset;
  const ctx = chainContext(info, today);
  // Para subscriptions paid with this card: read-only virtual charges, computed on the fly (never stored).
  const viewCard = withSubscriptionCharges(card, subscriptions, Math.max(monthIndex, currentIndex));
  const period = calcCardPeriod(viewCard, monthIndex, currentIndex, undefined, ctx);
  const previous = calcCardPeriod(viewCard, monthIndex - 1, currentIndex, 0, ctx);
  const [importOpen, setImportOpen] = useState(false);
  const expenseCategory = (expense: DebtExpense) => (expense.categoryId ? categoryName(categories, expense.categoryId) : '');

  const importExpenses = (added: DebtExpense[]) => {
    const ids = new Set(added.map((expense) => expense.id));
    onChange((current) => ({ ...current, expenses: [...current.expenses, ...added] }));
    setImportOpen(false);
    onImported(added.length, () => onChange((current) => ({ ...current, expenses: current.expenses.filter((expense) => !ids.has(expense.id)) })));
  };
  const minimum = calcMinimumPayment(period.statementDebt, card.limit, info.minPaymentRule);
  const minimumLeft = Math.max(0, minimum.amount - period.paidTotal);
  const tier = pickRateTier(info.tiers, period.statementDebt);
  const [openForm, setOpenForm] = useState<OpenForm>(null);
  const [listTab, setListTab] = useState<'expenses' | 'payments'>('expenses');
  const usagePercent = card.limit > 0 ? (period.usedLimit / card.limit) * 100 : null;
  const carry = period.carryOut;
  const prevMonth = formatMonthIndexTr(monthIndex - 1);

  const changeMonth = (next: number) => {
    setOffset(next);
    setOpenForm(null);
  };

  const saveExpense = (expense: DebtExpense) => {
    onChange((current) => {
      const exists = current.expenses.some((item) => item.id === expense.id);
      return { ...current, expenses: exists ? current.expenses.map((item) => (item.id === expense.id ? expense : item)) : [...current.expenses, expense] };
    });
    setOpenForm(null);
  };

  const deleteExpense = (expense: DebtExpense) => {
    const index = card.expenses.findIndex((item) => item.id === expense.id);
    onChange((current) => ({ ...current, expenses: current.expenses.filter((item) => item.id !== expense.id) }));
    onDeletedExpense(expense, () =>
      onChange((current) => {
        if (current.expenses.some((item) => item.id === expense.id)) return current;
        const expenses = [...current.expenses];
        expenses.splice(Math.min(Math.max(index, 0), expenses.length), 0, expense);
        return { ...current, expenses };
      }),
    );
  };

  const savePayment = (saved: DebtPayment) => {
    onChange((current) => {
      const list = current.payments || [];
      const exists = list.some((item) => item.id === saved.id);
      return { ...current, payments: exists ? list.map((item) => (item.id === saved.id ? saved : item)) : [...list, saved] };
    });
    setOpenForm(null);
  };

  const deletePayment = (removed: DebtPayment) => {
    const index = (card.payments || []).findIndex((item) => item.id === removed.id);
    onChange((current) => {
      const payments = (current.payments || []).filter((item) => item.id !== removed.id);
      const next: DebtCard = { ...current, payments };
      if (!payments.length) delete next.payments;
      return next;
    });
    onDeletedPayment(removed, () =>
      onChange((current) => {
        const payments = [...(current.payments || [])];
        if (payments.some((item) => item.id === removed.id)) return current;
        payments.splice(Math.min(Math.max(index, 0), payments.length), 0, removed);
        return { ...current, payments };
      }),
    );
  };

  // Newest first; derived on every render, so an edited date moves the row to its new place.
  const sortedPayments = sortNewestFirst(period.payments);
  const sortedLines = sortNewestFirst(period.lines.map((line) => ({ ...line, date: line.expense.date })));

  return (
    <FinanceSection
      title={card.name}
      icon="card-outline"
      actions={
        <>
          <SmallButton icon="create-outline" onPress={onEdit} accessibilityLabel={tx('Kartı düzenle', 'Edit card')} />
          <SmallButton icon="trash-outline" danger onPress={onDelete} accessibilityLabel={tx('Kartı sil', 'Delete card')} />
        </>
      }
    >
      <View style={localStyles.usageBar} accessibilityLabel={tx('Limit kullanımı', 'Limit usage')}>
        <View
          style={[
            localStyles.usageFill,
            { width: `${Math.min(100, Math.max(0, usagePercent ?? 0))}%` },
            usagePercent !== null && usagePercent > 100 ? localStyles.usageOver : usagePercent !== null && usagePercent > 80 ? localStyles.usageHigh : null,
          ]}
        />
      </View>
      <FText style={fStyles.mutedText}>
        {tx(`Limit ${formatTry(card.limit)} · kullanılabilir ${formatTry(period.availableLimit)}`, `Limit ${formatTry(card.limit)} · available ${formatTry(period.availableLimit)}`)}
        {card.statementDay ? tx(` · kesim ayın ${card.statementDay}’i`, ` · statement day ${card.statementDay}`) : ''}
      </FText>

      <View style={localStyles.periodRow}>
        <SmallButton icon="chevron-back" onPress={() => changeMonth(offset - 1)} accessibilityLabel={tx('Önceki ay', 'Previous month')} />
        <FText style={localStyles.periodText}>{formatMonthIndexTr(monthIndex)}</FText>
        <SmallButton icon="chevron-forward" onPress={() => changeMonth(offset + 1)} accessibilityLabel={tx('Sonraki ay', 'Next month')} />
      </View>
      {offset !== 0 ? <SmallButton icon="return-up-back" label={tx('Bu aya dön', 'Back to this month')} onPress={() => changeMonth(0)} /> : null}

      <View style={localStyles.hero}>
        <View style={[localStyles.heroTile, period.remaining > 0 ? localStyles.tileBad : period.statementDebt > 0 ? localStyles.tileGood : null]}>
          <FText style={localStyles.heroLabel}>{tx('Kalan borç', 'Remaining')}</FText>
          <FText style={[localStyles.heroValue, period.remaining > 0 ? { color: homeColors.danger } : period.statementDebt > 0 ? { color: homeColors.success } : null]}>{formatTry(period.remaining)}</FText>
          <FText style={fStyles.mutedText}>{tx(`Ekstre ${formatTry(period.statementDebt)} · ödenen ${formatTry(period.paidTotal)}`, `Statement ${formatTry(period.statementDebt)} · paid ${formatTry(period.paidTotal)}`)}</FText>
        </View>
        <View style={[localStyles.heroTile, minimumLeft > 0 ? localStyles.tileWarn : period.statementDebt > 0 ? localStyles.tileGood : null]}>
          <FText style={localStyles.heroLabel}>{tx('Asgari ödeme', 'Minimum payment')}</FText>
          <FText style={[localStyles.heroValue, minimumLeft > 0 ? { color: homeColors.warning } : period.statementDebt > 0 ? { color: homeColors.success } : null]}>{formatTry(period.paidTotal > 0 ? minimumLeft : minimum.amount)}</FText>
          <FText style={fStyles.mutedText}>
            {period.paidTotal > 0 ? (minimumLeft > 0 ? tx(`Kalan asgari (toplam ${formatTry(minimum.amount)})`, `Minimum left (of ${formatTry(minimum.amount)})`) : tx('Asgari ödendi ✓', 'Minimum paid ✓')) : tx(`%${formatNumberTr(minimum.ratePercent)} asgari`, `${formatNumberTr(minimum.ratePercent)}% minimum`)}
            {period.dueDate ? tx(` · son ödeme ${formatIsoDateTr(period.dueDate)}`, ` · due ${formatIsoDateTr(period.dueDate)}`) : ''}
          </FText>
        </View>
        <View style={[localStyles.heroTile, period.remaining > 0 && carry ? localStyles.tileBad : period.overpaid > 0 ? localStyles.tileGood : null]}>
          <FText style={localStyles.heroLabel}>{period.overpaid > 0 && period.remaining === 0 ? tx('Sonraki aya alacak', 'Credit to next month') : tx('Sonraki aya devreden', 'Carries to next month')}</FText>
          <FText style={[localStyles.heroValue, period.remaining > 0 && carry ? { color: homeColors.danger } : period.overpaid > 0 ? { color: homeColors.success } : null]}>{formatTry(period.remaining > 0 && carry ? carry.nextBalance : period.overpaid)}</FText>
          {period.remaining > 0 && carry ? (
            <FText style={fStyles.mutedText}>
              {tx('Faiz + vergi ', 'Interest + tax ')}<FText style={{ color: homeColors.danger, fontFamily: uiFonts.extrabold }}>{formatTry(carry.interest + carry.kkdf + carry.bsmv)}</FText>
              {period.duePassed ? '' : tx(' (ödenmezse)', ' (if unpaid)')}
            </FText>
          ) : (
            <FText style={fStyles.mutedText}>{period.statementDebt > 0 ? tx('Bu ekstre tamamen ödendi', 'Fully paid') : tx('Bu ayın borcu yok', 'No debt this month')}</FText>
          )}
        </View>
      </View>

      <View style={localStyles.summary}>
        {period.carriedIn > 0 ? (
          <ResultRow
            label={tx(`${prevMonth} ayından devreden`, `Carried from ${prevMonth}`)}
            hint={previous.duePassed ? tx('Ödenmeyen kısım + faiz ve vergi', 'Unpaid part + interest and tax') : tx('Son ödeme tarihine kadar ödenmezse', 'If not paid by the due date')}
            value={formatTry(period.carriedIn)}
            tone="bad"
          />
        ) : null}
        {period.creditIn > 0 ? <ResultRow label={tx('Önceki aydan alacak', 'Credit from last month')} value={`−${formatTry(period.creditIn)}`} /> : null}
        {period.carried > 0 ? <ResultRow label={tx('Başlangıç devreden borcu', 'Opening balance')} value={formatTry(period.carried)} /> : null}
        <ResultRow label={tx('Bu ayın harcamaları', "This month's spending")} value={formatTry(period.expenseTotal)} />
        {period.remaining > 0 && carry ? (
          <ResultRow label={tx('Faiz + KKDF/BSMV', 'Interest + tax')} hint={tx(`Faiz ${formatTry(carry.interest)} · vergi ${formatTry(carry.kkdf + carry.bsmv)}`, `Interest ${formatTry(carry.interest)} · tax ${formatTry(carry.kkdf + carry.bsmv)}`)} value={formatTry(carry.interest + carry.kkdf + carry.bsmv)} tone="bad" />
        ) : null}
        {carry && carry.unpaidMinimum > 0 && period.paidTotal > 0 ? (
          <Note tone="warn">{tx(`Asgarinin ${formatTry(carry.unpaidMinimum)} kadarı ödenmezse o kısma gecikme faizi işler.`, `If ${formatTry(carry.unpaidMinimum)} of the minimum stays unpaid, late interest applies.`)}</Note>
        ) : null}
      </View>

      <ChipRow>
        <Chip label={tx(`Harcamalar (${period.lines.length})`, `Expenses (${period.lines.length})`)} active={listTab === 'expenses'} onPress={() => setListTab('expenses')} />
        <Chip label={tx(`Ödemeler (${sortedPayments.length})`, `Payments (${sortedPayments.length})`)} active={listTab === 'payments'} onPress={() => setListTab('payments')} />
      </ChipRow>
      <AppButton
        title={listTab === 'expenses' ? tx('Harcama ekle', 'Add expense') : tx('Ödeme ekle', 'Add payment')}
        size="sm"
        onPress={() => setOpenForm({ kind: listTab === 'expenses' ? 'expense' : 'payment', item: null })}
        leftIcon={<Ionicons name="add" size={18} color="#FFFFFF" />}
      />

      {listTab === 'expenses' ? (
        <>
          {period.lines.length === 0 ? <FText style={fStyles.emptyText}>{tx('Bu aya düşen harcama yok.', 'No expenses this month.')}</FText> : null}
          {sortedLines.map((line) => (
            <View key={line.expense.id} style={localStyles.lineRow}>
              <View style={localStyles.lineMain}>
                <FText style={localStyles.lineTitle} numberOfLines={2}>{line.expense.title}</FText>
                <FText style={fStyles.mutedText}>
                  {formatIsoDateTr(line.expense.date)}
                  {line.installmentCount > 1 ? tx(` · ${line.installmentNo}/${line.installmentCount}. taksit`, ` · ${line.installmentNo}/${line.installmentCount}`) : ''}
                  {expenseCategory(line.expense) ? ` · ${expenseCategory(line.expense)}` : ''}
                  {line.expense.virtual ? tx(' · Abonelik (Para)', ' · Subscription (Para)') : line.expense.source?.kind === 'bill' ? tx(' · Fatura', ' · Bill') : ''}
                </FText>
              </View>
              <FText style={localStyles.lineAmount}>{formatTry(line.share)}</FText>
              {line.expense.virtual ? (
                <SmallButton icon="open-outline" onPress={onOpenPara} accessibilityLabel={tx('Para’da düzenle', 'Edit in Para')} />
              ) : (
                <>
                  <SmallButton icon="create-outline" onPress={() => setOpenForm({ kind: 'expense', item: line.expense })} accessibilityLabel={tx('Düzenle', 'Edit')} />
                  <SmallButton icon="trash-outline" danger onPress={() => deleteExpense(line.expense)} accessibilityLabel={tx('Sil', 'Delete')} />
                </>
              )}
            </View>
          ))}
        </>
      ) : (
        <>
          {sortedPayments.length === 0 ? <FText style={fStyles.emptyText}>{tx('Bu aya ödeme girilmedi.', 'No payments this month.')}</FText> : null}
          {sortedPayments.map((payment) => (
            <View key={payment.id} style={localStyles.lineRow}>
              <View style={localStyles.lineMain}>
                <FText style={localStyles.lineTitle} numberOfLines={2}>{payment.note || tx('Ödeme', 'Payment')}</FText>
                <FText style={fStyles.mutedText}>{formatIsoDateTr(payment.date)}{payment.date > today ? tx(' · planlanan', ' · planned') : ''}</FText>
              </View>
              <FText style={localStyles.lineAmount}>{formatTry(payment.amount)}</FText>
              <SmallButton icon="create-outline" onPress={() => setOpenForm({ kind: 'payment', item: payment })} accessibilityLabel={tx('Düzenle', 'Edit')} />
              <SmallButton icon="trash-outline" danger onPress={() => deletePayment(payment)} accessibilityLabel={tx('Sil', 'Delete')} />
            </View>
          ))}
        </>
      )}

      <Modal visible={openForm !== null} animationType="fade" transparent onRequestClose={() => setOpenForm(null)}>
        <KeyboardAvoidingView style={localStyles.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={localStyles.modalCard}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={localStyles.modalContent}>
              <FText style={localStyles.modalTitle} accessibilityRole="header">
                {openForm?.kind === 'payment'
                  ? (openForm.item ? tx('Ödemeyi düzenle', 'Edit payment') : tx(`Ödeme ekle · ${formatMonthIndexTr(monthIndex)}`, `Add payment · ${formatMonthIndexTr(monthIndex)}`))
                  : (openForm?.item ? tx('Harcamayı düzenle', 'Edit expense') : tx(`Harcama ekle · ${formatMonthIndexTr(monthIndex)}`, `Add expense · ${formatMonthIndexTr(monthIndex)}`))}
              </FText>
              {openForm?.kind === 'expense' ? (
                <ExpenseForm key={openForm.item?.id || `new-${monthIndex}`} initial={openForm.item} categories={categories} monthIndex={monthIndex} defaultDate={defaultDateForPeriod(card, monthIndex, today, currentIndex)} onSave={saveExpense} onCancel={() => setOpenForm(null)} />
              ) : null}
              {openForm?.kind === 'payment' ? (
                <PaymentForm
                  key={openForm.item?.id || `new-${monthIndex}`}
                  initial={openForm.item}
                  monthIndex={monthIndex}
                  today={today}
                  defaultDate={period.dueDate && period.dueDate > today ? period.dueDate : today}
                  minimumLeft={minimumLeft}
                  remaining={period.remaining}
                  onSave={savePayment}
                  onCancel={() => setOpenForm(null)}
                />
              ) : null}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <SmallButton icon="document-text-outline" label={tx('Ekstreden içe aktar', 'Import statement')} onPress={() => setImportOpen(true)} />
      {importOpen ? <CsvImportModal card={card} categories={categories} currentMonthIndex={currentIndex} onClose={() => setImportOpen(false)} onImport={importExpenses} /> : null}

      <Disclosure title={tx(`Tüm harcamalar (${card.expenses.length})`, `All expenses (${card.expenses.length})`)}>
        {card.expenses.length === 0 ? <FText style={fStyles.emptyText}>{tx('Harcama yok.', 'No expenses.')}</FText> : null}
        {sortNewestFirst(card.expenses).map((expense) => (
          <View key={expense.id} style={localStyles.lineRow}>
            <View style={localStyles.lineMain}>
              <FText style={localStyles.lineTitle} numberOfLines={2}>{expense.title}</FText>
              <FText style={fStyles.mutedText}>{`${formatIsoDateTr(expense.date)} · ${expense.installments ? tx(`${expense.installments} taksit`, `${expense.installments} installments`) : tx('Tek çekim', 'Single payment')}${expenseCategory(expense) ? ` · ${expenseCategory(expense)}` : ''}`}</FText>
            </View>
            <FText style={localStyles.lineAmount}>{formatTry(expense.amount)}</FText>
            <SmallButton icon="create-outline" onPress={() => setOpenForm({ kind: 'expense', item: expense })} accessibilityLabel={tx('Düzenle', 'Edit')} />
            <SmallButton icon="trash-outline" danger onPress={() => deleteExpense(expense)} accessibilityLabel={tx('Sil', 'Delete')} />
          </View>
        ))}
      </Disclosure>
      <Disclosure title={tx('Faiz nasıl hesaplanıyor?', 'How is interest calculated?')}>
        <FText style={fStyles.mutedText}>
          {tx(
            `Ödenmeyen kısma bir aylık akdi faiz (${formatRate(tier.tier.monthlyContractRate)}, ${describeTierRange(info.tiers, tier.index, tx)}), asgarinin ödenmeyen kısmına gecikme faizi (${formatRate(tier.tier.monthlyDelayRate)}) ve faizin %30’u kadar KKDF + BSMV eklenir. Planladığın (ileri tarihli) ödemeler de hesaba katılır. Tahminidir; bankanın ekstresi esastır.`,
            `One month of contract interest (${formatRate(tier.tier.monthlyContractRate)}) on the unpaid part, late interest (${formatRate(tier.tier.monthlyDelayRate)}) on the unpaid minimum, plus 30% tax on interest. Planned (future-dated) payments count too. Estimate only.`,
          )}
        </FText>
      </Disclosure>
    </FinanceSection>
  );
}

function DateField({ label, hint, value, onChange }: { label: string; hint?: string; value: string; onChange: (iso: string) => void }) {
  const { tx } = useLanguage();
  const [visible, setVisible] = useState(false);
  return (
    <View style={[fStyles.colFlex, fStyles.field]}>
      <FText style={fStyles.fieldLabel}>{label}</FText>
      <Pressable
        style={({ pressed }) => [localStyles.dateButton, pressed ? fStyles.pressed : null]}
        onPress={() => setVisible(true)}
        accessibilityRole="button"
        accessibilityLabel={tx(`${label}: ${formatIsoDateTr(value)}`, `${label}: ${formatIsoDateTr(value)}`)}
      >
        <Ionicons name="calendar-outline" size={18} color={homeColors.accent} />
        <FText style={localStyles.dateText}>{formatIsoDateTr(value)}</FText>
      </Pressable>
      {hint ? <FText style={fStyles.fieldHint}>{hint}</FText> : null}
      <DateTimePickerModal
        isVisible={visible}
        mode="date"
        date={isoToDate(value)}
        onConfirm={(picked) => {
          setVisible(false);
          onChange(toIsoDate(picked));
        }}
        onCancel={() => setVisible(false)}
      />
    </View>
  );
}

function ExpenseForm({ initial, categories, monthIndex, defaultDate, onSave, onCancel }: { initial: DebtExpense | null; categories: MoneyCategory[]; monthIndex: number; defaultDate: string; onSave: (expense: DebtExpense) => void; onCancel: () => void }) {
  const { tx } = useLanguage();
  // New expenses go to the month being viewed (same as the web app); older ones keep their date-based statement.
  const forMonth = initial ? initial.forMonth : monthIndex;
  const [title, setTitle] = useState(initial?.title || '');
  const [amount, setAmount] = useState(amountText(initial?.amount));
  const [date, setDate] = useState(initial?.date || defaultDate);
  const [installments, setInstallments] = useState(initial?.installments ? String(initial.installments) : '');
  const [categoryId, setCategoryId] = useState(initial?.categoryId || '');
  const [submitted, setSubmitted] = useState(false);

  const amountValue = readAmount(amount, tx);
  const amountError = !amount.trim() ? tx('Bu alan gerekli.', 'Required.') : amountValue.error;
  const installmentValue = installments.trim() ? parseIntegerStrict(installments) : 1;
  const installmentError = !Number.isFinite(installmentValue) || installmentValue < 1 || installmentValue > MAX_INSTALLMENTS ? tx(`Taksit 1–${MAX_INSTALLMENTS} arası tam sayı olmalı.`, `Installments must be 1–${MAX_INSTALLMENTS}.`) : undefined;

  const submit = () => {
    setSubmitted(true);
    if (amountValue.value === null || installmentError || !parseIsoDate(date)) return;
    const expense: DebtExpense = {
      ...(initial || {}),
      id: initial?.id || createId('exp'),
      title: title.trim().slice(0, 80) || tx('Harcama', 'Expense'),
      amount: amountValue.value,
      date,
    };
    if (installmentValue > 1) expense.installments = installmentValue;
    else delete expense.installments;
    if (categoryId) expense.categoryId = categories.some((category) => category.id === categoryId && category.kind === 'expense') ? categoryId : 'diger';
    else delete expense.categoryId;
    if (forMonth !== undefined) expense.forMonth = forMonth;
    onSave(expense);
  };

  return (
    <View style={fStyles.panel}>
      {forMonth !== undefined ? <FText style={fStyles.mutedText}>{tx(`${formatMonthIndexTr(forMonth)} ekstresine yazılır.`, `Goes on the ${formatMonthIndexTr(forMonth)} statement.`)}</FText> : null}
      <View style={fStyles.twoCol}>
        <View style={fStyles.colFlex}>
          <Field label={tx('Tutar (TL)', 'Amount (TL)')} error={submitted || amount ? amountError : undefined} value={amount} onChangeText={setAmount} amountDecimals={2} keyboardType="decimal-pad" placeholder={tx('Örn: 1.250', 'Ex: 1250')} />
        </View>
        <DateField label={tx('Tarih', 'Date')} value={date} onChange={setDate} />
      </View>
      <View style={fStyles.twoCol}>
        <View style={fStyles.colFlex}>
          <Field label={tx('Açıklama', 'Description')} value={title} maxLength={80} onChangeText={setTitle} placeholder={tx('Örn: Market', 'Ex: Groceries')} />
        </View>
        <View style={fStyles.colFlex}>
          <Field label={tx('Taksit', 'Installments')} error={installments ? installmentError : undefined} value={installments} onChangeText={setInstallments} keyboardType="number-pad" placeholder={tx('Tek çekim', 'Single')} />
        </View>
      </View>
      <CategoryChips
        categories={categories}
        kind="expense"
        value={categoryId}
        onChange={setCategoryId}
        label={tx('Kategori (opsiyonel)', 'Category (optional)')}
        allowNone
        noneLabel={tx('Kategorisiz', 'None')}
      />
      {amountValue.value !== null && installmentValue > 1 && !installmentError ? (
        <FText style={fStyles.mutedText}>{tx(`Aylık pay ≈ ${formatTry(amountValue.value / installmentValue)} × ${installmentValue} ay`, `≈ ${formatTry(amountValue.value / installmentValue)} × ${installmentValue} months`)}</FText>
      ) : null}
      <View style={fStyles.buttonRow}>
        <AppButton title={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} onPress={submit} style={fStyles.buttonFlex} />
        <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onCancel} style={fStyles.buttonFlex} />
      </View>
    </View>
  );
}

function PaymentForm({ initial, monthIndex, today, defaultDate, minimumLeft, remaining, onSave, onCancel }: {
  initial: DebtPayment | null;
  monthIndex: number;
  today: string;
  defaultDate: string;
  minimumLeft: number;
  remaining: number;
  onSave: (payment: DebtPayment) => void;
  onCancel: () => void;
}) {
  const { tx } = useLanguage();
  const [amount, setAmount] = useState(amountText(initial?.amount));
  const [date, setDate] = useState(initial?.date || defaultDate);
  const [note, setNote] = useState(initial?.note || '');
  const [submitted, setSubmitted] = useState(false);
  const amountValue = readAmount(amount, tx);
  const amountError = !amount.trim() ? tx('Bu alan gerekli.', 'Required.') : amountValue.error;
  const forMonth = initial?.forMonth ?? monthIndex;

  const submit = () => {
    setSubmitted(true);
    if (amountValue.value === null || !(amountValue.value > 0) || !parseIsoDate(date)) return;
    const saved: DebtPayment = { ...(initial || {}), id: initial?.id || createId('pay'), amount: amountValue.value, date, forMonth };
    const trimmed = note.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (trimmed) saved.note = trimmed;
    else delete saved.note;
    onSave(saved);
  };

  return (
    <View style={fStyles.panel}>
      <View style={fStyles.twoCol}>
        <View style={fStyles.colFlex}>
          <Field label={tx('Tutar (TL)', 'Amount (TL)')} error={submitted || amount ? amountError : undefined} value={amount} onChangeText={setAmount} amountDecimals={2} keyboardType="decimal-pad" placeholder={tx('Örn: 5.000', 'Ex: 5000')} />
        </View>
        <DateField label={tx('Ödeme tarihi', 'Payment date')} hint={date > today ? tx('İleri tarih: planlanan ödeme', 'Future date: planned') : undefined} value={date} onChange={setDate} />
      </View>
      <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={note} maxLength={80} onChangeText={setNote} placeholder={tx('Örn: Maaştan', 'Ex: From salary')} />
      <ChipRow>
        <Chip label={tx('Asgari', 'Minimum')} onPress={() => setAmount(amountText(minimumLeft))} disabled={minimumLeft <= 0} />
        <Chip label={tx('Kalanın tamamı', 'All remaining')} onPress={() => setAmount(amountText(remaining))} disabled={remaining <= 0} />
      </ChipRow>
      <FText style={fStyles.mutedText}>{tx(`${formatMonthIndexTr(forMonth)} ekstresine sayılır.`, `Counts for the ${formatMonthIndexTr(forMonth)} statement.`)}</FText>
      <View style={fStyles.buttonRow}>
        <AppButton title={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} onPress={submit} style={fStyles.buttonFlex} />
        <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onCancel} style={fStyles.buttonFlex} />
      </View>
    </View>
  );
}

const localStyles = StyleSheet.create({
  modalOverlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '90%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  modalContent: { gap: 12, padding: 18 },
  modalTitle: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center' },
  hero: { gap: 8 },
  heroTile: { gap: 2, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  heroLabel: { color: homeColors.textMuted, fontSize: 11, fontFamily: uiFonts.extrabold, letterSpacing: 0.6, textTransform: 'uppercase' },
  heroValue: { color: homeColors.textPrimary, fontSize: 24, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  tileBad: { backgroundColor: homeColors.dangerSoft, borderColor: homeColors.overdueBorder },
  tileWarn: { backgroundColor: homeColors.warningSoft, borderColor: '#7A5A1A' },
  tileGood: { backgroundColor: homeColors.successSoft, borderColor: '#1F7A3D' },
  summary: { gap: 2, padding: 12, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 },
  usageBar: { height: 8, borderRadius: 999, backgroundColor: homeColors.surfaceSecondary, overflow: 'hidden' },
  usageFill: { height: '100%', borderRadius: 999, backgroundColor: homeColors.primary },
  usageHigh: { backgroundColor: homeColors.warning },
  usageOver: { backgroundColor: homeColors.danger },
  periodRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  periodText: { flex: 1, textAlign: 'center', color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  list: { gap: 8 },
  lineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingLeft: 12,
    paddingRight: 6,
    borderRadius: uiRadius.lg,
    backgroundColor: homeColors.row,
    borderWidth: 1,
    borderColor: homeColors.rowBorder,
  },
  lineMain: { flex: 1, gap: 2 },
  lineTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.semibold },
  lineAmount: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
  formHead: { gap: 8 },
  dateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: uiRadius.md,
    backgroundColor: homeColors.surfaceSecondary,
  },
  dateText: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.semibold },
});
