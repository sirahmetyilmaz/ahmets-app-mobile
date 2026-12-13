import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { saveTextFile } from '@/components/screens/notes/saveTextFile';
import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { useSnackbar } from '@/components/ui/Snackbar';
import { SYNC_STORAGE_KEYS } from '@/constants/syncStorageKeys';
import { uiColors, uiGroupColors, uiRadius, uiSpacing, uiFonts } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  clearManagedLocalSnapshot,
  compareStorageSnapshots,
  createManagedLocalSnapshot,
  createRestorableBackup,
  fetchRestorableBackups,
  fetchRestorableBackupSnapshot,
  getStorageKeyLabel,
  hasSnapshotData,
  restoreSnapshotToCloud,
  validateStorageSnapshot,
  writeManagedLocalSnapshot,
  type RestorableBackupSummary,
  type SnapshotComparison,
  type StorageSnapshot,
  type SyncDecisionEntry,
} from '@/utils/cloudSync';
import { notifyCloudDataUpdated } from '@/utils/storage';

type RestorePreview = {
  title: string;
  reason: string;
  snapshot: StorageSnapshot;
  comparison: SnapshotComparison;
};

const COUNT_LABELS: [string, string, string][] = [
  ['@Sinema:list', 'Sinema', 'Cinema'],
  ['@Kitaplik:books', 'Kitaplık', 'Library'],
  ['@Games:list', 'Oyunlar', 'Games'],
  ['@HomeScreen:weeklyChecklist', 'Checklist', 'Checklist'],
  ['@TakvimScreen:customEvents', 'Takvim', 'Calendar'],
  ['@AhmetApp:notesArray', 'Notlar', 'Notes'],
  ['@CeviriScreen:learnedWords', 'Kelimeler', 'Words'],
  ['@AhmetGPT:chats', 'Sohbetler', 'Chats'],
  ['@Archive:items', 'Arşiv', 'Archive'],
];

// ---------------------------------------------------------------------------------------------
// Backup reason labels — ONE table, identical in the web app (src/pages/BackupsPage.tsx).
// Covers every reason code written by either app's sync engine; unknown codes show the raw code.
// ---------------------------------------------------------------------------------------------
const BACKUP_REASON_LABELS: Record<string, [string, string]> = {
  'manual-local-backup': ['Manuel yedek', 'Manual backup'],
  'manual-restore': ['Manuel geri yükleme', 'Manual restore'],
  backup: ['Yedek', 'Backup'],
  'pre-upload': ['Buluta yükleme öncesi otomatik yedek', 'Automatic backup before upload'],
  'pre-cloud-hydration-local': ['Buluttan veri almadan önce cihaz yedeği', 'Device backup before cloud download'],
  'pre-hydration-shrink': ['Veri azalmasına karşı koruma yedeği', 'Safety backup against data shrink'],
  'legacy-appData-migration': ['Eski veri düzeninden taşıma yedeği', 'Legacy data migration backup'],
  'storage-set': ['Değişiklik sonrası otomatik yedek', 'Automatic backup after a change'],
  'storage-change': ['Değişiklik sonrası otomatik yedek', 'Automatic backup after a change'],
  'storage-remove': ['Silme sonrası otomatik yedek', 'Automatic backup after a removal'],
  'follow-up': ['Ardışık senkron sırasında otomatik yedek', 'Automatic backup during a follow-up sync'],
  'post-hydration': ['Buluttan veri aldıktan sonra otomatik yedek', 'Automatic backup after cloud download'],
  'visibility-hidden': ['Sekme arka plana alınırken otomatik yedek', 'Automatic backup when the tab was hidden'],
  'app-background-sync': ['Uygulama arka plana alınırken otomatik yedek', 'Automatic backup when the app went to background'],
  'logout-flush': ['Çıkış yapmadan önce otomatik yedek', 'Automatic backup before signing out'],
  'logout-sync': ['Çıkış yapmadan önce otomatik yedek', 'Automatic backup before signing out'],
  'initial-seed': ['İlk senkron yedeği', 'Initial sync backup'],
  'initial-seed-after-user-change': ['Hesap değişikliği sonrası ilk senkron yedeği', 'Initial sync backup after account change'],
  'seed-from-guest-local': ['Misafir verisiyle ilk senkron yedeği', 'Initial sync backup from guest data'],
  'pending-local-sync': ['Bekleyen değişiklikler senkronlanırken otomatik yedek', 'Automatic backup while syncing pending changes'],
  'merge-local-with-cloud': ['Cihaz ve bulut birleştirilirken otomatik yedek', 'Automatic backup while merging device and cloud'],
  'merge-guest-local-with-cloud': ['Misafir verisi bulutla birleştirilirken otomatik yedek', 'Automatic backup while merging guest data with cloud'],
  'transaction-pre-write': ['Yazma öncesi otomatik yedek', 'Automatic backup before a write'],
};
const PRE_RESTORE_LABEL: [string, string] = ['Geri yüklemeden önce alınan bulut yedeği', 'Cloud backup taken before a restore'];
const DEVICE_SAFETY_LABEL: [string, string] = ['Geri yüklemeden önce alınan cihaz güvenlik yedeği', 'Device safety backup taken before a restore'];
const RESTORE_LABEL: [string, string] = ['Yedekten geri yükleme', 'Restore from backup'];
const IMPORT_LABEL: [string, string] = ['Dosyadan içe aktarma', 'Import from file'];
/** JSON backup import cap (real backups are a few MB at most). */
const MAX_BACKUP_IMPORT_BYTES = 20 * 1024 * 1024;

