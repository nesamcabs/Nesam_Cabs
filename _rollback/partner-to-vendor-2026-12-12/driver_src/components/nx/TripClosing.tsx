// The closing steps of a One Way, Round Trip, Multicity or Airport trip: the ending odometer photo, and the bill the driver
// confirms. A Local or Rental ride closes on its own screen (LocalRideView). The bill is the customer's own: extra
// kilometres, each charge and GST.
import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { NxButton, NxFormError } from './primitives';
import { CaptureModal } from '../../screens/PreTripScreen';
import { ActionError } from '../../services/callables';
import { createEndOdometerSession, type CaptureSession } from '../../services/verificationService';
import { describeError } from '../../utils/retry';
import { formatINR } from '../../utils/format';
import type { CustomerBill } from '../../services/tripService';
import { nx } from '../../theme/nx';

/** The row that takes the ending odometer photo. `taken` is the photo just taken, or true when the trip already holds one. */
export function EndOdometerPhoto({ tripId, taken, onTaken }: { tripId: string; taken: string | boolean; onTaken: (uri: string) => void }) {
  const [session, setSession] = useState<CaptureSession | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');

  const open = async () => {
    if (opening) return;
    setError('');
    setOpening(true);
    try {
      setSession(await createEndOdometerSession(tripId));
    } catch (e) {
      setError(e instanceof ActionError ? e.message : describeError(e, 'Could not open the camera check.'));
    } finally {
      setOpening(false);
    }
  };

  return (
    <>
      <View style={styles.row}>
        {/* Shown once the photo is taken: its thumbnail, or a tick. */}
        {taken ? (
          <View style={styles.mark}>
            {typeof taken === 'string' && taken ? <Image source={{ uri: taken }} style={styles.thumb} accessibilityLabel="Ending odometer photo" /> : <NxIcon name="check" size={14} color={nx.green} />}
          </View>
        ) : null}
        <View style={{ alignItems: 'center' }}>
          <Text style={styles.title}>Ending odometer</Text>
          {taken ? <Text style={[styles.hint, { color: nx.green }]}>Captured live</Text> : null}
        </View>
        <Pressable style={styles.take} onPress={() => void open()} disabled={opening} accessibilityRole="button" accessibilityLabel={`${taken ? 'Retake' : 'Take'} ending odometer photo`} hitSlop={7}>
          <NxIcon name={taken ? 'refresh' : 'camera'} size={12} color={nx.tripRed} />
          <Text style={styles.takeText}>{opening ? 'Opening…' : taken ? 'Retake' : 'Take photo'}</Text>
        </Pressable>
      </View>
      <NxFormError message={error} />
      {session ? (
        <CaptureModal
          session={session}
          slot="odometer"
          simple={false}
          onClose={() => setSession(null)}
          onDone={(_slot, uri) => {
            setSession(null);
            onTaken(uri);
          }}
        />
      ) : null}
    </>
  );
}

/** The amount to take from the customer, and how it was received. Nothing to choose when there is nothing to collect. */
export function CollectBox({ amount, companyPays }: { amount: number; companyPays: boolean }) {
  const collect = !companyPays && amount > 0;
  return (
    <View style={[styles.collect, !collect && { backgroundColor: nx.greenSoft }]}>
      <Text style={[styles.collectLabel, !collect && { color: nx.green }]}>{companyPays ? 'Company pays this trip' : collect ? 'Balance to collect from customer' : 'Already paid'}</Text>
      <Text style={[styles.collectValue, !collect && { color: nx.green }]} numberOfLines={1} adjustsFontSizeToFit>{formatINR(collect ? amount : 0)}</Text>
    </View>
  );
}

/**
 * The customer's bill: each charge, the GST, toll and parking, and the total. `due` is what is still to be collected and
 * `paid` what was paid before it; anything they hold beyond the fare and tolls (approved extras) is "Other charges".
 */
export function BillCard({ bill, tolls, paid, due }: { bill: CustomerBill; tolls: number; paid: number; due: number }) {
  const paise = (n: number) => Math.round(n * 100) / 100;
  const other = due > 0 ? Math.max(0, paise(due + paid - bill.total - tolls)) : 0;
  const money = (n: number) => (n < 0 ? `− ${formatINR(-n)}` : formatINR(n));
  const line = (key: string, label: string, amount: number, detail?: string, color?: string) => (
    <View key={key} style={styles.billRow}>
      <View style={styles.billName}>
        <Text style={styles.billLabel}>{label}</Text>
        {detail ? <Text style={styles.billDetail}>{detail}</Text> : null}
      </View>
      <Text style={[styles.billAmount, color ? { color } : null]}>{money(amount)}</Text>
    </View>
  );
  return (
    <View style={styles.bill}>
      {bill.lines.map((l) => line(l.key, l.label, l.amount, l.detail))}
      {bill.tax.map((t) => line(t.label, t.label, t.amount))}
      {tolls > 0 ? line('tolls', 'Toll & parking', tolls) : null}
      {other > 0.5 ? line('otherCharges', 'Other charges', other) : null}
      <View style={styles.billTotal}>
        <Text style={styles.billTotalText}>Total</Text>
        <Text style={styles.billTotalText}>{formatINR(paise(bill.total + tolls + (other > 0.5 ? other : 0)))}</Text>
      </View>
      {paid > 0 ? line('paid', 'Already paid', -paid, undefined, nx.green) : null}
    </View>
  );
}

