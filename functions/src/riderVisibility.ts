// Online drivers on a rider's map. While a driver is online the driver app sends their position here; the record is kept in
// driver_presence/{uid}, which no client can read or write (firestore.rules deny it by default). nearbyLocalDrivers
// (localShifts.ts) reads it and gives riders only a rounded position and the kind of vehicle.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { tripSubStatusOf } from './domain/bookingFlow';
import { vehicleClassOf } from './domain/eligibility';
import { approved, inIndia, text } from './shared';

const PRESENCE = 'driver_presence';
/** Duty statuses of a driver who is on the app. "On Trip" is also what the app records for one who only has a booking ahead. */
const ON_DUTY = ['Online', 'On Trip'];
const OUT_OF_SERVICE = ['Inactive', 'Maintenance', 'Accident Hold'];

export type RiderKind = 'bike' | 'auto' | 'cab';
export const riderKindOf = (vehicleClass: unknown): RiderKind => (vehicleClass === 'bike' ? 'bike' : vehicleClass === 'auto' ? 'auto' : 'cab');

const accountActive = (d: DocumentData) => approved(d.status) && d.fleetStatus !== 'Suspended' && (!d.accountStatus || d.accountStatus === 'Active');

/** The kind of vehicle this driver is shown with, or why they cannot be shown. */
async function vehicleOf(driverId: string, d: DocumentData): Promise<{ kind: RiderKind } | { problem: string }> {
  const vendorId = text(d.vendorId);
  const paired = text(d.assignedVehicleId);
  if (paired) {
    const v = (await db.doc(`vehicles/${paired}`).get()).data();
    if (!v || text(v.vendorId) !== vendorId || (v.assignedDriverId && v.assignedDriverId !== driverId)) return { problem: 'Your paired vehicle could not be confirmed. Check the vehicle on your profile.' };
    if (v.docStatus !== 'Approved') return { problem: 'Your vehicle is not approved yet.' };
    if (OUT_OF_SERVICE.includes(v.status)) return { problem: 'Your vehicle is not in service.' };
    return { kind: riderKindOf(vehicleClassOf(v)) };
  }
  if (vendorId) return { problem: 'Ask your fleet partner to pair a vehicle with you.' };
  // An owner-driver without a fleet record drives the vehicle on their approved profile.
  if (!text(d.vehicleNumber)) return { problem: 'Add your vehicle in your profile.' };
  return { kind: riderKindOf(vehicleClassOf({ category: d.vehicleType })) };
}

/** The online driver app's position, sent about once a minute. Says whether riders can see the driver, and if not, why. */
export const driverPresencePing = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const d = (await db.doc(`drivers/${uid}`).get()).data();
  if (!d) throw new HttpsError('permission-denied', 'Only a driver can share a driver position.');
  const ref = db.doc(`${PRESENCE}/${uid}`);
  const hidden = async (reason: string) => {
    await ref.delete();
    return { ok: true, visible: false, reason };
  };
  if (!accountActive(d)) return hidden('Your driver account is not active.');
  if (!ON_DUTY.includes(d.presenceStatus)) return hidden('Go online to appear on riders’ maps.');
  const at = (request.data?.location ?? {}) as { lat?: unknown; lng?: unknown };
  if (!inIndia(at.lat, at.lng)) return { ok: true, visible: false, reason: 'Your location could not be read.' };
  const vehicle = await vehicleOf(uid, d);
  if ('problem' in vehicle) return hidden(vehicle.problem);
  await ref.set({ lat: at.lat as number, lng: at.lng as number, kind: vehicle.kind, at: Timestamp.now() });
  return { ok: true, visible: true, reason: '' };
});

export interface OnlineDriver {
  driverId: string;
  lat: number;
  lng: number;
  kind: RiderKind;
  seenMs: number;
  /** Driving a booking now: not offered to another rider. */
  busy: boolean;
}

/** Drivers who are online now with a position no older than `freshMs`. A driver who has gone offline or been held is left out. */
export async function onlineDrivers(now: number, freshMs: number): Promise<OnlineDriver[]> {
  const seen = await db.collection(PRESENCE).where('at', '>=', Timestamp.fromMillis(now - freshMs)).limit(500).get();
  if (seen.empty) return [];
  const drivers = await db.getAll(...seen.docs.map((p) => db.doc(`drivers/${p.id}`)));
  const active = new Set(drivers.filter((s) => { const d = s.data(); return !!d && accountActive(d) && ON_DUTY.includes(d.presenceStatus); }).map((s) => s.id));
  const ids = [...active];
  const busy = new Set<string>();
  for (let i = 0; i < ids.length; i += 10) {
    const held = await db.collection('bookings').where('assignedDriverId', 'in', ids.slice(i, i + 10)).where('status', 'in', ['Assigned', 'Ongoing']).get();
    for (const b of held.docs) {
      const x = b.data();
      if (x.status === 'Ongoing' || tripSubStatusOf(x) !== 'Not Started') busy.add(String(x.assignedDriverId));
    }
  }
  return seen.docs.filter((p) => active.has(p.id)).map((p) => {
    const x = p.data();
    return { driverId: p.id, lat: Number(x.lat), lng: Number(x.lng), kind: riderKindOf(x.kind), seenMs: (x.at as Timestamp).toMillis(), busy: busy.has(p.id) };
  });
}
