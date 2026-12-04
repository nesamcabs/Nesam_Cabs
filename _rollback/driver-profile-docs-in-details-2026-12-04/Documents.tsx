// Uploaded papers: the driver's own on Document verification, the vehicle's on the Vehicle page. A verified paper does
// not open and cannot be replaced; only a rejected one is scanned again. Two more cases get a button, because the driver has no
// other way to send them: a paper that is expiring or expired (Renew) and one never uploaded (Upload).
import React, { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Text } from './Text';
import { NxDialog } from './Dialog';
import { NxIcon } from './Icon';
import { NxBadge, NxButton, NxCardHeading, NxFormError, NxInfo, NxSheet, type NxTone } from './primitives';
import { DateField } from '../forms';
import { choosePhotoSource } from '../photoSource';
import { describeUploadError, pickImage, uploadDriverImage } from '../../services/storageService';
import { replaceDriverDocument, type DocSlot } from '../../services/driverService';
import { docStates, type DocState } from '../../utils/docReview';
import { partnerRules } from '../../utils/partnerRules';
import { localDateISO } from '../../validation/kyc';
import { describeError } from '../../utils/retry';
import type { DriverAccount } from '../../types/driver';
import { nx } from '../../theme/nx';

interface Doc {
  label: string;
  url: string;
  expiry?: string;
  group: 'profile' | 'vehicle';
  folder: 'kyc' | 'vehicle';
  name: string;
  /** A photo may come from the gallery; a paper or a selfie is taken with the camera. */
  photo?: boolean;
  /** This paper carries a "valid till" date, asked for with the new scan. */
  dated?: boolean;
  slot: DocSlot;
}

function documentsOf({ driver, identity, license, vehicle }: DriverAccount): Doc[] {
  const own = (label: string, url: string, name: string, slot: DocSlot, more: Partial<Doc> = {}): Doc => ({ label, url, name, slot, group: 'profile', folder: 'kyc', ...more });
  const car = (label: string, url: string, name: string, field: string, more: Partial<Doc> = {}): Doc => ({ label, url, name, slot: { field: `vehicleInfo.${field}` }, group: 'vehicle', folder: 'vehicle', ...more });
  const dated = (label: string, url: string, name: string, field: string, expiryField: string, expiry: string): Doc =>
    car(label, url, name, field, { expiry, dated: true, slot: { field: `vehicleInfo.${field}`, expiryFields: [`vehicleInfo.${expiryField}`] } });
  const profile = [
    own('Selfie', driver.photoUrl, 'selfie', { field: 'photoUrl' }),
    own('Driving licence (front)', license.frontPhotoUrl, 'dl-front', { field: 'licenseInfo.frontPhotoUrl', expiryFields: ['licenseInfo.expiryDate', 'licenseExpiry'] }, { expiry: license.expiryDate, dated: true }),
    own('Driving licence (back)', license.backPhotoUrl, 'dl-back', { field: 'licenseInfo.backPhotoUrl' }),
    own('Aadhaar (front)', identity.aadhaarFrontUrl, 'aadhaar-front', { identity: 'aadhaarFrontUrl' }),
    own('Aadhaar (back)', identity.aadhaarBackUrl, 'aadhaar-back', { identity: 'aadhaarBackUrl' }),
    own('PAN card', identity.panPhotoUrl, 'pan', { identity: 'panPhotoUrl' }),
  ];
  // A fleet's driver has no papers for the vehicle: the fleet owns them.
  if (driver.vendorId) return profile;
  const bike = vehicle.vehicleType === 'Bike';
  return [
    ...profile,
    car('Registration certificate (RC)', vehicle.rcDocUrl, 'rc', 'rcDocUrl'),
    ...(vehicle.rcBackDocUrl ? [car('RC (back)', vehicle.rcBackDocUrl, 'rc-back', 'rcBackDocUrl')] : []),
    dated('Vehicle insurance', vehicle.insuranceDocUrl, 'insurance', 'insuranceDocUrl', 'insuranceExpiry', vehicle.insuranceExpiry),
    ...(bike && !vehicle.statePermitDocUrl ? [] : [dated('Vehicle permit', vehicle.statePermitDocUrl, 'permit', 'statePermitDocUrl', 'permitExpiry', vehicle.permitExpiry)]),
    ...(bike && !vehicle.fitnessDocUrl ? [] : [dated('Fitness certificate (FC)', vehicle.fitnessDocUrl, 'fitness', 'fitnessDocUrl', 'fitnessExpiry', vehicle.fitnessExpiry)]),
    car('Vehicle photo · front', vehicle.frontPhotoUrl, 'front', 'frontPhotoUrl', { photo: true }),
    car('Vehicle photo · rear', vehicle.rearPhotoUrl, 'rear', 'rearPhotoUrl', { photo: true }),
    car('Vehicle photo · side', vehicle.sidePhotoUrl, 'side', 'sidePhotoUrl', { photo: true }),
    car('Vehicle photo · interior', vehicle.interiorPhotoUrl, 'interior', 'interiorPhotoUrl', { photo: true }),
  ];
}

