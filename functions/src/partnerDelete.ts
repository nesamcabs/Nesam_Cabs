// "Delete ID" for a Nesam Driver or Fleet Driver. Master only.
//   • Refused while a duty, money, a penalty or a paired vehicle is still open.
//   • The ID is first closed in one transaction (no new duty can reach it), then the sign-in is removed.
//   • An ID with no history is erased and its licence number is free again. One with history stays as "Closed":
//     bookings, invoices and accounts keep pointing at it, and its licence stays locked to it.
// Running it again on the same ID finishes whatever a failed run left.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp, type DocumentData, type Transaction } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import { db } from './admin';
import { auditInTx } from './audit';
import { walletTotals } from './domain/finance';
import { penaltyStatusOf } from './domain/bookingFlow';
import { OPEN_SHIFT_STATUSES } from './domain/localShift';
import { DeleteFacts, FINISHED_BOOKING, OPEN_PENALTY, deleteBlockers, deleteModeOf } from './domain/partnerDelete';
import { CLAIMS, OWNERS } from './identityClaims';
import { walletId } from './ledger';
import { docId } from './marketplace';
import { requireAdmin, text } from './shared';

async function factsOf(tx: Transaction, id: string, d: DocumentData): Promise<DeleteFacts> {
  const where = (collection: string, field: string, value: string) => tx.get(db.collection(collection).where(field, '==', value));
  const [bookings, shifts, ledger, penalties, payouts, ratings, paired, own] = await Promise.all([
    where('bookings', 'assignedDriverId', id), where('local_shifts', 'driverId', id), where('wallet_ledger', 'walletId', walletId('driver', id)),
    where('penalties', 'driverId', id), where('payout_requests', 'driverId', id), where('driverRatings', 'driverId', id),
    where('vehicles', 'assignedDriverId', id),
    text(d.assignedVehicleId, 128) ? tx.get(db.doc(`vehicles/${text(d.assignedVehicleId, 128)}`)) : Promise.resolve(null),
  ]);
  const vehicles = new Map<string, string>();
  // A Nesam Driver's own cab counts even if only the driver record names it. A fleet driver's stale link to a fleet
  // vehicle does not: the office would have no way to clear it.
  const ownCab = !text(d.vendorId, 128) && own?.exists && !text(own.data()!.assignedDriverId, 128) ? [own] : [];
  for (const v of [...paired.docs, ...ownCab]) vehicles.set(v.id, text(v.data()!.vehicleNumber, 20) || text(v.data()!.number, 20) || v.id);
  const wallet = walletTotals(ledger.docs.map((x) => x.data()));
  return {
    liveBookings: bookings.docs.filter((b) => !FINISHED_BOOKING.includes(String(b.data().status))).map((b) => text(b.data().bookingId, 40) || b.id),
    openShifts: shifts.docs.filter((s) => (OPEN_SHIFT_STATUSES as readonly string[]).includes(String(s.data().status))).length,
    wallet: { available: wallet.available, pending: wallet.pending, reserved: wallet.reserved },
    openPenalties: penalties.docs.filter((p) => OPEN_PENALTY.includes(penaltyStatusOf(p.data().status))).length,
    vehicles: [...vehicles.values()],
    history: bookings.size + shifts.size + ledger.size + penalties.size + payouts.size + ratings.size,
  };
}

