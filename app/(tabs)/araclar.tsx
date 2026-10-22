import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { uiColors, uiMaxFontSizeMultiplier, uiRadius } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { getStorageItem } from '@/utils/storage';

// "Araçlar" için tip tanımı
interface ToolItem {
  name: { tr: string; en: string };
  path: '/tools/tts' | '/tools/ortalama' | '/tools/metinanaliz' | '/tools/cekilis' | '/tools/krediKartiAsgari' | '/tools/krediKartiGecikme' | '/tools/taksitliNakitAvans' | '/tools/borcHesaplayici' | '/tools/altinDoviz' | '/tools/kitaplik' | '/tools/sinema' | '/tools/arsiv' | '/tools/yedekler';
  icon: keyof typeof Ionicons.glyphMap;
}

// "Araçlar" sekmesine taşınan ekranların listesi
const tools: ToolItem[] = [
  { name: { tr: 'Arşiv', en: 'Archive' }, path: '/tools/arsiv', icon: 'archive-outline' },
  { name: { tr: 'Yedekler', en: 'Backups' }, path: '/tools/yedekler', icon: 'cloud-done-outline' },
  { name: { tr: 'Sinema', en: 'Cinema' }, path: '/tools/sinema', icon: 'film-outline' },
  { name: { tr: 'Çekiliş', en: 'Draw' }, path: '/tools/cekilis', icon: 'shuffle-outline' },
  { name: { tr: 'Kitaplık', en: 'Library' }, path: '/tools/kitaplik', icon: 'library-outline' },
  { name: { tr: 'Metin Okuma (TTS)', en: 'Text to Speech' }, path: '/tools/tts', icon: 'volume-medium-outline' },
  { name: { tr: 'Ortalama Hesaplama', en: 'Average Calculator' }, path: '/tools/ortalama', icon: 'calculator-outline' },
  { name: { tr: 'Metin Analizi', en: 'Text Analysis' }, path: '/tools/metinanaliz', icon: 'text-outline' },
  { name: { tr: 'Kredi Kartı Asgari Ödeme', en: 'Credit Card Minimum Payment' }, path: '/tools/krediKartiAsgari', icon: 'card-outline' },
  { name: { tr: 'Kredi Kartı Gecikme Faizi', en: 'Credit Card Late Interest' }, path: '/tools/krediKartiGecikme', icon: 'alert-circle-outline' },
  { name: { tr: 'Taksitli Nakit Avans', en: 'Installment Cash Advance' }, path: '/tools/taksitliNakitAvans', icon: 'cash-outline' },
  { name: { tr: 'Borç Hesaplayıcı', en: 'Debt Planner' }, path: '/tools/borcHesaplayici', icon: 'wallet-outline' },
  { name: { tr: 'Altın & Döviz', en: 'Gold & FX' }, path: '/tools/altinDoviz', icon: 'trending-up-outline' },
];

