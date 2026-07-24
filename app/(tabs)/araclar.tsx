import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TouchableOpacity } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { uiColors, uiRadius } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';

// "Araçlar" için tip tanımı
interface ToolItem {
  name: string;
  path: '/tools/tts' | '/tools/ortalama' | '/tools/metinanaliz' | '/tools/cekilis' | '/tools/krediKartiAsgari' | '/tools/krediKartiGecikme' | '/tools/taksitliNakitAvans' | '/tools/kitaplik' | '/tools/sinema' | '/tools/arsiv' | '/tools/yedekler';
  icon: keyof typeof Ionicons.glyphMap;
}

// "Araçlar" sekmesine taşınan ekranların listesi
const tools: ToolItem[] = [
  { name: 'Arşiv', path: '/tools/arsiv', icon: 'archive-outline' },
  { name: 'Yedekler', path: '/tools/yedekler', icon: 'cloud-done-outline' },
  { name: 'Sinema', path: '/tools/sinema', icon: 'film-outline' },
  { name: 'Çekiliş', path: '/tools/cekilis', icon: 'shuffle-outline' },
  { name: 'Kitaplık', path: '/tools/kitaplik', icon: 'library-outline' },
  { name: 'Metin Okuma (TTS)', path: '/tools/tts', icon: 'volume-medium-outline' },
  { name: 'Ortalama Hesaplama', path: '/tools/ortalama', icon: 'calculator-outline' },
  { name: 'Metin Analizi', path: '/tools/metinanaliz', icon: 'text-outline' },
  { name: 'Kredi Kartı Asgari Ödeme', path: '/tools/krediKartiAsgari', icon: 'card-outline' },
  { name: 'Kredi Kartı Gecikme Faizi', path: '/tools/krediKartiGecikme', icon: 'alert-circle-outline' },
  { name: 'Taksitli Nakit Avans', path: '/tools/taksitliNakitAvans', icon: 'cash-outline' },
];

