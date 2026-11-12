import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, useWindowDimensions, View } from 'react-native';

import { CekilisWheel, SpinTicker, type SpinTickerHandle } from '@/components/screens/cekilis/CekilisWheel';
import {
  computeSpinTarget,
  computeWheelSlices,
  getSliceIndexAtRotation,
  pickWeightedIndex,
  spinEasing,
  type CekilisCandidate,
} from '@/components/screens/cekilis/cekilisCore';
import type { CinemaItem } from '@/components/screens/sinema/cinemaModel';
import { Chip, CinemaSheet, SText } from '@/components/screens/sinema/SinemaUi';
import { sinemaColors } from '@/components/screens/sinema/sinemaStyles';
import {
  DEFAULT_TONIGHT_FILTERS,
  TONIGHT_MOOD_LABELS,
  TONIGHT_SOURCE_LABELS,
  TONIGHT_TIME_LABELS,
  TONIGHT_TYPE_LABELS,
  TONIGHT_WHEEL_MAX,
  filterTonightCandidates,
  normalizeTonightFilters,
  sampleForWheel,
  type TonightFilters,
  type TonightMood,
  type TonightSource,
  type TonightTime,
  type TonightType,
} from '@/components/screens/sinema/tonightPicker';
import { AppButton } from '@/components/ui/AppButton';
import { uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';

/** Device-local preference (not synced). */
const FILTERS_KEY = 'recto:tonightFilters';
const SPIN_MS = 4200;
const MIN_HAPTIC_INTERVAL_MS = 60;
const MIN_TICKER_INTERVAL_MS = 50;

const TYPE_EN: Record<TonightType, string> = { any: 'Any', Film: 'Movie', Dizi: 'Series' };
const TIME_EN: Record<TonightTime, string> = { any: 'Any', short: '≤ 1h 40m', medium: '≤ 2h 20m' };
const MOOD_EN: Record<TonightMood, string> = { any: 'Any', light: 'Light / fun', deep: 'Deep / heavy', tense: 'Thriller / horror', action: 'Action / adventure' };
const SOURCE_EN: Record<TonightSource, string> = { watchlist: 'Watchlist', watching: 'Unfinished', rewatch: 'Rewatchable' };

type SpinRun = { from: number; to: number; startedAt: number; lastIndex: number; lastHapticAt: number; lastTickerAt: number; raf: number | null; fallback: ReturnType<typeof setTimeout> | null; animation: Animated.CompositeAnimation | null };

type Props = {
  visible: boolean;
  items: CinemaItem[];
  onClose: () => void;
  /** Sets the item to "İzliyorum" through the screen's normal status change. */
  onStart: (item: CinemaItem) => void;
  onOpenDetails: (item: CinemaItem) => void;
};

export function TonightPickerSheet({ visible, items, onClose, onStart, onOpenDetails }: Props) {
  const { tx } = useLanguage();
  const { width } = useWindowDimensions();
  const [filters, setFilters] = useState<TonightFilters>(DEFAULT_TONIGHT_FILTERS);
  const [step, setStep] = useState<'filters' | 'wheel'>('filters');
  const [wheelItems, setWheelItems] = useState<CinemaItem[]>([]);
  const [spinning, setSpinning] = useState(false);
  const [winnerId, setWinnerId] = useState<string | null>(null);
  const rotationValue = useRef(new Animated.Value(0)).current;
  const rotationRef = useRef(0);
  const runRef = useRef<SpinRun | null>(null);
  const tickerRef = useRef<SpinTickerHandle | null>(null);
  const filtersLoadedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(FILTERS_KEY)
      .then((raw) => {
        if (!cancelled && raw) setFilters(normalizeTonightFilters(JSON.parse(raw)));
      })
      .catch(() => undefined)
      .finally(() => {
        filtersLoadedRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!filtersLoadedRef.current) return;
    AsyncStorage.setItem(FILTERS_KEY, JSON.stringify(filters)).catch(() => undefined);
  }, [filters]);

  const stopRun = () => {
    const run = runRef.current;
    if (!run) return;
    runRef.current = null;
    run.animation?.stop();
    if (run.raf !== null) cancelAnimationFrame(run.raf);
    if (run.fallback) clearTimeout(run.fallback);
  };

  // Closing resets to the filter step; an unfinished spin is dropped (nothing was saved).
  useEffect(() => {
    if (visible) return;
    stopRun();
    setSpinning(false);
    setStep('filters');
    setWinnerId(null);
  }, [visible]);

  useEffect(() => () => stopRun(), []);

  const result = useMemo(() => filterTonightCandidates(items, filters), [items, filters]);
  const candidates: CekilisCandidate[] = useMemo(
    () => wheelItems.map((item) => ({ key: item.id, name: item.title, weight: 1, lineCount: 1 })),
    [wheelItems],
  );
  const winner = winnerId ? wheelItems.find((item) => item.id === winnerId) || null : null;
  const wheelSize = Math.max(220, Math.min(340, width - 72));

  const toggleSource = (source: TonightSource) =>
    setFilters((current) => {
      const has = current.sources.includes(source);
      if (has && current.sources.length === 1) return current;
      return { ...current, sources: has ? current.sources.filter((value) => value !== source) : [...current.sources, source] };
    });

  const prepareWheel = () => {
    if (!result.candidates.length) return;
    setWheelItems(sampleForWheel(result.candidates));
    setWinnerId(null);
    setStep('wheel');
  };

  const finish = (run: SpinRun, picked: CinemaItem) => {
    if (runRef.current !== run) return;
    stopRun();
    rotationRef.current = run.to;
    rotationValue.setValue(run.to);
    tickerRef.current?.setText(picked.title);
    setSpinning(false);
    setWinnerId(picked.id);
    haptic('success');
    AccessibilityInfo.announceForAccessibility(`${tx('Çıkan', 'Picked')}: ${picked.title}`);
  };

  const spin = (pool = wheelItems) => {
    if (runRef.current || pool.length === 0) return;
    if (pool.length === 1) {
      setWinnerId(pool[0].id);
      return;
    }
    const slices = computeWheelSlices(pool.map(() => 1));
    const index = pickWeightedIndex(pool.map(() => 1));
    const from = rotationRef.current;
    const { rotation: to } = computeSpinTarget(from, slices[index], undefined, 5);
    const run: SpinRun = { from, to, startedAt: Date.now(), lastIndex: -1, lastHapticAt: 0, lastTickerAt: 0, raf: null, fallback: null, animation: null };
    runRef.current = run;
    setWinnerId(null);
    setSpinning(true);
    rotationValue.setValue(from);
    const animation = Animated.timing(rotationValue, { toValue: to, duration: SPIN_MS, easing: spinEasing, useNativeDriver: true });
    run.animation = animation;
    animation.start(() => finish(run, pool[index]));
    const frame = () => {
      if (runRef.current !== run) return;
      const now = Date.now();
      const progress = Math.min(1, Math.max(0, (now - run.startedAt) / SPIN_MS));
      const current = getSliceIndexAtRotation(run.from + (run.to - run.from) * spinEasing(progress), slices);
      if (current !== run.lastIndex) {
        run.lastIndex = current;
        if (now - run.lastTickerAt >= MIN_TICKER_INTERVAL_MS || progress > 0.9) {
          run.lastTickerAt = now;
          tickerRef.current?.setText(pool[current]?.title || '');
        }
        if (now - run.lastHapticAt >= MIN_HAPTIC_INTERVAL_MS) {
          run.lastHapticAt = now;
          haptic('selection');
        }
      }
      if (progress < 1) run.raf = requestAnimationFrame(frame);
    };
    run.raf = requestAnimationFrame(frame);
    run.fallback = setTimeout(() => finish(run, pool[index]), SPIN_MS + 800);
  };

  /** "Bu olmasın": drop the winner from the wheel and spin again right away. */
  const rejectAndRespin = () => {
    if (!winner || runRef.current) return;
    const next = wheelItems.filter((item) => item.id !== winner.id);
    setWheelItems(next);
    setWinnerId(null);
    if (next.length) setTimeout(() => spin(next), 120);
  };

  const backToFilters = () => {
    stopRun();
    setSpinning(false);
    setStep('filters');
    setWinnerId(null);
  };

  const meta = (item: CinemaItem) => [tx(item.category, item.category === 'Film' ? 'Movie' : 'Series'), item.year, item.duration, item.imdbRating ? `IMDb ${item.imdbRating}` : ''].filter(Boolean).join(' · ');

  const countText = result.candidates.length > TONIGHT_WHEEL_MAX
    ? tx(`Çarka rastgele ${TONIGHT_WHEEL_MAX} tanesi konacak.`, `${TONIGHT_WHEEL_MAX} random ones go on the wheel.`)
    : result.candidates.length
      ? tx('Hepsi çarka konacak.', 'All of them go on the wheel.')
      : tx('Filtreleri biraz gevşet.', 'Loosen the filters a bit.');
  const droppedText = [
    result.noDuration ? tx(`Süresi bilinmeyen ${result.noDuration} film elendi.`, `${result.noDuration} movies without length skipped.`) : '',
    result.noGenre ? tx(`Türü girilmemiş ${result.noGenre} kayıt elendi.`, `${result.noGenre} entries without genre skipped.`) : '',
  ].filter(Boolean).join(' ');

  const footer = step === 'filters' ? (
    <View style={local.footerRow}>
      <AppButton title={tx('Sıfırla', 'Reset')} variant="secondary" onPress={() => setFilters({ ...DEFAULT_TONIGHT_FILTERS })} />
      <AppButton title={tx('Çarkı hazırla', 'Build the wheel')} onPress={prepareWheel} disabled={!result.candidates.length} style={local.flex1} />
    </View>
  ) : (
    <View style={local.footerRow}>
      <AppButton title={tx('Filtreler', 'Filters')} variant="secondary" onPress={backToFilters} />
      <AppButton title={winner ? tx('Tekrar çevir', 'Spin again') : tx('Çevir', 'Spin')} onPress={() => spin()} disabled={spinning || wheelItems.length === 0} style={local.flex1} />
    </View>
  );

  return (
    <CinemaSheet visible={visible} title={tx('Bu akşam ne izlesem?', 'What to watch tonight?')} onClose={onClose} footer={footer}>
      {step === 'filters' ? (
        <View style={local.body}>
          <Group label={tx('Ne izleyelim?', 'What kind?')}>
            {(Object.keys(TONIGHT_TYPE_LABELS) as TonightType[]).map((type) => (
              <Chip key={type} label={tx(TONIGHT_TYPE_LABELS[type], TYPE_EN[type])} active={filters.type === type} onPress={() => setFilters((current) => ({ ...current, type }))} />
            ))}
          </Group>
          {filters.type !== 'Dizi' ? (
            <Group label={tx('Ne kadar vaktin var? (film süresi)', 'How much time? (movie length)')}>
              {(Object.keys(TONIGHT_TIME_LABELS) as TonightTime[]).map((time) => (
                <Chip key={time} label={tx(TONIGHT_TIME_LABELS[time], TIME_EN[time])} active={filters.time === time} onPress={() => setFilters((current) => ({ ...current, time }))} />
              ))}
            </Group>
          ) : null}
          <Group label={tx('Modun nasıl?', 'Your mood?')}>
            {(Object.keys(TONIGHT_MOOD_LABELS) as TonightMood[]).map((mood) => (
              <Chip key={mood} label={tx(TONIGHT_MOOD_LABELS[mood], MOOD_EN[mood])} active={filters.mood === mood} onPress={() => setFilters((current) => ({ ...current, mood }))} />
            ))}
          </Group>
          <Group label={tx('Nereden seçelim? (birden çok seçebilirsin)', 'Pick from (multiple allowed)')}>
            {(Object.keys(TONIGHT_SOURCE_LABELS) as TonightSource[]).map((source) => (
              <Chip key={source} label={tx(TONIGHT_SOURCE_LABELS[source], SOURCE_EN[source])} active={filters.sources.includes(source)} onPress={() => toggleSource(source)} />
            ))}
          </Group>
          <View style={[local.countBox, !result.candidates.length ? local.countBoxEmpty : null]} accessibilityLiveRegion="polite">
            <SText style={local.countTitle}>{result.candidates.length ? tx(`${result.candidates.length} aday`, `${result.candidates.length} candidates`) : tx('Hiç aday yok', 'No candidates')}</SText>
            <SText style={local.muted}>{countText}{droppedText ? ` ${droppedText}` : ''}</SText>
          </View>
        </View>
      ) : (
        <View style={local.body}>
          {wheelItems.length ? (
            <>
              <CekilisWheel
                candidates={candidates}
                size={wheelSize}
                rotation={rotationValue}
                highlightKey={spinning ? null : winnerId}
                spinning={spinning}
                canSpin={candidates.length > 0}
                onSpin={() => spin()}
                spinLabel={tx('Çevir', 'Spin')}
              />
              <SpinTicker ref={tickerRef} idleText={winner ? winner.title : tx(`${wheelItems.length} aday · ÇEVİR’e bas`, `${wheelItems.length} candidates · tap SPIN`)} live={spinning} winner={Boolean(winner)} />
            </>
          ) : (
            <SText style={local.muted}>{tx('Çarkta aday kalmadı.', 'No candidates left on the wheel.')}</SText>
          )}

          {winner && !spinning ? (
            <View style={local.result}>
              {winner.coverUrl ? <ExpoImage source={{ uri: winner.coverUrl }} style={local.cover} contentFit="cover" transition={150} accessibilityIgnoresInvertColors /> : null}
              <View style={local.resultText}>
                <SText style={local.muted}>{tx('Bu akşamın seçimi', "Tonight's pick")}</SText>
                <SText style={local.resultTitle}>{winner.title}</SText>
                <SText style={local.muted}>{meta(winner)}</SText>
                {winner.genre ? <SText style={local.muted} numberOfLines={2}>{winner.genre}</SText> : null}
              </View>
            </View>
          ) : null}
          {winner && !spinning ? (
            <View style={local.resultActions}>
              {winner.status !== 'İzliyorum' ? (
                <AppButton title={tx('İzlemeye başla', 'Start watching')} size="sm" onPress={() => { onStart(winner); onClose(); }} style={local.flex1} />
              ) : null}
              <AppButton title={tx('Detay', 'Details')} variant="secondary" size="sm" onPress={() => { onOpenDetails(winner); onClose(); }} style={local.flex1} />
              <AppButton title={tx('Bu olmasın, tekrar çevir', 'Not this one, spin again')} variant="secondary" size="sm" onPress={rejectAndRespin} disabled={wheelItems.length < 2} style={local.fullWidth} />
            </View>
          ) : null}
        </View>
      )}
    </CinemaSheet>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={local.group} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <SText style={local.groupLabel}>{label}</SText>
      <View style={local.chips}>{children}</View>
    </View>
  );
}

