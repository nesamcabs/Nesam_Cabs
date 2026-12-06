// The agent side of the Partner app: registration from an invite link, the account's status, then the agent home.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import type { User } from 'firebase/auth';
import { Ionicons } from '@expo/vector-icons';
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
  'Your mobile number, Aadhaar and PAN photos, PAN number, selfie, e-mail and UPI ID are used to verify you, to deduct tax and to pay you, and are kept only as long as the law and your account need them.',
  'Driver and customer details are only for the booking. You do not copy, sell or use them for anything else.',
];

/** Runs 0 to 1 over and over. It is null for people who have turned animations off, so nothing moves for them. */
function useBeat(duration: number) {
  const [beat] = useState(() => new Animated.Value(0));
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => { if (alive) setMoving(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!moving) return undefined;
    const loop = Animated.loop(Animated.timing(beat, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }));
    loop.start();
    return () => { loop.stop(); beat.setValue(0); };
  }, [moving, beat, duration]);
  return moving ? beat : null;
}

const SCAN_H = 22;
const DOC_H = 80;
const CHECKS = ['Aadhaar', 'PAN', 'Selfie'];

/**
 * The waiting-for-approval picture: an ID card that a scan line keeps reading, and under it Aadhaar, PAN and Selfie
 * lighting up with a tick one after the other. With animations off the scan stops and all three show ticked.
 */
function DocCheck() {
  const scan = useBeat(2600);
  const tick = useBeat(5200);
  const sweep = scan && { transform: [{ translateY: scan.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, SCAN_H + DOC_H, SCAN_H + DOC_H] }) }] };
  return (
    <View style={{ alignItems: 'center', gap: 12 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={styles.doc}>
        <View style={styles.docPhoto} />
        <View style={[styles.docLine, { left: 48, top: 16, width: 46 }]} />
        <View style={[styles.docLine, { left: 48, top: 28, width: 32 }]} />
        <View style={[styles.docLine, { left: 12, top: 52, width: 88 }]} />
        <View style={[styles.docLine, { left: 12, top: 63, width: 62 }]} />
        {sweep ? <Animated.View style={[styles.docScan, sweep]} /> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 7 }}>
        {CHECKS.map((label, i) => {
          const s = 0.04 + i * 0.17;
          const lit = tick ? { opacity: tick.interpolate({ inputRange: [0, s, s + 0.1, 0.8, 0.95, 1], outputRange: [0.25, 0.25, 1, 1, 0.25, 0.25] }) } : null;
          return (
            <Animated.View key={label} style={[styles.docCheck, lit]}>
              <Ionicons name="checkmark" size={11} color="#C8171D" />
              <Text style={styles.docCheckText}>{label}</Text>
            </Animated.View>
          );
        })}
      </View>
    </View>
  );
}

/** The soft red disc of a status card with two faint rings spreading from it. */
function StatusBadge({ icon }: { icon: React.ComponentProps<typeof Ionicons>['name'] }) {
  const beat = useBeat(4800);
  const near = beat && {
    opacity: beat.interpolate({ inputRange: [0, 1], outputRange: [0.2, 0] }),
    transform: [{ scale: beat.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] }) }],
  };
  const far = beat && {
    opacity: beat.interpolate({ inputRange: [0, 0.499, 0.5, 1], outputRange: [0.1, 0, 0.2, 0.1] }),
    transform: [{ scale: beat.interpolate({ inputRange: [0, 0.499, 0.5, 1], outputRange: [1.35, 1.7, 1, 1.35] }) }],
  };
  return (
    <View style={styles.msgIcon} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {beat ? <Animated.View style={[styles.msgHalo, near]} /> : null}
      {beat ? <Animated.View style={[styles.msgHalo, far]} /> : null}
      <Ionicons name={icon} size={30} color={colors.primary} />
    </View>
  );
}

