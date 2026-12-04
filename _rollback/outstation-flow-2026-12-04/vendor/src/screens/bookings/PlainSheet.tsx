// The white sheet of the Booking details page: the same plain look as the vehicle and driver pages (text and thin lines,
// a red heading, no ticket strip, pills or boxed rows).
import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { Text } from '../../components/kit/Text';
import { colors, fontFamily } from '../../theme';

export const SHEET_TEXT = { neutral: '#6F7785', green: '#15803D', amber: '#A15C07', red: '#C81E33', blue: '#2F5BD3' } as const;

export function PlainSheet({ title, right, children, style }: { title?: string; /** Shown at the right end of the heading line. */ right?: React.ReactNode; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.sheet, style]}>
      {title ? (
        <View style={styles.head}>
          <Text style={styles.heading} accessibilityRole="header">{title}</Text>
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { backgroundColor: colors.white, borderRadius: 16, paddingHorizontal: 18, paddingVertical: 16, minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  heading: { flexShrink: 1, fontFamily, fontSize: 13.5, lineHeight: 20, fontWeight: '700', color: colors.primary },
});
