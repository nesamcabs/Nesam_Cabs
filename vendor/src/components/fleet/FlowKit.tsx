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

export function StatusLine({ tone = 'idle', text }: { tone?: StatusTone; text?: string }) {
  if (!text) return null;
  const t = STATUS[tone];
  return (
    <View style={k.status} accessibilityLiveRegion="polite">
      {tone === 'busy' ? <ActivityIndicator size="small" color={t.fg} style={k.statusSpin} /> : <Ionicons name={t.icon} size={14} color={t.fg} style={{ marginTop: 2 }} />}
      <Text style={[k.statusText, { color: t.fg }]}>{text}</Text>
    </View>
  );
}

function FieldLabel({ text, required }: { text: string; required?: boolean }) {
  return (
    <Text style={k.label}>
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

// ── Registration number, typed into the plate itself ───────────────────────

export function PlateInput({ label, required, value, onChangeText, editable = true, onSubmitEditing, error, status, statusTone }: NumberFieldProps) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={k.field}>
      <FieldLabel text={label} required={required} />
      <View style={[k.plateRing, focus && k.plateRingOn, !!error && k.plateRingError]}>
        <View style={[k.plate, !editable && { opacity: 0.7 }]}>
          <View style={k.plateBand}>
            <View style={k.plateWheel} />
            <Text style={k.plateInd}>IND</Text>
          </View>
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
            placeholderTextColor="rgba(17,24,39,0.28)"
            style={k.plateText}
            accessibilityLabel={label}
          />
        </View>
      </View>
      <StatusLine tone={error ? 'error' : statusTone} text={error || status} />
    </View>
  );
}

// ── Mobile number, with a ten-step meter ───────────────────────────────────

