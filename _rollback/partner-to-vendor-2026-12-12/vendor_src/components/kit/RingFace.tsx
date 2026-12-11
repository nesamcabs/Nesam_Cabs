// A ring that is filled part of the way round, from twelve o'clock, with rounded ends. Drawn with plain Views (two turning
// half circles), so this app needs no drawing library.
import React from 'react';
import { Animated, StyleSheet, View } from 'react-native';

export function RingFace({ size, line, color, track, drawn }: {
  size: number;
  line: number;
  color: string;
  /** The unfilled rest of the circle. */
  track: string;
  /** How far round the line has got, from 0 to 1. */
  drawn: Animated.Value | Animated.AnimatedInterpolation<number>;
}) {
  const half = size / 2;
  const box = { width: size, height: size };
  const circle = { position: 'absolute' as const, top: 0, left: 0, ...box, borderRadius: half, borderWidth: line };
  const side = { position: 'absolute' as const, top: 0, width: half, height: size, overflow: 'hidden' as const };
  const turner = { position: 'absolute' as const, top: 0, ...box };
  const cap = { position: 'absolute' as const, top: 0, left: (size - line) / 2, width: line, height: line, borderRadius: line / 2, backgroundColor: color };
  const rightTurn = drawn.interpolate({ inputRange: [0, 0.5, 1], outputRange: ['0deg', '180deg', '180deg'] });
  const leftTurn = drawn.interpolate({ inputRange: [0, 0.5, 1], outputRange: ['0deg', '0deg', '180deg'] });
  const endTurn = drawn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  // The two half circles meet at six o'clock; a dot covers the hairline there once the line has passed it.
  const pastHalf = drawn.interpolate({ inputRange: [0, 0.5, 0.51, 1], outputRange: [0, 0, 1, 1] });
  // Nothing at all is drawn on an empty ring, not even the rounded end.
  const started = drawn.interpolate({ inputRange: [0, 0.002, 1], outputRange: [0, 1, 1] });

  return (
    <View style={box}>
      <View style={[circle, { borderColor: track }]} />
      <Animated.View style={[styles.fill, { opacity: started }]}>
        {/* Each side shows only its own half; a half circle turns into view from the other side. */}
        <View style={[side, { left: half }]}>
          <Animated.View style={[turner, { left: -half, transform: [{ rotate: rightTurn }] }]}>
            <View style={[side, { left: 0 }]}><View style={[circle, { borderColor: color }]} /></View>
          </Animated.View>
        </View>
        <View style={[side, { left: 0 }]}>
          <Animated.View style={[turner, { left: 0, transform: [{ rotate: leftTurn }] }]}>
            <View style={[side, { left: half }]}><View style={[circle, { left: -half, borderColor: color }]} /></View>
          </Animated.View>
        </View>
        <Animated.View style={[cap, { top: size - line, opacity: pastHalf }]} />
        <View style={cap} />
        <Animated.View style={[turner, { left: 0, transform: [{ rotate: endTurn }] }]}>
          <View style={cap} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } });
