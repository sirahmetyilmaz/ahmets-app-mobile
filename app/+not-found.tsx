import { Ionicons } from '@expo/vector-icons';
import { Link, Stack } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';

export default function NotFoundScreen() {
  const { tx } = useLanguage();
  return (
    <>
      <Stack.Screen
        options={{
          title: tx('Sayfa bulunamadı', 'Page not found'),
          headerStyle: { backgroundColor: uiColors.surface },
          headerTintColor: uiColors.textPrimary,
        }}
      />
      <View style={styles.container}>
        <Ionicons name="compass-outline" size={56} color={uiColors.textMuted} />
        <Text style={styles.title} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
          {tx('Bu sayfa mevcut değil.', 'This screen does not exist.')}
        </Text>
        <Link href="/" replace style={styles.link} accessibilityRole="link">
          <Text style={styles.linkText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            {tx('Ana sayfaya dön', 'Go to home screen')}
          </Text>
        </Link>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    backgroundColor: uiColors.background,
  },
  title: {
    marginTop: 16,
    fontSize: 22,
    fontFamily: uiFonts.bold,
    color: uiColors.textPrimary,
    textAlign: 'center',
  },
  link: {
    marginTop: 20,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: uiRadius.md,
    backgroundColor: uiColors.primary,
    overflow: 'hidden',
  },
  linkText: {
    color: uiColors.onPrimary,
    fontSize: 16,
    fontFamily: uiFonts.semibold,
  },
});
