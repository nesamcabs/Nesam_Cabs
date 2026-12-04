// Booking details (reference wTripDetails + s-assignment-entry): route and duty facts, assignment entry, driver response,
// cancellation status, office assistance, and the payout / statement side panel.
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { useInbox } from '../../context/Inbox';
import { Sheet } from '../../components/ui';
import { DetailGrid, Page } from '../../components/shell/Page';
import { Btn, Empty, KV, MenuItem, Small, TextLink } from '../../components/kit/core';
import { Text } from '../../components/kit/Text';
import { dayTime, fullStop, placeTitle, plate, rupees, tripTypeLabel } from '../../components/kit/format';
import { goBack, goSection } from '../../navigation/navigationRef';
import { SUPPORT_PHONE } from '../../config/constants';
import { assignDeadline, missedPenaltyOf, missedPenaltyText, noShowOf, noShowText, opsFor, serviceKindOf, type PartnerRequestRecord } from '../../services/partnerOps';
import type { RootStackParamList } from '../../navigation/types';
import { CancellationSheet } from './CancellationSheet';
import { PlainSheet, SHEET_TEXT } from './PlainSheet';
import { TripSummary, TripTimeline } from './TripTimeline';
import { canChange, payoutOf, SETTLEMENT_LABEL, STAGE_BADGE, stageOf } from './logic';
import { colors, fontFamily } from '../../theme';

