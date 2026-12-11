// The in-app chat with the booking's customer (server: functions/src/tripChat.ts). Messages are only READ here, live from
// Firestore; sending and "read" go through the server, which checks the driver is the booking's current driver.
import { collection, doc, limit, onSnapshot, orderBy, query, type Timestamp } from 'firebase/firestore';
import { db } from '../config/firebase';
import { callFunction } from './callables';

export interface ChatMessage {
  id: string;
  from: 'driver' | 'customer';
  text: string;
  /** null for a moment after sending, until the server's clock is back. */
  at: Date | null;
}

export const CHAT_MAX_LENGTH = 300;

export const sendTripMessage = (bookingId: string, text: string) => callFunction<unknown, { ok: boolean }>('sendTripMessage', { bookingId, text });

export const markTripChatRead = (bookingId: string) => callFunction<unknown, { ok: boolean }>('markTripChatRead', { bookingId });

/** The conversation, oldest first. `onError` fires when the chat is not open to this driver (rules) or the network is down. */
export function subscribeToTripMessages(bookingId: string, onMessages: (messages: ChatMessage[]) => void, onError?: () => void) {
  return onSnapshot(
    query(collection(db, 'trip_chats', bookingId, 'messages'), orderBy('at', 'asc'), limit(300)),
    (snap) =>
      onMessages(
        snap.docs.map((d) => {
          const data = d.data();
          return { id: d.id, from: data.from === 'driver' ? 'driver' : 'customer', text: String(data.text ?? ''), at: (data.at as Timestamp | null)?.toDate?.() ?? null } satisfies ChatMessage;
        }),
      ),
    () => onError?.(),
  );
}

/** How many messages from the customer are waiting (for the badge on the Chat button). */
export function subscribeToChatUnread(bookingId: string, onUnread: (count: number) => void) {
  return onSnapshot(
    doc(db, 'trip_chats', bookingId),
    (snap) => onUnread(Number(snap.data()?.unreadDriver ?? 0) || 0),
    () => onUnread(0),
  );
}
