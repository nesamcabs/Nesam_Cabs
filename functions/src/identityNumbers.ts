// The numbers on a sign-up, before and while it is filled in: licence, registration, Aadhaar and PAN.
//   checkIdentityNumbers  asked as a form is filled — says only which of the numbers sent are already held by someone else.
//   holdIdentityNumbers   a fleet partner's application (and a driver saving their ID again) takes the claims, in one
//                         transaction: two people at once cannot both win.
//   releaseIdentityNumber the Master frees a number held in error. Nothing else is changed or deleted.
// The answers never say who holds a number. The claims themselves: identityClaims.ts.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, type DocumentData } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { requirePermission, text } from './shared';
import { rateLimited } from './http/util';
import { CLAIMS, IdentityInvalid, IdentityTaken, identitySecret, planIdentity, type Drop, type Owner, type Want } from './identityClaims';
import { claimId, isIdentity, normalizeIdentity, type IdentityKind, type IdentitySide } from './domain/identityKeys';

const OPTS = { timeoutSeconds: 60 } as const;
const MOST_PLATES = 20;
const KINDS: IdentityKind[] = ['licence', 'plate', 'aadhaar', 'pan'];

const bad = (message: string) => new HttpsError('invalid-argument', message);
const refused = (message: string, code: string) => new HttpsError('failed-precondition', message, { code });
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const sideOf = (v: unknown): IdentitySide => {
  if (v !== 'driver' && v !== 'vendor') throw bad('Say whose numbers these are.');
  return v;
};
function secretOrRefuse(): string {
  try { return identitySecret(); } catch {
    throw refused('Registration is not configured on the server yet (IDENTITY_HMAC_KEY). Call the NESAM office.', 'identity-not-configured');
  }
}

export const checkIdentityNumbers = onCall(OPTS, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  // A form asks a few times; anything more is someone trying numbers.
  if (rateLimited(`numbers:${uid}`, 40, 60_000)) throw new HttpsError('resource-exhausted', 'Too many checks. Please wait a minute.');
  const secret = secretOrRefuse();
  const side = sideOf(request.data?.side);
  const phone = String(request.auth?.token?.phone_number ?? '');
  const owner: Owner = { type: side === 'vendor' ? 'vendor' : 'driver', id: uid };
  // What the caller's own invitation or application already holds is not "someone else's".
  const inherit: Owner[] = phone ? [{ type: 'invite', id: phone }] : [];
  const sent = bag(request.data);
  // Nor is a vehicle already in the caller's own fleet, or the cab an owner-driver is paired with.
  const ownCars: string[] = [];
  if (sent.plate) {
    if (side === 'vendor') ownCars.push(...(await db.collection('vehicles').where('vendorId', '==', uid).limit(500).get()).docs.map((d) => d.id));
    else ownCars.push(text((await db.doc(`drivers/${uid}`).get()).data()?.assignedVehicleId, 128));
  }
  const taken: IdentityKind[] = [];
  for (const kind of KINDS) {
    const number = text(sent[kind], 30);
    if (!number || !isIdentity(kind, number)) continue;
    const held = await db.runTransaction(async (tx) => {
      try {
        const mine = kind === 'plate' ? ownCars.filter(Boolean) : [];
        await planIdentity(db, tx, { claim: [{ kind, number, side, owner, state: 'reserved', inherit: [...inherit, ...mine.map((id) => ({ type: 'vehicle' as const, id }))], ownRecords: mine }] }, secret);
        return false;
      } catch (e) {
        if (e instanceof IdentityTaken) return true;
        throw e;
      }
    });
    if (held) taken.push(kind);
  }
  return { taken };
});

