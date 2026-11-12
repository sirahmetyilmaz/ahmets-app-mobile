import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { createId } from '@/components/screens/finance/financeMath';
import { Chip, ChipRow, Disclosure, Field, FinanceSection, FText, fStyles, Kpi, KpiRow, Note, SmallButton } from '@/components/screens/finance/FinanceUi';
import {
  calcAgno,
  DEFAULT_GRADE_BANDS,
  getBands,
  normalizeBands,
  parseGradeNumber,
  resolveCourseGrade,
  type AgnoCourse,
  type AgnoSemester,
  type AgnoState,
  type GradeBand,
} from '@/components/screens/finance/gradeMath';
import { homeColors } from '@/components/screens/home/homeTheme';
import { AppButton } from '@/components/ui/AppButton';
import { AppInput } from '@/components/ui/AppInput';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { formatNumberTr } from '@/utils/numberFormat';

type Update = (producer: (state: AgnoState) => AgnoState) => void;

const formatGpa = (value: number | null) => (value === null ? '--' : formatNumberTr(value, 2));

export function AgnoSection({ state, update, hydrated }: { state: AgnoState; update: Update; hydrated: boolean }) {
  const { tx } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const agno = calcAgno(state);
  const creditLabel = state.creditType === 'akts' ? 'AKTS' : tx('Kredi', 'Credit');
  const [newSemesterName, setNewSemesterName] = useState('');

  const addSemester = () => {
    const name = newSemesterName.trim().slice(0, 80) || tx(`${state.semesters.length + 1}. Dönem`, `Semester ${state.semesters.length + 1}`);
    update((current) => ({ ...current, semesters: [...current.semesters, { id: createId('sem'), name, courses: [] }] }));
    setNewSemesterName('');
  };

  const updateSemester = (semesterId: string, producer: (semester: AgnoSemester) => AgnoSemester) =>
    update((current) => ({ ...current, semesters: current.semesters.map((semester) => (semester.id === semesterId ? producer(semester) : semester)) }));

  const deleteSemester = (semester: AgnoSemester) => {
    const index = state.semesters.findIndex((item) => item.id === semester.id);
    update((current) => ({ ...current, semesters: current.semesters.filter((item) => item.id !== semester.id) }));
    showSnackbar({
      message: tx(`“${semester.name}” silindi.`, `“${semester.name}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () =>
          update((current) => {
            if (current.semesters.some((item) => item.id === semester.id)) return current;
            const semesters = [...current.semesters];
            semesters.splice(Math.min(Math.max(index, 0), semesters.length), 0, semester);
            return { ...current, semesters };
          }),
      },
    });
  };

  return (
    <>
      <KpiRow>
        <Kpi label={tx('Genel AGNO', 'Cumulative GPA')} value={formatGpa(agno.cumulative.gpa)} sub={tx(`${formatNumberTr(state.scale)} üzerinden`, `out of ${formatNumberTr(state.scale)}`)} tone="accent" />
        <Kpi label={tx(`Toplam ${creditLabel}`, `Total ${creditLabel}`)} value={formatNumberTr(agno.cumulative.credits)} sub={tx(`${agno.cumulative.counted} ders`, `${agno.cumulative.counted} courses`)} />
      </KpiRow>
      {agno.cumulative.skipped ? (
        <Note tone="warn">{tx(`${agno.cumulative.skipped} dersin notu veya kredisi geçersiz; hesaba katılmadı.`, `${agno.cumulative.skipped} course(s) have an invalid grade or credit and were skipped.`)}</Note>
      ) : null}

      <FinanceSection
        title={tx('Dönemler', 'Semesters')}
        icon="school-outline"
        actions={
          <ChipRow>
            <Chip label={tx('Kredi', 'Credit')} active={state.creditType !== 'akts'} onPress={() => update((current) => ({ ...current, creditType: 'kredi' }))} disabled={!hydrated} />
            <Chip label="AKTS" active={state.creditType === 'akts'} onPress={() => update((current) => ({ ...current, creditType: 'akts' }))} disabled={!hydrated} />
          </ChipRow>
        }
      >
        <View style={localStyles.inlineRow}>
          <AppInput
            style={localStyles.flexInput}
            value={newSemesterName}
            maxLength={80}
            onChangeText={setNewSemesterName}
            placeholder={tx(`Örn: ${state.semesters.length + 1}. Dönem`, `Ex: Semester ${state.semesters.length + 1}`)}
            accessibilityLabel={tx('Yeni dönem adı', 'New semester name')}
            onSubmitEditing={addSemester}
            returnKeyType="done"
          />
          <AppButton title={tx('+ Dönem', '+ Semester')} onPress={addSemester} disabled={!hydrated} size="sm" />
        </View>
        {state.semesters.length === 0 ? (
          <FText style={fStyles.emptyText}>
            {tx('Bir dönem ekle, derslerini kredi/AKTS ve harf ya da sayısal notla gir. Sayısal notlar harf aralıklarına göre çevrilir.', 'Add a semester and enter courses with credits and a letter or numeric grade. Numeric grades are converted with the letter bands.')}
          </FText>
        ) : null}
        <Disclosure title={tx('Harf notu aralıkları ve katsayılar', 'Letter bands and points')}>
          <BandEditor state={state} update={update} />
        </Disclosure>
      </FinanceSection>

      {state.semesters.map((semester) => (
        <SemesterCard
          key={semester.id}
          semester={semester}
          bands={agno.bands}
          gpa={agno.semesters.find((item) => item.id === semester.id)?.result.gpa ?? null}
          creditLabel={creditLabel}
          onChange={(producer) => updateSemester(semester.id, producer)}
          onDelete={() => deleteSemester(semester)}
        />
      ))}
    </>
  );
}

function SemesterCard({
  semester,
  bands,
  gpa,
  creditLabel,
  onChange,
  onDelete,
}: {
  semester: AgnoSemester;
  bands: GradeBand[];
  gpa: number | null;
  creditLabel: string;
  onChange: (producer: (semester: AgnoSemester) => AgnoSemester) => void;
  onDelete: () => void;
}) {
  const { tx } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const [editing, setEditing] = useState<AgnoCourse | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(semester.name);

  const saveCourse = (course: AgnoCourse) => {
    onChange((current) => {
      const exists = current.courses.some((item) => item.id === course.id);
      return { ...current, courses: exists ? current.courses.map((item) => (item.id === course.id ? course : item)) : [...current.courses, course] };
    });
    setEditing(null);
  };

  const deleteCourse = (course: AgnoCourse) => {
    const index = semester.courses.findIndex((item) => item.id === course.id);
    onChange((current) => ({ ...current, courses: current.courses.filter((item) => item.id !== course.id) }));
    showSnackbar({
      message: tx(`“${course.name}” silindi.`, `“${course.name}” deleted.`),
      action: {
        label: tx('Geri al', 'Undo'),
        onAction: () =>
          onChange((current) => {
            if (current.courses.some((item) => item.id === course.id)) return current;
            const courses = [...current.courses];
            courses.splice(Math.min(Math.max(index, 0), courses.length), 0, course);
            return { ...current, courses };
          }),
      },
    });
  };

  return (
    <FinanceSection
      title={semester.name}
      icon="book-outline"
      actions={
        <>
          <Chip tone="ok" label={tx(`Ort. ${formatGpa(gpa)}`, `GPA ${formatGpa(gpa)}`)} />
          <SmallButton icon="create-outline" onPress={() => { setNameDraft(semester.name); setRenaming((value) => !value); }} accessibilityLabel={tx('Dönem adını değiştir', 'Rename semester')} />
          <SmallButton icon="trash-outline" danger onPress={onDelete} accessibilityLabel={tx(`${semester.name} dönemini sil`, `Delete ${semester.name}`)} />
        </>
      }
    >
      {renaming ? (
        <View style={localStyles.inlineRow}>
          <AppInput style={localStyles.flexInput} value={nameDraft} maxLength={80} onChangeText={setNameDraft} accessibilityLabel={tx('Dönem adı', 'Semester name')} autoFocus />
          <AppButton
            title={tx('Kaydet', 'Save')}
            size="sm"
            onPress={() => {
              const name = nameDraft.trim().slice(0, 80);
              if (name) onChange((current) => ({ ...current, name }));
              setRenaming(false);
            }}
          />
        </View>
      ) : null}
      {semester.courses.length === 0 ? <FText style={fStyles.emptyText}>{tx('Bu dönemde ders yok.', 'No courses in this semester.')}</FText> : null}
      <View style={localStyles.list}>
        {semester.courses.map((course) => {
          const resolved = resolveCourseGrade(course.grade, bands);
          const invalid = !resolved || !(course.credit > 0);
          return (
            <View key={course.id} style={[localStyles.courseRow, invalid ? localStyles.courseRowWarn : null]}>
              <View style={localStyles.courseMain}>
                <FText style={localStyles.courseName} numberOfLines={2}>{course.name}</FText>
                <FText style={fStyles.mutedText}>
                  {`${creditLabel} ${formatNumberTr(course.credit)} · ${tx('Not', 'Grade')} ${course.grade || '—'}${resolved ? ` → ${resolved.letter} (${formatNumberTr(resolved.point, 2)})` : tx(' · hesaba katılmadı', ' · skipped')}`}
                </FText>
              </View>
              <SmallButton icon="create-outline" onPress={() => setEditing(course)} accessibilityLabel={tx(`${course.name} düzenle`, `Edit ${course.name}`)} />
              <SmallButton icon="trash-outline" danger onPress={() => deleteCourse(course)} accessibilityLabel={tx(`${course.name} sil`, `Delete ${course.name}`)} />
            </View>
          );
        })}
      </View>
      <CourseForm key={editing ? editing.id : 'new'} initial={editing} creditLabel={creditLabel} bands={bands} onSave={saveCourse} onCancel={editing ? () => setEditing(null) : undefined} />
    </FinanceSection>
  );
}

function CourseForm({ initial, creditLabel, bands, onSave, onCancel }: { initial: AgnoCourse | null; creditLabel: string; bands: GradeBand[]; onSave: (course: AgnoCourse) => void; onCancel?: () => void }) {
  const { tx } = useLanguage();
  const [name, setName] = useState(initial?.name || '');
  const [credit, setCredit] = useState(initial ? formatNumberTr(initial.credit) : '');
  const [grade, setGrade] = useState(initial?.grade || '');
  const [submitted, setSubmitted] = useState(false);
  const creditValue = parseGradeNumber(credit);
  const creditError = !credit.trim() ? tx('Gerekli.', 'Required.') : !Number.isFinite(creditValue) || creditValue <= 0 || creditValue > 100 ? tx('0’dan büyük bir sayı girin.', 'Enter a number above 0.') : undefined;
  const resolved = resolveCourseGrade(grade, bands);
  const gradeError = !grade.trim() ? tx('Gerekli.', 'Required.') : !resolved ? tx(`Harf (${bands.map((band) => band.letter).join(', ')}) veya 0–100 not girin.`, `Enter a letter (${bands.map((band) => band.letter).join(', ')}) or a 0–100 score.`) : undefined;
  const nameError = !name.trim() ? tx('Gerekli.', 'Required.') : undefined;

  const submit = () => {
    setSubmitted(true);
    if (creditError || gradeError || nameError) return;
    onSave({ ...(initial || {}), id: initial?.id || createId('course'), name: name.trim().slice(0, 80), credit: creditValue, grade: grade.trim().toUpperCase() === resolved?.letter ? resolved.letter : grade.trim() });
    if (!initial) {
      setName('');
      setCredit('');
      setGrade('');
      setSubmitted(false);
    }
  };

  return (
    <View style={fStyles.panel}>
      <FText style={fStyles.subtitle}>{initial ? tx('Dersi düzenle', 'Edit course') : tx('Ders ekle', 'Add course')}</FText>
      <Field label={tx('Ders adı', 'Course name')} error={submitted ? nameError : undefined} value={name} maxLength={80} onChangeText={setName} placeholder={tx('Örn: Matematik I', 'Ex: Calculus I')} />
      <View style={fStyles.twoCol}>
        <View style={fStyles.colFlex}>
          <Field label={creditLabel} error={submitted || credit ? creditError : undefined} value={credit} onChangeText={setCredit} keyboardType="decimal-pad" placeholder={tx('Örn: 4', 'Ex: 4')} />
        </View>
        <View style={fStyles.colFlex}>
          <Field
            label={tx('Not (harf/0–100)', 'Grade (letter/0–100)')}
            hint={resolved && resolved.fromScore !== null ? `${resolved.letter} (${formatNumberTr(resolved.point, 2)})` : undefined}
            error={submitted || grade ? gradeError : undefined}
            value={grade}
            maxLength={12}
            onChangeText={setGrade}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder={tx('Örn: BA / 87', 'Ex: BA / 87')}
          />
        </View>
      </View>
      <View style={fStyles.buttonRow}>
        <AppButton title={initial ? tx('Kaydet', 'Save') : tx('Ekle', 'Add')} onPress={submit} style={fStyles.buttonFlex} />
        {onCancel ? <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={onCancel} style={fStyles.buttonFlex} /> : null}
      </View>
    </View>
  );
}

type BandDraft = { letter: string; min: string; point: string };

const toDraft = (bands: GradeBand[]): BandDraft[] => bands.map((band) => ({ letter: band.letter, min: formatNumberTr(band.min), point: formatNumberTr(band.point, 2) }));

/** Editable letter-band table stored in '@OrtalamaApp:agno'.bands (shared with the web app). */
export function BandEditor({ state, update }: { state: AgnoState; update: Update }) {
  const { tx } = useLanguage();
  const bands = getBands(state);
  const [rows, setRows] = useState<BandDraft[]>(() => toDraft(bands));
  // When the stored bands change (first load, another device, reset) and the rows hold no unsaved
  // edits, show the new bands — so stale (default) rows can never be saved over custom bands.
  const bandsKey = JSON.stringify(bands);
  const [syncedBandsKey, setSyncedBandsKey] = useState(bandsKey);
  const [baseRows, setBaseRows] = useState<BandDraft[]>(rows);
  if (syncedBandsKey !== bandsKey) {
    const fresh = toDraft(bands);
    setSyncedBandsKey(bandsKey);
    setBaseRows(fresh);
    if (JSON.stringify(rows) === JSON.stringify(baseRows)) setRows(fresh);
  }
  const parsed =normalizeBands(rows.map((row) => ({ letter: row.letter, min: parseGradeNumber(row.min), point: parseGradeNumber(row.point) })), state.scale);
  const changed = JSON.stringify(parsed) !== JSON.stringify(bands);
  const updateRow = (index: number, field: keyof BandDraft, value: string) => setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, [field]: value } : row)));

  return (
    <View style={localStyles.list}>
      <View style={localStyles.bandHeader}>
        <FText style={[localStyles.bandHeaderText, localStyles.bandLetter]}>{tx('Harf', 'Letter')}</FText>
        <FText style={[localStyles.bandHeaderText, localStyles.bandCell]}>{tx('En düşük', 'Min')}</FText>
        <FText style={[localStyles.bandHeaderText, localStyles.bandCell]}>{tx('Katsayı', 'Points')}</FText>
        <View style={localStyles.bandDelete} />
      </View>
      {rows.map((row, index) => (
        <View key={index} style={localStyles.bandRow}>
          <AppInput style={[localStyles.bandInput, localStyles.bandLetter]} value={row.letter} maxLength={4} autoCapitalize="characters" autoCorrect={false} onChangeText={(text) => updateRow(index, 'letter', text)} accessibilityLabel={tx(`${index + 1}. harf`, `Letter ${index + 1}`)} />
          <AppInput style={[localStyles.bandInput, localStyles.bandCell]} value={row.min} keyboardType="decimal-pad" onChangeText={(text) => updateRow(index, 'min', text)} accessibilityLabel={tx(`${row.letter} en düşük not`, `${row.letter} minimum`)} />
          <AppInput style={[localStyles.bandInput, localStyles.bandCell]} value={row.point} keyboardType="decimal-pad" onChangeText={(text) => updateRow(index, 'point', text)} accessibilityLabel={tx(`${row.letter} katsayı`, `${row.letter} points`)} />
          <Pressable
            style={({ pressed }) => [localStyles.bandDelete, pressed ? fStyles.pressed : null, rows.length <= 2 ? fStyles.disabled : null]}
            onPress={() => setRows((current) => current.filter((_, rowIndex) => rowIndex !== index))}
            disabled={rows.length <= 2}
            accessibilityRole="button"
            accessibilityLabel={tx('Satırı sil', 'Delete row')}
            hitSlop={6}
          >
            <FText style={localStyles.bandDeleteText}>×</FText>
          </Pressable>
        </View>
      ))}
      {!parsed ? <Note tone="warn">{tx('Tablo geçersiz: harfler benzersiz, notlar 0–100 ve farklı olmalı, en düşük satır 0 olmalı.', 'Invalid table: letters must be unique, minimums 0–100 and distinct, the lowest row must be 0.')}</Note> : null}
      <View style={fStyles.buttonRow}>
        <SmallButton icon="add" label={tx('Satır', 'Row')} onPress={() => setRows((current) => [...current, { letter: '', min: '', point: '' }])} />
        <SmallButton icon="checkmark" label={tx('Aralıkları kaydet', 'Save bands')} disabled={!parsed || !changed} onPress={() => parsed && update((current) => ({ ...current, bands: parsed }))} />
        <SmallButton
          icon="refresh"
          label={tx('Varsayılana dön', 'Reset')}
          disabled={!state.bands}
          onPress={() => {
            setRows(toDraft(DEFAULT_GRADE_BANDS));
            update((current) => {
              const next = { ...current };
              delete next.bands;
              return next;
            });
          }}
        />
      </View>
      <FText style={fStyles.mutedText}>{tx('Varsayılan: AA 90 (4,0) · BA 85 (3,5) · BB 80 (3,0) · CB 75 (2,5) · CC 70 (2,0) · DC 65 (1,5) · DD 60 (1,0) · FD 50 (0,5) · FF 0.', 'Default: AA 90 (4.0) · BA 85 (3.5) · BB 80 (3.0) · CB 75 (2.5) · CC 70 (2.0) · DC 65 (1.5) · DD 60 (1.0) · FD 50 (0.5) · FF 0.')}</FText>
    </View>
  );
}

const localStyles = StyleSheet.create({
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flexInput: { flex: 1, fontSize: 15, paddingVertical: 10 },
  list: { gap: 8 },
  courseRow: {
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
  courseRowWarn: { borderColor: '#7A5A1A', backgroundColor: homeColors.warningSoft },
  courseMain: { flex: 1, gap: 2 },
  courseName: { color: homeColors.textPrimary, fontSize: 15, fontFamily: uiFonts.semibold },
  bandHeader: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  bandHeaderText: { color: homeColors.textMuted, fontSize: 11, fontFamily: uiFonts.extrabold, textTransform: 'uppercase' },
  bandRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  bandInput: { paddingVertical: 8, paddingHorizontal: 10, fontSize: 15, textAlign: 'center' },
  bandLetter: { width: 72 },
  bandCell: { flex: 1 },
  bandDelete: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 999 },
  bandDeleteText: { color: homeColors.danger, fontSize: 20, fontFamily: uiFonts.bold },
});
