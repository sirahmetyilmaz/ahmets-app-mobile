import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { uiColors, uiFonts, uiRadius } from '@/constants/uiTheme';
import { haptic } from '@/utils/haptics';

type SnackbarTone = 'info' | 'success' | 'error';

export type SnackbarOptions = {
  message: string;
  tone?: SnackbarTone;
  /** Optional action, e.g. { label: 'Geri al', onAction: undo }. */
  action?: { label: string; onAction: () => void };
  durationMs?: number;
};

type SnackbarContextValue = {
  showSnackbar: (options: SnackbarOptions | string) => void;
};

const SnackbarContext = createContext<SnackbarContextValue | null>(null);

const DEFAULT_DURATION_MS = 3000;
const ACTION_DURATION_MS = 5500;
// Sits above the bottom tab bar.
const BOTTOM_OFFSET = 84;

export function SnackbarProvider({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState<SnackbarOptions | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = null;
    // Only clear when the fade really finished; a new snackbar shown mid-fade interrupts it.
    Animated.timing(opacity, { toValue: 0, duration: 150, useNativeDriver: true }).start(({ finished }) => {
      if (finished) setCurrent(null);
    });
  }, [opacity]);

  const showSnackbar = useCallback(
    (input: SnackbarOptions | string) => {
      const options = typeof input === 'string' ? { message: input } : input;
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      setCurrent(options);
      if (options.tone === 'error') haptic('error');
      else if (options.tone === 'success') haptic('success');
      opacity.setValue(0);
      Animated.timing(opacity, { toValue: 1, duration: 150, useNativeDriver: true }).start();
      hideTimerRef.current = setTimeout(hide, options.durationMs ?? (options.action ? ACTION_DURATION_MS : DEFAULT_DURATION_MS));
    },
    [hide, opacity],
  );

  useEffect(() => () => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
  }, []);

  const value = useMemo(() => ({ showSnackbar }), [showSnackbar]);

  return (
    <SnackbarContext.Provider value={value}>
      {children}
      {current ? (
        <Animated.View
          pointerEvents="box-none"
          style={[styles.wrapper, { bottom: BOTTOM_OFFSET + insets.bottom, opacity }]}
        >
          <View
            style={[styles.snackbar, current.tone === 'error' ? styles.error : null, current.tone === 'success' ? styles.success : null]}
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
          >
            <Text style={styles.message} maxFontSizeMultiplier={1.3}>{current.message}</Text>
            {current.action ? (
              <Pressable
                onPress={() => {
                  current.action?.onAction();
                  hide();
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={current.action.label}
                style={styles.actionButton}
              >
                <Text style={styles.actionText} maxFontSizeMultiplier={1.3}>{current.action.label}</Text>
              </Pressable>
            ) : null}
          </View>
        </Animated.View>
      ) : null}
    </SnackbarContext.Provider>
  );
}

/** Non-blocking feedback; use instead of Alert.alert for confirmations and "Geri al" undo. */
export function useSnackbar() {
  const context = useContext(SnackbarContext);
  if (!context) throw new Error('useSnackbar must be used inside SnackbarProvider');
  return context;
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 16,
    right: 16,
  },
  snackbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingVertical: 10,
    paddingLeft: 16,
    paddingRight: 8,
    borderRadius: uiRadius.xl,
    borderWidth: 1,
    borderColor: uiColors.border,
    backgroundColor: uiColors.surfaceSecondary,
    elevation: 6,
  },
  success: {
    borderColor: 'rgba(48, 209, 88, 0.5)',
  },
  error: {
    borderColor: 'rgba(255, 69, 58, 0.6)',
  },
  message: {
    flex: 1,
    color: uiColors.textPrimary,
    fontSize: 14,
    fontFamily: uiFonts.medium,
  },
  actionButton: {
    minHeight: 40,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
  actionText: {
    color: uiColors.primary,
    fontSize: 14,
    fontFamily: uiFonts.bold,
  },
});
