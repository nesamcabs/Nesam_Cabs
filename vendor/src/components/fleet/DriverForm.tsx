// Add driver, shown as a bottom sheet like the vehicle form. The mobile number is checked against NESAM's records as soon as all
// ten digits are in: a number with no ID can be invited ; one that already has a Driver ID shows
// who is on record and a Send swap request button (ExistingDriverPanel), so a driver never gets a second ID.
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useVendorData } from '../../context/VendorData';
import { Sheet, TextField } from '../ui';
import { Btn, Feedback, Notice } from '../kit/core';
import { DocRow, PhoneInput, type StatusTone } from './FlowKit';
import { Section } from './FormSection';
import { ExistingDriverPanel } from './ExistingDriver';
import { flash } from '../kit/flash';
import { findDriver, type DriverLookup } from '../../services/partnerLinks';
import { inviteDriver, VendorActionError } from '../../services/vendorService';
import { ActionError } from '../../services/callables';
import { formatPhone } from '../../utils/format';
import { describeDataError } from '../../utils/retry';
import { isLicence, normalizeLicence } from '../../utils/fleet';
import { goSection } from '../../navigation/navigationRef';

type Lookup = { key: string; status: 'new' | 'found' | 'error'; data?: DriverLookup; message?: string };

export function DriverForm({ onClose }: { onClose: () => void }) {
  const { identity } = useVendorData();
  const [name, setName] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [licence, setLicence] = useState('');
  const [licenceUrl, setLicenceUrl] = useState('');
  const [selfieUrl, setSelfieUrl] = useState('');
  const [uploads, setUploads] = useState(0);
  const [mobile, setMobile] = useState('');
  const [lookup, setLookup] = useState<Lookup>({ key: '', status: 'new' });
  const [invited, setInvited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const valid = /^[6-9]\d{9}$/.test(mobile);
  useEffect(() => {
    if (!valid || invited) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      findDriver(mobile)
        .then((d) => alive && setLookup({ key: mobile, status: d.found ? 'found' : 'new', data: d }))
        .catch((e: unknown) => alive && setLookup({ key: mobile, status: 'error', message: e instanceof ActionError ? e.message : describeDataError(e) }));
    }, 500);
    return () => { alive = false; clearTimeout(t); };
  }, [mobile, valid, invited]);

  const current = lookup.key === mobile ? lookup : null;
  const checking = valid && !invited && !current;
  const found = valid && current?.status === 'found' ? current.data : undefined;
  const isNew = valid && current?.status === 'new';

  const invite = async () => {
    setSubmitted(true);
    if (!name.trim() || !valid || !isLicence(licence) || !licenceUrl || !selfieUrl) return;
    if (current?.status === 'found') return;
    if (uploads > 0) { setError('Please wait for the upload to finish.'); return; }
    setBusy(true); setError('');
    try { await inviteDriver(identity, mobile, '', name, { number: licence, photoUrl: licenceUrl, selfieUrl }); setInvited(true); flash(`Driver added: ${formatPhone(mobile)}.`); }
    catch (e) { setError(e instanceof VendorActionError ? e.message : describeDataError(e)); }
    finally { setBusy(false); }
  };
  const reset = () => { setLicence(''); setLicenceUrl(''); setSelfieUrl(''); setName(''); setSubmitted(false); setMobile('');  setInvited(false); setError(''); setLookup({ key: '', status: 'new' }); };

  // What the line under the number says: how far the typing is, then what NESAM's records hold.
  const mobileStatus: { tone: StatusTone; text: string } = checking ? { tone: 'busy', text: 'Checking NESAM records…' }
    : !mobile ? { tone: 'idle', text: '' }
    : !/^[6-9]/.test(mobile) ? { tone: 'error', text: 'Mobile numbers start with 6, 7, 8 or 9.' }
    : !valid ? { tone: 'idle', text: `${mobile.length} of 10 digits entered` }
    : found ? { tone: 'info', text: 'This driver is already on NESAM.' }
    : isNew ? { tone: 'ok', text: invited ? 'Invited.' : 'New to NESAM. You can add this driver.' }
    : { tone: 'idle', text: '' };

  return (
    // A whole page, like registering a vehicle: the three steps and the button have the full height.
    <Sheet visible fullScreen centeredTitle onClose={() => !busy && onClose()} dismissible={!busy} title="Add driver">
      <View>
        <Section number={1} title="Mobile number" done={!!isNew || !!found}>
          <PhoneInput
            centeredLabel
            label="Driver’s mobile number"
            required
            value={mobile}
            editable={!busy && !invited}
            onChangeText={(t) => { setMobile(t); setError(''); }}
            error={submitted && !valid ? 'Enter the 10-digit mobile number' : ''}
            status={mobileStatus.text}
            statusTone={mobileStatus.tone}
          />
        </Section>
        {valid && current?.status === 'error' ? <Notice tone="red" title="Couldn’t check NESAM records" text={current.message || 'Please try again.'} /> : null}

        {found ? (
          <ExistingDriverPanel found={found} mobile={mobile} onClose={onClose} onDifferent={reset} />
        ) : invited ? (
          <>
            <Notice tone="green" title="Driver added" text={`NESAM will verify the licence. ${formatPhone(mobile)} can now sign in to the NESAM Driver app with a mobile OTP, and appears in your fleet once they do.`} />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <Btn kind="secondary" icon="people-outline" title="View drivers" onPress={() => { onClose(); goSection('Fleet', { tab: 'Drivers' }); }} style={{ flex: 1 }} />
              <Btn kind="secondary" icon="add" title="Add another" onPress={reset} style={{ flex: 1 }} />
            </View>
          </>
        ) : (
          <>
            <Section number={2} title="Driver details" done={!!name.trim() && isLicence(licence)}>
            <TextField
              centeredLabel
              label="Full name"
              required
              value={name}
              editable={!busy}
              onChangeText={(t) => { setName(t); setError(''); }}
              error={submitted && !name.trim() ? 'Enter the driver’s name' : ''}
              placeholder="As on the driving licence"
              autoCapitalize="words"
            />
            <TextField
              centeredLabel
              label="Driving licence number"
              required
              value={licence}
              onChangeText={(t) => { setLicence(t.toUpperCase()); setError(''); }}
              error={submitted && !isLicence(licence) ? 'Enter a valid licence number (e.g. TN01 20110012345)' : ''}
              hint={licence && isLicence(licence) ? normalizeLicence(licence) : undefined}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="TN01 20110012345"
            />
            </Section>
            <Section number={3} title="Licence and photo" done={!!licenceUrl && !!selfieUrl}>
            <DocRow
              icon="card-outline"
              title="Driving licence photo"
              vehicleId={`driver-${mobile || 'new'}`}
              folder="drivers"
              kind="licence"
              value={licenceUrl}
              onChange={setLicenceUrl}
              required
              error={submitted && !licenceUrl ? 'Upload the driving licence' : ''}
              onBusyChange={(b) => setUploads((n) => Math.max(0, n + (b ? 1 : -1)))}
            />
            <DocRow
              icon="person-circle-outline"
              title="Driver selfie"
              vehicleId={`driver-${mobile || 'new'}`}
              folder="drivers"
              kind="selfie"
              value={selfieUrl}
              onChange={setSelfieUrl}
              required
              error={submitted && !selfieUrl ? 'Upload a selfie of the driver' : ''}
              onBusyChange={(b) => setUploads((n) => Math.max(0, n + (b ? 1 : -1)))}
            />
            </Section>
            <Feedback tone="error" message={error} />
            <Btn title={busy ? 'Adding…' : uploads > 0 ? 'Uploading…' : 'Add driver'} icon="person-add-outline" busy={busy} disabled={checking || uploads > 0} full onPress={() => void invite()} style={{ borderRadius: 999, marginTop: 4 }} />
          </>
        )}
      </View>
    </Sheet>
  );
}
