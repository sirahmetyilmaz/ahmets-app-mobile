import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { Stack, useLocalSearchParams } from 'expo-router';
import React from 'react';
import { ScrollView, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';

export default function MessageDetailScreen() {
  const { tx, language } = useLanguage();
  const { showSnackbar } = useSnackbar();
  // Get parameters passed from the previous screen
  const params = useLocalSearchParams();
  const messageText = typeof params.text === 'string' ? params.text : '';
  const sender = params.sender as string | undefined;
  const parsedTimestamp = params.timestamp ? parseInt(params.timestamp as string, 10) : NaN;
  const timestamp = Number.isFinite(parsedTimestamp) ? parsedTimestamp : undefined;

  const formattedTimestamp = timestamp
    ? new Date(timestamp).toLocaleString(language === 'en' ? 'en-US' : 'tr-TR')
    : tx('Bilinmiyor', 'Unknown');
  const senderLabel = sender === 'user' ? tx('Siz', 'You') : sender === 'gemini' ? 'AhmetGPT' : tx('Bilinmiyor', 'Unknown');

  const handleCopy = async () => {
    try {
      await Clipboard.setStringAsync(messageText);
      haptic('light');
      showSnackbar({ message: tx('Mesaj panoya kopyalandı.', 'Message copied to clipboard.') });
    } catch (error) {
      console.error('Kopyalama hatası:', error);
      showSnackbar({ message: tx('Kopyalanamadı.', 'Could not copy.'), tone: 'error' });
    }
  };

  const handleShare = async () => {
    try {
      await Share.share({ message: messageText });
    } catch (error) {
      console.error('Paylaşma hatası:', error);
    }
  };

  return (
    // The stack header already covers the status bar, so only the other edges are inset.
    <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']}>
      <Stack.Screen options={{ title: tx('Mesaj Detayı', 'Message Detail') }} />
      <View style={styles.inner}>
        <View style={styles.headerInfo}>
          <Text style={styles.senderText}>{tx('Gönderen', 'Sender')}: {senderLabel}</Text>
          {timestamp ? <Text style={styles.timestampText}>{tx('Zaman', 'Time')}: {formattedTimestamp}</Text> : null}
        </View>
        <View style={styles.textContainer}>
          {/* Read-only: long-press to select part of the text, or use the buttons below. */}
          <ScrollView contentContainerStyle={styles.textScrollContent}>
            <Text style={styles.messageText} selectable selectionColor={`${uiColors.primary}55`}>
              {messageText}
            </Text>
          </ScrollView>
        </View>
        <View style={styles.actionsRow}>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={handleCopy}
            disabled={!messageText}
            accessibilityRole="button"
            accessibilityLabel={tx('Kopyala', 'Copy')}
          >
            <Ionicons name="copy-outline" size={20} color={uiColors.textPrimary} />
            <Text style={styles.actionButtonText}>{tx('Kopyala', 'Copy')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionButton, styles.actionButtonLast]}
            onPress={handleShare}
            disabled={!messageText}
            accessibilityRole="button"
            accessibilityLabel={tx('Paylaş', 'Share')}
          >
            <Ionicons name="share-social-outline" size={20} color={uiColors.textPrimary} />
            <Text style={styles.actionButtonText}>{tx('Paylaş', 'Share')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: uiColors.background,
  },
  inner: {
    flex: 1,
    padding: 16,
  },
  headerInfo: {
    marginBottom: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: uiColors.border,
  },
  senderText: {
    fontSize: 16,
    fontFamily: uiFonts.bold,
    color: uiColors.textPrimary,
    marginBottom: 5,
  },
  timestampText: {
    fontSize: 14,
    color: uiColors.textMuted,
  },
  textContainer: {
    flex: 1,
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: uiColors.border,
  },
  textScrollContent: {
    padding: 14,
  },
  messageText: {
    color: uiColors.textPrimary,
    fontSize: 16,
    lineHeight: 23,
  },
  actionsRow: {
    flexDirection: 'row',
    marginTop: 12,
  },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: uiRadius.md,
    backgroundColor: uiColors.surfaceSecondary,
    marginRight: 10,
  },
  actionButtonLast: {
    marginRight: 0,
  },
  actionButtonText: {
    color: uiColors.textPrimary,
    fontSize: 16,
    fontFamily: uiFonts.semibold,
  },
});
