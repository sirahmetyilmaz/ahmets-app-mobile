import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { formatIsoDateTr, formatMonthIndexTr, type DebtCard, type DebtExpense } from '@/components/screens/finance/financeMath';
import { Chip, ChipRow, Field, FText, fStyles, Note } from '@/components/screens/finance/FinanceUi';
import {
  buildImportRows,
  categoryName,
  detectDelimiter,
  guessMapping,
  guessNegativeIsExpense,
  importRowsToExpenses,
  parseCsv,
  todayIsoLocal,
  type CsvDelimiter,
  type ImportMapping,
  type MoneyCategory,
} from '@/components/screens/money/moneyCore';
import { FormModal } from '@/components/screens/money/MoneyUi';
import { homeColors } from '@/components/screens/home/homeTheme';
import { AppButton } from '@/components/ui/AppButton';
import { uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { formatTry } from '@/utils/numberFormat';

const SHOWN_ROWS = 80;

/** Statement import (pasted CSV text) into one card. Nothing is written until "İçe aktar". Same rules as the web app. */
export function CsvImportModal({ card, categories, currentMonthIndex, onClose, onImport }: {
  card: DebtCard;
  categories: MoneyCategory[];
  currentMonthIndex: number;
  onClose: () => void;
  onImport: (expenses: DebtExpense[]) => void;
}) {
  const { tx } = useLanguage();
  const [text, setText] = useState('');
  const [delimiter, setDelimiter] = useState<CsvDelimiter | null>(null);
  const [mappingOverride, setMappingOverride] = useState<ImportMapping | null>(null);
  const [negativeOverride, setNegativeOverride] = useState<boolean | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [excluded, setExcluded] = useState<Set<number>>(() => new Set());

  const activeDelimiter = delimiter ?? detectDelimiter(text);
  const rows = useMemo(() => (text.trim() ? parseCsv(text, activeDelimiter) : []), [text, activeDelimiter]);
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const guessed = useMemo(() => guessMapping(rows), [rows]);
  const mapping = mappingOverride && Math.max(mappingOverride.date, mappingOverride.amount, mappingOverride.description) < width ? mappingOverride : guessed;
  const negativeIsExpense = negativeOverride ?? guessNegativeIsExpense(rows, mapping);
  const result = useMemo(
    () => buildImportRows(rows, mapping, { negativeIsExpense, statementDay: card.statementDay, existing: card.expenses, categories, targetMonthIndex: target }),
    [rows, mapping, negativeIsExpense, card.statementDay, card.expenses, categories, target],
  );
  const selected = result.filter((row) => row.status === 'ok' && !excluded.has(row.rowIndex));
  const total = selected.reduce((sum, row) => sum + row.amount, 0);
  const count = (status: string) => result.filter((row) => row.status === status).length;
  const statusLabel = (status: string) =>
    status === 'ok' ? tx('Eklenecek', 'Will be added') : status === 'duplicate' ? tx('Zaten var', 'Already there') : status === 'credit' ? tx('İade / alacak', 'Refund / credit') : tx('Okunamadı', 'Unreadable');

  const resetChoices = () => {
    setMappingOverride(null);
    setNegativeOverride(null);
    setExcluded(new Set());
  };
  const columnLabel = (index: number) => {
    const head = mapping.hasHeader ? rows[0]?.[index] : '';
    return `${index + 1}${head ? ` · ${head.slice(0, 14)}` : ''}`;
  };
  const columnPicker = (label: string, field: 'date' | 'description' | 'amount') => (
    <View style={fStyles.field}>
      <FText style={fStyles.fieldLabel}>{label}</FText>
      <ChipRow>
        {Array.from({ length: width }, (_, index) => (
          <Chip key={index} label={columnLabel(index)} active={mapping[field] === index} onPress={() => setMappingOverride({ ...mapping, [field]: index })} />
        ))}
      </ChipRow>
    </View>
  );
  const months = Array.from({ length: 6 }, (_, index) => currentMonthIndex - 3 + index);

  const submit = () => {
    if (!selected.length) return;
    onImport(importRowsToExpenses(selected, target, todayIsoLocal()) as DebtExpense[]);
  };

  return (
    <FormModal title={tx(`Ekstreden içe aktar · ${card.name}`, `Import statement · ${card.name}`)} onClose={onClose}>
      <FText style={fStyles.mutedText}>
        {tx('Bankanın ekstre CSV satırlarını yapıştır (tarih gg.aa.yyyy, açıklama, tutar 1.234,56). Aynı tarih + tutar + açıklamalı harcamalar tekrar eklenmez.', 'Paste the CSV lines of your statement (date, description, amount). Same date + amount + description is skipped as a duplicate.')}
      </FText>
      <Field
        label={tx('Ekstre metni', 'Statement text')}
        value={text}
        onChangeText={(value) => {
          setText(value);
          resetChoices();
        }}
        multiline
        autoCorrect={false}
        autoCapitalize="none"
        placeholder={'Tarih;Açıklama;Tutar\n03.11.2026;MIGROS;1.234,56'}
        style={localStyles.textArea}
      />
      {rows.length ? (
        <>
          <View style={fStyles.field}>
            <FText style={fStyles.fieldLabel}>{tx('Ayraç', 'Delimiter')}</FText>
            <ChipRow>
              {([';', ',', '\t'] as CsvDelimiter[]).map((value) => (
                <Chip key={value} label={value === '\t' ? 'Tab' : value} active={activeDelimiter === value} onPress={() => { setDelimiter(value); resetChoices(); }} />
              ))}
            </ChipRow>
          </View>
          {columnPicker(tx('Tarih sütunu', 'Date column'), 'date')}
          {columnPicker(tx('Açıklama sütunu', 'Description column'), 'description')}
          {columnPicker(tx('Tutar sütunu', 'Amount column'), 'amount')}
          <ChipRow>
            <Chip label={tx('İlk satır başlık', 'First row is header')} active={mapping.hasHeader} onPress={() => setMappingOverride({ ...mapping, hasHeader: !mapping.hasHeader })} />
            <Chip label={tx('Eksi (−) tutarlar harcama', 'Negative = expense')} active={negativeIsExpense} onPress={() => setNegativeOverride(!negativeIsExpense)} />
          </ChipRow>
          <View style={fStyles.field}>
            <FText style={fStyles.fieldLabel}>{tx('Hangi ekstreye?', 'Which statement?')}</FText>
            <ChipRow>
              <Chip label={tx('Tarihe göre', 'By date')} active={target === null} onPress={() => setTarget(null)} />
              {months.map((month) => <Chip key={month} label={formatMonthIndexTr(month)} active={target === month} onPress={() => setTarget(month)} />)}
            </ChipRow>
          </View>
          <View style={localStyles.preview}>
            <FText style={fStyles.fieldLabel}>{tx('İlk satırlar', 'First rows')}</FText>
            {rows.slice(0, 3).map((row, index) => (
              <FText key={index} style={fStyles.mutedText} numberOfLines={2}>{row.join(' | ')}</FText>
            ))}
          </View>
          <Note tone={selected.length ? 'info' : 'warn'}>
            {tx(`${selected.length} harcama (${formatTry(total)}) eklenecek`, `${selected.length} expenses (${formatTry(total)}) will be added`)}
            {count('duplicate') ? tx(` · ${count('duplicate')} zaten var`, ` · ${count('duplicate')} duplicates`) : ''}
            {count('credit') ? tx(` · ${count('credit')} iade/alacak atlandı`, ` · ${count('credit')} credits skipped`) : ''}
            {count('invalid') ? tx(` · ${count('invalid')} satır okunamadı`, ` · ${count('invalid')} unreadable`) : ''}
          </Note>
          {result.slice(0, SHOWN_ROWS).map((row) => {
            const ok = row.status === 'ok';
            const included = ok && !excluded.has(row.rowIndex);
            return (
              <View key={row.rowIndex} style={[localStyles.row, ok ? null : localStyles.rowMuted]}>
                <View style={localStyles.rowMain}>
                  <FText style={localStyles.rowTitle} numberOfLines={2}>{row.title}</FText>
                  <FText style={fStyles.mutedText}>
                    {row.date ? formatIsoDateTr(row.date) : '—'}
                    {row.monthIndex !== null ? ` · ${formatMonthIndexTr(row.monthIndex)}` : ''}
                    {row.categoryId ? ` · ${categoryName(categories, row.categoryId)}` : ''}
                  </FText>
                  <ChipRow>
                    {ok ? (
                      <Chip
                        label={included ? tx('Eklenecek ✓', 'Included ✓') : tx('Atlanacak', 'Skipped')}
                        active={included}
                        onPress={() =>
                          setExcluded((current) => {
                            const next = new Set(current);
                            if (next.has(row.rowIndex)) next.delete(row.rowIndex);
                            else next.add(row.rowIndex);
                            return next;
                          })
                        }
                      />
                    ) : <Chip label={statusLabel(row.status)} tone="warn" />}
                  </ChipRow>
                </View>
                <FText style={localStyles.rowAmount}>{formatTry(row.amount)}</FText>
              </View>
            );
          })}
          {result.length > SHOWN_ROWS ? <FText style={fStyles.mutedText}>{tx(`İlk ${SHOWN_ROWS} satır gösteriliyor; hepsi içe aktarılır.`, `Showing the first ${SHOWN_ROWS} rows; all are imported.`)}</FText> : null}
        </>
      ) : null}
      <View style={fStyles.buttonRow}>
        <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onClose} style={fStyles.buttonFlex} />
        <AppButton title={selected.length ? tx(`${selected.length} harcamayı ekle`, `Add ${selected.length}`) : tx('İçe aktar', 'Import')} onPress={submit} disabled={!selected.length} style={fStyles.buttonFlex} />
      </View>
    </FormModal>
  );
}

const localStyles = StyleSheet.create({
  textArea: { minHeight: 110, textAlignVertical: 'top', fontSize: 13 },
  preview: { gap: 4, padding: 10, borderRadius: uiRadius.md, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 10, borderRadius: uiRadius.lg, backgroundColor: homeColors.row, borderWidth: 1, borderColor: homeColors.rowBorder },
  rowMuted: { opacity: 0.6 },
  rowMain: { flex: 1, gap: 4, minWidth: 0 },
  rowTitle: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.semibold },
  rowAmount: { color: homeColors.textPrimary, fontSize: 14, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
});
