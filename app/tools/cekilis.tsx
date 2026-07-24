import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  Vibration,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, G, Path, Text as SvgText } from 'react-native-svg';

import { useLanguage } from '@/context/LanguageContext';
import { getStorageItem, getStorageJson, setStorageJson } from '@/utils/storage';

const CEKILIS_STATE_KEY = '@Cekilis:state';
const CINEMA_STORAGE_KEY = '@Sinema:list';
const MAX_UNSAVED_DRAW_HISTORY = 10;

const WHEEL_COLORS = ['#2f80ed', '#27ae60', '#f2c94c', '#eb5757'];

type DrawMode = 'normal' | 'wheel';
type DuplicateMode = 'weighted' | 'unique';
type CinemaDrawType = 'Film' | 'Dizi';
type FilmLengthFilter = 'Tümü' | 'Kısa Film' | 'Uzun Film';

type CekilisHistoryItem = {
  id: string;
  mode: DrawMode;
  createdAt: number;
  winners: string[];
  backups: string[];
  entryCount: number;
  duplicateMode: DuplicateMode;
  entriesSnapshot?: string;
  saved?: boolean;
};

type CekilisPersistedState = {
  drawMode: DrawMode;
  entries: string;
  winnerCount: string;
  backupCount: string;
  winners: string[];
  backups: string[];
  wheelResult: string | null;
  duplicateMode?: DuplicateMode;
  history?: CekilisHistoryItem[];
};

type CinemaItem = {
  id: string;
  title: string;
  category?: CinemaDrawType;
  year?: string;
  duration?: string;
  genre?: string;
  imdbRating?: string;
  status?: string;
};

const getInitialState = (): CekilisPersistedState => ({
  drawMode: 'normal',
  entries: '',
  winnerCount: '1',
  backupCount: '0',
  winners: [],
  backups: [],
  wheelResult: null,
  duplicateMode: 'weighted',
  history: [],
});

const normalizeCountInput = (value: string, min: number, max: number) => {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number)) return String(min);
  return String(Math.min(max, Math.max(min, number)));
};

const parseDurationToMinutes = (duration?: string) => {
  if (!duration) return undefined;
  const lower = duration.toLocaleLowerCase('tr-TR').trim();
  const hourMatch = lower.match(/(\d+)\s*(h|sa|saat)/);
  const minuteMatch = lower.match(/(\d+)\s*(m|min|dk|dakika)/);
  const colonMatch = lower.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);
  if (colonMatch) return (Number(colonMatch[1]) * 60) + Number(colonMatch[2]);
  if (hourMatch || minuteMatch) return ((hourMatch ? Number(hourMatch[1]) : 0) * 60) + (minuteMatch ? Number(minuteMatch[1]) : 0);
  const onlyNumber = lower.match(/^(\d+)$/);
  return onlyNumber ? Number(onlyNumber[1]) : undefined;
};

const getPoint = (center: number, radius: number, angle: number) => {
  const radian = ((angle - 90) * Math.PI) / 180;
  return {
    x: center + radius * Math.cos(radian),
    y: center + radius * Math.sin(radian),
  };
};