export function BookingDetailScreen() {
  const navigation = useNavigation();
  const { params } = useRoute<RouteProp<RootStackParamList, 'Booking'>>();
  const d = useVendorData();
  const { penalties } = useInbox();
  const [sheet, setSheet] = useState<'' | 'cancel' | 'terms'>('');
  const [now] = useState(() => Date.now());
  const b = d.bookings.find((x) => x.id === params.id || x.bookingId === params.id);
  const req = d.requests.find((r) => (r.bookingId === params.id || r.bookingId === b?.id) && r.type === 'cancellation') ?? null;

  if (!b) {
    return (
      <Page title="Booking details" subtitle={req?.bookingCode ?? params.id}>
        <Empty icon="ticket-outline" title={req?.status === 'Approved' ? 'Duty cancelled by NESAM' : 'Booking not found'}
          text={req?.status === 'Approved' ? `${req.adminReason || 'The office approved the cancellation.'} Charge: ${rupees(req.finalPenalty ?? 0)}.` : 'This booking is no longer assigned to your business.'}
          action={<Btn kind="secondary" icon="arrow-back" title="My Trips" onPress={() => goSection('Bookings')} />} />
      </Page>
    );
  }

  const st = stageOf(b);
  const ops = opsFor(d.ops, serviceKindOf(b.tripType));
  const deadline = assignDeadline(b.acceptedAt, b.pickupAt, ops, b.assignBy);
  const late = !!deadline && deadline.getTime() < now;
  const due = d.dues.find((x) => x.id === b.id) ?? null;
  const fines = penalties.filter((p) => p.bookingId === b.id);
  const [badgeLabel, badgeTone] = STAGE_BADGE[st];
  const kind = [b.tripType ? tripTypeLabel(b.tripType) : '', b.vehicleCategory].filter(Boolean).join(' · ');
  // The trip facts, two to a line; the tour cities take a whole line.
  const facts: { label: string; value: string; wide?: boolean }[] = [
    ...(b.via?.length ? [{ label: 'Tour cities', value: [placeTitle(b.pickupAddress), ...b.via, placeTitle(b.dropAddress)].join(' → '), wide: true }] : []),
    { label: 'Customer', value: b.customerName || '—' },
    { label: 'Customer mobile', value: b.customerPhoneMasked || 'Shared with the driver before pickup' },
    ...(b.includedKm ? [{ label: 'Included distance', value: `${b.includedKm} km` }] : []),
    ...(b.paymentMethod ? [{ label: 'Customer payment', value: b.paymentMethod }] : []),
    { label: 'Booking ID', value: b.bookingId },
  ];

  const main = (
    <>
      <PlainSheet style={styles.sheet}>
        {/* The back arrow sits inside the header, so it takes no line of its own above the card. */}
        <View style={styles.header}>
          <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={({ pressed }) => [styles.back, pressed && { opacity: 0.7 }]}>
            <Ionicons name="arrow-back" size={16} color={colors.primary} />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.when} numberOfLines={1} adjustsFontSizeToFit accessibilityRole="header">{b.pickupAt ? dayTime(b.pickupAt) : [b.date, b.time].filter(Boolean).join(' · ') || '—'}</Text>
            <Small style={styles.kind}><Text style={[styles.state, { color: SHEET_TEXT[badgeTone] }]}>{badgeLabel}</Text>{kind ? ` · ${kind}` : ''}</Small>
            {b.packageLine ? <Small style={styles.kind}>{b.packageLine}</Small> : null}
          </View>
        </View>
        <View style={styles.route}>
          <View style={styles.stop}>
            <View style={styles.rail}><View style={[styles.dot, { backgroundColor: '#16A34A' }]} /><View style={styles.thread} /></View>
            <View style={[styles.stopText, { paddingBottom: 8 }]}>
              <Small style={styles.stopLabel}>Pickup</Small>
              <Text style={styles.place}>{fullStop(b.pickupAddress)}</Text>
            </View>
          </View>
          <View style={styles.stop}>
            <View style={styles.rail}><View style={[styles.dot, { backgroundColor: colors.primary }]} /></View>
            <View style={styles.stopText}>
              <Small style={styles.stopLabel}>{b.completedAt ? `Drop · Completed ${dayTime(b.completedAt)}` : 'Drop'}</Small>
              <Text style={styles.place}>{fullStop(b.dropAddress)}</Text>
            </View>
          </View>
        </View>
        <View style={styles.facts}>
          {facts.map((f) => (
            <View key={f.label} style={[styles.fact, f.wide && styles.factWide]}>
              <Small style={styles.stopLabel}>{f.label}</Small>
              <Text style={styles.factValue}>{f.value}</Text>
            </View>
          ))}
        </View>
      </PlainSheet>

      {req && req.status !== 'Approved' ? <CancellationStatus r={req} /> : null}

      {st === 'Accepted' ? (
        <PlainSheet title="Driver assignment" style={styles.sheet}>
          {deadline ? (
            <View style={styles.deadline} accessibilityRole={late ? 'alert' : undefined}>
              <Text style={[styles.deadlineTitle, late && { color: SHEET_TEXT.red }]}>{late ? 'Assignment deadline missed' : `Assign by ${dayTime(deadline)}`}</Text>
              {ops.assignmentDeadlineOn ? <Text style={[styles.deadlineNote, { color: late ? SHEET_TEXT.red : SHEET_TEXT.amber }]}>Missing the deadline: {rupees(d.ops.missedAssignmentPenalty)} after office review.</Text> : null}
            </View>
          ) : null}
          <Small style={{ marginTop: 8 }}>Choose the driver, then the vehicle. The customer sees ‘Driver assigned’ once you confirm both.</Small>
          <Btn full title="Assign driver" icon="person-add" onPress={() => navigation.navigate('Assign', { id: b.id })} style={{ marginTop: 12 }} />
        </PlainSheet>
      ) : b.driverId ? (
        <PlainSheet title={st === 'Upcoming' ? 'Assigned team' : 'Assigned driver & vehicle'} style={styles.sheet} right={st === 'Upcoming' ? <Text style={[styles.headState, { color: SHEET_TEXT.green }]}>Confirmed</Text> : null}>
          <View style={styles.team}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.place} numberOfLines={1}>{b.driverName || '—'}</Text>
              <Small style={styles.kind}>{b.vehicleNumber ? plate(b.vehicleNumber) : '—'}</Small>
            </View>
            {canChange(b) ? <Btn small kind="secondary" icon="swap-horizontal" title="Change" label="Change driver or vehicle" onPress={() => navigation.navigate('Assign', { id: b.id })} /> : null}
          </View>
        </PlainSheet>
      ) : null}

      {b.driverId && st !== 'Cancelled' ? <TripTimeline b={b} /> : null}
      {st === 'Completed' ? <TripSummary b={b} /> : null}

      {st === 'On Trip' ? (
        <PlainSheet title="Trip in progress" style={styles.sheet}>
          <Small style={{ marginTop: 4 }}>Contact the office for any driver or vehicle change during a running trip.</Small>
          <View style={styles.menu}><MenuItem last icon="call-outline" title="Call NESAM office" onPress={() => void Linking.openURL(`tel:${d.ops.supportPhone}`)} /></View>
        </PlainSheet>
      ) : null}

      {canChange(b) && !(req && req.status === 'Pending') ? (
        <PlainSheet title="Need office assistance?" style={styles.sheet}>
          <View style={styles.help}>
            <Btn small kind="secondary" icon="call-outline" title="Call office" label="Call NESAM office" onPress={() => void Linking.openURL(`tel:${SUPPORT_PHONE}`)} style={{ flex: 1 }} />
            <Btn small kind="danger" icon="close-circle-outline" title="Request cancellation" onPress={() => setSheet('cancel')} style={{ flex: 1.5 }} />
          </View>
          <Small style={styles.helpNote}>The duty stays active until the office approves a cancellation.</Small>
        </PlainSheet>
      ) : null}

      {fines.length ? (
        <PlainSheet title="Penalty notices" style={styles.sheet}>
          {fines.map((p) => (
            <View key={p.id} style={styles.fine}>
              <View style={{ flex: 1 }}><Small>{p.category} · {rupees(p.amount)}</Small></View>
              <TextLink title="View notice" onPress={() => navigation.navigate('Penalty', { id: p.id })} />
            </View>
          ))}
        </PlainSheet>
      ) : null}
    </>
  );

  const terms = <MenuItem last icon="document-text-outline" title="Accepted duty terms" onPress={() => setSheet('terms')} />;
  const extras = <Point icon="receipt-outline" text="Driver collects toll, parking, state permit / tax and hill charges from the customer, with a receipt for each." />;
  const side = (
    <>
      <PlainSheet style={styles.sheet}>
        <View style={styles.payRow}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.payTitle} accessibilityRole="header">Vendor payout</Text>
            <Small>{b.payoutFinalized ? 'Finalised by NESAM finance' : 'Agreed payout for this duty'}</Small>
          </View>
          <Text style={styles.pay} numberOfLines={1}>{rupees(payoutOf(b))}</Text>
        </View>
        {st === 'Completed' ? (
          <>
            <KV style={styles.rows} rows={[
              ['Final bill', <Text key="bill" style={[styles.headState, { color: b.paymentStatus === 'Paid' ? SHEET_TEXT.green : SHEET_TEXT.amber }]}>{b.paymentStatus === 'Paid' ? 'Closed' : 'Processing'}</Text>],
              ['Settlement', <Text key="settle" style={[styles.headState, { color: due && ['Paid', 'Wallet'].includes(due.status) ? SHEET_TEXT.green : SHEET_TEXT.amber }]}>{due ? SETTLEMENT_LABEL[due.status] ?? due.status : 'Settlement pending'}</Text>],
              due ? ['Fare retained by driver / vendor', rupees(due.collectedByPartner)] : null,
              due ? ['Trip adjustment', `${due.amount < 0 ? '−' : ''}${rupees(Math.abs(due.amount))}`] : null,
              b.tollCharges ? ['Toll recorded', rupees(b.tollCharges)] : null,
            ]} />
            <View style={styles.note}>{extras}</View>
            <View style={styles.menu}>
              <MenuItem icon="receipt-outline" title="Earnings & statements" onPress={() => goSection('Earnings')} />
              {terms}
            </View>
          </>
        ) : (
          <>
            <View style={styles.note}>
              <Point icon="time-outline" text="Final accounts come after the trip. Cash is adjusted only after office verification." />
              {extras}
            </View>
            <View style={styles.menu}>{terms}</View>
          </>
        )}
      </PlainSheet>
    </>
  );

  return (
    <Page title="Booking details" subtitle={b.bookingId} controls={false}>
      <DetailGrid main={main} side={side} gap={10} />
      {sheet === 'cancel' ? <CancellationSheet booking={b} onClose={() => setSheet('')} /> : null}
      {sheet === 'terms' ? (
        <Sheet visible onClose={() => setSheet('')} title="Duty terms & penalty details">
          <KV rows={[
            ['Agreed vendor payout', rupees(payoutOf(b))],
            b.includedKm ? ['Included distance', `${b.includedKm} km`] : null,
            ['Assignment deadline', deadline ? dayTime(deadline) : '—'],
            ['Missed assignment deadline', missedPenaltyText(missedPenaltyOf(ops, b.missedPenalty))],
            ['Driver no-show', noShowText(noShowOf(ops, b.noShow))],
            [`Cancellation within ${d.ops.cancellation.graceHours} h of accepting`, rupees(0)],
            [`Cancellation after ${d.ops.cancellation.graceHours} h of accepting`, rupees(d.ops.cancellation.afterGraceCharge)],
            [`Cancellation within ${d.ops.cancellation.lastMinuteHours} h of pickup`, rupees(d.ops.cancellation.lastMinuteCharge)],
          ]} />
          <Small style={{ marginTop: 14 }}>Office-confirmed penalties are recorded in the working wallet. Only the confirmed driver and vehicle can operate the duty. Valid reasons may be waived by the NESAM office.</Small>
        </Sheet>
      ) : null}
    </Page>
  );
}