export const holdIdentityNumbers = onCall(OPTS, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const secret = secretOrRefuse();
  const side = sideOf(request.data?.side);
  const phone = String(request.auth?.token?.phone_number ?? '');
  const sent = bag(request.data);
  const record = (await db.doc(`${side === 'vendor' ? 'vendors' : 'drivers'}/${uid}`).get()).data();
  if (!record) throw new HttpsError('not-found', 'Your NESAM account was not found.');

  const owner: Owner = { type: side === 'vendor' ? 'vendor' : 'driver', id: uid };
  const inherit: Owner[] = phone ? [{ type: 'invite', id: phone }] : [];
  const claim: Want[] = [];
  const drop: Drop[] = [];

  // Aadhaar and PAN: what was saved before and is not what is sent now is let go.
  const savedDoc = (await db.doc(side === 'vendor' ? `vendor_kyc/${uid}` : `driver_private/${uid}`).get()).data();
  const saved = side === 'vendor'
    ? { aadhaar: String(bag(savedDoc?.identityProof).number ?? ''), pan: String(bag(savedDoc?.identityProof).panNumber || bag(savedDoc?.identityProof).number || '') }
    : { aadhaar: String(bag(savedDoc?.identity).aadhaarNumber ?? ''), pan: String(bag(savedDoc?.identity).panNumber ?? '') };
  for (const kind of ['aadhaar', 'pan'] as const) {
    if (sent[kind] === undefined) continue;
    const number = text(sent[kind], 30);
    if (number) claim.push({ kind, number, side, owner, state: 'active', inherit });
    if (isIdentity(kind, saved[kind]) && normalizeIdentity(kind, saved[kind]) !== normalizeIdentity(kind, number)) drop.push({ kind, side, number: saved[kind], owner, how: 'release' });
  }

  // A fleet application's vehicles. A driver's own cab is claimed at sign-up and changed with changeDriverCab.
  if (side === 'vendor' && Array.isArray(sent.plates)) {
    const mine = (await db.collection('vehicles').where('vendorId', '==', uid).limit(500).get()).docs;
    const listed = new Set(mine.map((d) => normalizeIdentity('plate', d.data().vehicleNumber || d.data().number)));
    const plates = [...new Set((sent.plates as unknown[]).slice(0, MOST_PLATES).map((p) => normalizeIdentity('plate', text(p, 30))).filter(Boolean))];
    // One that already has its Car ID in this fleet is held by that record.
    for (const number of plates.filter((p) => !listed.has(p))) claim.push({ kind: 'plate', number, owner, state: 'active' });
    const before = (bag((record as DocumentData).fleet).plates as unknown[] | undefined) ?? [];
    for (const old of before.map((p) => normalizeIdentity('plate', p))) {
      if (old && !plates.includes(old) && isIdentity('plate', old)) drop.push({ kind: 'plate', number: old, owner, how: 'release' });
    }
  }

  try {
    await db.runTransaction(async (tx) => {
      const write = await planIdentity(db, tx, { claim, drop }, secret);
      write();
    });
  } catch (e) {
    if (e instanceof IdentityTaken) throw new HttpsError('already-exists', e.message, { code: e.kind === 'plate' ? 'vehicle-registered' : `${e.kind}-registered`, kind: e.kind });
    if (e instanceof IdentityInvalid) throw bad(e.message);
    throw e;
  }
  return { ok: true };
});

