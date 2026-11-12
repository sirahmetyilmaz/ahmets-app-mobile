import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { homeColors } from '@/components/screens/home/homeTheme';
import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';

import { TTS_SPEED_OPTIONS, formatSpeed } from './ttsCore';
import type { NativeSpeechStatus } from './useNativeSpeech';

type Labels = {
  play: string;
  pause: string;
  resume: string;
  prev: string;
  next: string;
  stop: string;
  restart: string;
  bookmark: string;
  voice: string;
  speed: string;
  progress: string;
};

type TtsPlayerBarProps = {
  status: NativeSpeechStatus;
  disabled: boolean;
  progressPercent: number;
  canResume: boolean;
  speed: number;
  voiceLabel: string;
  statusText: string;
  errorText: string;
  labels: Labels;
  bottomInset: number;
  onPlayPause: () => void;
  onStop: () => void;
  onRestart: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekPercent: (percent: number) => void;
  onSpeedChange: (speed: number) => void;
  onOpenVoices: () => void;
  onBookmark: () => void;
};

function ControlButton({ icon, label, onPress, disabled, size = 22 }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean; size?: number }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={({ pressed }) => [styles.control, disabled ? styles.disabled : null, pressed ? styles.pressed : null]}
    >
      <Ionicons name={icon} size={size} color={homeColors.textPrimary} />
    </Pressable>
  );
}

export function TtsPlayerBar(props: TtsPlayerBarProps) {
  const {
    status, disabled, progressPercent, canResume, speed, voiceLabel, statusText, errorText, labels, bottomInset,
    onPlayPause, onStop, onRestart, onPrev, onNext, onSeekPercent, onSpeedChange, onOpenVoices, onBookmark,
  } = props;
  const isActive = status === 'speaking' || status === 'starting';
  const trackWidthRef = useRef(0);
  const speedScrollRef = useRef<ScrollView>(null);
  const chipXRef = useRef<Map<number, number>>(new Map());
  const speedRowWidthRef = useRef(0);

  useEffect(() => {
    const x = chipXRef.current.get(speed);
    if (x === undefined || !speedScrollRef.current) return;
    speedScrollRef.current.scrollTo({ x: Math.max(0, x - speedRowWidthRef.current / 2 + 28), animated: true });
  }, [speed]);

  const playLabel = isActive ? labels.pause : canResume ? labels.resume : labels.play;

  return (
    <View style={[styles.player, { paddingBottom: 10 + bottomInset }]}>
      <View style={styles.progressRow}>
        <Pressable
          style={styles.trackTouch}
          disabled={disabled}
          onLayout={(event) => {
            trackWidthRef.current = event.nativeEvent.layout.width;
          }}
          onPress={(event) => {
            const width = trackWidthRef.current;
            if (!width) return;
            onSeekPercent(Math.max(0, Math.min(100, Math.round((event.nativeEvent.locationX / width) * 100))));
          }}
          accessibilityRole="adjustable"
          accessibilityLabel={labels.progress}
          accessibilityValue={{ min: 0, max: 100, now: progressPercent }}
        >
          <View style={styles.track}>
            <View style={[styles.trackFill, { width: `${progressPercent}%` }]} />
          </View>
        </Pressable>
        <Text style={styles.percent} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>%{progressPercent}</Text>
      </View>

      <View style={styles.transport}>
        <ControlButton icon="play-skip-back" label={labels.prev} onPress={onPrev} disabled={disabled} />
        <ControlButton icon="refresh" label={labels.restart} onPress={onRestart} disabled={disabled || (!canResume && !isActive)} size={20} />
        <Pressable
          onPress={onPlayPause}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={playLabel}
          style={({ pressed }) => [styles.mainButton, disabled ? styles.disabled : null, pressed ? styles.pressed : null]}
        >
          <Ionicons name={isActive ? 'pause' : 'play'} size={30} color={uiColors.onPrimary} style={isActive ? null : styles.playIconOffset} />
        </Pressable>
        <ControlButton icon="stop" label={labels.stop} onPress={onStop} disabled={disabled || status === 'idle'} size={20} />
        <ControlButton icon="play-skip-forward" label={labels.next} onPress={onNext} disabled={disabled} />
      </View>

      <View style={styles.optionsRow}>
        <Pressable
          onPress={onOpenVoices}
          style={({ pressed }) => [styles.voiceButton, pressed ? styles.pressed : null]}
          accessibilityRole="button"
          accessibilityLabel={`${labels.voice}: ${voiceLabel}`}
        >
          <Ionicons name="mic-outline" size={16} color={homeColors.chipText} />
          <Text style={styles.voiceText} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{voiceLabel}</Text>
        </Pressable>
        <ControlButton icon="bookmark-outline" label={labels.bookmark} onPress={onBookmark} disabled={disabled} size={20} />
      </View>

      <ScrollView
        ref={speedScrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.speedRow}
        onLayout={(event) => {
          speedRowWidthRef.current = event.nativeEvent.layout.width;
        }}
        accessibilityLabel={labels.speed}
      >
        {TTS_SPEED_OPTIONS.map((option) => {
          const active = option === speed;
          return (
            <Pressable
              key={option}
              onPress={() => onSpeedChange(option)}
              onLayout={(event) => chipXRef.current.set(option, event.nativeEvent.layout.x)}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${labels.speed} ${formatSpeed(option)}`}
              style={({ pressed }) => [styles.speedChip, active ? styles.speedChipActive : null, pressed ? styles.pressed : null]}
            >
              <Text style={[styles.speedText, active ? styles.speedTextActive : null]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                {formatSpeed(option)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {errorText ? (
        <Text style={styles.error} accessibilityRole="alert" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{errorText}</Text>
      ) : statusText ? (
        <Text style={styles.status} accessibilityLiveRegion="polite" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{statusText}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  player: {
    gap: 8,
    paddingTop: 10,
    paddingHorizontal: 14,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: homeColors.panelBorder,
    backgroundColor: homeColors.panel,
  },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  trackTouch: { flex: 1, paddingVertical: 10 },
  track: { height: 6, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: 999, backgroundColor: homeColors.primary },
  percent: { minWidth: 44, textAlign: 'right', color: homeColors.textSecondary, fontSize: 13, fontFamily: uiFonts.extrabold, fontVariant: ['tabular-nums'] },
  transport: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  control: {
    width: 46,
    height: 46,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: homeColors.chip,
    borderWidth: 1,
    borderColor: homeColors.chipBorder,
  },
  mainButton: {
    width: 64,
    height: 64,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: homeColors.primary,
  },
  playIconOffset: { marginLeft: 4 },
  optionsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  voiceButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: homeColors.chipBorder,
    backgroundColor: homeColors.chip,
  },
  voiceText: { flex: 1, color: homeColors.chipText, fontSize: 13, fontFamily: uiFonts.bold },
  speedRow: { gap: 6, paddingRight: 8 },
  speedChip: {
    minHeight: 36,
    minWidth: 52,
    paddingHorizontal: 10,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: homeColors.chipBorder,
    backgroundColor: homeColors.chip,
  },
  speedChipActive: { backgroundColor: homeColors.chipActive, borderColor: homeColors.chipActiveBorder },
  speedText: { color: homeColors.chipText, fontSize: 13, fontFamily: uiFonts.bold, fontVariant: ['tabular-nums'] },
  speedTextActive: { color: homeColors.chipActiveText },
  status: { color: homeColors.textMuted, fontSize: 12, textAlign: 'center' },
  error: { color: homeColors.dangerText, fontSize: 12, textAlign: 'center' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
});