/** One thing to know about the money: a small icon and a short line. */
function Point({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }) {
  return (
    <View style={styles.point}>
      <Ionicons name={icon} size={14} color={colors.muted} style={styles.pointIcon} />
      <Small style={styles.pointText}>{text}</Small>
    </View>
  );
}

function CancellationStatus({ r }: { r: PartnerRequestRecord }) {
  const declined = r.status === 'Declined';
  return (
    <PlainSheet style={styles.sheet} title={declined ? 'Cancellation request declined' : 'Cancellation under review'} right={<Text style={[styles.headState, { color: SHEET_TEXT.amber }]}>{declined ? 'Declined' : 'Pending'}</Text>}>
      <Small style={{ marginTop: 4 }}>{declined ? 'This duty remains assigned. No cancellation charge has been deducted.' : 'The duty remains assigned until the office approves. Call NESAM if the pickup is approaching.'}</Small>
      <KV style={styles.rows} rows={[['Reason', r.reasonLabel], ['Requested', dayTime(r.requestedAt)], [declined ? 'Cancellation charge' : 'Potential charge', rupees(declined ? 0 : r.quotedPenalty)], r.adminReason ? ['Office remarks', r.adminReason] : null]} />
    </PlainSheet>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  back: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  state: { fontFamily, fontSize: 11.5, lineHeight: 17, fontWeight: '600' },
  when: { fontFamily, fontSize: 16.5, lineHeight: 23, fontWeight: '700', color: colors.ink },
  kind: { fontSize: 11.5, lineHeight: 17 },
  route: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  stop: { flexDirection: 'row', gap: 12 },
  rail: { width: 9, alignItems: 'center' },
  dot: { width: 9, height: 9, borderRadius: 5, marginTop: 4 },
  thread: { flex: 1, width: 1, backgroundColor: '#DDE1E7', marginTop: 4, marginBottom: -2 },
  stopText: { flex: 1, minWidth: 0 },
  stopLabel: { fontSize: 11, lineHeight: 16 },
  place: { fontFamily, fontSize: 13.5, lineHeight: 19, fontWeight: '600', color: colors.ink },
  facts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  fact: { width: '50%', paddingRight: 8 },
  factWide: { width: '100%' },
  factValue: { fontFamily, fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.ink },
  team: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 6 },
  rows: { marginTop: 4 },
  headState: { fontFamily, fontSize: 12, lineHeight: 19, fontWeight: '600' },
  deadline: { marginTop: 8 },
  deadlineTitle: { fontFamily, fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.ink },
  deadlineNote: { fontFamily, fontSize: 12, lineHeight: 18, fontWeight: '500' },
  // A thin line sets the rows that open something apart from the text above them.
  menu: { marginTop: 10, marginBottom: -8, borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  fine: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 },
  payRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  payTitle: { fontFamily, fontSize: 13.5, lineHeight: 20, fontWeight: '700', color: colors.primary },
  pay: { flexShrink: 0, fontFamily, fontSize: 22, lineHeight: 29, fontWeight: '700', letterSpacing: -0.5, color: colors.ink },
  note: { gap: 6, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  pointIcon: { marginTop: 2 },
  pointText: { flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 17 },
  help: { flexDirection: 'row', gap: 8, marginTop: 10 },
  helpNote: { marginTop: 6, fontSize: 11, lineHeight: 16, textAlign: 'center' },
});
