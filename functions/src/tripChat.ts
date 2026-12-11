// In-app chat between a booking's customer and its CURRENT assigned driver.
//
//   • trip_chats/{bookingId}            – who is talking, the last message and each side's unread count.
//   • trip_chats/{bookingId}/messages/* – the messages. Clients only READ them (firestore.rules); every message is written
//                                         here, so nobody can post into a booking that is not theirs.
//   • Only the booking's customer and its assigned driver. Vendors and other drivers are always refused; a driver who is
//     reassigned loses the chat at once (the rules look at the booking, not at this document).
//   • Open from the same moment the customer's number unlocks (settings/operations phoneRevealHours before pickup) until the
//     trip is closed. Phone numbers cannot be typed into it, so the chat never leaks the number the app keeps hidden.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { partnerRulesOf } from './domain/partnerRules';
import { pickupInstant } from './domain/time';
import { notify } from './notify';
import { text } from './shared';

export const CHAT_OPEN_STATUSES = ['Assigned', 'Ongoing', 'Confirmed'];
export const CHAT_MAX_LENGTH = 300;
export const CHAT_MAX_MESSAGES = 300;
/** Two messages from the same booking closer than this are a double tap or a script. */
const MIN_GAP_MS = 700;
/** Eight or more digits in a row (spaces, dots, dashes and brackets allowed between them) look like a phone number. */
const PHONE_LIKE = /(?:\d[\s.\-()]*){8,}/;

type Side = 'driver' | 'customer';

const bookingIdOf = (data: unknown): string => {
  const raw = (data as { bookingId?: unknown } | null)?.bookingId;
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(raw) ? raw : '';
};

/** Which side of the booking this person is. Anyone else (a vendor, another driver, staff) is refused. */
function sideOf(uid: string, b: FirebaseFirestore.DocumentData): Side | null {
  if (b.assignedDriverId === uid) return 'driver';
  if (b.customerId === uid) return 'customer';
  return null;
}

export const sendTripMessage = onCall({ timeoutSeconds: 30 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const bookingId = bookingIdOf(request.data);
  if (!bookingId) throw new HttpsError('invalid-argument', 'Invalid booking.');
  const body = text((request.data as { text?: unknown })?.text, CHAT_MAX_LENGTH + 1).replace(/\s+/g, ' ').trim();
  if (!body) throw new HttpsError('invalid-argument', 'Type a message first.');
  if (body.length > CHAT_MAX_LENGTH) throw new HttpsError('invalid-argument', `A message can be up to ${CHAT_MAX_LENGTH} characters.`);
  if (PHONE_LIKE.test(body)) throw new HttpsError('invalid-argument', 'Please do not type phone numbers here. Use the Call button.', { code: 'chat-phone-number' });

  const bookingRef = db.doc(`bookings/${bookingId}`);
  const snap = await bookingRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
  const b = snap.data()!;
  const side = sideOf(uid, b);
  if (!side) throw new HttpsError('permission-denied', 'You are not part of this trip.', { code: 'chat-not-allowed' });
  if (!CHAT_OPEN_STATUSES.includes(String(b.status))) throw new HttpsError('failed-precondition', 'This trip is closed, so the chat is closed.', { code: 'chat-closed' });

  const at = pickupInstant(b);
  const revealHours = partnerRulesOf((await db.doc('settings/operations').get()).data()).phoneRevealHours;
  const revealMs = revealHours * 3600000;
  if (at && at.getTime() - Date.now() > revealMs) {
    throw new HttpsError('failed-precondition', `Chat opens ${revealHours} ${revealHours === 1 ? 'hour' : 'hours'} before pickup.`, { code: 'chat-before-window' });
  }

  const other: Side = side === 'driver' ? 'customer' : 'driver';
  const chatRef = db.doc(`trip_chats/${bookingId}`);
  const unreadKey = (s: Side) => (s === 'driver' ? 'unreadDriver' : 'unreadCustomer');
  let firstUnread = false;
  await db.runTransaction(async (tx) => {
    const chat = (await tx.get(chatRef)).data();
    const last = (chat?.lastAt as Timestamp | undefined)?.toMillis?.() ?? 0;
    if (Date.now() - last < MIN_GAP_MS) throw new HttpsError('resource-exhausted', 'Please wait a moment before sending again.');
    if (((chat?.count as number | undefined) ?? 0) >= CHAT_MAX_MESSAGES) throw new HttpsError('resource-exhausted', 'This chat is full. Please call instead.');
    firstUnread = ((chat?.[unreadKey(other)] as number | undefined) ?? 0) === 0;
    tx.set(chatRef.collection('messages').doc(), { bookingId, from: side, senderId: uid, text: body, at: FieldValue.serverTimestamp() });
    tx.set(
      chatRef,
      {
        bookingId,
        customerId: text(b.customerId, 128),
        driverId: text(b.assignedDriverId, 128),
        lastAt: FieldValue.serverTimestamp(),
        lastFrom: side,
        lastText: body.slice(0, 80),
        count: FieldValue.increment(1),
        [unreadKey(other)]: FieldValue.increment(1),
        [unreadKey(side)]: 0,
      },
      { merge: true },
    );
  });

  // A quiet reminder only for the first unread message, so a burst of messages is one notification.
  if (firstUnread) {
    const toId = other === 'driver' ? text(b.assignedDriverId, 128) : text(b.customerId, 128);
    if (toId) {
      await notify({
        recipientType: other,
        recipientId: toId,
        category: 'trips',
        title: side === 'driver' ? 'Message from your driver' : 'Message from your customer',
        message: body.slice(0, 80),
        bookingId,
        bookingCode: text(b.bookingId, 40),
        push: true,
        brand: text(b.brand, 40),
      }).catch(() => null);
    }
  }
  return { ok: true };
});

/** The caller has opened the chat: their unread count goes back to zero. */
export const markTripChatRead = onCall({ timeoutSeconds: 15 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const bookingId = bookingIdOf(request.data);
  if (!bookingId) throw new HttpsError('invalid-argument', 'Invalid booking.');
  const snap = await db.doc(`bookings/${bookingId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
  const side = sideOf(uid, snap.data()!);
  if (!side) throw new HttpsError('permission-denied', 'You are not part of this trip.', { code: 'chat-not-allowed' });
  const chatRef = db.doc(`trip_chats/${bookingId}`);
  if ((await chatRef.get()).exists) await chatRef.update({ [side === 'driver' ? 'unreadDriver' : 'unreadCustomer']: 0 });
  return { ok: true };
});