const local = StyleSheet.create({
  body: { gap: 16, paddingBottom: 8 },
  group: { gap: 8 },
  groupLabel: { color: sinemaColors.textSecondary, fontSize: 13, fontFamily: uiFonts.bold },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  countBox: { gap: 2, padding: 12, borderRadius: uiRadius.md, borderWidth: 1, borderColor: sinemaColors.chipActiveBorder, backgroundColor: sinemaColors.chipActive },
  countBoxEmpty: { borderColor: sinemaColors.chipBorder, backgroundColor: sinemaColors.chip },
  countTitle: { color: sinemaColors.textPrimary, fontSize: 18, fontFamily: uiFonts.extrabold },
  muted: { color: sinemaColors.textMuted, fontSize: 13, lineHeight: 18 },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  flex1: { flex: 1 },
  fullWidth: { flexBasis: '100%', flexGrow: 1 },
  result: { flexDirection: 'row', gap: 12, padding: 12, borderRadius: uiRadius.lg, borderWidth: 1, borderColor: 'rgba(253, 230, 138, 0.38)', backgroundColor: 'rgba(253, 230, 138, 0.07)' },
  cover: { width: 72, height: 108, borderRadius: 10, backgroundColor: sinemaColors.chip },
  resultText: { flex: 1, minWidth: 0, gap: 3 },
  resultTitle: { color: sinemaColors.textPrimary, fontSize: 17, fontFamily: uiFonts.extrabold },
  resultActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
