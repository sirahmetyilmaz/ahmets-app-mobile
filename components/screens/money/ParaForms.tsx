import React, { useState } from 'react';
import { View } from 'react-native';

import { readAmount } from '@/components/screens/finance/financeInput';
import { Chip, ChipRow, Field, FText, fStyles, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { CategoryChips, DateField, FormModal, MethodChips } from '@/components/screens/money/MoneyUi';
import {
  billDueDate,
  categoryUsage,
  createMoneyId,
  isIsoDate,
  isProtectedCategory,
  methodCardId,
  monthKeyLabel,
  resolveCategory,
  type BillRecord,
  type CorePlanner,
  type MoneyBill,
  type MoneyCategory,
  type MoneyKind,
  type MoneyState,
  type MoneySubscription,
  type MoneyTransaction,
  type PayMethod,
} from '@/components/screens/money/moneyCore';
import { AppButton } from '@/components/ui/AppButton';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr, parseIntegerStrict } from '@/utils/numberFormat';

type CardRef = { id: string; name: string };

const amountText = (value: number | undefined | null) => (value === undefined || value === null ? '' : formatNumberTr(value));

function useRequiredAmount(text: string) {
  const { tx } = useLanguage();
  const parsed = readAmount(text, tx);
  const error = !text.trim() ? tx('Tutar gerekli.', 'Amount is required.') : parsed.error;
  return { value: error ? null : parsed.value, error };
}

function readDay(text: string, tx: (tr: string, en: string) => string, required = false): { value: number | null; error?: string } {
  if (!text.trim()) return required ? { value: null, error: tx('Gün gerekli.', 'Day is required.') } : { value: null };
  const value = parseIntegerStrict(text);
  if (!Number.isFinite(value) || value < 1 || value > 31) return { value: null, error: tx('1–31 arası bir gün girin.', 'Enter a day between 1 and 31.') };
  return { value };
}

function Buttons({ onCancel, onSubmit, submitLabel }: { onCancel: () => void; onSubmit: () => void; submitLabel: string }) {
  const { tx } = useLanguage();
  return (
    <View style={fStyles.buttonRow}>
      <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onCancel} style={fStyles.buttonFlex} />
      <AppButton title={submitLabel} onPress={onSubmit} style={fStyles.buttonFlex} />
    </View>
  );
}

export type TxValues = { kind: MoneyKind; amount: number; date: string; categoryId: string; method: PayMethod; note: string };