export default function AraclarScreen() {
  const router = useRouter();
  const { logout, syncNow, isSyncing, user, isGuest, changePassword } = useAuth();
  const { language, setLanguage, t, tx, translateText } = useLanguage();
  const [isAccountMenuVisible, setAccountMenuVisible] = useState(false);

  useEffect(() => {
    router.prefetch('/tools/sinema');
    router.prefetch('/tools/kitaplik');
    router.prefetch('/tools/yedekler');
  }, [router]);

  const handleLogout = () => {
    Alert.alert(tx('Çıkış Yap', 'Sign Out'), tx('Hesabından çıkmak istiyor musun?', 'Do you want to sign out of your account?'), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      {
        text: tx('Çıkış Yap', 'Sign Out'),
        style: 'destructive',
        onPress: () => {
          logout().catch((error: any) => {
            Alert.alert(tx('Hata', 'Error'), error?.message || tx('Çıkış yapılırken bir sorun oluştu.', 'An error occurred while signing out.'));
          });
        },
      },
    ]);
  };

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={styles.inner}>
        <AppHeader title={t('tools_title')} icon="apps-outline" />

        <AppCard style={styles.accountBox}>
          <Text style={styles.accountTitle}>{t('account_title')}</Text>
          <Text style={styles.accountEmail}>{isGuest ? t('guest_session') : user?.email || t('login_title')}</Text>
          {isGuest ? (
            <AppButton
              title={tx('Hesap Oluştur ve Buluta Kaydet', 'Create Account and Save to Cloud')}
              onPress={() => router.push('/auth/register')}
              leftIcon={<Ionicons name="person-add-outline" size={20} color={uiColors.textPrimary} />}
              style={styles.accountButton}
            />
          ) : (
            <AppButton
              title={isSyncing ? t('backing_up') : t('backup_now')}
              onPress={() => syncNow()}
              disabled={isSyncing}
              leftIcon={<Ionicons name="cloud-upload-outline" size={20} color={uiColors.textPrimary} />}
              style={styles.accountButton}
            />
          )}
          {!isGuest ? (
            <AppButton
              title={t('account_menu')}
              onPress={() => setAccountMenuVisible(true)}
              variant="secondary"
              leftIcon={<Ionicons name="settings-outline" size={20} color={uiColors.textPrimary} />}
              style={styles.accountButton}
            />
          ) : null}
        </AppCard>

        {tools.map((tool) => (
          <AppButton
            key={tool.path}
            title={translateText(tool.name)}
            onPress={() => router.push(tool.path)}
            variant="secondary"
            style={styles.toolButton}
            leftIcon={<Ionicons name={tool.icon} size={24} color={uiColors.primary} style={styles.icon} />}
            rightIcon={<Ionicons name="chevron-forward-outline" size={22} color="#4A4A4A" />}
          />
        ))}
      </ScrollView>

      <Modal
        visible={isAccountMenuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAccountMenuVisible(false)}
      >
        <TouchableOpacity style={styles.menuOverlay} activeOpacity={1} onPress={() => setAccountMenuVisible(false)}>
          <TouchableOpacity activeOpacity={1} style={styles.menuCard}>
            <Text style={styles.menuTitle}>{t('account_menu')}</Text>
            <Text style={styles.menuLabel}>{t('language')}</Text>
            <TouchableOpacity style={[styles.languageChip, language === 'tr' ? styles.languageChipActive : null]} onPress={() => setLanguage('tr')}>
              <Text style={[styles.languageChipText, language === 'tr' ? styles.languageChipTextActive : null]}>Türkçe</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.languageChip, language === 'en' ? styles.languageChipActive : null]} onPress={() => setLanguage('en')}>
              <Text style={[styles.languageChipText, language === 'en' ? styles.languageChipTextActive : null]}>English</Text>
            </TouchableOpacity>
            <AppButton
              title={t('change_password')}
              variant="secondary"
              leftIcon={<Ionicons name="key-outline" size={20} color={uiColors.textPrimary} />}
              style={styles.accountButton}
              onPress={async () => {
                setAccountMenuVisible(false);
                await changePassword();
              }}
            />
            <AppButton
              title={t('logout')}
              onPress={() => {
                setAccountMenuVisible(false);
                handleLogout();
              }}
              variant="danger"
              leftIcon={<Ionicons name="log-out-outline" size={20} color={uiColors.textPrimary} />}
              style={styles.accountButton}
            />
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  inner: {
    paddingBottom: 24,
  },
  accountBox: {
    marginBottom: 18,
  },
  accountTitle: {
    color: uiColors.textPrimary,
    fontSize: 18,
    fontWeight: '700',
  },
  accountEmail: {
    color: uiColors.textSecondary,
    fontSize: 13,
    marginTop: 6,
    marginBottom: 14,
  },
  accountButton: {
    marginBottom: 10,
  },
  toolButton: {
    backgroundColor: uiColors.surface,
    minHeight: 58,
    paddingHorizontal: 20,
    borderRadius: uiRadius.md,
    marginBottom: 15,
    borderWidth: 1,
    borderColor: uiColors.border,
  },
  icon: {
    marginRight: 8,
  },
  menuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  menuCard: {
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.md,
    padding: 16,
    borderWidth: 1,
    borderColor: uiColors.border,
  },
  menuTitle: {
    color: uiColors.textPrimary,
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 14,
  },
  menuLabel: {
    color: uiColors.textSecondary,
    fontSize: 13,
    marginBottom: 8,
  },
  languageChip: {
    borderWidth: 1,
    borderColor: uiColors.border,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 10,
    backgroundColor: uiColors.surfaceSecondary,
    marginBottom: 8,
  },
  languageChipActive: {
    borderColor: uiColors.primary,
    backgroundColor: uiColors.primary,
  },
  languageChipText: {
    color: uiColors.textSecondary,
    fontWeight: '600',
  },
  languageChipTextActive: {
    color: '#FFFFFF',
  },
});