export const releaseIdentityNumber = onCall(OPTS, async (request) => {
  const staff = await requirePermission(request.auth, 'people');
  if (!staff.isSuper) throw new HttpsError('permission-denied', 'Only the Master account can free a number.');
  const secret = secretOrRefuse();
  const kind = request.data?.kind as IdentityKind;
  if (!KINDS.includes(kind)) throw bad('Say which kind of number.');
  const number = text(request.data?.number, 30);
  if (!isIdentity(kind, number)) throw bad('Enter a valid number.');
  const side = kind === 'aadhaar' || kind === 'pan' ? sideOf(request.data?.side) : 'driver';
  const reason = text(request.data?.reason, 300);
  if (reason.length < 3) throw bad('Say why this number is being freed.');
  return db.runTransaction(async (tx) => {
    const ref = db.doc(`${CLAIMS}/${claimId(kind, number, secret, side)}`);
    const held = (await tx.get(ref)).data();
    if (!held || held.state === 'released') return { released: false };
    tx.set(ref, { state: 'released', conflict: false, reservedUntil: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    auditInTx(tx, { action: 'identity_number_released', entity: String(held.ownerType), entityId: String(held.ownerId), performedBy: staff.uid, performedByName: staff.name, role: 'admin', next: { kind, side, reason, lastFour: normalizeIdentity(kind, number).slice(-4) } });
    return { released: true };
  });
});

// ── Numbers that are already on more than one account ──

const SHOWN = 100;
type Found = { type: 'Driver' | 'Vendor' | 'Vehicle'; id: string; label: string };
export interface Duplicate { kind: IdentityKind; side: IdentitySide | ''; ending: string; records: Found[] }

/** Read only, Master only: records made before the claims, or before Aadhaar and PAN were held. Nothing is changed, and
 * no number is sent back, only its last four characters. */
export const listDuplicateNumbers = onCall({ timeoutSeconds: 300 }, async (request) => {
  const staff = await requirePermission(request.auth, 'people');
  if (!staff.isSuper) throw new HttpsError('permission-denied', 'Only the Master account can see this.');
  const [drivers, driverIds, vendors, vendorIds, vehicles] = await Promise.all(
    ['drivers', 'driver_private', 'vendors', 'vendor_kyc', 'vehicles'].map((c) => db.collection(c).get()),
  );
  const driverName = new Map(drivers!.docs.map((d) => [d.id, text(d.data().name, 80) || '(no name)']));
  const vendorName = new Map(vendors!.docs.map((d) => [d.id, text(bag(d.data().business).businessName || d.data().companyName || d.data().name, 80) || '(no name)']));

  const groups = new Map<string, { kind: IdentityKind; side: IdentitySide | ''; ending: string; records: Map<string, Found> }>();
  const add = (kind: IdentityKind, side: IdentitySide | '', raw: unknown, found: Found, holder = `${found.type}:${found.id}`) => {
    if (!isIdentity(kind, raw)) return;
    const number = normalizeIdentity(kind, raw);
    const key = `${kind}:${side}:${number}`;
    const group = groups.get(key) ?? { kind, side, ending: number.slice(-4), records: new Map<string, Found>() };
    group.records.set(holder, found);
    groups.set(key, group);
  };

  for (const d of drivers!.docs) add('licence', '', d.data().licenseNumber || bag(d.data().licenseInfo).number, { type: 'Driver', id: d.id, label: driverName.get(d.id)! });
  for (const d of driverIds!.docs) {
    const ids = bag(d.data().identity);
    const found: Found = { type: 'Driver', id: d.id, label: driverName.get(d.id) ?? '(no record)' };
    add('aadhaar', 'driver', ids.aadhaarNumber, found);
    add('pan', 'driver', ids.panNumber, found);
  }
  for (const d of vendorIds!.docs) {
    const proof = bag(d.data().identityProof);
    const found: Found = { type: 'Vendor', id: d.id, label: vendorName.get(d.id) ?? '(no record)' };
    add('aadhaar', 'vendor', proof.number, found);
    add('pan', 'vendor', proof.panNumber, found);
    add('pan', 'vendor', proof.number, found);
  }
  // A fleet's application and its own vehicle record are the same holder.
  const plateHolderOf = (vendorId: string, plate: unknown) => (vendorId ? `fleet:${vendorId}:${normalizeIdentity('plate', plate)}` : '');
  for (const d of vehicles!.docs) {
    const v = d.data();
    const plate = v.vehicleNumber || v.number;
    add('plate', '', plate, { type: 'Vehicle', id: d.id, label: text(v.vendorName, 80) || text(v.assignedDriverName, 80) || '(no owner)' }, plateHolderOf(text(v.vendorId, 128), plate) || `Vehicle:${d.id}`);
  }
  for (const d of vendors!.docs) {
    for (const plate of ((bag(d.data().fleet).plates as unknown[] | undefined) ?? [])) {
      const holder = plateHolderOf(d.id, plate);
      const key = `plate::${normalizeIdentity('plate', plate)}`;
      if (!groups.get(key)?.records.has(holder)) add('plate', '', plate, { type: 'Vendor', id: d.id, label: vendorName.get(d.id)! }, holder);
    }
  }

  const all: Duplicate[] = [...groups.values()].filter((g) => g.records.size > 1).map((g) => ({ kind: g.kind, side: g.side, ending: g.ending, records: [...g.records.values()] }));
  return { drivers: drivers!.size, vendors: vendors!.size, vehicles: vehicles!.size, total: all.length, duplicates: all.slice(0, SHOWN) };
});
