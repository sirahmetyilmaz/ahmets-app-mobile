import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppIconButton } from '@/components/ui/AppIconButton';
import { uiColors, uiFonts, uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';

interface AppHeaderProps {
  title: string;
  icon?: keyof typeof Ionicons.glyphMap;
  subtitle?: string;
  /**
   * Back button visibility. Defaults to automatic: shown on stack screens
   * (e.g. /tools/*) when navigation can go back, never on tab root screens.
   */
  showBack?: boolean;
  onBack?: () => void;
}

type HeaderNavigation = {
  canGoBack: () => boolean;
  goBack: () => void;
  getState: () => { type?: string } | undefined;
};

function useOptionalNavigation(): HeaderNavigation | null {
  try {
    // Throws when rendered outside a navigator; the header then has no back button.
    return useNavigation() as unknown as HeaderNavigation;
  } catch {
    return null;
  }
}

export function AppHeader({ title, icon, subtitle, showBack, onBack }: AppHeaderProps) {
  const { translateText, tx } = useLanguage();
  const navigation = useOptionalNavigation();

  let canGoBack = false;
  let isTabScreen = false;
  try {
    isTabScreen = navigation?.getState()?.type === 'tab';
    canGoBack = Boolean(navigation?.canGoBack());
  } catch {
    canGoBack = false;
  }
  const shouldShowBack = showBack ?? (!isTabScreen && canGoBack);

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (navigation?.canGoBack()) navigation.goBack();
  };

  return (
    <View style={styles.wrapper}>
      <View style={styles.titleRow}>
        {shouldShowBack ? (
          <AppIconButton
            onPress={handleBack}
            accessibilityLabel={tx('Geri', 'Back')}
            style={styles.backButton}
            icon={<Ionicons name="chevron-back" size={26} color={uiColors.textPrimary} />}
          />
        ) : null}
        {icon ? <Ionicons name={icon} size={28} color={uiColors.primary} /> : null}
        <Text
          style={[styles.title, icon ? styles.titleWithIcon : null, shouldShowBack ? styles.titleShrink : null]}
          numberOfLines={shouldShowBack ? 1 : undefined}
          accessibilityRole="header"
          maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
        >
          {translateText(title)}
        </Text>
      </View>
      {subtitle ? (
        <Text style={styles.subtitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
          {translateText(subtitle)}
        </Text>
      ) : null}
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
  backButton: {
    position: 'absolute',
    left: -6,
    zIndex: 1,
  },
  title: {
    color: uiColors.textPrimary,
    fontSize: 30,
    fontFamily: uiFonts.extrabold,
  },
  titleWithIcon: {
    marginLeft: 10,
  },
  titleShrink: {
    flexShrink: 1,
    maxWidth: '72%',
  },
  subtitle: {
    marginTop: 8,
    textAlign: 'center',
    color: uiColors.textMuted,
    fontSize: 14,
    fontFamily: uiFonts.regular,
  },
});
