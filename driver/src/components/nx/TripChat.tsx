// The driver's chat with the booking's customer, opened from the Chat button on the Start Trip panel. It slides up as a sheet
// over the Drive map (the map stays visible above it). Messages come live from Firestore; sending and "read" are server calls
// (services/tripChat.ts). Quick replies save typing while driving.
import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text, TextInput } from './Text';
import { NxIcon } from './Icon';
import { KeyboardAvoid } from '../KeyboardAvoid';
import { ActionError } from '../../services/callables';
import { CHAT_MAX_LENGTH, markTripChatRead, sendTripMessage, subscribeToTripMessages, type ChatMessage } from '../../services/tripChat';
import { describeError } from '../../utils/retry';
import { formatTime12 } from '../../utils/time';
import { nx } from '../../theme/nx';

const GREEN = '#0E8540';
const QUICK_REPLIES = ['I am on the way', 'I have reached the pickup', 'Please share your location', 'Running a little late', 'Please come to the main road'];

interface Props {
  visible: boolean;
  onClose: () => void;
  bookingId: string;
  customerName: string;
  /** Under the name, e.g. the booking code. */
  subtitle?: string;
  /** Small chips under the header: when the pickup is and the route, e.g. "Pickup Today 12:40 AM", "Trichy → Salem". */
  facts?: string[];
  /** The green call button in the header; leave out when the number is not open yet. */
  onCall?: () => void;
}

/** Mounted only while open, so a closed chat holds no listener and costs nothing. */
export function TripChat(props: Props) {
  return props.visible ? <ChatSheet {...props} /> : null;
}

