import React, { useMemo, useRef } from 'react';
import { Animated, PanResponder, StyleProp, View, ViewStyle } from 'react-native';

type TakvimSwipeAreaProps = {
  children: React.ReactNode;
  /** offset -1 = previous period (swipe right), +1 = next period (swipe left). */
  onSwipe: (offset: -1 | 1) => void;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
};

const SWIPE_DISTANCE = 56;
const SWIPE_VELOCITY = 0.45;

/**
 * Horizontal swipe between periods (months / weeks / days). Vertical drags are left to the
 * parent list, taps go to the children; only a clearly horizontal drag is claimed.
 */
export function TakvimSwipeArea({ children, onSwipe, style, disabled = false }: TakvimSwipeAreaProps) {
  const translateX = useRef(new Animated.Value(0)).current;
  const widthRef = useRef(320);
  const onSwipeRef = useRef(onSwipe);
  onSwipeRef.current = onSwipe;
  const animatingRef = useRef(false);

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) => (
      !disabled
      && !animatingRef.current
      && Math.abs(gesture.dx) > 14
      && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5
    ),
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_event, gesture) => {
      translateX.setValue(gesture.dx * 0.85);
    },
    onPanResponderRelease: (_event, gesture) => {
      const goNext = gesture.dx < -SWIPE_DISTANCE || gesture.vx < -SWIPE_VELOCITY;
      const goPrev = gesture.dx > SWIPE_DISTANCE || gesture.vx > SWIPE_VELOCITY;
      if (!goNext && !goPrev) {
        Animated.spring(translateX, { toValue: 0, useNativeDriver: true, damping: 18, stiffness: 220 }).start();
        return;
      }
      const direction = goNext ? -1 : 1;
      const width = widthRef.current;
      animatingRef.current = true;
      Animated.timing(translateX, { toValue: direction * width, duration: 140, useNativeDriver: true }).start(() => {
        onSwipeRef.current(goNext ? 1 : -1);
        translateX.setValue(-direction * width * 0.6);
        Animated.timing(translateX, { toValue: 0, duration: 170, useNativeDriver: true }).start(() => {
          animatingRef.current = false;
        });
      });
    },
    onPanResponderTerminate: () => {
      Animated.spring(translateX, { toValue: 0, useNativeDriver: true }).start();
    },
  }), [disabled, translateX]);

  return (
    <View
      style={[{ overflow: 'hidden' }, style]}
      onLayout={(event) => {
        widthRef.current = Math.max(200, event.nativeEvent.layout.width);
      }}
      {...responder.panHandlers}
    >
      <Animated.View style={{ transform: [{ translateX }] }}>
        {children}
      </Animated.View>
    </View>
  );
}
