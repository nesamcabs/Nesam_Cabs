// The top of My Profile, the same centred header as the vendor app's Profile: the photo (or initials) in a dashed seal
// with a tick, the name and role, the customer star rating, then one pill with the driver ID and the office's status.
import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { initials } from '../../utils/format';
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
  photoUrl?: string;
  status: string;
  /** Null until a customer has rated this driver. */
  rating: number | null;
  ratingCount?: number;
}

export function DriverBadge({ driverId, name, role, photoUrl, status, rating, ratingCount = 0 }: Props) {
  const approved = status === 'Approved';
  const tone = approved ? nx.green : nx.amber;
  const shownId = `NSM-DR-${driverId.slice(0, 6).toUpperCase()}`;
  return (
    <View style={styles.head}>
      <View style={styles.seal}>
        <View style={styles.avatar}>
          {photoUrl ? (
            <Image source={{ uri: photoUrl }} style={styles.photo} accessibilityIgnoresInvertColors />
          ) : (
            <Text style={styles.avatarText} maxFontSizeMultiplier={1.1}>{initials(name)}</Text>
          )}
        </View>
        <View style={styles.sealTick}><Ionicons name={approved ? 'checkmark-circle' : 'time'} size={15} color={tone} /></View>
      </View>
      <Text style={styles.name} numberOfLines={2}>{name}</Text>
      <Text style={styles.role} numberOfLines={2}>{role}</Text>
      <StarRating rating={rating} count={ratingCount} />
      <View style={styles.idPill}>
        <Text style={styles.idText} maxFontSizeMultiplier={1.15}>{shownId}</Text>
        <View style={styles.idDot} />
        <Text style={[styles.statusText, { color: tone }]} maxFontSizeMultiplier={1.15}>{approved ? 'Verified' : status}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', gap: 4 },
  seal: { width: 52, height: 52, borderRadius: 26, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#E58B97', alignItems: 'center', justifyContent: 'center' },
  sealTick: { position: 'absolute', right: -3, bottom: -1, width: 17, height: 17, borderRadius: 9, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 42, height: 42, borderRadius: 21, overflow: 'hidden', backgroundColor: nx.red, alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  avatarText: { fontSize: 14, fontWeight: '700', color: nx.white, letterSpacing: 0.4 },
  name: { alignSelf: 'stretch', textAlign: 'center', fontSize: 15, lineHeight: 19, fontWeight: '700', letterSpacing: -0.2, color: nx.ink, textTransform: 'capitalize' },
  role: { alignSelf: 'stretch', textAlign: 'center', fontSize: 10.5, lineHeight: 14, color: nx.muted, marginTop: -2 },
  rating: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 5, maxWidth: '100%' },
  stars: { flexDirection: 'row', gap: 1.5 },
  ratingValue: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: nx.ink },
  ratingCount: { fontSize: 10.5, lineHeight: 14, fontWeight: '600', color: nx.text },
  idPill: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 7, rowGap: 2, maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: '#F7CDD3', backgroundColor: '#FFF8F9' },
  idText: { fontSize: 10.5, lineHeight: 14, fontWeight: '600', letterSpacing: 0.5, color: nx.text },
  idDot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: '#E58B97' },
  statusText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700' },
});
