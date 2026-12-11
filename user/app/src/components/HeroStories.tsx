// The phone hero of the booking page: the service headline over photographs of places that change by themselves, each with
// its name (the website's pages/book/HeroStories.tsx). Wide windows keep the website's desktop hero.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View, type ImageSourcePropType, type StyleProp, type ViewStyle } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import Svg, { Defs, LinearGradient, Mask, Path, Rect, Stop } from 'react-native-svg';
import { colors, fonts } from '../theme';
import { NATIVE_DRIVER } from '../utils/nativeDriver';
import { splitHeadline } from '../utils/headline';

// Place names stay in English, as they are on road signs and in the booking. `shade` is how strong the shade behind the words is
// for that photo, measured so the white words read at 4.5:1 or better (the website's HeroStories.tsx uses the same numbers).
const PLACES: { name: string; image: ImageSourcePropType; shade: number }[] = [
  { name: 'Kodaikanal', image: require('../../assets/nesam/stories/kodaikanal.jpg'), shade: 0.7 },
  { name: 'Madurai', image: require('../../assets/nesam/stories/madurai.jpg'), shade: 0.65 },
  { name: 'Rameswaram', image: require('../../assets/nesam/stories/rameswaram.jpg'), shade: 0.65 },
  { name: 'Thanjavur', image: require('../../assets/nesam/stories/thanjavur.jpg'), shade: 0.65 },
];
// Darkest behind the words, gone by mid-photo (offset, strength).
const SHADE_STOPS: [number, number][] = [[0, 1], [0.3, 1], [0.45, 0.85], [0.6, 0.6], [0.75, 0.33], [0.88, 0.12], [1, 0]];
const EVERY_MS = 3600;
const FADE_MS = 1100;

export function HeroStories({ headline, subline, height, style }: { headline: string; subline: string; height: number; style?: StyleProp<ViewStyle> }) {
  const [at, setAt] = useState(0);
  const [still, setStill] = useState(false);
  const focused = useIsFocused();
  const [first, second] = splitHeadline(headline);
  const [fade] = useState(() => PLACES.map((_, i) => new Animated.Value(i === 0 ? 1 : 0)));
  const [zoom] = useState(() => PLACES.map(() => new Animated.Value(1.01)));
  const [copy] = useState(() => new Animated.Value(1));
  const [shade] = useState(() => new Animated.Value(PLACES[0]!.shade));

  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => {
      if (live) setStill(on);
    });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setStill);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);

  // The photographs only turn while this screen is in front.
  useEffect(() => {
    if (still || !focused) return undefined;
    const timer = setInterval(() => setAt((n) => (n + 1) % PLACES.length), EVERY_MS);
    return () => clearInterval(timer);
  }, [still, focused]);

  useEffect(() => {
    const shows = Animated.parallel([
      ...fade.map((value, i) => Animated.timing(value, { toValue: i === at ? 1 : 0, duration: FADE_MS, useNativeDriver: NATIVE_DRIVER })),
      Animated.timing(shade, { toValue: PLACES[at]!.shade, duration: FADE_MS, useNativeDriver: NATIVE_DRIVER }),
    ]);
    shows.start();
    if (still || !focused) return () => shows.stop();
    zoom[at]!.setValue(1.14);
    const moves = Animated.timing(zoom[at]!, { toValue: 1.01, duration: 6000, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE_DRIVER });
    moves.start();
    return () => {
      shows.stop();
      moves.stop();
    };
  }, [at, still, focused, fade, zoom, shade]);

  // A new headline rises into place.
  useEffect(() => {
    if (still) {
      copy.setValue(1);
      return;
    }
    copy.setValue(0);
    Animated.timing(copy, { toValue: 1, duration: 450, easing: Easing.out(Easing.cubic), useNativeDriver: NATIVE_DRIVER }).start();
  }, [headline, still, copy]);

  return (
    <View style={[styles.hero, { height }, style]}>
      <View style={styles.reel} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {PLACES.map((p, i) => (
          <Animated.Image key={p.name} source={p.image} resizeMode="cover" style={[styles.photo, { opacity: fade[i], transform: [{ scale: zoom[i]! }] }]} />
        ))}
      </View>

      {/* A soft shade from the top edge, behind the words only and lighter on the right; the rest of the photo keeps its colours. */}
      <Animated.View pointerEvents="none" style={[styles.shade, { opacity: shade }]}>
        <Svg width="100%" height="100%" viewBox="0 0 390 128" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="stories-shade" x1="0" y1="0" x2="0" y2="1">
              {SHADE_STOPS.map(([at2, k]) => <Stop key={at2} offset={at2} stopColor="#06080C" stopOpacity={k} />)}
            </LinearGradient>
            <LinearGradient id="stories-side" x1="0" y1="0" x2="1" y2="0">
              <Stop offset={0} stopColor="#FFFFFF" stopOpacity={1} />
              <Stop offset={0.7} stopColor="#FFFFFF" stopOpacity={1} />
              <Stop offset={1} stopColor="#FFFFFF" stopOpacity={0.35} />
            </LinearGradient>
            <Mask id="stories-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="390" height="128">
              <Rect x="0" y="0" width="390" height="128" fill="url(#stories-side)" />
            </Mask>
          </Defs>
          <Rect x="0" y="0" width="390" height="128" fill="url(#stories-shade)" mask="url(#stories-mask)" />
        </Svg>
      </Animated.View>

      <Animated.View style={[styles.copy, { opacity: copy, transform: [{ translateY: copy.interpolate({ inputRange: [0, 1], outputRange: [9, 0] }) }] }]}>
        {/* Small words straight on the photograph (no white band): one line, ink then red, the subline under it. */}
        <Text style={styles.line} accessibilityRole="header" accessibilityLiveRegion="polite" numberOfLines={2} maxFontSizeMultiplier={1.15}>
          {first} <Text style={styles.red}>{second}</Text>
        </Text>
        <Text style={styles.sub} numberOfLines={1} maxFontSizeMultiplier={1.15}>{subline}</Text>
      </Animated.View>

      <View style={styles.place} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Svg width={11} height={14} viewBox="0 0 24 30">
          <Path d="M12 0C5.4 0 0 5 0 11.5 0 20 12 30 12 30s12-10 12-18.5C24 5 18.6 0 12 0Zm0 16a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9Z" fill={colors.primary} />
        </Svg>
        <Text style={styles.placeText} maxFontSizeMultiplier={1.15}>{PLACES[at]!.name}</Text>
      </View>
    </View>
  );
}

// A soft dark shadow keeps the white letters readable on any photograph without covering it.
const HALO = { textShadowColor: 'rgba(0,0,0,0.32)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } };

const styles = StyleSheet.create({
  hero: { overflow: 'hidden', backgroundColor: '#FFFFFF' },
  reel: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  shade: { position: 'absolute', left: 0, right: 0, top: 0, height: 128 },
  photo: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' },
  copy: { paddingHorizontal: 18, paddingTop: 10 },
  line: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 22, letterSpacing: -0.2, color: '#FFFFFF', ...HALO },
  sub: { marginTop: 1, fontFamily: fonts.medium, fontSize: 11.5, lineHeight: 15, color: '#FFFFFF', ...HALO },
  red: { color: colors.primary },
  place: { position: 'absolute', left: 22, bottom: 11, flexDirection: 'row', alignItems: 'center', gap: 6, height: 26, paddingLeft: 9, paddingRight: 12, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.95)' },
  placeText: { fontFamily: fonts.semiBold, fontSize: 11.5, color: '#111318' },
});