/** Lets go of the numbers claimed by this owner (a driver, or the invitation of its mobile number). */
async function releaseClaims(ownerType: 'driver' | 'invite', ownerId: string): Promise<void> {
  const held = await db.collection(CLAIMS).where('ownerId', '==', ownerId).get();
  for (const claim of held.docs) {
    if (claim.data().ownerType !== ownerType || claim.data().state === 'released') continue;
    await claim.ref.set({ state: 'released', reservedUntil: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await claim.ref.collection('events').add({ action: 'released', ownerType, ownerId, at: FieldValue.serverTimestamp() });
  }
}

export const officeDeleteDriver = onCall({ timeoutSeconds: 120 }, async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper) throw new HttpsError('permission-denied', 'Only the Master account can delete a Driver ID.');
  const driverId = docId(request.data?.driverId, 'driver');
  // A dry run only says what would happen: the dialog shows it before the Master confirms.
  const dryRun = request.data?.dryRun === true;
  const reason = text(request.data?.reason, 300);
  if (!dryRun && reason.length < 5) throw new HttpsError('invalid-argument', 'Give the reason (at least 5 characters).');
  const ref = db.doc(`drivers/${driverId}`);

  const found = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Driver not found. It may already have been deleted.');
    const d = snap.data()!;
    const facts = await factsOf(tx, driverId, d);
    const blockers = deleteBlockers(facts);
    const mode = deleteModeOf(facts);
    // The same sign-in may also be a customer, partner or staff account: then only the driver side goes.
    const others = await Promise.all(['customers', 'vendors', 'admins'].map((c) => tx.get(db.doc(`${c}/${driverId}`))));
    const keepsLogin = others.some((o) => o.exists);
    const phone = text(d.phoneE164, 20);
    const name = text(d.name, 80);
    if (dryRun) return { blockers, mode, keepsLogin, phone, name };
    if (blockers.length) throw new HttpsError('failed-precondition', blockers.join(' '));
    tx.update(ref, {
      accountStatus: 'Closed', status: 'Suspended', fleetStatus: 'Suspended', presenceStatus: 'Offline', holdUntil: null,
      deletedAt: FieldValue.serverTimestamp(), deletedBy: admin.uid, deletedByName: admin.name, deleteReason: reason,
      statusHistory: FieldValue.arrayUnion({ action: 'ID deleted', from: text(d.accountStatus, 40) || 'Active', to: 'Closed', reason, byName: admin.name, at: Timestamp.now() }),
      updatedAt: FieldValue.serverTimestamp(),
    });
    auditInTx(tx, {
      action: 'driver_id_deleted', entity: 'driver', entityId: driverId, performedBy: admin.uid, performedByName: admin.name, role: 'admin',
      previous: { name, phoneLastFour: phone.slice(-4), vendorId: text(d.vendorId, 128) }, next: { mode, loginRemoved: !keepsLogin }, reason,
    });
    return { blockers, mode, keepsLogin, phone, name };
  });

  const { blockers, mode, keepsLogin, phone } = found;
  if (dryRun) return { blockers, mode, keepsLogin };

  if (!keepsLogin) {
    try { await getAuth().deleteUser(driverId); } catch (e) {
      if ((e as { code?: string }).code !== 'auth/user-not-found') throw e;
    }
    const tokens = await db.collection('device_tokens').where('ownerId', '==', driverId).get();
    await Promise.all(tokens.docs.map((t) => t.ref.delete()));
  }
  // An invitation left for the number would let it straight back in.
  if (phone) {
    await releaseClaims('invite', phone);
    await Promise.all([db.doc(`driver_invites/${phone}`).delete(), db.doc(`driver_invite_private/${phone}`).delete()]);
  }

  let filesLeft = false;
  if (mode === 'erase') {
    await releaseClaims('driver', driverId);
    // Identity papers only: a vehicle record may still point at files uploaded under this driver.
    try { await getStorage().bucket().deleteFiles({ prefix: `drivers/${driverId}/kyc/` }); } catch (e) {
      console.warn('driver delete: papers not removed', driverId, e);
      filesLeft = true;
    }
    await Promise.all([OWNERS, 'driver_private', 'driver_presence', 'driver_selfies'].map((c) => db.doc(`${c}/${driverId}`).delete()));
    await db.doc(`wallets/${walletId('driver', driverId)}`).delete();
    await db.doc(`login_devices/driver_${driverId}`).delete();
    // Last, so that a run that fails above can be repeated.
    await db.recursiveDelete(ref);
  }
  return { blockers: [] as string[], mode, keepsLogin, filesLeft };
});
