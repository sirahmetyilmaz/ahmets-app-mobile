import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { styles } from '@/components/screens/home/HomeScreenStyles';
import { HText } from '@/components/screens/home/HomeText';
import { homeColors } from '@/components/screens/home/homeTheme';
import { getSeasonInfo, translateWeatherDescription, type WeatherData } from '@/components/screens/home/HomeScreenModel';
import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppInput } from '@/components/ui/AppInput';

type TranslateFn = (tr: string, en: string) => string;
export type WeatherSource = 'location' | 'city';

export const getWeatherIconName = (iconCode: string): keyof typeof Ionicons.glyphMap => {
  const mapping: { [key: string]: keyof typeof Ionicons.glyphMap } = {
    '01d': 'sunny-outline', '01n': 'moon-outline', '02d': 'partly-sunny-outline',
    '02n': 'cloudy-night-outline', '03d': 'cloud-outline', '03n': 'cloud-outline',
    '04d': 'cloudy-outline', '04n': 'cloudy-outline', '09d': 'rainy-outline',
    '09n': 'rainy-outline', '10d': 'rainy-outline', '10n': 'rainy-outline',
    '11d': 'thunderstorm-outline', '11n': 'thunderstorm-outline',
    '13d': 'snow-outline', '13n': 'snow-outline', '50d': 'reorder-three-outline',
    '50n': 'reorder-three-outline',
  };
  return mapping[iconCode] || 'help-circle-outline';
};

