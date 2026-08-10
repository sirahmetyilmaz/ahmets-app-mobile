import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Share, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { uiColors, uiRadius, uiSpacing } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import {
  clearManagedLocalSnapshot,
  compareStorageSnapshots,
  createManagedLocalSnapshot,
  createRestorableBackup,
  fetchRestorableBackups,
  fetchRestorableBackupSnapshot,
  hasSnapshotData,
  restoreSnapshotToCloud,
  validateStorageSnapshot,
  writeManagedLocalSnapshot,
  type RestorableBackupSummary,
  type SnapshotComparison,
  type StorageSnapshot,
  type SyncDecisionEntry,
} from '@/utils/cloudSync';

type RestorePreview = {
  title: string;
  reason: string;
  snapshot: StorageSnapshot;
  comparison: SnapshotComparison;
};

const COUNT_LABELS: [string, string][] = [
  ['@Sinema:list', 'Sinema'],
  ['@Kitaplik:books', 'Kitaplik'],
  ['@HomeScreen:weeklyChecklist', 'Checklist'],
  ['@TakvimScreen:customEvents', 'Takvim'],
  ['@AhmetApp:notesArray', 'Notlar'],
  ['@CeviriScreen:learnedWords', 'Kelimeler'],
  ['@AhmetGPT:chats', 'Sohbetler'],
  ['@Archive:items', 'Arsiv'],
];

