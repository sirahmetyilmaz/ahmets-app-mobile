import React, { useEffect, useState } from 'react';
import { type StyleProp, type TextStyle } from 'react-native';

import { HText } from '@/components/screens/home/HomeText';

type TranslateFn = (tr: string, en: string) => string;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Full remaining text. Seconds are dropped while more than one day remains. */
export const formatCountdownRemaining = (targetTime: number, now: number, tx: TranslateFn) => {
  if (!Number.isFinite(targetTime)) return '--';
  const distance = targetTime - now;
  if (distance < 0) return tx('Süre doldu!', 'Time is up!');
  const days = Math.floor(distance / DAY_MS);
  const hours = Math.floor((distance % DAY_MS) / (1000 * 60 * 60));
  const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((distance % (1000 * 60)) / 1000);
  if (distance > DAY_MS) {
    return `${days}${tx('g', 'd')} ${hours}${tx('s', 'h')} ${minutes}${tx('dk', 'm')}`;
  }
  return `${hours}${tx('s', 'h')} ${minutes}${tx('dk', 'm')} ${seconds}${tx('sn', 's')}`;
};

/** Short form for chips: two largest units, no seconds. */
export const formatCountdownShort = (targetTime: number, now: number, tx: TranslateFn) => {
  if (!Number.isFinite(targetTime)) return '--';
  const distance = targetTime - now;
  if (distance < 0) return tx('doldu', 'over');
  const days = Math.floor(distance / DAY_MS);
  const hours = Math.floor((distance % DAY_MS) / (1000 * 60 * 60));
  const minutes = Math.max(1, Math.ceil((distance % (1000 * 60 * 60)) / (1000 * 60)));
  if (days > 0) return `${days}${tx('g', 'd')} ${hours}${tx('s', 'h')}`;
  if (hours > 0) return `${hours}${tx('s', 'h')} ${Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60))}${tx('dk', 'm')}`;
  return `${minutes}${tx('dk', 'm')}`;
};

/** Ticks on its own so the (large) Home screen does not re-render every second. */
export const CountdownRemainingText = React.memo(function CountdownRemainingText({
  targetDate,
  active,
  tx,
  style,
  variant = 'full',
}: {
  targetDate: Date;
  active: boolean;
  tx: TranslateFn;
  style?: StyleProp<TextStyle>;
  variant?: 'full' | 'short';
}) {
  const targetTime = new Date(targetDate).getTime();
  const [now, setNow] = useState(() => Date.now());
  // Without seconds on screen a slow tick is enough; switches to 1s ticks for the last day.
  const slowTick = variant === 'short' || targetTime - now > DAY_MS + 60 * 1000;

  useEffect(() => {
    if (!active) return undefined;
    const startedAt = Date.now();
    setNow(startedAt);
    if (!Number.isFinite(targetTime) || targetTime < startedAt) return undefined;
    const interval = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current > targetTime) clearInterval(interval);
    }, slowTick ? 30 * 1000 : 1000);
    return () => clearInterval(interval);
  }, [active, targetTime, slowTick]);

  const text = variant === 'short' ? formatCountdownShort(targetTime, now, tx) : formatCountdownRemaining(targetTime, now, tx);
  return <HText style={style}>{text}</HText>;
});
