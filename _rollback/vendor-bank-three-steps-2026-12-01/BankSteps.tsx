// The look of the Bank details popup: the account on file as a red bank card, then the new account in three numbered steps
// down one dashed line. A step gets a tick once what it asks for is filled in correctly.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { colors } from '../../theme';

export function BankCard({ last4, holder, ifsc, details }: { last4: string; holder: string; ifsc: string; /** Bank, branch and UPI, on one small line. */ details: (string | undefined)[] }) {
  const more = details.filter(Boolean).join(' · ');
  return (
    <View style={s.card}>
      <View style={s.cardShade} />
      <View style={s.cardTop}>
        <View style={s.cardTitleRow}>
          <Ionicons name="business" size={15} color={colors.white} />
          <Text style={s.cardTitle}>{last4 ? 'Current account' : 'No bank account on file'}</Text>
        </View>
        <View style={s.chip} />
      </View>
      <Text style={s.number} accessibilityLabel={last4 ? `Account ending ${last4}` : 'No account number'}>••••  ••••  {last4 || '••••'}</Text>
      {last4 ? (
        <View style={s.cardFoot}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.cardCaption}>Holder</Text>
            <Text style={s.cardValue} numberOfLines={2}>{holder || '—'}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.cardCaption}>IFSC</Text>
            <Text style={s.cardValue}>{ifsc || '—'}</Text>
          </View>
        </View>
      ) : null}
      {more ? <Text style={s.cardMore}>{more}</Text> : null}
    </View>
  );
}

/** `done` shows a tick, `on` is the step to fill in now, `next` waits. */
export type StepState = 'done' | 'on' | 'next';

export function BankStep({ n, title, state, last, children }: { n: number; title: string; state: StepState; last?: boolean; children: React.ReactNode }) {
  return (
    <View style={s.step}>
      <View style={s.rail}>
        <View style={[s.num, state !== 'next' && s.numFilled]} accessibilityLabel={state === 'done' ? `Step ${n} complete` : `Step ${n}`}>
          {state === 'done' ? <Ionicons name="checkmark" size={15} color={colors.white} /> : <Text style={[s.numText, state === 'on' && { color: colors.white }]} maxFontSizeMultiplier={1}>{n}</Text>}
        </View>
        {last ? null : <View style={s.line}>{Array.from({ length: 40 }, (_, i) => <View key={i} style={s.dash} />)}</View>}
      </View>
      <View style={s.body}>
        <Text style={s.title} accessibilityRole="header">{title}</Text>
        {children}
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
  card: { overflow: 'hidden', borderRadius: 15, backgroundColor: colors.primary, paddingHorizontal: 14, paddingVertical: 12 },
  // A soft darker circle off the lower right corner gives the flat red some depth.
  cardShade: { position: 'absolute', right: -60, bottom: -110, width: 230, height: 230, borderRadius: 115, backgroundColor: colors.primaryDark, opacity: 0.6 },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  cardTitleRow: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  cardTitle: { flexShrink: 1, fontSize: 11.5, fontWeight: '600', color: colors.white },
  chip: { width: 30, height: 22, borderRadius: 5, backgroundColor: '#F6D58A' },
  number: { fontSize: 17, fontWeight: '700', letterSpacing: 1, color: colors.white, marginTop: 4, marginBottom: 6 },
  cardFoot: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  cardCaption: { fontSize: 9.5, lineHeight: 13, color: 'rgba(255,255,255,0.85)' },
  cardValue: { fontSize: 11.5, lineHeight: 17, fontWeight: '700', color: colors.white },
  cardMore: { fontSize: 10.5, lineHeight: 15, color: 'rgba(255,255,255,0.9)', marginTop: 6 },
  step: { flexDirection: 'row', gap: 10 },
  rail: { width: 26, alignItems: 'center' },
  num: { width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, borderColor: colors.primaryBorder, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  numFilled: { borderColor: colors.primary, backgroundColor: colors.primary },
  numText: { fontSize: 11.5, fontWeight: '700', color: colors.ink },
  // Takes whatever height the step's fields leave; the dashes that do not fit are cut off.
  line: { flexGrow: 1, flexShrink: 1, flexBasis: 0, overflow: 'hidden', gap: 4, marginVertical: 3, alignItems: 'center' },
  dash: { width: 2, height: 5, borderRadius: 1, backgroundColor: '#F2B8C1', flexShrink: 0 },
  body: { flex: 1, minWidth: 0 },
  title: { fontSize: 12.5, lineHeight: 26, fontWeight: '700', color: colors.ink, marginBottom: 4 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 9, backgroundColor: colors.warningSoft, paddingHorizontal: 11, paddingVertical: 8, marginTop: 4, marginBottom: 11 },
  noteText: { flex: 1, minWidth: 0, fontSize: 11, fontWeight: '600', color: colors.ink, lineHeight: 16 },
});
