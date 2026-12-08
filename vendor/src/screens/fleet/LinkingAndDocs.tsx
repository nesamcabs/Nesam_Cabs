// Swap vehicle or driver (formerly Linking requests) and Documents & verification (reference wDocuments).
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { Page } from '../../components/shell/Page';
import { displayDate } from '../../components/fields';
import { Avatar, Badge, Btn, Empty, H2, Notice, Panel, SectionLine, Small } from '../../components/kit/core';
import { PlateTag, RecordCard, TransferLane } from '../../components/fleet/FlowKit';
import { dayTime, plate } from '../../components/kit/format';
import { linkIsOpen } from '../../services/partnerLinks';
import { BUSINESS_REG_TYPES, IDENTITY_PROOF_TYPES } from '../../config/onboarding';
import { partnerRules } from '../../utils/partnerRules';
import type { StoredFile } from '../../types/vendor';
import { daysUntil } from '../../utils/wallet';
import { CodePanel, fromLabel, linkText, linkTone } from './sheets';
import { SwapDriver, SwapVehicle } from './SwapFlows';
import { vehicleDocsFor } from './logic';
import { colors, fontFamily } from '../../theme';

/**
 * Swap a vehicle or a driver that is already on NESAM into this fleet, and follow the requests that are still open.
 * Shown inline on the Fleet page when its Swap button is pressed (there is no separate page).
 */
