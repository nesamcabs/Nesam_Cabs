// Customer ID: NSM-<6 digits>, a running number (NSM-100001, NSM-100002 ...) in the order customers join, like the Booking ID.
//
//   • assignCustomerCode  – runs when any customer record is created (customer web / app sign-up, admin Add customer, a phone
//     booking's caller) and gives it the next number. The counter moves inside a transaction, so two customers never share one
//     and a number is never reused.
//   • backfillCustomerCodes – Master only: numbers the customers that already exist and have none, oldest first. Safe to run
//     again: a customer that has a number keeps it.
// Until a customer has a number the admin falls back to the older NSM-CU-XXXXXX look (customerCodeOf).
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp, type Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { requireAdmin } from './shared';

const COUNTER = 'counters/customers';
const FIRST = 100000; // the counter's starting value: the first customer is NSM-100001
const CHUNK = 200;

export const CUSTOMER_CODE = /^NSM-\d{6}$/;
export const formatCustomerCode = (n: number): string => `NSM-${String(n).padStart(6, '0')}`;
export const hasCustomerCode = (v: unknown): boolean => typeof v === 'string' && CUSTOMER_CODE.test(v);

/** Next number for a customer record (must run before the transaction's first write). Returns the code it set, or '' when nothing was needed. */
function give(tx: Transaction, ref: FirebaseFirestore.DocumentReference, counterSnap: FirebaseFirestore.DocumentSnapshot, used: { n: number }, current: Record<string, unknown> | undefined): string {
  if (!current || hasCustomerCode(current.customerCode)) return '';
  const last = typeof counterSnap.data()?.last === 'number' ? (counterSnap.data()!.last as number) : FIRST;
  used.n += 1;
  const code = formatCustomerCode(last + used.n);
  tx.update(ref, { customerCode: code });
  return code;
}

export async function assignCustomerCode(customerId: string): Promise<string> {
  const ref = db.doc(`customers/${customerId}`);
  const counter = db.doc(COUNTER);
  return db.runTransaction(async (tx) => {
    const [snap, counterSnap] = await Promise.all([tx.get(ref), tx.get(counter)]);
    const used = { n: 0 };
    const code = give(tx, ref, counterSnap, used, snap.exists ? snap.data() : undefined);
    if (code) tx.set(counter, { last: Number(code.slice(4)), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return code;
  });
}

export const onCustomerCreated = onDocumentCreated('customers/{customerId}', async (event) => {
  await assignCustomerCode(event.params.customerId);
});

const createdMs = (v: unknown): number => (v instanceof Timestamp ? v.toMillis() : typeof v === 'number' ? v : Number.MAX_SAFE_INTEGER);

export const backfillCustomerCodes = onCall({ timeoutSeconds: 540, memory: '512MiB' }, async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper) throw new HttpsError('permission-denied', 'Only the Master Admin can number the existing customers.');
  const all = await db.collection('customers').get();
  const todo = all.docs.filter((d) => !hasCustomerCode(d.data().customerCode)).sort((a, b) => createdMs(a.data().createdAt) - createdMs(b.data().createdAt));
  let numbered = 0;
  for (let i = 0; i < todo.length; i += CHUNK) {
    const part = todo.slice(i, i + CHUNK);
    numbered += await db.runTransaction(async (tx) => {
      const counter = db.doc(COUNTER);
      const [counterSnap, ...snaps] = await Promise.all([tx.get(counter), ...part.map((d) => tx.get(d.ref))]);
      const used = { n: 0 };
      let done = 0;
      for (const s of snaps) if (give(tx, s.ref, counterSnap, used, s.exists ? s.data() : undefined)) done += 1;
      if (done) tx.set(counter, { last: (typeof counterSnap.data()?.last === 'number' ? (counterSnap.data()!.last as number) : FIRST) + used.n, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return done;
    });
  }
  return { numbered, total: all.size };
});