const formatBackupReason = (reason: string, language: 'tr' | 'en' = 'tr'): string => {
  const pick = (pair: [string, string]) => (language === 'en' ? pair[1] : pair[0]);
  const code = (reason || '').trim();
  if (!code) return pick(BACKUP_REASON_LABELS.backup);
  if (BACKUP_REASON_LABELS[code]) return pick(BACKUP_REASON_LABELS[code]);
  const inner = (base: string) => {
    if (BACKUP_REASON_LABELS[base]) return pick(BACKUP_REASON_LABELS[base]);
    if (base.startsWith('restore-')) return pick(RESTORE_LABEL);
    if (base.startsWith('external-import')) return pick(IMPORT_LABEL);
    return base;
  };
  if (code.endsWith('-pre-restore')) return `${pick(PRE_RESTORE_LABEL)} (${inner(code.slice(0, -'-pre-restore'.length))})`;
  if (code.endsWith('-device-safety')) return `${pick(DEVICE_SAFETY_LABEL)} (${inner(code.slice(0, -'-device-safety'.length))})`;
  if (code.startsWith('restore-')) return pick(RESTORE_LABEL);
  if (code.startsWith('external-import')) return pick(IMPORT_LABEL);
  return code;
};

/** Same rule as the sync engine's retention: these are kept separately from automatic backups. */
const isProtectedBackup = (reason: string) =>
  reason.includes('manual') || reason.includes('restore') || reason.includes('migration') || reason.includes('import');

/** Backup ids start with the UTC creation time (yyyyMMddHHmmss-xxxxxx). */
const getBackupDate = (backup: RestorableBackupSummary) => {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})-/.exec(backup.id);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])));
  return Number.isNaN(date.getTime()) ? null : date;
};

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
const daysAgo = (date: Date) => Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);

const formatBytes = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) return '0 KB';
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
};

const formatSnapshotStamp = () => {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
};

type BackupFilter = 'all' | 'protected' | 'automatic';

