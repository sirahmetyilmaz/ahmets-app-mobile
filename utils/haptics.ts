import * as Haptics from 'expo-haptics';

export type HapticKind = 'light' | 'medium' | 'selection' | 'success' | 'warning' | 'error';

/** Fire-and-forget haptic feedback; silently ignored where unsupported. */
export function haptic(kind: HapticKind = 'light') {
  try {
    let result: Promise<void>;
    if (kind === 'selection') result = Haptics.selectionAsync();
    else if (kind === 'success') result = Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    else if (kind === 'warning') result = Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    else if (kind === 'error') result = Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    else result = Haptics.impactAsync(kind === 'medium' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
    void result.catch(() => undefined);
  } catch {
    // Haptics unavailable (e.g. web or simulator).
  }
}
