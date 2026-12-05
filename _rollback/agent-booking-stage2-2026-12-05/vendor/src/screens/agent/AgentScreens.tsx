// The agent side of the Partner app: registration from an invite link, then the account's status.
// New booking, wallet and security deposit are not built yet.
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
  agentLinkToken, getAgentGate, submitAgentApplication, subscribeToAgent,
  type AgentForm, type AgentGate, type AgentRecord,
} from '../../services/agentService';
import { describePickerError, pickScanFile, type LocalFile } from '../../services/storageService';
import { describeDataError } from '../../utils/retry';
import { formatName } from '../../utils/names';
import { colors } from '../../theme';

const LINK_PROBLEM = {
  invalid: 'This link is not valid.',
  used: 'This link was already used.',
  cancelled: 'This link was cancelled.',
  expired: 'This link has expired.',
} as const;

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
    setBusy(true);
    setError('');
    try {
      await submitAgentApplication(agentLinkToken(), { ...form, name: formatName(form.name) }, idFile, selfie);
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
  return (
    <Message eyebrow={agent.code ?? 'NESAM Agent'} title={formatName(agent.name ?? 'Agent')}
      text={`${agent.business ?? ''}\nYour agent account is active. New booking, wallet and security deposit are coming soon.`} onSignOut={onSignOut} />
  );
}

const styles = StyleSheet.create({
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