export default function BackupsToolScreen() {
  const {
    user,
    isGuest,
    syncNow,
    isSyncing,
    getSyncCenterSnapshot,
    lastSyncAt,
    pendingSyncCount,
    isOnline,
  } = useAuth();
  const { tx, language } = useLanguage();
  const { showSnackbar } = useSnackbar();
  const lang: 'tr' | 'en' = language === 'en' ? 'en' : 'tr';
  const dateLocale = lang === 'en' ? 'en-US' : 'tr-TR';
  const [backups, setBackups] = useState<RestorableBackupSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [syncCenterLoading, setSyncCenterLoading] = useState(false);
  const [syncCenter, setSyncCenter] = useState<{ checkedAt: number; entries: SyncDecisionEntry[] } | null>(null);
  const [restorePreview, setRestorePreview] = useState<RestorePreview | null>(null);
  const [filter, setFilter] = useState<BackupFilter>('all');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const previewYRef = useRef<number | null>(null);
  const pendingScrollRef = useRef(false);

  const getErrorMessage = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback;

  const notifyError = useCallback((error: unknown, fallback: string) => {
    showSnackbar({ message: getErrorMessage(error, fallback), tone: 'error' });
  }, [showSnackbar]);

  // createdAtLabel is pre-formatted in tr-TR by cloudSync; for English, derive the date from the id.
  const formatBackupDate = (backup: RestorableBackupSummary) => {
    if (lang !== 'en') return backup.createdAtLabel;
    const date = getBackupDate(backup);
    return date ? date.toLocaleString(dateLocale) : backup.createdAtLabel;
  };

  const getDayLabel = (date: Date | null) => {
    if (!date) return tx('Tarihi bilinmeyen', 'Unknown date');
    const days = daysAgo(date);
    if (days === 0) return tx('Bugün', 'Today');
    if (days === 1) return tx('Dün', 'Yesterday');
    return date.toLocaleDateString(dateLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  };

  const describeBackupChanges = (backup: RestorableBackupSummary, older: RestorableBackupSummary | undefined) => {
    const changed = backup.changedKeys || [];
    if (changed.length > 0 && changed.length < backup.keyCount) {
      const labels = changed.map(getStorageKeyLabel);
      const shown = labels.slice(0, 3).join(', ');
      return tx(`${shown}${labels.length > 3 ? ` +${labels.length - 3}` : ''} değişti`, `${shown}${labels.length > 3 ? ` +${labels.length - 3}` : ''} changed`);
    }
    if (!older) return null;
    const keys = new Set([...Object.keys(backup.counts || {}), ...Object.keys(older.counts || {})]);
    const diffs: string[] = [];
    keys.forEach((key) => {
      const delta = (backup.counts?.[key] ?? 0) - (older.counts?.[key] ?? 0);
      if (delta) diffs.push(`${getStorageKeyLabel(key)} ${delta > 0 ? '+' : '−'}${Math.abs(delta)}`);
    });
    if (!diffs.length) return tx('Önceki yedeğe göre kayıt sayıları aynı', 'Same item counts as the previous backup');
    const joined = `${diffs.slice(0, 3).join(' · ')}${diffs.length > 3 ? ` +${diffs.length - 3}` : ''}`;
    return tx(`Önceki yedeğe göre: ${joined}`, `Since previous backup: ${joined}`);
  };

  const loadBackups = useCallback(async () => {
    if (!user || isGuest) {
      setBackups([]);
      return;
    }
    setLoading(true);
    try {
      setBackups(await fetchRestorableBackups(user.uid));
      setLoadError('');
    } catch (error) {
      setLoadError(getErrorMessage(error, tx('Yedekler okunamadı.', 'Could not read backups.')));
    } finally {
      setLoading(false);
    }
  }, [isGuest, tx, user]);

  useEffect(() => {
    void loadBackups();
  }, [loadBackups]);

  // Bring the restore preview into view as soon as it is laid out.
  const scrollToPreview = () => {
    if (previewYRef.current === null) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, previewYRef.current - 12), animated: true });
    pendingScrollRef.current = false;
  };

  const openPreview = (preview: RestorePreview) => {
    previewYRef.current = null;
    pendingScrollRef.current = true;
    setRestorePreview(preview);
  };

  const handleManualBackup = async () => {
    if (!user || isGuest) return;
    setLoading(true);
    try {
      const snapshot = await createManagedLocalSnapshot();
      if (!hasSnapshotData(snapshot)) {
        showSnackbar({ message: tx('Yedeklenecek veri bulunamadı.', 'No data found to back up.') });
        return;
      }
      await createRestorableBackup(user.uid, snapshot, 'manual-local-backup');
      await loadBackups();
      showSnackbar({ message: tx('Manuel yedek oluşturuldu.', 'Manual backup created.'), tone: 'success' });
    } catch (error) {
      notifyError(error, tx('Manuel yedek oluşturulamadı.', 'Could not create manual backup.'));
    } finally {
      setLoading(false);
    }
  };

  const exportSnapshotFile = async (fileId: string, snapshot: StorageSnapshot) => {
    const result = await saveTextFile({
      fileName: `ahmets-app-yedek-${fileId}.json`,
      content: JSON.stringify(snapshot, null, 2),
      mimeType: 'application/json',
    });
    if (result === 'saved') showSnackbar({ message: tx('Yedek dosyası kaydedildi.', 'Backup file saved.'), tone: 'success' });
    else if (result === 'shared') showSnackbar({ message: tx('Yedek dosyası hazır.', 'Backup file ready.'), tone: 'success' });
  };

  const handleExportBackup = async (backup: RestorableBackupSummary) => {
    if (!user || isGuest) return;
    setLoading(true);
    try {
      const snapshot = await fetchRestorableBackupSnapshot(user.uid, backup.id);
      await exportSnapshotFile(backup.id, snapshot);
    } catch (error) {
      notifyError(error, tx('Yedek dışa aktarılamadı.', 'Could not export backup.'));
    } finally {
      setLoading(false);
    }
  };

  /** Exports what is on this phone right now: offline, no cloud backup involved. */
  const handleExportCurrent = async () => {
    setLoading(true);
    try {
      const snapshot = await createManagedLocalSnapshot();
      if (!hasSnapshotData(snapshot)) {
        showSnackbar({ message: tx('Dışa aktarılacak veri bulunamadı.', 'No data found to export.') });
        return;
      }
      await exportSnapshotFile(`telefon-${formatSnapshotStamp()}`, snapshot);
    } catch (error) {
      notifyError(error, tx('Veriler dışa aktarılamadı.', 'Could not export the data.'));
    } finally {
      setLoading(false);
    }
  };

  const confirmRestore = async () => {
    if (!user || isGuest || !restorePreview) return;
    setLoading(true);
    try {
      const currentDeviceSnapshot = await createManagedLocalSnapshot();
      if (hasSnapshotData(currentDeviceSnapshot)) {
        await createRestorableBackup(user.uid, currentDeviceSnapshot, `${restorePreview.reason}-device-safety`);
      }
      await restoreSnapshotToCloud(user.uid, restorePreview.snapshot, restorePreview.reason);
      await clearManagedLocalSnapshot();
      await writeManagedLocalSnapshot(restorePreview.snapshot);
      // Open screens (tabs stay mounted) must reload, or their next save would undo the restore.
      notifyCloudDataUpdated(SYNC_STORAGE_KEYS);
      setRestorePreview(null);
      await syncNow();
      await loadBackups();
      showSnackbar({ message: tx('Yedek geri yüklendi. Önceki durumun güvenlik yedeği listede.', 'Backup restored. A safety backup of the previous state is in the list.'), tone: 'success' });
    } catch (error) {
      notifyError(error, tx('Yedek geri yüklenemedi.', 'Could not restore backup.'));
    } finally {
      setLoading(false);
    }
  };

  const requestRestore = () => {
    if (!restorePreview) return;
    const removed = restorePreview.comparison.entries.filter((entry) => entry.status === 'removed');
    if (!removed.length) {
      void confirmRestore();
      return;
    }
    const names = removed
      .map((entry) => `• ${entry.label}${entry.currentCount !== null ? ` (${entry.currentCount})` : ''}`)
      .join('\n');
    Alert.alert(
      tx('Bazı bölümler silinecek', 'Some sections will be removed'),
      tx(
        `Bu yedekte olmadığı için şunlar telefondan ve buluttan kaldırılacak:\n\n${names}\n\nÖnce mevcut durumun güvenlik yedeği alınır.`,
        `These are not in the backup, so they will be removed from the phone and the cloud:\n\n${names}\n\nA safety backup of the current state is taken first.`,
      ),
      [
        { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
        { text: tx('Yine de geri yükle', 'Restore anyway'), style: 'destructive', onPress: () => void confirmRestore() },
      ],
    );
  };

  const handleImport = async () => {
    setLoading(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        // Some file managers report .json files as text or generic binary.
        type: ['application/json', 'text/json', 'text/plain', 'application/octet-stream'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets[0]) return;
      // Guard memory: a huge file would be read fully into a JS string before parsing.
      const pickedSize = result.assets[0].size;
      if (typeof pickedSize === 'number' && pickedSize > MAX_BACKUP_IMPORT_BYTES) {
        throw new Error(tx(
          `Dosya çok büyük (${(pickedSize / 1048576).toFixed(1)} MB). Yedek dosyası en fazla ${MAX_BACKUP_IMPORT_BYTES / 1048576} MB olabilir; doğru dosyayı seçtiğinden emin ol.`,
          `The file is too large (${(pickedSize / 1048576).toFixed(1)} MB). A backup file can be at most ${MAX_BACKUP_IMPORT_BYTES / 1048576} MB; make sure you picked the right file.`,
        ));
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(await FileSystem.readAsStringAsync(result.assets[0].uri));
      } catch {
        throw new Error(tx('Dosya okunamadı: geçerli bir JSON yedeği değil.', 'Could not read the file: it is not a valid JSON backup.'));
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(tx("Seçilen dosya geçerli bir Ahmet's App yedeği değil.", "The selected file is not a valid Ahmet's App backup."));
      }
      const snapshot = validateStorageSnapshot(parsed as StorageSnapshot);
      if (!hasSnapshotData(snapshot)) throw new Error(tx('Seçilen yedek boş.', 'The selected backup is empty.'));
      const currentSnapshot = await createManagedLocalSnapshot();
      openPreview({
        title: result.assets[0].name || tx('Dosya yedeği', 'File backup'),
        reason: `external-import-${Date.now()}`,
        snapshot,
        comparison: compareStorageSnapshots(currentSnapshot, snapshot),
      });
    } catch (error) {
      notifyError(error, tx('Yedek dosyası içe aktarılamadı.', 'Could not import the backup file.'));
    } finally {
      setLoading(false);
    }
  };

  const handleRestore = async (backup: RestorableBackupSummary) => {
    if (!user || isGuest) return;
    setLoading(true);
    try {
      const [snapshot, currentSnapshot] = await Promise.all([
        fetchRestorableBackupSnapshot(user.uid, backup.id),
        createManagedLocalSnapshot(),
      ]);
      openPreview({
        title: tx(`${backup.createdAtLabel} tarihli yedek`, `Backup from ${formatBackupDate(backup)}`),
        reason: `restore-${backup.id}`,
        snapshot,
        comparison: compareStorageSnapshots(currentSnapshot, snapshot),
      });
    } catch (error) {
      notifyError(error, tx('Yedek karşılaştırılamadı.', 'Could not compare the backup.'));
    } finally {
      setLoading(false);
    }
  };

  const loadSyncCenter = async () => {
    setSyncCenterLoading(true);
    try {
      setSyncCenter(await getSyncCenterSnapshot());
    } catch (error) {
      notifyError(error, tx('Senkron durumu okunamadı.', 'Could not read sync status.'));
    } finally {
      setSyncCenterLoading(false);
    }
  };

  const handleSyncNow = async () => {
    try {
      await syncNow();
      showSnackbar({ message: tx('Senkron çalıştırıldı.', 'Sync started.') });
      if (syncCenter) void loadSyncCenter();
    } catch (error) {
      notifyError(error, tx('Senkron başarısız oldu.', 'Sync failed.'));
    }
  };

  const lastManualBackup = useMemo(() => backups.find((backup) => backup.reason === 'manual-local-backup'), [backups]);
  const lastManualDate = lastManualBackup ? getBackupDate(lastManualBackup) : null;
  const manualIsOld = lastManualDate ? daysAgo(lastManualDate) > 14 : true;
  const protectedCount = backups.filter((backup) => isProtectedBackup(backup.reason)).length;

  const groups = useMemo(() => {
    const result: { key: string; date: Date | null; items: { backup: RestorableBackupSummary; older?: RestorableBackupSummary }[] }[] = [];
    backups.forEach((backup, index) => {
      const isProtected = isProtectedBackup(backup.reason);
      if (filter === 'protected' && !isProtected) return;
      if (filter === 'automatic' && isProtected) return;
      const date = getBackupDate(backup);
      const key = date ? String(startOfDay(date)) : 'unknown';
      const entry = { backup, older: backups[index + 1] };
      const last = result[result.length - 1];
      if (last && last.key === key) last.items.push(entry);
      else result.push({ key, date, items: [entry] });
    });
    return result;
  }, [backups, filter]);

  const lastManualLabel = lastManualDate
    ? (() => {
        const days = daysAgo(lastManualDate);
        const ago = days <= 0 ? tx('bugün', 'today') : days === 1 ? tx('dün', 'yesterday') : tx(`${days} gün önce`, `${days} days ago`);
        return tx(`Son manuel yedek: ${ago}`, `Last manual backup: ${ago}`);
      })()
    : lastManualBackup
      ? tx('Son manuel yedek: tarih bilinmiyor', 'Last manual backup: unknown date')
      : tx('Henüz manuel yedek yok', 'No manual backup yet');

  const exportCurrentButton = (
    <AppButton
      title={tx('Şimdiki Veriyi Dışa Aktar', 'Export Current Data')}
      variant="secondary"
      onPress={() => void handleExportCurrent()}
      disabled={loading}
      style={styles.actionButton}
      leftIcon={<Ionicons name="download-outline" size={18} color={uiColors.textPrimary} />}
      accessibilityHint={tx('Telefondaki veriyi doğrudan .json dosyası olarak kaydeder; internet gerekmez.', 'Saves the data on this phone as a .json file; no internet needed.')}
    />
  );

  if (!user || isGuest) {
    return (
      <AppScreen>
        <ScrollView contentContainerStyle={styles.inner}>
          <AppHeader title={tx('Yedekler', 'Backups')} icon="cloud-done-outline" />
          <AppCard style={styles.card}>
            <Text style={styles.title}>{tx('Hesap gerekli', 'Account required')}</Text>
            <Text style={styles.muted}>{tx('Bulut yedekleri Firestore hesabına bağlı tutulur. Bulut yedeği almak ve geri yüklemek için hesapla giriş yapmalısın.', 'Cloud backups are tied to your Firestore account. Sign in to create and restore cloud backups.')}</Text>
            <Text style={styles.muted}>{tx('Yine de telefondaki verileri bir dosyaya kaydedebilirsin:', 'You can still save the data on this phone to a file:')}</Text>
            <View style={styles.actionRow}>{exportCurrentButton}</View>
          </AppCard>
        </ScrollView>
      </AppScreen>
    );
  }

  const differingEntries = syncCenter ? syncCenter.entries.filter((entry) => entry.decision !== 'same') : [];

  return (
    <AppScreen>
      <ScrollView ref={scrollRef} contentContainerStyle={styles.inner}>
        <AppHeader title={tx('Yedekler', 'Backups')} icon="cloud-done-outline" />

        <AppCard style={styles.card}>
          <View style={styles.heroRow}>
            <View style={styles.heroIcon}>
              <Ionicons name="shield-checkmark-outline" size={24} color="#F7C77A" />
            </View>
            <View style={styles.heroText}>
              <Text style={styles.title}>{tx('Veri Güvenliği', 'Data Safety')}</Text>
              <Text style={styles.muted}>{tx('Firestore içinde geri yüklenebilir tam yedekler tutulur.', 'Full restorable backups are kept in Firestore.')}</Text>
            </View>
          </View>
          <View style={styles.syncSummaryRow}>
            <View style={[styles.syncChip, manualIsOld ? styles.syncChipWarning : styles.syncChipOk]}>
              <Text style={styles.syncChipText}>{lastManualLabel}</Text>
            </View>
            <View style={styles.syncChip}>
              <Text style={styles.syncChipText}>{tx(`${backups.length} yedek · ${protectedCount} korunan`, `${backups.length} backups · ${protectedCount} protected`)}</Text>
            </View>
          </View>
          <View style={styles.actionRow}>
            <AppButton
              title={tx('Manuel Yedek Al', 'Back Up Now')}
              onPress={() => void handleManualBackup()}
              disabled={loading || isSyncing || !isOnline}
              loading={loading && backups.length === 0}
              style={styles.actionButton}
              leftIcon={<Ionicons name="cloud-upload-outline" size={18} color={uiColors.textPrimary} />}
            />
            {exportCurrentButton}
            <AppButton
              title={tx('Dosyadan Yükle', 'Load from File')}
              variant="secondary"
              onPress={() => void handleImport()}
              disabled={loading}
              style={styles.actionButton}
              leftIcon={<Ionicons name="document-outline" size={18} color={uiColors.textPrimary} />}
            />
            <AppButton
              title={tx('Yenile', 'Refresh')}
              variant="secondary"
              onPress={() => void loadBackups()}
              disabled={loading}
              style={styles.actionButton}
              leftIcon={<Ionicons name="refresh-outline" size={18} color={uiColors.textPrimary} />}
            />
          </View>
          {loadError ? <Text style={styles.errorText}>{loadError}</Text> : null}
          <View style={styles.retentionNote}>
            <Text style={styles.retentionTitle}>{tx('Yedekler nasıl saklanır?', 'How are backups kept?')}</Text>
            <Text style={styles.retentionText}>
              {tx(
                'Otomatik yedeklerin en yeni 30 tanesi, korunan yedeklerin (manuel, geri yükleme öncesi güvenlik ve dosyadan içe aktarma) en yeni 20 tanesi ayrı ayrı tutulur. Sık alınan otomatik yedekler korunan yedeklerini silemez.',
                'The newest 30 automatic backups and, separately, the newest 20 protected backups (manual, pre-restore safety and file imports) are kept. Frequent automatic backups can never push out protected ones.',
              )}
            </Text>
          </View>
        </AppCard>

        <AppCard style={styles.card}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionHeaderText}>
              <Text style={styles.title}>{tx('Senkron Merkezi', 'Sync Center')}</Text>
              <Text style={styles.muted}>{tx('Telefon ile bulut farklıysa hangi kopyanın korunacağını gösterir.', 'Shows which copy will be kept when the device and cloud differ.')}</Text>
            </View>
            <Ionicons name="git-compare-outline" size={22} color="#F7C77A" />
          </View>
          <View style={styles.syncSummaryRow}>
            <View style={[styles.syncChip, isOnline ? styles.syncChipOk : styles.syncChipWarning]}>
              <Text style={styles.syncChipText}>{isOnline ? tx('Çevrimiçi', 'Online') : tx('Çevrimdışı', 'Offline')}</Text>
            </View>
            <View style={[styles.syncChip, pendingSyncCount ? styles.syncChipWarning : styles.syncChipOk]}>
              <Text style={styles.syncChipText}>{pendingSyncCount ? tx(`${pendingSyncCount} değişiklik bekliyor`, `${pendingSyncCount} changes pending`) : tx('Bekleyen değişiklik yok', 'No pending changes')}</Text>
            </View>
          </View>
          <Text style={styles.muted}>{lastSyncAt ? tx(`Son senkron: ${new Date(lastSyncAt).toLocaleString(dateLocale)}`, `Last sync: ${new Date(lastSyncAt).toLocaleString(dateLocale)}`) : tx('Henüz senkron bilgisi yok', 'No sync information yet')}</Text>
          <View style={styles.backupActions}>
            <AppButton
              title={syncCenterLoading ? tx('Kontrol ediliyor...', 'Checking...') : tx('Kontrol Et', 'Check')}
              variant="secondary"
              onPress={() => void loadSyncCenter()}
              disabled={syncCenterLoading || !isOnline}
              style={styles.backupActionButton}
              leftIcon={<Ionicons name="search-outline" size={18} color={uiColors.textPrimary} />}
            />
            <AppButton
              title={isSyncing ? tx('Senkronlanıyor...', 'Syncing...') : tx('Şimdi Senkronla', 'Sync Now')}
              onPress={() => void handleSyncNow()}
              disabled={isSyncing || !isOnline}
              style={styles.backupActionButton}
              leftIcon={<Ionicons name="sync-outline" size={18} color={uiColors.textPrimary} />}
            />
          </View>
          {syncCenter ? (
            <View style={styles.syncDecisionList}>
              <Text style={styles.muted}>{tx('Son kontrol', 'Last check')}: {new Date(syncCenter.checkedAt).toLocaleString(dateLocale)}</Text>
              {differingEntries.length ? (
                <View style={styles.legendRow}>
                  <View style={styles.legendItem}><View style={[styles.legendSwatch, styles.legendDevice]} /><Text style={styles.legendText}>{tx('Telefondaki korunur', 'Phone copy kept')}</Text></View>
                  <View style={styles.legendItem}><View style={[styles.legendSwatch, styles.legendCloud]} /><Text style={styles.legendText}>{tx('Buluttaki korunur', 'Cloud copy kept')}</Text></View>
                </View>
              ) : null}
              {differingEntries.map((entry) => (
                <View key={entry.key} style={[styles.syncDecisionRow, entry.decision === 'device' ? styles.syncDecisionDevice : styles.syncDecisionCloud]}>
                  <Text style={styles.syncDecisionTitle}>{entry.label}</Text>
                  <Text style={styles.syncDecisionDetail}>{entry.detail}</Text>
                  <Text style={styles.syncDecisionCounts}>{tx('Telefon', 'Device')}: {entry.deviceCount ?? tx('metin', 'text')}  ·  {tx('Bulut', 'Cloud')}: {entry.cloudCount ?? tx('metin', 'text')}</Text>
                </View>
              ))}
              {!differingEntries.length ? (
                <View style={styles.emptyState}><Text style={styles.emptyStateText}>{tx('Telefon ve buluttaki tüm kayıtlar uyumlu.', 'All records on the device and in the cloud match.')}</Text></View>
              ) : null}
              <Text style={styles.muted}>{tx(
                `${syncCenter.entries.filter((entry) => entry.decision === 'same').length} veri bölümü aynı durumda.`,
                `${syncCenter.entries.filter((entry) => entry.decision === 'same').length} data sections are identical.`,
              )}</Text>
            </View>
          ) : (
            <Text style={styles.muted}>{tx('"Kontrol Et" yalnızca veri okur; değişiklik yapmaz. "Şimdi Senkronla" bekleyen değişiklikleri hemen gönderir.', '"Check" only reads data and never changes anything. "Sync Now" sends pending changes right away.')}</Text>
          )}
        </AppCard>

        {restorePreview ? (
          <View
            onLayout={(event) => {
              previewYRef.current = event.nativeEvent.layout.y;
              if (pendingScrollRef.current) scrollToPreview();
            }}
          >
            <AppCard style={[styles.card, styles.restorePreviewCard]}>
              <Text style={styles.previewKicker}>{tx('GERİ YÜKLEME ÖN İZLEMESİ', 'RESTORE PREVIEW')}</Text>
              <Text style={styles.title}>{restorePreview.title}</Text>
              <Text style={styles.muted}>{tx('Mevcut durum işlem başlamadan önce ayrıca yedeklenecek.', 'The current state will be backed up separately before the restore starts.')}</Text>
              <View style={styles.previewSummaryGrid}>
                <View style={styles.previewSummaryCell}><Text style={styles.countLabel}>{tx('Eklenecek', 'To add')}</Text><Text style={styles.countValue}>{restorePreview.comparison.addedCount}</Text></View>
                <View style={styles.previewSummaryCell}><Text style={styles.countLabel}>{tx('Değişecek', 'To change')}</Text><Text style={styles.countValue}>{restorePreview.comparison.changedCount}</Text></View>
                <View style={styles.previewSummaryCell}><Text style={styles.countLabel}>{tx('Silinecek', 'To remove')}</Text><Text style={[styles.countValue, restorePreview.comparison.removedCount ? styles.dangerText : null]}>{restorePreview.comparison.removedCount}</Text></View>
                <View style={styles.previewSummaryCell}><Text style={styles.countLabel}>{tx('Aynı', 'Same')}</Text><Text style={styles.countValue}>{restorePreview.comparison.unchangedCount}</Text></View>
              </View>
              <View style={styles.previewChangeList}>
                {restorePreview.comparison.entries.filter((entry) => entry.status !== 'unchanged').map((entry) => (
                  <View key={entry.key} style={styles.previewChangeRow}>
                    <View style={styles.previewChangeText}>
                      <Text style={styles.syncDecisionTitle}>{entry.label}</Text>
                      <Text style={styles.syncDecisionCounts}>{entry.currentCount ?? tx('metin', 'text')} → {entry.targetCount ?? tx('metin', 'text')}</Text>
                    </View>
                    <Text style={entry.status === 'removed' ? styles.dangerText : styles.previewChangeStatus}>
                      {entry.status === 'added' ? tx('Eklenecek', 'To add') : entry.status === 'removed' ? tx('Silinecek', 'To remove') : tx('Değişecek', 'To change')}
                    </Text>
                  </View>
                ))}
                {restorePreview.comparison.entries.every((entry) => entry.status === 'unchanged') ? (
                  <View style={styles.emptyState}><Text style={styles.emptyStateText}>{tx('Bu yedek mevcut verilerle tamamen aynı.', 'This backup is identical to the current data.')}</Text></View>
                ) : null}
              </View>
              <View style={styles.backupActions}>
                <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" onPress={() => setRestorePreview(null)} disabled={loading} style={styles.backupActionButton} />
                <AppButton
                  title={loading ? tx('Geri yükleniyor...', 'Restoring...') : tx('Değişiklikleri Uygula', 'Apply Changes')}
                  onPress={requestRestore}
                  disabled={loading || restorePreview.comparison.entries.every((entry) => entry.status === 'unchanged')}
                  style={styles.backupActionButton}
                />
              </View>
            </AppCard>
          </View>
        ) : null}

        <View style={styles.listHeader}>
          <Text style={styles.title}>{tx('Yedekler', 'Backups')}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterChips}>
            {([['all', tx('Tümü', 'All')], ['protected', tx('Manuel / korunan', 'Manual / protected')], ['automatic', tx('Otomatik', 'Automatic')]] as [BackupFilter, string][]).map(([value, label]) => (
              <TouchableOpacity
                key={value}
                style={[styles.filterChip, filter === value ? styles.filterChipActive : null]}
                onPress={() => setFilter(value)}
                accessibilityRole="button"
                accessibilityState={{ selected: filter === value }}
              >
                <Text style={[styles.filterChipText, filter === value ? styles.filterChipTextActive : null]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {loading && backups.length === 0 ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={uiColors.primary} />
          </View>
        ) : null}

        {groups.map((group) => (
          <View key={group.key}>
            <View style={styles.dayHeader}>
              <Text style={styles.dayHeaderText}>{getDayLabel(group.date)}</Text>
              <Text style={styles.dayHeaderCount}>{group.items.length}</Text>
            </View>
            {group.items.map(({ backup, older }) => {
              const isProtected = isProtectedBackup(backup.reason);
              const changes = describeBackupChanges(backup, older);
              return (
                <AppCard key={backup.id} style={[styles.backupCard, isProtected ? styles.backupCardProtected : null]}>
                  <View style={styles.backupHeader}>
                    <View style={styles.backupHeaderText}>
                      <Text style={styles.backupDate}>{formatBackupDate(backup)}</Text>
                      <Text style={styles.muted}>{formatBackupReason(backup.reason, lang)}</Text>
                    </View>
                    <View style={styles.backupMetaChips}>
                      <View style={[styles.sizeChip, isProtected ? styles.protectedChip : null]}>
                        <Text style={[styles.sizeChipText, isProtected ? styles.protectedChipText : null]}>{isProtected ? tx('Korunan', 'Protected') : tx('Otomatik', 'Automatic')}</Text>
                      </View>
                      <View style={styles.sizeChip}>
                        <Text style={styles.sizeChipText}>{formatBytes(backup.approxBytes)}</Text>
                      </View>
                      {!backup.hasChecksum ? (
                        <View style={styles.sizeChip}>
                          <Text style={styles.sizeChipText}>{tx('Eski yedek', 'Legacy backup')}</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                  {changes ? <Text style={styles.changesText}>{changes}</Text> : null}

                  <View style={styles.countGrid}>
                    <View style={styles.countCell}>
                      <Text style={styles.countLabel}>{tx('Anahtar', 'Keys')}</Text>
                      <Text style={styles.countValue}>{backup.keyCount}</Text>
                    </View>
                    {COUNT_LABELS.map(([key, labelTr, labelEn]) => (
                      <View key={key} style={styles.countCell}>
                        <Text style={styles.countLabel}>{tx(labelTr, labelEn)}</Text>
                        <Text style={styles.countValue}>{backup.counts[key] ?? 0}</Text>
                      </View>
                    ))}
                  </View>

                  <View style={styles.backupActions}>
                    <AppButton
                      title={tx('Dosyaya Kaydet', 'Save to File')}
                      variant="secondary"
                      size="sm"
                      onPress={() => void handleExportBackup(backup)}
                      disabled={loading}
                      style={styles.backupActionButton}
                      leftIcon={<Ionicons name="download-outline" size={16} color={uiColors.textPrimary} />}
                    />
                    <AppButton
                      title={tx('Geri Yükle', 'Restore')}
                      size="sm"
                      onPress={() => void handleRestore(backup)}
                      disabled={loading}
                      style={styles.backupActionButton}
                      leftIcon={<Ionicons name="reload-outline" size={16} color={uiColors.textPrimary} />}
                    />
                  </View>
                </AppCard>
              );
            })}
          </View>
        ))}

        {!loading && backups.length === 0 ? (
          <AppCard style={styles.card}>
            <Text style={styles.title}>{tx('Henüz yedek yok', 'No backups yet')}</Text>
            <Text style={styles.muted}>{tx('İlk manuel yedeği buradan alabilirsin. Otomatik yedekler sync sırasında ayrıca oluşur.', 'You can take your first manual backup here. Automatic backups are also created during sync.')}</Text>
          </AppCard>
        ) : null}
        {!loading && backups.length > 0 && groups.length === 0 ? (
          <View style={[styles.emptyState, styles.card]}><Text style={styles.emptyStateText}>{tx('Bu filtrede yedek yok.', 'No backups in this filter.')}</Text></View>
        ) : null}

        <AppCard style={styles.card}>
          <TouchableOpacity
            style={styles.advancedToggle}
            onPress={() => setAdvancedOpen((prev) => !prev)}
            accessibilityRole="button"
            accessibilityState={{ expanded: advancedOpen }}
          >
            <View style={styles.flex}>
              <Text style={styles.structureTitle}>{tx('Gelişmiş', 'Advanced')}</Text>
              <Text style={styles.mutedSmall}>{tx('Bulut veri düzeni (teknik bilgi)', 'Cloud data layout (technical)')}</Text>
            </View>
            <Ionicons name={advancedOpen ? 'chevron-up' : 'chevron-down'} size={20} color={uiColors.textSecondary} />
          </TouchableOpacity>
          {advancedOpen ? (
            <>
              <View style={styles.structureItem}>
                <Text style={styles.structureTitle}>{tx('Aktif veriler', 'Active data')}</Text>
                <Text style={styles.muted}>{tx('home, calendar, cinema, library, notes, draw, chat gibi araç koleksiyonları.', 'Tool collections such as home, calendar, cinema, library, notes, draw and chat.')}</Text>
              </View>
              <View style={styles.structureItem}>
                <Text style={styles.structureTitle}>{tx('Geri yüklenebilir yedekler', 'Restorable backups')}</Text>
                <Text style={styles.muted}>{tx('backups tam yedekleri (30 otomatik + 20 korunan), keyVersions ise yazım öncesi eski kayıtları tutar.', 'backups holds full backups (30 automatic + 20 protected); keyVersions keeps previous values before each write.')}</Text>
              </View>
              <View style={styles.structureItem}>
                <Text style={styles.structureTitle}>{tx('Eski kurtarma izleri', 'Legacy recovery traces')}</Text>
                <Text style={styles.muted}>{tx('appData/main ve appMeta/snapshotBackup artık ana yedek alanı değil; yalnızca eski kaynak olarak okunur.', 'appData/main and appMeta/snapshotBackup are no longer the main backup area; they are only read as legacy sources.')}</Text>
              </View>
            </>
          ) : null}
        </AppCard>
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  inner: {
    paddingBottom: 28,
  },
  flex: {
    flex: 1,
  },
  card: {
    marginBottom: uiSpacing.md,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  heroIcon: {
    width: 46,
    height: 46,
    borderRadius: uiRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: uiColors.surfaceSecondary,
    borderWidth: 1,
    borderColor: uiColors.border,
  },
  heroText: {
    flex: 1,
    marginLeft: 12,
  },
  title: {
    color: uiColors.textPrimary,
    fontSize: 18,
    fontFamily: uiFonts.extrabold,
  },
  muted: {
    color: uiColors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },
  mutedSmall: {
    color: uiColors.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 14,
  },
  actionButton: {
    flex: 1,
    minWidth: '45%',
  },
  errorText: {
    color: uiColors.danger,
    fontSize: 13,
    marginTop: 12,
  },
  retentionNote: {
    marginTop: 14,
    padding: 12,
    borderRadius: uiRadius.md,
    borderWidth: 1,
    borderColor: uiColors.border,
    backgroundColor: uiColors.surfaceSecondary,
  },
  retentionTitle: {
    color: uiColors.textPrimary,
    fontSize: 13,
    fontFamily: uiFonts.extrabold,
  },
  retentionText: {
    color: uiColors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  loadingBox: {
    paddingVertical: 20,
  },
  listHeader: {
    marginTop: 4,
    marginBottom: 6,
    gap: 10,
  },
  filterChips: {
    gap: 6,
    paddingRight: 8,
  },
  filterChip: {
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#323849',
    backgroundColor: uiColors.surfaceSecondary,
    paddingHorizontal: 12,
  },
  filterChipActive: {
    borderColor: 'rgba(242, 169, 59, 0.45)',
    backgroundColor: uiColors.primarySoft,
  },
  filterChipText: {
    color: '#C5C8D3',
    fontSize: 12,
    fontFamily: uiFonts.semibold,
  },
  filterChipTextActive: {
    color: uiColors.textPrimary,
    fontFamily: uiFonts.bold,
  },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    marginBottom: 8,
  },
  dayHeaderText: {
    color: uiColors.textSecondary,
    fontSize: 13,
    fontFamily: uiFonts.extrabold,
  },
  dayHeaderCount: {
    color: uiColors.textMuted,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  backupCard: {
    marginBottom: uiSpacing.md,
  },
  backupCardProtected: {
    borderColor: 'rgba(48, 209, 88, 0.3)',
  },
  backupHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  backupHeaderText: {
    flex: 1,
  },
  backupDate: {
    color: uiColors.textPrimary,
    fontSize: 16,
    fontFamily: uiFonts.extrabold,
  },
  backupMetaChips: {
    alignItems: 'flex-end',
    gap: 6,
  },
  sizeChip: {
    borderWidth: 1,
    borderColor: uiColors.border,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: uiColors.surfaceSecondary,
  },
  sizeChipText: {
    color: uiColors.textPrimary,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  protectedChip: {
    borderColor: 'rgba(48, 209, 88, 0.45)',
    backgroundColor: '#1C3A2A',
  },
  protectedChipText: {
    color: '#B8F5D0',
  },
  changesText: {
    color: uiColors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 10,
  },
  countGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 14,
  },
  countCell: {
    width: '31%',
    minWidth: 88,
    borderRadius: uiRadius.sm,
    backgroundColor: uiColors.surfaceSecondary,
    borderWidth: 1,
    borderColor: uiColors.border,
    padding: 9,
  },
  countLabel: {
    color: uiColors.textSecondary,
    fontSize: 11,
  },
  countValue: {
    color: uiColors.textPrimary,
    fontSize: 18,
    fontFamily: uiFonts.extrabold,
    marginTop: 3,
  },
  backupActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  backupActionButton: {
    flex: 1,
  },
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
  },
  structureItem: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: uiColors.border,
  },
  structureTitle: {
    color: uiColors.textPrimary,
    fontSize: 14,
    fontFamily: uiFonts.extrabold,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  sectionHeaderText: {
    flex: 1,
  },
  syncSummaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 14,
  },
  syncChip: {
    borderWidth: 1,
    borderColor: uiColors.border,
    borderRadius: uiRadius.sm,
    paddingHorizontal: 9,
    paddingVertical: 6,
    backgroundColor: uiColors.surfaceSecondary,
  },
  syncChipOk: {
    borderColor: 'rgba(63, 185, 124, 0.42)',
  },
  syncChipWarning: {
    borderColor: 'rgba(245, 173, 68, 0.48)',
  },
  syncChipText: {
    color: uiColors.textPrimary,
    fontSize: 12,
    fontFamily: uiFonts.bold,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    marginTop: 4,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendSwatch: {
    width: 10,
    height: 10,
    borderRadius: 3,
  },
  legendDevice: {
    backgroundColor: uiColors.primary,
  },
  legendCloud: {
    backgroundColor: uiGroupColors.dil,
  },
  legendText: {
    color: uiColors.textSecondary,
    fontSize: 12,
  },
  syncDecisionList: {
    gap: 8,
    marginTop: 8,
  },
  syncDecisionRow: {
    borderWidth: 1,
    borderColor: uiColors.border,
    borderLeftWidth: 3,
    borderRadius: uiRadius.sm,
    padding: 11,
    backgroundColor: uiColors.surfaceSecondary,
  },
  syncDecisionDevice: {
    borderLeftColor: uiColors.primary,
  },
  syncDecisionCloud: {
    borderLeftColor: uiGroupColors.dil,
  },
  syncDecisionTitle: {
    color: uiColors.textPrimary,
    fontSize: 14,
    fontFamily: uiFonts.extrabold,
  },
  syncDecisionDetail: {
    color: uiColors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  syncDecisionCounts: {
    color: uiColors.textSecondary,
    fontSize: 11,
    marginTop: 6,
  },
  emptyState: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: uiColors.border,
    borderRadius: uiRadius.sm,
    padding: 13,
    marginTop: 8,
  },
  emptyStateText: {
    color: uiColors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
  },
  restorePreviewCard: {
    borderColor: 'rgba(242, 169, 59, 0.45)',
  },
  previewKicker: {
    color: '#F7C77A',
    fontSize: 11,
    fontFamily: uiFonts.extrabold,
    marginBottom: 6,
  },
  previewSummaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 14,
  },
  previewSummaryCell: {
    width: '47%',
    flexGrow: 1,
    borderWidth: 1,
    borderColor: uiColors.border,
    borderRadius: uiRadius.sm,
    padding: 10,
    backgroundColor: uiColors.surfaceSecondary,
  },
  previewChangeList: {
    gap: 8,
    marginTop: 14,
  },
  previewChangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderWidth: 1,
    borderColor: uiColors.border,
    borderRadius: uiRadius.sm,
    padding: 10,
    backgroundColor: uiColors.surfaceSecondary,
  },
  previewChangeText: {
    flex: 1,
  },
  previewChangeStatus: {
    color: '#F7C77A',
    fontSize: 12,
    fontFamily: uiFonts.extrabold,
  },
  dangerText: {
    color: uiColors.danger,
    fontSize: 12,
    fontFamily: uiFonts.extrabold,
  },
});
