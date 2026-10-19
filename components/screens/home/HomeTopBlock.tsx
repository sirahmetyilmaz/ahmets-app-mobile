import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, View } from 'react-native';

import { CountdownRemainingText } from '@/components/screens/home/CountdownRemainingText';
import { styles } from '@/components/screens/home/HomeScreenStyles';
import { HText } from '@/components/screens/home/HomeText';
import { homeColors } from '@/components/screens/home/homeTheme';

type TranslateFn = (tr: string, en: string) => string;

type Props = {
  title: string;
  dateLine: string;
  subtitle: string;
  birthdayText: string | null;
  weatherChip: { icon: keyof typeof Ionicons.glyphMap; temp: string; city: string } | null;
  nearestCountdown: { title: string; targetDate: Date } | null;
  active: boolean;
  tx: TranslateFn;
  onPressWeather: () => void;
  onPressCountdown: () => void;
};

function HomeTopBlockComponent({
  title,
  dateLine,
  subtitle,
  birthdayText,
  weatherChip,
  nearestCountdown,
  active,
  tx,
  onPressWeather,
  onPressCountdown,
}: Props) {
  return (
    <View style={styles.topBlock}>
      <View style={styles.topTitleRow}>
        <Ionicons name="home-outline" size={26} color={homeColors.primary} />
        <HText style={styles.topTitle} accessibilityRole="header">{title}</HText>
      </View>
      <HText style={styles.topDate}>{dateLine}</HText>
      {birthdayText ? (
        <View style={styles.birthdayBanner}>
          <Ionicons name="gift-outline" size={18} color={homeColors.warning} />
          <HText style={styles.birthdayText}>{birthdayText}</HText>
        </View>
      ) : subtitle ? (
        <HText style={styles.topSubtitle}>{subtitle}</HText>
      ) : null}
      {weatherChip || nearestCountdown ? (
        <View style={styles.topChipsRow}>
          {weatherChip ? (
            <Pressable
              style={({ pressed }) => [styles.topChip, pressed ? styles.pressed : null]}
              onPress={onPressWeather}
              accessibilityRole="button"
              accessibilityLabel={tx(`Hava durumu: ${weatherChip.temp}, ${weatherChip.city}`, `Weather: ${weatherChip.temp}, ${weatherChip.city}`)}
            >
              <Ionicons name={weatherChip.icon} size={16} color={homeColors.accent} />
              <HText style={styles.topChipStrong}>{weatherChip.temp}</HText>
              <HText style={styles.topChipText} numberOfLines={1}>{weatherChip.city}</HText>
            </Pressable>
          ) : null}
          {nearestCountdown ? (
            <Pressable
              style={({ pressed }) => [styles.topChip, styles.topChipShrink, pressed ? styles.pressed : null]}
              onPress={onPressCountdown}
              accessibilityRole="button"
              accessibilityLabel={tx(`En yakın geri sayım: ${nearestCountdown.title}`, `Nearest countdown: ${nearestCountdown.title}`)}
            >
              <Ionicons name="hourglass-outline" size={16} color={homeColors.accent} />
              <CountdownRemainingText targetDate={nearestCountdown.targetDate} active={active} tx={tx} variant="short" style={styles.topChipStrong} />
              <HText style={styles.topChipText} numberOfLines={1}>{nearestCountdown.title}</HText>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export const HomeTopBlock = React.memo(HomeTopBlockComponent);
