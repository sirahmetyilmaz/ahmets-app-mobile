import React, { forwardRef, memo, useImperativeHandle, useMemo, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Path, Text as SvgText } from 'react-native-svg';

import {
  CEKILIS_LABELED_SLICE_LIMIT,
  computeWheelSlices,
  getSliceLabelLayout,
  getWheelSliceColor,
  truncateLabel,
  type CekilisCandidate,
} from '@/components/screens/cekilis/cekilisCore';
import { ckColors } from '@/components/screens/cekilis/cekilisTheme';
import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';

const point = (center: number, radius: number, angle: number) => {
  const radian = ((angle - 90) * Math.PI) / 180;
  return { x: center + radius * Math.cos(radian), y: center + radius * Math.sin(radian) };
};

const slicePath = (center: number, radius: number, start: number, end: number) => {
  if (end - start >= 359.999) {
    return `M ${center} ${center - radius} A ${radius} ${radius} 0 1 1 ${center - 0.01} ${center - radius} Z`;
  }
  const a = point(center, radius, start);
  const b = point(center, radius, end);
  const largeArc = end - start > 180 ? 1 : 0;
  return `M ${center} ${center} L ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)} Z`;
};

type FaceProps = {
  candidates: CekilisCandidate[];
  size: number;
  highlightKey: string | null;
};

/** Static SVG face; memoised so the spin never re-renders hundreds of slices. */
const WheelFace = memo(function WheelFace({ candidates, size, highlightKey }: FaceProps) {
  const slices = useMemo(() => computeWheelSlices(candidates.map((item) => item.weight)), [candidates]);
  const center = size / 2;
  const outer = size / 2 - 8;
  const inner = size * 0.1;
  const count = candidates.length;
  const showLabels = count <= CEKILIS_LABELED_SLICE_LIMIT;
  const showPegs = count <= 72;

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <Circle cx={center} cy={center} r={outer + 6} fill={uiColors.background} stroke="rgba(255,255,255,0.14)" strokeWidth={2} />
      {candidates.map((candidate, index) => {
        const slice = slices[index];
        const color = getWheelSliceColor(index, count);
        const dimmed = highlightKey !== null && candidate.key !== highlightKey;
        const layout = showLabels ? getSliceLabelLayout(slice.end - slice.start, inner, outer, count, candidate.name.length) : null;
        // Radial labels; the left half is flipped so no label is upside down at rest.
        const flipped = slice.mid > 180;
        const labelX = flipped ? center - (outer - 12) : center + (outer - 12);
        const fontSize = layout ? Math.max(9, layout.fontSize) : 0;
        return (
          <G key={candidate.key} opacity={dimmed ? 0.4 : 1}>
            <Path d={slicePath(center, outer, slice.start, slice.end)} fill={color.fill} stroke="rgba(8,10,16,0.55)" strokeWidth={1} />
            {layout ? (
              <SvgText
                x={labelX}
                y={center}
                dy={fontSize * 0.35}
                fill={color.dark ? '#0b1220' : '#ffffff'}
                fontSize={fontSize}
                fontWeight="800"
                textAnchor={flipped ? 'start' : 'end'}
                transform={`rotate(${flipped ? slice.mid + 90 : slice.mid - 90} ${center} ${center})`}
              >
                {truncateLabel(candidate.name, layout.maxChars)}
              </SvgText>
            ) : null}
          </G>
        );
      })}
      {showPegs && count > 1
        ? slices.map((slice, index) => {
          const peg = point(center, outer + 3, slice.start);
          return <Circle key={`peg-${index}`} cx={peg.x} cy={peg.y} r={count > 36 ? 1.8 : 2.6} fill="#e8edf5" />;
        })
        : null}
      <Circle cx={center} cy={center} r={inner + 6} fill={uiColors.background} stroke="rgba(255,255,255,0.16)" strokeWidth={2} />
    </Svg>
  );
});

export type SpinTickerHandle = { setText: (text: string) => void };

