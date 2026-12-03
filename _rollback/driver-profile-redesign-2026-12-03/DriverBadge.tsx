// The top of My Profile, the same header as the vendor app's Profile: the NESAM logo on the left with a tick, and on the right the
// name and role, the customer star rating, then the driver ID with the office's status. The group sits in the middle of the card.
import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { nx } from '../../theme/nx';

/** Five stars filled to the nearest half, then the average and how many customer ratings stand behind it. */
function StarRating({ rating, count }: { rating: number | null; count: number }) {
  const halves = Math.round((rating ?? 0) * 2);
  const total = `${count} ${count === 1 ? 'rating' : 'ratings'}`;
  const said = rating == null ? 'No ratings yet' : `Rated ${rating.toFixed(1)} out of 5${count ? ` from ${total}` : ''}`;
  return (
    <View style={styles.rating} accessible accessibilityLabel={said}>
      <View style={styles.stars}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Ionicons key={n} name={halves >= n * 2 ? 'star' : halves === n * 2 - 1 ? 'star-half' : 'star-outline'} size={13} color={nx.red} />
        ))}
      </View>
      {rating == null ? null : <Text style={styles.ratingValue} maxFontSizeMultiplier={1.15}>{rating.toFixed(1)}</Text>}
      {rating != null && !count ? null : <Text style={styles.ratingCount} maxFontSizeMultiplier={1.15}>{count ? `(${total})` : 'No ratings yet'}</Text>}
    </View>
  );
}

interface Props {
  driverId: string;
  name: string;
  role: string;
  status: string;
  /** Null until a customer has rated this driver. */
  rating: number | null;
  ratingCount?: number;
}

export function DriverBadge({ driverId, name, role, status, rating, ratingCount = 0 }: Props) {
  const approved = status === 'Approved';
  const tone = approved ? nx.green : nx.amber;
  const shownId = `NSM-DR-${driverId.slice(0, 6).toUpperCase()}`;
  return (
    <View style={styles.head}>
      <View style={styles.seal}>
        <Image source={require('../../../assets/brand/nesam-n-logo.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="NESAM" accessibilityIgnoresInvertColors />
        <View style={styles.sealTick}><Ionicons name={approved ? 'checkmark-circle' : 'time'} size={15} color={tone} /></View>
      </View>
      <View style={styles.details}>
        <Text style={styles.name} numberOfLines={2}>{name}</Text>
        <Text style={styles.role} numberOfLines={2}>{role}</Text>
        <StarRating rating={rating} count={ratingCount} />
        <View style={styles.idPill}>
          <Text style={styles.idText} maxFontSizeMultiplier={1.15}>{shownId}</Text>
          <View style={styles.idDot} />
          <Text style={[styles.statusText, { color: tone }]} maxFontSizeMultiplier={1.15}>{approved ? 'Verified' : status}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 4 },
  details: { flexShrink: 1, minWidth: 0, alignItems: 'flex-start', gap: 3 },
  seal: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center' },
  sealTick: { position: 'absolute', right: -2, bottom: 0, width: 17, height: 17, borderRadius: 9, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  logo: { width: 58, height: 58 },
  name: { textAlign: 'left', fontSize: 15, lineHeight: 19, fontWeight: '700', letterSpacing: -0.2, color: nx.ink, textTransform: 'capitalize' },
  role: { textAlign: 'left', fontSize: 10.5, lineHeight: 14, color: nx.muted, marginTop: -2 },
  rating: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-start', columnGap: 5, maxWidth: '100%' },
  stars: { flexDirection: 'row', gap: 1.5, marginLeft: -1 },
  ratingValue: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: nx.ink },
  ratingCount: { fontSize: 10.5, lineHeight: 14, fontWeight: '600', color: nx.text },
  idPill: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-start', alignSelf: 'flex-start', columnGap: 7, rowGap: 2, maxWidth: '100%' },
  idText: { fontSize: 10.5, lineHeight: 14, fontWeight: '600', letterSpacing: 0.5, color: nx.text },
  idDot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: '#E58B97' },
  statusText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700' },
});
