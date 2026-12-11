import React, { useState } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from './kit/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { PartnerPenalty } from '../types/notifications';
import { acknowledgePenalty, disputePenalty } from '../services/partnerNotifications';
import { ActionError } from '../services/callables';
import { reasonLines } from '../utils/penaltyText';
import { Notice } from './ui';
import { Btn } from './kit/core';
import { dayText, dayTime, rupees } from './kit/format';
import { Checkbox } from './Checkbox';
import { colors, fontFamily } from '../theme';

export const ACK_TEXT = 'I have read and understood the penalty information.';

/**
 * Shown for a penalty the driver has not yet acknowledged. It cannot be closed
 * until they tick the box and acknowledge (or raise a dispute). The tick records
 * that the penalty was read — it is not an admission, and it can still be disputed.
 */
export function PenaltyAckModal({ penalty, onDone }: { penalty: PartnerPenalty; onDone: (message: string) => void }) {
  const [checked, setChecked] = useState(false);
  const [disputing, setDisputing] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reason = reasonLines(penalty);
  const incident = penalty.incidentDate ? new Date(`${penalty.incidentDate}T00:00:00+05:30`) : null;

  const run = async (fn: () => Promise<unknown>, success: string) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      onDone(success);
    } catch (err) {
      setError(err instanceof ActionError ? err.message : 'That did not go through. Please try again.');
      setBusy(false);
    }
  };

  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible transparent animationType="fade" onRequestClose={() => undefined}>
      <SafeAreaView style={styles.backdrop}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            <View style={styles.header}>
              <View style={styles.icon}>
                <Ionicons name="warning-outline" size={17} color={colors.primary} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.title} accessibilityRole="header">{penalty.category}</Text>
                <Text style={styles.sub}><Text style={styles.state}>New penalty</Text>{` · ${penalty.bookingCode || 'General notice'}`}</Text>
              </View>
            </View>
            <View style={[styles.block, styles.payRow]}>
              <Text style={styles.payTitle}>Total penalty</Text>
              <Text style={styles.pay} numberOfLines={1}>{rupees(penalty.amount)}</Text>
            </View>
            <View style={styles.block}>
              <Text style={styles.reason}>{reason.text}</Text>
              {reason.note ? <Text style={styles.small}>{reason.note}</Text> : null}
            </View>
            <View style={[styles.block, styles.facts]}>
              <Fact label="Notice issued" value={dayTime(penalty.issuedAt)} />
              {incident ? <Fact label="Incident date" value={Number.isNaN(incident.getTime()) ? penalty.incidentDate : dayText(incident)} /> : null}
            </View>

            <View style={styles.block}>
              {!disputing ? (
                <>
                  <Checkbox small checked={checked} onChange={setChecked} label={ACK_TEXT} />
                  <Text style={[styles.small, styles.indent]}>This only confirms you have read it. You can still dispute it.</Text>
                </>
              ) : (
                <>
                  <Text style={styles.payTitle}>Why do you dispute this penalty?</Text>
                  <TextInput
                    value={note}
                    onChangeText={setNote}
                    multiline
                    maxLength={500}
                    placeholder="Explain what happened (at least 10 characters)"
                    placeholderTextColor={colors.faint}
                    style={styles.input}
                    accessibilityLabel="Dispute reason"
                  />
                </>
              )}
              <Notice message={error} />
              {!disputing ? (
                <View style={styles.actions}>
                  <Btn kind="secondary" title="Dispute" label="I want to dispute this" disabled={busy} onPress={() => setDisputing(true)} style={styles.action} />
                  <Btn
                    title={busy ? 'Saving…' : 'Acknowledge'}
                    busy={busy}
                    disabled={!checked}
                    onPress={() => void run(() => acknowledgePenalty(penalty.id), 'Penalty acknowledged.')}
                    style={styles.action}
                  />
                </View>
              ) : (
                <View style={styles.actions}>
                  <Btn
                    kind="secondary"
                    title="Back"
                    disabled={busy}
                    onPress={() => {
                      setDisputing(false);
                      setError('');
                    }}
                    style={styles.action}
                  />
                  <Btn
                    title={busy ? 'Sending…' : 'Send dispute'}
                    busy={busy}
                    disabled={note.trim().length < 10}
                    onPress={() => void run(() => disputePenalty(penalty.id, note.trim()), 'Your dispute was sent to NESAM.')}
                    style={styles.action}
                  />
                </View>
              )}
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  scroll: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  card: { width: '100%', maxWidth: 380, backgroundColor: colors.white, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 14 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  title: { fontFamily, fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.ink },
  sub: { fontFamily, fontSize: 11.5, lineHeight: 17, color: colors.muted },
  state: { fontFamily, fontSize: 11.5, lineHeight: 17, fontWeight: '600', color: colors.primary },
  block: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  payRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  payTitle: { flexShrink: 1, fontFamily, fontSize: 13.5, lineHeight: 20, fontWeight: '700', color: colors.primary },
  pay: { flexShrink: 0, fontFamily, fontSize: 22, lineHeight: 29, fontWeight: '700', letterSpacing: -0.5, color: colors.ink },
  reason: { fontFamily, fontSize: 13, lineHeight: 19, fontWeight: '500', color: colors.ink },
  small: { marginTop: 4, fontFamily, fontSize: 11.5, lineHeight: 17, color: colors.muted },
  indent: { marginLeft: 30 },
  facts: { flexDirection: 'row' },
  fact: { flex: 1, paddingRight: 8 },
  factLabel: { fontFamily, fontSize: 11, lineHeight: 16, color: colors.muted },
  factValue: { fontFamily, fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: colors.ink },
  input: { fontFamily, fontSize: 13, lineHeight: 19, borderWidth: 1, borderColor: '#E3E6EB', borderRadius: 10, padding: 10, minHeight: 84, textAlignVertical: 'top', color: colors.ink, marginTop: 8 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  action: { flex: 1 },
});
