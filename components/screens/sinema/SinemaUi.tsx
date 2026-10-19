import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextProps, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIconButton } from '@/components/ui/AppIconButton';
import { uiMaxFontSizeMultiplier } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { haptic } from '@/utils/haptics';

import { sinemaColors, statusColors, styles } from './sinemaStyles';

export function SText(props: TextProps) {
  return <Text maxFontSizeMultiplier={uiMaxFontSizeMultiplier} {...props} />;
}

export function Chip({ label, active, count, onPress, icon, accessibilityLabel }: {
  label: string;
  active?: boolean;
  count?: number;
  onPress: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.chip, active ? styles.chipActive : null, pressed ? styles.pressed : null]}
      onPress={() => {
        haptic('selection');
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(active) }}
      accessibilityLabel={accessibilityLabel}
    >
      {icon ? <Ionicons name={icon} size={15} color={active ? sinemaColors.chipActiveText : sinemaColors.chipText} /> : null}
      <SText style={[styles.chipText, active ? styles.chipTextActive : null]} numberOfLines={1}>{label}</SText>
      {count !== undefined ? <SText style={styles.chipCount}>{count}</SText> : null}
    </Pressable>
  );
}

export function StatusPill({ status, label, onPress }: { status: string; label: string; onPress?: () => void }) {
  const { tx } = useLanguage();
  const colors = statusColors(status);
  const content = (
    <>
      <SText style={[styles.statusPillText, { color: colors.color }]} numberOfLines={1}>{label}</SText>
      {onPress ? <Ionicons name="sync-outline" size={12} color={colors.color} /> : null}
    </>
  );
  if (!onPress) return <View style={[styles.statusPill, { backgroundColor: colors.backgroundColor, borderColor: colors.borderColor }]}>{content}</View>;
  return (
    <Pressable
      onPress={() => {
        haptic('selection');
        onPress();
      }}
      hitSlop={6}
      style={({ pressed }) => [styles.statusPill, { backgroundColor: colors.backgroundColor, borderColor: colors.borderColor }, pressed ? styles.pressed : null]}
      accessibilityRole="button"
      accessibilityHint={tx('Sıradaki duruma geçer', 'Switches to the next status')}
    >
      {content}
    </Pressable>
  );
}

/** Bottom-sheet-like modal: scrollable body, keyboard aware, optional fixed footer. */
export function CinemaSheet({ visible, title, onClose, children, footer }: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const { tx } = useLanguage();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.flex1} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.sheetOverlay}>
          <Pressable style={styles.modalBackdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel={tx('Kapat', 'Close')} />
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <SText style={styles.sheetTitle} numberOfLines={2} accessibilityRole="header">{title}</SText>
              <AppIconButton onPress={onClose} accessibilityLabel={tx('Kapat', 'Close')} icon={<Ionicons name="close" size={24} color={sinemaColors.textSecondary} />} />
            </View>
            <ScrollView contentContainerStyle={styles.sheetScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
              {children}
            </ScrollView>
            {footer ? <View style={styles.sheetFooter}>{footer}</View> : null}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export type MenuEntry = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
};

/** Small action menu (⋯ / long-press), same look as the Home checklist sheet. */
export function MenuSheet({ visible, title, entries, onClose }: { visible: boolean; title?: string; entries: MenuEntry[]; onClose: () => void }) {
  const { tx } = useLanguage();
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="fade" transparent visible={visible} onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.sheetOverlay}>
        <Pressable style={styles.modalBackdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel={tx('Kapat', 'Close')} />
        <View style={[styles.menuCard, { marginBottom: 12 + insets.bottom }]}>
          <ScrollView bounces={false}>
            {title ? <SText style={styles.menuTitle} numberOfLines={2}>{title}</SText> : null}
            {entries.map((entry) => (
              <React.Fragment key={entry.key}>
                {entry.dividerBefore ? <View style={styles.menuDivider} /> : null}
                <Pressable
                  disabled={entry.disabled}
                  style={({ pressed }) => [styles.menuButton, pressed ? styles.pressed : null, entry.disabled ? { opacity: 0.4 } : null]}
                  onPress={() => {
                    onClose();
                    // iOS cannot present a new modal / alert while this one is still dismissing.
                    setTimeout(entry.onPress, Platform.OS === 'ios' ? 350 : 0);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: Boolean(entry.disabled) }}
                >
                  <Ionicons name={entry.icon} size={20} color={entry.danger ? sinemaColors.danger : sinemaColors.accent} />
                  <SText style={[styles.menuButtonText, entry.danger ? styles.menuDanger : null]}>{entry.label}</SText>
                </Pressable>
              </React.Fragment>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return <SText style={styles.inputLabel}>{children}</SText>;
}