export function TransactionModal({ initial, initialKind, categories, cards, defaultDate, onClose, onSave }: {
  initial: MoneyTransaction | null;
  initialKind: MoneyKind;
  categories: MoneyCategory[];
  cards: CardRef[];
  defaultDate: string;
  onClose: () => void;
  onSave: (values: TxValues) => void;
}) {
  const { tx } = useLanguage();
  const [kind, setKind] = useState<MoneyKind>(initial?.kind || initialKind);
  const [amount, setAmount] = useState(amountText(initial?.amount));
  const [date, setDate] = useState(initial?.date || defaultDate);
  const [categoryId, setCategoryId] = useState(initial?.categoryId || (initialKind === 'income' ? 'maas' : 'market'));
  const [method, setMethod] = useState<PayMethod>(initial?.method || 'cash');
  const [note, setNote] = useState(initial?.note || '');
  const [submitted, setSubmitted] = useState(false);
  const amountValue = useRequiredAmount(amount);

  const submit = () => {
    setSubmitted(true);
    if (amountValue.value === null || !isIsoDate(date)) return;
    onSave({
      kind,
      amount: amountValue.value,
      date,
      categoryId: resolveCategory(categories, categoryId, kind).id,
      method: kind === 'income' && methodCardId(method) ? 'bank' : method,
      note: note.trim().replace(/\s+/g, ' ').slice(0, 200),
    });
  };

  return (
    <FormModal title={initial ? tx('Kaydı düzenle', 'Edit entry') : kind === 'income' ? tx('Gelir ekle', 'Add income') : tx('Gider ekle', 'Add expense')} onClose={onClose}>
      <ChipRow>
        <Chip label={tx('Gider', 'Expense')} active={kind === 'expense'} onPress={() => { setKind('expense'); setCategoryId('market'); }} />
        <Chip label={tx('Gelir', 'Income')} active={kind === 'income'} onPress={() => { setKind('income'); setCategoryId('maas'); if (methodCardId(method)) setMethod('bank'); }} />
      </ChipRow>
      <Field label={tx('Tutar (TL)', 'Amount (TL)')} error={submitted || amount ? amountValue.error : undefined} value={amount} onChangeText={setAmount} amountDecimals={2} keyboardType="decimal-pad" placeholder={tx('Örn: 1.250,90', 'Ex: 1250.90')} />
      <DateField label={tx('Tarih', 'Date')} value={date} onChange={setDate} />
      <CategoryChips categories={categories} kind={kind} value={categoryId} onChange={setCategoryId} label={tx('Kategori', 'Category')} />
      <MethodChips value={method} cards={cards} onChange={setMethod} label={kind === 'income' ? tx('Nereye', 'Where to') : tx('Ödeme şekli', 'Paid with')} allowCards={kind === 'expense'} />
      {kind === 'expense' && methodCardId(method) ? <Note>{tx('Kartla gider, o kartın ekstresine harcama olarak yazılır (Borç Hesaplayıcı).', 'A card expense is written to that card in the Debt Planner.')}</Note> : null}
      <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={note} maxLength={200} onChangeText={setNote} placeholder={kind === 'income' ? tx('Örn: Kasım maaşı', 'Ex: Salary') : tx('Örn: Pazar alışverişi', 'Ex: Groceries')} />
      <Buttons onCancel={onClose} onSubmit={submit} submitLabel={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} />
    </FormModal>
  );
}

