import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { QuickAccessSections } from '@/components/quickAccess/QuickAccessSections';
import { TabBarEditorModal } from '@/components/quickAccess/TabBarEditorModal';
import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppInput } from '@/components/ui/AppInput';
import { AppScreen } from '@/components/ui/AppScreen';
import { getFirebaseAuthErrorMessage } from '@/constants/firebaseAuthErrorMessages';
import { LEGAL_CONTROLLER } from '@/constants/legalTexts';
import { STACK_TOOLS, TAB_SCREEN_TOOLS } from '@/constants/quickTools';
import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { toggleFavorite, useQuickAccess } from '@/utils/quickAccess';
import { getStorageItem } from '@/utils/storage';

const ALL_TOOLS = [...STACK_TOOLS, ...TAB_SCREEN_TOOLS];
const WEATHER_CITY_KEY = '@HomeScreen:weatherCity';

const parseStoredCity = (raw: string | null) => {
  if (!raw) return '';
  let value = raw;
  if (raw.startsWith('"')) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed === 'string') value = parsed;
    } catch {
      // keep raw value
    }
  }
  return value.trim();
};

function SettingRow({ label, description, children, danger }: { label: string; description?: string; children?: React.ReactNode; danger?: boolean }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, danger ? styles.rowLabelDanger : null]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{label}</Text>
        {description ? <Text style={styles.rowDesc} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{description}</Text> : null}
      </View>
      {children ? <View style={styles.rowAction}>{children}</View> : null}
    </View>
  );
}

const describeDeleteError = (error: unknown) => {
  const code = String((error as { code?: unknown } | null)?.code || '');
  if (code.includes('auth/invalid-credential') || code.includes('auth/wrong-password')) return 'Şifre hatalı.';
  if (code.startsWith('auth/')) return getFirebaseAuthErrorMessage('login', error);
  if (code === 'unavailable') return 'Sunucuya ulaşılamadı; internet bağlantını kontrol edip tekrar dene.';
  return error instanceof Error && !code
    ? error.message
    : 'Hesap silinemedi. Verilerin bu cihazda duruyor ve tekrar buluta yükleniyor; biraz sonra yeniden dene.';
};

/** Hesabı sil: open panel, backup hint, understand checkbox + password, final confirm. */
function DeleteAccountCard() {
  const router = useRouter();
  const { deleteAccount } = useAuth();
  const [open, setOpen] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');

  const close = () => {
    setOpen(false);
    setUnderstood(false);
    setPassword('');
    setError('');
  };

  const run = async () => {
    setBusy(true);
    setError('');
    setProgress('Şifre kontrol ediliyor...');
    try {
      await deleteAccount(password, (deleted, total) => setProgress(`Veriler siliniyor... ${deleted}/${total}`));
      // The auth listener / deleteAccount send the signed-out app to the login screen.
    } catch (deleteError: unknown) {
      setError(describeDeleteError(deleteError));
      setProgress('');
      setBusy(false);
    }
  };

  const submit = () => {
    if (busy) return;
    if (!understood) {
      setError('Devam etmek için onay kutusunu işaretle.');
      return;
    }
    if (!password) {
      setError('Şifreni yaz.');
      return;
    }
    Alert.alert('Hesabı sil', 'Son onay: hesabın ve bütün verilerin kalıcı olarak silinecek. Bu geri alınamaz. Silinsin mi?', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Sil', style: 'destructive', onPress: () => { void run(); } },
    ]);
  };

  return (
    <AppCard style={styles.card}>
      <Text style={styles.cardTitle}>Hesabı sil</Text>
      {!open ? (
        <SettingRow label="Hesabımı sil" description="Hesabın ve buluttaki bütün verilerin kalıcı olarak silinir." danger>
          <AppButton title="Hesabımı sil" size="sm" variant="danger" onPress={() => setOpen(true)} />
        </SettingRow>
      ) : (
        <View style={styles.deleteBox}>
          <Text style={styles.verifyText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            Bu işlem geri alınamaz. Notların, takvimin, listelerin, finans kayıtların, ilaç kayıtların, sohbetlerin ve buluttaki yedeklerin dahil
            her şey silinir; bu cihazdaki kopya da temizlenir. Diğer cihazlarında oturum kapanır.
          </Text>
          <Text style={styles.rowDesc} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            Önce verilerinin bir kopyasını almak istersen{' '}
            <Text style={styles.link} onPress={() => router.push('/tools/yedekler' as Href)}>Yedekler</Text> ekranından indirebilirsin.
          </Text>
          <TouchableOpacity
            style={styles.checkRow}
            activeOpacity={0.7}
            disabled={busy}
            onPress={() => setUnderstood((value) => !value)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: understood, disabled: busy }}
          >
            <Ionicons name={understood ? 'checkbox' : 'square-outline'} size={24} color={understood ? uiColors.danger : uiColors.textSecondary} />
            <Text style={styles.checkText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              Hesabımın ve bütün verilerimin kalıcı olarak silineceğini anlıyorum.
            </Text>
          </TouchableOpacity>
          <AppInput
            placeholder="Şifren"
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            value={password}
            onChangeText={(value) => {
              setPassword(value);
              if (error) setError('');
            }}
          />
          {error ? <Text style={styles.deleteError} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{error}</Text> : null}
          {progress && !error ? <Text style={styles.rowDesc} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{progress}</Text> : null}
          <View style={styles.inlineActions}>
            <AppButton title="Vazgeç" size="sm" variant="secondary" disabled={busy} onPress={close} />
            <AppButton
              title={busy ? 'Siliniyor...' : 'Hesabımı kalıcı olarak sil'}
              size="sm"
              variant="danger"
              disabled={busy || !understood || !password}
              onPress={submit}
            />
          </View>
        </View>
      )}
    </AppCard>
  );
}

