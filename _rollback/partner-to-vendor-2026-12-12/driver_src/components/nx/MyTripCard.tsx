// A duty on My Trips: the card is all of it (there is no second "details" page) — the payout on top, when to report, the two
// places, the customer with a call button, and help or a cancellation request; "View details" opens the full places, the trip and Duty terms. It is run from the Drive tab.
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { useShell } from './Shell';
import { NxIcon } from './Icon';
import { placeName } from './primitives';
import { CancellationStatus, HelpCancellationDialog } from './Cancellation';
import { TripDetailsPanel } from './TripDetailsPanel';
import { kmText, payoutCaption, payoutLabel, pickupTimeCame, shortDate, tripIsActive, tripStageLabel, tripWhen, dayLabel } from './tripFormat';
import { useDriverData } from '../../context/DriverData';
import { useNow } from '../../hooks/useNow';
import { revealCustomerContact } from '../../services/tripService';
import { ActionError } from '../../services/callables';
import { partnerRules } from '../../utils/partnerRules';
import { formatPhone, localMobile } from '../../utils/format';
import { describeError } from '../../utils/retry';
import { shownAt } from '../../utils/reporting';
import type { TripDetails } from '../../types/driver';
import { nx } from '../../theme/nx';

export function MyTripCard({ trip, startNote }: { trip: TripDetails; startNote?: string }) {
  const { cancellations, cancelPolicy } = useDriverData();
  const { notify, openSupport } = useShell();
  const now = useNow();
  const [helpOpen, setHelpOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [revealed, setRevealed] = useState('');
  const [calling, setCalling] = useState(false);

  const request = cancellations.find((c) => c.bookingId === trip.id) ?? null;
  const pending = request?.status === 'Pending';
  const due = pickupTimeCame(trip, now);
  const active = tripIsActive(trip) || due;
  const status = pending ? 'Cancellation under review' : due ? 'Active' : tripStageLabel(trip);

  const when = tripWhen(trip);
  const day = dayLabel(shownAt(trip), now);

  // The number opens this long before pickup; the server enforces it.
  const revealMs = partnerRules().phoneRevealHours * 3600000;
  const open = !!(revealed || trip.customerPhone) || !trip.pickupAt || now >= trip.pickupAt.getTime() - revealMs;
  const digits = localMobile(revealed || trip.customerPhone);
  const phone = digits ? formatPhone(digits) : trip.customerPhoneMasked || 'Contact opens near pickup';
  const call = async () => {
    setCalling(true);
    try {
      const number = localMobile(revealed || (await revealCustomerContact(trip.id)).phone);
      setRevealed(number);
      if (number) await Linking.openURL(`tel:+91${number}`);
    } catch (e) {
      notify('error', e instanceof ActionError ? e.message : describeError(e, 'The customer’s number is not available yet.'));
    } finally {
      setCalling(false);
    }
  };

  const started = trip.subStatus !== 'Not Started';
  const helpLabel = started ? 'Trip help' : pending ? 'Request help' : trip.fleetTrip ? 'Call office' : 'Help / Cancel';

  // The status keeps its colour on a white chip over the red top.
  const toneColor = pending ? nx.amber : active ? nx.red : nx.green;
  const name = trip.customerName || 'Customer';
  const stop = trip.localMode === 'rental' || !trip.drop.address ? 'Hourly Rental' : placeName(trip.drop.address);
  const facts = [trip.vehicleType || 'Cab', trip.fuelType === 'cng' ? 'CNG' : 'Diesel / Petrol', trip.serviceType].filter(Boolean).join(' · ');
  const cells = [
    { label: 'Report by', value: when.time || '—' },
    { label: day || 'Date', value: day ? shortDate(shownAt(trip)) : when.date },
    { label: 'Distance', value: kmText(trip.distanceKm) },
  ];

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={styles.codes}>
              <Text style={styles.code} numberOfLines={1}>{trip.bookingId}</Text>
              {trip.fleetTrip ? <Text style={styles.code}>Fleet</Text> : null}
            </View>
            <View style={styles.statusChip}>
              <Text style={[styles.statusText, { color: toneColor }]} numberOfLines={2}>{status}</Text>
            </View>
          </View>
          <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>{payoutLabel(trip)}</Text>
          <Text style={styles.caption} numberOfLines={1}>{trip.fleetTrip ? payoutCaption(trip) : `Driver payout · ${payoutCaption(trip)}`}</Text>
        </View>

        <View style={styles.strip}>
          {cells.map((c) => (
            <View key={c.label} style={styles.cell}>
              <Text style={styles.cellLabel} numberOfLines={1}>{c.label}</Text>
              <Text style={styles.cellValue} numberOfLines={1} adjustsFontSizeToFit>{c.value}</Text>
            </View>
          ))}
        </View>

        <View style={styles.body}>
          <View style={styles.route}>
            <View style={styles.place}>
              <Text style={styles.cellLabel}>From</Text>
              <Text style={styles.placeName} numberOfLines={2}>{placeName(trip.pickup.address)}</Text>
            </View>
            <NxIcon name="arrow" size={13} color={nx.red} />
            <View style={styles.place}>
              <Text style={styles.cellLabel}>To</Text>
              <Text style={styles.placeName} numberOfLines={2}>{stop}</Text>
            </View>
          </View>
          {trip.via?.length ? <Text style={styles.facts} numberOfLines={1}>Via {trip.via.map((v) => v.split(',')[0]).join(', ')}</Text> : null}

          <View style={styles.customer}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{name.trim().charAt(0).toUpperCase()}</Text>
            </View>
            <View style={styles.who}>
              <Text style={styles.name} numberOfLines={1}>{name}</Text>
              <Text style={styles.phone} numberOfLines={1}>{phone}</Text>
            </View>
            {open ? (
              <Pressable style={styles.call} disabled={calling} onPress={() => void call()} accessibilityRole="button" accessibilityLabel="Call customer" hitSlop={8}>
                <Ionicons name="call" size={12} color={nx.white} />
                <Text style={styles.callText}>Call</Text>
              </Pressable>
            ) : null}
          </View>

          <Text style={[styles.facts, styles.factsBold]}>{facts}</Text>
          {trip.notes ? <Text style={styles.facts}>Customer note: {trip.notes}</Text> : null}

          <Pressable
            style={styles.help}
            onPress={() => (started ? openSupport({ tripCode: trip.bookingId, started: true }) : setHelpOpen(true))}
            accessibilityRole="button"
            accessibilityLabel={started ? 'Trip help and call the NESAM office' : 'Help and request cancellation for this duty'}
          >
            <NxIcon name="help" size={12} color={nx.red} />
            <Text style={styles.helpText}>{helpLabel}</Text>
          </Pressable>

          <Pressable onPress={() => setMore(!more)} accessibilityRole="button" accessibilityState={{ expanded: more }} accessibilityLabel={more ? 'Hide details' : 'View details'} hitSlop={6}
            style={({ pressed }) => [styles.toggle, pressed && { opacity: 0.7 }]}>
            <Text style={styles.toggleText}>{more ? 'Hide details' : 'View details'}</Text>
            <Ionicons name={more ? 'chevron-up' : 'chevron-down'} size={12} color={nx.red} />
          </Pressable>
          {more ? <TripDetailsPanel trip={trip} /> : null}
        </View>
      </View>
      {startNote ? <Text style={styles.start}>{startNote}</Text> : null}
      {request && request.status !== 'Approved' ? <CancellationStatus request={request} /> : null}
      <HelpCancellationDialog visible={helpOpen} onClose={() => setHelpOpen(false)} trip={trip} request={request} policy={cancelPolicy} onDone={(msg) => notify('ok', msg)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexGrow: 1, width: '100%', maxWidth: 290, alignSelf: 'center', gap: 8 },
  card: { flexGrow: 1, overflow: 'hidden', backgroundColor: nx.white, borderRadius: 14, borderWidth: 1, borderColor: '#E4E7EC', shadowColor: '#162033', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  hero: { backgroundColor: nx.red, alignItems: 'center', paddingHorizontal: 9, paddingTop: 8, paddingBottom: 22 },
  heroTop: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  statusChip: { maxWidth: '52%', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 7, backgroundColor: nx.white },
  statusText: { fontSize: 9, lineHeight: 13, fontWeight: '700', textAlign: 'center' },
  codes: { flexDirection: 'row', gap: 5, flexShrink: 1 },
  code: { overflow: 'hidden', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.18)', fontSize: 9, lineHeight: 13, fontWeight: '700', color: nx.white },
  amount: { alignSelf: 'stretch', marginTop: 3, fontSize: 21, lineHeight: 27, fontWeight: '700', letterSpacing: -0.5, color: nx.white, textAlign: 'center' },
  caption: { fontSize: 9, lineHeight: 12, color: nx.white, opacity: 0.88, textAlign: 'center' },
  // The white strip sits half over the red top.
  strip: { flexDirection: 'row', marginHorizontal: 8, marginTop: -15, paddingVertical: 4, borderRadius: 10, backgroundColor: nx.white, shadowColor: '#162033', shadowOpacity: 0.13, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 3 },
  cell: { flex: 1, minWidth: 0, alignItems: 'center', paddingHorizontal: 4 },
  cellLabel: { fontSize: 9, lineHeight: 12, color: nx.muted, textAlign: 'center' },
  cellValue: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  body: { paddingHorizontal: 8, paddingTop: 7, paddingBottom: 8, gap: 6 },
  route: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  place: { flex: 1, minWidth: 0, alignItems: 'center' },
  placeName: { fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  customer: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, backgroundColor: '#FFF9FA', borderWidth: 1, borderColor: '#F7CDD3' },
  avatar: { width: 26, height: 26, borderRadius: 13, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 11, fontWeight: '700', color: nx.red },
  who: { flex: 1, minWidth: 0 },
  name: { fontSize: 11, lineHeight: 14, fontWeight: '700', color: nx.ink },
  phone: { fontSize: 9.5, lineHeight: 13, color: nx.muted },
  call: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, height: 28, paddingHorizontal: 12, borderRadius: 14, backgroundColor: '#0E8540' },
  callText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: nx.white },
  facts: { fontSize: 9.5, lineHeight: 13, color: nx.muted, textAlign: 'center' },
  factsBold: { fontWeight: '700', color: nx.ink },
  help: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 30, borderRadius: 9, backgroundColor: nx.redSoft, borderWidth: 1, borderColor: '#F7CDD3' },
  helpText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: nx.red },
  toggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, alignSelf: 'center', minHeight: 24 },
  toggleText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: nx.red },
  start: { fontSize: 11, lineHeight: 16, color: nx.muted, textAlign: 'center' },
});
