import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { AgnoSection, BandEditor } from '@/components/screens/finance/AgnoSection';
import {
  Bullet,
  Chip,
  ChipRow,
  DataTable,
  Disclosure,
  Field,
  FinanceSection,
  FText,
  fStyles,
  Kpi,
  KpiRow,
  Note,
} from '@/components/screens/finance/FinanceUi';
import {
  buildRequirementTable,
  evaluateCourse,
  getBands,
  letterForScore,
  normalizeAgnoState,
  parseGradeNumber,
  requiredFinalForPass,
  validateCourseSettings,
  type CourseSettings,
  type Requirement,
} from '@/components/screens/finance/gradeMath';
import { usePersistentJson } from '@/components/screens/finance/useFinanceData';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { formatNumberTr } from '@/utils/numberFormat';
import { getStorageItem, setStorageItem } from '@/utils/storage';

// Synced raw strings (same keys and format as the web app).
const VIZE_YUZDE_KEY = '@OrtalamaApp:vizeYuzde';
const FINAL_YUZDE_KEY = '@OrtalamaApp:finalYuzde';
const PASSING_AVERAGE_KEY = '@OrtalamaApp:passingAverage';
const MIN_FINAL_GRADE_KEY = '@OrtalamaApp:minFinalGrade';
const AGNO_KEY = '@OrtalamaApp:agno';
const SETTING_KEYS = [VIZE_YUZDE_KEY, FINAL_YUZDE_KEY, PASSING_AVERAGE_KEY, MIN_FINAL_GRADE_KEY] as const;
type SettingKey = (typeof SETTING_KEYS)[number];
const SETTING_DEFAULTS: Record<SettingKey, string> = {
  [VIZE_YUZDE_KEY]: '40',
  [FINAL_YUZDE_KEY]: '60',
  [PASSING_AVERAGE_KEY]: '60',
  [MIN_FINAL_GRADE_KEY]: '50',
};

type Tx = (tr: string, en: string) => string;

const formatGrade = (value: number) => formatNumberTr(value, 2);

function describeRequirement(requirement: Requirement, tx: Tx): { value: string; note: string; tone?: 'good' | 'bad' } {
  if (requirement.status === 'noFinalWeight') return { value: '--', note: tx('Final ağırlığı 0; finalle değişmez.', 'Final weight is 0; the final does not matter.') };
  if (requirement.status === 'impossible') {
    return { value: tx('Mümkün değil', 'Not possible'), note: tx(`Finalden 100 alsan bile ortalama ${formatGrade(requirement.maxAverage)} olur.`, `Even 100 on the final gives ${formatGrade(requirement.maxAverage)}.`), tone: 'bad' };
  }
  if (requirement.status === 'already') {
    return requirement.onlyMinFinal
      ? { value: formatGrade(requirement.value as number), note: tx('Ortalama koşulu zaten sağlanıyor; yalnızca minimum final gerekli.', 'Average condition already met; only the minimum final is required.'), tone: 'good' }
      : { value: '0', note: tx('Final 0 yeter — zaten geçiyorsun.', 'A 0 on the final is enough — you already pass.'), tone: 'good' };
  }
  return {
    value: formatGrade(requirement.value as number),
    note: requirement.onlyMinFinal ? tx('Minimum final notu belirleyici.', 'The minimum final grade decides.') : tx('En az bu not (yukarı yuvarlandı).', 'At least this (rounded up).'),
  };
}

/**
 * Settings are typed inline (no modal) and saved only when valid, so invalid text never reaches the
 * synced keys. Writes are debounced and skipped when the stored value is already the same.
 */
