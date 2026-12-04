// A duty on My Trips, whole on one calm card (there is no second "details" page): when, the two places, the customer and
// the call, the money, then the code with help or a cancellation request. It is run from the Drive tab.
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { useShell } from './Shell';
import { CancellationStatus, HelpCancellationDialog } from './Cancellation';
import { kmText, payoutCaption, payoutLabel, pickupTimeCame, tripIsActive, tripStageLabel, tripWhen, dayLabel } from './tripFormat';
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
  const sub = [day || when.date, trip.pickupAt ? `Pickup ${formatTime12(trip.pickupAt)}` : ''].filter(Boolean).join(' · ');

  // The number opens this long before pickup; the server enforces it.
  const revealMs = partnerRules().phoneRevealHours * 3600000;
  const open = !!(revealed || trip.customerPhone) || !trip.pickupAt || now >= trip.pickupAt.getTime() - revealMs;
  const digits = localMobile(revealed || trip.customerPhone);
  // A masked number says nothing to a driver: the call button is what they use.
  const phone = digits ? formatPhone(digits) : open ? '' : 'Call opens near pickup';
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
  // The state and country at the end of an address are noise here.
  const short = (address: string) => address.replace(/,\s*Tamil Nadu(\s*\d{6})?(,\s*India)?\s*$/i, '');
  const stops = [trip.pickup.address, ...(trip.via ?? []), rental || !trip.drop.address ? 'Hourly Rental' : trip.drop.address].map(short);
  const toCollect = trip.balanceDue ?? Math.max(0, trip.fareAmount - (trip.totalPaid ?? 0));
  const started = trip.subStatus !== 'Not Started';
  const helpLabel = started ? 'Trip help' : pending ? 'Request help' : trip.fleetTrip ? 'Help / Call office' : 'Help / Cancel';

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={styles.top}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.time}>{when.time ? `Report by ${when.time}` : '—'}</Text>
            <Text style={styles.small}>{sub}</Text>
          </View>
          <View style={[styles.chip, { backgroundColor: tone.bg }]}>
            <Text style={[styles.chipText, { color: tone.fg }]}>{status}</Text>
          </View>
        </View>

        <View style={styles.block}>
          {stops.map((address, i) => (
            <View key={i} style={styles.stop}>
              <View style={styles.rail}>
                <View style={[styles.dot, { backgroundColor: i === 0 ? nx.green : i === stops.length - 1 ? nx.red : nx.faint }]} />
                {i < stops.length - 1 ? <View style={styles.thread} /> : null}
              </View>
              <Text style={[styles.address, i < stops.length - 1 && { paddingBottom: 12 }]} numberOfLines={2}>
                {address || '—'}
              </Text>
            </View>
          ))}
        </View>

        <View style={[styles.block, styles.row]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name} numberOfLines={1}>{trip.customerName || 'Customer'}</Text>
            {phone ? <Text style={styles.small}>{phone}</Text> : null}
          </View>
          {open ? (
            <Pressable style={styles.call} disabled={calling} onPress={() => void call()} accessibilityRole="button" accessibilityLabel="Call customer" hitSlop={6}>
              <NxIcon name="phone" size={15} color={nx.tripRed} />
            </Pressable>
          ) : null}
        </View>
        {trip.notes ? <Text style={[styles.small, { marginTop: 8 }]}>Note: {trip.notes}</Text> : null}

        <View style={[styles.block, styles.money]}>
          <View style={styles.cell}>
            <Text style={styles.small}>{trip.paymentMode ? `Collect · ${trip.paymentMode}` : 'Collect'}</Text>
            <Text style={styles.amount}>{formatINR(toCollect)}</Text>
          </View>
          {trip.fleetTrip ? (
            <View style={[styles.cell, styles.cellRight]}>
              <Text style={styles.name}>{payoutLabel(trip)}</Text>
              <Text style={styles.small}>{payoutCaption(trip)}</Text>
            </View>
          ) : (
            <View style={[styles.cell, styles.cellRight]}>
              <Text style={styles.small}>Your payout</Text>
              <Text style={styles.amount}>{payoutLabel(trip)}</Text>
            </View>
          )}
        </View>
        {trip.timePackage ? <Text style={[styles.small, styles.note]}>{timePackageLine(trip.timePackage)}</Text> : null}
        {startNote ? <Text style={[styles.small, styles.note]}>{startNote}</Text> : null}

        <View style={styles.foot}>
          <Text style={[styles.small, { flex: 1 }]} numberOfLines={1}>{[trip.bookingId, trip.distanceKm > 0 ? kmText(trip.distanceKm) : ''].filter(Boolean).join(' · ')}</Text>
          <Pressable
            style={styles.help}
            hitSlop={8}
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
  card: { padding: 16, backgroundColor: nx.white, borderRadius: 18, borderWidth: 1, borderColor: '#ECEEF2' },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  time: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: nx.ink },
  small: { fontSize: 11, lineHeight: 16, color: nx.muted },
  chip: { maxWidth: '48%', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12 },
  chipText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', textAlign: 'center' },
  // Space, not lines, sets the parts apart.
  block: { marginTop: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stop: { flexDirection: 'row', alignItems: 'stretch', gap: 10 },
  rail: { width: 8, alignItems: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  thread: { flex: 1, width: 1, marginTop: 3, marginBottom: -4, backgroundColor: '#DDE1E7' },
  address: { flex: 1, minWidth: 0, fontSize: 13.5, lineHeight: 18, fontWeight: '600', color: nx.ink },
  name: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: nx.ink },
  call: { width: 36, height: 36, borderRadius: 18, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  money: { flexDirection: 'row', gap: 12, padding: 12, borderRadius: 12, backgroundColor: nx.page },
  cell: { flex: 1, minWidth: 0 },
  cellRight: { alignItems: 'flex-end' },
  amount: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: nx.ink },
  note: { marginTop: 8, textAlign: 'center' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 },
  help: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  helpText: { fontSize: 11.5, fontWeight: '700', color: nx.red },
});
