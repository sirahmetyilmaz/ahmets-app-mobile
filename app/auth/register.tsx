import { Ionicons } from '@expo/vector-icons';
import { Link, useRouter, type Href } from 'expo-router';
import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { getFirebaseAuthErrorMessage } from '@/constants/firebaseAuthErrorMessages';
import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';

export default function RegisterScreen() {
  const { register } = useAuth();
  const { language, setLanguage, t, tx } = useLanguage();
  const [userName, setUserName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const router = useRouter();

  const handleRegister = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedName = userName.trim().replace(/\s+/g, ' ');
    if (!normalizedName) {
      Alert.alert(tx('Eksik Bilgi', 'Missing Information'), tx('Ana sayfada görünecek adınızı yazın.', 'Enter the name to show on the home screen.'));
      return;
    }
    if (!normalizedEmail || !password.trim()) {
      Alert.alert(tx('Eksik Bilgi', 'Missing Information'), tx('E-posta ve şifre alanlarını doldurun.', 'Please fill in the email and password fields.'));
      return;
    }
    if (password.length < 6) {
      Alert.alert(tx('Zayıf Şifre', 'Weak Password'), tx('Şifre en az 6 karakter olmalı.', 'Password must be at least 6 characters.'));
      return;
    }
    if (password !== confirmPassword) {
      Alert.alert(tx('Şifre Hatası', 'Password Error'), tx('Şifreler birbiriyle aynı değil.', 'Passwords do not match.'));
      return;
    }

    if (!consentChecked) {
      Alert.alert(tx('Onay Gerekli', 'Consent Required'), 'Kayıt için Aydınlatma Metni ve Kullanım Koşulları onayını işaretleyin.');
      return;
    }

    setIsLoading(true);
    try {
      await register(normalizedEmail, password, normalizedName);
    } catch (error: any) {
      Alert.alert(tx('Kayıt Hatası', 'Registration Error'), getFirebaseAuthErrorMessage('register', error));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AppScreen contentStyle={styles.containerContent}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <AppCard style={styles.card}>
            <View style={styles.languageRow}>
              <TouchableOpacity
                style={[styles.languageChip, language === 'tr' ? styles.languageChipActive : null]}
                onPress={() => setLanguage('tr')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Türkçe"
                accessibilityState={{ selected: language === 'tr' }}
              >
                <Text style={[styles.languageChipText, language === 'tr' ? styles.languageChipTextActive : null]}>TR</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.languageChip, language === 'en' ? styles.languageChipActive : null]}
                onPress={() => setLanguage('en')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="English"
                accessibilityState={{ selected: language === 'en' }}
              >
                <Text style={[styles.languageChipText, language === 'en' ? styles.languageChipTextActive : null]}>EN</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.title} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{t('register_title')}</Text>
            <Text style={styles.subtitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{t('register_subtitle')}</Text>

            <AppInput
              style={styles.input}
              placeholder={tx('Adınız', 'Your name')}
              autoCapitalize="words"
              autoCorrect={false}
              autoComplete="name"
              textContentType="name"
              value={userName}
              onChangeText={setUserName}
              maxLength={40}
              returnKeyType="next"
            />

            <AppInput
              style={styles.input}
              placeholder={t('email')}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              value={email}
              onChangeText={setEmail}
              returnKeyType="next"
            />

            <AppInput
              style={styles.input}
              placeholder={t('password')}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              textContentType="newPassword"
              value={password}
              onChangeText={setPassword}
              returnKeyType="next"
            />

            <AppInput
              style={styles.input}
              placeholder={t('confirm_password')}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              textContentType="newPassword"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              returnKeyType="go"
              onSubmitEditing={handleRegister}
            />

            <View style={styles.consentRow}>
              <Pressable
                onPress={() => setConsentChecked((prev) => !prev)}
                hitSlop={8}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: consentChecked }}
                accessibilityLabel="Aydınlatma Metni ve Kullanım Koşulları onayı"
                style={[styles.checkbox, consentChecked ? styles.checkboxChecked : null]}
              >
                {consentChecked ? <Ionicons name="checkmark" size={16} color={uiColors.onPrimary} /> : null}
              </Pressable>
              <Text style={styles.consentText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                <Text style={styles.consentLink} onPress={() => router.push('/auth/gizlilik' as Href)} accessibilityRole="link">Aydınlatma Metni</Text>
                {'’ni okudum ve '}
                <Text style={styles.consentLink} onPress={() => router.push('/auth/kosullar' as Href)} accessibilityRole="link">Kullanım Koşulları</Text>
                {'’nı kabul ediyorum. Girdiğim verilerin (ilaç gibi sağlıkla ilgili bilgiler dahil) hizmet için yurt dışındaki sunucularda işlenmesine açık rıza veriyorum.'}
              </Text>
            </View>

            <AppButton title={t('register_button')} onPress={handleRegister} loading={isLoading} style={styles.primaryButton} />

            <View style={styles.footerRow}>
              <Text style={styles.footerText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{t('has_account')}</Text>
              <Link href="/auth/login" asChild>
                <TouchableOpacity hitSlop={8} accessibilityRole="link">
                  <Text style={styles.linkText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}> {t('login_link')}</Text>
                </TouchableOpacity>
              </Link>
            </View>
          </AppCard>
        </ScrollView>
      </KeyboardAvoidingView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  containerContent: {
    justifyContent: 'center',
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingVertical: 16,
  },
  card: {
    borderRadius: uiRadius.xl,
    padding: 20,
  },
  languageRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginBottom: 10,
  },
  languageChip: {
    borderWidth: 1,
    borderColor: uiColors.border,
    borderRadius: 14,
    paddingVertical: 4,
    paddingHorizontal: 9,
    backgroundColor: uiColors.surfaceSecondary,
  },
  languageChipActive: {
    borderColor: uiColors.primary,
    backgroundColor: uiColors.primary,
  },
  languageChipText: {
    color: uiColors.textSecondary,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  languageChipTextActive: {
    color: uiColors.onPrimary,
  },
  title: {
    color: uiColors.textPrimary,
    fontSize: 28,
    fontFamily: uiFonts.bold,
    marginBottom: 8,
  },
  subtitle: {
    color: uiColors.textSecondary,
    fontSize: 14,
    marginBottom: 20,
  },
  input: {
    marginBottom: 12,
  },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginTop: 4,
    marginBottom: 6,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: uiColors.border,
    backgroundColor: uiColors.surfaceSecondary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxChecked: {
    borderColor: uiColors.primary,
    backgroundColor: uiColors.primary,
  },
  consentText: {
    flex: 1,
    color: uiColors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
  consentLink: {
    color: uiColors.primary,
    fontFamily: uiFonts.semibold,
  },
  primaryButton: {
    marginTop: 6,
  },
  footerRow: {
    marginTop: 18,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  footerText: {
    color: uiColors.textSecondary,
    fontSize: 14,
  },
  linkText: {
    color: uiColors.primary,
    fontSize: 14,
    fontFamily: uiFonts.semibold,
  },
});