/** Name under the pointer; updated imperatively during a spin so only this text re-renders. */
export const SpinTicker = forwardRef<SpinTickerHandle, { idleText: string; live: boolean; winner: boolean }>(function SpinTicker(
  { idleText, live, winner },
  ref,
) {
  const [liveText, setLiveText] = useState('');
  useImperativeHandle(ref, () => ({ setText: setLiveText }), []);
  const text = live ? liveText || idleText : idleText;
  return (
    <View style={[styles.ticker, live && styles.tickerLive, winner && !live && styles.tickerWinner]} accessible={false} importantForAccessibility="no-hide-descendants">
      <Text
        style={[styles.tickerText, (live || winner) && styles.tickerTextStrong, winner && !live && styles.tickerTextWinner]}
        numberOfLines={1}
        maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
      >
        {text}
      </Text>
    </View>
  );
});

type WheelProps = {
  candidates: CekilisCandidate[];
  size: number;
  rotation: Animated.Value;
  highlightKey: string | null;
  spinning: boolean;
  canSpin: boolean;
  onSpin: () => void;
  spinLabel: string;
};

export function CekilisWheel({ candidates, size, rotation, highlightKey, spinning, canSpin, onSpin, spinLabel }: WheelProps) {
  const rotate = rotation.interpolate({ inputRange: [0, 360], outputRange: ['0deg', '360deg'] });
  const hubSize = Math.max(56, size * 0.2);
  return (
    <View style={[styles.wheel, { width: size, height: size + 14 }]}>
      <Animated.View style={[styles.face, { width: size, height: size, transform: [{ rotate }] }]}>
        <WheelFace candidates={candidates} size={size} highlightKey={highlightKey} />
      </Animated.View>
      <View style={styles.pointerWrap} pointerEvents="none">
        <View style={styles.pointer} />
      </View>
      <Pressable
        onPress={onSpin}
        disabled={!canSpin || spinning}
        accessibilityRole="button"
        accessibilityLabel={spinLabel}
        accessibilityState={{ disabled: !canSpin || spinning, busy: spinning }}
        style={({ pressed }) => [
          styles.hub,
          { width: hubSize, height: hubSize, borderRadius: hubSize / 2, top: 14 + size / 2 - hubSize / 2, left: size / 2 - hubSize / 2 },
          (!canSpin || spinning) && styles.hubDisabled,
          pressed && styles.hubPressed,
        ]}
      >
        <Text style={styles.hubText} maxFontSizeMultiplier={1.1}>{spinning ? '…' : spinLabel.toLocaleUpperCase('tr-TR')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wheel: { alignSelf: 'center', justifyContent: 'flex-end' },
  face: { borderRadius: 999 },
  pointerWrap: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', zIndex: 2 },
  pointer: {
    width: 0,
    height: 0,
    borderLeftWidth: 14,
    borderRightWidth: 14,
    borderTopWidth: 28,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: ckColors.winner,
  },
  hub: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ckColors.primary,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.85)',
  },
  hubDisabled: { backgroundColor: ckColors.winnerBorder },
  hubPressed: { transform: [{ scale: 0.96 }] },
  hubText: { color: uiColors.onPrimary, fontSize: 12, fontFamily: uiFonts.extrabold, letterSpacing: 0.8 },
  ticker: {
    alignSelf: 'stretch',
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: ckColors.rowBorder,
    backgroundColor: ckColors.row,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickerLive: { borderColor: ckColors.chipActiveBorder, backgroundColor: ckColors.chipActive },
  tickerWinner: { borderColor: ckColors.winnerBorder, backgroundColor: ckColors.winnerSoft },
  tickerText: { color: ckColors.textSecondary, fontSize: 16, fontFamily: uiFonts.bold },
  tickerTextStrong: { color: ckColors.textPrimary, fontSize: 20, fontFamily: uiFonts.extrabold },
  tickerTextWinner: { color: ckColors.winnerText },
});
