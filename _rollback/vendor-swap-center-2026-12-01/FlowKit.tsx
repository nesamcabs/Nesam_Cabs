// The one design set behind every fleet flow (Add driver, Add vehicle, Swap vehicle, Swap driver), so they read as one product:
// the registration is typed into a yellow commercial number plate, the mobile number fills a ten-step meter, a record found on
// NESAM is a card topped by the NESAM strip, a move is drawn as a lane from the current fleet to yours, the code goes into six
// boxes, and every photo or document is the same upload row.
import React, { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, View, type TextInputProps } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from '../kit/Text';
import { NesamStrip } from '../kit/NesamStrip';
import { useDocUpload } from '../fields';
import { colors } from '../../theme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

// ── The line under a number field: what is happening with what was typed ─────

export type StatusTone = 'idle' | 'busy' | 'ok' | 'info' | 'error';
const STATUS: Record<StatusTone, { fg: string; icon: IconName }> = {
  idle: { fg: colors.muted, icon: 'information-circle-outline' },
  busy: { fg: colors.info, icon: 'sync-outline' },
  ok: { fg: colors.success, icon: 'checkmark-circle' },
  info: { fg: colors.info, icon: 'swap-horizontal' },
  error: { fg: colors.primaryDark, icon: 'alert-circle' },
};

export function StatusLine({ tone = 'idle', text, centered }: { tone?: StatusTone; text?: string; centered?: boolean }) {
  if (!text) return null;
  const t = STATUS[tone];
  return (
    <View style={[k.status, centered && { justifyContent: 'center' }]} accessibilityLiveRegion="polite">
      {tone === 'busy' ? <ActivityIndicator size="small" color={t.fg} style={k.statusSpin} /> : <Ionicons name={t.icon} size={14} color={t.fg} style={{ marginTop: 2 }} />}
      <Text style={[k.statusText, centered ? k.statusTextMiddle : k.statusTextFill, { color: t.fg }]}>{text}</Text>
    </View>
  );
}

function FieldLabel({ text, required, centered }: { text: string; required?: boolean; centered?: boolean }) {
  return (
    <Text style={[k.label, centered && { textAlign: 'center' }]}>
      {text}
      {required ? <Text style={{ color: colors.primary }}> *</Text> : null}
    </Text>
  );
}

type NumberFieldProps = {
  label: string;
  required?: boolean;
  value: string;
  onChangeText: (text: string) => void;
  editable?: boolean;
  onSubmitEditing?: () => void;
  error?: string;
  status?: string;
  statusTone?: StatusTone;
};

// ── Registration number: a plain box, the number in bold capitals in the middle ──

export function PlateInput({ label, required, value, onChangeText, editable = true, onSubmitEditing, error, status, statusTone, centeredLabel, boxed }: NumberFieldProps & { centeredLabel?: boolean; /** The label sits inside the box, above the number. */ boxed?: boolean }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={k.field}>
      {boxed ? null : <FieldLabel text={label} required={required} centered={centeredLabel} />}
      <View style={[k.plate, boxed && k.plateTall, (focus || !!error) && k.plateOn, !editable && { backgroundColor: colors.bg }]}>
        <TextInput
          value={value}
          onChangeText={(t) => onChangeText(t.toUpperCase())}
          onSubmitEditing={onSubmitEditing}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          editable={editable}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={16}
          placeholder="TN 01 AB 1234"
          placeholderTextColor="#C3C8D0"
          style={[k.plateText, boxed && k.plateTextBoxed]}
          accessibilityLabel={label}
        />
        {/* Laid over the top of the input and lets taps through, so the whole box starts the typing. */}
        {boxed ? (
          <View style={k.phoneLabelSlot} pointerEvents="none">
            <Text style={[k.phoneBoxedLabel, { textAlign: 'center' }]} numberOfLines={1}>{label}{required ? <Text style={{ color: colors.primary }}> *</Text> : null}</Text>
          </View>
        ) : null}
      </View>
      <StatusLine centered tone={error ? 'error' : statusTone} text={error || status} />
    </View>
  );
}

// ── Mobile number, with a ten-step meter ───────────────────────────────────