function ChatSheet({ visible, onClose, bookingId, customerName, subtitle, facts, onCall }: Props) {
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const scroller = useRef<ScrollView>(null);

  useEffect(() => {
    if (!visible) return undefined;
    setError('');
    return subscribeToTripMessages(bookingId, setMessages, () => setError('Could not load the chat. Check your connection.'));
  }, [visible, bookingId]);

  // Opening the chat, or a new message arriving while it is open, counts as read.
  const lastFrom = messages[messages.length - 1]?.from;
  useEffect(() => {
    if (visible && lastFrom === 'customer') void markTripChatRead(bookingId).catch(() => undefined);
  }, [visible, lastFrom, messages.length, bookingId]);

  const send = async (raw: string) => {
    const body = raw.trim();
    if (!body || sending) return;
    setSending(true);
    setError('');
    try {
      await sendTripMessage(bookingId, body);
      setDraft('');
    } catch (err) {
      // The server's own words ("This trip is closed…", "Please do not type phone numbers…") are shown as they are.
      setError(err instanceof ActionError ? err.message : describeError(err, 'Could not send. Please try again.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      {/* A light veil: the map shows through above the sheet, and a tap on it closes the chat. */}
      <Pressable style={styles.veil} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close chat" />
      <KeyboardAvoid>
        <View style={styles.bottom} pointerEvents="box-none">
          <View style={styles.sheet} accessibilityViewIsModal>
            <Pressable style={styles.grabArea} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close chat" hitSlop={10}>
              <View style={styles.grab} />
            </Pressable>

            <View style={styles.header}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{(customerName || 'C').trim().charAt(0).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.title} numberOfLines={1}>{customerName || 'Customer'}</Text>
                {subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
              </View>
              {onCall ? (
                <Pressable style={styles.call} onPress={onCall} accessibilityRole="button" accessibilityLabel="Call customer">
                  <NxIcon name="phoneCall" size={17} color={nx.white} strokeWidth={2.2} />
                </Pressable>
              ) : null}
            </View>

            {facts?.length ? (
              <View style={styles.facts}>
                {facts.map((f, i) => (
                  <View key={f} style={[styles.fact, i === 0 && styles.factFirst]}>
                    <Text style={[styles.factText, i === 0 && { color: GREEN }]} numberOfLines={1}>{f}</Text>
                  </View>
                ))}
              </View>
            ) : null}

            <ScrollView ref={scroller} style={styles.list} contentContainerStyle={styles.listContent} onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: true })} keyboardShouldPersistTaps="handled">
              <Text style={styles.system}>Chat is for this trip only. Phone numbers can’t be typed here; use the Call button.</Text>
              {messages.length === 0 ? <Text style={styles.empty}>No messages yet. Say hello to your customer.</Text> : null}
              {messages.map((m) => {
                const mine = m.from === 'driver';
                return (
                  <View key={m.id} style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
                    <Text style={[styles.bubbleText, mine && { color: nx.white }]}>{m.text}</Text>
                    <Text style={[styles.time, mine && { color: 'rgba(255,255,255,0.75)' }]}>{m.at ? formatTime12(m.at) : 'Sending…'}</Text>
                  </View>
                );
              })}
            </ScrollView>

            {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}

            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.quick} contentContainerStyle={styles.quickContent} keyboardShouldPersistTaps="handled">
              {QUICK_REPLIES.map((q) => (
                <Pressable key={q} style={[styles.chip, sending && { opacity: 0.5 }]} disabled={sending} onPress={() => void send(q)} accessibilityRole="button" accessibilityLabel={`Send: ${q}`}>
                  <Text style={styles.chipText}>{q}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <View style={[styles.inputRow, { paddingBottom: Math.max(insets.bottom, 12) }]}>
              <TextInput
                value={draft}
                onChangeText={(t) => {
                  setDraft(t.slice(0, CHAT_MAX_LENGTH));
                  setError('');
                }}
                placeholder="Type a message"
                placeholderTextColor="#9BA2AC"
                style={styles.input}
                multiline
                accessibilityLabel="Message"
              />
              <Pressable style={[styles.send, (!draft.trim() || sending) && { backgroundColor: '#B4BAC4' }]} disabled={!draft.trim() || sending} onPress={() => void send(draft)} accessibilityRole="button" accessibilityLabel="Send message">
                <Ionicons name="send" size={17} color={nx.white} />
              </Pressable>
            </View>
          </View>
        </View>
      </KeyboardAvoid>
    </Modal>
  );
}

const styles = StyleSheet.create({
  veil: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(25,27,40,0.18)' },
  bottom: { flex: 1, justifyContent: 'flex-end' },
  sheet: { height: '78%', width: '100%', maxWidth: 600, alignSelf: 'center', backgroundColor: nx.white, borderTopLeftRadius: 26, borderTopRightRadius: 26, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 20, shadowOffset: { width: 0, height: -8 }, elevation: 12 },
  grabArea: { alignItems: 'center', paddingTop: 9, paddingBottom: 5 },
  grab: { width: 84, height: 5, borderRadius: 3, backgroundColor: '#D9DCE2' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 4, paddingBottom: 10 },
  avatar: { width: 40, height: 40, borderRadius: 13, backgroundColor: nx.greenSoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '800', color: GREEN },
  title: { fontSize: 15, fontWeight: '700', color: nx.ink },
  subtitle: { fontSize: 11.5, color: nx.muted, marginTop: 1 },
  call: { width: 38, height: 38, borderRadius: 13, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 14, paddingBottom: 8 },
  fact: { borderRadius: 99, backgroundColor: nx.page, paddingHorizontal: 10, paddingVertical: 4, maxWidth: '100%' },
  factFirst: { backgroundColor: nx.greenSoft },
  factText: { fontSize: 11, fontWeight: '700', color: nx.ink },
  list: { flex: 1 },
  listContent: { paddingHorizontal: 14, paddingVertical: 6, gap: 8, flexGrow: 1 },
  system: { alignSelf: 'center', textAlign: 'center', fontSize: 10.5, color: nx.muted, backgroundColor: '#E9ECF1', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 5, marginBottom: 4 },
  empty: { textAlign: 'center', fontSize: 12.5, color: nx.muted, marginTop: 18 },
  bubble: { maxWidth: '78%', borderRadius: 15, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6 },
  mine: { alignSelf: 'flex-end', backgroundColor: GREEN, borderBottomRightRadius: 5 },
  theirs: { alignSelf: 'flex-start', backgroundColor: nx.page, borderBottomLeftRadius: 5 },
  bubbleText: { fontSize: 13.5, lineHeight: 19, color: nx.ink },
  time: { fontSize: 9.5, color: nx.muted, marginTop: 3, alignSelf: 'flex-end' },
  error: { fontSize: 12, color: nx.red, textAlign: 'center', paddingHorizontal: 14, paddingVertical: 6, backgroundColor: '#FFF1F1' },
  quick: { flexGrow: 0 },
  quickContent: { paddingHorizontal: 12, paddingVertical: 8, gap: 7 },
  chip: { borderRadius: 99, borderWidth: 1.5, borderColor: '#CFE7DA', backgroundColor: nx.white, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { fontSize: 12, fontWeight: '700', color: GREEN },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 4, backgroundColor: nx.white },
  input: { flex: 1, minHeight: 42, maxHeight: 110, borderRadius: 21, backgroundColor: nx.page, paddingHorizontal: 15, paddingTop: 10, paddingBottom: 10, fontSize: 14, color: nx.ink },
  send: { width: 42, height: 42, borderRadius: 15, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center' },
});
