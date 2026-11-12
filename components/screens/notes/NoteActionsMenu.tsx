import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';

export type NoteMenuItem = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
  destructive?: boolean;
  onPress: () => void;
};

interface NoteActionsMenuProps {
  visible: boolean;
  onClose: () => void;
  items: NoteMenuItem[];
  title?: string;
  /** 'top' anchors under the header (⋯ button); 'sheet' shows a bottom sheet (long-press on a card). */
  placement?: 'top' | 'sheet';
}

/** Small action menu used by the note editor (⋯) and the note list (long press). */
export function NoteActionsMenu({ visible, onClose, items, title, placement = 'top' }: NoteActionsMenuProps) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={[styles.backdrop, placement === 'sheet' ? styles.backdropSheet : null]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Kapat">
        <Pressable
          style={[
            styles.menu,
            placement === 'top'
              ? { position: 'absolute', top: insets.top + 52, right: 12 }
              : { marginBottom: insets.bottom + 16, marginHorizontal: 12 },
          ]}
          onPress={() => undefined}
        >
          {title ? <Text style={styles.title} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{title}</Text> : null}
          {items.map((item, index) => (
            <Pressable
              key={item.key}
              style={({ pressed }) => [styles.item, index > 0 || title ? styles.itemBorder : null, pressed ? styles.itemPressed : null]}
              onPress={() => {
                onClose();
                // Let the menu finish closing first (iOS cannot present a share sheet / alert over a closing modal).
                setTimeout(item.onPress, Platform.OS === 'ios' ? 350 : 60);
              }}
              accessibilityRole="menuitem"
              accessibilityLabel={item.label}
            >
              <Ionicons name={item.icon} size={20} color={item.iconColor ?? (item.destructive ? uiColors.danger : uiColors.textPrimary)} />
              <Text style={[styles.itemText, item.destructive ? styles.itemTextDanger : null]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                {item.label}
              </Text>
            </Pressable>
          ))}
        </Pressable>
        {placement === 'sheet' ? <View /> : null}
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  backdropSheet: {
    justifyContent: 'flex-end',
  },
  menu: {
    minWidth: 220,
    backgroundColor: uiColors.surfaceRaised,
    borderRadius: uiRadius.xl,
    borderWidth: 1,
    borderColor: uiColors.border,
    paddingVertical: 4,
    elevation: 8,
  },
  title: {
    color: uiColors.textSecondary,
    fontSize: 13,
    fontFamily: uiFonts.bold,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 16,
  },
  itemBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: uiColors.border,
  },
  itemPressed: {
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  itemText: {
    color: uiColors.textPrimary,
    fontSize: 16,
  },
  itemTextDanger: {
    color: uiColors.danger,
    fontFamily: uiFonts.semibold,
  },
});
