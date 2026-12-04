// A duty on My Trips: everything about it on the one card, so there is no second "details" page — times, status, the
// customer (and the call), both places, the money, and help or a cancellation request. It is run from the Drive tab.
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { useShell } from './Shell';
import { CancellationStatus, HelpCancellationDialog } from './Cancellation';
import { kmText, payoutCaption, payoutLabel, pickupTimeCame, shortDate, tripIsActive, tripStageLabel, tripWhen, dayLabel } from './tripFormat';
import { useDriverData } from '../../context/DriverData';
import { useNow } from '../../hooks/useNow';
import { revealCustomerContact } from '../../services/tripService';
import { ActionError } from '../../services/callables';
import { partnerRules } from '../../utils/partnerRules';
import { formatINR, formatPhone, localMobile } from '../../utils/format';
import { describeError } from '../../utils/retry';
import { shownAt } from '../../utils/reporting';
import { formatTime12 } from '../../utils/time';
import { timePackageLine } from '../../utils/timePackage';
import type { TripDetails } from '../../types/driver';
import { nx } from '../../theme/nx';

export function MyTripCard({ trip, startNote }: { trip: TripDetails; startNote?: string }) {
  const { cancellations, cancelPolicy } = useDriverData();
  const { notify, openSupport } = useShell();
  const now = useNow();
  const [helpOpen, setHelpOpen] = useState(false);
  const [revealed, setRevealed] = useState('');
  const [calling, setCalling] = useState(false);

  const request = cancellations.find((c) => c.bookingId === trip.id) ?? null;
  const pending = request?.status === 'Pending';
  const due = pickupTimeCame(trip, now);
  const active = tripIsActive(trip) || due;
  const status = pending ? 'Cancellation under review' : due ? 'Active' : tripStageLabel(trip);
  const tone = pending ? { fg: nx.amber, bg: nx.amberSoft } : active ? { fg: nx.redDark, bg: nx.redSoft } : { fg: nx.green, bg: nx.greenSoft };

  const when = tripWhen(trip);
  const day = dayLabel(shownAt(trip), now);
  const date = `${day || when.date}${day === 'Today' || day === 'Tomorrow' ? ` · ${shortDate(shownAt(trip))}` : ''}`;
  const sub = [date, trip.pickupAt ? `Pickup ${formatTime12(trip.pickupAt)}` : '', trip.paymentMode].filter(Boolean).join(' · ');

  // The number opens this long before pickup; the server enforces it.
  const revealMs = partnerRules().phoneRevealHours * 3600000;
  const open = !!(revealed || trip.customerPhone) || !trip.pickupAt || now >= trip.pickupAt.getTime() - revealMs;
  const digits = localMobile(revealed || trip.customerPhone);
  const phone = digits ? formatPhone(digits) : trip.customerPhoneMasked || 'Opens near pickup';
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

  const rental = trip.localMode === 'rental';
  const stops = [trip.pickup.address, ...(trip.via ?? []), rental || !trip.drop.address ? 'Hourly Rental' : trip.drop.address];
  const toCollect = trip.balanceDue ?? Math.max(0, trip.fareAmount - (trip.totalPaid ?? 0));
  const started = trip.subStatus !== 'Not Started';
  const helpLabel = started ? 'Trip help' : pending ? 'Request help' : trip.fleetTrip ? 'Help / Call office' : 'Help / Cancel';

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={[styles.accent, { backgroundColor: tone.fg }]} />
        <View style={styles.body}>
          <View style={styles.top}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.time}>{when.time ? `Report by ${when.time}` : '—'}</Text>
              <Text style={styles.small}>{sub}</Text>
              {trip.timePackage ? <Text style={styles.small}>{timePackageLine(trip.timePackage)}</Text> : null}
            </View>
            <View style={[styles.chip, { backgroundColor: tone.bg }]}>
              <Text style={[styles.chipText, { color: tone.fg }]}>{status}</Text>
            </View>
          </View>

          <View style={styles.part}>
            {stops.map((address, i) => (
              <View key={i} style={[styles.stop, i > 0 && { marginTop: 8 }]}>
                <View style={[styles.dot, { backgroundColor: i === 0 ? nx.green : i === stops.length - 1 ? nx.red : nx.faint }]} />
                <Text style={styles.address}>{address || '—'}</Text>
              </View>
            ))}
          </View>

          <View style={[styles.part, styles.row]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.name} numberOfLines={1}>{trip.customerName || 'Customer'}</Text>
              <Text style={styles.small}>{phone}</Text>
            </View>
            {open ? (
              <Pressable style={styles.call} disabled={calling} onPress={() => void call()} accessibilityRole="button" accessibilityLabel="Call customer" hitSlop={6}>
                <NxIcon name="phone" size={15} color={nx.tripRed} />
              </Pressable>
            ) : null}
          </View>

          <View style={[styles.part, styles.row]}>
            <Text style={[styles.small, { flex: 1 }]}>{[trip.vehicleType || 'Cab', kmText(trip.distanceKm), trip.serviceType].filter(Boolean).join(' · ')}</Text>
            <Text style={styles.code}>{trip.bookingId}</Text>
          </View>
          {trip.notes ? <Text style={[styles.small, { marginTop: 6 }]}>Customer note: {trip.notes}</Text> : null}

          <View style={[styles.part, styles.row]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.small}>Collect from customer</Text>
              <Text style={styles.amount}>{formatINR(toCollect)}</Text>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.small}>{trip.fleetTrip ? payoutCaption(trip) : `Driver payout · ${payoutCaption(trip)}`}</Text>
              <Text style={styles.amount}>{payoutLabel(trip)}</Text>
            </View>
          </View>

          {startNote ? <Text style={[styles.small, styles.note]}>{startNote}</Text> : null}
          <Pressable
            style={styles.help}
            onPress={() => (started ? openSupport({ tripCode: trip.bookingId, started: true }) : setHelpOpen(true))}
            accessibilityRole="button"
            accessibilityLabel={started ? 'Trip help and call the NESAM office' : 'Help and request cancellation for this duty'}
          >
            <NxIcon name="help" size={13} color={nx.red} />
            <Text style={styles.helpText}>{helpLabel}</Text>
          </Pressable>
        </View>
      </View>
      {request && request.status !== 'Approved' ? <CancellationStatus request={request} /> : null}
      <HelpCancellationDialog visible={helpOpen} onClose={() => setHelpOpen(false)} trip={trip} request={request} policy={cancelPolicy} onDone={(m) => notify('ok', m)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexGrow: 1, gap: 10 },
  card: { overflow: 'hidden', backgroundColor: nx.white, borderRadius: 16, borderWidth: 1, borderColor: '#E4E7EC' },
  accent: { height: 3.5 },
  body: { padding: 13 },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  time: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: nx.ink },
  small: { fontSize: 11, lineHeight: 15, color: nx.muted },
  chip: { maxWidth: '48%', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  chipText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', textAlign: 'center' },
  part: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: nx.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stop: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  address: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: '700', color: nx.ink },
  name: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: nx.ink },
  call: { width: 36, height: 36, borderRadius: 11, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  code: { fontSize: 10, fontWeight: '700', color: nx.text },
  amount: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: nx.ink },
  note: { marginTop: 10, textAlign: 'center' },
  help: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 36, marginTop: 10, borderRadius: 10, backgroundColor: nx.redSoft },
  helpText: { fontSize: 12, fontWeight: '700', color: nx.red },
});
