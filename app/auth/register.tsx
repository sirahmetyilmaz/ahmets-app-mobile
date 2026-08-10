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

export default function RegisterScreen() {
  const { register } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const [userName, setUserName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleRegister = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedName = userName.trim().replace(/\s+/g, ' ');
    if (!normalizedName) {
      Alert.alert('Eksik Bilgi', 'Ana sayfada görünecek adınızı yazın.');
      return;
    }
    if (!normalizedEmail || !password.trim()) {
      Alert.alert('Eksik Bilgi', 'E-posta ve şifre alanlarını doldurun.');
      return;
    }
    if (password.length < 6) {
      Alert.alert('Zayıf Şifre', 'Şifre en az 6 karakter olmalı.');
      return;
    }
    if (password !== confirmPassword) {
      Alert.alert('Şifre Hatası', 'Şifreler birbiriyle aynı değil.');
      return;
    }

    setIsLoading(true);
    try {
      await register(normalizedEmail, password, normalizedName);
    } catch (error: any) {
      Alert.alert('Kayıt Hatası', getFirebaseAuthErrorMessage('register', error));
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
        <Text style={styles.title}>{t('register_title')}</Text>
        <Text style={styles.subtitle}>{t('register_subtitle')}</Text>

        <AppInput
          style={styles.input}
          placeholder="Adınız"
          autoCapitalize="words"
          autoCorrect={false}
          value={userName}
          onChangeText={setUserName}
          maxLength={40}
        />

        <AppInput
          style={styles.input}
          placeholder={t('email')}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          value={email}
          onChangeText={setEmail}
        />

        <AppInput
          style={styles.input}
          placeholder={t('password')}
          secureTextEntry
          value={password}
          onChangeText={setPassword}
        />

        <AppInput
          style={styles.input}
          placeholder={t('confirm_password')}
          secureTextEntry
          value={confirmPassword}
          onChangeText={setConfirmPassword}
        />

        <AppButton title={t('register_button')} onPress={handleRegister} loading={isLoading} style={styles.primaryButton} />

        <View style={styles.footerRow}>
          <Text style={styles.footerText}>{t('has_account')}</Text>
          <Link href="/auth/login" asChild>
            <TouchableOpacity>
              <Text style={styles.linkText}> {t('login_link')}</Text>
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
    fontWeight: '600',
  },
});
