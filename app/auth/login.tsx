import { Ionicons } from '@expo/vector-icons';
import { Link, useRouter, type Href } from 'expo-router';
import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { getFirebaseAuthErrorMessage } from '@/constants/firebaseAuthErrorMessages';
import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';

export default function LoginScreen() {
  const router = useRouter();
  const { login, continueAsGuest, forgotPassword } = useAuth();
  const { language, setLanguage, t, tx } = useLanguage();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const handleLogin = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password.trim()) {
      setErrorMessage(tx('E-posta ve şifre alanlarını doldurun.', 'Please fill in the email and password fields.'));
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    try {
      await login(normalizedEmail, password);
    } catch (error: any) {
      setPassword('');
      setErrorMessage(getFirebaseAuthErrorMessage('login', error));
    } finally {
      setIsLoading(false);
    }
  };

  const handleContinueAsGuest = async () => {
    setIsLoading(true);
    try {
      await continueAsGuest();
    } catch (error: any) {
      Alert.alert(tx('Hata', 'Error'), error?.message || tx('Misafir girişi başlatılamadı.', 'Could not start guest session.'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      Alert.alert(tx('Eksik Bilgi', 'Missing Information'), tx('Şifre sıfırlama için e-posta alanını doldurun.', 'Enter your email address to reset your password.'));
      return;
    }

    setIsLoading(true);
    try {
      await forgotPassword(normalizedEmail);
      Alert.alert(tx('Bağlantı Gönderildi', 'Link Sent'), tx('Şifre sıfırlama bağlantısı e-posta adresine gönderildi.', 'A password reset link has been sent to your email address.'));
    } catch (error: unknown) {
      // AuthContext already shows an alert for reset failures; also keep the reason
      // visible inline under the form instead of silently swallowing it.
      setErrorMessage(getFirebaseAuthErrorMessage('forgotPassword', error));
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
            <Text style={styles.title} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{t('login_title')}</Text>
            <Text style={styles.subtitle} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{t('login_subtitle')}</Text>

            <AppInput
              style={styles.input}
              placeholder={t('email')}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              value={email}
              onChangeText={(value) => {
                setEmail(value);
                if (errorMessage) setErrorMessage('');
              }}
              returnKeyType="next"
            />

            <View style={styles.passwordInputWrap}>
              <AppInput
                style={[styles.input, styles.passwordInput]}
                placeholder={t('password')}
                secureTextEntry={!isPasswordVisible}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="password"
                textContentType="password"
                value={password}
                onChangeText={(value) => {
                  setPassword(value);
                  if (errorMessage) setErrorMessage('');
                }}
                returnKeyType="go"
                onSubmitEditing={handleLogin}
              />
              <TouchableOpacity
                style={styles.passwordVisibilityButton}
                onPress={() => setIsPasswordVisible((prev) => !prev)}
                disabled={isLoading}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={isPasswordVisible ? tx('Şifreyi gizle', 'Hide password') : tx('Şifreyi göster', 'Show password')}
              >
                <Ionicons name={isPasswordVisible ? 'eye-off-outline' : 'eye-outline'} size={20} color={uiColors.textSecondary} />
              </TouchableOpacity>
            </View>

            {errorMessage ? <Text style={styles.errorText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{errorMessage}</Text> : null}

            <TouchableOpacity onPress={handleForgotPassword} disabled={isLoading} style={styles.forgotPasswordWrap} hitSlop={8} accessibilityRole="button">
              <Text style={styles.forgotPasswordText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{t('forgot_password')}</Text>
            </TouchableOpacity>

            <AppButton title={t('login_button')} onPress={handleLogin} loading={isLoading} style={styles.primaryButton} />
            <AppButton title={t('guest_button')} onPress={handleContinueAsGuest} disabled={isLoading} variant="secondary" style={styles.secondaryButton} />

            <View style={styles.footerRow}>
              <Text style={styles.footerText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{t('no_account')}</Text>
              <Link href="/auth/register" asChild>
                <TouchableOpacity hitSlop={8} accessibilityRole="link">
                  <Text style={styles.linkText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}> {t('register_link')}</Text>
                </TouchableOpacity>
              </Link>
            </View>

            <View style={styles.legalRow}>
              <TouchableOpacity hitSlop={8} accessibilityRole="link" onPress={() => router.push('/auth/gizlilik' as Href)}>
                <Text style={styles.legalLink} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>Gizlilik</Text>
              </TouchableOpacity>
              <Text style={styles.legalSep} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}> · </Text>
              <TouchableOpacity hitSlop={8} accessibilityRole="link" onPress={() => router.push('/auth/kosullar' as Href)}>
                <Text style={styles.legalLink} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>Kullanım Koşulları</Text>
              </TouchableOpacity>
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
  passwordInputWrap: {
    position: 'relative',
  },
  passwordInput: {
    paddingRight: 46,
  },
  passwordVisibilityButton: {
    position: 'absolute',
    right: 12,
    top: 12,
  },
  primaryButton: {
    marginTop: 2,
  },
  secondaryButton: {
    marginTop: 10,
  },
  forgotPasswordWrap: {
    alignSelf: 'flex-end',
    marginTop: -2,
    marginBottom: 10,
  },
  forgotPasswordText: {
    color: uiColors.primary,
    fontSize: 13,
    fontFamily: uiFonts.semibold,
  },
  errorText: {
    color: uiColors.danger,
    fontSize: 13,
    marginBottom: 8,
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
  legalRow: {
    marginTop: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  legalLink: {
    color: uiColors.textSecondary,
    fontSize: 12,
    fontFamily: uiFonts.semibold,
  },
  legalSep: {
    color: uiColors.textSecondary,
    fontSize: 12,
  },
  linkText: {
    color: uiColors.primary,
    fontSize: 14,
    fontFamily: uiFonts.semibold,
  },
});