/** Days to the "valid till" date, only when it is close or past. */
function runningOut(date?: string): { label: string; tone: NxTone } | null {
  if (!date) return null;
  const days = Math.floor((new Date(`${date}T23:59:59`).getTime() - Date.now()) / 86400000);
  if (Number.isNaN(days)) return null;
  if (days < 0) return { label: 'Expired', tone: 'red' };
  if (days <= partnerRules().expiryWarningDays) return { label: `${days}d left`, tone: 'amber' };
  return null;
}

const STATE: Record<DocState, { label: string; tone: NxTone }> = {
  verified: { label: 'Verified', tone: 'green' },
  review: { label: 'Under review', tone: 'amber' },
  rejected: { label: 'Rejected', tone: 'red' },
  missing: { label: 'Not uploaded', tone: 'neutral' },
};

function DocRow({ doc, state, why, busy, locked, onSend, last }: { doc: Doc; state: DocState; why: string; busy: boolean; locked: boolean; onSend: () => void; last: boolean }) {
  const expiry = state === 'missing' ? null : runningOut(doc.expiry);
  const action = state === 'rejected' ? 'Rescan' : state === 'missing' ? 'Upload' : state === 'verified' && expiry ? 'Renew' : '';
  // Only a paper still being checked, or a rejected one, can be looked at.
  const viewable = state === 'review' || state === 'rejected';
  const view = () => void Linking.openURL(doc.url);
  return (
    <View style={[styles.doc, last && { borderBottomWidth: 0 }]}>
      <Pressable style={styles.docLine} disabled={!viewable} onPress={view} accessibilityRole={viewable ? 'button' : undefined} accessibilityLabel={`${doc.label}: ${STATE[state].label}${viewable ? '. Open document' : ''}`}>
        <Text style={styles.docLabel} numberOfLines={2}>{doc.label}</Text>
        <NxBadge label={STATE[state].label} tone={STATE[state].tone} icon={state === 'verified' ? 'check' : undefined} />
      </Pressable>
      {why ? <Text style={styles.why}>{why}</Text> : null}
      {viewable || action || expiry ? (
        <View style={styles.docLine}>
          {viewable ? <Text style={styles.view} onPress={view} accessibilityRole="link">View</Text> : <View />}
          <View style={styles.tail}>
            {expiry ? <NxBadge label={expiry.label} tone={expiry.tone} /> : null}
            {action ? (
              <Pressable onPress={onSend} disabled={locked} hitSlop={6} style={[styles.button, state === 'rejected' && styles.buttonRed, locked && !busy && { opacity: 0.5 }]} accessibilityRole="button" accessibilityLabel={`${action} ${doc.label}`}>
                {busy ? <ActivityIndicator size="small" color={state === 'rejected' ? '#FFFFFF' : nx.red} /> : (
                  <>
                    <NxIcon name="camera" size={12} color={state === 'rejected' ? '#FFFFFF' : nx.red} />
                    <Text style={[styles.buttonText, state === 'rejected' && { color: '#FFFFFF' }]}>{action}</Text>
                  </>
                )}
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** Which of the two pages has a rejected paper, so the Profile menu can point at the right one. */
export function rejectedPapers(account: DriverAccount): Record<Doc['group'], boolean> {
  const docs = documentsOf(account);
  const states = docStates(docs, account.driver.docStatus, account.driver.docVerdicts);
  const has = (group: Doc['group']) => docs.some((d, i) => d.group === group && states[i]!.state === 'rejected');
  return { profile: has('profile'), vehicle: has('vehicle') };
}

export function DocumentsPanel({ account, group }: { account: DriverAccount; group: Doc['group'] }) {
  const navigation = useNavigation();
  const { driver } = account;
  const docs = documentsOf(account);
  const states = docStates(docs, driver.docStatus, driver.docVerdicts);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [asking, setAsking] = useState<Doc | null>(null);
  const [till, setTill] = useState('');

  const send = async (d: Doc, expiry?: string) => {
    if (busy) return;
    setError('');
    try {
      const source = d.photo ? await choosePhotoSource(d.label) : 'camera';
      if (!source) return;
      const asset = await pickImage(source);
      if (!asset) return;
      setBusy(d.name);
      let url: string;
      try {
        url = await uploadDriverImage(asset, d.folder, d.name);
      } catch (e) {
        setError(`${d.label}: ${describeUploadError(e)}`);
        return;
      }
      await replaceDriverDocument(driver.id, d.slot, url, expiry);
    } catch (e) {
      setError(`${d.label}: ${describeError(e, describeUploadError(e))}`);
    } finally {
      setBusy('');
    }
  };

  const start = (d: Doc) => {
    if (!d.dated) return void send(d);
    setTill(d.expiry && d.expiry >= localDateISO() ? d.expiry : '');
    setAsking(d);
  };

  const rows = docs.map((d, i) => ({ d, ...states[i]! })).filter((r) => r.d.group === group);
  // A fleet's driver has no vehicle papers.
  if (!rows.length) return null;
  const anyRejected = rows.some((r) => r.state === 'rejected');
  const named = states.some((s) => s.why);

  const head: { label: string; tone: NxTone } = anyRejected
    ? { label: 'Action needed', tone: 'red' }
    : rows.some((r) => r.state === 'review')
      ? { label: 'Under review', tone: 'amber' }
      : { label: 'All verified', tone: 'green' };

  return (
    <>
      {/* A note that names no single file is shown above the list. */}
      {anyRejected && !named && driver.rejectionReason ? <NxInfo tone="red" style={{ marginTop: 0 }}>Note from NESAM: {driver.rejectionReason}</NxInfo> : null}
      {error ? <NxFormError message={error} /> : null}
      <NxSheet>
        <NxCardHeading title={group === 'vehicle' ? 'Vehicle documents' : 'Profile documents'} right={<NxBadge label={head.label} tone={head.tone} />} />
        {rows.map((r, i) => (
          <DocRow key={r.d.name} doc={r.d} state={r.state} why={r.why} busy={busy === r.d.name} locked={!!busy} onSend={() => start(r.d)} last={i === rows.length - 1} />
        ))}
      </NxSheet>
      {/* For a rejected licence or cab number, which is typed and not scanned. */}
      {driver.docStatus === 'Rejected' ? <NxButton title="Edit details & resubmit" variant="secondary" trailingIcon="arrow" onPress={() => navigation.navigate('UpdateDocuments' as never)} /> : null}
      {asking ? (
        <NxDialog
          visible
          compact
          onClose={() => setAsking(null)}
          title={asking.label}
          footer={
            <NxButton
              title="Scan document"
              icon="camera"
              disabled={!till}
              onPress={() => {
                setAsking(null);
                void send(asking, till);
              }}
            />
          }
        >
          <DateField label="Valid till (as on the new copy)" value={till} onChange={setTill} minimumDate={new Date()} />
        </NxDialog>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  doc: { minHeight: 44, justifyContent: 'center', gap: 5, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: nx.line },
  docLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  docLabel: { flexShrink: 1, fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: nx.ink },
  why: { fontSize: 11, lineHeight: 16, color: nx.red },
  view: { fontSize: 11.5, lineHeight: 18, fontWeight: '600', color: nx.muted, textDecorationLine: 'underline' },
  tail: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minWidth: 86, height: 30, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: '#FAD0D7', backgroundColor: nx.redSoft },
  buttonRed: { borderColor: nx.red, backgroundColor: nx.red },
  buttonText: { fontSize: 12, fontWeight: '700', color: nx.red },
});
