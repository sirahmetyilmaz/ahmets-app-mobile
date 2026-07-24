import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Share, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppCard } from '@/components/ui/AppCard';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppScreen } from '@/components/ui/AppScreen';
import { uiColors, uiRadius, uiSpacing } from '@/constants/uiTheme';
import { useAuth } from '@/context/AuthContext';
import {
  clearManagedLocalSnapshot,
  createManagedLocalSnapshot,
  createRestorableBackup,
  fetchRestorableBackups,
  fetchRestorableBackupSnapshot,
  hasSnapshotData,
  restoreSnapshotToCloud,
  writeManagedLocalSnapshot,
  type RestorableBackupSummary,
} from '@/utils/cloudSync';

const COUNT_LABELS: Array<[string, string]> = [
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
  const { user, isGuest, syncNow, isSyncing } = useAuth();
  const [backups, setBackups] = useState<RestorableBackupSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');

  const loadBackups = useCallback(async () => {
    if (!user || isGuest) {
      setBackups([]);
      return;
    }
    setLoading(true);
    try {
      setBackups(await fetchRestorableBackups(user.uid));
      setStatus('');
    } catch {
      setStatus('Yedekler okunamadı.');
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
    } catch {
      setStatus('Manuel yedek oluşturulamadı.');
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
        title: `recto-yedek-${backup.id}.json`,
        message: payload,
      });
      setStatus('Yedek paylaşım ekranına hazırlandı.');
    } catch {
      setStatus('Yedek dışa aktarılamadı.');
    } finally {
      setLoading(false);
    }
  };

  const restoreBackup = async (backup: RestorableBackupSummary) => {
    if (!user || isGuest) return;
    setLoading(true);
    try {
      const snapshot = await fetchRestorableBackupSnapshot(user.uid, backup.id);
      await restoreSnapshotToCloud(user.uid, snapshot, `restore-${backup.id}`);
      await clearManagedLocalSnapshot();
      await writeManagedLocalSnapshot(snapshot);
      await syncNow();
      await loadBackups();
      setStatus('Yedek geri yüklendi.');
    } catch {
      setStatus('Yedek geri yüklenemedi.');
    } finally {
      setLoading(false);
    }
  };

  const handleRestore = (backup: RestorableBackupSummary) => {
    Alert.alert(
      'Yedeği geri yükle',
      `${backup.createdAtLabel} tarihli yedek geri yüklenecek. Mevcut durum önce Firestore içinde ayrıca yedeklenir.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'Geri yükle', style: 'destructive', onPress: () => void restoreBackup(backup) },
      ],
    );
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
          </View>
          {status ? <Text style={styles.statusText}>{status}</Text> : null}
        </AppCard>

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
              <View style={styles.sizeChip}>
                <Text style={styles.sizeChipText}>{formatBytes(backup.approxBytes)}</Text>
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
                onPress={() => handleRestore(backup)}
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
    gap: 10,
    marginTop: 16,
  },
  actionButton: {
    flex: 1,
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
});