const getSlicePath = (center: number, innerRadius: number, outerRadius: number, startAngle: number, endAngle: number) => {
  const outerStart = getPoint(center, outerRadius, startAngle);
  const outerEnd = getPoint(center, outerRadius, endAngle);
  const innerEnd = getPoint(center, innerRadius, endAngle);
  const innerStart = getPoint(center, innerRadius, startAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return [
    `M ${innerStart.x} ${innerStart.y}`,
    `L ${outerStart.x} ${outerStart.y}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${innerStart.x} ${innerStart.y}`,
    'Z',
  ].join(' ');
};

export default function CekilisScreen() {
  const { tx } = useLanguage();
  const { width } = useWindowDimensions();
  const spinValue = useRef(new Animated.Value(0)).current;
  const hasLoadedRef = useRef(false);
  const tickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [state, setState] = useState<CekilisPersistedState>(getInitialState);
  const [cinemaModalVisible, setCinemaModalVisible] = useState(false);
  const [cinemaTypeFilter, setCinemaTypeFilter] = useState<CinemaDrawType>('Film');
  const [cinemaGenreFilter, setCinemaGenreFilter] = useState('Tümü');
  const [filmLengthFilter, setFilmLengthFilter] = useState<FilmLengthFilter>('Tümü');
  const [cinemaItems, setCinemaItems] = useState<CinemaItem[]>([]);
  const [wheelSpinning, setWheelSpinning] = useState(false);
  const [winnerModal, setWinnerModal] = useState<string | null>(null);

  const duplicateMode = state.duplicateMode || 'weighted';
  const parsedEntries = useMemo(() => state.entries.split('\n').map((item) => item.trim()).filter(Boolean), [state.entries]);
  const drawEntries = useMemo(() => duplicateMode === 'unique' ? Array.from(new Set(parsedEntries)) : parsedEntries, [duplicateMode, parsedEntries]);
  const uniqueEntryCount = useMemo(() => new Set(parsedEntries).size, [parsedEntries]);
  const duplicateEntryCount = Math.max(0, parsedEntries.length - uniqueEntryCount);
  const drawHistory = state.history || [];
  const savedHistory = drawHistory.filter((item) => item.saved);
  const unsavedHistory = drawHistory.filter((item) => !item.saved);

  const wheelSize = Math.min(420, Math.max(290, width - 48));
  const wheelCenter = wheelSize / 2;
  const innerRadius = wheelSize * 0.17;
  const outerRadius = wheelSize * 0.47;
  const labelRadius = drawEntries.length <= 12 ? wheelSize * 0.34 : drawEntries.length <= 40 ? wheelSize * 0.36 : wheelSize * 0.37;
  const wheelFontSize = drawEntries.length <= 8 ? 14 : drawEntries.length <= 16 ? 12 : drawEntries.length <= 40 ? 9 : 7;
  const wheelMaxChars = drawEntries.length <= 8 ? 16 : drawEntries.length <= 16 ? 13 : drawEntries.length <= 40 ? 10 : 8;

  const filteredCinemaPool = useMemo(() => {
    return cinemaItems.filter((item) => {
      if (item.status !== 'İzleyeceğim' && item.status !== 'Ä°zleyeceÄŸim') return false;
      if (item.category !== cinemaTypeFilter) return false;
      if (!item.title?.trim()) return false;
      if (cinemaGenreFilter !== 'Tümü') {
        const haystack = (item.genre || '').toLocaleLowerCase('tr-TR');
        if (!haystack.includes(cinemaGenreFilter.toLocaleLowerCase('tr-TR'))) return false;
      }
      if (cinemaTypeFilter === 'Film' && filmLengthFilter !== 'Tümü') {
        const minutes = parseDurationToMinutes(item.duration);
        if (!minutes) return false;
        if (filmLengthFilter === 'Kısa Film' && minutes >= 105) return false;
        if (filmLengthFilter === 'Uzun Film' && minutes <= 105) return false;
      }
      return true;
    });
  }, [cinemaGenreFilter, cinemaItems, cinemaTypeFilter, filmLengthFilter]);

  const cinemaTypeCounts = useMemo(() => ({
    Film: cinemaItems.filter((item) => (item.status === 'İzleyeceğim' || item.status === 'Ä°zleyeceÄŸim') && item.category === 'Film').length,
    Dizi: cinemaItems.filter((item) => (item.status === 'İzleyeceğim' || item.status === 'Ä°zleyeceÄŸim') && item.category === 'Dizi').length,
  }), [cinemaItems]);

  const cinemaGenreCounts = useMemo(() => {
    const counts: Record<string, number> = { Tümü: 0 };
    cinemaItems
      .filter((item) => (item.status === 'İzleyeceğim' || item.status === 'Ä°zleyeceÄŸim') && item.category === cinemaTypeFilter)
      .forEach((item) => {
        counts.Tümü += 1;
        (item.genre || '').split(',').map((token) => token.trim()).filter(Boolean).forEach((token) => {
          counts[token] = (counts[token] || 0) + 1;
        });
      });
    return counts;
  }, [cinemaItems, cinemaTypeFilter]);

  const cinemaFilmLengthCounts = useMemo(() => {
    const counts: Record<FilmLengthFilter, number> = { Tümü: 0, 'Kısa Film': 0, 'Uzun Film': 0 };
    cinemaItems
      .filter((item) => (item.status === 'İzleyeceğim' || item.status === 'Ä°zleyeceÄŸim') && item.category === 'Film')
      .forEach((item) => {
        counts.Tümü += 1;
        const minutes = parseDurationToMinutes(item.duration);
        if (!minutes) return;
        if (minutes < 105) counts['Kısa Film'] += 1;
        if (minutes > 105) counts['Uzun Film'] += 1;
      });
    return counts;
  }, [cinemaItems]);

  const cinemaGenreOptions = useMemo(() => Object.keys(cinemaGenreCounts), [cinemaGenreCounts]);

  useEffect(() => {
    const loadState = async () => {
      try {
        const raw = await getStorageItem(CEKILIS_STATE_KEY);
        if (raw) {
          const saved = JSON.parse(raw) as Partial<CekilisPersistedState>;
          setState({
            ...getInitialState(),
            ...saved,
            duplicateMode: saved.duplicateMode === 'unique' ? 'unique' : 'weighted',
            history: Array.isArray(saved.history) ? saved.history : [],
          });
        }
      } catch (error) {
        console.error('Çekiliş verisi yüklenirken hata:', error);
      } finally {
        hasLoadedRef.current = true;
      }
    };
    loadState();
  }, []);

  useEffect(() => {
    if (!hasLoadedRef.current) return;
    setStorageJson(CEKILIS_STATE_KEY, state).catch((error) => console.error('Çekiliş verisi kaydedilirken hata:', error));
  }, [state]);

  useEffect(() => {
    return () => {
      if (tickTimerRef.current) clearTimeout(tickTimerRef.current);
    };
  }, []);

  const loadCinemaItems = async () => {
    const list = await getStorageJson<CinemaItem[]>(CINEMA_STORAGE_KEY, []);
    setCinemaItems(Array.isArray(list) ? list : []);
  };

  const openCinemaModal = async () => {
    setCinemaTypeFilter('Film');
    setCinemaGenreFilter('Tümü');
    setFilmLengthFilter('Tümü');
    await loadCinemaItems();
    setCinemaModalVisible(true);
  };

  const mapCinemaItemToEntryLine = (item: CinemaItem) => [
    item.title?.trim(),
    item.category ? `[${item.category}]` : '',
    item.year ? `(${item.year})` : '',
    item.genre ? `- ${item.genre}` : '',
    item.imdbRating ? `• IMDb ${item.imdbRating}` : '',
  ].filter(Boolean).join(' ');

  const appendHistoryItem = (item: CekilisHistoryItem) => {
    setState((prev) => {
      const nextHistory = [item, ...(prev.history || [])];
      const unsaved = nextHistory.filter((entry) => !entry.saved).slice(0, MAX_UNSAVED_DRAW_HISTORY);
      const saved = nextHistory.filter((entry) => entry.saved);
      return { ...prev, history: [...unsaved, ...saved].sort((a, b) => b.createdAt - a.createdAt) };
    });
  };

  const createHistoryItem = (mode: DrawMode, winners: string[], backups: string[], entryCount: number): CekilisHistoryItem => ({
    id: `draw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    mode,
    createdAt: Date.now(),
    winners,
    backups,
    entryCount,
    duplicateMode,
    entriesSnapshot: state.entries,
    saved: false,
  });

  const runNormalDraw = () => {
    const winnerTotal = Math.max(1, Number(state.winnerCount) || 1);
    const backupTotal = Math.max(0, Number(state.backupCount) || 0);
    const total = winnerTotal + backupTotal;
    if (drawEntries.length < total) {
      Alert.alert('Eksik katılımcı', `Toplam ${total} kişi seçmek için en az ${total} giriş olmalı.`);
      return;
    }

    const pool = [...drawEntries];
    const chosen: string[] = [];
    while (chosen.length < total) {
      const index = Math.floor(Math.random() * pool.length);
      chosen.push(pool[index]);
      pool.splice(index, 1);
    }
    const winners = chosen.slice(0, winnerTotal);
    const backups = chosen.slice(winnerTotal);
    const historyItem = createHistoryItem('normal', winners, backups, drawEntries.length);
    setState((prev) => ({
      ...prev,
      winners,
      backups,
      wheelResult: winners[0] ? `Kazanan: ${winners[0]}` : null,
    }));
    appendHistoryItem(historyItem);
  };

  const scheduleWheelTicks = (durationMs: number) => {
    if (tickTimerRef.current) clearTimeout(tickTimerRef.current);
    const startedAt = Date.now();
    const tick = () => {
      const progress = Math.min(1, (Date.now() - startedAt) / durationMs);
      Vibration.vibrate(progress > 0.85 ? 18 : 9);
      if (progress < 0.97) {
        tickTimerRef.current = setTimeout(tick, 48 + Math.round((progress ** 2.2) * 260));
      }
    };
    tick();
  };

  const spinWheel = () => {
    if (wheelSpinning) return;
    if (drawEntries.length < 2) {
      Alert.alert('Eksik katılımcı', 'Çark için en az 2 giriş olmalı.');
      return;
    }

    const winnerIndex = Math.floor(Math.random() * drawEntries.length);
    const anglePerSector = 360 / drawEntries.length;
    const targetSectorMidAngle = (winnerIndex * anglePerSector) + (anglePerSector / 2);
    const finalOffset = (360 - targetSectorMidAngle) % 360;
    const fullSpins = 5 + Math.floor(Math.random() * 4);
    const totalRotation = (fullSpins * 360) + finalOffset;
    const durationMs = 5200;

    setWheelSpinning(true);
    setWinnerModal(null);
    setState((prev) => ({ ...prev, drawMode: 'wheel', winners: [], backups: [], wheelResult: 'Çark dönüyor...' }));
    spinValue.setValue(0);
    scheduleWheelTicks(durationMs);

    Animated.timing(spinValue, {
      toValue: totalRotation,
      duration: durationMs,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      if (tickTimerRef.current) clearTimeout(tickTimerRef.current);
      const winner = drawEntries[winnerIndex];
      const historyItem = createHistoryItem('wheel', [winner], [], drawEntries.length);
      Vibration.vibrate([0, 70, 40, 110]);
      setWheelSpinning(false);
      setWinnerModal(winner);
      setState((prev) => ({
        ...prev,
        winners: [winner],
        backups: [],
        wheelResult: `Çark sonucu: ${winner}`,
      }));
      appendHistoryItem(historyItem);
    });
  };

  const addCinemaEntries = () => {
    if (filteredCinemaPool.length === 0) {
      Alert.alert('Sonuç yok', 'Seçilen kriterlerde sinema kaydı bulunamadı.');
      return;
    }
    const current = state.entries.split('\n').map((item) => item.trim()).filter(Boolean);
    const imported = filteredCinemaPool.map(mapCinemaItemToEntryLine);
    const merged = Array.from(new Set([...current, ...imported]));
    setState((prev) => ({
      ...prev,
      entries: merged.join('\n'),
      winners: [],
      backups: [],
      wheelResult: `${imported.length} sinema kaydı çekiliş listesine aktarıldı.`,
    }));
    setCinemaModalVisible(false);
  };

  const clearResults = () => setState((prev) => ({ ...prev, winners: [], backups: [], wheelResult: null }));

  const clearEverything = () => {
    Alert.alert('Liste temizlensin mi?', 'Katılımcı listesi ve ekrandaki sonuçlar temizlenir. Geçmiş korunur.', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Temizle',
        style: 'destructive',
        onPress: () => setState((prev) => ({ ...getInitialState(), duplicateMode, history: prev.history || [] })),
      },
    ]);
  };

  const removeWinnerFromEntries = () => {
    if (!winnerModal) return;
    let removed = false;
    const nextEntries = state.entries
      .split('\n')
      .filter((item) => {
        if (!removed && item.trim() === winnerModal.trim()) {
          removed = true;
          return false;
        }
        return true;
      })
      .join('\n');
    setState((prev) => ({
      ...prev,
      entries: nextEntries,
      winners: [],
      backups: [],
      wheelResult: removed ? 'Kazanan listeden silindi.' : prev.wheelResult,
    }));
    setWinnerModal(null);
  };

  const restoreHistoryEntries = (item: CekilisHistoryItem) => {
    const fallback = [...item.winners, ...item.backups].filter(Boolean).join('\n');
    const entries = item.entriesSnapshot?.trim() ? item.entriesSnapshot : fallback;
    if (!entries) return;
    setState((prev) => ({
      ...prev,
      drawMode: item.mode,
      entries,
      winners: [],
      backups: [],
      wheelResult: 'Kayıtlı çekiliş listeye geri alındı.',
    }));
  };

  const toggleHistorySaved = (id: string) => {
    setState((prev) => ({
      ...prev,
      history: (prev.history || []).map((item) => item.id === id ? { ...item, saved: !item.saved } : item),
    }));
  };

  const deleteHistoryItem = (id: string) => {
    setState((prev) => ({ ...prev, history: (prev.history || []).filter((item) => item.id !== id) }));
  };

  const clearUnsavedHistory = () => {
    setState((prev) => ({ ...prev, history: (prev.history || []).filter((item) => item.saved) }));
  };

  const renderWheel = () => {
    if (drawEntries.length === 0) {
      return (
        <View style={[styles.wheelEmpty, { width: wheelSize, height: wheelSize }]}>
          <Ionicons name="radio-button-off-outline" size={42} color="#48566c" />
          <Text style={styles.mutedText}>Çark için listeye isim ekle.</Text>
        </View>
      );
    }
    const anglePerSector = 360 / drawEntries.length;
    const rotate = spinValue.interpolate({ inputRange: [0, 360], outputRange: ['0deg', '360deg'] });

    return (
      <View style={[styles.wheelStage, { width: wheelSize, height: wheelSize + 28 }]}>
        <View style={styles.pointer} />
        <Animated.View style={{ transform: [{ rotate }] }}>
          <Pressable onPress={spinWheel} disabled={wheelSpinning}>
            <Svg height={wheelSize} width={wheelSize} viewBox={`0 0 ${wheelSize} ${wheelSize}`}>
              {drawEntries.map((entry, index) => {
                const startAngle = index * anglePerSector;
                const endAngle = (index + 1) * anglePerSector;
                const centerAngle = startAngle + (anglePerSector / 2);
                const textPoint = getPoint(wheelCenter, labelRadius, centerAngle);
                const label = entry.length > wheelMaxChars ? `${entry.slice(0, Math.max(2, wheelMaxChars - 1))}...` : entry;
                return (
                  <G key={`${entry}-${index}`}>
                    <Path
                      d={getSlicePath(wheelCenter, innerRadius, outerRadius, startAngle, endAngle)}
                      fill={WHEEL_COLORS[index % WHEEL_COLORS.length]}
                      stroke="rgba(0,0,0,0.22)"
                      strokeWidth={1}
                    />
                    <SvgText
                      x={textPoint.x}
                      y={textPoint.y}
                      fill="#fff"
                      fontSize={wheelFontSize}
                      fontWeight="800"
                      textAnchor="middle"
                      alignmentBaseline="middle"
                      transform={`rotate(${centerAngle}, ${textPoint.x}, ${textPoint.y})`}
                    >
                      {label}
                    </SvgText>
                  </G>
                );
              })}
              <Circle cx={wheelCenter} cy={wheelCenter} r={innerRadius + 8} fill="#0b0f14" />
              <Circle cx={wheelCenter} cy={wheelCenter} r={innerRadius} fill="#f4f7fb" />
            </Svg>
          </Pressable>
        </Animated.View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.inner}>
        <View style={styles.headerRow}>
          <View style={styles.headerIcon}><Ionicons name="aperture-outline" size={22} color="#dbeafe" /></View>
          <View>
            <Text style={styles.header}>Çekiliş</Text>
            <Text style={styles.subHeader}>Normal ve çarklı çekiliş aracı</Text>
          </View>
        </View>

        <View style={styles.summaryGrid}>
          <View style={styles.summaryCard}><Text style={styles.summaryLabel}>Katılımcı</Text><Text style={styles.summaryValue}>{drawEntries.length}</Text></View>
          <View style={styles.summaryCard}><Text style={styles.summaryLabel}>Benzersiz</Text><Text style={styles.summaryValue}>{uniqueEntryCount}</Text></View>
          <View style={styles.summaryCard}><Text style={styles.summaryLabel}>Tekrar</Text><Text style={styles.summaryValue}>{duplicateEntryCount}</Text></View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <Text style={styles.cardTitle}>Katılımcı Listesi</Text>
            {state.entries.trim() ? (
              <TouchableOpacity style={styles.iconButton} onPress={clearEverything}>
                <Ionicons name="close" size={18} color="#fff" />
              </TouchableOpacity>
            ) : null}
          </View>
          <TextInput
            style={styles.textArea}
            placeholder="Her satıra bir isim"
            placeholderTextColor="#677286"
            multiline
            value={state.entries}
            onChangeText={(entries) => setState((prev) => ({ ...prev, entries }))}
          />
          <View style={styles.row}>
            <TouchableOpacity style={styles.secondaryButton} onPress={openCinemaModal}>
              <Text style={styles.buttonText}>Sinema listesinden aktar</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryButton} onPress={clearResults}>
              <Text style={styles.buttonText}>Sonuçları temizle</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Çekiliş Kontrolü</Text>
          <View style={styles.segmented}>
            {(['normal', 'wheel'] as DrawMode[]).map((mode) => (
              <TouchableOpacity key={mode} style={[styles.segmentButton, state.drawMode === mode && styles.segmentButtonActive]} onPress={() => setState((prev) => ({ ...prev, drawMode: mode }))}>
                <Text style={[styles.segmentText, state.drawMode === mode && styles.segmentTextActive]}>{mode === 'normal' ? 'Normal' : 'Çark'}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={styles.inputGrid}>
            <View style={styles.smallInputWrap}>
              <Text style={styles.label}>Asil</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={state.winnerCount}
                onChangeText={(winnerCount) => setState((prev) => ({ ...prev, winnerCount: winnerCount.replace(/[^\d]/g, '') }))}
                onBlur={() => setState((prev) => ({ ...prev, winnerCount: normalizeCountInput(prev.winnerCount, 1, Math.max(1, drawEntries.length)) }))}
              />
            </View>
            <View style={styles.smallInputWrap}>
              <Text style={styles.label}>Yedek</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={state.backupCount}
                onChangeText={(backupCount) => setState((prev) => ({ ...prev, backupCount: backupCount.replace(/[^\d]/g, '') }))}
                onBlur={() => setState((prev) => ({ ...prev, backupCount: normalizeCountInput(prev.backupCount, 0, Math.max(0, drawEntries.length - 1)) }))}
              />
            </View>
          </View>
          <View style={styles.segmented}>
            <TouchableOpacity style={[styles.segmentButton, duplicateMode === 'weighted' && styles.segmentButtonActive]} onPress={() => setState((prev) => ({ ...prev, duplicateMode: 'weighted' }))}>
              <Text style={[styles.segmentText, duplicateMode === 'weighted' && styles.segmentTextActive]}>Tekrarlar hak</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.segmentButton, duplicateMode === 'unique' && styles.segmentButtonActive]} onPress={() => setState((prev) => ({ ...prev, duplicateMode: 'unique' }))}>
              <Text style={[styles.segmentText, duplicateMode === 'unique' && styles.segmentTextActive]}>Tek kişi say</Text>
            </TouchableOpacity>
          </View>
          {state.drawMode === 'normal' ? (
            <TouchableOpacity style={styles.primaryButton} onPress={runNormalDraw} disabled={drawEntries.length === 0}>
              <Text style={styles.primaryButtonText}>Çekilişi Başlat</Text>
            </TouchableOpacity>
          ) : null}
          {state.wheelResult ? <Text style={styles.statusBox}>{state.wheelResult}</Text> : null}
        </View>

        {state.drawMode === 'wheel' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Çark Sahnesi</Text>
            <Text style={styles.mutedText}>{drawEntries.length} katılımcı çarkta. Ortasına basınca da döner.</Text>
            {renderWheel()}
            <TouchableOpacity style={[styles.primaryButton, wheelSpinning && styles.buttonDisabled]} onPress={spinWheel} disabled={wheelSpinning || drawEntries.length < 2}>
              <Text style={styles.primaryButtonText}>{wheelSpinning ? 'Çark dönüyor...' : 'Çarkı Çevir'}</Text>
            </TouchableOpacity>
            <View style={styles.nameCloud}>
              {drawEntries.slice(0, 80).map((entry, index) => <Text key={`${entry}-${index}`} style={styles.namePill}>{entry}</Text>)}
            </View>
          </View>
        ) : null}

        {state.drawMode === 'normal' ? (
          <View style={styles.resultsGrid}>
            <View style={styles.resultCard}>
              <Text style={styles.cardTitle}>Kazananlar</Text>
              {state.winners.length === 0 ? <Text style={styles.mutedText}>Henüz kazanan yok.</Text> : null}
              {state.winners.map((item, index) => <Text key={`${item}-${index}`} style={styles.resultText}>{index + 1}. {item}</Text>)}
            </View>
            <View style={styles.resultCard}>
              <Text style={styles.cardTitle}>Yedekler</Text>
              {state.backups.length === 0 ? <Text style={styles.mutedText}>Henüz yedek yok.</Text> : null}
              {state.backups.map((item, index) => <Text key={`${item}-${index}`} style={styles.resultText}>{index + 1}. {item}</Text>)}
            </View>
          </View>
        ) : null}

        <View style={styles.card}>
          <View style={styles.cardHead}>
            <Text style={styles.cardTitle}>Çekiliş Geçmişi</Text>
            <View style={styles.rowCompact}>
              <Text style={styles.savedChip}>{savedHistory.length} kayıtlı</Text>
              <TouchableOpacity style={styles.secondarySmallButton} onPress={clearUnsavedHistory} disabled={unsavedHistory.length === 0}>
                <Text style={styles.buttonText}>Kayıtsızları temizle</Text>
              </TouchableOpacity>
            </View>
          </View>
          {drawHistory.length === 0 ? <Text style={styles.mutedText}>Henüz çekiliş geçmişi yok.</Text> : null}
          {drawHistory.map((item) => (
            <View key={item.id} style={[styles.historyItem, item.saved && styles.historyItemSaved]}>
              <Text style={styles.historyTitle}>{item.mode === 'wheel' ? 'Çarklı çekiliş' : 'Normal çekiliş'} • {new Date(item.createdAt).toLocaleString('tr-TR')}</Text>
              <Text style={styles.historyMeta}>{item.winners.join(', ') || 'Kazanan yok'}{item.backups.length ? ` • Yedek: ${item.backups.join(', ')}` : ''}</Text>
              <Text style={styles.historyMeta}>{item.entryCount} katılımcı • {item.duplicateMode === 'unique' ? 'tekrarlar tek kişi' : 'tekrarlar ekstra hak'}</Text>
              <View style={styles.row}>
                <TouchableOpacity style={styles.secondarySmallButton} onPress={() => restoreHistoryEntries(item)}><Text style={styles.buttonText}>Listeye Al</Text></TouchableOpacity>
                <TouchableOpacity style={[styles.secondarySmallButton, item.saved && styles.primarySmallButton]} onPress={() => toggleHistorySaved(item.id)}><Text style={styles.buttonText}>{item.saved ? 'Kayıtlı' : 'Kaydet'}</Text></TouchableOpacity>
                <TouchableOpacity style={styles.dangerSmallButton} onPress={() => deleteHistoryItem(item.id)}><Text style={styles.buttonText}>Sil</Text></TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>

      <Modal visible={cinemaModalVisible} transparent animationType="fade" onRequestClose={() => setCinemaModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Sinema listesinden aktar</Text>
            <View style={styles.row}>
              {(['Film', 'Dizi'] as CinemaDrawType[]).map((type) => (
                <TouchableOpacity key={type} style={[styles.chip, cinemaTypeFilter === type && styles.chipActive]} onPress={() => { setCinemaTypeFilter(type); setCinemaGenreFilter('Tümü'); setFilmLengthFilter('Tümü'); }}>
                  <Text style={[styles.chipText, cinemaTypeFilter === type && styles.chipTextActive]}>{type} ({cinemaTypeCounts[type]})</Text>
                </TouchableOpacity>
              ))}
            </View>
            {cinemaTypeFilter === 'Film' ? (
              <View style={styles.row}>
                {(['Tümü', 'Kısa Film', 'Uzun Film'] as FilmLengthFilter[]).map((filter) => (
                  <TouchableOpacity key={filter} style={[styles.chip, filmLengthFilter === filter && styles.chipActive]} onPress={() => setFilmLengthFilter(filter)}>
                    <Text style={[styles.chipText, filmLengthFilter === filter && styles.chipTextActive]}>{filter} ({cinemaFilmLengthCounts[filter]})</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.genreRow}>
              {cinemaGenreOptions.map((genre) => (
                <TouchableOpacity key={genre} style={[styles.chip, cinemaGenreFilter === genre && styles.chipActive]} onPress={() => setCinemaGenreFilter(genre)}>
                  <Text style={[styles.chipText, cinemaGenreFilter === genre && styles.chipTextActive]}>{genre} ({cinemaGenreCounts[genre] || 0})</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={styles.mutedText}>Hazır havuz: {filteredCinemaPool.length} kayıt</Text>
            <View style={styles.row}>
              <TouchableOpacity style={styles.secondaryButton} onPress={() => setCinemaModalVisible(false)}><Text style={styles.buttonText}>Vazgeç</Text></TouchableOpacity>
              <TouchableOpacity style={styles.primaryButtonFlex} onPress={addCinemaEntries}><Text style={styles.primaryButtonText}>Listeye Aktar</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={Boolean(winnerModal)} transparent animationType="fade" onRequestClose={() => setWinnerModal(null)}>
        <View style={styles.winnerOverlay}>
          <View style={styles.confettiLayer}>
            {Array.from({ length: 42 }).map((_, index) => (
              <View
                key={`confetti-${index}`}
                style={[
                  styles.confetti,
                  {
                    left: `${(index * 23) % 100}%`,
                    top: `${(index * 37) % 78}%`,
                    backgroundColor: WHEEL_COLORS[index % WHEEL_COLORS.length],
                    transform: [{ rotate: `${(index * 31) % 180}deg` }],
                  },
                ]}
              />
            ))}
          </View>
          <View style={styles.winnerDialog}>
            <Text style={styles.winnerRibbon}>Bir kazananımız var!</Text>
            <Text style={styles.winnerName}>{winnerModal}</Text>
            <View style={styles.row}>
              <TouchableOpacity style={styles.secondaryButton} onPress={() => setWinnerModal(null)}><Text style={styles.buttonText}>Kapat</Text></TouchableOpacity>
              <TouchableOpacity style={styles.dangerButtonFlex} onPress={removeWinnerFromEntries}><Text style={styles.buttonText}>Sil</Text></TouchableOpacity>
              <TouchableOpacity style={styles.primaryButtonFlex} onPress={() => { setWinnerModal(null); spinWheel(); }}><Text style={styles.primaryButtonText}>Tekrar çevir</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#050608' },
  inner: { padding: 16, gap: 14, paddingBottom: 40 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 },
  headerIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0d1726', borderWidth: 1, borderColor: '#1f3f68' },
  header: { color: '#fff', fontSize: 28, fontWeight: '900' },
  subHeader: { color: '#8f98a8', marginTop: 2 },
  summaryGrid: { flexDirection: 'row', gap: 10 },
  summaryCard: { flex: 1, backgroundColor: '#101114', borderWidth: 1, borderColor: '#24262c', borderRadius: 14, padding: 12 },
  summaryLabel: { color: '#8f98a8', fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
  summaryValue: { color: '#fff', fontSize: 24, fontWeight: '900', marginTop: 5 },
  card: { backgroundColor: '#0d0e11', borderWidth: 1, borderColor: '#24262c', borderRadius: 18, padding: 14, gap: 12 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  cardTitle: { color: '#fff', fontSize: 18, fontWeight: '900' },
  textArea: { minHeight: 170, borderRadius: 14, padding: 14, color: '#fff', backgroundColor: '#070d16', borderWidth: 1, borderColor: '#183152', textAlignVertical: 'top', fontSize: 16 },
  inputGrid: { flexDirection: 'row', gap: 10 },
  smallInputWrap: { flex: 1 },
  label: { color: '#8f98a8', marginBottom: 6, fontWeight: '700' },
  input: { height: 46, borderRadius: 12, paddingHorizontal: 12, color: '#fff', backgroundColor: '#070d16', borderWidth: 1, borderColor: '#183152', fontSize: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  rowCompact: { flexDirection: 'row', gap: 6, alignItems: 'center', flexShrink: 1, justifyContent: 'flex-end' },
  segmented: { flexDirection: 'row', gap: 8, backgroundColor: '#08090b', borderRadius: 14, padding: 4 },
  segmentButton: { flex: 1, borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  segmentButtonActive: { backgroundColor: '#2f80ed' },
  segmentText: { color: '#a7adba', fontWeight: '800' },
  segmentTextActive: { color: '#fff' },
  primaryButton: { backgroundColor: '#2f80ed', borderRadius: 14, paddingVertical: 14, alignItems: 'center', justifyContent: 'center', shadowColor: '#2f80ed', shadowOpacity: 0.25, shadowRadius: 14 },
  primaryButtonFlex: { flex: 1, backgroundColor: '#2f80ed', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  secondaryButton: { flex: 1, minWidth: 130, backgroundColor: '#1a1b1f', borderWidth: 1, borderColor: '#30333b', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  secondarySmallButton: { backgroundColor: '#1a1b1f', borderWidth: 1, borderColor: '#30333b', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 10 },
  primarySmallButton: { backgroundColor: '#173d70', borderColor: '#2f80ed' },
  dangerSmallButton: { backgroundColor: '#541b1b', borderWidth: 1, borderColor: '#813030', borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12 },
  dangerButtonFlex: { flex: 1, backgroundColor: '#671f1f', borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  iconButton: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#671f1f', alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontWeight: '800', textAlign: 'center' },
  primaryButtonText: { color: '#fff', fontWeight: '900', textAlign: 'center' },
  buttonDisabled: { opacity: 0.55 },
  statusBox: { color: '#dbeafe', backgroundColor: '#0b1627', borderColor: '#234d80', borderWidth: 1, borderRadius: 12, padding: 12, fontWeight: '800' },
  mutedText: { color: '#8f98a8', lineHeight: 20 },
  wheelStage: { alignSelf: 'center', alignItems: 'center', justifyContent: 'flex-end', marginVertical: 8 },
  pointer: { position: 'absolute', top: 0, zIndex: 2, width: 0, height: 0, borderLeftWidth: 16, borderRightWidth: 16, borderTopWidth: 30, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: '#ff4545' },
  wheelEmpty: { alignSelf: 'center', alignItems: 'center', justifyContent: 'center', borderRadius: 999, backgroundColor: '#0a0f16', borderWidth: 1, borderColor: '#24262c' },
  nameCloud: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, maxHeight: 150, overflow: 'hidden' },
  namePill: { color: '#d6d9df', backgroundColor: '#1a1b1f', borderWidth: 1, borderColor: '#30333b', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, fontWeight: '700' },
  resultsGrid: { gap: 12 },
  resultCard: { backgroundColor: '#0d0e11', borderWidth: 1, borderColor: '#24262c', borderRadius: 18, padding: 14, gap: 8 },
  resultText: { color: '#e6f7eb', fontSize: 16, fontWeight: '800' },
  historyItem: { borderWidth: 1, borderColor: '#2b2d34', borderRadius: 14, padding: 12, gap: 8, backgroundColor: '#121316' },
  historyItemSaved: { borderColor: '#2f80ed', backgroundColor: '#0b1627' },
  historyTitle: { color: '#fff', fontWeight: '900' },
  historyMeta: { color: '#9ca3af' },
  savedChip: { color: '#fff', backgroundColor: '#1a1b1f', borderWidth: 1, borderColor: '#30333b', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 7, fontWeight: '800' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'center', padding: 16 },
  modalCard: { backgroundColor: '#101114', borderWidth: 1, borderColor: '#30333b', borderRadius: 18, padding: 16, gap: 12 },
  modalTitle: { color: '#fff', fontSize: 20, fontWeight: '900' },
  genreRow: { maxHeight: 48 },
  chip: { backgroundColor: '#1a1b1f', borderWidth: 1, borderColor: '#30333b', borderRadius: 999, paddingVertical: 9, paddingHorizontal: 12, marginRight: 8 },
  chipActive: { backgroundColor: '#173d70', borderColor: '#2f80ed' },
  chipText: { color: '#d6d9df', fontWeight: '800' },
  chipTextActive: { color: '#fff' },
  winnerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.78)', justifyContent: 'center', padding: 18 },
  confettiLayer: { ...StyleSheet.absoluteFillObject },
  confetti: { position: 'absolute', width: 9, height: 15, borderRadius: 2 },
  winnerDialog: { backgroundColor: '#181a1f', borderRadius: 18, borderWidth: 1, borderColor: '#30333b', overflow: 'hidden' },
  winnerRibbon: { backgroundColor: '#c8102e', color: '#fff', padding: 14, fontSize: 18, fontWeight: '900' },
  winnerName: { color: '#fff', padding: 20, fontSize: 28, lineHeight: 36, fontWeight: '800', textAlign: 'center' },
});