/** `value` is the bare ten digits; a pasted +91 number loses its country code. */
export function PhoneInput({ label, required, value, onChangeText, editable = true, onSubmitEditing, error, status, statusTone, centeredLabel, meter = true, boxed }: NumberFieldProps & { centeredLabel?: boolean; meter?: boolean; /** The label sits inside the box, above the number. */ boxed?: boolean }) {
  const [focus, setFocus] = useState(false);
  const wrong = !!error || (value.length > 0 && !/^[6-9]/.test(value));
  const full = value.length === 10 && !wrong;
  const input = (
    <TextInput
      value={value}
      onChangeText={(t) => {
        const digits = t.replace(/\D/g, '');
        onChangeText(digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.slice(0, 10));
      }}
      onSubmitEditing={onSubmitEditing}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
      editable={editable}
      keyboardType="phone-pad"
      placeholder="98765 43210"
      placeholderTextColor="#C3C8D0"
      style={[k.phoneText, boxed && k.phoneTextBoxed]}
      accessibilityLabel={label}
    />
  );
  return (
    <View style={k.field}>
      {boxed ? null : <FieldLabel text={label} required={required} centered={centeredLabel} />}
      <View style={[k.phone, boxed && k.phoneTall, focus && k.phoneOn, full && k.phoneFull, wrong && k.phoneError, !editable && { backgroundColor: colors.bg }]}>
        <View style={k.phoneCode}>
          <Text style={k.phoneCodeText}>+91</Text>
        </View>
        {boxed ? (
          <View style={k.phoneBody}>
            {input}
            {/* Laid over the top of the input and lets taps through, so the whole box starts the typing. */}
            <View style={k.phoneLabelSlot} pointerEvents="none">
              <Text style={k.phoneBoxedLabel} numberOfLines={1}>{label}{required ? <Text style={{ color: colors.primary }}> *</Text> : null}</Text>
            </View>
          </View>
        ) : input}
        {full ? <Ionicons name="checkmark-circle" size={20} color={colors.success} /> : null}
      </View>
      {meter ? (
        <View style={k.meter} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {Array.from({ length: 10 }, (_, i) => (
            <View key={i} style={[k.meterStep, i < value.length && { backgroundColor: wrong ? colors.primary : full ? colors.success : colors.primary }]} />
          ))}
        </View>
      ) : null}
      <StatusLine centered={centeredLabel} tone={error ? 'error' : statusTone} text={error || status} />
    </View>
  );
}

// ── The six-digit code ─────────────────────────────────────────────────────

/** Six boxes over one real input, so SMS autofill and paste keep working. */
export function CodeBoxes({ value, onChange, label = '6-digit verification code', ...input }: { value: string; onChange: (code: string) => void; label?: string } & Pick<TextInputProps, 'editable' | 'onSubmitEditing'>) {
  const [focus, setFocus] = useState(false);
  const cursor = Math.min(value.length, 5);
  return (
    <View style={k.field}>
      <FieldLabel text={label} />
      <View style={k.codeRow}>
        {Array.from({ length: 6 }, (_, i) => (
          <View key={i} style={[k.codeBox, !!value[i] && k.codeBoxFilled, focus && i === cursor && k.codeBoxOn]}>
            <Text style={k.codeDigit}>{value[i] ?? ''}</Text>
          </View>
        ))}
        <TextInput
          {...input}
          value={value}
          onChangeText={(t) => onChange(t.replace(/\D/g, '').slice(0, 6))}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          keyboardType="number-pad"
          maxLength={6}
          textContentType="oneTimeCode"
          autoComplete="sms-otp"
          caretHidden
          style={k.codeInput}
          accessibilityLabel={label}
        />
      </View>
    </View>
  );
}

// ── Cards ──────────────────────────────────────────────────────────────────

