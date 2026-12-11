// Under the route on the Drive page's "Slide to Start Trip" panel: who the customer is, their number, and three buttons:
// Call, Chat (the in-app chat with the customer, with an unread count) and Navigate to the pickup. The number follows the trip
// page's rule: held back until the reveal window opens, and the full number is fetched from the server only when the driver
// taps it. The chat opens in the same window and never shows the number.
import React, { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { isHovered, placeName } from './primitives';
import { TripChat } from './TripChat';
import { subscribeToChatUnread } from '../../services/tripChat';
import { partnerRules } from '../../utils/partnerRules';
import { revealCustomerContact } from '../../services/tripService';
import { formatPhone, localMobile } from '../../utils/format';
import { mapsDirections } from '../../utils/geo';
import { formatTime12 } from '../../utils/time';
import { nx } from '../../theme/nx';
import type { TripDetails } from '../../types/driver';

const BLUE = '#1A73E8';
const GREEN = '#0E8540';
const ORANGE = '#F26B1D';

export function StartContact({ trip, now }: { trip: TripDetails; now: number }) {
  const [revealed, setRevealed] = useState('');
  const [calling, setCalling] = useState(false);
  const [error, setError] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  useEffect(() => subscribeToChatUnread(trip.id, setUnread), [trip.id]);

  const hours = partnerRules().phoneRevealHours;
  const unlockAt = trip.pickupAt ? trip.pickupAt.getTime() - hours * 3600000 : NaN;
  // The server enforces the window; an unknown pickup time or a number already held never blocks the call.
  const open = !!(revealed || trip.customerPhone) || !Number.isFinite(unlockAt) || now >= unlockAt;
  const digits = localMobile(revealed || trip.customerPhone);
  const shown = digits ? formatPhone(digits) : trip.customerPhoneMasked || '**********';
  const canNavigate = !!(trip.pickup.address || trip.pickup.lat != null);
  // The chips under the chat's header: when the pickup is, and the route.
  const chatFacts: string[] = [];
  if (trip.pickupAt) {
    const sameDay = trip.pickupAt.toDateString() === new Date(now).toDateString();
    const day = sameDay ? 'Today' : trip.pickupAt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' });
    chatFacts.push(`Pickup ${day} ${formatTime12(trip.pickupAt)}`);
  }
  if (trip.pickup.address && trip.drop.address) chatFacts.push(`${placeName(trip.pickup.address)} → ${placeName(trip.drop.address)}`);

  /** Gets the customer's full number from the server (once), then opens the link `to` builds from it. */
  const reach = async (to: (number: string) => string) => {
    if (calling) return;
    setCalling(true);
    setError('');
    try {
      const known = revealed || (await revealCustomerContact(trip.id)).phone;
      setRevealed(known);
      const number = localMobile(known);
      if (number) await Linking.openURL(to(number));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'The customer’s number is not available yet.');
    } finally {
      setCalling(false);
    }
  };
  const call = () => reach((number) => `tel:+91${number}`);

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        {/* Only the name and number are in the box, centred; the actions are solid rounded squares beside it. */}
        <View style={styles.box}>
          <Text style={[styles.name, !open && { color: '#9BA2AC' }]} numberOfLines={1}>{trip.customerName || 'Customer'}</Text>
          <Text style={[styles.number, { color: open ? '#2A3140' : '#9BA2AC' }]} numberOfLines={1}>{shown}</Text>
        </View>
        <Pressable
          style={(s) => [styles.tile, { backgroundColor: open && !calling ? (isHovered(s) ? '#0B6E35' : GREEN) : '#B4BAC4', shadowColor: GREEN }, open && !calling && styles.lift]}
          disabled={!open || calling}
          onPress={() => void call()}
          accessibilityRole="button"
          accessibilityLabel={open ? `Call ${trip.customerName || 'customer'}` : `Customer calling opens ${hours} ${hours === 1 ? 'hour' : 'hours'} before pickup`}
        >
          <NxIcon name="phoneCall" size={21} color={nx.white} strokeWidth={2.2} />
        </Pressable>
        <Pressable
          style={(s) => [styles.tile, { backgroundColor: open ? (isHovered(s) ? '#D95A0E' : ORANGE) : '#B4BAC4', shadowColor: ORANGE }, open && styles.lift]}
          disabled={!open}
          onPress={() => setChatOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={open ? `Chat with ${trip.customerName || 'customer'}${unread ? `, ${unread} new` : ''}` : `Customer chat opens ${hours} ${hours === 1 ? 'hour' : 'hours'} before pickup`}
        >
          <Ionicons name="chatbubble-ellipses-outline" size={22} color={nx.white} />
          {open && unread > 0 ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
            </View>
          ) : null}
        </Pressable>
        {canNavigate ? (
          <Pressable
            style={(s) => [styles.tile, styles.lift, { backgroundColor: isHovered(s) ? '#1257B8' : BLUE, shadowColor: BLUE }]}
            onPress={() => void Linking.openURL(mapsDirections(trip.pickup))}
            accessibilityRole="button"
            accessibilityLabel="Navigate to the pickup in Google Maps"
          >
            <NxIcon name="navigate" size={21} color={nx.white} strokeWidth={2.2} />
          </Pressable>
        ) : null}
      </View>
      {!open ? (
        <Text style={styles.note}>{`Number opens ${hours} ${hours === 1 ? 'hour' : 'hours'} before pickup${Number.isFinite(unlockAt) ? `, ${formatTime12(new Date(unlockAt))}` : ''}.`}</Text>
      ) : null}
      {error ? <Text style={[styles.note, { color: nx.red }]}>{error}</Text> : null}
      <TripChat visible={chatOpen} onClose={() => setChatOpen(false)} bookingId={trip.id} customerName={trip.customerName} subtitle={trip.bookingId} facts={chatFacts} onCall={open ? () => void call() : undefined} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 14, marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  box: { flex: 1, minWidth: 0, height: 58, borderRadius: 16, borderWidth: 1.5, borderColor: '#CFE7DA', backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  name: { fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  number: { fontSize: 12, lineHeight: 16, fontWeight: '600', textAlign: 'center' },
  // Solid rounded squares with a small lift shadow: Call green, Navigate Google blue.
  tile: { width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  lift: { shadowOpacity: 0.4, shadowRadius: 6, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  badge: { position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: nx.tripRed, borderWidth: 2, borderColor: nx.white, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  badgeText: { fontSize: 10, lineHeight: 12, fontWeight: '800', color: nx.white },
  note: { fontSize: 11, color: nx.muted, textAlign: 'center', marginTop: 6 },
});