export default function AraclarScreen() {
  const router = useRouter();
  const { logout, syncNow, isSyncing, user, isGuest, changePassword, updateProfileName, lastSyncAt, pendingSyncCount, syncError, isOnline, emailVerified, sendVerificationEmail, refreshEmailVerification } = useAuth();
  const [verifyBusy, setVerifyBusy] = useState(false);
  const { language, setLanguage, t, tx } = useLanguage();
  const dateLocale = language === 'en' ? 'en-US' : 'tr-TR';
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
      Alert.alert(tx('Eksik Bilgi', 'Missing Information'), tx('Ad alanı boş olamaz.', 'Name cannot be empty.'));
      return;
    }

    setIsSavingProfileName(true);
    try {
      await updateProfileName(normalizedName);
      setProfileName(normalizedName);
      setProfileNameDraft(normalizedName);
      Alert.alert(tx('Kaydedildi', 'Saved'), tx('Adınız güncellendi.', 'Your name has been updated.'));
    } catch (error: any) {
      Alert.alert(tx('Hata', 'Error'), error?.message || tx('Adınız güncellenemedi.', 'Your name could not be updated.'));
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
          {!isGuest ? <Text style={styles.accountName}>{profileName || tx('Ad belirlenmedi', 'No name set')}</Text> : null}
          <Text style={styles.accountEmail}>{isGuest ? t('guest_session') : user?.email || t('login_title')}</Text>
          {!isGuest && user?.email && !emailVerified ? (
            <View style={styles.verifyBox}>
              <Text style={styles.verifyText}>
                {tx('E-postanı doğrula: çeviri, AhmetGPT, film arama ve hava durumu için gerekecek.', 'Verify your e-mail: needed for translation, AhmetGPT, film search and weather.')}
              </Text>
              <View style={styles.verifyActions}>
                <AppButton
                  title={tx('E-posta gönder', 'Send e-mail')}
                  size="sm"
                  variant="secondary"
                  disabled={verifyBusy}
                  onPress={() => {
                    setVerifyBusy(true);
                    sendVerificationEmail()
                      .then(() => Alert.alert(tx('Gönderildi', 'Sent'), tx('Doğrulama e-postası gönderildi. Gelen kutunu ve spam klasörünü kontrol et.', 'Verification e-mail sent. Check your inbox and spam folder.')))
                      .catch((error: any) => Alert.alert(tx('Hata', 'Error'), error?.message || tx('Gönderilemedi.', 'Could not send.')))
                      .finally(() => setVerifyBusy(false));
                  }}
                />
                <AppButton
                  title={tx('Doğruladım', 'I verified')}
                  size="sm"
                  disabled={verifyBusy}
                  onPress={() => {
                    setVerifyBusy(true);
                    refreshEmailVerification()
                      .then((verified) => Alert.alert(verified ? tx('Teşekkürler', 'Thanks') : tx('Henüz değil', 'Not yet'), verified ? tx('E-posta doğrulandı.', 'E-mail verified.') : tx('Henüz doğrulanmamış görünüyor; e-postadaki bağlantıya tıkladın mı?', 'Not verified yet; did you open the link in the e-mail?')))
                      .catch(() => Alert.alert(tx('Hata', 'Error'), tx('Kontrol edilemedi; internet bağlantını kontrol et.', 'Could not check; check your connection.')))
                      .finally(() => setVerifyBusy(false));
                  }}
                />
              </View>
            </View>
          ) : null}
          {!isGuest ? (
            <View style={[styles.syncStatusBox, (!isOnline || syncError) ? styles.syncStatusWarning : null]}>
              <View style={styles.syncStatusTitleRow}>
                <View style={[styles.syncStatusDot, (!isOnline || syncError) ? styles.syncStatusDotWarning : null]} />
                <Text style={styles.syncStatusTitle}>
                  {!isOnline
                    ? tx('Çevrimdışı', 'Offline')
                    : pendingSyncCount > 0
                      ? tx(`${pendingSyncCount} değişiklik bekliyor`, `${pendingSyncCount} change${pendingSyncCount === 1 ? '' : 's'} pending`)
                      : tx('Bulutla güncel', 'Up to date with cloud')}
                </Text>
              </View>
              <Text style={styles.syncStatusDetail}>
                {syncError || (lastSyncAt
                  ? `${tx('Son senkron', 'Last sync')}: ${new Date(lastSyncAt).toLocaleString(dateLocale)}`
                  : tx('Henüz senkron bilgisi yok', 'No sync info yet'))}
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

        <View style={styles.toolGrid}>
          {tools.map((tool) => {
            const toolName = tx(tool.name.tr, tool.name.en);
            return (
              <TouchableOpacity
                key={tool.path}
                style={styles.toolCard}
                onPress={() => router.push(tool.path)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={toolName}
              >
                <View style={styles.toolIconWrap}>
                  <Ionicons name={tool.icon} size={26} color={uiColors.primary} />
                </View>
                <Text style={styles.toolCardText} numberOfLines={2} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                  {toolName}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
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
            <Text style={styles.menuLabel}>{tx('Adınız', 'Your name')}</Text>
            <AppInput
              style={styles.profileNameInput}
              placeholder={tx('Adınız', 'Your name')}
              autoComplete="name"
              textContentType="name"
              value={profileNameDraft}
              onChangeText={setProfileNameDraft}
              maxLength={40}
              autoCapitalize="words"
              autoCorrect={false}
            />
            <AppButton
              title={isSavingProfileName ? tx('Kaydediliyor...', 'Saving...') : tx('Adı Kaydet', 'Save Name')}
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
  verifyBox: {
    gap: 8,
    padding: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(245, 173, 68, 0.36)',
    backgroundColor: 'rgba(245, 173, 68, 0.1)',
    borderRadius: uiRadius.sm,
  },
  verifyText: {
    color: uiColors.textPrimary,
    fontSize: 13,
    lineHeight: 18,
  },
  verifyActions: {
    flexDirection: 'row',
    gap: 8,
  },
  toolGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  toolCard: {
    width: '48.5%',
    minHeight: 104,
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: uiColors.border,
    padding: 14,
    marginBottom: 12,
    justifyContent: 'space-between',
  },
  toolIconWrap: {
    width: 42,
    height: 42,
    borderRadius: uiRadius.md,
    backgroundColor: 'rgba(10, 111, 245, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  toolCardText: {
    color: uiColors.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 19,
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
