import { Ionicons } from '@expo/vector-icons';
import { Link } from 'expo-router';
import React, { useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { getFirebaseAuthErrorMessage } from '@/constants/firebaseAuthErrorMessages';
import { uiColors, uiRadius } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';

export default function LoginScreen() {
  const { login, continueAsGuest, forgotPassword } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const handleLogin = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password.trim()) {
      setErrorMessage('E-posta ve şifre alanlarını doldurun.');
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
      Alert.alert('Hata', error?.message || 'Misafir girişi başlatılamadı.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      Alert.alert('Eksik Bilgi', 'Şifre sıfırlama için e-posta alanını doldurun.');
      return;
    }

    setIsLoading(true);
    try {
      await forgotPassword(normalizedEmail);
      Alert.alert('Bağlantı Gönderildi', 'Şifre sıfırlama bağlantısı e-posta adresine gönderildi.');
    } catch {
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AppScreen contentStyle={styles.containerContent}>
      <AppCard style={styles.card}>
        <View style={styles.languageRow}>
          <TouchableOpacity style={[styles.languageChip, language === 'tr' ? styles.languageChipActive : null]} onPress={() => setLanguage('tr')}>
            <Text style={[styles.languageChipText, language === 'tr' ? styles.languageChipTextActive : null]}>TR</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.languageChip, language === 'en' ? styles.languageChipActive : null]} onPress={() => setLanguage('en')}>
            <Text style={[styles.languageChipText, language === 'en' ? styles.languageChipTextActive : null]}>EN</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.title}>{t('login_title')}</Text>
        <Text style={styles.subtitle}>{t('login_subtitle')}</Text>

        <AppInput
          style={styles.input}
          placeholder={t('email')}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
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
          >
            <Ionicons name={isPasswordVisible ? 'eye-off-outline' : 'eye-outline'} size={20} color={uiColors.textSecondary} />
          </TouchableOpacity>
        </View>

        {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}

        <TouchableOpacity onPress={handleForgotPassword} disabled={isLoading} style={styles.forgotPasswordWrap}>
          <Text style={styles.forgotPasswordText}>{t('forgot_password')}</Text>
        </TouchableOpacity>

        <AppButton title={t('login_button')} onPress={handleLogin} loading={isLoading} style={styles.primaryButton} />
        <AppButton title={t('guest_button')} onPress={handleContinueAsGuest} disabled={isLoading} variant="secondary" style={styles.secondaryButton} />

        <View style={styles.footerRow}>
          <Text style={styles.footerText}>{t('no_account')}</Text>
          <Link href="/auth/register" asChild>
            <TouchableOpacity>
              <Text style={styles.linkText}> {t('register_link')}</Text>
            </TouchableOpacity>
          </Link>
        </View>
      </AppCard>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  containerContent: {
    justifyContent: 'center',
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
    fontWeight: '700',
  },
  languageChipTextActive: {
    color: '#FFFFFF',
  },
  title: {
    color: uiColors.textPrimary,
    fontSize: 28,
    fontWeight: '700',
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
    fontWeight: '600',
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
  linkText: {
    color: uiColors.primary,
    fontSize: 14,
    fontWeight: '600',
  },
});
