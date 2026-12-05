// A duty on My Trips: the ticket is all of it (there is no second "details" page) — the customer with a call button, the two
// places, the payout, and help or a cancellation request where "View Details" used to be. It is run from the Drive tab.
import React, { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { useShell } from './Shell';
import { placeName } from './primitives';
import { BoardingTicket } from './BoardingTicket';
import { CancellationStatus, HelpCancellationDialog } from './Cancellation';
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
  const [revealed, setRevealed] = useState('');
  const [calling, setCalling] = useState(false);

  const request = cancellations.find((c) => c.bookingId === trip.id) ?? null;
  const pending = request?.status === 'Pending';
  const due = pickupTimeCame(trip, now);
  const active = tripIsActive(trip) || due;
  const status = pending ? 'Cancellation under review' : due ? 'Active' : tripStageLabel(trip);

  const when = tripWhen(trip);
  const day = dayLabel(shownAt(trip), now);
  const date = `${day || when.date}${day === 'Today' || day === 'Tomorrow' ? ` · ${shortDate(shownAt(trip))}` : ''}`;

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

  return (
    <View style={styles.wrap}>
      <BoardingTicket
        tone={pending ? 'amber' : active ? 'red' : 'green'}
        time={when.time ? `Report by ${when.time}` : '—'}
        date={date}
        status={status}
        customerName={trip.customerName || 'Customer'}
        customerPhone={phone}
        onCall={open ? () => void call() : undefined}
        calling={calling}
        from={placeName(trip.pickup.address)}
        to={trip.localMode === 'rental' || !trip.drop.address ? 'Hourly Rental' : placeName(trip.drop.address)}
        via={trip.via}
        meta={[trip.vehicleType || 'Cab', trip.fuelType === 'cng' ? 'CNG' : 'Diesel / Petrol', kmText(trip.distanceKm), trip.serviceType].filter(Boolean).join(' · ')}
        code={trip.bookingId}
        fleetTrip={trip.fleetTrip}
        amount={payoutLabel(trip)}
        caption={trip.fleetTrip ? payoutCaption(trip) : `Driver payout · ${payoutCaption(trip)}`}
        note={trip.notes ? `Customer note: ${trip.notes}` : undefined}
        action={{
          label: helpLabel,
          accessibilityLabel: started ? 'Trip help and call the NESAM office' : 'Help and request cancellation for this duty',
          onPress: () => (started ? openSupport({ tripCode: trip.bookingId, started: true }) : setHelpOpen(true)),
        }}
      />
      {startNote ? <Text style={styles.start}>{startNote}</Text> : null}
      {request && request.status !== 'Approved' ? <CancellationStatus request={request} /> : null}
      <HelpCancellationDialog visible={helpOpen} onClose={() => setHelpOpen(false)} trip={trip} request={request} policy={cancelPolicy} onDone={(msg) => notify('ok', msg)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexGrow: 1, gap: 10 },
  start: { fontSize: 11, lineHeight: 16, color: nx.muted, textAlign: 'center' },
});
