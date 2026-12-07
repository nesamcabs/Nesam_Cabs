// partnerLedgerReport: the full ledger statement (domain/ledgerReport.ts).
//   • A Nesam driver or partner gets their own, only while the office has switched it on for their app
//     (admin Updates → Ledger in Apps, settings/updates.ledgerAccess). `file: true` also returns a link to a CSV copy.
//   • The office (finance access) gets any partner's, with the customer fare, whatever the switch says.
import { randomUUID } from 'crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { db } from './admin';
import { ReportEntry, ReportTrip, ledgerCsv, ledgerReportOf } from './domain/ledgerReport';
import { isoDateIST, pickupInstant } from './domain/time';
import { approved, requirePermission, text } from './shared';

type PartyType = 'driver' | 'vendor';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ROWS = 3000;
const amountOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const place = (v: unknown): string => text(v, 200).split(',')[0]!.trim();

function tripOf(b: DocumentData, withFare: boolean): ReportTrip {
  const at = pickupInstant(b);
  const from = place(b.pickup || b.pickupAddress), to = place(b.drop || b.dropAddress);
  return {
    tripDate: at ? isoDateIST(at) : text(b.date, 20), tripType: text(b.tripType, 40), customer: text(b.customer || b.customerName, 80),
    route: from && to ? `${from} → ${to}` : from || to, driver: text(b.assignedDriverName || b.driver, 80), vehicle: text(b.assignedVehicleNumber, 20),
    fare: withFare ? amountOf(b.fare) : 0,
  };
}

export const partnerLedgerReport = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const input = request.data ?? {};
  const from = text(input.from, 10), to = text(input.to, 10);
  if ((from && !DAY.test(from)) || (to && !DAY.test(to)) || (from && to && from > to)) throw new HttpsError('invalid-argument', 'Choose a valid period.');

  let role: PartyType;
  let partnerId: string;
  const office = input.partnerId !== undefined;
  if (office) {
    await requirePermission(request.auth, 'finance');
    partnerId = text(input.partnerId, 128);
    if (!['driver', 'vendor'].includes(input.role) || !/^[A-Za-z0-9_-]{1,128}$/.test(partnerId)) throw new HttpsError('invalid-argument', 'Choose a partner.');
    role = input.role;
  } else {
    const vendor = (await db.doc(`vendors/${uid}`).get()).data();
    const driver = vendor ? undefined : (await db.doc(`drivers/${uid}`).get()).data();
    const mine = vendor ?? driver;
    if (!mine || !approved(mine.status)) throw new HttpsError('permission-denied', 'Your partner account is not active.');
    if (driver?.vendorId) throw new HttpsError('permission-denied', 'Your fleet partner keeps the ledger for your trips.');
    role = vendor ? 'vendor' : 'driver';
    partnerId = uid;
    const access = (await db.doc('settings/updates').get()).data()?.ledgerAccess;
    if (access?.[role] !== true) throw new HttpsError('failed-precondition', 'NESAM has not opened the ledger download yet.', { code: 'ledger-off' });
  }

  const profile = (await db.doc(`${role}s/${partnerId}`).get()).data();
  if (!profile) throw new HttpsError('not-found', 'Partner not found.');
  const name = text(profile.companyName || profile.name, 120);

  const [snap, payoutSnap] = await Promise.all([
    db.collection('wallet_ledger').where('walletId', '==', `${role}_${partnerId}`).get(),
    db.collection('payout_requests').where(`${role}Id`, '==', partnerId).get(),
  ]);
  const tdsByPayout = new Map(payoutSnap.docs.map((d) => [d.id, amountOf(d.data().tdsAmount)]));
  const entries: ReportEntry[] = snap.docs.flatMap((d) => {
    const e = d.data();
    if (e.schema !== 2) return [];
    return [{
      id: d.id, type: text(e.type, 40), direction: e.direction === 'debit' ? 'debit' as const : 'credit' as const, status: text(e.status, 20),
      amount: amountOf(e.netAmount), at: e.createdAt instanceof Timestamp ? e.createdAt.toDate() : new Date(0),
      bookingId: text(e.bookingId, 128), bookingCode: text(e.bookingCode, 40), note: e.type === 'office_adjustment' ? text(e.note || e.reason, 200) : '',
      tds: e.type === 'payout' ? tdsByPayout.get(text(e.payoutRequestId, 128)) ?? 0 : 0,
    }];
  });

  const trips = new Map<string, ReportTrip>();
  // Trip details are read only for the lines that are shown.
  const wanted = [...new Set(ledgerReportOf(entries, trips, from, to).rows.map((r) => r.bookingId).filter((id) => /^[A-Za-z0-9_-]{1,128}$/.test(id)))].slice(0, MAX_ROWS);
  for (let i = 0; i < wanted.length; i += 300) {
    const docs = await db.getAll(...wanted.slice(i, i + 300).map((id) => db.doc(`bookings/${id}`)));
    for (const d of docs) if (d.exists) trips.set(d.id, tripOf(d.data()!, office));
  }
  const report = ledgerReportOf(entries, trips, from, to);
  if (report.rows.length > MAX_ROWS) throw new HttpsError('failed-precondition', 'That period is too long for one statement. Choose a shorter one.');

  if (input.file !== true || office) return { name, ...report };

  // A fresh link each time: the file is replaced and the earlier link stops working.
  const bucket = getStorage().bucket();
  const path = `ledger_exports/${role}_${partnerId}/ledger.csv`;
  const token = randomUUID();
  const fileName = `NESAM-ledger-${from || 'all'}-to-${to || isoDateIST(new Date())}.csv`;
  await bucket.file(path).save(ledgerCsv(name, report), {
    resumable: false,
    metadata: { contentType: 'text/csv; charset=utf-8', contentDisposition: `attachment; filename="${fileName}"`, cacheControl: 'private, max-age=0', metadata: { firebaseStorageDownloadTokens: token } },
  });
  const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST ? `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}` : 'https://firebasestorage.googleapis.com';
  const url = `${host}/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
  return { name, ...report, url, fileName };
});
