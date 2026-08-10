import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { uiColors, uiRadius } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { getStorageItem } from '@/utils/storage';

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
  const { logout, syncNow, isSyncing, user, isGuest, changePassword, updateProfileName, lastSyncAt, pendingSyncCount, syncError, isOnline } = useAuth();
  const { language, setLanguage, t, tx, translateText } = useLanguage();
  const [isAccountMenuVisible, setAccountMenuVisible] = useState(false);
  const [profileName, setProfileName] = useState(user?.displayName || '');
  const [profileNameDraft, setProfileNameDraft] = useState(user?.displayName || '');
  const [isSavingProfileName, setIsSavingProfileName] = useState(false);

  useEffect(() => {
    router.prefetch('/tools/sinema');
    router.prefetch('/tools/kitaplik');
    router.prefetch('/tools/yedekler');
  }, [router]);

  useEffect(() => {
    let isMounted = true;
    const loadProfileName = async () => {
      const storedName = await getStorageItem('@HomeScreen:userName');
      const nextName = storedName || user?.displayName || '';
      if (!isMounted) return;
      setProfileName(nextName);
      setProfileNameDraft(nextName);
    };
    void loadProfileName();
    return () => {
      isMounted = false;
    };
  }, [user?.displayName]);

  const handleSaveProfileName = async () => {
    const normalizedName = profileNameDraft.trim().replace(/\s+/g, ' ');
    if (!normalizedName) {
      Alert.alert('Eksik Bilgi', 'Ad alanı boş olamaz.');
      return;
    }

    setIsSavingProfileName(true);
    try {
      await updateProfileName(normalizedName);
      setProfileName(normalizedName);
      setProfileNameDraft(normalizedName);
      Alert.alert('Kaydedildi', 'Adınız güncellendi.');
    } catch (error: any) {
      Alert.alert('Hata', error?.message || 'Adınız güncellenemedi.');
    } finally {
      setIsSavingProfileName(false);
    }
  };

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
          {!isGuest ? <Text style={styles.accountName}>{profileName || 'Ad belirlenmedi'}</Text> : null}
          <Text style={styles.accountEmail}>{isGuest ? t('guest_session') : user?.email || t('login_title')}</Text>
          {!isGuest ? (
            <View style={[styles.syncStatusBox, (!isOnline || syncError) ? styles.syncStatusWarning : null]}>
              <View style={styles.syncStatusTitleRow}>
                <View style={[styles.syncStatusDot, (!isOnline || syncError) ? styles.syncStatusDotWarning : null]} />
                <Text style={styles.syncStatusTitle}>
                  {!isOnline ? 'Çevrimdışı' : pendingSyncCount > 0 ? `${pendingSyncCount} değişiklik bekliyor` : 'Bulutla güncel'}
                </Text>
              </View>
              <Text style={styles.syncStatusDetail}>
                {syncError || (lastSyncAt ? `Son senkron: ${new Date(lastSyncAt).toLocaleString('tr-TR')}` : 'Henüz senkron bilgisi yok')}
              </Text>
            </View>
          ) : null}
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
            <Text style={styles.menuLabel}>Adınız</Text>
            <AppInput
              style={styles.profileNameInput}
              placeholder="Adınız"
              value={profileNameDraft}
              onChangeText={setProfileNameDraft}
              maxLength={40}
              autoCapitalize="words"
              autoCorrect={false}
            />
            <AppButton
              title={isSavingProfileName ? 'Kaydediliyor...' : 'Adı Kaydet'}
              onPress={handleSaveProfileName}
              disabled={isSavingProfileName}
              variant="secondary"
              leftIcon={<Ionicons name="person-outline" size={20} color={uiColors.textPrimary} />}
              style={styles.accountButton}
            />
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
  accountName: {
    color: uiColors.textPrimary,
    fontSize: 15,
    fontWeight: '800',
    marginTop: 8,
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
  syncStatusBox: {
    marginTop: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(63, 185, 124, 0.28)',
    backgroundColor: 'rgba(63, 185, 124, 0.08)',
    borderRadius: uiRadius.sm,
  },
  syncStatusWarning: {
    borderColor: 'rgba(245, 173, 68, 0.32)',
    backgroundColor: 'rgba(245, 173, 68, 0.08)',
  },
  syncStatusTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  syncStatusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#3FB97C',
  },
  syncStatusDotWarning: {
    backgroundColor: '#F5AD44',
  },
  syncStatusTitle: {
    color: uiColors.textPrimary,
    fontSize: 12,
    fontWeight: '800',
  },
  syncStatusDetail: {
    color: uiColors.textSecondary,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 4,
  },
  profileNameInput: {
    marginBottom: 10,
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
