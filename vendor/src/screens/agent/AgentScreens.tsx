// The agent side of the Partner app: registration from an invite link, the account's status, then the agent home.
import React, { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import type { User } from 'firebase/auth';
import { Text, TextInput } from '../../components/kit/Text';
import { Btn, Feedback } from '../../components/kit/core';
import { AUTH, AuthCard, AuthFrame } from '../../components/shell/AuthFrame';
import { FullScreenLoader } from '../../components/ui';
import { SUPPORT } from '../../config/constants';
import { ActionError } from '../../services/callables';
import {
  AGENT_TERMS_VERSION, agentLinkToken, getAgentGate, submitAgentApplication, subscribeToAgent,
  type AgentForm, type AgentGate, type AgentRecord,
} from '../../services/agentService';
import { describePickerError, pickScanFile, type LocalFile } from '../../services/storageService';
import { describeDataError } from '../../utils/retry';
import { formatName } from '../../utils/names';
import { colors } from '../../theme';
import { AgentHome } from './AgentHome';

const LINK_PROBLEM = {
  invalid: 'This link is not valid.',
  used: 'This link was already used.',
  cancelled: 'This link was cancelled.',
  expired: 'This link has expired.',
} as const;

// Draft agent terms, shown at registration. Raise AGENT_TERMS_VERSION (here and in functions/src/domain/agent.ts) when changed.
const AGENT_TERMS = [
  'You book only trips a real customer asked you for, with that customer’s correct name and mobile number, and with their permission to share it with NESAM and the driver.',
  'The customer pays the fare shown on the booking. You do not collect any other money for the trip.',
  'Your share is the margin after NESAM’s percent, without GST. It reaches your wallet only after the trip is completed and paid. Charges added at the end of a trip are not shared.',
  'Cancelling after a driver is assigned can cost a charge from your wallet. False or repeated cancelled bookings can suspend your account.',
  'NESAM may hold your security deposit against amounts you owe, and returns the rest when the account is closed.',
  'Your mobile number, ID photo, selfie and UPI ID are used to verify you and to pay you, and are kept only as long as the law and your account need them.',
  'Driver and customer details are only for the booking. You do not copy, sell or use them for anything else.',
];

function Message({ eyebrow = 'NESAM Agent', title, text, onSignOut, onRetry }: { eyebrow?: string; title: string; text: string; onSignOut: () => void; onRetry?: () => void }) {
  return (
    <AuthFrame>
      <AuthCard eyebrow={eyebrow} title={title} subtitle={text}>
        <View style={{ gap: 10, marginTop: 18 }}>
          {onRetry ? <Btn title="Try again" full onPress={onRetry} /> : null}
          <Btn title={`Call ${SUPPORT.display}`} icon="call-outline" kind="secondary" full onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} />
          <Btn title="Sign out" kind="text" full onPress={onSignOut} />
        </View>
      </AuthCard>
    </AuthFrame>
  );
}

function Field({ label, value, onChange, placeholder, lines, capitalize = 'words' }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; lines?: number; capitalize?: 'words' | 'none';
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor="#A9AEB8" multiline={!!lines}
        autoCapitalize={capitalize} autoCorrect={false} accessibilityLabel={label}
        style={[styles.input, !!lines && { minHeight: 22 * lines, textAlignVertical: 'top' }]} />
    </View>
  );
}

function Photo({ label, file, onPick }: { label: string; file: LocalFile | null; onPick: () => void }) {
  return (
    <Pressable onPress={onPick} accessibilityRole="button" accessibilityLabel={label} style={[styles.photo, !!file && styles.photoDone]}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.photoText}>{file ? 'Added ✓ · retake' : '+ Take photo'}</Text>
    </Pressable>
  );
}

