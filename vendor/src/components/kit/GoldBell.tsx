// The notification bell of the Nesam Cabs website (user/web HeaderIcons.tsx, BellRingIcon), as two pictures: the orange
// waves stay still and the gold bell swings while something is unread. The driver app has the same file.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Platform, StyleSheet, View } from 'react-native';

export function GoldBell({ ringing, size = 32 }: { ringing?: boolean; size?: number }) {
  const [beat] = useState(() => new Animated.Value(0));
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let alive = true;
    if (ringing) AccessibilityInfo.isReduceMotionEnabled()?.then((reduce) => { if (alive) setAllowed(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, [ringing]);

  useEffect(() => {
    if (!ringing || !allowed) return undefined;
    const loop = Animated.loop(Animated.timing(beat, { toValue: 1, duration: 4000, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }));
    loop.start();
    return () => { loop.stop(); beat.setValue(0); };
  }, [ringing, allowed, beat]);

  // The bell hangs from its knob, a little below the top edge of the picture.
  const hang = size * 0.397;
  const rotate = beat.interpolate({ inputRange: [0, 0.7, 0.74, 0.78, 0.82, 0.86, 0.9, 1], outputRange: ['0deg', '0deg', '14deg', '-12deg', '8deg', '-5deg', '2deg', '0deg'] });
  const box = { width: size, height: size };

  return (
    <View style={box}>
      <Image source={require('../../../assets/brand/bell-waves.png')} style={[styles.layer, box]} resizeMode="contain" accessibilityIgnoresInvertColors />
      <Animated.View style={[styles.layer, box, { transform: [{ translateY: -hang }, { rotate }, { translateY: hang }] }]}>
        <Image source={require('../../../assets/brand/bell-body.png')} style={box} resizeMode="contain" accessibilityIgnoresInvertColors />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', top: 0, left: 0 },
});