// One centred status card: a soft red icon disc, small label, title, a line of text, then Call + Sign out.
function Message({ eyebrow = 'NESAM Agent', title, text, icon = 'time-outline', onSignOut, onRetry }: { eyebrow?: string; title: string; text?: string; icon?: React.ComponentProps<typeof Ionicons>['name']; onSignOut: () => void; onRetry?: () => void }) {
  return (
    <AuthFrame>
      <AuthCard>
        <View style={{ alignItems: 'center', paddingTop: 4 }}>
          {icon === 'time-outline' ? <DocCheck /> : <StatusBadge icon={icon} />}
          <Text style={styles.msgEyebrow}>{eyebrow}</Text>
          <Text style={styles.msgTitle} accessibilityRole="header">{title}</Text>
          {text ? <Text style={styles.msgText}>{text}</Text> : null}
        </View>
        <View style={{ gap: 8, marginTop: 20 }}>
          {onRetry ? <Btn title="Try again" full onPress={onRetry} /> : null}
          <Btn title={`Call ${SUPPORT.display}`} icon="call-outline" kind="secondary" full onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} />
          <Btn title="Sign out" kind="text" full onPress={onSignOut} />
        </View>
      </AuthCard>
    </AuthFrame>
  );
}

function Field({ label, value, onChange, placeholder, lines, capitalize = 'words', email }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; lines?: number; capitalize?: 'words' | 'none'; email?: boolean;
}) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={[styles.field, focus && styles.fieldOn]}>
      <Text style={[styles.label, focus && { color: colors.primary }]}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor="#A9AEB8" multiline={!!lines}
        autoCapitalize={capitalize} autoCorrect={false} accessibilityLabel={label}
        keyboardType={email ? 'email-address' : 'default'} autoComplete={email ? 'email' : 'off'}
        onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        style={[styles.input, !!lines && { minHeight: 19 * lines, textAlignVertical: 'top' }]} />
    </View>
  );
}

function Section({ title }: { title: string }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionLine} />
      <Text style={styles.sectionText}>{title}</Text>
      <View style={styles.sectionLine} />
    </View>
  );
}

function Photo({ label, file, onPick }: { label: string; file: LocalFile | null; onPick: () => void }) {
  return (
    <Pressable onPress={onPick} accessibilityRole="button" accessibilityLabel={label} style={[styles.photo, !!file && styles.photoDone]}>
      <Ionicons name={file ? 'checkmark-circle' : 'camera-outline'} size={26} color={file ? colors.success : colors.primary} />
      <Text style={styles.photoLabel}>{label}</Text>
      <Text style={[styles.photoText, !!file && { color: colors.success }]}>{file ? 'Added · tap to retake' : 'Tap to take photo'}</Text>
    </Pressable>
  );
}

type PhotoKey = 'aadhaarFront' | 'aadhaarBack' | 'panPhoto' | 'selfie';