export function SubscriptionModal({ initial, categories, cards, today, onClose, onSave }: {
  initial: MoneySubscription | null;
  categories: MoneyCategory[];
  cards: CardRef[];
  today: string;
  onClose: () => void;
  onSave: (sub: MoneySubscription) => void;
}) {
  const { tx } = useLanguage();
  const [name, setName] = useState(initial?.name || '');
  const [amount, setAmount] = useState(amountText(initial?.amount));
  const [cycle, setCycle] = useState(initial?.cycle || 'monthly');
  const [startDate, setStartDate] = useState(initial?.startDate || today);
  const [day, setDay] = useState(String(initial?.billingDay || Number(today.slice(8, 10))));
  const [endDate, setEndDate] = useState(initial?.endDate || '');
  const [categoryId, setCategoryId] = useState(initial?.categoryId || 'abonelik');
  const [method, setMethod] = useState<PayMethod>(initial?.method || (cards[0] ? `card:${cards[0].id}` : 'cash'));
  const [submitted, setSubmitted] = useState(false);
  const amountValue = useRequiredAmount(amount);
  const dayValue = readDay(day, tx, true);
  const nameError = name.trim() ? undefined : tx('Ad gerekli.', 'Name is required.');
  const endError = endDate && endDate < startDate ? tx('Bitiş, başlangıçtan önce olamaz.', 'End cannot be before start.') : undefined;

  const submit = () => {
    setSubmitted(true);
    if (nameError || amountValue.value === null || dayValue.value === null || !isIsoDate(startDate) || endError) return;
    const saved: MoneySubscription = {
      ...(initial || {}),
      id: initial?.id || createMoneyId('sub'),
      name: name.trim().replace(/\s+/g, ' ').slice(0, 80),
      amount: amountValue.value,
      cycle,
      billingDay: dayValue.value,
      startDate,
      categoryId: resolveCategory(categories, categoryId, 'expense').id,
      method,
    };
    if (endDate) saved.endDate = endDate;
    else delete saved.endDate;
    onSave(saved);
  };

  return (
    <FormModal title={initial ? tx('Aboneliği düzenle', 'Edit subscription') : tx('Abonelik ekle', 'Add subscription')} onClose={onClose}>
      <Field label={tx('Ad', 'Name')} error={submitted ? nameError : undefined} value={name} maxLength={80} onChangeText={setName} placeholder={tx('Örn: Netflix', 'Ex: Netflix')} />
      <Field label={tx('Tutar (TL)', 'Amount (TL)')} error={submitted || amount ? amountValue.error : undefined} value={amount} onChangeText={setAmount} amountDecimals={2} keyboardType="decimal-pad" placeholder={tx('Örn: 229,99', 'Ex: 229.99')} />
      <ChipRow>
        <Chip label={tx('Aylık', 'Monthly')} active={cycle === 'monthly'} onPress={() => setCycle('monthly')} />
        <Chip label={tx('Yıllık', 'Yearly')} active={cycle === 'yearly'} onPress={() => setCycle('yearly')} />
      </ChipRow>
      <DateField
        label={tx('Başlangıç (ilk çekim)', 'Start (first charge)')}
        hint={cycle === 'yearly' ? tx('Her yıl bu ayda çekilir.', 'Charged in this month every year.') : undefined}
        value={startDate}
        onChange={(iso) => {
          setStartDate(iso);
          if (isIsoDate(iso)) setDay(String(Number(iso.slice(8, 10))));
        }}
      />
      <Field label={tx('Çekim günü', 'Billing day')} hint={tx('Kısa aylarda ayın son günü.', 'Last day in short months.')} error={dayValue.error} value={day} onChangeText={setDay} keyboardType="number-pad" placeholder="20" />
      <CategoryChips categories={categories} kind="expense" value={categoryId} onChange={setCategoryId} label={tx('Kategori', 'Category')} />
      <MethodChips value={method} cards={cards} onChange={setMethod} label={tx('Ödeme şekli', 'Paid with')} />
      {methodCardId(method) ? <FText style={fStyles.mutedText}>{tx('Kart ekstresinde salt okunur “Abonelik” olarak görünür.', 'Shows on the card statement as a read-only subscription.')}</FText> : null}
      {initial ? <DateField label={tx('Bitiş / iptal tarihi (opsiyonel)', 'End / cancel date (optional)')} hint={endError} value={endDate} onChange={setEndDate} optional /> : null}
      <Buttons onCancel={onClose} onSubmit={submit} submitLabel={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} />
    </FormModal>
  );
}

export function BillModal({ initial, categories, cards, monthKey, onClose, onSave }: {
  initial: MoneyBill | null;
  categories: MoneyCategory[];
  cards: CardRef[];
  monthKey: string;
  onClose: () => void;
  onSave: (bill: MoneyBill) => void;
}) {
  const { tx } = useLanguage();
  const [name, setName] = useState(initial?.name || '');
  const [categoryId, setCategoryId] = useState(initial?.categoryId || 'fatura');
  const [dueDay, setDueDay] = useState(initial?.dueDay ? String(initial.dueDay) : '');
  const [amount, setAmount] = useState(amountText(initial?.amount));
  const [method, setMethod] = useState<PayMethod>(initial?.method || 'bank');
  const [submitted, setSubmitted] = useState(false);
  const nameError = name.trim() ? undefined : tx('Ad gerekli.', 'Name is required.');
  const dayValue = readDay(dueDay, tx);
  const amountValue = readAmount(amount, tx);

  const submit = () => {
    setSubmitted(true);
    if (nameError || dayValue.error || amountValue.error) return;
    const saved: MoneyBill = {
      ...(initial || {}),
      id: initial?.id || createMoneyId('bill'),
      name: name.trim().replace(/\s+/g, ' ').slice(0, 80),
      categoryId: resolveCategory(categories, categoryId, 'expense').id,
      method,
      records: initial?.records || [],
    };
    if (dayValue.value) saved.dueDay = dayValue.value;
    else delete saved.dueDay;
    if (amountValue.value) saved.amount = amountValue.value;
    else delete saved.amount;
    if (!initial) saved.startMonth = monthKey;
    onSave(saved);
  };

  return (
    <FormModal title={initial ? tx('Faturayı düzenle', 'Edit bill') : tx('Fatura ekle', 'Add bill')} onClose={onClose}>
      <Field label={tx('Ad', 'Name')} error={submitted ? nameError : undefined} value={name} maxLength={80} onChangeText={setName} placeholder={tx('Örn: Elektrik', 'Ex: Electricity')} />
      <CategoryChips categories={categories} kind="expense" value={categoryId} onChange={setCategoryId} label={tx('Kategori', 'Category')} />
      <Field label={tx('Son ödeme günü (opsiyonel)', 'Due day (optional)')} error={dayValue.error} value={dueDay} onChangeText={setDueDay} keyboardType="number-pad" placeholder="18" />
      <Field label={tx('Ortalama tutar (opsiyonel)', 'Typical amount (optional)')} hint={tx('“Ödendi” derken öneri olarak gelir.', 'Pre-fills “Paid”.')} error={amountValue.error} value={amount} onChangeText={setAmount} amountDecimals={2} keyboardType="decimal-pad" placeholder="850" />
      <MethodChips value={method} cards={cards} onChange={setMethod} label={tx('Genelde nasıl ödüyorsun?', 'Usually paid with')} />
      <Buttons onCancel={onClose} onSubmit={submit} submitLabel={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} />
    </FormModal>
  );
}

