// Add driver, shown as a bottom sheet like the vehicle form: selfie and licence (front and back), the driver's details with the
// licence's last valid day, Aadhaar and PAN (optional), then the mobile number. Papers are scanned, and on the web a scan
// fills the fields that are still empty.
// The mobile number is checked against NESAM's records as soon as all ten digits are in: a number with no ID can be
// invited ; one that already has a Driver ID shows who is on record and a Send swap request button
// (ExistingDriverPanel), so a driver never gets a second ID.
import React, { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { useVendorData } from '../../context/VendorData';
import { Sheet, TextField } from '../ui';
import { Btn, Feedback, Notice } from '../kit/core';
import { DocRow, PhoneInput, ScanLock, type StatusTone } from './FlowKit';
import { Section } from './FormSection';
import { FrontBackRow } from './FrontBackRow';
import { CalendarField } from '../CalendarField';
import { ExistingDriverPanel } from './ExistingDriver';
import { ScanResult, type ScanLine } from './ScanResult';
import { flash } from '../kit/flash';
import { displayDate, todayIso } from '../fields';
import { checkLicence, findDriver, type DriverLookup } from '../../services/partnerLinks';
import { inviteDriver, VendorActionError } from '../../services/vendorService';
import { ActionError } from '../../services/callables';
import { canReadScans, readIdScan, readScan } from '../../services/docScan';
import type { LocalFile } from '../../services/storageService';
import { formatPhone } from '../../utils/format';
import { describeDataError } from '../../utils/retry';
import { isLicence, normalizeLicence } from '../../utils/fleet';
import { digitsOnly, groupAadhaar, validateAadhaar, validatePan } from '../../utils/validation';
import { formatName } from '../../utils/names';
import { goSection } from '../../navigation/navigationRef';

type Lookup = { key: string; status: 'new' | 'found' | 'error'; data?: DriverLookup; message?: string };

type Scanned = 'licence' | 'aadhaar' | 'aadhaarBack' | 'pan';
/** What the last licence scan filled in, and why a date was left out. */
interface LicenceScan { got: { name: boolean; licence: boolean; expiry: boolean }; passed: string; dates: string[] }

const NO_NOTES: Record<Scanned, string> = { licence: '', aadhaar: '', aadhaarBack: '', pan: '' };
const newDraft = () => `driver-${Date.now()}`;

export function DriverForm({ onClose }: { onClose: () => void }) {
  const { identity } = useVendorData();
  const [name, setName] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [licence, setLicence] = useState('');
  const [licenceUrl, setLicenceUrl] = useState('');
  const [licenceBackUrl, setLicenceBackUrl] = useState('');
  const [selfieUrl, setSelfieUrl] = useState('');
  const [expiry, setExpiry] = useState('');
  const [aadhaar, setAadhaar] = useState('');
  const [aadhaarUrl, setAadhaarUrl] = useState('');
  const [aadhaarBackUrl, setAadhaarBackUrl] = useState('');
  const [pan, setPan] = useState('');
  const [panUrl, setPanUrl] = useState('');
  const [notes, setNotes] = useState(NO_NOTES);
  const [licenceScan, setLicenceScan] = useState<LicenceScan | null>(null);
  const [draft, setDraft] = useState(newDraft);
  const [uploads, setUploads] = useState(0);
  const [reading, setReading] = useState(0);
  const [mobile, setMobile] = useState('');
  const [lookup, setLookup] = useState<Lookup>({ key: '', status: 'new' });
  const [invited, setInvited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // ── Reading a scan ──
  // Only the latest scan of each paper may fill anything: a rescan or a fresh form drops the earlier reading.
  const turns = useRef<Record<Scanned, number>>({ licence: 0, aadhaar: 0, aadhaarBack: 0, pan: 0 });
  const latest = useRef({ name, licence, expiry, aadhaar, pan });
  latest.current = { name, licence, expiry, aadhaar, pan };
  const note = (kind: Scanned, text: string) => setNotes((n) => ({ ...n, [kind]: text }));

  const readPaper = async (kind: Scanned, file: LocalFile) => {
    // Said openly, so an empty field is not taken for a failed scan.
    if (!canReadScans) return note(kind, 'Photo saved. The phone app cannot read it yet; type the details.');
    const turn = ++turns.current[kind];
    note(kind === 'aadhaarBack' ? 'aadhaar' : kind, 'Reading the scan…');
    if (kind === 'licence') {
      setLicenceScan(null);
      const had = latest.current;
      const out = await readScan('licence', file, { name: had.name, licenceNumber: had.licence, expiryDate: had.expiry }, todayIso());
      if (turn !== turns.current[kind]) return;
      if (!out.ok) return note(kind, out.message);
      if (out.unread) return note(kind, 'Not read. Take the photo again or type below.');
      const now = latest.current;
      const { name: readName, licenceNumber, expiryDate } = out.values;
      const got = { name: !!readName && !now.name.trim(), licence: !!licenceNumber && !now.licence.trim(), expiry: !!expiryDate && expiryDate > todayIso() && !now.expiry };
      // A licence prints the name in capitals: it is filled the way it is saved.
      if (got.name) setName(formatName(readName!));
      if (got.licence) setLicence(licenceNumber!.toUpperCase());
      if (got.expiry) setExpiry(expiryDate!);
      setLicenceScan({ got, passed: expiryDate && expiryDate <= todayIso() ? expiryDate : '', dates: out.dates });
      return note(kind, '');
    }
    // Both sides of the Aadhaar card fill the one number and share the one line under the card.
    const field = kind === 'pan' ? 'pan' : 'aadhaar';
    const { number, problem } = await readIdScan(field, file);
    if (turn !== turns.current[kind]) return;
    if (number && !latest.current[field]) {
      latest.current[field] = number;
      if (field === 'aadhaar') setAadhaar(number); else setPan(number);
      return note(field, 'Number filled. Please check.');
    }
    // A side that shows no number says nothing against a number already there.
    note(field, number || latest.current[field] ? 'Photo saved. Check the number below.' : `Photo saved. ${problem}`);
  };
  // Counted while it runs, so the buttons stay locked until the reading is over.
  const read = async (kind: Scanned, file: LocalFile) => {
    setReading((n) => n + 1);
    try { await readPaper(kind, file); } finally { setReading((n) => n - 1); }
  };
  // The licence back is read only while the number or the date is still missing.
  const readLicenceBack = (file: LocalFile) => {
    if (!latest.current.licence || !latest.current.expiry) void read('licence', file);
  };
  // The back is read only while the number is still empty.
  const readAadhaarBack = (file: LocalFile) => {
    if (!latest.current.aadhaar) void read('aadhaarBack', file);
  };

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

  const expiryError = !expiry ? 'Choose the licence valid till date' : expiry <= todayIso() ? 'This licence has expired' : '';
  // Aadhaar is compulsory; PAN may be left empty. What is typed must be right.
  const aadhaarError = aadhaar ? validateAadhaar(aadhaar) : 'Aadhaar number is required';
  const panError = pan ? validatePan(pan) : '';

  // ── Is this licence number already on NESAM? ──
  const licenceKey = isLicence(licence) ? normalizeLicence(licence) : '';
  const [licenceCheck, setLicenceCheck] = useState({ key: '', taken: false, mine: false });
  useEffect(() => {
    if (!licenceKey || invited) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      // With no answer nothing is shown: the server refuses a second record when the driver is added.
      checkLicence(licenceKey).then((r) => alive && setLicenceCheck({ key: licenceKey, taken: r?.taken === true, mine: r?.mine === true })).catch(() => undefined);
    }, 500);
    return () => { alive = false; clearTimeout(t); };
  }, [licenceKey, invited]);
  const onFile = licenceKey && licenceCheck.key === licenceKey && licenceCheck.taken ? licenceCheck : null;
  // A driver in this fleet's own list may be sent again (after a rejection); anyone else's cannot be added.
  const takenElsewhere = !!onFile && !onFile.mine;

  // The licence scan's result follows the form: a line turns green as soon as its field is filled by hand.
  const scanLine = (label: string, value: string, fromScan: boolean): ScanLine => (value
    ? { label, state: 'done', text: value, help: fromScan ? 'Check with card' : undefined }
    : { label, state: 'todo', text: 'Not read', help: 'Type below' });
  const expiryLine = (scan: LicenceScan): ScanLine => {
    const label = 'Valid till';
    if (expiry) return scanLine(label, displayDate(expiry), scan.got.expiry);
    if (scan.passed) return { label, state: 'problem', text: `Expired: ${displayDate(scan.passed)}`, help: 'Wrong date? Choose below' };
    if (scan.dates.length) return { label, state: 'todo', text: scan.dates.map(displayDate).join(' / '), help: 'Choose the right date below' };
    return { label, state: 'todo', text: 'Not read', help: 'Choose below' };
  };
  const licenceLines = licenceScan
    ? [scanLine('Name', name.trim(), licenceScan.got.name),
      onFile ? { label: 'Licence number', state: takenElsewhere ? 'problem' as const : 'todo' as const, text: licence.trim(), help: takenElsewhere ? 'Already added on NESAM' : 'Already in your list' }
        : scanLine('Licence number', licence.trim(), licenceScan.got.licence),
      expiryLine(licenceScan)]
    : null;

  const invite = async () => {
    setSubmitted(true);
    if (!name.trim() || !valid || !isLicence(licence) || expiryError || !licenceUrl || !licenceBackUrl || !selfieUrl || aadhaarError || !aadhaarUrl || !aadhaarBackUrl || panError) {
      setError('Please complete the fields marked in red.');
      return;
    }
    if (current?.status === 'found') return;
    if (takenElsewhere) { setError('DL number already added.'); return; }
    if (uploads > 0) { setError('Please wait for the upload to finish.'); return; }
    setBusy(true); setError('');
    try {
      await inviteDriver(identity, mobile, '', formatName(name),{ number: licence, expiry, photoUrl: licenceUrl, backPhotoUrl: licenceBackUrl, selfieUrl },
        { aadhaarNumber: digitsOnly(aadhaar), aadhaarFrontUrl: aadhaarUrl, aadhaarBackUrl, panNumber: pan, panPhotoUrl: panUrl });
      setInvited(true); flash(`Driver added: ${formatPhone(mobile)}.`);
    } catch (e) { setError(e instanceof VendorActionError ? e.message : describeDataError(e)); }
    finally { setBusy(false); }
  };
  const newNumber = () => { setMobile(''); setError(''); setLookup({ key: '', status: 'new' }); };
  const reset = () => {
    turns.current = { licence: turns.current.licence + 1, aadhaar: turns.current.aadhaar + 1, aadhaarBack: turns.current.aadhaarBack + 1, pan: turns.current.pan + 1 };
    setLicence(''); setLicenceUrl(''); setLicenceBackUrl(''); setSelfieUrl(''); setName(''); setExpiry(''); setAadhaar(''); setAadhaarUrl(''); setAadhaarBackUrl(''); setPan(''); setPanUrl('');
    setNotes(NO_NOTES); setLicenceScan(null); setDraft(newDraft()); setSubmitted(false); setInvited(false); newNumber();
  };

  // What the line under the number says: how far the typing is, then what NESAM's records hold.
  const mobileStatus: { tone: StatusTone; text: string } = checking ? { tone: 'busy', text: 'Checking NESAM records…' }
    : !mobile ? { tone: 'idle', text: '' }
    : !/^[6-9]/.test(mobile) ? { tone: 'error', text: 'Mobile numbers start with 6, 7, 8 or 9.' }
    : !valid ? { tone: 'idle', text: `${mobile.length} of 10 digits entered` }
    : found ? { tone: 'info', text: 'This driver is already on NESAM.' }
    : isNew ? { tone: 'ok', text: invited ? 'Invited.' : 'New to NESAM. You can add this driver.' }
    : { tone: 'idle', text: '' };

  const onBusyChange = (b: boolean) => setUploads((n) => Math.max(0, n + (b ? 1 : -1)));

  return (
    // A whole page, like registering a vehicle: the steps and the button have the full height.
    <ScanLock.Provider value={uploads > 0 || reading > 0}>
    <Sheet visible fullScreen centeredTitle onClose={() => !busy && onClose()} dismissible={!busy} title="Add driver">
      <View>
        {invited ? (
          <>
            <Notice tone="green" title="Driver added" text={`${formatPhone(mobile)} can now sign in to the NESAM Driver app with a mobile OTP and goes straight in. As the Nesam partner, you are responsible for this driver.`} />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <Btn kind="secondary" icon="people-outline" title="View drivers" onPress={() => { onClose(); goSection('Fleet', { tab: 'Drivers' }); }} style={{ flex: 1 }} />
              <Btn kind="secondary" icon="add" title="Add another" onPress={reset} style={{ flex: 1 }} />
            </View>
          </>
        ) : (
          <>
            <Section>
              <DocRow
                key={`selfie-${draft}`}
                icon="person-circle-outline"
                title="Driver selfie"
                vehicleId={draft}
                folder="drivers"
                kind="selfie"
                value={selfieUrl}
                onChange={setSelfieUrl}
                required
                error={submitted && !selfieUrl ? 'Upload the driver’s selfie' : ''}
                onBusyChange={onBusyChange}
              />
              <FrontBackRow
                key={`licence-${draft}`}
                icon="card-outline"
                title="Driving licence"
                note={notes.licence}
                vehicleId={draft}
                folder="drivers"
                onBusyChange={onBusyChange}
                sides={[
                  { label: 'Front', kind: 'licence', value: licenceUrl, onChange: setLicenceUrl, onFile: (file) => void read('licence', file), error: submitted && !licenceUrl ? 'Scan the front' : '' },
                  { label: 'Back', kind: 'licence-back', value: licenceBackUrl, onChange: setLicenceBackUrl, onFile: readLicenceBack, error: submitted && !licenceBackUrl ? 'Scan the back' : '' },
                ]}
              />
              {licenceLines ? <ScanResult lines={licenceLines} /> : null}
            </Section>

            <Section>
              <TextField
                boxed
                label="Name"
                required
                value={name}
                editable={!busy}
                onChangeText={(t) => { setName(t); setError(''); }}
                onBlur={() => setName(formatName)}
                error={submitted && !name.trim() ? 'Enter the driver’s name' : ''}
                placeholder="As on the driving licence"
                autoCapitalize="words"
              />
              <TextField
                boxed
                label="Driving licence number"
                required
                value={licence}
                editable={!busy}
                onChangeText={(t) => { setLicence(t.toUpperCase()); setError(''); }}
                error={takenElsewhere ? 'Already added. Cannot add again.' : submitted && !isLicence(licence) ? 'Enter a valid licence number (e.g. TN01 20110012345)' : ''}
                hint={onFile?.mine ? 'Already in your list' : licence && isLicence(licence) ? normalizeLicence(licence) : undefined}
                autoCapitalize="characters"
                autoCorrect={false}
                placeholder="TN01 20110012345"
              />
              <CalendarField
                boxed
                required
                label="Licence valid till"
                value={expiry}
                onChange={(d) => { setExpiry(d); setError(''); }}
                minimumDate={new Date(Date.now() + 86_400_000)}
                yearButtons={10}
                error={submitted ? expiryError : ''}
              />
            </Section>

            <Section>
              <FrontBackRow
                key={`aadhaar-${draft}`}
                icon="finger-print-outline"
                title="Aadhaar card"
                note={notes.aadhaar}
                vehicleId={draft}
                folder="drivers"
                onBusyChange={onBusyChange}
                sides={[
                  { label: 'Front', kind: 'aadhaar', value: aadhaarUrl, onChange: setAadhaarUrl, onFile: (file) => void read('aadhaar', file), error: submitted && !aadhaarUrl ? 'Add the Aadhaar front' : '' },
                  { label: 'Back', kind: 'aadhaar-back', value: aadhaarBackUrl, onChange: setAadhaarBackUrl, onFile: readAadhaarBack, error: submitted && !aadhaarBackUrl ? 'Add the Aadhaar back' : '' },
                ]}
              />
              <TextField
                boxed
                label="Aadhaar number"
                required
                value={Platform.OS === 'web' ? groupAadhaar(aadhaar) : aadhaar}
                editable={!busy}
                onChangeText={(t) => { setAadhaar(digitsOnly(t).slice(0, 12)); setError(''); }}
                error={submitted ? aadhaarError : ''}
                keyboardType="number-pad"
                placeholder="1234 5678 9012"
              />
              <DocRow
                key={`pan-${draft}`}
                plain
                icon="document-text-outline"
                title="PAN card"
                capture="scan"
                onFile={(file) => void read('pan', file)}
                note={notes.pan}
                vehicleId={draft}
                folder="drivers"
                kind="pan"
                value={panUrl}
                onChange={setPanUrl}
                onBusyChange={onBusyChange}
              />
              <TextField
                boxed
                label="PAN number"
                value={pan}
                editable={!busy}
                onChangeText={(t) => { setPan(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)); setError(''); }}
                error={submitted ? panError : ''}
                autoCapitalize="characters"
                autoCorrect={false}
                placeholder="ABCDE1234F"
              />
            </Section>

            <Section>
              <PhoneInput
                boxed
                label="Driver’s mobile number"
                required
                value={mobile}
                editable={!busy}
                onChangeText={(t) => { setMobile(t); setError(''); }}
                error={submitted && !valid ? 'Enter the 10-digit mobile number' : ''}
                status={mobileStatus.text}
                statusTone={mobileStatus.tone}
              />
            </Section>
            {valid && current?.status === 'error' ? <Notice tone="red" title="Couldn’t check NESAM records" text={current.message || 'Please try again.'} /> : null}

            {found ? (
              <View style={{ marginTop: 10 }}>
                <ExistingDriverPanel found={found} mobile={mobile} onClose={onClose} onDifferent={newNumber} />
              </View>
            ) : (
              <>
                <Feedback tone="error" message={error} />
                <Btn title={busy ? 'Adding…' : uploads > 0 ? 'Uploading…' : reading > 0 ? 'Reading scan…' : 'Add driver'} icon="person-add-outline" busy={busy} disabled={checking || uploads > 0 || reading > 0} full onPress={() => void invite()} style={{ borderRadius: 999, marginTop: 4 }} />
              </>
            )}
          </>
        )}
      </View>
    </Sheet>
    </ScanLock.Provider>
  );
}
