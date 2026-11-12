import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import React, { useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';

import { Chip, ChipRow, Field, FinanceSection, FText, fStyles, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { homeColors } from '@/components/screens/home/homeTheme';
import { SHOPPING_STORAGE_KEY, useStoredArrayGuard } from '@/components/screens/kitchen/kitchenStorage';
import {
  MAX_LIST_NAME_LENGTH,
  MAX_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  SHOPPING_GROUPS,
  addEntriesToList,
  buildShareText,
  countPending,
  createShoppingList,
  detectShoppingGroup,
  formatAmount,
  formatQuantity,
  groupShoppingItems,
  isShoppingGroupId,
  normalizeShoppingLists,
  normalizeUnit,
  parseEntryLines,
  parseQuantity,
  shoppingGroupLabel,
  uniqueListName,
  type ShoppingItem,
  type ShoppingList,
} from '@/components/screens/kitchen/shoppingCore';
import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';

// Synced with the web app ('/alisveris'): '@Shopping:lists' = ShoppingList[] (own account only).
// Model, parsing, grouping and share text live in kitchen/shoppingCore.ts (identical on web and mobile).

type Tx = (tr: string, en: string) => string;

const PRESET_NAMES = ['Market', 'Pazar', 'Ev'];
const QUICK_UNITS = ['adet', 'kg', 'g', 'lt', 'paket', 'kutu', 'şişe', 'demet'];

export default function AlisverisScreen() {
  const { tx, language } = useLanguage();
  const english = language === 'en';
  const { showSnackbar } = useSnackbar();
  const store = usePersistentJson(SHOPPING_STORAGE_KEY, normalizeShoppingLists);
  const guard = useStoredArrayGuard(SHOPPING_STORAGE_KEY);
  const canEdit = store.hydrated && guard.checked && !guard.unreadable;
  const lists = store.value;
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [nameDialog, setNameDialog] = useState<{ list: ShoppingList | null } | null>(null);
  const [itemDialog, setItemDialog] = useState<ShoppingItem | null>(null);

  const active = lists.find((list) => list.id === activeId) || lists[0] || null;

  /** Every change goes through here: nothing is written before the stored value was checked, or over unreadable data. */
  const update = (producer: (current: ShoppingList[]) => ShoppingList[]) => {
    if (!canEditRef.current) return false;
    store.update(producer);
    return true;
  };

  const updateList = (id: string, producer: (list: ShoppingList) => ShoppingList) =>
    update((current) => current.map((list) => (list.id === id ? producer(list) : list)));

  const createList = (name: string) => {
    if (!canEdit) return null;
    const list = createShoppingList(uniqueListName(lists, name));
    update((current) => [...current, list]);
    setActiveId(list.id);
    return list;
  };

  const submitDraft = () => {
    if (!active || !draft.trim() || !canEdit) return;
    const entries = parseEntryLines(draft);
    if (!entries.length) {
      showSnackbar({ message: tx('Ürün adı okunamadı.', 'Could not read the item name.'), tone: 'error' });
      return;
    }
    const result = addEntriesToList(active, entries);
    updateList(active.id, () => result.list);
    setDraft('');
    haptic('selection');
    if (entries.length === 1) {
      const name = result.names[0];
      showSnackbar({ message: result.merged ? tx(`${name} listede vardı; miktar güncellendi.`, `${name} was on the list; amount updated.`) : tx(`${name} eklendi.`, `${name} added.`), tone: 'success', durationMs: 1800 });
    } else {
      showSnackbar({ message: tx(`${result.added} ürün eklendi${result.merged ? `, ${result.merged} birleştirildi` : ''}.`, `${result.added} items added${result.merged ? `, ${result.merged} merged` : ''}.`), tone: 'success' });
    }
  };

  const toggleItem = (listId: string, itemId: string) => {
    haptic('selection');
    updateList(listId, (list) => ({ ...list, items: list.items.map((item) => (item.id === itemId ? { ...item, checked: !item.checked } : item)), updatedAt: Date.now() }));
  };

  const removeItems = (listId: string, ids: Set<string>, message: string) => {
    const list = lists.find((entry) => entry.id === listId);
    if (!list || !canEdit) return;
    const removed = list.items.map((item, index) => ({ item, index })).filter(({ item }) => ids.has(item.id));
    if (!removed.length) return;
    updateList(listId, (current) => ({ ...current, items: current.items.filter((item) => !ids.has(item.id)), updatedAt: Date.now() }));
    showSnackbar({
      message,
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () =>
          update((current) =>
            current.map((entry) => {
              if (entry.id !== listId) return entry;
              const existing = new Set(entry.items.map((item) => item.id));
              const items = [...entry.items];
              removed.forEach(({ item, index }) => {
                if (!existing.has(item.id)) items.splice(Math.min(index, items.length), 0, item);
              });
              return { ...entry, items };
            }),
          ),
      },
    });
  };

  const deleteList = (list: ShoppingList) => {
    const index = lists.findIndex((entry) => entry.id === list.id);
    if (index < 0 || !canEdit) return;
    update((current) => current.filter((entry) => entry.id !== list.id));
    setActiveId(lists.find((entry) => entry.id !== list.id)?.id ?? null);
    showSnackbar({
      message: tx(`“${list.name}” listesi silindi.`, `List “${list.name}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () => {
          update((current) => (current.some((entry) => entry.id === list.id) ? current : [...current.slice(0, index), list, ...current.slice(index)]));
          setActiveId(list.id);
        },
      },
    });
  };

  const confirmDeleteList = (list: ShoppingList) => {
    if (!list.items.length) {
      deleteList(list);
      return;
    }
    Alert.alert(
      tx('Liste silinsin mi?', 'Delete list?'),
      tx(`“${list.name}” listesi ve içindeki ${list.items.length} ürün silinecek. Hemen ardından “Geri al” ile geri alabilirsin.`, `“${list.name}” and its ${list.items.length} items will be deleted. You can undo right after.`),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => deleteList(list) },
      ],
    );
  };

  const shareList = async (list: ShoppingList, mode: 'copy' | 'share') => {
    if (!countPending(list)) {
      showSnackbar({ message: tx('Listede alınacak ürün yok.', 'Nothing left to buy on this list.'), tone: 'info' });
      return;
    }
    const text = buildShareText(list, english);
    try {
      if (mode === 'copy') {
        await Clipboard.setStringAsync(text);
        haptic('success');
        showSnackbar({ message: tx('Liste panoya kopyalandı; WhatsApp’a yapıştırabilirsin.', 'List copied; paste it into WhatsApp or anywhere.'), tone: 'success' });
      } else {
        await Share.share({ message: text });
      }
    } catch {
      showSnackbar({ message: tx('Liste paylaşılamadı.', 'Could not share the list.'), tone: 'error' });
    }
  };

  const pending = useMemo(() => (active ? active.items.filter((item) => !item.checked) : []), [active]);
  const done = useMemo(() => (active ? active.items.filter((item) => item.checked) : []), [active]);
  const groups = useMemo(() => groupShoppingItems(pending), [pending]);

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Alışveriş Listesi', 'Shopping List')} icon="cart-outline" subtitle={tx('Listeni tut, panoya kopyalayıp paylaş.', 'Keep your list, copy and share it.')} />

        {guard.unreadable ? (
          <Note tone="bad">{tx('Kayıtlı alışveriş listeleri okunamadı. Verini korumak için değişiklikler kaydedilmiyor; senkronu bekle ya da Yedekler’den geri yükle.', 'Saved shopping lists could not be read. To protect your data nothing is saved; wait for sync or restore from Backups.')}</Note>
        ) : null}

        <FinanceSection
          title={tx('Listelerim', 'My lists')}
          icon="list-outline"
          actions={<SmallButton label={tx('Yeni liste', 'New list')} icon="add" onPress={() => setNameDialog({ list: null })} disabled={!canEdit} />}
        >
          {store.hydrated && lists.length === 0 ? (
            <View style={styles.empty}>
              <FText style={styles.emptyTitle}>{tx('Henüz listen yok', 'No lists yet')}</FText>
              <FText style={fStyles.emptyText}>{tx('Market, pazar ya da ev için ayrı listeler tut; ürünleri “2 kg domates” gibi yaz, bitince listeyi kopyalayıp WhatsApp’tan gönder.', 'Keep separate lists; type items like “2 kg tomatoes”, then copy and send the list.')}</FText>
              <ChipRow>
                {PRESET_NAMES.map((name) => <Chip key={name} label={`+ ${name}`} onPress={() => createList(name)} disabled={!canEdit} />)}
              </ChipRow>
            </View>
          ) : (
            <ChipRow>
              {lists.map((list) => {
                const count = countPending(list);
                return <Chip key={list.id} label={count ? `${list.name} · ${count}` : list.name} active={list.id === active?.id} onPress={() => setActiveId(list.id)} />;
              })}
            </ChipRow>
          )}
        </FinanceSection>

        {active ? (
          <FinanceSection title={active.name} icon="checkbox-outline">
            <View style={fStyles.buttonRow}>
              <AppButton title={tx('Panoya kopyala', 'Copy')} size="sm" onPress={() => void shareList(active, 'copy')} style={fStyles.buttonFlex} leftIcon={<Ionicons name="copy-outline" size={18} color={uiColors.textPrimary} />} />
              <AppButton title={tx('Paylaş', 'Share')} size="sm" variant="secondary" onPress={() => void shareList(active, 'share')} style={fStyles.buttonFlex} leftIcon={<Ionicons name="share-social-outline" size={18} color={uiColors.textPrimary} />} />
            </View>
            <View style={styles.addRow}>
              <AppInput
                value={draft}
                onChangeText={setDraft}
                placeholder={tx('Örn: 2 kg domates', 'Ex: 2 kg tomatoes')}
                onSubmitEditing={submitDraft}
                returnKeyType="done"
                submitBehavior="submit"
                editable={canEdit}
                maxLength={300}
                accessibilityLabel={tx(`${active.name} listesine ürün ekle`, `Add item to ${active.name}`)}
                style={styles.addInput}
              />
              <Pressable
                onPress={submitDraft}
                disabled={!canEdit || !draft.trim()}
                style={({ pressed }) => [styles.addButton, pressed ? fStyles.pressed : null, !canEdit || !draft.trim() ? fStyles.disabled : null]}
                accessibilityRole="button"
                accessibilityLabel={tx('Ekle', 'Add')}
                hitSlop={4}
              >
                <Ionicons name="add" size={24} color={uiColors.onPrimary} />
              </Pressable>
            </View>
            <FText style={fStyles.mutedText}>{tx('Miktarı başa ya da sona yazabilirsin (“1,5 lt süt”, “limon 3”). Not için parantez: “ekmek (tam buğday)”.', 'Amount first or last (“1.5 lt milk”, “lemon 3”). Notes in brackets: “bread (whole wheat)”.')}</FText>

            {pending.length === 0 ? (
              <FText style={fStyles.emptyText}>{active.items.length ? tx('Hepsi alındı.', 'All done.') : tx('Liste boş. Yukarıdan ürün ekle.', 'The list is empty. Add items above.')}</FText>
            ) : (
              groups.map((group) => (
                <View key={group.group} style={styles.group}>
                  <FText style={styles.groupTitle}>{shoppingGroupLabel(group.group, english)}</FText>
                  {group.items.map((item) => (
                    <ItemRow
                      key={item.id}
                      item={item}
                      tx={tx}
                      disabled={!canEdit}
                      onToggle={() => toggleItem(active.id, item.id)}
                      onEdit={() => setItemDialog(item)}
                      onDelete={() => removeItems(active.id, new Set([item.id]), tx(`${item.name} silindi.`, `${item.name} deleted.`))}
                    />
                  ))}
                </View>
              ))
            )}

            {done.length ? (
              <View style={[styles.group, styles.doneGroup]}>
                <View style={styles.doneHead}>
                  <FText style={styles.groupTitle}>{tx(`Alındı (${done.length})`, `Done (${done.length})`)}</FText>
                  <SmallButton
                    label={tx('İşaretlileri temizle', 'Clear checked')}
                    icon="trash-outline"
                    disabled={!canEdit}
                    onPress={() => removeItems(active.id, new Set(done.map((item) => item.id)), tx(`${done.length} işaretli ürün temizlendi.`, `${done.length} checked items cleared.`))}
                  />
                </View>
                {done.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    tx={tx}
                    disabled={!canEdit}
                    onToggle={() => toggleItem(active.id, item.id)}
                    onEdit={() => setItemDialog(item)}
                    onDelete={() => removeItems(active.id, new Set([item.id]), tx(`${item.name} silindi.`, `${item.name} deleted.`))}
                  />
                ))}
              </View>
            ) : null}

            <View style={styles.listActions}>
              <SmallButton label={tx('Yeniden adlandır', 'Rename')} icon="create-outline" onPress={() => setNameDialog({ list: active })} disabled={!canEdit} />
              <SmallButton label={tx('Listeyi sil', 'Delete list')} icon="trash-outline" danger onPress={() => confirmDeleteList(active)} disabled={!canEdit} />
            </View>
          </FinanceSection>
        ) : null}

        <FText style={fStyles.disclaimer}>{tx('Listeler yalnızca senin hesabında saklanır; paylaşmak için “Panoya kopyala” ya da “Paylaş”ı kullan.', 'Lists are stored only in your account; use Copy or Share to send them.')}</FText>
      </ScrollView>

      {nameDialog ? (
        <ListNameModal
          initial={nameDialog.list}
          tx={tx}
          onClose={() => setNameDialog(null)}
          onSave={(name) => {
            if (nameDialog.list) {
              const id = nameDialog.list.id;
              updateList(id, (list) => ({ ...list, name, updatedAt: Date.now() }));
              showSnackbar({ message: tx('Liste adı güncellendi.', 'List renamed.'), tone: 'success' });
            } else {
              const list = createList(name);
              if (list) showSnackbar({ message: tx(`“${list.name}” listesi oluşturuldu.`, `List “${list.name}” created.`), tone: 'success' });
            }
            setNameDialog(null);
          }}
        />
      ) : null}

      {itemDialog && active ? (
        <ItemModal
          item={itemDialog}
          tx={tx}
          english={english}
          onClose={() => setItemDialog(null)}
          onSave={(item) => {
            updateList(active.id, (list) => ({ ...list, items: list.items.map((entry) => (entry.id === item.id ? item : entry)), updatedAt: Date.now() }));
            setItemDialog(null);
            showSnackbar({ message: tx('Ürün güncellendi.', 'Item updated.'), tone: 'success' });
          }}
        />
      ) : null}
    </AppScreen>
  );
}

function ItemRow({ item, tx, disabled, onToggle, onEdit, onDelete }: { item: ShoppingItem; tx: Tx; disabled: boolean; onToggle: () => void; onEdit: () => void; onDelete: () => void }) {
  const amount = formatAmount(item);
  return (
    <View style={styles.item}>
      <Pressable
        onPress={onToggle}
        disabled={disabled}
        style={({ pressed }) => [styles.itemMain, pressed ? fStyles.pressed : null]}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: item.checked, disabled }}
        accessibilityLabel={`${amount ? `${amount} ` : ''}${item.name}`}
      >
        <Ionicons name={item.checked ? 'checkbox' : 'square-outline'} size={22} color={item.checked ? homeColors.success : homeColors.textSecondary} />
        <View style={styles.itemTextBox}>
          <FText style={[styles.itemText, item.checked ? styles.itemTextDone : null]}>
            {amount ? <FText style={styles.itemAmount}>{amount} </FText> : null}
            {item.name}
          </FText>
          {item.note ? <FText style={fStyles.mutedText}>{item.note}</FText> : null}
        </View>
      </Pressable>
      <SmallButton icon="create-outline" onPress={onEdit} disabled={disabled} accessibilityLabel={tx(`${item.name} düzenle`, `Edit ${item.name}`)} />
      <SmallButton icon="trash-outline" danger onPress={onDelete} disabled={disabled} accessibilityLabel={tx(`${item.name} sil`, `Delete ${item.name}`)} />
    </View>
  );
}

function ModalShell({ title, children }: { title: string; children: React.ReactNode }) {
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

function ListNameModal({ initial, tx, onClose, onSave }: { initial: ShoppingList | null; tx: Tx; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(initial?.name || '');
  const [submitted, setSubmitted] = useState(false);
  const error = !name.trim() ? tx('Liste adı gerekli.', 'A name is required.') : undefined;
  const submit = () => {
    setSubmitted(true);
    if (error) return;
    onSave(name.trim().slice(0, MAX_LIST_NAME_LENGTH));
  };
  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <ModalShell title={initial ? tx('Listeyi yeniden adlandır', 'Rename list') : tx('Yeni liste', 'New list')}>
        <Field label={tx('Liste adı', 'List name')} error={submitted ? error : undefined} value={name} onChangeText={setName} maxLength={MAX_LIST_NAME_LENGTH} placeholder={tx('Örn: Market, Pazar, Ev', 'Ex: Groceries')} autoFocus onSubmitEditing={submit} returnKeyType="done" />
        {!initial ? (
          <ChipRow>
            {PRESET_NAMES.map((preset) => <Chip key={preset} label={preset} active={name === preset} onPress={() => setName(preset)} />)}
          </ChipRow>
        ) : null}
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
          <AppButton title={initial ? tx('Kaydet', 'Save') : tx('Oluştur', 'Create')} onPress={submit} style={fStyles.buttonFlex} />
        </View>
      </ModalShell>
    </Modal>
  );
}

function ItemModal({ item, tx, english, onClose, onSave }: { item: ShoppingItem; tx: Tx; english: boolean; onClose: () => void; onSave: (item: ShoppingItem) => void }) {
  const [name, setName] = useState(item.name);
  const [quantity, setQuantity] = useState(item.quantity !== undefined ? formatQuantity(item.quantity, item.unit).replace(/\./g, '') : '');
  const [unit, setUnit] = useState(item.unit || '');
  const [note, setNote] = useState(item.note || '');
  const [group, setGroup] = useState<string>(isShoppingGroupId(item.group) ? item.group : 'auto');
  const [submitted, setSubmitted] = useState(false);
  const quantityValue = quantity.trim() ? parseQuantity(quantity) : null;
  const nameError = !name.trim() ? tx('Ürün adı gerekli.', 'A name is required.') : undefined;
  const quantityError = quantity.trim() && (quantityValue === null || quantityValue <= 0 || quantityValue > 100000) ? tx('Geçerli bir miktar gir (örn. 2, 1,5 ya da 1/2).', 'Enter a valid amount (e.g. 2, 1.5 or 1/2).') : undefined;

  const submit = () => {
    setSubmitted(true);
    if (nameError || quantityError) return;
    const next: ShoppingItem = { ...item, name: name.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH) };
    if (quantityValue !== null) next.quantity = quantityValue;
    else delete next.quantity;
    if (next.quantityMax !== undefined && (next.quantity === undefined || next.quantityMax <= next.quantity || next.quantity !== item.quantity)) delete next.quantityMax;
    const cleanUnit = normalizeUnit(unit);
    if (cleanUnit && next.quantity !== undefined) next.unit = cleanUnit;
    else delete next.unit;
    const cleanNote = note.trim().slice(0, MAX_NOTE_LENGTH);
    if (cleanNote) next.note = cleanNote;
    else delete next.note;
    if (isShoppingGroupId(group)) next.group = group;
    else delete next.group;
    onSave(next);
  };

  return (
    <Modal visible animationType="fade" transparent onRequestClose={onClose}>
      <ModalShell title={tx('Ürünü düzenle', 'Edit item')}>
        <Field label={tx('Ürün', 'Item')} error={submitted ? nameError : undefined} value={name} onChangeText={setName} maxLength={MAX_NAME_LENGTH} />
        <View style={fStyles.twoCol}>
          <View style={fStyles.colFlex}>
            <Field label={tx('Miktar', 'Amount')} error={quantityError} value={quantity} onChangeText={setQuantity} keyboardType="numbers-and-punctuation" maxLength={12} placeholder={tx('Örn: 2', 'Ex: 2')} />
          </View>
          <View style={fStyles.colFlex}>
            <Field label={tx('Birim', 'Unit')} value={unit} onChangeText={setUnit} maxLength={24} placeholder="kg, adet…" autoCapitalize="none" />
          </View>
        </View>
        <ChipRow>
          {QUICK_UNITS.map((option) => <Chip key={option} label={option} active={normalizeUnit(unit) === option} onPress={() => setUnit(normalizeUnit(unit) === option ? '' : option)} />)}
        </ChipRow>
        <Field label={tx('Not (opsiyonel)', 'Note (optional)')} value={note} onChangeText={setNote} maxLength={MAX_NOTE_LENGTH} placeholder={tx('Örn: tam buğday', 'Ex: whole wheat')} />
        <View style={fStyles.field}>
          <FText style={fStyles.fieldLabel}>{tx('Reyon', 'Aisle')}</FText>
          <ChipRow>
            <Chip label={`${tx('Otomatik', 'Auto')} (${shoppingGroupLabel(detectShoppingGroup(name || item.name), english)})`} active={group === 'auto'} onPress={() => setGroup('auto')} />
            {SHOPPING_GROUPS.map((option) => <Chip key={option.id} label={english ? option.labelEn : option.label} active={group === option.id} onPress={() => setGroup(option.id)} />)}
          </ChipRow>
        </View>
        <View style={fStyles.buttonRow}>
          <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
          <AppButton title={tx('Kaydet', 'Save')} onPress={submit} style={fStyles.buttonFlex} />
        </View>
      </ModalShell>
    </Modal>
  );
}

const styles = StyleSheet.create({
  empty: { gap: 10 },
  emptyTitle: { color: homeColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  addInput: { flex: 1, minWidth: 0 },
  addButton: { width: 46, height: 46, borderRadius: uiRadius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: uiColors.primary },
  group: { gap: 6 },
  groupTitle: { color: homeColors.textMuted, fontSize: 11, fontFamily: uiFonts.extrabold, letterSpacing: 0.6, textTransform: 'uppercase' },
  doneGroup: { paddingTop: 10, borderTopWidth: 1, borderTopColor: homeColors.border },
  doneHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4, paddingLeft: 10, paddingRight: 4, borderRadius: uiRadius.md, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  itemMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  itemTextBox: { flex: 1, minWidth: 0, gap: 2 },
  itemText: { color: homeColors.textPrimary, fontSize: 15, lineHeight: 20 },
  itemTextDone: { color: homeColors.textMuted, textDecorationLine: 'line-through' },
  itemAmount: { fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  listActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 4 },
  modalOverlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: homeColors.backdrop },
  modalCard: { maxHeight: '90%', borderRadius: uiRadius.xl, backgroundColor: homeColors.surface, borderWidth: 1, borderColor: homeColors.border },
  modalContent: { gap: 12, padding: 18 },
  modalTitle: { color: homeColors.textPrimary, fontSize: 20, fontFamily: uiFonts.bold, textAlign: 'center' },
});