export function PayBillModal({ bill, record, period, today, cards, onClose, onSave }: {
  bill: MoneyBill;
  record: BillRecord | null;
  period: string;
  today: string;
  cards: CardRef[];
  onClose: () => void;
  onSave: (record: BillRecord) => void;
}) {
  const { tx, language } = useLanguage();
  const lastAmount = [...bill.records].reverse().find((item) => item.period < period)?.amount;
  const defaultDate = period === today.slice(0, 7) ? today : billDueDate(bill, period) || `${period}-01`;
  const [amount, setAmount] = useState(amountText(record?.amount ?? bill.amount ?? lastAmount));
  const [date, setDate] = useState(record?.paidDate || defaultDate);
  const [method, setMethod] = useState<PayMethod>(record?.method || bill.method);
  const [submitted, setSubmitted] = useState(false);
  const amountValue = useRequiredAmount(amount);
  const cardId = methodCardId(method);
  const cardMissing = cardId !== null && !cards.some((card) => card.id === cardId);

  const submit = () => {
    setSubmitted(true);
    if (amountValue.value === null || !isIsoDate(date) || cardMissing) return;
    onSave({ ...(record || {}), period, amount: amountValue.value, paidDate: date, method });
  };

  return (
    <FormModal title={`${bill.name} · ${monthKeyLabel(period, language === 'en')}`} onClose={onClose}>
      <Field label={tx('Tutar (TL)', 'Amount (TL)')} error={submitted || amount ? amountValue.error : undefined} value={amount} onChangeText={setAmount} amountDecimals={2} keyboardType="decimal-pad" placeholder="850,40" />
      <DateField label={tx('Ödeme tarihi', 'Payment date')} value={date} onChange={setDate} />
      <MethodChips value={method} cards={cards} onChange={setMethod} label={tx('Nasıl ödendi?', 'Paid with')} />
      {cardMissing ? <Note tone="bad">{tx('Bu kart Borç Hesaplayıcı’da yok; başka bir yöntem seç.', 'This card is not in the Debt Planner; pick another method.')}</Note> : null}
      <FText style={fStyles.mutedText}>
        {cardId ? tx('Kartın ekstresine harcama olarak yazılır; “Ödenmedi yap” ile kalkar.', 'Written to the card as an expense; “Mark unpaid” removes it.') : tx('Bütçeye gider olarak yazılır.', 'Counted as a budget expense.')}
      </FText>
      <Buttons onCancel={onClose} onSubmit={submit} submitLabel={tx('Ödendi', 'Paid')} />
    </FormModal>
  );
}