function JoinForm({ onSignOut }: { onSignOut: () => void }) {
  const [form, setForm] = useState<AgentForm>({ name: '', business: '', address: '', upi: '', email: '', panNumber: '' });
  const [files, setFiles] = useState<Record<PhotoKey, LocalFile | null>>({ aadhaarFront: null, aadhaarBack: null, panPhoto: null, selfie: null });
  const [agreed, setAgreed] = useState(false);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (part: Partial<AgentForm>) => { setForm((f) => ({ ...f, ...part })); setError(''); };

  const take = async (key: PhotoKey) => {
    setError('');
    try {
      const file = await pickScanFile();
      if (file) setFiles((f) => ({ ...f, [key]: file }));
    } catch (e) {
      setError(describePickerError(e));
    }
  };
  const photo = (key: PhotoKey, label: string) => <Photo label={label} file={files[key]} onPick={() => void take(key)} />;

  const submit = async () => {
    if (busy) return;
    const email = form.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return setError('Enter a valid e-mail address, like name@example.com.');
    const pan = form.panNumber.replace(/\s+/g, '').toUpperCase();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return setError('Enter a valid PAN number, like ABCDE1234F.');
    const { aadhaarFront, aadhaarBack, panPhoto, selfie } = files;
    if (!aadhaarFront) return setError('Add the front of your Aadhaar card.');
    if (!aadhaarBack) return setError('Add the back of your Aadhaar card.');
    if (!panPhoto) return setError('Add the front of your PAN card.');
    if (!selfie) return setError('Add your selfie.');
    if (!agreed) return setError('Read and accept the agent terms.');
    setBusy(true);
    setError('');
    try {
      await submitAgentApplication(agentLinkToken(), { ...form, name: formatName(form.name), email, panNumber: pan, termsVersion: AGENT_TERMS_VERSION }, { aadhaarFront, aadhaarBack, panPhoto, selfie });
      // The account listener moves to the waiting screen.
    } catch (e) {
      setError(e instanceof ActionError ? e.message : describePickerError(e));
      setBusy(false);
    }
    return undefined;
  };

  return (
    <AuthFrame>
      <AuthCard>
        <View style={styles.head}>
          <View style={styles.headIcon}><Ionicons name="briefcase-outline" size={18} color={colors.primary} /></View>
          <Text style={styles.headTitle} accessibilityRole="header">Become an Agent</Text>
        </View>
        <Section title="Your details" />
        <Field label="Full name" value={form.name} onChange={(name) => set({ name })} />
        <Field label="Travels name" value={form.business} onChange={(business) => set({ business })} />
        <Field label="Address" value={form.address} onChange={(address) => set({ address })} lines={2} />
        <Section title="Payout & contact" />
        <Field label="E-mail ID" value={form.email} onChange={(email) => set({ email: email.trim() })} placeholder="name@example.com" capitalize="none" email />
        <Section title="Verification" />
        <Field label="PAN number" value={form.panNumber} onChange={(panNumber) => set({ panNumber: panNumber.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) })} placeholder="ABCDE1234F" capitalize="none" />
        <View style={styles.photos}>
          {photo('aadhaarFront', 'Aadhaar front')}
          {photo('aadhaarBack', 'Aadhaar back')}
        </View>
        <View style={styles.photos}>
          {photo('panPhoto', 'PAN card')}
          {photo('selfie', 'Selfie')}
        </View>
        <View style={styles.terms}>
          <Pressable onPress={() => { setAgreed((a) => !a); setError(''); }} accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} style={styles.agree}>
            <View style={[styles.box, agreed && styles.boxOn]}><Text style={styles.tick}>{agreed ? '✓' : ''}</Text></View>
            <Text style={styles.agreeText} numberOfLines={1}>I accept the agent terms</Text>
          </Pressable>
          <Pressable onPress={() => setReading((r) => !r)} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.readLink}>{reading ? 'Hide terms' : 'Read terms'}</Text>
          </Pressable>
        </View>
        {reading ? (
          <View style={styles.termsBody}>
            {AGENT_TERMS.map((line, i) => <Text key={line} style={styles.term}>{i + 1}. {line}</Text>)}
          </View>
        ) : null}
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
  if (error) return <Message title="Could not load" icon="cloud-offline-outline" text={error} onSignOut={onSignOut} onRetry={retry} />;
  if (agent === undefined || !gate) return <FullScreenLoader label="Loading your agent account…" />;
  // An approved agent keeps the home (bookings, wallet) even while new booking is switched off.
  if (agent?.status === 'APPROVED') return <AgentHome onSignOut={onSignOut} />;
  if (!gate.on) return <Message title="Agent booking is off" icon="power-outline" text="NESAM has switched agent booking off for now." onSignOut={onSignOut} />;

  // A new applicant, or a rejected one holding a fresh link, gets the form.
  if ((!agent || agent.status === 'REJECTED') && gate.invite === 'open') return <JoinForm onSignOut={onSignOut} />;
  if (!agent) {
    const problem = gate.invite ? LINK_PROBLEM[gate.invite as keyof typeof LINK_PROBLEM] : '';
    return <Message title="No agent account" icon="person-outline" text={`${problem ? `${problem} ` : 'This mobile number has no agent account. '}Ask NESAM for a new link.`} onSignOut={onSignOut} />;
  }
  if (agent.status === 'PENDING') return <Message title="Waiting for approval" onSignOut={onSignOut} />;
  if (agent.status === 'REJECTED') return <Message title="Not approved" icon="close-circle-outline" text={`${agent.reason ? `Reason: ${agent.reason}. ` : ''}Ask NESAM for a new link to apply again.`} onSignOut={onSignOut} />;
  if (agent.status === 'SUSPENDED') return <Message title="Account suspended" icon="pause-circle-outline" text={agent.reason ? `Reason: ${agent.reason}` : 'Please contact NESAM.'} onSignOut={onSignOut} />;
  return <Message title="Please contact NESAM" icon="help-circle-outline" text="Your agent account needs checking." onSignOut={onSignOut} />;
}