const formatBytes = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) return '0 KB';
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
};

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
  const [backups, setBackups] = useState<RestorableBackupSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncCenterLoading, setSyncCenterLoading] = useState(false);
  const [syncCenter, setSyncCenter] = useState<{ checkedAt: number; entries: SyncDecisionEntry[] } | null>(null);
  const [restorePreview, setRestorePreview] = useState<RestorePreview | null>(null);
  const [status, setStatus] = useState('');

  const getErrorMessage = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback;

  const loadBackups = useCallback(async () => {
    if (!user || isGuest) {
      setBackups([]);
      return;
    }
    setLoading(true);
    try {
      setBackups(await fetchRestorableBackups(user.uid));
      setStatus('');
    } catch (error) {
      setStatus(getErrorMessage(error, 'Yedekler okunamadı.'));
    } finally {
      setLoading(false);
    }
  }, [isGuest, user]);

  useEffect(() => {
    void loadBackups();
  }, [loadBackups]);

  const handleManualBackup = async () => {
    if (!user || isGuest) return;
    setLoading(true);
    try {
      const snapshot = await createManagedLocalSnapshot();
      if (!hasSnapshotData(snapshot)) {
        setStatus('Yedeklenecek veri bulunamadı.');
        return;
      }
      await createRestorableBackup(user.uid, snapshot, 'manual-local-backup');
      await loadBackups();
      setStatus('Manuel yedek oluşturuldu.');
    } catch (error) {
      setStatus(getErrorMessage(error, 'Manuel yedek oluşturulamadı.'));
    } finally {
      setLoading(false);
    }
  };

  const handleShare = async (backup: RestorableBackupSummary) => {
    if (!user || isGuest) return;
    setLoading(true);
    try {
      const snapshot = await fetchRestorableBackupSnapshot(user.uid, backup.id);
      const payload = JSON.stringify(snapshot, null, 2);
      await Share.share({
        title: `ahmets-app-yedek-${backup.id}.json`,
        message: payload,
      });
      setStatus('Yedek paylaşım ekranına hazırlandı.');
    } catch (error) {
      setStatus(getErrorMessage(error, 'Yedek dışa aktarılamadı.'));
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
      setRestorePreview(null);
      await syncNow();
      await loadBackups();
      setStatus('Yedek geri yüklendi.');
    } catch (error) {
      setStatus(getErrorMessage(error, 'Yedek geri yüklenemedi.'));
    } finally {
      setLoading(false);
    }
  };

  const handleImport = async () => {
    setLoading(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/json',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets[0]) return;
      const parsed = JSON.parse(await FileSystem.readAsStringAsync(result.assets[0].uri)) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error("Seçilen dosya geçerli bir Ahmet's App yedeği değil.");
      }
      const snapshot = validateStorageSnapshot(parsed as StorageSnapshot);
      if (!hasSnapshotData(snapshot)) throw new Error('Seçilen yedek boş.');
      const currentSnapshot = await createManagedLocalSnapshot();
      setRestorePreview({
        title: result.assets[0].name || 'Dosya yedeği',
        reason: `external-import-${Date.now()}`,
        snapshot,
        comparison: compareStorageSnapshots(currentSnapshot, snapshot),
      });
      setStatus('Dosya yedeği doğrulandı. Geri yüklemeden önce değişiklikleri inceleyin.');
    } catch (error) {
      setStatus(getErrorMessage(error, 'Yedek dosyası içe aktarılamadı.'));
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
      setRestorePreview({
        title: `${backup.createdAtLabel} tarihli yedek`,
        reason: `restore-${backup.id}`,
        snapshot,
        comparison: compareStorageSnapshots(currentSnapshot, snapshot),
      });
      setStatus('Yedek doğrulandı. Geri yüklemeden önce değişiklikleri inceleyin.');
    } catch (error) {
      setStatus(getErrorMessage(error, 'Yedek karşılaştırılamadı.'));
    } finally {
      setLoading(false);
    }
  };

  const loadSyncCenter = async () => {
    setSyncCenterLoading(true);
    try {
      setSyncCenter(await getSyncCenterSnapshot());
      setStatus('Senkron durumu kontrol edildi.');
    } catch (error) {
      setStatus(getErrorMessage(error, 'Senkron durumu okunamadı.'));
    } finally {
      setSyncCenterLoading(false);
    }
  };

  if (!user || isGuest) {
    return (
      <AppScreen>
        <ScrollView contentContainerStyle={styles.inner}>
          <AppHeader title="Yedekler" icon="cloud-done-outline" />
          <AppCard style={styles.card}>
            <Text style={styles.title}>Hesap gerekli</Text>
            <Text style={styles.muted}>Yedekler Firestore hesabına bağlı tutulur. Bu ekranı kullanmak için hesapla giriş yapmalısın.</Text>
          </AppCard>
        </ScrollView>
      </AppScreen>
    );
  }

  return (
    <AppScreen>
      <ScrollView contentContainerStyle={styles.inner}>
        <AppHeader title="Yedekler" icon="cloud-done-outline" />

        <AppCard style={styles.card}>
          <View style={styles.heroRow}>
            <View style={styles.heroIcon}>
              <Ionicons name="shield-checkmark-outline" size={24} color="#BFD7FF" />
            </View>
            <View style={styles.heroText}>
              <Text style={styles.title}>Veri Güvenliği</Text>
              <Text style={styles.muted}>Firestore içinde geri yüklenebilir tam yedekler tutulur.</Text>
            </View>
          </View>
          <View style={styles.actionRow}>
            <AppButton
              title="Yenile"
              variant="secondary"
              onPress={() => void loadBackups()}
              disabled={loading}
              style={styles.actionButton}
              leftIcon={<Ionicons name="refresh-outline" size={18} color={uiColors.textPrimary} />}
            />
            <AppButton
              title="Manuel Yedek Al"
              onPress={() => void handleManualBackup()}
              disabled={loading || isSyncing}
              loading={loading && backups.length === 0}
              style={styles.actionButton}
              leftIcon={<Ionicons name="cloud-upload-outline" size={18} color={uiColors.textPrimary} />}
            />
            <AppButton
              title="Dosyadan Yükle"
              variant="secondary"
              onPress={() => void handleImport()}
              disabled={loading}
              style={styles.actionButton}
              leftIcon={<Ionicons name="document-outline" size={18} color={uiColors.textPrimary} />}
            />
          </View>
          {status ? <Text style={styles.statusText}>{status}</Text> : null}
        </AppCard>

        <AppCard style={styles.card}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionHeaderText}>
              <Text style={styles.title}>Senkron Merkezi</Text>
              <Text style={styles.muted}>Telefon ile bulut farklıysa hangi kopyanın korunacağını gösterir.</Text>
            </View>
            <Ionicons name="git-compare-outline" size={22} color="#BFD7FF" />
          </View>
          <View style={styles.syncSummaryRow}>
            <View style={[styles.syncChip, isOnline ? styles.syncChipOk : styles.syncChipWarning]}>
              <Text style={styles.syncChipText}>{isOnline ? 'Çevrimiçi' : 'Çevrimdışı'}</Text>
            </View>
            <View style={[styles.syncChip, pendingSyncCount ? styles.syncChipWarning : styles.syncChipOk]}>
              <Text style={styles.syncChipText}>{pendingSyncCount ? `${pendingSyncCount} değişiklik bekliyor` : 'Bekleyen değişiklik yok'}</Text>
            </View>
          </View>
          <Text style={styles.muted}>{lastSyncAt ? `Son senkron: ${new Date(lastSyncAt).toLocaleString('tr-TR')}` : 'Henüz senkron bilgisi yok'}</Text>
          <AppButton
            title={syncCenterLoading ? 'Kontrol ediliyor...' : 'Şimdi Kontrol Et'}
            variant="secondary"
            onPress={() => void loadSyncCenter()}
            disabled={syncCenterLoading || !isOnline}
            style={styles.syncCenterButton}
            leftIcon={<Ionicons name="search-outline" size={18} color={uiColors.textPrimary} />}
          />
          {syncCenter ? (
            <View style={styles.syncDecisionList}>
              <Text style={styles.muted}>Son kontrol: {new Date(syncCenter.checkedAt).toLocaleString('tr-TR')}</Text>
              {syncCenter.entries.filter((entry) => entry.decision !== 'same').map((entry) => (
                <View key={entry.key} style={[styles.syncDecisionRow, entry.decision === 'device' ? styles.syncDecisionDevice : styles.syncDecisionCloud]}>
                  <Text style={styles.syncDecisionTitle}>{entry.label}</Text>
                  <Text style={styles.syncDecisionDetail}>{entry.detail}</Text>
                  <Text style={styles.syncDecisionCounts}>Telefon: {entry.deviceCount ?? 'metin'}  ·  Bulut: {entry.cloudCount ?? 'metin'}</Text>
                </View>
              ))}
              {syncCenter.entries.every((entry) => entry.decision === 'same') ? (
                <View style={styles.emptyState}><Text style={styles.emptyStateText}>Telefon ve buluttaki tüm kayıtlar uyumlu.</Text></View>
              ) : null}
              <Text style={styles.muted}>{syncCenter.entries.filter((entry) => entry.decision === 'same').length} veri bölümü aynı durumda.</Text>
            </View>
          ) : (
            <Text style={styles.muted}>Bu kontrol yalnızca düğmeye bastığınızda veri okur; kendiliğinden değişiklik yapmaz.</Text>
          )}
        </AppCard>

        {restorePreview ? (
          <AppCard style={[styles.card, styles.restorePreviewCard]}>
            <Text style={styles.previewKicker}>GERİ YÜKLEME ÖN İZLEMESİ</Text>
            <Text style={styles.title}>{restorePreview.title}</Text>
            <Text style={styles.muted}>Mevcut durum işlem başlamadan önce ayrıca yedeklenecek.</Text>
            <View style={styles.previewSummaryGrid}>
              <View style={styles.previewSummaryCell}><Text style={styles.countLabel}>Eklenecek</Text><Text style={styles.countValue}>{restorePreview.comparison.addedCount}</Text></View>
              <View style={styles.previewSummaryCell}><Text style={styles.countLabel}>Değişecek</Text><Text style={styles.countValue}>{restorePreview.comparison.changedCount}</Text></View>
              <View style={styles.previewSummaryCell}><Text style={styles.countLabel}>Silinecek</Text><Text style={[styles.countValue, restorePreview.comparison.removedCount ? styles.dangerText : null]}>{restorePreview.comparison.removedCount}</Text></View>
              <View style={styles.previewSummaryCell}><Text style={styles.countLabel}>Aynı</Text><Text style={styles.countValue}>{restorePreview.comparison.unchangedCount}</Text></View>
            </View>
            <View style={styles.previewChangeList}>
              {restorePreview.comparison.entries.filter((entry) => entry.status !== 'unchanged').map((entry) => (
                <View key={entry.key} style={styles.previewChangeRow}>
                  <View style={styles.previewChangeText}>
                    <Text style={styles.syncDecisionTitle}>{entry.label}</Text>
                    <Text style={styles.syncDecisionCounts}>{entry.currentCount ?? 'metin'} → {entry.targetCount ?? 'metin'}</Text>
                  </View>
                  <Text style={entry.status === 'removed' ? styles.dangerText : styles.previewChangeStatus}>
                    {entry.status === 'added' ? 'Eklenecek' : entry.status === 'removed' ? 'Silinecek' : 'Değişecek'}
                  </Text>
                </View>
              ))}
              {restorePreview.comparison.entries.every((entry) => entry.status === 'unchanged') ? (
                <View style={styles.emptyState}><Text style={styles.emptyStateText}>Bu yedek mevcut verilerle tamamen aynı.</Text></View>
              ) : null}
            </View>
            <View style={styles.backupActions}>
              <AppButton title="Vazgeç" variant="secondary" onPress={() => setRestorePreview(null)} disabled={loading} style={styles.backupActionButton} />
              <AppButton
                title={loading ? 'Geri yükleniyor...' : 'Değişiklikleri Uygula'}
                onPress={() => void confirmRestore()}
                disabled={loading || restorePreview.comparison.entries.every((entry) => entry.status === 'unchanged')}
                style={styles.backupActionButton}
              />
            </View>
          </AppCard>
        ) : null}

        {loading && backups.length === 0 ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={uiColors.primary} />
          </View>
        ) : null}

        {backups.map((backup) => (
          <AppCard key={backup.id} style={styles.backupCard}>
            <View style={styles.backupHeader}>
              <View style={styles.backupHeaderText}>
                <Text style={styles.backupDate}>{backup.createdAtLabel}</Text>
                <Text style={styles.muted}>{backup.reason}</Text>
              </View>
              <View style={styles.backupMetaChips}>
                <View style={styles.sizeChip}>
                  <Text style={styles.sizeChipText}>{formatBytes(backup.approxBytes)}</Text>
                </View>
                <View style={styles.sizeChip}>
                  <Text style={styles.sizeChipText}>{backup.hasChecksum ? 'Doğrulamalı' : 'Eski yedek'}</Text>
                </View>
              </View>
            </View>

            <View style={styles.countGrid}>
              <View style={styles.countCell}>
                <Text style={styles.countLabel}>Anahtar</Text>
                <Text style={styles.countValue}>{backup.keyCount}</Text>
              </View>
              {COUNT_LABELS.map(([key, label]) => (
                <View key={key} style={styles.countCell}>
                  <Text style={styles.countLabel}>{label}</Text>
                  <Text style={styles.countValue}>{backup.counts[key] ?? 0}</Text>
                </View>
              ))}
            </View>

            <View style={styles.backupActions}>
              <AppButton
                title="Dışa Aktar"
                variant="secondary"
                size="sm"
                onPress={() => void handleShare(backup)}
                disabled={loading}
                style={styles.backupActionButton}
                leftIcon={<Ionicons name="share-outline" size={16} color={uiColors.textPrimary} />}
              />
              <AppButton
                title="Geri Yükle"
                size="sm"
                onPress={() => void handleRestore(backup)}
                disabled={loading}
                style={styles.backupActionButton}
                leftIcon={<Ionicons name="reload-outline" size={16} color={uiColors.textPrimary} />}
              />
            </View>
          </AppCard>
        ))}

        {!loading && backups.length === 0 ? (
          <AppCard style={styles.card}>
            <Text style={styles.title}>Henüz yedek yok</Text>
            <Text style={styles.muted}>İlk manuel yedeği buradan alabilirsin. Otomatik yedekler sync sırasında ayrıca oluşur.</Text>
          </AppCard>
        ) : null}

        <AppCard style={styles.card}>
          <Text style={styles.title}>Firestore Düzeni</Text>
          <View style={styles.structureItem}>
            <Text style={styles.structureTitle}>Aktif veriler</Text>
            <Text style={styles.muted}>home, calendar, cinema, library, notes, draw, chat gibi araç koleksiyonları.</Text>
          </View>
          <View style={styles.structureItem}>
            <Text style={styles.structureTitle}>Geri yüklenebilir yedekler</Text>
            <Text style={styles.muted}>backups tam yedekleri, keyVersions ise yazım öncesi eski kayıtları tutar.</Text>
          </View>
        </AppCard>
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  inner: {
    paddingBottom: 28,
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
    backgroundColor: '#10213B',
    borderWidth: 1,
    borderColor: '#244166',
  },
  heroText: {
    flex: 1,
    marginLeft: 12,
  },
  title: {
    color: uiColors.textPrimary,
    fontSize: 18,
    fontWeight: '800',
  },
  muted: {
    color: uiColors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 16,
  },
  actionButton: {
    flex: 1,
    minWidth: '45%',
  },
  statusText: {
    color: '#BFD7FF',
    fontSize: 13,
    marginTop: 12,
  },
  loadingBox: {
    paddingVertical: 20,
  },
  backupCard: {
    marginBottom: uiSpacing.md,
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
    fontWeight: '800',
  },
  backupMetaChips: {
    alignItems: 'flex-end',
    gap: 6,
  },
  sizeChip: {
    borderWidth: 1,
    borderColor: '#2B4770',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#10213B',
  },
  sizeChipText: {
    color: '#D7E7FF',
    fontSize: 12,
    fontWeight: '700',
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
    fontWeight: '800',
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
  structureItem: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: uiColors.border,
  },
  structureTitle: {
    color: uiColors.textPrimary,
    fontSize: 14,
    fontWeight: '800',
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
    fontWeight: '700',
  },
  syncCenterButton: {
    marginTop: 14,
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
    borderLeftColor: '#4D9CFF',
  },
  syncDecisionCloud: {
    borderLeftColor: '#9D7BF2',
  },
  syncDecisionTitle: {
    color: uiColors.textPrimary,
    fontSize: 14,
    fontWeight: '800',
  },
  syncDecisionDetail: {
    color: uiColors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  syncDecisionCounts: {
    color: '#9EABBE',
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
    borderColor: '#315B94',
  },
  previewKicker: {
    color: '#86B8FF',
    fontSize: 11,
    fontWeight: '900',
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
    color: '#8EBBFF',
    fontSize: 12,
    fontWeight: '800',
  },
  dangerText: {
    color: '#FF9292',
    fontSize: 12,
    fontWeight: '800',
  },
});