function useCourseSettings() {
  const [texts, setTexts] = useState<Record<SettingKey, string>>({ ...SETTING_DEFAULTS });
  const [hydrated, setHydrated] = useState(false);
  const storedRef = useRef<Partial<Record<SettingKey, string | null>>>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only keys the user actually changed are ever written, and only after the stored values were read,
  // so defaults (or a failed read) never overwrite saved settings.
  const hydratedRef = useRef(false);
  const dirtyKeysRef = useRef<Set<SettingKey>>(new Set());

  const load = useCallback(async () => {
    // undefined = the read failed (keep what is shown); null = not stored (default).
    const loaded: Partial<Record<SettingKey, string | null>> = {};
    for (const key of SETTING_KEYS) {
      try {
        const value = await getStorageItem(key);
        storedRef.current[key] = value;
        loaded[key] = value;
      } catch {
        storedRef.current[key] = undefined;
      }
    }
    setTexts((current) => {
      const next = { ...current };
      SETTING_KEYS.forEach((key) => {
        // A pending (not yet saved) edit wins over a reload; it is written and synced right after.
        if (dirtyKeysRef.current.has(key)) return;
        const value = loaded[key];
        if (value === undefined) return;
        next[key] = value ?? SETTING_DEFAULTS[key];
      });
      return next;
    });
    hydratedRef.current = true;
    setHydrated(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useCloudDataReload(SETTING_KEYS, () => {
    void load();
  });

  const validation = validateCourseSettings({ midterm: texts[VIZE_YUZDE_KEY], final: texts[FINAL_YUZDE_KEY], passMark: texts[PASSING_AVERAGE_KEY], minFinal: texts[MIN_FINAL_GRADE_KEY] });
  const validRef = useRef(validation);
  validRef.current = validation;
  const textsRef = useRef(texts);
  textsRef.current = texts;

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!hydratedRef.current || dirtyKeysRef.current.size === 0) return;
    const current = textsRef.current;
    const valid = validRef.current;
    const isValid: Record<SettingKey, boolean> = {
      [VIZE_YUZDE_KEY]: valid.midtermPercent !== null,
      [FINAL_YUZDE_KEY]: valid.finalPercent !== null,
      [PASSING_AVERAGE_KEY]: valid.passMark !== null,
      [MIN_FINAL_GRADE_KEY]: valid.minFinal !== undefined,
    };
    SETTING_KEYS.forEach((key) => {
      if (!dirtyKeysRef.current.has(key)) return;
      const value = current[key].trim();
      // Invalid text stays dirty (never saved) until it is fixed.
      if (!isValid[key]) return;
      dirtyKeysRef.current.delete(key);
      if (storedRef.current[key] === value) return;
      storedRef.current[key] = value;
      void setStorageItem(key, value).catch(() => {
        storedRef.current[key] = undefined;
        dirtyKeysRef.current.add(key);
      });
    });
  }, []);

  useEffect(() => () => flush(), [flush]);

  const setText = (key: SettingKey, value: string) => {
    if (!hydrated) return;
    dirtyKeysRef.current.add(key);
    setTexts((current) => ({ ...current, [key]: value }));
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, 400);
  };

  return { texts, setText, validation, hydrated };
}

export default function OrtalamaHesaplamaScreen() {
  const { tx } = useLanguage();
  const [tab, setTab] = useState<'course' | 'agno'>('course');
  const agno = usePersistentJson(AGNO_KEY, normalizeAgnoState);

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={fStyles.scrollContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <AppHeader title={tx('Ortalama Hesaplama', 'Average Calculator')} icon="school-outline" />
        <ChipRow>
          <Chip label={tx('Ders ortalaması', 'Course average')} active={tab === 'course'} onPress={() => setTab('course')} />
          <Chip label={tx('AGNO (dönem/genel)', 'GPA (semester/total)')} active={tab === 'agno'} onPress={() => setTab('agno')} />
        </ChipRow>
        {tab === 'course' ? (
          <CourseCalculator agnoState={agno.value} updateAgno={agno.update} />
        ) : (
          <AgnoSection state={agno.value} update={agno.update} hydrated={agno.hydrated} />
        )}
      </ScrollView>
    </AppScreen>
  );
}