const formatClockTime = (timestamp: number) => {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

const normalizeHourMinute = (value: string) => value.trim().replace('.', ':');
export const formatHourMinuteInput = (value: string) => {
  const digits = value.replace(/\D/g, '').slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
};
const isValidHourMinute = (value: string) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(value);
const toMinutes = (value: string) => {
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
};

const buildOutingAdvice = (weather: WeatherData | null, startInput: string, endInput: string, tx: TranslateFn) => {
  if (!weather?.hourly?.length) return tx('Saat aralığı için öneri hazırlanıyor...', 'Preparing advice for the time range...');
  const start = normalizeHourMinute(startInput);
  const end = normalizeHourMinute(endInput);
  if (!isValidHourMinute(start) || !isValidHourMinute(end)) {
    return tx('Saatleri SS:DD formatında girin. Örn: 16:00 - 21:00', 'Enter times in HH:MM format. Example: 16:00 - 21:00');
  }
  const startMinutes = toMinutes(start);
  const endMinutes = toMinutes(end);
  const findClosestForecast = (targetMinutes: number) => weather.hourly.reduce((closest, item) => {
    const currentDiff = Math.abs(toMinutes(item.time) - targetMinutes);
    const closestDiff = Math.abs(toMinutes(closest.time) - targetMinutes);
    return currentDiff < closestDiff ? item : closest;
  }, weather.hourly[0]);

  const startForecast = findClosestForecast(startMinutes);
  const endForecast = findClosestForecast(endMinutes);
  // Every forecast hour inside the window (the window may wrap past midnight).
  const windowItems = weather.hourly.filter((item) => {
    const minutes = toMinutes(item.time);
    return endMinutes >= startMinutes
      ? minutes >= startMinutes && minutes <= endMinutes
      : minutes >= startMinutes || minutes <= endMinutes;
  });
  const windowSample = [startForecast, endForecast, ...windowItems];
  const startFeel = Math.round(startForecast.feelsLike);
  const endFeel = Math.round(endForecast.feelsLike);
  const feelDelta = endFeel - startFeel;
  const rainRiskMax = Math.max(...windowSample.map((item) => item.rainProbability || 0));
  const windRiskMax = Math.max(...windowSample.map((item) => item.windSpeed || 0));
  const shouldCarryLayer = feelDelta <= -3 || startFeel - endFeel >= 3 || windRiskMax >= 7;
  const shouldCarryUmbrella = rainRiskMax >= 0.35;

  let advice = tx(`${start} için hissedilen ${startFeel}°C, ${end} için ${endFeel}°C.`, `Feels like ${startFeel}°C at ${start}, ${endFeel}°C at ${end}.`);
  if (shouldCarryLayer) {
    advice += ` ${tx('Dönüşte serinleme ihtimali var, yanına hırka/ince ceket al.', 'It may get cooler on return, bring a cardigan/light jacket.')}`;
  } else if (feelDelta >= 3) {
    advice += ` ${tx('Dönüş daha ılık, katmanları çıkarabileceğin bir kombin yap.', 'Return time is warmer, wear removable layers.')}`;
  } else {
    advice += ` ${tx('Sıcaklık farkı düşük, tek ana katman yeterli.', 'Low temperature difference, one main layer is enough.')}`;
  }
  if (shouldCarryUmbrella) {
    advice += ` ${tx(`Yağış riski (en fazla %${Math.round(rainRiskMax * 100)}) için kompakt şemsiye ekle.`, `Carry a compact umbrella for rain risk (up to ${Math.round(rainRiskMax * 100)}%).`)}`;
  }
  if (windRiskMax >= 7) {
    advice += ` ${tx('Rüzgar güçlü olabilir, dış katmanı rüzgar kesen seç.', 'Wind may be strong, choose a windproof outer layer.')}`;
  }
  return advice;
};

type Props = {
  weather: WeatherData | null;
  loading: boolean;
  error: string | null;
  notice: string | null;
  authRequired: boolean;
  updatedAt: number | null;
  source: WeatherSource | null;
  savedCity: string;
  outfitSuggestion: string | null;
  outingStart: string;
  outingEnd: string;
  plannerOpen: boolean;
  language: 'tr' | 'en';
  tx: TranslateFn;
  onRefresh: () => void;
  onUseLocation: () => void;
  onSaveCity: (city: string) => void;
  onLogin: () => void;
  onChangeOuting: (start: string, end: string) => void;
  onTogglePlanner: () => void;
};

function WeatherSectionComponent({
  weather,
  loading,
  error,
  notice,
  authRequired,
  updatedAt,
  source,
  savedCity,
  outfitSuggestion,
  outingStart,
  outingEnd,
  plannerOpen,
  language,
  tx,
  onRefresh,
  onUseLocation,
  onSaveCity,
  onLogin,
  onChangeOuting,
  onTogglePlanner,
}: Props) {
  const [cityEditorOpen, setCityEditorOpen] = useState(false);
  const [cityInput, setCityInput] = useState('');
  const season = getSeasonInfo(language);
  const current = weather?.current || null;
  const outingAdvice = useMemo(
    () => (plannerOpen ? buildOutingAdvice(weather, outingStart, outingEnd, tx) : ''),
    [outingEnd, outingStart, plannerOpen, tx, weather],
  );

  const saveCity = () => {
    const city = cityInput.trim();
    if (!city) return;
    setCityEditorOpen(false);
    onSaveCity(city);
  };

  return (
    <AppCard style={styles.card}>
      <View style={styles.sectionHeaderRow}>
        <HText style={styles.sectionTitle} accessibilityRole="header">{tx('Hava Durumu', 'Weather')}</HText>
        <View style={styles.headerActions}>
          <View style={styles.seasonChip}>
            <Ionicons name={season.icon} size={14} color={homeColors.accentMuted} />
            <HText style={styles.seasonChipText}>{season.season}</HText>
          </View>
          {!authRequired ? (
            <Pressable
              style={({ pressed }) => [styles.roundButton, pressed ? { opacity: 0.7 } : null]}
              onPress={onRefresh}
              disabled={loading || !source}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={tx('Hava durumunu yenile', 'Refresh weather')}
              accessibilityState={{ disabled: loading || !source, busy: loading }}
            >
              {loading
                ? <ActivityIndicator size="small" color={homeColors.accent} />
                : <Ionicons name="refresh-outline" size={20} color={homeColors.accent} />}
            </Pressable>
          ) : null}
        </View>
      </View>

      {authRequired ? (
        <View style={styles.stateBox}>
          <Ionicons name="log-in-outline" size={22} color={homeColors.accent} />
          <HText style={styles.stateText}>{tx('Hava durumu için giriş yap.', 'Sign in to see the weather.')}</HText>
          <AppButton title={tx('Giriş yap', 'Sign in')} size="sm" onPress={onLogin} />
        </View>
      ) : (
        <>
          <View style={styles.chipWrapRow}>
            <Pressable
              style={({ pressed }) => [[styles.chip, source === 'location' ? styles.chipActive : null], pressed ? { opacity: 0.7 } : null]}
              onPress={() => { setCityEditorOpen(false); onUseLocation(); }}
              accessibilityRole="button"
              accessibilityState={{ selected: source === 'location' }}
            >
              <Ionicons name="locate-outline" size={14} color={source === 'location' ? homeColors.chipActiveText : homeColors.chipText} />
              <HText style={[styles.chipText, source === 'location' ? styles.chipTextActive : null]}>{tx('Konumumu kullan', 'Use my location')}</HText>
            </Pressable>
            <Pressable
              style={({ pressed }) => [[styles.chip, styles.chipShrink, source === 'city' ? styles.chipActive : null], pressed ? { opacity: 0.7 } : null]}
              onPress={() => { setCityInput(savedCity); setCityEditorOpen((open) => !open); }}
              accessibilityRole="button"
              accessibilityState={{ selected: source === 'city', expanded: cityEditorOpen }}
            >
              <Ionicons name="business-outline" size={14} color={source === 'city' ? homeColors.chipActiveText : homeColors.chipText} />
              <HText style={[styles.chipText, source === 'city' ? styles.chipTextActive : null]} numberOfLines={1}>
                {source === 'city' ? savedCity : tx('Şehir seç', 'Choose city')}
              </HText>
            </Pressable>
          </View>
          {cityEditorOpen ? (
            <View style={styles.inlineInputRow}>
              <AppInput
                style={[styles.input, styles.flexInput]}
                placeholder={tx('Şehir (örn. Istanbul)', 'City (e.g. Istanbul)')}
                value={cityInput}
                onChangeText={setCityInput}
                autoCapitalize="words"
                returnKeyType="done"
                onSubmitEditing={saveCity}
              />
              <AppButton title={tx('Kaydet', 'Save')} onPress={saveCity} disabled={!cityInput.trim()} style={styles.inlineButton} />
            </View>
          ) : null}
          {notice ? <HText style={styles.noticeText}>{notice}</HText> : null}
          {error ? (
            <View style={styles.stateBox}>
              <Ionicons name="cloud-offline-outline" size={20} color={homeColors.danger} />
              <HText style={[styles.stateText, styles.errorText]}>{error}</HText>
              <AppButton title={tx('Tekrar dene', 'Try again')} size="sm" variant="secondary" onPress={onRefresh} disabled={loading || !source} />
            </View>
          ) : null}
        </>
      )}

      {current && weather ? (
        <>
          <View style={styles.weatherHero}>
            <Ionicons name={getWeatherIconName(current.icon)} size={44} color={homeColors.accent} />
            <View style={styles.weatherHeroText}>
              <HText style={styles.weatherTemp}>{current.temp}</HText>
              <HText style={styles.weatherDescription} numberOfLines={1}>
                {translateWeatherDescription(current.description, language)}
              </HText>
              <HText style={styles.mutedText} numberOfLines={1}>
                {weather.city}
                {updatedAt ? ` · ${tx(`Son güncelleme ${formatClockTime(updatedAt)}`, `Last updated ${formatClockTime(updatedAt)}`)}` : ''}
              </HText>
            </View>
          </View>
          <View style={styles.weatherTiles}>
            <View style={styles.weatherTile}>
              <HText style={styles.weatherTileLabel}>{tx('Hissedilen', 'Feels like')}</HText>
              <HText style={styles.weatherTileValue}>{`${Math.round(current.feelsLike)}°C`}</HText>
            </View>
            <View style={styles.weatherTile}>
              <HText style={styles.weatherTileLabel}>{tx('Nem', 'Humidity')}</HText>
              <HText style={styles.weatherTileValue}>{`%${Math.round(current.humidity)}`}</HText>
            </View>
            <View style={styles.weatherTile}>
              <HText style={styles.weatherTileLabel}>{tx('Rüzgar', 'Wind')}</HText>
              <HText style={styles.weatherTileValue}>{`${current.windSpeed.toFixed(1)} ${tx('m/sn', 'm/s')}`}</HText>
            </View>
            <View style={styles.weatherTile}>
              <HText style={styles.weatherTileLabel}>{tx('Yağış', 'Rain')}</HText>
              <HText style={styles.weatherTileValue}>{`%${Math.round((current.rainProbability || 0) * 100)}`}</HText>
            </View>
          </View>
          {outfitSuggestion ? (
            <View style={styles.outfitRow}>
              <Ionicons name="shirt-outline" size={18} color={homeColors.success} />
              <HText style={styles.outfitText}>{outfitSuggestion}</HText>
            </View>
          ) : null}
        </>
      ) : null}

      {weather?.hourly?.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hourlyRow} style={styles.hourlyScroll}>
          {weather.hourly.map((item) => (
            <View
              key={item.dt}
              style={styles.hourlyItem}
              accessible
              accessibilityLabel={`${item.time}, ${item.temp}, ${translateWeatherDescription(item.description, language)}, ${tx('yağış', 'rain')} %${Math.round(item.rainProbability * 100)}`}
            >
              <HText style={styles.hourlyTime}>{item.time}</HText>
              <Ionicons name={getWeatherIconName(item.icon)} size={22} color={homeColors.textPrimary} />
              <HText style={styles.hourlyTemp}>{item.temp.replace('°C', '°')}</HText>
              <HText style={styles.hourlyRain}>{`%${Math.round(item.rainProbability * 100)}`}</HText>
            </View>
          ))}
        </ScrollView>
      ) : null}

      {current && weather ? (
        <View style={styles.subsection}>
          <Pressable
            style={({ pressed }) => [styles.disclosureRow, pressed ? { opacity: 0.7 } : null]}
            onPress={onTogglePlanner}
            accessibilityRole="button"
            accessibilityState={{ expanded: plannerOpen }}
          >
            <Ionicons name={plannerOpen ? 'chevron-down' : 'chevron-forward'} size={16} color={homeColors.textMuted} />
            <HText style={styles.disclosureText}>{tx('Dışarı Çıkış Planı', 'Outing Plan')}</HText>
          </Pressable>
          {plannerOpen ? (
            <View style={styles.panel}>
              <View style={styles.inlineInputRow}>
                <AppInput
                  style={[styles.input, styles.flexInput]}
                  placeholder={tx('Çıkış (16:00)', 'Go out (16:00)')}
                  value={outingStart}
                  keyboardType="number-pad"
                  maxLength={5}
                  onChangeText={(value) => onChangeOuting(formatHourMinuteInput(value), outingEnd)}
                  accessibilityLabel={tx('Çıkış saati', 'Departure time')}
                />
                <AppInput
                  style={[styles.input, styles.flexInput]}
                  placeholder={tx('Dönüş (21:00)', 'Return (21:00)')}
                  value={outingEnd}
                  keyboardType="number-pad"
                  maxLength={5}
                  onChangeText={(value) => onChangeOuting(outingStart, formatHourMinuteInput(value))}
                  accessibilityLabel={tx('Dönüş saati', 'Return time')}
                />
              </View>
              <View style={styles.outfitRow}>
                <Ionicons name="walk-outline" size={18} color={homeColors.accent} />
                <HText style={styles.outfitText}>{outingAdvice}</HText>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {!weather && !error && !authRequired ? (
        <HText style={styles.emptyText}>{tx('Hava durumu yükleniyor...', 'Weather is loading...')}</HText>
      ) : null}
    </AppCard>
  );
}

export const WeatherSection = React.memo(WeatherSectionComponent);