function JoinForm({ onSignOut }: { onSignOut: () => void }) {
  const [form, setForm] = useState<AgentForm>({ name: '', business: '', address: '', idKind: 'Aadhaar', upi: '' });
  const [idFile, setIdFile] = useState<LocalFile | null>(null);
  const [selfie, setSelfie] = useState<LocalFile | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (part: Partial<AgentForm>) => { setForm((f) => ({ ...f, ...part })); setError(''); };

  const take = async (done: (f: LocalFile) => void) => {
    setError('');
    try {
      const file = await pickScanFile();
      if (file) done(file);
    } catch (e) {
      setError(describePickerError(e));
    }
  };

  const submit = async () => {
    if (busy) return;
    if (!idFile || !selfie) return setError(!idFile ? `Add the ${form.idKind} photo.` : 'Add your selfie.');
    if (!agreed) return setError('Read and accept the agent terms.');
    setBusy(true);
    setError('');
    try {
      await submitAgentApplication(agentLinkToken(), { ...form, name: formatName(form.name), termsVersion: AGENT_TERMS_VERSION }, idFile, selfie);
      // The account listener moves to the waiting screen.
    } catch (e) {
      setError(e instanceof ActionError ? e.message : describePickerError(e));
      setBusy(false);
    }
    return undefined;
  };

  return (
    <AuthFrame>
      <AuthCard eyebrow="NESAM Agent" title="Become an Agent" subtitle="Fill in your details. NESAM checks them and approves your account.">
        <Field label="Full name" value={form.name} onChange={(name) => set({ name })} />
        <Field label="Office / shop name" value={form.business} onChange={(business) => set({ business })} />
        <Field label="Address" value={form.address} onChange={(address) => set({ address })} lines={2} />
        <Field label="UPI ID" value={form.upi} onChange={(upi) => set({ upi: upi.trim() })} placeholder="name@bank" capitalize="none" />
        <View style={styles.kinds}>
          {(['Aadhaar', 'PAN'] as const).map((kind) => (
            <Pressable key={kind} onPress={() => set({ idKind: kind })} accessibilityRole="radio" accessibilityState={{ checked: form.idKind === kind }}
              style={[styles.kind, form.idKind === kind && styles.kindOn]}>
              <Text style={[styles.kindText, form.idKind === kind && { color: colors.white }]}>{kind}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.photos}>
          <Photo label={`${form.idKind} photo`} file={idFile} onPick={() => void take(setIdFile)} />
          <Photo label="Selfie" file={selfie} onPick={() => void take(setSelfie)} />
        </View>
        <Btn title={reading ? 'Hide agent terms' : 'Read agent terms'} kind="text" full onPress={() => setReading((r) => !r)} />
        {reading ? AGENT_TERMS.map((line, i) => <Text key={line} style={styles.term}>{i + 1}. {line}</Text>) : null}
        <Pressable onPress={() => { setAgreed((a) => !a); setError(''); }} accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} style={styles.agree}>
          <View style={[styles.box, agreed && styles.boxOn]}><Text style={styles.tick}>{agreed ? '✓' : ''}</Text></View>
          <Text style={styles.agreeText}>I accept the NESAM agent terms.</Text>
        </Pressable>
        <Feedback tone="error" message={error} />
        <Btn title={busy ? 'Sending…' : 'Submit for approval'} busy={busy} full onPress={() => void submit()} style={{ marginTop: 14 }} />
        <Btn title="Sign out" kind="text" full disabled={busy} onPress={onSignOut} />
      </AuthCard>
    </AuthFrame>
  );
}

export function AgentArea({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const [agent, setAgent] = useState<AgentRecord | null | undefined>(undefined);
  const [gate, setGate] = useState<AgentGate | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const token = agentLinkToken();

  useEffect(
    () => subscribeToAgent(user.uid, setAgent, (e) => setError(describeDataError(e))),
    [user.uid, attempt],
  );

  useEffect(() => {
    let live = true;
    getAgentGate(token).then(
      (g) => { if (live) setGate(g); },
      () => { if (live) setError('NESAM could not be reached. Check your connection and try again.'); },
    );
    return () => { live = false; };
  }, [token, attempt]);

  const retry = () => { setError(''); setGate(null); setAttempt((a) => a + 1); };
  if (error) return <Message title="Could not load" text={error} onSignOut={onSignOut} onRetry={retry} />;
  if (agent === undefined || !gate) return <FullScreenLoader label="Loading your agent account…" />;
  // An approved agent keeps the home (bookings, wallet) even while new booking is switched off.
  if (agent?.status === 'APPROVED') return <AgentHome onSignOut={onSignOut} />;
  if (!gate.on) return <Message title="Agent booking is off" text="NESAM has switched agent booking off for now." onSignOut={onSignOut} />;

  // A new applicant, or a rejected one holding a fresh link, gets the form.
  if ((!agent || agent.status === 'REJECTED') && gate.invite === 'open') return <JoinForm onSignOut={onSignOut} />;
  if (!agent) {
    const problem = gate.invite ? LINK_PROBLEM[gate.invite as keyof typeof LINK_PROBLEM] : '';
    return <Message title="No agent account" text={`${problem ? `${problem} ` : 'This mobile number has no agent account. '}Ask NESAM for a new link.`} onSignOut={onSignOut} />;
  }
  if (agent.status === 'PENDING') return <Message title="Waiting for approval" text="Your details reached NESAM. You can sign in again after approval." onSignOut={onSignOut} />;
  if (agent.status === 'REJECTED') return <Message title="Not approved" text={`${agent.reason ? `Reason: ${agent.reason}. ` : ''}Ask NESAM for a new link to apply again.`} onSignOut={onSignOut} />;
  if (agent.status === 'SUSPENDED') return <Message title="Account suspended" text={agent.reason ? `Reason: ${agent.reason}` : 'Please contact NESAM.'} onSignOut={onSignOut} />;
  return <Message title="Please contact NESAM" text="Your agent account needs checking." onSignOut={onSignOut} />;
}

const styles = StyleSheet.create({
  term: { fontSize: 12, lineHeight: 18, color: AUTH.muted, marginTop: 6 },
  agree: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40, marginTop: 6 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.primary },
  tick: { color: colors.white, fontSize: 13, fontWeight: '700' },
  agreeText: { flex: 1, fontSize: 13, fontWeight: '600', color: AUTH.ink },
  field: { marginTop: 12, borderWidth: 1, borderColor: AUTH.fieldLine, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 },
  label: { fontSize: 11, fontWeight: '600', color: AUTH.muted },
  input: { fontSize: 15, fontWeight: '600', color: AUTH.ink, paddingVertical: 4, minWidth: 0 },
  kinds: { flexDirection: 'row', gap: 8, marginTop: 14 },
  kind: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 999, borderWidth: 1.5, borderColor: colors.primaryBorder },
  kindOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  kindText: { fontSize: 13, fontWeight: '700', color: colors.primary },
  photos: { flexDirection: 'row', gap: 10, marginTop: 10, marginBottom: 4 },
  photo: { flex: 1, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.primaryBorder, borderRadius: 12, padding: 12, gap: 4 },
  photoDone: { borderStyle: 'solid', borderColor: colors.successBorder, backgroundColor: colors.successSoft },
  photoText: { fontSize: 13.5, fontWeight: '700', color: AUTH.ink },
});
