// The fuel choice as small boxes, one colour for each fuel: a tinted icon square and the name. The chosen box takes its
// fuel's colour. CNG and Diesel match the People Taxi cab page (its icons and colours); Petrol and Electric follow the same look.
import React from 'react';
import { Image, Pressable, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import { Text } from '../kit/Text';
import { colors, fontFamily } from '../../theme';

type Look = { icon: ImageSourcePropType; tile: string; line: string; soft: string; text: string };

const LOOKS: Record<string, Look> = {
  Diesel: { icon: require('../../../assets/fuel/diesel.png'), tile: '#FFF0DC', line: '#E07B00', soft: '#FFF4E0', text: '#A85A00' },
  Petrol: { icon: require('../../../assets/fuel/petrol.png'), tile: '#E8F0FF', line: '#2F6DF6', soft: '#EDF3FF', text: '#1D4FC4' },
  CNG: { icon: require('../../../assets/fuel/cng.png'), tile: '#E2F6E9', line: '#16A34A', soft: '#E8F8EE', text: '#11773A' },
  Electric: { icon: require('../../../assets/fuel/electric.png'), tile: '#F0EAFD', line: '#7C4DDB', soft: '#F4EFFD', text: '#5B2FB0' },
};

export function FuelTypeBoxes({ options, value, onChange, locked }: { options: readonly string[]; value: string; onChange: (fuel: string) => void; /** Shown, not changeable: the other fuels fade. */ locked?: boolean }) {
  return (
    <View style={styles.row} accessibilityRole="radiogroup">
      {options.map((f) => {
        const on = value === f;
        const look = LOOKS[f];
        return (
          <Pressable key={f} onPress={() => onChange(f)} disabled={locked} accessibilityRole="radio" accessibilityState={{ selected: on, disabled: !!locked }} accessibilityLabel={f}
            style={({ pressed }) => [styles.box, on && look && { borderColor: look.line, backgroundColor: look.soft }, locked && !on && styles.boxFaded, pressed && { opacity: 0.8 }]}>
            {look ? <View style={[styles.tile, { backgroundColor: look.tile }]}><Image source={look.icon} style={styles.icon} /></View> : null}
            <Text style={[styles.text, on && look && { color: look.text }]} numberOfLines={1}>{f}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 6 },
  // The icon sits above the name, so the name has the whole box: side by side, Poppins cut every name on a phone.
  box: { flex: 1, minWidth: 0, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: 4, paddingHorizontal: 2, borderRadius: 11, borderWidth: 1.5, borderColor: '#D9DFE9', backgroundColor: colors.white },
  boxFaded: { opacity: 0.4 },
  tile: { width: 22, height: 22, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 16, height: 16 },
  text: { alignSelf: 'stretch', textAlign: 'center', fontFamily, fontSize: 11, lineHeight: 15, fontWeight: '700', color: colors.ink },
});