export default function AyarlarScreen() {
  const router = useRouter();
  const { logout, syncNow, isSyncing, user, isGuest, changePassword, updateProfileName, lastSyncAt, pendingSyncCount, syncError, isOnline, emailVerified, sendVerificationEmail, refreshEmailVerification } = useAuth();
  const { language, setLanguage, t, tx } = useLanguage();
  const dateLocale = language === 'en' ? 'en-US' : 'tr-TR';
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [profileName, setProfileName] = useState(user?.displayName || '');
  const [profileNameDraft, setProfileNameDraft] = useState(user?.displayName || '');
  const [isEditingName, setIsEditingName] = useState(false);
  const [isSavingProfileName, setIsSavingProfileName] = useState(false);
  const [isTabEditorVisible, setTabEditorVisible] = useState(false);
  const [weatherCity, setWeatherCity] = useState('');
  const { favoriteSet } = useQuickAccess();

  useEffect(() => {
    let isMounted = true;
    const load = async () => {
      const storedName = await getStorageItem('@HomeScreen:userName');
      const city = parseStoredCity(await getStorageItem(WEATHER_CITY_KEY));
      if (!isMounted) return;
      const nextName = storedName || user?.displayName || '';
      setProfileName(nextName);
      setProfileNameDraft(nextName);
      setWeatherCity(city);
    };
    void load();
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
      setIsEditingName(false);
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

  const syncWarning = !isOnline || Boolean(syncError);
  const syncStatus = !isOnline
    ? tx('Çevrimdışı', 'Offline')
    : pendingSyncCount > 0
      ? tx(`${pendingSyncCount} değişiklik bekliyor`, `${pendingSyncCount} change${pendingSyncCount === 1 ? '' : 's'} pending`)
      : tx('Bulutla güncel', 'Up to date with cloud');

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={styles.inner}>
        <AppHeader title={tx('Ayarlar', 'Settings')} icon="settings-outline" />

        <AppCard style={styles.card}>
          <Text style={styles.cardTitle}>{t('account_title')}</Text>
          {isGuest ? (
            <SettingRow label={t('guest_session')} description={tx('Verilerin yalnızca bu cihazda duruyor.', 'Your data stays on this device only.')}>
              <AppButton title={tx('Hesap Oluştur', 'Create Account')} size="sm" onPress={() => router.push('/auth/register')} />
            </SettingRow>
          ) : (
            <>
              <SettingRow label={tx('Ad', 'Name')} description={isEditingName ? undefined : profileName || tx('Ad belirlenmedi', 'No name set')}>
                {!isEditingName ? (
                  <AppButton title={tx('Düzenle', 'Edit')} size="sm" variant="secondary" onPress={() => setIsEditingName(true)} />
                ) : null}
              </SettingRow>
              {isEditingName ? (
                <View style={styles.editBox}>
                  <AppInput
                    placeholder={tx('Adınız', 'Your name')}
                    autoComplete="name"
                    textContentType="name"
                    value={profileNameDraft}
                    onChangeText={setProfileNameDraft}
                    maxLength={40}
                    autoCapitalize="words"
                    autoCorrect={false}
                  />
                  <View style={styles.inlineActions}>
                    <AppButton title={isSavingProfileName ? tx('Kaydediliyor...', 'Saving...') : tx('Kaydet', 'Save')} size="sm" disabled={isSavingProfileName} onPress={handleSaveProfileName} />
                    <AppButton
                      title={tx('Vazgeç', 'Cancel')}
                      size="sm"
                      variant="secondary"
                      disabled={isSavingProfileName}
                      onPress={() => {
                        setProfileNameDraft(profileName);
                        setIsEditingName(false);
                      }}
                    />
                  </View>
                </View>
              ) : null}

              <SettingRow label={tx('E-posta', 'E-mail')} description={user?.email || t('login_title')}>
                {user?.email ? (
                  <View style={[styles.badge, emailVerified ? styles.badgeOk : styles.badgeWarn]}>
                    <Text style={styles.badgeText}>{emailVerified ? tx('Doğrulandı', 'Verified') : tx('Doğrulanmadı', 'Unverified')}</Text>
                  </View>
                ) : null}
              </SettingRow>
              {user?.email && !emailVerified ? (
                <View style={styles.verifyBox}>
                  <Text style={styles.verifyText}>
                    {tx('E-postanı doğrula: çeviri, AhmetGPT, film arama ve hava durumu için gerekecek.', 'Verify your e-mail: needed for translation, AhmetGPT, film search and weather.')}
                  </Text>
                  <View style={styles.inlineActions}>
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
            </>
          )}

          <SettingRow label={t('language')}>
            <View style={styles.inlineActions}>
              <AppButton title="Türkçe" size="sm" variant={language === 'tr' ? 'primary' : 'secondary'} onPress={() => setLanguage('tr')} />
              <AppButton title="English" size="sm" variant={language === 'en' ? 'primary' : 'secondary'} onPress={() => setLanguage('en')} />
            </View>
          </SettingRow>

          {!isGuest ? (
            <>
              <SettingRow label={t('change_password')}>
                <AppButton title={tx('Değiştir', 'Change')} size="sm" variant="secondary" onPress={() => { void changePassword(); }} />
              </SettingRow>
              <SettingRow label={t('logout')} description={tx('Bu cihazdaki oturumu kapatır.', 'Ends the session on this device.')} danger>
                <AppButton title={t('logout')} size="sm" variant="danger" onPress={handleLogout} />
              </SettingRow>
            </>
          ) : null}
        </AppCard>

        {!isGuest ? (
          <AppCard style={styles.card}>
            <Text style={styles.cardTitle}>{tx('Senkron', 'Sync')}</Text>
            <SettingRow label={tx('Durum', 'Status')} description={syncError || undefined}>
              <View style={[styles.badge, syncWarning ? styles.badgeWarn : styles.badgeOk]}>
                <Text style={styles.badgeText}>{syncStatus}</Text>
              </View>
            </SettingRow>
            <SettingRow
              label={tx('Son senkron', 'Last sync')}
              description={lastSyncAt ? new Date(lastSyncAt).toLocaleString(dateLocale) : tx('Henüz senkron bilgisi yok', 'No sync info yet')}
            />
            <SettingRow label={tx('Bekleyen değişiklik', 'Pending changes')} description={String(pendingSyncCount)} />
            <SettingRow label={tx('Şimdi senkronla', 'Sync now')}>
              <AppButton title={isSyncing ? t('backing_up') : tx('Senkronla', 'Sync')} size="sm" disabled={isSyncing} onPress={() => syncNow()} />
            </SettingRow>
            <SettingRow label={tx('Yedekler', 'Backups')} description={tx('Yedekleri görüntüle ve geri yükle.', 'View and restore backups.')}>
              <AppButton title={tx('Aç', 'Open')} size="sm" variant="secondary" onPress={() => router.push('/tools/yedekler' as Href)} />
            </SettingRow>
          </AppCard>
        ) : null}

        <AppCard style={styles.card}>
          <Text style={styles.cardTitle}>{tx('Kişisel', 'Personal')}</Text>
          <SettingRow
            label={tx('Hava durumu konumu', 'Weather location')}
            description={`${weatherCity || tx('Belirlenmedi', 'Not set')} · ${tx('Ana sayfadan değiştirilir', 'Changed from Home')}`}
          >
            <AppButton title={tx('Ana sayfa', 'Home')} size="sm" variant="secondary" onPress={() => router.push('/(tabs)' as Href)} />
          </SettingRow>
          <SettingRow
            label={tx('Doğum günü', 'Birthday')}
            description={tx("Takvimde 'Benim doğum günüm' olarak tutulur", "Kept in Calendar as 'My birthday'")}
          >
            <AppButton title={tx('Takvim', 'Calendar')} size="sm" variant="secondary" onPress={() => router.push('/(tabs)/takvim' as Href)} />
          </SettingRow>
        </AppCard>

        <AppCard style={styles.card}>
          <Text style={styles.cardTitle}>{tx('Hızlı erişim', 'Quick access')}</Text>
          <QuickAccessSections manage />
          <AppButton
            title={tx('Alt menüyü düzenle', 'Edit bottom bar')}
            onPress={() => setTabEditorVisible(true)}
            variant="secondary"
            leftIcon={<Ionicons name="options-outline" size={20} color={uiColors.textPrimary} />}
            style={styles.fullButton}
          />
          <Text style={styles.subTitle}>{tx('Tüm araçlar', 'All tools')}</Text>
          <View style={styles.toolGrid}>
            {ALL_TOOLS.map((tool) => {
              const toolName = tx(tool.name.tr, tool.name.en);
              const pinned = favoriteSet.has(tool.slug);
              return (
                <TouchableOpacity
                  key={tool.slug}
                  style={styles.toolItem}
                  activeOpacity={0.7}
                  onPress={() => { void toggleFavorite(tool.slug); }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: pinned }}
                  accessibilityLabel={pinned ? tx(`${toolName} favorilerden kaldır`, `Remove ${toolName} from favorites`) : tx(`${toolName} favorilere ekle`, `Add ${toolName} to favorites`)}
                >
                  <Ionicons name={tool.icon} size={18} color={uiColors.primary} />
                  <Text style={styles.toolItemText} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{toolName}</Text>
                  <Ionicons name={pinned ? 'star' : 'star-outline'} size={20} color={pinned ? '#F5C542' : uiColors.textSecondary} />
                </TouchableOpacity>
              );
            })}
          </View>
        </AppCard>

        <AppCard style={styles.card}>
          <Text style={styles.cardTitle}>Gizlilik ve yasal</Text>
          <SettingRow label="Aydınlatma Metni" description="Kişisel verilerinin nasıl işlendiği.">
            <AppButton title="Aç" size="sm" variant="secondary" onPress={() => router.push('/auth/gizlilik' as Href)} />
          </SettingRow>
          <SettingRow label="Kullanım Koşulları">
            <AppButton title="Aç" size="sm" variant="secondary" onPress={() => router.push('/auth/kosullar' as Href)} />
          </SettingRow>
          <SettingRow label="Veri talepleri" description={`Verilerinle ilgili talepler için: ${LEGAL_CONTROLLER.email}`}>
            <AppButton title="E-posta" size="sm" variant="secondary" onPress={() => { void Linking.openURL(`mailto:${LEGAL_CONTROLLER.email}`); }} />
          </SettingRow>
        </AppCard>

        {user && !isGuest ? <DeleteAccountCard /> : null}
      </ScrollView>

      <TabBarEditorModal visible={isTabEditorVisible} onClose={() => setTabEditorVisible(false)} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  inner: { paddingBottom: 24 },
  card: { marginBottom: 16 },
  cardTitle: { color: uiColors.textPrimary, fontSize: 17, fontFamily: uiFonts.bold, marginBottom: 6 },
  subTitle: { color: uiColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold, marginTop: 16, marginBottom: 8 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: uiColors.border,
  },
  rowText: { flexGrow: 1, flexShrink: 1, flexBasis: 160, minWidth: 0 },
  rowAction: { flexShrink: 1, maxWidth: '100%' },
  rowLabel: { color: uiColors.textPrimary, fontSize: 14, fontFamily: uiFonts.semibold },
  rowLabelDanger: { color: '#F0605D' },
  rowDesc: { color: uiColors.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 2 },
  editBox: { gap: 8, paddingBottom: 8 },
  inlineActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fullButton: { marginTop: 4 },
  badge: { borderRadius: 999, paddingVertical: 5, paddingHorizontal: 10, borderWidth: 1, maxWidth: '100%' },
  badgeOk: { borderColor: 'rgba(63, 185, 124, 0.4)', backgroundColor: 'rgba(63, 185, 124, 0.12)' },
  badgeWarn: { borderColor: 'rgba(245, 173, 68, 0.4)', backgroundColor: 'rgba(245, 173, 68, 0.12)' },
  badgeText: { color: uiColors.textPrimary, fontSize: 12, fontFamily: uiFonts.bold },
  verifyBox: {
    gap: 8,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(245, 173, 68, 0.36)',
    backgroundColor: 'rgba(245, 173, 68, 0.1)',
    borderRadius: uiRadius.sm,
  },
  deleteBox: { gap: 10, paddingTop: 6 },
  link: { color: uiColors.primary, fontFamily: uiFonts.semibold, textDecorationLine: 'underline' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  checkText: { flex: 1, minWidth: 0, color: uiColors.textPrimary, fontSize: 13, lineHeight: 18 },
  deleteError: { color: uiColors.danger, fontSize: 13, lineHeight: 18 },
  verifyText: { color: uiColors.textPrimary, fontSize: 13, lineHeight: 18 },
  toolGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  toolItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    width: '48.5%',
    backgroundColor: uiColors.surfaceSecondary,
    borderRadius: uiRadius.md,
    borderWidth: 1,
    borderColor: uiColors.border,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  toolItemText: { flex: 1, minWidth: 0, color: uiColors.textPrimary, fontSize: 13, fontFamily: uiFonts.semibold },
});
