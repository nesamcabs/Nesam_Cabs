// The top of the Bank details popup: where payouts go now, and a "live cheque" that fills in as the new account is typed, so
// a wrong digit is seen before the request is sent.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { colors } from '../../theme';

/** The account on file. `holder`, bank, branch and UPI share the small second line. */
export function CurrentAccount({ last4, ifsc, details }: { last4: string; ifsc: string; details: (string | undefined)[] }) {
  const more = details.filter(Boolean).join(' · ');
  return (
    <View style={s.current}>
      <View style={s.currentTop}>
        <Ionicons name="card-outline" size={15} color={colors.primary} />
        <Text style={s.currentLabel}>{last4 ? 'Now paying to' : 'No bank account on file'}</Text>
        {last4 ? <Text style={s.currentValue}>•••• {last4}{ifsc ? ` · ${ifsc}` : ''}</Text> : null}
      </View>
      {more ? <Text style={s.currentMore}>{more}</Text> : null}
    </View>
  );
}

/** An account number has 8 to 20 digits: the cheque starts with this many boxes and adds one as the typing passes them. */
const MIN_BOXES = 11;
const MAX_DIGITS = 20;

export function LiveCheque({ holder, account, ifsc, bankName, branch }: { holder: string; account: string; ifsc: string; bankName: string; branch: string }) {
  const boxes = Math.max(MIN_BOXES, Math.min(MAX_DIGITS, account.length + 1));
  const tight = boxes > 15;
  return (
    <View>
      <View style={s.cheque} accessible accessibilityLabel={`Cheque preview. Pay to ${holder || 'not entered'}. Account number ${account || 'not entered'}. IFSC ${ifsc || 'not entered'}. ${bankName} ${branch}`}>
        <View style={s.top}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[s.bank, !bankName && s.blank]} numberOfLines={1}>{bankName || 'Bank name'}</Text>
            <Text style={[s.branch, !branch && s.blank]} numberOfLines={1}>{branch || 'Branch name'}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.caption}>IFSC</Text>
            <Text style={[s.ifsc, !ifsc && s.blank]}>{ifsc || '———————'}</Text>
          </View>
        </View>
        <View style={s.payLine}>
          <Text style={s.caption}>Pay to</Text>
          <Text style={[s.payee, !holder && s.blank]} numberOfLines={1}>{holder ? holder.toUpperCase() : 'Account holder'}</Text>
        </View>
        <Text style={[s.caption, { marginTop: 9, marginBottom: 4 }]}>A/c No.</Text>
        <View style={[s.boxes, tight && { gap: 2 }]}>
          {Array.from({ length: boxes }, (_, i) => (
            <View key={i} style={[s.box, i === account.length && s.boxNext]}>
              <Text style={[s.digit, tight && s.digitTight]} maxFontSizeMultiplier={1}>{account[i] ?? ''}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={s.hint}>
        <Ionicons name="arrow-up" size={12} color={colors.faint} />
        <Text style={s.hintText}>Your cheque fills as you type. Check it before sending.</Text>
      </View>
    </View>
  );
}

/** The amber line above the send button. */
export function ApprovalNote({ text }: { text: string }) {
  return (
    <View style={s.note}>
      <Ionicons name="shield-checkmark-outline" size={14} color={colors.warning} />
      <Text style={s.noteText}>{text}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  current: { borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: '#FBFCFD', paddingHorizontal: 11, paddingVertical: 8 },
  currentTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 7, rowGap: 2 },
  currentLabel: { flexGrow: 1, fontSize: 11.5, color: colors.muted },
  currentValue: { fontSize: 11.5, fontWeight: '700', color: colors.ink },
  currentMore: { fontSize: 11, color: colors.muted, lineHeight: 16, marginTop: 3, marginLeft: 22 },
  cheque: { borderRadius: 14, borderWidth: 1.5, borderColor: colors.primaryBorder, backgroundColor: '#FFF7F8', paddingHorizontal: 13, paddingTop: 11, paddingBottom: 13 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  bank: { fontSize: 13.5, fontWeight: '700', color: colors.ink, lineHeight: 19 },
  branch: { fontSize: 10.5, color: colors.muted, lineHeight: 15 },
  blank: { color: '#B4A3A8' },
  caption: { fontSize: 9.5, color: colors.muted, lineHeight: 13 },
  ifsc: { fontSize: 12, fontWeight: '700', color: colors.ink, letterSpacing: 0.6, lineHeight: 18 },
  payLine: { flexDirection: 'row', alignItems: 'flex-end', gap: 9, marginTop: 9, paddingBottom: 3, borderBottomWidth: 1, borderBottomColor: '#EBCDD2' },
  payee: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '700', color: colors.ink, lineHeight: 18 },
  boxes: { flexDirection: 'row', gap: 3 },
  // The boxes share the row, so even twenty digits stay on one line; a short number keeps them from stretching.
  box: { flex: 1, maxWidth: 24, height: 28, borderRadius: 6, borderWidth: 1, borderColor: '#EBCDD2', backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  boxNext: { borderWidth: 2, borderColor: colors.primary },
  digit: { fontSize: 13, fontWeight: '700', color: colors.ink },
  digitTight: { fontSize: 11 },
  hint: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 6, marginBottom: 11 },
  hintText: { flexShrink: 1, fontSize: 10.5, color: colors.faint, textAlign: 'center' },
  note: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 9, backgroundColor: colors.warningSoft, paddingHorizontal: 11, paddingVertical: 8, marginBottom: 11 },
  noteText: { flex: 1, minWidth: 0, fontSize: 11, fontWeight: '600', color: colors.ink, lineHeight: 16 },
});