/** `value` is the bare ten digits; a pasted +91 number loses its country code. */
export function PhoneInput({ label, required, value, onChangeText, editable = true, onSubmitEditing, error, status, statusTone }: NumberFieldProps) {
  const [focus, setFocus] = useState(false);
  const wrong = !!error || (value.length > 0 && !/^[6-9]/.test(value));
  const full = value.length === 10 && !wrong;
  return (
    <View style={k.field}>
      <FieldLabel text={label} required={required} />
      <View style={[k.phone, focus && k.phoneOn, full && k.phoneFull, wrong && k.phoneError, !editable && { backgroundColor: colors.bg }]}>
        <View style={k.phoneCode}>
          <Text style={k.phoneCodeText}>+91</Text>
        </View>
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
          style={k.phoneText}
          accessibilityLabel={label}
        />
        {full ? <Ionicons name="checkmark-circle" size={20} color={colors.success} /> : null}
      </View>
      <View style={k.meter} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {Array.from({ length: 10 }, (_, i) => (
          <View key={i} style={[k.meterStep, i < value.length && { backgroundColor: wrong ? colors.primary : full ? colors.success : colors.ink }]} />
        ))}
      </View>
      <StatusLine tone={error ? 'error' : statusTone} text={error || status} />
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
export function FlowCard({ icon, title, sub, onClose, children }: { icon: IconName; title: string; sub: string; onClose?: () => void; children: React.ReactNode }) {
  return (
    <View style={k.card}>
      <NesamStrip />
      <View style={k.flowHead}>
        <View style={k.flowIcon}><Ionicons name={icon} size={20} color={colors.white} /></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={k.flowTitle} accessibilityRole="header">{title}</Text>
          <Text style={k.flowSub}>{sub}</Text>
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
export function DocRow({ icon, title, vehicleId, kind, folder, value, onChange, onBusyChange, required, error, children }: {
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
  const { progress, uploadError, pick } = useDocUpload({ label: title, vehicleId, kind, onChange, onBusyChange, folder });
  const uploading = progress != null;
  const shown = uploadError || error;
  return (
    <View style={[k.doc, !!value && k.docDone, !!shown && k.docError]}>
      <View style={k.docHead}>
        <View style={[k.docIcon, !!value && k.docIconDone]}>
          <Ionicons name={value ? 'checkmark' : icon} size={18} color={value ? colors.white : colors.primary} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={k.docTitle} numberOfLines={2}>{title}</Text>
          <Text style={[k.docState, !!value && { color: colors.success }]}>
            {uploading ? `Uploading ${progress}%` : value ? 'Uploaded' : required ? 'Required' : 'Optional · if applicable'}
          </Text>
        </View>
        {value && !uploading ? (
          <Text style={k.docView} onPress={() => void Linking.openURL(value)} accessibilityRole="link" accessibilityLabel={`View ${title}`}>View</Text>
        ) : null}
        <Pressable onPress={() => void pick()} style={[k.upload, !!value && k.replace]} accessibilityRole="button" accessibilityLabel={`${value ? 'Replace' : 'Upload'} ${title}`}>
          {uploading ? <ActivityIndicator size="small" color={colors.primary} /> : <Text style={[k.uploadText, !!value && { color: colors.ink }]}>{value ? 'Replace' : 'Upload'}</Text>}
        </Pressable>
      </View>
      {uploading ? <View style={k.docTrack}><View style={[k.docFill, { width: `${progress}%` }]} /></View> : null}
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
  statusText: { flex: 1, minWidth: 0, fontSize: 11.5, fontWeight: '500', lineHeight: 18 },
  // plate
  plateRing: { borderRadius: 12, borderWidth: 3, borderColor: 'transparent', margin: -3 },
  plateRingOn: { borderColor: 'rgba(47,91,211,0.28)' },
  plateRingError: { borderColor: 'rgba(216,32,53,0.35)' },
  plate: { flexDirection: 'row', alignItems: 'stretch', height: 58, borderRadius: 9, borderWidth: 2, borderColor: '#111827', backgroundColor: PLATE_YELLOW, overflow: 'hidden' },
  plateBand: { width: 34, backgroundColor: '#1E3A8A', alignItems: 'center', justifyContent: 'center', gap: 5 },
  plateWheel: { width: 11, height: 11, borderRadius: 6, borderWidth: 1.5, borderColor: '#BFD1F8' },
  plateInd: { fontSize: 9, fontWeight: '700', color: colors.white, letterSpacing: 0.6 },
  plateText: { flex: 1, minWidth: 0, paddingHorizontal: 8, paddingVertical: 0, textAlign: 'center', fontSize: 21, fontWeight: '700', letterSpacing: 1.6, color: '#111827' },
  // phone
  phone: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 54, paddingRight: 12, borderRadius: 12, borderWidth: 1.5, borderColor: colors.field, backgroundColor: colors.white, overflow: 'hidden' },
  phoneOn: { borderColor: colors.ink },
  phoneFull: { borderColor: colors.success },
  phoneError: { borderColor: colors.primary },
  phoneCode: { alignSelf: 'stretch', justifyContent: 'center', paddingHorizontal: 13, backgroundColor: colors.ink },
  phoneCodeText: { fontSize: 14, fontWeight: '700', color: colors.white },
  phoneText: { flex: 1, minWidth: 0, paddingVertical: 0, fontSize: 19, fontWeight: '700', letterSpacing: 2, color: colors.ink },
  meter: { flexDirection: 'row', gap: 3, marginTop: 6 },
  meterStep: { flex: 1, height: 3, borderRadius: 2, backgroundColor: '#E3E6EC' },
  // code
  codeRow: { flexDirection: 'row', gap: 7, maxWidth: 340, width: '100%' },
  codeBox: { flex: 1, minWidth: 0, height: 52, borderRadius: 11, borderWidth: 1.5, borderColor: colors.field, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  codeBoxFilled: { borderColor: colors.ink, backgroundColor: '#FAFBFC' },
  codeBoxOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  codeDigit: { fontSize: 21, fontWeight: '700', color: colors.ink },
  codeInput: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.02, color: 'transparent', fontSize: 1 },
  // cards
  card: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', shadowColor: '#162033', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 5 } },
  cardBody: { paddingHorizontal: 14, paddingBottom: 14 },
  flowHead: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  flowIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
  flowTitle: { fontSize: 16, fontWeight: '700', color: colors.ink, letterSpacing: -0.3 },
  flowSub: { fontSize: 11.5, lineHeight: 17, color: colors.muted, marginTop: 1 },
  close: { width: 30, height: 30, borderRadius: 9, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  how: { flexDirection: 'row', paddingVertical: 10, marginBottom: 16, borderRadius: 12, backgroundColor: colors.bg },
  howStep: { flex: 1, alignItems: 'center', gap: 5 },
  howTrack: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  howLine: { flex: 1, height: 1.5, backgroundColor: '#D5DAE3' },
  howLineOff: { backgroundColor: 'transparent' },
  howDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.ink, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  howNum: { fontSize: 10.5, fontWeight: '700', color: colors.ink },
  howText: { fontSize: 10.5, fontWeight: '600', lineHeight: 15, color: colors.text, textAlign: 'center', paddingHorizontal: 4 },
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
  laneEnd: { flex: 1, minWidth: 0, paddingVertical: 9, paddingHorizontal: 11, borderRadius: 11, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  laneEndTo: { borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft },
  laneArrow: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.primary, borderWidth: 2, borderColor: colors.white, alignSelf: 'center', alignItems: 'center', justifyContent: 'center', marginHorizontal: -7, zIndex: 1 },
  laneLabel: { fontSize: 9, fontWeight: '700', letterSpacing: 0.9, color: colors.faint },
  laneValue: { fontSize: 12.5, fontWeight: '700', lineHeight: 17, color: colors.ink, marginTop: 2 },
  // documents
  doc: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.white, padding: 12, marginBottom: 10 },
  docDone: { borderColor: '#BFE3CF', backgroundColor: '#FBFEFC' },
  docError: { borderColor: colors.primary },
  docHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  docIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  docIconDone: { backgroundColor: colors.success },
  docTitle: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.ink },
  docState: { fontSize: 11, fontWeight: '600', color: colors.muted, marginTop: 1 },
  docView: { fontSize: 12, fontWeight: '700', color: colors.primary, paddingVertical: 8 },
  upload: { minWidth: 76, height: 36, paddingHorizontal: 12, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.primary },
  replace: { borderColor: colors.border },
  uploadText: { fontSize: 12.5, fontWeight: '700', color: colors.primary },
  docTrack: { height: 3, borderRadius: 2, backgroundColor: colors.divider, marginTop: 10, overflow: 'hidden' },
  docFill: { height: 3, backgroundColor: colors.primary },
  docBody: { marginTop: 10, marginBottom: -12 },
  docErrorText: { fontSize: 12, color: colors.primaryDark, marginTop: 8 },
});