const styles = StyleSheet.create({
  msgIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  msgHalo: { position: 'absolute', width: 64, height: 64, borderRadius: 32, backgroundColor: colors.primary },
  doc: { width: 118, height: DOC_H, borderWidth: 2, borderColor: colors.primary, borderRadius: 12, backgroundColor: colors.white, overflow: 'hidden' },
  docPhoto: { position: 'absolute', left: 10, top: 12, width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primarySoft, borderWidth: 2, borderColor: '#F3C6C8' },
  docLine: { position: 'absolute', height: 5, borderRadius: 3, backgroundColor: '#F1D3D5' },
  // The scan line starts just above the card and runs down past its foot.
  docScan: { position: 'absolute', left: 0, right: 0, top: -SCAN_H, height: SCAN_H, backgroundColor: 'rgba(227,30,36,0.16)', borderBottomWidth: 2, borderBottomColor: colors.primary },
  docCheck: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99, backgroundColor: colors.primarySoft },
  docCheckText: { fontSize: 10, fontWeight: '600', color: '#C8171D' },
  msgEyebrow: { marginTop: 14, fontSize: 10, fontWeight: '700', letterSpacing: 1.35, color: AUTH.muted, textTransform: 'uppercase' },
  msgTitle: { marginTop: 6, fontSize: 22, lineHeight: 28, fontWeight: '700', letterSpacing: -0.5, color: AUTH.ink, textAlign: 'center' },
  msgText: { marginTop: 8, fontSize: 13, lineHeight: 21, color: AUTH.muted, textAlign: 'center', maxWidth: 300 },
  head: { alignItems: 'center', paddingTop: 6 },
  headIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  headTitle: { marginTop: 8, fontSize: 18, lineHeight: 23, fontWeight: '700', color: AUTH.ink, textAlign: 'center' },
  section: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 22 },
  sectionText: { fontSize: 11, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase', color: colors.primary },
  sectionLine: { flex: 1, height: 1, backgroundColor: colors.primaryBorder },
  terms: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 16, paddingHorizontal: 12, paddingVertical: 2, borderRadius: 10, backgroundColor: colors.primarySoft },
  termsBody: { marginTop: 8, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: AUTH.fieldLine, gap: 4 },
  readLink: { fontSize: 12, fontWeight: '700', color: colors.primary },
  term: { fontSize: 12, lineHeight: 18, color: AUTH.muted, marginTop: 4 },
  agree: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 },
  box: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.primary },
  tick: { color: colors.white, fontSize: 13, fontWeight: '700' },
  agreeText: { flex: 1, fontSize: 12.5, fontWeight: '600', color: AUTH.ink },
  field: { marginTop: 8, borderWidth: 1, borderColor: AUTH.fieldLine, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 5, backgroundColor: colors.white },
  fieldOn: { borderColor: colors.primary },
  label: { fontSize: 10.5, fontWeight: '600', color: AUTH.muted },
  input: { fontSize: 14, fontWeight: '600', color: AUTH.ink, paddingVertical: 1, minWidth: 0, minHeight: 22 },
  photos: { flexDirection: 'row', gap: 10, marginTop: 10 },
  photo: { flex: 1, minHeight: 112, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.primaryBorder, borderRadius: 14, paddingHorizontal: 8, paddingVertical: 12, gap: 4 },
  photoDone: { borderStyle: 'solid', borderColor: colors.successBorder, backgroundColor: colors.successSoft },
  photoLabel: { fontSize: 13, fontWeight: '700', color: AUTH.ink, textAlign: 'center' },
  photoText: { fontSize: 11.5, fontWeight: '600', color: AUTH.muted, textAlign: 'center' },
});
