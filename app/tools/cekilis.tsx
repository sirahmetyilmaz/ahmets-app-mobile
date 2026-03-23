import { useLanguage } from '@/context/LanguageContext';
import { getStorageItem, getStorageJson, setStorageJson } from '@/utils/storage';
import React, { useEffect, useRef, useState } from 'react';
import {
    Alert,
    Animated,
    Button,
    Dimensions,
    Easing,
    Modal,
    ScrollView,
    StyleSheet, Text,
    TextInput,
    TouchableOpacity,
    View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { G, Path, Text as SvgText } from 'react-native-svg';

const { width: screenWidth } = Dimensions.get('window');
const WHEEL_SIZE = screenWidth * 0.85; // Çarkın boyutu ekran genişliğine göre
const WHEEL_CENTER = WHEEL_SIZE / 2;
const POINTER_SIZE = 30;

// Farklı renkler
const WHEEL_COLORS = ["#FFD700", "#FF6347", "#ADFF2F", "#40E0D0", "#EE82EE", "#FFA500", "#7FFF00", "#DC143C", "#00BFFF", "#FF69B4", "#32CD32", "#FF4500", "#DA70D6", "#8A2BE2", "#FF1493"];

type CekilisPersistedState = {
  drawMode: 'normal' | 'wheel';
  entries: string;
  winnerCount: string;
  backupCount: string;
  winners: string[];
  backups: string[];
  wheelResult: string | null;
};

type CinemaItem = {
  id: string;
  title: string;
  category?: 'Film' | 'Dizi';
  year?: string;
  duration?: string;
  genre?: string;
  imdbRating?: string;
  status?: 'İzleyeceğim' | 'İzliyorum' | 'İzledim';
};

type CinemaDrawType = 'Film' | 'Dizi';
type FilmLengthFilter = 'Tümü' | 'Kısa Film' | 'Uzun Film';

export default function CekilisScreen() {
  const { tx } = useLanguage();
  const CEKILIS_STATE_KEY = '@Cekilis:state';
  const [drawMode, setDrawMode] = useState<'normal' | 'wheel'>('normal'); // 'normal' or 'wheel'
  const [entries, setEntries] = useState('');
  const [winnerCount, setWinnerCount] = useState('1');
  const [backupCount, setBackupCount] = useState('0');
  const [winners, setWinners] = useState<string[]>([]);
  const [backups, setBackups] = useState<string[]>([]);

  // Çark için state'ler
  const [wheelSpinning, setWheelSpinning] = useState(false);
  const [wheelResult, setWheelResult] = useState<string | null>(null);
  const spinValue = useRef(new Animated.Value(0)).current;
  const hasLoadedRef = useRef(false);
  const [isCinemaModalVisible, setCinemaModalVisible] = useState(false);
  const [cinemaTypeFilter, setCinemaTypeFilter] = useState<CinemaDrawType>('Film');
  const [cinemaGenreFilter, setCinemaGenreFilter] = useState('Tümü');
  const [filmLengthFilter, setFilmLengthFilter] = useState<FilmLengthFilter>('Tümü');
  const [cinemaGenreOptions, setCinemaGenreOptions] = useState<string[]>(['Tümü']);
  const [cinemaTypeCounts, setCinemaTypeCounts] = useState<Record<CinemaDrawType, number>>({ Film: 0, Dizi: 0 });
  const [cinemaGenreCounts, setCinemaGenreCounts] = useState<Record<string, number>>({ Tümü: 0 });
  const [cinemaFilmLengthCounts, setCinemaFilmLengthCounts] = useState<Record<FilmLengthFilter, number>>({ Tümü: 0, 'Kısa Film': 0, 'Uzun Film': 0 });

  const parseDurationToMinutes = (duration?: string) => {
    if (!duration) return undefined;
    const lower = duration.toLocaleLowerCase('tr-TR').trim();
    const hourMatch = lower.match(/(\d+)\s*(h|sa|saat)/);
    const minuteMatch = lower.match(/(\d+)\s*(m|min|dk|dakika)/);
    const colonMatch = lower.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);
    if (colonMatch) {
      return (Number(colonMatch[1]) * 60) + Number(colonMatch[2]);
    }
    if (hourMatch || minuteMatch) {
      const hour = hourMatch ? Number(hourMatch[1]) : 0;
      const minute = minuteMatch ? Number(minuteMatch[1]) : 0;
      return (hour * 60) + minute;
    }
    const onlyNumber = lower.match(/^(\d+)$/);
    if (onlyNumber) return Number(onlyNumber[1]);
    return undefined;
  };

  const mapCinemaItemToEntryLine = (item: CinemaItem) => {
    const parts = [
      item.title.trim(),
      item.category ? `[${item.category}]` : '',
      item.year ? `(${item.year})` : '',
      item.genre ? `- ${item.genre}` : '',
      item.imdbRating ? `• IMDb ${item.imdbRating}` : '',
    ].filter(Boolean);
    return parts.join(' ');
  };

  const loadCinemaGenreOptions = async (type: CinemaDrawType) => {
    const cinemaItems = await getStorageJson<CinemaItem[]>('@Sinema:list', []);
    const baseWatchItems = cinemaItems.filter((item) => item?.status === 'İzleyeceğim' && typeof item.title === 'string' && item.title.trim().length > 0);
    setCinemaTypeCounts({
      Film: baseWatchItems.filter((item) => item.category === 'Film').length,
      Dizi: baseWatchItems.filter((item) => item.category === 'Dizi').length,
    });
    const watchItems = cinemaItems.filter(
      (item) =>
        item?.status === 'İzleyeceğim' &&
        item?.category === type &&
        typeof item.title === 'string' &&
        item.title.trim().length > 0
    );
    const genres = new Set<string>();
    const genreCountMap: Record<string, number> = { Tümü: watchItems.length };
    let shortFilmCount = 0;
    let longFilmCount = 0;
    watchItems.forEach((item) => {
      (item.genre || '')
        .split(',')
        .map((token) => token.trim())
        .filter(Boolean)
        .forEach((token) => {
          genres.add(token);
          genreCountMap[token] = (genreCountMap[token] || 0) + 1;
        });
      if (type === 'Film') {
        const durationMinutes = parseDurationToMinutes(item.duration);
        if (durationMinutes) {
          if (durationMinutes < 105) shortFilmCount += 1;
          if (durationMinutes > 105) longFilmCount += 1;
        }
      }
    });
    setCinemaGenreOptions(['Tümü', ...Array.from(genres)]);
    setCinemaGenreCounts(genreCountMap);
    setCinemaFilmLengthCounts({ Tümü: watchItems.length, 'Kısa Film': shortFilmCount, 'Uzun Film': longFilmCount });
  };

  const handleOpenCinemaDrawModal = async () => {
    setCinemaTypeFilter('Film');
    setCinemaGenreFilter('Tümü');
    setFilmLengthFilter('Tümü');
    await loadCinemaGenreOptions('Film');
    setCinemaModalVisible(true);
  };

  const handleApplyCinemaDrawFilters = async () => {
    const cinemaItems = await getStorageJson<CinemaItem[]>('@Sinema:list', []);
    const filteredItems = cinemaItems.filter((item) => {
      if (item?.status !== 'İzleyeceğim') return false;
      if (item?.category !== cinemaTypeFilter) return false;
      if (typeof item.title !== 'string' || item.title.trim().length === 0) return false;
      if (cinemaGenreFilter !== 'Tümü') {
        const tokens = (item.genre || '').toLocaleLowerCase('tr-TR');
        if (!tokens.includes(cinemaGenreFilter.toLocaleLowerCase('tr-TR'))) return false;
      }
      if (cinemaTypeFilter === 'Film' && filmLengthFilter !== 'Tümü') {
        const durationMinutes = parseDurationToMinutes(item.duration);
        if (!durationMinutes) return false;
        if (filmLengthFilter === 'Kısa Film' && durationMinutes >= 105) return false;
        if (filmLengthFilter === 'Uzun Film' && durationMinutes <= 105) return false;
      }
      return true;
    });
    if (filteredItems.length === 0) {
      Alert.alert(tx('Sonuç Yok', 'No Results'), tx('Seçtiğin kriterlere uygun içerik bulunamadı.', 'No content matches selected criteria.'));
      return;
    }
    const importLines = filteredItems.map((item) => {
      const parts = [
        mapCinemaItemToEntryLine(item),
      ].filter(Boolean);
      return parts.join(' ');
    });
    setEntries(importLines.join('\n'));
    setWinners([]);
    setBackups([]);
    setWheelResult(null);
    setCinemaModalVisible(false);
    Alert.alert(tx('Aktarıldı', 'Imported'), `${importLines.length} ${tx('kayıt çekiliş listesine eklendi.', 'entries added to draw list.')}`);
  };

  const handleClearDrawState = () => {
    setEntries('');
    setWinnerCount('1');
    setBackupCount('0');
    setWinners([]);
    setBackups([]);
    setWheelResult(null);
  };

  useEffect(() => {
    const loadSavedState = async () => {
      try {
        const savedStateRaw = await getStorageItem(CEKILIS_STATE_KEY);
        if (!savedStateRaw) return;
        const savedState = JSON.parse(savedStateRaw) as Partial<CekilisPersistedState>;
        if (savedState.drawMode === 'normal' || savedState.drawMode === 'wheel') {
          setDrawMode(savedState.drawMode);
        }
        if (typeof savedState.entries === 'string') setEntries(savedState.entries);
        if (typeof savedState.winnerCount === 'string') setWinnerCount(savedState.winnerCount);
        if (typeof savedState.backupCount === 'string') setBackupCount(savedState.backupCount);
        if (Array.isArray(savedState.winners) && savedState.winners.every((item) => typeof item === 'string')) {
          setWinners(savedState.winners);
        }
        if (Array.isArray(savedState.backups) && savedState.backups.every((item) => typeof item === 'string')) {
          setBackups(savedState.backups);
        }
        if (savedState.wheelResult === null || typeof savedState.wheelResult === 'string') {
          setWheelResult(savedState.wheelResult);
        }
      } catch (error) {
        console.error('Çekiliş verisi yüklenirken hata:', error);
      } finally {
        hasLoadedRef.current = true;
      }
    };

    loadSavedState();
  }, []);

  useEffect(() => {
    if (!hasLoadedRef.current) return;
    const persistState = async () => {
      try {
        const stateToSave: CekilisPersistedState = {
          drawMode,
          entries,
          winnerCount,
          backupCount,
          winners,
          backups,
          wheelResult,
        };
        await setStorageJson(CEKILIS_STATE_KEY, stateToSave);
      } catch (error) {
        console.error('Çekiliş verisi kaydedilirken hata:', error);
      }
    };
    persistState();
  }, [drawMode, entries, winnerCount, backupCount, winners, backups, wheelResult]);

  const drawWinners = () => {
    const entryList = entries.split('\n').filter(entry => entry.trim() !== '');
    const numWinners = parseInt(winnerCount, 10);
    const numBackups = parseInt(backupCount, 10);
    const totalWinners = numWinners + numBackups;

    if (entryList.length === 0) {
      Alert.alert(tx('Hata', 'Error'), tx('Lütfen en az bir isim giriniz.', 'Please enter at least one name.'));
      return;
    }

    if (isNaN(totalWinners) || totalWinners < 1 || totalWinners > entryList.length) {
      Alert.alert('Hata', `Lütfen 1 ile ${entryList.length} arasında toplam kazanan sayısı giriniz.`);
      return;
    }

    setWheelResult(null);
    const newWinners: string[] = [];
    const newBackups: string[] = [];
    const entriesCopy = [...entryList];

    for (let i = 0; i < totalWinners; i++) {
      const randomIndex = Math.floor(Math.random() * entriesCopy.length);
      if (i < numWinners) {
        newWinners.push(entriesCopy[randomIndex]);
      } else {
        newBackups.push(entriesCopy[randomIndex]);
      }
      entriesCopy.splice(randomIndex, 1);
    }

    setWinners(newWinners);
    setBackups(newBackups);
    const summary = newWinners.length > 0 ? `${tx('Kazanan', 'Winner')}: ${newWinners[0]}` : tx('Kazanan bulunamadı', 'No winner found');
    const backupSummary = newBackups.length > 0 ? ` • ${tx('Yedek', 'Backup')}: ${newBackups[0]}` : '';
    setWheelResult(`${summary}${backupSummary}`);
  };

  const getParsedEntries = () => entries.split('\n').filter(entry => entry.trim() !== '');

  const spinWheel = () => {
    const currentEntries = getParsedEntries();
    if (currentEntries.length === 0) {
      Alert.alert(tx('Hata', 'Error'), tx('Lütfen çark için en az bir isim giriniz.', 'Please enter at least one name for wheel.'));
      return;
    }
    if (currentEntries.length === 1) {
      setWinners([currentEntries[0]]);
      setBackups([]);
      setWheelResult(`Kazanan: ${currentEntries[0]}`);
      return;
    }

    setWinners([]);
    setBackups([]);
    setWheelSpinning(true);
    setWheelResult(tx('Çark dönüyor...', 'Wheel is spinning...'));
    spinValue.setValue(0); // Reset spin value

    const numberOfSectors = currentEntries.length;
    const targetWinnerIndex = Math.floor(Math.random() * numberOfSectors);
    const anglePerSector = 360 / numberOfSectors;
    const pointerAngle = 90; // İşaretçinin konumu (12 yönü = 90 derece)

    // Kazanan dilimin işaretçinin altına gelmesi için gereken açı
    // Dilimlerin ortası hedeflenir.
    const targetSectorMidAngle = (targetWinnerIndex * anglePerSector) + (anglePerSector / 2);

    // Çarkın, kazanan dilimin ortası işaretçiye gelecek şekilde ne kadar dönmesi gerektiğini hesapla.
    // Gözlemlenen 180 derecelik kaymayı düzeltmek için, normal hesaplamadan 180 derece çıkarıyoruz
    // (veya +180 ekliyoruz, modulo 360 altında aynı kapıya çıkabilir).
    // Temel formül: (hedefAçı - başlangıçAçısı)
    const rotationToAlignTarget = (pointerAngle - targetSectorMidAngle + 360) % 360;
    const finalRotation = (rotationToAlignTarget - 180 + 360) % 360; // Sistemin 180 derece fazladan döndüğünü varsayarak düzeltme

    const randomSpins = 5 + Math.floor(Math.random() * 5); // 5-9 tam tur
    const totalRotation = (randomSpins * 360) + finalRotation;

    Animated.timing(spinValue, {
      toValue: totalRotation,
      duration: 5000 + Math.random() * 2000, // 5-7 saniye
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true, // Daha iyi performans için
    }).start(() => {
      setWheelSpinning(false);
      const winner = currentEntries[targetWinnerIndex];
      setWinners([winner]);
      setBackups([]);
      setWheelResult(`Kazanan: ${winner}`);
    });
  };

  const renderWheelSectors = () => {
    const currentEntries = getParsedEntries();
    if (currentEntries.length === 0) return null;

    const numberOfSectors = currentEntries.length;
    const anglePerSector = 360 / numberOfSectors;
    const radius = WHEEL_CENTER * 0.9;

    return currentEntries.map((entry, index) => {
      const startAngle = index * anglePerSector;
      const endAngle = (index + 1) * anglePerSector;

      // SVG Path için d attribute'unu oluşturma (dilim)
      const x1 = WHEEL_CENTER + radius * Math.cos(startAngle * Math.PI / 180);
      const y1 = WHEEL_CENTER + radius * Math.sin(startAngle * Math.PI / 180);
      const x2 = WHEEL_CENTER + radius * Math.cos(endAngle * Math.PI / 180);
      const y2 = WHEEL_CENTER + radius * Math.sin(endAngle * Math.PI / 180);
      const largeArcFlag = anglePerSector > 180 ? 1 : 0;

      const pathData = `M${WHEEL_CENTER},${WHEEL_CENTER} L${x1},${y1} A${radius},${radius} 0 ${largeArcFlag},1 ${x2},${y2} Z`;

      // Metin pozisyonu ve rotasyonu
      const textAngle = startAngle + anglePerSector / 2;
      const textRadius = radius * 0.65;
      const textX = WHEEL_CENTER + textRadius * Math.cos(textAngle * Math.PI / 180);
      const textY = WHEEL_CENTER + textRadius * Math.sin(textAngle * Math.PI / 180);

      // Metni kısaltma
      let displayText = entry;
      if (displayText.length > 10) { // Örnek bir uzunluk sınırı
        displayText = displayText.substring(0, 8) + "..";
      }

      return (
        <G key={index}>
          <Path d={pathData} fill={WHEEL_COLORS[index % WHEEL_COLORS.length]} stroke="#333" strokeWidth="1" />
          <SvgText
            x={textX}
            y={textY}
            fontSize="10" // Font boyutunu ayarlayabilirsiniz
            fill="#000000"
            textAnchor="middle"
            alignmentBaseline="middle"
            transform={`rotate(${textAngle + 90}, ${textX}, ${textY})`} // Metni dilime göre döndür
          >
            {displayText}
          </SvgText>
        </G>
      );
    });
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.inner}>
        <Text style={styles.header}>{tx('Çekiliş Yap', 'Run Draw')}</Text>

        <View style={styles.modeSelectionContainer}>
          <TouchableOpacity
            style={[styles.modeButton, drawMode === 'normal' && styles.modeButtonActive]}
            onPress={() => setDrawMode('normal')}
          >
            <Text style={styles.modeButtonText}>{tx('Normal Çekiliş', 'Normal Draw')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeButton, drawMode === 'wheel' && styles.modeButtonActive]}
            onPress={() => setDrawMode('wheel')}
          >
            <Text style={styles.modeButtonText}>{tx('Çarklı Çekiliş', 'Wheel Draw')}</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.label}>{tx('Katılacak İsimler (Her satıra bir tane):', 'Participants (one per line):')}</Text>
        <TextInput
          style={styles.textArea}
          placeholder={`Ahmet\nGizem\nTalha\nMert\nSibel\n...`}
          placeholderTextColor="#666" // Daha sönük bir gri tonu
          multiline={true}
          value={entries}
          onChangeText={setEntries}
        />
        <TouchableOpacity style={styles.importButton} onPress={handleOpenCinemaDrawModal}>
          <Text style={styles.importButtonText}>{tx('Sinema Çekilişi', 'Cinema Draw')}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.clearButton} onPress={handleClearDrawState}>
          <Text style={styles.clearButtonText}>{tx('Çekiliş Alanını Temizle', 'Clear Draw Area')}</Text>
        </TouchableOpacity>
        {wheelResult ? <Text style={styles.wheelResultText}>{wheelResult}</Text> : null}

        {drawMode === 'normal' && (
          <>
            <Text style={styles.label}>{tx('Kazanan Sayısı:', 'Winner Count:')}</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={winnerCount}
              onChangeText={setWinnerCount}
            />

            <Text style={styles.label}>{tx('Yedek Kazanan Sayısı:', 'Backup Winner Count:')}</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={backupCount}
              onChangeText={setBackupCount}
            />

            <Button title={tx('ÇEKİLİŞİ YAP', 'RUN DRAW')} onPress={drawWinners} color="#28a745" />

            {winners.length > 0 && (
              <View style={styles.resultsContainer}>
                <Text style={styles.resultsHeader}>🏆 {tx('Kazananlar:', 'Winners:')}</Text>
                {winners.map((item, index) => (
                  <Text key={`winner-${index}`} style={styles.winnerItem}>{index + 1}. {item}</Text>
                ))}
              </View>
            )}

            {backups.length > 0 && (
              <View style={styles.resultsContainer}>
                <Text style={styles.resultsHeader}>{tx('Yedekler:', 'Backups:')}</Text>
                {backups.map((item, index) => (
                  <Text key={`backup-${index}`} style={styles.backupItem}>{index + 1}. {item}</Text>
                ))}
              </View>
            )}
          </>
        )}

        {drawMode === 'wheel' && (
          <>
            <View style={styles.wheelContainer}>
              <View style={styles.pointerContainer}>
                 {/* İşaretçi (Pointer) - Basit bir üçgen */}
                <View style={styles.pointer} />
              </View>
              <Animated.View
                style={{
                  width: WHEEL_SIZE,
                  height: WHEEL_SIZE,
                  transform: [
                    {
                      rotate: spinValue.interpolate({
                        inputRange: [0, 360],
                        outputRange: ['0deg', '360deg'],
                      }),
                    },
                  ],
                }}
              >
                <Svg height={WHEEL_SIZE} width={WHEEL_SIZE} viewBox={`0 0 ${WHEEL_SIZE} ${WHEEL_SIZE}`}>
                  {renderWheelSectors()}
                </Svg>
              </Animated.View>
            </View>

            <Button title={tx('ÇARKI ÇEVİR', 'SPIN WHEEL')} onPress={spinWheel} disabled={wheelSpinning} color="#007bff" />
          </>
        )}
      </ScrollView>

      <Modal visible={isCinemaModalVisible} transparent animationType="fade" onRequestClose={() => setCinemaModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{tx('Sinema Çekilişi Kriterleri', 'Cinema Draw Criteria')}</Text>
            <Text style={styles.modalLabel}>{tx('İçerik Türü', 'Content Type')}</Text>
            <View style={styles.modalRow}>
              <TouchableOpacity
                style={[styles.modalChip, cinemaTypeFilter === 'Film' && styles.modalChipActive]}
                onPress={async () => {
                  setCinemaTypeFilter('Film');
                  setFilmLengthFilter('Tümü');
                  setCinemaGenreFilter('Tümü');
                  await loadCinemaGenreOptions('Film');
                }}
              >
                <Text style={[styles.modalChipText, cinemaTypeFilter === 'Film' && styles.modalChipTextActive]}>{tx('Film', 'Movie')} ({cinemaTypeCounts.Film})</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalChip, cinemaTypeFilter === 'Dizi' && styles.modalChipActive]}
                onPress={async () => {
                  setCinemaTypeFilter('Dizi');
                  setFilmLengthFilter('Tümü');
                  setCinemaGenreFilter('Tümü');
                  await loadCinemaGenreOptions('Dizi');
                }}
              >
                <Text style={[styles.modalChipText, cinemaTypeFilter === 'Dizi' && styles.modalChipTextActive]}>{tx('Dizi', 'Series')} ({cinemaTypeCounts.Dizi})</Text>
              </TouchableOpacity>
            </View>

            {cinemaTypeFilter === 'Film' ? (
              <>
                <Text style={styles.modalLabel}>{tx('Film Süresi', 'Movie Duration')}</Text>
                <View style={styles.modalRow}>
                  {(['Tümü', 'Kısa Film', 'Uzun Film'] as FilmLengthFilter[]).map((option) => (
                    <TouchableOpacity
                      key={option}
                      style={[styles.modalChip, filmLengthFilter === option && styles.modalChipActive]}
                      onPress={() => setFilmLengthFilter(option)}
                    >
                      <Text style={[styles.modalChipText, filmLengthFilter === option && styles.modalChipTextActive]}>{tx(option, option === 'Tümü' ? 'All' : option === 'Kısa Film' ? 'Short Movie' : 'Long Movie')} ({cinemaFilmLengthCounts[option] ?? 0})</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            ) : null}

            <Text style={styles.modalLabel}>{tx('Tür', 'Genre')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.modalGenreRow}>
              {cinemaGenreOptions.map((genre) => (
                <TouchableOpacity
                  key={genre}
                  style={[styles.modalChip, cinemaGenreFilter === genre && styles.modalChipActive]}
                  onPress={() => setCinemaGenreFilter(genre)}
                >
                  <Text style={[styles.modalChipText, cinemaGenreFilter === genre && styles.modalChipTextActive]}>{genre} ({cinemaGenreCounts[genre] ?? 0})</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <View style={styles.modalActionRow}>
              <TouchableOpacity style={[styles.modalActionButton, styles.modalCancelButton]} onPress={() => setCinemaModalVisible(false)}>
                <Text style={styles.modalActionText}>{tx('Vazgeç', 'Cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalActionButton, styles.modalApplyButton]} onPress={handleApplyCinemaDrawFilters}>
                <Text style={styles.modalActionText}>{tx('Çekilişe Aktar', 'Import to Draw')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#000000',
    },
    modeSelectionContainer: {
        flexDirection: 'row',
        justifyContent: 'space-around',
        marginBottom: 20,
    },
    modeButton: {
        flex: 1,
        paddingVertical: 12,
        marginHorizontal: 5, // Butonlar arası boşluk
        backgroundColor: '#4A4A4A', // Aktif olmayan için daha sönük bir gri
        borderRadius: 5,
        alignItems: 'center',
    },
    modeButtonActive: {
        backgroundColor: '#007AFF', // Aktif olan için canlı mavi (uygulamanın diğer yerlerindeki gibi)
    },
    modeButtonText: {
        color: 'white',
        fontSize: 16,
        fontWeight: '500',
    },
    inner: {
        padding: 24,
    },
    header: {
        fontSize: 28,
        fontWeight: 'bold',
        color: '#FFFFFF',
        textAlign: 'center',
        marginBottom: 20,
        marginTop: 20,
    },
    label: {
        fontSize: 16,
        color: '#999',
        marginBottom: 8,
    },
    input: {
        height: 50,
        backgroundColor: '#1C1C1E',
        color: '#FFFFFF',
        paddingHorizontal: 15,
        borderRadius: 10,
        fontSize: 16,
        marginBottom: 20,
    },
    textArea: {
        height: 150,
        backgroundColor: '#1C1C1E',
        color: '#FFFFFF',
        paddingHorizontal: 15,
        paddingTop: 15,
        borderRadius: 10,
        fontSize: 16,
        textAlignVertical: 'top',
        marginBottom: 20,
    },
    importButton: {
        backgroundColor: '#3949ab',
        borderRadius: 6,
        paddingVertical: 10,
        alignItems: 'center',
        marginBottom: 14,
    },
    importButtonText: {
        color: '#FFFFFF',
        fontWeight: '700',
    },
    clearButton: {
        backgroundColor: '#5a1f1f',
        borderRadius: 6,
        paddingVertical: 10,
        alignItems: 'center',
        marginBottom: 18,
    },
    clearButtonText: {
        color: '#FFFFFF',
        fontWeight: '700',
    },
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'center',
        paddingHorizontal: 16,
    },
    modalCard: {
        backgroundColor: '#1C1C1E',
        borderRadius: 12,
        padding: 14,
    },
    modalTitle: {
        color: '#FFFFFF',
        fontSize: 18,
        fontWeight: '700',
        marginBottom: 10,
    },
    modalLabel: {
        color: '#9E9EA0',
        fontSize: 13,
        marginBottom: 8,
        marginTop: 2,
    },
    modalRow: {
        flexDirection: 'row',
        gap: 8,
        marginBottom: 10,
        flexWrap: 'wrap',
    },
    modalGenreRow: {
        marginBottom: 12,
    },
    modalChip: {
        backgroundColor: '#2C2C2E',
        borderRadius: 999,
        paddingVertical: 7,
        paddingHorizontal: 10,
        borderWidth: 1,
        borderColor: '#3A3A3C',
        marginRight: 8,
    },
    modalChipActive: {
        backgroundColor: '#0A84FF',
        borderColor: '#0A84FF',
    },
    modalChipText: {
        color: '#D1D1D6',
        fontWeight: '600',
        fontSize: 12,
    },
    modalChipTextActive: {
        color: '#FFFFFF',
    },
    modalActionRow: {
        flexDirection: 'row',
        gap: 8,
    },
    modalActionButton: {
        flex: 1,
        borderRadius: 8,
        paddingVertical: 10,
        alignItems: 'center',
    },
    modalCancelButton: {
        backgroundColor: '#4A4A4A',
    },
    modalApplyButton: {
        backgroundColor: '#0A84FF',
    },
    modalActionText: {
        color: '#FFFFFF',
        fontWeight: '700',
    },
    resultsContainer: {
        marginTop: 30,
        backgroundColor: '#1C1C1E',
        borderRadius: 10,
        padding: 20,
    },
    resultsHeader: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#FFFFFF',
        marginBottom: 10,
    },
    winnerItem: {
        fontSize: 18,
        color: '#28a745',
        paddingVertical: 5,
    },
    backupItem: {
        fontSize: 16,
        color: '#28a745', // Asil kazananlarla aynı yeşil renk
        paddingVertical: 5,
    },
    wheelContainer: {
        alignItems: 'center',
        justifyContent: 'center',
        marginVertical: 20,
        position: 'relative', // İşaretçi için
        width: WHEEL_SIZE,
        height: WHEEL_SIZE,
        alignSelf: 'center',
    },
    pointerContainer: {
        position: 'absolute',
        top: -POINTER_SIZE / 2.5, // İşaretçiyi çarkın biraz üstüne konumlandır
        left: WHEEL_SIZE / 2 - POINTER_SIZE / 2,
        zIndex: 1, // Çarkın üzerinde olması için
    },
    pointer: { // Basit bir üçgen işaretçi
        width: 0,
        height: 0,
        backgroundColor: 'transparent',
        borderStyle: 'solid',
        borderLeftWidth: POINTER_SIZE / 2,
        borderRightWidth: POINTER_SIZE / 2,
        borderBottomWidth: POINTER_SIZE,
        borderLeftColor: 'transparent',
        borderRightColor: 'transparent',
        borderBottomColor: 'red',
        transform: [{ rotate: '180deg'}] // Ucu aşağıyı gösterecek şekilde
    },
    wheelResultText: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#FFFFFF',
        textAlign: 'center',
        marginTop: 20,
        padding: 10,
        backgroundColor: '#1C1C1E',
        borderRadius: 5,
    },
});