export function SwapPanel({ kind, onClose }: { kind: 'vehicle' | 'driver'; onClose?: () => void }) {
  const navigation = useNavigation();
  const { links, profile, bookings, errors } = useVendorData();
  // A request just made is shown (with its code box) inside the flow, so it is left out of the open list below.
  const [shown, setShown] = useState<string[]>([]);

  // Still open: mine waiting for a code or for the office, and other fleets asking to take one of mine.
  // Swap vehicle lists vehicle requests only, and Swap driver the driver ones.
  const open = links.filter((l) => l.kind === kind && linkIsOpen(l) && !shown.includes(l.id) && (l.toVendorId === profile.id || l.fromVendorId === profile.id));

  return (
    <View style={{ marginBottom: 18 }}>
      {errors.links ? <Notice tone="red" title="Requests could not load" text={errors.links} style={{ marginBottom: 12 }} /> : null}
      {kind === 'vehicle' ? <SwapVehicle onClose={onClose} onSent={(id) => setShown((x) => [...x, id])} /> : <SwapDriver onClose={onClose} onSent={(id) => setShown((x) => [...x, id])} />}

      {open.length ? (
        <View style={{ marginTop: 28 }}>
          <SectionLine title="Open requests" meta={`${open.length}`} />
          <View style={{ gap: 16 }}>
            {open.map((l) => {
              const mine = l.toVendorId === profile.id;
              // Booked duties of mine that hold up a move: reassign them so the request can finish.
              const holding = l.blockedBookingIds.map((id) => bookings.find((b) => b.id === id)).filter((b): b is NonNullable<typeof b> => !!b);
              return (
                <RecordCard key={l.id} eyebrow={`${l.kind === 'driver' ? 'DRIVER' : 'VEHICLE'} · ${l.id.slice(0, 8).toUpperCase()}`} badge={<Badge label={linkText[l.status]} tone={linkTone[l.status]} />}>
                  <View style={styles.head}>
                    {l.kind === 'driver' ? <Avatar name={l.subjectLabel} size={42} /> : null}
                    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                      {l.kind === 'vehicle' ? <PlateTag value={plate(l.subjectLabel)} /> : <H2>{l.subjectLabel}</H2>}
                      <Small>{mine ? 'Coming to your fleet' : 'Another fleet asked for this'} · {dayTime(l.createdAt)}</Small>
                    </View>
                  </View>
                  <TransferLane fromLabel="FROM" toLabel="TO" from={fromLabel(l)} to={l.toVendorName} />
                  {!mine ? (
                    <Notice tone="amber" icon="swap-horizontal-outline" title={`${l.toVendorName} asked to take this from your fleet`}
                      text={l.blockedReason || 'Reassign any booked duties of this record first; the NESAM office finishes the move once nothing is open.'} style={{ marginTop: 12 }} />
                  ) : null}
                  {!mine && holding.length ? (
                    <View style={{ marginTop: 10, gap: 8 }}>
                      <Small>Reassign these duties so it can move:</Small>
                      {holding.map((b) => <Btn key={b.id} kind="secondary" small icon="ticket-outline" title={`${b.bookingId} · ${b.driverName || b.vehicleNumber || 'open duty'}`} onPress={() => navigation.navigate('Booking', { id: b.id })} />)}
                    </View>
                  ) : null}
                  {mine ? <View style={{ marginTop: 12 }}><CodePanel link={l} /></View> : null}
                </RecordCard>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * One business document as a status line. Files are uploaded once and are not opened again from here; only a document
 * the NESAM office rejected shows its reason.
 */
function DocLine({ title, sub, files, verdicts, approved, last }: { title: string; sub?: string; files?: StoredFile[]; verdicts: Record<string, { ok: boolean; why: string }>; approved: boolean; last: boolean }) {
  const list = files ?? [];
  const bad = list.map((f) => verdicts[f.path]).find((v) => v && !v.ok);
  const [label, tone]: [string, keyof typeof STATE] = !list.length ? ['Not uploaded', 'neutral']
    : bad ? ['Rejected', 'red']
    : approved || list.every((f) => verdicts[f.path]?.ok) ? ['Verified', 'green']
    : ['Under review', 'amber'];
  const count = list.length ? `${list.length} ${list.length === 1 ? 'file' : 'files'}` : '';
  return (
    <View style={[styles.docLine, last && { borderBottomWidth: 0 }]} accessible accessibilityLabel={`${title}: ${label}`}>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={styles.docTitle} numberOfLines={1}>{title}</Text>
        {sub || count ? <Text style={styles.docSub} numberOfLines={1}>{[sub, count].filter(Boolean).join(' · ')}</Text> : null}
        {bad?.why ? <Text style={styles.docWhy}>{bad.why}</Text> : null}
      </View>
      <View style={[styles.pill, { backgroundColor: STATE[tone].bg }]}>
        <Ionicons name={tone === 'green' ? 'checkmark-circle' : tone === 'red' ? 'close-circle' : tone === 'amber' ? 'time-outline' : 'remove-circle-outline'} size={13} color={STATE[tone].fg} />
        <Text style={[styles.pillText, { color: STATE[tone].fg }]}>{label}</Text>
      </View>
    </View>
  );
}

export function DocumentsScreen() {
  const navigation = useNavigation();
  const { record, vehicles, drivers } = useVendorData();
  const rows = useMemo(() => {
    const out: { key: string; owner: string; title: string; sub: string; date: string; days: number | null; onPress: () => void; pending: boolean; rejected: boolean }[] = [];
    for (const v of vehicles) {
      for (const doc of vehicleDocsFor(v)) {
        out.push({ key: `${v.id}-${doc.key}`, owner: v.id, title: plate(v.vehicleNumber), sub: doc.label, date: v[doc.key], days: daysUntil(v[doc.key]), onPress: () => navigation.navigate('Vehicle', { id: v.id }), pending: v.docStatus === 'Pending', rejected: v.docStatus === 'Rejected' });
      }
    }
    for (const x of drivers) {
      out.push({ key: `${x.id}-dl`, owner: x.id, title: x.name, sub: 'Driving licence', date: x.licenseExpiry, days: daysUntil(x.licenseExpiry), onPress: () => navigation.navigate('Driver', { id: x.id }), pending: x.approvalStatus !== 'Approved' && x.approvalStatus !== 'Rejected', rejected: x.approvalStatus === 'Rejected' || x.docStatus === 'Rejected' });
    }
    return out.sort((a, b) => Number(b.rejected) - Number(a.rejected) || (a.days ?? 99999) - (b.days ?? 99999));
  }, [vehicles, drivers, navigation]);

  const d = record.documents;
  const f = record.fleet;
  const groups: [string, StoredFile[] | undefined, string?][] = [
    ...(d?.businessRegistration.files.length ? [[BUSINESS_REG_TYPES.find((t) => t.value === d.businessRegistration.type)?.label ?? 'Business registration', d.businessRegistration.files, d.businessRegistration.number] as [string, StoredFile[], string]] : []),
    ...(d ? [[d.identityProof.panMaskedNumber ? 'Aadhaar & PAN' : IDENTITY_PROOF_TYPES.find((t) => t.value === d.identityProof.type)?.label ?? 'Identity proof', d.identityProof.files, d.identityProof.maskedNumber] as [string, StoredFile[], string]] : []),
    ['Vehicle RC', f?.rcFiles],
    ['Insurance', f?.insuranceFiles],
    ['Fitness certificate (FC)', f?.fcFiles],
    ['Permit', f?.permitFiles],
    ['Vehicle photo', f?.vehiclePhotos],
  ];
  const verdicts = record.docVerdicts ?? {};
  const approved = record.status === 'APPROVED';

  // One card for each vehicle or driver, in the order of its most urgent paper.
  const owners: { id: string; title: string; onPress: () => void; docs: typeof rows }[] = [];
  for (const r of rows) {
    const found = owners.find((o) => o.id === r.owner);
    if (found) found.docs.push(r);
    else owners.push({ id: r.owner, title: r.title, onPress: r.onPress, docs: [r] });
  }
  const soon = partnerRules().expiryWarningDays;
  const stateOf = (r: (typeof rows)[number]): [string, keyof typeof STATE] =>
    r.rejected ? ['Rejected', 'red'] : r.pending ? ['Under review', 'amber'] : r.days === null ? ['Not recorded', 'neutral'] : r.days < 0 ? ['Expired', 'red'] : r.days <= soon ? ['Expiring soon', 'amber'] : ['Valid', 'green'];

  return (
    <Page title="Documents & verification" subtitle="A hold applies only to the affected Driver ID or Car ID.">
      <View style={styles.column}>
        <Heading title="Fleet compliance" meta={`${rows.length} ${rows.length === 1 ? 'document' : 'documents'}`} />
        {rows.length === 0 ? <Empty icon="document-text-outline" title="No fleet documents yet" text="Add vehicles and drivers in Fleet; their document validity appears here." /> : (
          <View style={{ gap: 10 }}>
            {owners.map((o) => (
              <Pressable key={o.id} onPress={o.onPress} accessibilityRole="button" accessibilityLabel={`${o.title}: ${o.docs.map((r) => `${r.sub} ${stateOf(r)[0]}`).join(', ')}`} style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.card, (pressed || hovered) && styles.cardOn]}>
                <Text style={styles.owner} numberOfLines={1}>{o.title}</Text>
                <View style={styles.tiles}>
                  {o.docs.map((r) => {
                    const [label, tone] = stateOf(r);
                    return (
                      <View key={r.key} style={[styles.tile, { backgroundColor: STATE[tone].bg }]}>
                        <Text style={styles.tileName} numberOfLines={1} adjustsFontSizeToFit>{r.sub}</Text>
                        <Text style={styles.tileDate} numberOfLines={1} adjustsFontSizeToFit>{r.date ? displayDate(r.date) : 'No date'}</Text>
                        <Text style={[styles.tileState, { color: STATE[tone].fg }]} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>
                      </View>
                    );
                  })}
                </View>
              </Pressable>
            ))}
          </View>
        )}
        <View style={{ height: 22 }} />
        <Heading title="Business documents" />
        <View style={styles.locked}>
          <Ionicons name="lock-closed-outline" size={14} color={colors.muted} />
          <Text style={styles.lockedText}>Uploaded once at sign-up and locked. Vehicle documents are renewed from each vehicle.</Text>
        </View>
        <Panel style={{ paddingVertical: 2, paddingHorizontal: 14 }}>
          {groups.map(([title, files, sub], i) => (
            <DocLine key={title} title={title} sub={sub} files={files} verdicts={verdicts} approved={approved} last={i === groups.length - 1} />
          ))}
        </Panel>
      </View>
    </Page>
  );
}

const STATE = {
  red: { bg: '#FFF1F1', fg: '#C8171D' },
  amber: { bg: '#FFF7E8', fg: '#946000' },
  green: { bg: '#EDF7F1', fg: '#167A50' },
  neutral: { bg: '#F6F7F9', fg: '#6F7785' },
};

/** A centred section name with its count beside it. */
function Heading({ title, meta }: { title: string; meta?: string }) {
  return (
    <View style={styles.heading}>
      <Text style={styles.headingText} accessibilityRole="header">{title}</Text>
      {meta ? <View style={styles.headingTag}><Text style={styles.headingMeta}>{meta}</Text></View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  column: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 12 },
  headingText: { fontFamily, fontSize: 15, lineHeight: 20, fontWeight: '700', color: colors.ink },
  headingTag: { paddingHorizontal: 9, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.white },
  headingMeta: { fontFamily, fontSize: 11, lineHeight: 15, fontWeight: '600', color: '#475569' },
  card: { alignItems: 'center', gap: 9, padding: 11, borderRadius: 16, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.white },
  cardOn: { borderColor: '#F7CDD3', backgroundColor: '#FFFBFB' },
  owner: { fontFamily, fontSize: 14, lineHeight: 19, fontWeight: '700', letterSpacing: 0.3, color: colors.ink, textAlign: 'center' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'stretch', gap: 6 },
  tile: { flexGrow: 1, flexBasis: '30%', minWidth: 0, alignItems: 'center', paddingVertical: 7, paddingHorizontal: 4, borderRadius: 10 },
  tileName: { fontFamily, fontSize: 10.5, lineHeight: 14, color: colors.muted, textAlign: 'center' },
  tileDate: { fontFamily, fontSize: 11.5, lineHeight: 16, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  tileState: { fontFamily, fontSize: 10.5, lineHeight: 14, fontWeight: '700', textAlign: 'center' },
  locked: { alignItems: 'center', gap: 4, paddingHorizontal: 14, marginBottom: 12 },
  lockedText: { fontFamily, fontSize: 11.5, lineHeight: 17, color: colors.muted, textAlign: 'center' },
  docLine: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F1F2F5' },
  docTitle: { fontFamily, fontSize: 13.5, lineHeight: 18, fontWeight: '600', color: colors.ink },
  docSub: { fontFamily, fontSize: 11.5, lineHeight: 16, color: colors.muted },
  docWhy: { fontFamily, fontSize: 11.5, lineHeight: 16, color: '#C8171D', marginTop: 2 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  pillText: { fontFamily, fontSize: 11, lineHeight: 14, fontWeight: '700' },
});
