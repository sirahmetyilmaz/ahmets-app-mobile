import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { uiColors } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';

interface AppHeaderProps {
  title: string;
  icon?: keyof typeof Ionicons.glyphMap;
  subtitle?: string;
}

export function AppHeader({ title, icon, subtitle }: AppHeaderProps) {
  const { translateText } = useLanguage();
  return (
    <View style={styles.wrapper}>
      <View style={styles.titleRow}>
        {icon ? <Ionicons name={icon} size={28} color={uiColors.primary} /> : null}
        <Text style={[styles.title, icon ? styles.titleWithIcon : null]}>{translateText(title)}</Text>
      </View>
      {subtitle ? <Text style={styles.subtitle}>{translateText(subtitle)}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginTop: 8,
    marginBottom: 16,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: uiColors.textPrimary,
    fontSize: 30,
    fontWeight: '700',
  },
  titleWithIcon: {
    marginLeft: 10,
  },
  subtitle: {
    marginTop: 8,
    textAlign: 'center',
    color: uiColors.textMuted,
    fontSize: 14,
  },
});