/** The card of one flow: the NESAM strip, what the flow does, and (when it can be closed) a close button. */
export function FlowCard({ icon, title, sub, onClose, children }: { icon: IconName; title: string; sub?: string; onClose?: () => void; children: React.ReactNode }) {
  return (
    <View style={k.card}>
      <NesamStrip />
      <View style={k.flowHead}>
        <View style={k.flowIcon}><Ionicons name={icon} size={18} color={colors.primary} /></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={k.flowTitle} accessibilityRole="header">{title}</Text>
          {sub ? <Text style={k.flowSub}>{sub}</Text> : null}
        </View>
        {onClose ? (
          <Pressable onPress={onClose} style={k.close} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Close ${title}`}>
            <Ionicons name="close" size={17} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      <View style={k.cardBody}>{children}</View>
    </View>
  );
}

/** The three things that happen in a swap, drawn as one line. */
export function HowItWorks({ steps }: { steps: [string, string, string] }) {
  return (
    <View style={k.how}>
      {steps.map((text, i) => (
        <View key={text} style={k.howStep}>
          <View style={k.howTrack}>
            <View style={[k.howLine, i === 0 && k.howLineOff]} />
            <View style={k.howDot}><Text style={k.howNum}>{i + 1}</Text></View>
            <View style={[k.howLine, i === steps.length - 1 && k.howLineOff]} />
          </View>
          <Text style={k.howText}>{text}</Text>
        </View>
      ))}
    </View>
  );
}

/** A record found on NESAM: strip, a one-line heading with its state, then the record. */
export function RecordCard({ eyebrow, badge, children }: { eyebrow: string; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <View style={k.card}>
      <NesamStrip />
      <View style={k.recordHead}>
        <Text style={k.eyebrow}>{eyebrow}</Text>
        {badge}
      </View>
      <View style={k.cardBody}>{children}</View>
    </View>
  );
}

/** The registration as a plate, to show (not type). */
export function PlateTag({ value, large }: { value: string; large?: boolean }) {
  return (
    <View style={[k.tag, large && k.tagLarge]}>
      <Text style={[k.tagText, large && k.tagTextLarge]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    </View>
  );
}

/** Short facts in two columns; a long one (`wide`) takes the whole row. */
export function FactGrid({ facts }: { facts: ([string, string, boolean?] | null | false)[] }) {
  const list = facts.filter(Boolean) as [string, string, boolean?][];
  // A short fact left alone on its row takes the whole of it, so no row stops half way.
  const full: boolean[] = [];
  let column = 0;
  list.forEach(([, , wide], i) => {
    const alone = !wide && column === 0 && (i === list.length - 1 || !!list[i + 1][2]);
    full[i] = !!wide || alone;
    column = full[i] ? 0 : 1 - column;
  });
  return (
    <View style={k.facts}>
      {list.map(([label, value], i) => (
        <View key={label} style={[k.fact, full[i] && k.factWide]}>
          <Text style={k.factLabel}>{label}</Text>
          <Text style={k.factValue}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

/** A move between fleets: who holds the record now, and where it goes. */
export function TransferLane({ from, to, fromLabel = 'NOW WITH', toLabel = 'MOVES TO' }: { from: string; to: string; fromLabel?: string; toLabel?: string }) {
  return (
    <View style={k.lane} accessible accessibilityLabel={`${fromLabel}: ${from}. ${toLabel}: ${to}.`}>
      <View style={k.laneEnd}>
        <Text style={k.laneLabel}>{fromLabel}</Text>
        <Text style={k.laneValue} numberOfLines={2}>{from}</Text>
      </View>
      <View style={k.laneArrow}><Ionicons name="arrow-forward" size={15} color={colors.white} /></View>
      <View style={[k.laneEnd, k.laneEndTo]}>
        <Text style={[k.laneLabel, { color: colors.primary }]}>{toLabel}</Text>
        <Text style={k.laneValue} numberOfLines={2}>{to}</Text>
      </View>
    </View>
  );
}

// ── One photo or document ──────────────────────────────────────────────────

/** What it is, its state, and Upload / Replace on one row; anything that goes with it (an expiry date) sits under it. */
/** Where the uploaded file stands with the office. `changed` is a new file or date not yet sent. */
export interface DocReview { state: 'approved' | 'rejected' | 'waiting' | 'changed'; why?: string }

// Each state has its own colour: yellow until the office decides, green only once approved, red when rejected.
const AMBER = { color: '#A15C07', soft: '#FFF3CD', bg: '#FFFDF3', line: '#F4DB9B', bar: '#F2B705' };
export const REVIEW = {
  uploaded: { ...AMBER, text: 'Uploaded', icon: 'arrow-up' },
  waiting: { ...AMBER, text: 'Waiting for approval', icon: 'time' },
  changed: { ...AMBER, text: 'Save to send', icon: 'arrow-up' },
  approved: { color: colors.success, soft: '#DDF3E6', bg: '#F8FDFA', line: '#BFE3CF', bar: colors.success, text: 'Approved', icon: 'checkmark' },
  rejected: { color: colors.primary, soft: '#FFE1E5', bg: '#FFF7F8', line: '#F7CDD3', bar: colors.primary, text: 'Rejected', icon: 'close' },
} as const;

export function DocRow({ icon, title, vehicleId, kind, folder, value, onChange, onBusyChange, required, error, children, plain, review, capture, onFile, note, flat }: {
  /** One line of a list inside a card: no box of its own, only a line above it. */
  flat?: boolean;
  review?: DocReview;
  /** Camera only: 'scan' for a paper, 'photo' for the vehicle. Without it, a file is chosen and uploaded. */
  capture?: 'scan' | 'photo';
  onFile?: Parameters<typeof useDocUpload>[0]['onFile'];
  /** What came of reading the scan. */
  note?: string;
  /** No "Required" / "Optional" line under the title; the line appears only while uploading and once uploaded. */
  plain?: boolean;
  icon: IconName;
  title: string;
  vehicleId: string;
  kind: string;
  /** Where in the vendor's storage it goes; vehicle documents by default. */
  folder?: 'vehicles' | 'drivers';
  value: string;
  onChange: (url: string) => void;
  onBusyChange: (busy: boolean) => void;
  required?: boolean;
  error?: string;
  children?: React.ReactNode;
}) {
  const { progress, uploadError, pick } = useDocUpload({ label: title, vehicleId, kind, onChange, onBusyChange, folder, camera: !!capture, onFile });
  const uploading = progress != null;
  const shown = uploadError || error;
  // A file the office has not approved is never shown as done: with no decision to show, it is just "Uploaded".
  const state = value && !uploading ? review?.state ?? 'uploaded' : null;
  const status = state ? REVIEW[state] : null;
  const rejected = state === 'rejected';
  // An approved file needs nothing more; its Replace button comes back only when the form finds a problem (an expired date).
  const done = state === 'approved' && !shown;
  const action = capture === 'scan' ? (value ? 'Rescan' : 'Scan')
    : capture === 'photo' ? (value ? 'Retake' : 'Camera')
    : rejected ? 'Re-upload' : value ? 'Replace' : 'Upload';
  return (
    <View style={[k.doc, flat && k.docFlat, status && { backgroundColor: status.bg, borderColor: status.line, borderLeftColor: status.bar, borderLeftWidth: 4 }, flat && !!status && k.docFlatState, !!shown && k.docError, flat && !!shown && k.docFlatError]}>
      <View style={k.docHead}>
        <View style={[k.docIcon, status && { backgroundColor: status.soft }]}>
          <Ionicons name={icon} size={16} color={status ? status.color : colors.primary} />
          {/* The small stamp on the corner says where the file stands. */}
          {status ? <View style={[k.docStamp, { backgroundColor: status.bar }]}><Ionicons name={status.icon} size={9} color={colors.white} /></View> : null}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={k.docTitle} numberOfLines={2}>{title}</Text>
          {status ? (
            <View style={[k.docChip, { backgroundColor: status.soft }]}>
              <Text style={[k.docChipText, { color: status.color }]} numberOfLines={1}>{status.text}</Text>
            </View>
          ) : plain && !uploading ? null : (
            <Text style={k.docState}>{uploading ? `${capture ? 'Saving' : 'Uploading'} ${progress}%` : required ? 'Required' : 'Optional · if applicable'}</Text>
          )}
        </View>
        {value && !uploading ? (
          <Text style={k.docView} onPress={() => void Linking.openURL(value)} accessibilityRole="link" accessibilityLabel={`View ${title}`}>View</Text>
        ) : null}
        {done ? null : (
          <Pressable onPress={() => void pick()} hitSlop={6} style={[k.upload, !!value && k.replace, rejected && k.again]} accessibilityRole="button" accessibilityLabel={`${action} ${title}`}>
            {uploading ? <ActivityIndicator size="small" color={colors.primary} /> : <Text style={[k.uploadText, !!value && { color: colors.ink }, rejected && { color: colors.white }]}>{action}</Text>}
          </Pressable>
        )}
      </View>
      {rejected && review?.why ? <Text style={k.docWhy}>{review.why}</Text> : null}
      {uploading ? <View style={k.docTrack}><View style={[k.docFill, { width: `${progress}%` }]} /></View> : null}
      {note ? <Text style={k.docNote} accessibilityLiveRegion="polite">{note}</Text> : null}
      {children ? <View style={k.docBody}>{children}</View> : null}
      {shown ? <Text style={k.docErrorText}>{shown}</Text> : null}
    </View>
  );
}

const PLATE_YELLOW = '#FFD43B';

const k = StyleSheet.create({
  field: { marginBottom: 14 },
  label: { fontSize: 12, fontWeight: '600', color: colors.ink, marginBottom: 7 },
  status: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 7 },
  statusSpin: { width: 14, height: 18, transform: [{ scale: 0.7 }] },
  statusText: { minWidth: 0, fontSize: 11.5, fontWeight: '500', lineHeight: 18 },
  statusTextFill: { flex: 1 },
  // As wide as its words, shrinking only when the line is full. (`flex: 0` would give it no width at all on the web.)
  statusTextMiddle: { flexShrink: 1 },
  // plate
  plate: { flexDirection: 'row', alignItems: 'stretch', height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.field, backgroundColor: colors.white, overflow: 'hidden' },
  plateOn: { borderColor: colors.primary },
  plateTall: { height: 54 },
  plateTextBoxed: { width: '100%', paddingTop: 19, paddingBottom: 3 },
  plateText: { flex: 1, minWidth: 0, paddingHorizontal: 8, paddingVertical: 0, textAlign: 'center', fontSize: 17, fontWeight: '700', letterSpacing: 1.4, color: colors.ink },
  // phone
  phone: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 48, paddingRight: 12, borderRadius: 12, borderWidth: 1.5, borderColor: colors.field, backgroundColor: colors.white, overflow: 'hidden' },
  phoneTall: { height: 54 },
  phoneBody: { flex: 1, minWidth: 0, alignSelf: 'stretch' },
  phoneTextBoxed: { flexGrow: 1, width: '100%', paddingTop: 19, paddingBottom: 3, fontSize: 15 },
  phoneLabelSlot: { position: 'absolute', top: 6, left: 0, right: 0 },
  phoneBoxedLabel: { fontSize: 10.5, lineHeight: 15, fontWeight: '600', color: colors.ink },
  phoneOn: { borderColor: colors.primary },
  phoneFull: { borderColor: colors.success },
  phoneError: { borderColor: colors.primary },
  phoneCode: { alignSelf: 'stretch', justifyContent: 'center', paddingHorizontal: 13, backgroundColor: colors.primarySoft, borderRightWidth: 1, borderRightColor: colors.primaryBorder },
  phoneCodeText: { fontSize: 14, fontWeight: '700', color: colors.primary },
  phoneText: { flex: 1, minWidth: 0, paddingVertical: 0, fontSize: 17, fontWeight: '700', letterSpacing: 2, color: colors.ink },
  meter: { flexDirection: 'row', gap: 3, marginTop: 6 },
  meterStep: { flex: 1, height: 3, borderRadius: 2, backgroundColor: '#E3E6EC' },
  // code
  codeRow: { flexDirection: 'row', gap: 7, maxWidth: 300, width: '100%', alignSelf: 'center' },
  codeBox: { flex: 1, minWidth: 0, height: 44, borderRadius: 10, borderWidth: 1.5, borderColor: colors.field, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  codeBoxFilled: { borderColor: colors.ink, backgroundColor: '#FAFBFC' },
  codeBoxOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  codeDigit: { fontSize: 18, fontWeight: '700', color: colors.ink },
  codeInput: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.02, color: 'transparent', fontSize: 1 },
  // cards
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', shadowColor: '#162033', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 5 } },
  cardBody: { paddingHorizontal: 14, paddingBottom: 14 },
  flowHead: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 14, paddingVertical: 12 },
  flowIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primaryBorder, alignItems: 'center', justifyContent: 'center' },
  flowTitle: { fontSize: 15, fontWeight: '700', color: colors.ink, letterSpacing: -0.3 },
  flowSub: { fontSize: 11.5, lineHeight: 17, color: colors.muted, marginTop: 1 },
  close: { width: 30, height: 30, borderRadius: 9, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  how: { flexDirection: 'row', paddingVertical: 10, marginBottom: 16, borderRadius: 12, backgroundColor: colors.bg },
  howStep: { flex: 1, alignItems: 'center', gap: 4 },
  howTrack: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  howLine: { flex: 1, height: 1.5, backgroundColor: colors.primaryBorder },
  howLineOff: { backgroundColor: 'transparent' },
  howDot: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  howNum: { fontSize: 10, lineHeight: 13, fontWeight: '700', color: colors.primary },
  howText: { fontSize: 10, fontWeight: '600', lineHeight: 14, color: colors.text, textAlign: 'center', paddingHorizontal: 4 },
  recordHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 10 },
  eyebrow: { flexShrink: 1, fontSize: 10, fontWeight: '700', letterSpacing: 1.1, color: colors.muted },
  tag: { alignSelf: 'flex-start', maxWidth: '100%', backgroundColor: PLATE_YELLOW, borderWidth: 1.5, borderColor: '#111827', borderRadius: 6, paddingHorizontal: 9, paddingVertical: 3 },
  tagLarge: { borderWidth: 2, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 5 },
  tagText: { fontSize: 14, fontWeight: '700', letterSpacing: 0.8, color: '#111827' },
  tagTextLarge: { fontSize: 19, letterSpacing: 1.2 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 12, borderTopWidth: 1, borderTopColor: colors.divider },
  fact: { width: '50%', paddingVertical: 8, paddingRight: 10, borderBottomWidth: 1, borderBottomColor: colors.divider },
  factWide: { width: '100%' },
  factLabel: { fontSize: 10, fontWeight: '500', color: colors.faint },
  factValue: { fontSize: 12.5, fontWeight: '600', lineHeight: 18, color: colors.ink, marginTop: 1 },
  lane: { flexDirection: 'row', alignItems: 'stretch', marginTop: 12 },
  laneEnd: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', paddingVertical: 7, paddingHorizontal: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  laneEndTo: { borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft },
  // The arrow has its own space between the two ends, so it covers neither.
  laneArrow: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.primary, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', marginHorizontal: 6 },
  laneLabel: { fontSize: 9, fontWeight: '700', letterSpacing: 0.9, color: colors.faint, textAlign: 'center' },
  laneValue: { fontSize: 12, fontWeight: '700', lineHeight: 16, color: colors.ink, marginTop: 2, textAlign: 'center' },
  // documents
  doc: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.white, paddingVertical: 10, paddingHorizontal: 11, marginBottom: 9 },
  docError: { borderColor: colors.primary },
  docFlat: { borderWidth: 0, borderTopWidth: 1, borderTopColor: colors.divider, borderRadius: 0, marginBottom: 0, paddingHorizontal: 0, paddingVertical: 11, backgroundColor: 'transparent' },
  // A row with a state keeps its colour and left bar, so it needs room beside them.
  docFlatState: { borderTopColor: 'transparent', paddingHorizontal: 8, borderRadius: 8, marginVertical: 4 },
  docFlatError: { backgroundColor: colors.primarySoft, paddingHorizontal: 8, borderRadius: 8 },
  docHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  docIcon: { width: 33, height: 33, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  docStamp: { position: 'absolute', right: -4, bottom: -4, width: 15, height: 15, borderRadius: 8, borderWidth: 1.5, borderColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  docTitle: { fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: colors.ink },
  docState: { fontSize: 11, fontWeight: '600', color: colors.muted, marginTop: 1 },
  docChip: { alignSelf: 'flex-start', maxWidth: '100%', marginTop: 3, paddingHorizontal: 8, paddingVertical: 1, borderRadius: 999 },
  docChipText: { fontSize: 10, lineHeight: 15, fontWeight: '700' },
  docView: { fontSize: 11.5, fontWeight: '700', color: colors.primary, paddingVertical: 8 },
  upload: { minWidth: 68, height: 30, paddingHorizontal: 12, borderRadius: 999, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.primary },
  replace: { borderColor: colors.border, backgroundColor: colors.white },
  again: { borderColor: colors.primary, backgroundColor: colors.primary },
  docWhy: { marginTop: 8, paddingVertical: 5, paddingHorizontal: 10, borderRadius: 9, backgroundColor: colors.white, fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: colors.primary, textAlign: 'center' },
  uploadText: { fontSize: 11.5, fontWeight: '700', color: colors.primary },
  docTrack: { height: 3, borderRadius: 2, backgroundColor: colors.divider, marginTop: 10, overflow: 'hidden' },
  docFill: { height: 3, backgroundColor: colors.primary },
  docNote: { marginTop: 8, fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: colors.ink },
  docBody: { marginTop: 10, marginBottom: -12 },
  docErrorText: { fontSize: 12, color: colors.primaryDark, marginTop: 8 },
});