export function CategoriesModal({ money, planner, onClose, onAdd, onRename, onDelete }: {
  money: MoneyState;
  planner: CorePlanner;
  onClose: () => void;
  onAdd: (name: string, kind: MoneyKind) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (category: MoneyCategory) => void;
}) {
  const { tx } = useLanguage();
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<MoneyKind>('expense');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirm, setConfirm] = useState<MoneyCategory | null>(null);

  const renderList = (kind: MoneyKind) =>
    money.categories.filter((category) => category.kind === kind).map((category) => {
      const usage = categoryUsage(money, planner, category.id);
      return (
        <View key={category.id} style={fStyles.panel}>
          {editing?.id === category.id ? (
            <>
              <Field label={tx('Yeni ad', 'New name')} value={editing.name} maxLength={40} onChangeText={(value) => setEditing({ id: category.id, name: value })} autoFocus />
              <View style={fStyles.panelActions}>
                <SmallButton icon="checkmark" label={tx('Kaydet', 'Save')} onPress={() => { if (editing.name.trim()) onRename(category.id, editing.name); setEditing(null); }} />
                <SmallButton icon="close" label={tx('Vazgeç', 'Cancel')} onPress={() => setEditing(null)} />
              </View>
            </>
          ) : (
            <>
              <FText style={fStyles.subtitle}>{category.name}</FText>
              <FText style={fStyles.mutedText}>{tx(`${usage} kayıt`, `${usage} items`)}</FText>
              <View style={fStyles.panelActions}>
                <SmallButton icon="create-outline" label={tx('Adını değiştir', 'Rename')} onPress={() => setEditing({ id: category.id, name: category.name })} />
                {!isProtectedCategory(category.id) ? (
                  <SmallButton icon="trash-outline" danger label={tx('Sil', 'Delete')} onPress={() => (usage ? setConfirm(category) : onDelete(category))} />
                ) : null}
              </View>
            </>
          )}
        </View>
      );
    });

  return (
    <FormModal title={tx('Kategoriler', 'Categories')} onClose={onClose}>
      <FText style={fStyles.mutedText}>
        {tx('Kategoriler Para ve Borç Hesaplayıcı’da ortaktır. Kullanılan bir kategoriyi silersen kayıtları “Diğer” altında görünür; hiçbir kayıt silinmez.', 'Categories are shared with the Debt Planner. Deleting a used one shows its items under “Other”; nothing is deleted.')}
      </FText>
      {confirm ? (
        <Note tone="warn">
          {tx(`“${confirm.name}” ${categoryUsage(money, planner, confirm.id)} kayıtta kullanılıyor; silersen bunlar “Diğer” altında görünür.`, `“${confirm.name}” is used by ${categoryUsage(money, planner, confirm.id)} items; they will show under “Other”.`)}
        </Note>
      ) : null}
      {confirm ? (
        <View style={fStyles.panelActions}>
          <SmallButton icon="trash-outline" danger label={tx('Yine de sil', 'Delete anyway')} onPress={() => { onDelete(confirm); setConfirm(null); }} />
          <SmallButton icon="close" label={tx('Vazgeç', 'Cancel')} onPress={() => setConfirm(null)} />
        </View>
      ) : null}
      <Field label={tx('Yeni kategori', 'New category')} value={newName} maxLength={40} onChangeText={setNewName} placeholder={tx('Örn: Kahve', 'Ex: Coffee')} />
      <ChipRow>
        <Chip label={tx('Gider', 'Expense')} active={newKind === 'expense'} onPress={() => setNewKind('expense')} />
        <Chip label={tx('Gelir', 'Income')} active={newKind === 'income'} onPress={() => setNewKind('income')} />
        <SmallButton icon="add" label={tx('Ekle', 'Add')} disabled={!newName.trim()} onPress={() => { onAdd(newName.trim(), newKind); setNewName(''); }} />
      </ChipRow>
      <FText style={fStyles.subtitle}>{tx('Gider', 'Expense')}</FText>
      {renderList('expense')}
      <FText style={fStyles.subtitle}>{tx('Gelir', 'Income')}</FText>
      {renderList('income')}
      <AppButton title={tx('Tamam', 'Done')} onPress={onClose} />
    </FormModal>
  );
}
