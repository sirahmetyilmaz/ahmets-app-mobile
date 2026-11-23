import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React from 'react';
import { Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { AppScreen } from '@/components/ui/AppScreen';
import { LEGAL_CONTROLLER, LEGAL_UPDATED_AT, type LegalSection } from '@/constants/legalTexts';
import { uiColors, uiFonts, uiMaxFontSizeMultiplier } from '@/constants/uiTheme';

export function LegalScreen({ title, sections }: { title: string; sections: LegalSection[] }) {
  const router = useRouter();
  const handleBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/auth/login');
  };

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={styles.inner} showsVerticalScrollIndicator={false}>
        <View style={styles.headerRow}>
          <TouchableOpacity
            onPress={handleBack}
            hitSlop={10}
            style={styles.backButton}
            accessibilityRole="button"
            accessibilityLabel="Geri"
          >
            <Ionicons name="chevron-back" size={22} color={uiColors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.title} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{title}</Text>
        </View>

        <Text style={styles.meta} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>Son güncelleme: {LEGAL_UPDATED_AT}</Text>
        <TouchableOpacity
          onPress={() => { void Linking.openURL(`mailto:${LEGAL_CONTROLLER.email}`); }}
          hitSlop={8}
          accessibilityRole="link"
          accessibilityLabel={`E-posta gönder: ${LEGAL_CONTROLLER.email}`}
        >
          <Text style={styles.link} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{LEGAL_CONTROLLER.email}</Text>
        </TouchableOpacity>

        {sections.map((section, sIndex) => (
          <View key={`${sIndex}-${section.title}`} style={styles.section}>
            <Text style={styles.sectionTitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{section.title}</Text>
            {section.paragraphs?.map((p, i) => (
              <Text key={`p${i}`} style={styles.paragraph} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{p}</Text>
            ))}
            {section.bullets?.map((b, i) => (
              <View key={`b${i}`} style={styles.bulletRow}>
                <Text style={styles.bulletMark} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{'•'}</Text>
                <Text style={styles.bulletText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{b}</Text>
              </View>
            ))}
            {section.after ? <Text style={styles.paragraph} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{section.after}</Text> : null}
          </View>
        ))}
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  inner: { paddingBottom: 32 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  backButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: uiColors.surfaceSecondary,
    borderWidth: 1,
    borderColor: uiColors.border,
  },
  title: { flex: 1, color: uiColors.textPrimary, fontSize: 20, lineHeight: 26, fontFamily: uiFonts.bold },
  meta: { color: uiColors.textSecondary, fontSize: 12, marginTop: 4 },
  link: { color: uiColors.primary, fontSize: 13, fontFamily: uiFonts.semibold, marginTop: 4, marginBottom: 8 },
  section: { marginTop: 16 },
  sectionTitle: { color: uiColors.textPrimary, fontSize: 16, fontFamily: uiFonts.bold, marginBottom: 6 },
  paragraph: { color: uiColors.textSecondary, fontSize: 14, lineHeight: 21, marginBottom: 8 },
  bulletRow: { flexDirection: 'row', gap: 8, marginBottom: 4, paddingRight: 4 },
  bulletMark: { color: uiColors.textSecondary, fontSize: 14, lineHeight: 21 },
  bulletText: { flex: 1, color: uiColors.textSecondary, fontSize: 14, lineHeight: 21 },
});