/**
 * What the driver sees when he closes a One Way, Round Trip, Multicity or Airport trip: the kilometre limit and the kilometres
 * run, and only when the limit was passed, the extra km amount with the GST on it. The fare build-up (distance charge,
 * allowances, platform fee) is the customer's and is not shown. The GST on the extra km is the bill's GST rate applied to it.
 */
export function DriverBillSlip({ bill, totalKm, coveredKm, extraKm, tolls, paid, plain = false }: { bill: CustomerBill; totalKm: number; coveredKm: number; extraKm: number; tolls: number; paid: number; /** Rows only, without the dashed box. */ plain?: boolean }) {
  const paise = (n: number) => Math.round(n * 100) / 100;
  const extra = extraKm > 0 ? bill.lines.find((l) => l.key === 'extraKm') : undefined;
  const gst = bill.tax.reduce((sum, t) => sum + t.amount, 0);
  const taxable = bill.total - gst;
  const extraGst = extra && taxable > 0 ? paise((extra.amount * gst) / taxable) : 0;
  const row = (key: string, label: string, value: string, tone?: string) => (
    <View key={key} style={styles.slipRow}>
      <Text style={styles.slipLabel}>{label}</Text>
      <Text style={[styles.slipValue, tone ? { color: tone } : null]}>{value}</Text>
    </View>
  );
  return (
    <View style={plain ? styles.slipPlain : styles.slip}>
      {coveredKm > 0 ? row('limit', 'Km Limit', `${coveredKm} km`) : null}
      {row('run', 'Km Run', `${totalKm} km`)}
      {extra ? row('extra', `Extra Km (${extraKm} km)`, formatINR(extra.amount), nx.red) : null}
      {extra && extraGst > 0 ? row('gst', 'GST on Extra Km', formatINR(extraGst), nx.red) : null}
      {tolls > 0 ? row('tolls', 'Toll & parking', formatINR(tolls)) : null}
      {paid > 0 ? row('paid', 'Already paid', `− ${formatINR(paid)}`, nx.green) : null}
    </View>
  );
}

/** The two-button question of a popup: go back, or go on. */
export function AskButtons({ back, go, onBack, onGo }: { back: string; go: string; onBack: () => void; onGo: () => void }) {
  return (
    <View style={styles.ask}>
      <NxButton compact title={back} variant="secondary" onPress={onBack} style={{ flex: 1 }} />
      <NxButton compact title={go} onPress={onGo} style={{ flex: 1 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', gap: 7, paddingVertical: 8 },
  mark: { width: 32, height: 32, borderRadius: 16, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  thumb: { width: '100%', height: '100%' },
  title: { fontSize: 12.5, fontWeight: '600', color: nx.tripInk, textAlign: 'center' },
  hint: { fontSize: 10.5, lineHeight: 15, color: nx.muted },
  take: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: 10, borderRadius: 8, backgroundColor: nx.redSoft },
  takeText: { fontSize: 11, fontWeight: '700', color: nx.tripRed },
  collect: { alignItems: 'center', gap: 4, marginTop: 12, paddingVertical: 12, paddingHorizontal: 12, borderRadius: 12, backgroundColor: nx.redSoft },
  collectLabel: { fontSize: 11.5, fontWeight: '700', color: nx.redDark },
  collectValue: { fontSize: 28, lineHeight: 34, fontWeight: '700', color: nx.redDark },
  ask: { flexDirection: 'row', gap: 10 },
  slip: { marginTop: 14, borderWidth: 2, borderStyle: 'dashed', borderColor: '#F3B9BE', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 4 },
  slipPlain: { marginTop: 4 },
  slipRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#ECEEF0' },
  slipLabel: { flexShrink: 1, fontSize: 16, lineHeight: 22, fontWeight: '400', color: nx.tripInk },
  slipValue: { fontSize: 16, lineHeight: 22, fontWeight: '800', color: nx.tripInk },
  bill: { marginTop: 12, paddingVertical: 4 },
  billRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingVertical: 5 },
  billName: { flex: 1 },
  billLabel: { fontSize: 12.5, color: nx.tripInk },
  billDetail: { fontSize: 10.5, lineHeight: 15, color: nx.muted },
  billAmount: { fontSize: 12.5, fontWeight: '700', color: nx.tripInk },
  billTotal: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4, paddingTop: 8, borderTopWidth: 1, borderStyle: 'dashed', borderColor: '#E2E5EA' },
  billTotalText: { fontSize: 15, fontWeight: '700', color: nx.tripInk },
});