function CourseCalculator({ agnoState, updateAgno }: { agnoState: ReturnType<typeof normalizeAgnoState>; updateAgno: (producer: (state: ReturnType<typeof normalizeAgnoState>) => ReturnType<typeof normalizeAgnoState>) => void }) {
  const { tx } = useLanguage();
  const [vize, setVize] = useState('');
  const [final, setFinal] = useState('');
  const { texts, setText, validation, hydrated } = useCourseSettings();

  const settings: CourseSettings | null =
    validation.midtermPercent !== null && validation.finalPercent !== null && validation.passMark !== null && validation.minFinal !== undefined
      ? { midtermPercent: validation.midtermPercent, finalPercent: validation.finalPercent, passMark: validation.passMark, minFinal: validation.minFinal }
      : null;

  const gradeError = (text: string) => {
    if (!text.trim()) return undefined;
    const value = parseGradeNumber(text);
    return Number.isFinite(value) && value >= 0 && value <= 100 ? undefined : tx('Not 0–100 arasında olmalı.', 'Grade must be 0–100.');
  };
  const vizeError = gradeError(vize);
  const finalError = gradeError(final);
  const midterm = vize.trim() && !vizeError ? parseGradeNumber(vize) : null;
  const finalValue = final.trim() && !finalError ? parseGradeNumber(final) : null;
  const bands = getBands(agnoState);

  const evaluation = settings && midterm !== null && finalValue !== null ? evaluateCourse(midterm, finalValue, settings) : null;
  const requirement = settings && midterm !== null ? requiredFinalForPass(midterm, settings) : null;
  const requirementInfo = requirement ? describeRequirement(requirement, tx) : null;
  const table = settings && midterm !== null ? buildRequirementTable(midterm, settings, bands) : [];
  const letter = evaluation ? (evaluation.belowMinFinal ? bands[bands.length - 1] : letterForScore(evaluation.average, bands)) : null;
  const reasons = evaluation && !evaluation.passed
    ? [
        evaluation.belowAverage ? tx(`ortalama ${formatGrade(evaluation.average)}, geçme notu ${formatNumberTr(settings?.passMark ?? 0)} altında`, `average ${formatGrade(evaluation.average)} is below the pass mark ${formatNumberTr(settings?.passMark ?? 0)}`) : null,
        evaluation.belowMinFinal ? tx(`final notu minimum ${formatNumberTr(settings?.minFinal ?? 0)} altında`, `final grade is below the minimum ${formatNumberTr(settings?.minFinal ?? 0)}`) : null,
      ].filter(Boolean).join(tx(' ve ', ' and '))
    : '';

  return (
    <>
      <KpiRow>
        <Kpi label={tx('Ortalama', 'Average')} value={evaluation ? formatGrade(evaluation.average) : '--'} sub={letter ? tx(`Harf: ${letter.letter}`, `Letter: ${letter.letter}`) : tx('Vize ve finali gir', 'Enter both grades')} tone="accent" />
        <Kpi
          label={tx('Geçmek için final', 'Final needed')}
          value={requirementInfo ? requirementInfo.value : '--'}
          sub={requirementInfo ? requirementInfo.note : tx('Vize notunu gir', 'Enter the midterm')}
          tone={requirementInfo?.tone}
        />
      </KpiRow>

      <FinanceSection title={tx('Notlar', 'Grades')} icon="calculator-outline">
        <View style={fStyles.twoCol}>
          <View style={fStyles.colFlex}>
            <Field label={tx('Vize notu', 'Midterm')} hint="0–100" error={vizeError} keyboardType="decimal-pad" value={vize} onChangeText={setVize} placeholder={tx('Örn: 46', 'Ex: 46')} />
          </View>
          <View style={fStyles.colFlex}>
            <Field label={tx('Final notu', 'Final')} hint={tx('Boşsa gereken final', 'Empty = needed final')} error={finalError} keyboardType="decimal-pad" value={final} onChangeText={setFinal} placeholder={tx('Örn: 66', 'Ex: 66')} />
          </View>
        </View>
        {!settings ? <Note tone="warn">{tx('Ağırlık ve geçme ayarlarında hata var; düzeltene kadar hesaplanmaz ve kaydedilmez.', 'Weights or pass settings are invalid; nothing is calculated or saved until fixed.')}</Note> : null}
        {evaluation ? (
          <View style={[fStyles.verdict, evaluation.passed ? fStyles.verdictGood : fStyles.verdictBad]} accessibilityLiveRegion="polite">
            <FText style={[fStyles.verdictTitle, { color: evaluation.passed ? '#B8F5D0' : '#FFD5D8' }]}>
              {tx(`Ortalama ${formatGrade(evaluation.average)} — ${evaluation.passed ? 'GEÇTİNİZ' : 'KALDINIZ'}`, `Average ${formatGrade(evaluation.average)} — ${evaluation.passed ? 'PASSED' : 'FAILED'}`)}
            </FText>
            {!evaluation.passed ? <FText style={fStyles.verdictText}>{tx(`Neden: ${reasons}.`, `Reason: ${reasons}.`)}</FText> : null}
          </View>
        ) : null}
        {table.length ? (
          <DataTable
            caption={tx('Hangi not için finalden kaç almalıyım?', 'What do I need on the final?')}
            columns={[
              { title: tx('Hedef', 'Target'), width: 112, align: 'left' },
              { title: tx('Ortalama', 'Average'), width: 72 },
              { title: tx('Final', 'Final'), width: 104 },
              { title: tx('Not', 'Note'), width: 240, align: 'left' },
            ]}
            rows={table.map((row) => {
              const info = describeRequirement(row.requirement, tx);
              return [
                row.kind === 'pass' ? tx('Geçmek için', 'To pass') : row.kind === 'makeup' ? tx('Bütünleme', 'Make-up exam') : row.label,
                formatNumberTr(row.target),
                info.value,
                row.kind === 'makeup' ? tx('Bütünleme notu finalin yerine geçer.', 'The make-up grade replaces the final.') : info.note,
              ];
            })}
            highlight={[0]}
          />
        ) : null}
        <Disclosure title={tx('Nasıl hesaplanıyor?', 'How is it calculated?')}>
          <Bullet>{tx('Ortalama = vize × vize ağırlığı + final × final ağırlığı (ağırlıkların toplamı 100 olmak zorunda değil).', 'Average = midterm × midterm weight + final × final weight (weights need not sum to 100).')}</Bullet>
          <Bullet>{tx('Gereken final = (geçme notu − vize katkısı) ÷ final ağırlığı, iki ondalığa yukarı yuvarlanır.', 'Final needed = (pass mark − midterm part) ÷ final weight, rounded up to 2 decimals.')}</Bullet>
          <Bullet>{tx('Minimum final notu varsa tüm satırlarda en az o kadar gerekir.', 'If a minimum final is set, every row needs at least that.')}</Bullet>
        </Disclosure>
      </FinanceSection>

      <FinanceSection title={tx('Ağırlıklar ve geçme koşulu', 'Weights and pass rule')} icon="options-outline">
        <View style={fStyles.twoCol}>
          <View style={fStyles.colFlex}>
            <Field label={tx('Vize etkisi (%)', 'Midterm weight (%)')} error={validation.errors.midterm ? tx(validation.errors.midterm, 'Weight must be 0 or more.') : undefined} keyboardType="decimal-pad" value={texts[VIZE_YUZDE_KEY]} onChangeText={(text) => setText(VIZE_YUZDE_KEY, text)} editable={hydrated} placeholder="40" />
          </View>
          <View style={fStyles.colFlex}>
            <Field label={tx('Final etkisi (%)', 'Final weight (%)')} error={validation.errors.final ? tx(validation.errors.final, 'Weight must be 0 or more.') : undefined} keyboardType="decimal-pad" value={texts[FINAL_YUZDE_KEY]} onChangeText={(text) => setText(FINAL_YUZDE_KEY, text)} editable={hydrated} placeholder="60" />
          </View>
        </View>
        <View style={fStyles.twoCol}>
          <View style={fStyles.colFlex}>
            <Field label={tx('Geçme notu', 'Pass mark')} hint="0–100" error={validation.errors.passMark ? tx(validation.errors.passMark, 'Pass mark must be 0–100.') : undefined} keyboardType="decimal-pad" value={texts[PASSING_AVERAGE_KEY]} onChangeText={(text) => setText(PASSING_AVERAGE_KEY, text)} editable={hydrated} placeholder="60" />
          </View>
          <View style={fStyles.colFlex}>
            <Field label={tx('Minimum final', 'Minimum final')} hint={tx('Boş = kural yok', 'Empty = no rule')} error={validation.errors.minFinal ? tx(validation.errors.minFinal, 'Empty or 0–100.') : undefined} keyboardType="decimal-pad" value={texts[MIN_FINAL_GRADE_KEY]} onChangeText={(text) => setText(MIN_FINAL_GRADE_KEY, text)} editable={hydrated} placeholder="50" />
          </View>
        </View>
        <FText style={fStyles.mutedText}>{tx('Geçerli ayarlar otomatik kaydedilir ve web ile eşitlenir.', 'Valid settings are saved automatically and synced with the web app.')}</FText>
        <Disclosure title={tx('Harf notu aralıkları', 'Letter bands')}>
          <BandEditor state={agnoState} update={updateAgno} />
        </Disclosure>
      </FinanceSection>
    </>
  );
}
