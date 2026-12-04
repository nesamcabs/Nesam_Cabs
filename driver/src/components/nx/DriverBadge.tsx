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

/** The ID the driver reads out to NESAM. */
export const shownDriverId = (driverId: string) => `NSM-DR-${driverId.slice(0, 6).toUpperCase()}`;

export function DriverBadge({ driverId, name, role, status, rating, ratingCount = 0 }: Props) {
  const approved = status === 'Approved';
  const isFleet = role !== 'DCO';
  const tone = approved ? nx.green : nx.amber;
  const shownId = shownDriverId(driverId);
  return (
    <View style={styles.head}>
      <View style={styles.sealOuter}>
        <View style={styles.seal}>
          <Image source={require('../../../assets/brand/nesam-n-logo.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="NESAM" accessibilityIgnoresInvertColors />
        </View>
        <View style={[styles.sealTick, !approved && { borderColor: '#F3DFAE' }]}>
          <Ionicons name={approved ? 'checkmark-circle' : 'time'} size={16} color={tone} />
        </View>
      </View>
      <View style={styles.details}>
        <View style={styles.nameRow}>
          <Text style={styles.name} numberOfLines={2}>{name}</Text>
          <View style={[styles.rolePill, isFleet && styles.rolePillFleet]}>
            <View style={[styles.roleDot, isFleet && styles.roleDotFleet]} />
            <Text style={[styles.roleText, isFleet && styles.roleTextFleet]} numberOfLines={1}>{role}</Text>
          </View>
        </View>
        <StarRating rating={rating} count={ratingCount} />
        <View style={styles.metaRow}>
          <View style={styles.idPill}>
            <Text style={styles.idText} maxFontSizeMultiplier={1.15}>{shownId}</Text>
          </View>
          <View style={[styles.statusBadge, !approved && styles.statusBadgeWarn]}>
            <View style={[styles.statusDot, { backgroundColor: tone }]} />
            <Text style={[styles.statusText, { color: tone }]} maxFontSizeMultiplier={1.15}>{approved ? 'Verified' : status}</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  details: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4 },
  sealOuter: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FFF5F6',
    borderWidth: 1,
    borderColor: '#FAD0D7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  seal: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: nx.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sealTick: {
    position: 'absolute',
    right: -2,
    bottom: -1,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: nx.white,
    borderWidth: 1,
    borderColor: '#DDEFE4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: { width: 46, height: 46 },
  // Name and role share one line; a long name or fleet label drops the pill to the next line instead of cutting it.
  nameRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 7, rowGap: 4, maxWidth: '100%' },
  name: { flexShrink: 1, textAlign: 'center', fontSize: 16.5, lineHeight: 21, fontWeight: '700', letterSpacing: -0.3, color: nx.ink, textTransform: 'capitalize' },
  rolePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    backgroundColor: '#FFF1F3',
    borderWidth: 1,
    borderColor: '#FAD0D7',
    maxWidth: '100%',
  },
  rolePillFleet: { backgroundColor: '#EEF3FF', borderColor: '#C9D7FA' },
  roleDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: nx.red },
  roleDotFleet: { backgroundColor: '#2F5BD3' },
  roleText: { flexShrink: 1, fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: nx.redDark },
  roleTextFleet: { color: '#2F5BD3' },
  rating: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 5, rowGap: 2, maxWidth: '100%' },
  stars: { flexDirection: 'row', gap: 2 },
  ratingValue: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: nx.ink },
  ratingCount: { fontSize: 11, lineHeight: 15, fontWeight: '500', color: nx.muted },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 2, maxWidth: '100%' },
  idPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7, backgroundColor: '#F6F7F9', borderWidth: 1, borderColor: '#E4E7EC' },
  idText: { fontSize: 10.5, lineHeight: 14, fontWeight: '600', letterSpacing: 0.5, color: nx.text },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7, backgroundColor: nx.greenSoft, borderWidth: 1, borderColor: '#BFE9D0' },
  statusBadgeWarn: { backgroundColor: nx.amberSoft, borderColor: '#F3DFAE' },
  statusDot: { width: 5, height: 5, borderRadius: 2.5 },
  statusText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700' },
});
