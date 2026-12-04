// Gives the records made before identity claims existed their claims (identityClaims.ts). It writes ONLY
// identity_claims and identity_owners: no driver, vehicle or invitation is changed, merged or deleted. A number found
// on more than one record is given to none of them: it is closed to new registrations and listed for the office, which
// corrects the records and runs this again. Master only. Without `dryRun: false` nothing at all is written.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp, type DocumentData, type DocumentReference } from 'firebase-admin/firestore';
import { db } from './admin';
import { audit } from './audit';
import { requireSuperAdmin } from './shared';
import { CLAIMS, OWNERS, claimIsFree, identitySecret, type Owner } from './identityClaims';
import { claimId, compact, isIdentity, normalizeIdentity, storedDigest, type IdentityKind } from './domain/identityKeys';
import { partnerRulesOf } from './domain/partnerRules';

/** The most claims one run writes. Running again carries on where it stopped. */
const WRITES_PER_RUN = 300;
const PROBLEMS_SHOWN = 100;

export interface Row { id: string; data: DocumentData }
export type ProblemType = 'duplicate' | 'cab-of-another' | 'two-numbers' | 'unreadable' | 'invited-twice' | 'invited-registered' | 'held-by-another' | 'record-gone';
export interface RecordRef { collection: 'drivers' | 'vehicles' | 'driver_invites'; id: string; label: string }
export interface Problem { type: ProblemType; kind: IdentityKind; ending: string; records: RecordRef[] }

/** One claim that should exist. `owner: null`: several records carry the number, so it belongs to none of them yet. */
export interface Step {
  kind: IdentityKind;
  number: string;
  owner: Owner | null;
  state: 'active' | 'reserved';
  reservedUntil?: number;
  /** Earlier holders this owner takes over from. */
  inherit: Owner[];
  records: RecordRef[];
  /** identity_owners entry: the number exactly as the record stores it. */
  proof?: { recordId: string; field: 'licenceDigest' | 'vehicleDigest'; stored: string };
}

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const bag = (v: unknown): DocumentData => (v && typeof v === 'object' && !Array.isArray(v) ? (v as DocumentData) : {});
const ending = (n: string) => n.slice(-4);

/** The numbers one record carries for a kind, as typed, in the order the apps trust them. */
export function numbersOn(collection: RecordRef['collection'], data: DocumentData, kind: IdentityKind): string[] {
  const typed = kind === 'licence'
    ? [data.licenseNumber, bag(data.licenseInfo).number]
    : collection === 'vehicles' ? [data.vehicleNumber, data.number] : [data.vehicleNumber, bag(data.vehicleInfo).vehicleNumber];
  return typed.map((v) => String(v ?? '')).filter((v) => !!compact(v));
}

const labelOf = (collection: RecordRef['collection'], data: DocumentData) =>
  (collection === 'vehicles' ? [data.make, data.model, data.vendorName].map(text).filter(Boolean).join(' ') : text(data.name)) || '(no name)';
const refTo = (collection: RecordRef['collection'], row: Row): RecordRef => ({ collection, id: row.id, label: labelOf(collection, row.data) });

/** What claims the records call for, and what the office has to look at. Pure. */
export function planBackfill(drivers: Row[], vehicles: Row[], invites: Row[], holdDays: number, now: number): { steps: Step[]; problems: Problem[]; driversWithoutLicence: number } {
  const steps: Step[] = [];
  const problems: Problem[] = [];
  const add = <T>(map: Map<string, T[]>, key: string, value: T) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };

  /** The valid, distinct numbers of a record; unreadable and conflicting ones are listed. */
  const read = (collection: RecordRef['collection'], row: Row, kind: IdentityKind): string[] => {
    const typed = numbersOn(collection, row.data, kind);
    const bad = typed.find((v) => !isIdentity(kind, v));
    if (bad !== undefined) problems.push({ type: 'unreadable', kind, ending: ending(compact(bad)), records: [refTo(collection, row)] });
    const good = [...new Set(typed.filter((v) => isIdentity(kind, v)).map((v) => normalizeIdentity(kind, v)))];
    if (good.length > 1) problems.push({ type: 'two-numbers', kind, ending: ending(good[0]!), records: [refTo(collection, row)] });
    return good;
  };

  // ── Driving licences ──
  const licences = new Map<string, Row[]>();
  const primaryLicence = new Map<string, string>();
  let driversWithoutLicence = 0;
  for (const d of drivers) {
    if (!numbersOn('drivers', d.data, 'licence').length) driversWithoutLicence++;
    const numbers = read('drivers', d, 'licence');
    if (numbers[0]) primaryLicence.set(d.id, numbers[0]);
    for (const n of numbers) add(licences, n, d);
  }
  for (const [number, held] of licences) {
    const records = held.map((d) => refTo('drivers', d));
    if (held.length > 1) {
      problems.push({ type: 'duplicate', kind: 'licence', ending: ending(number), records });
      steps.push({ kind: 'licence', number, owner: null, state: 'active', inherit: [], records });
      continue;
    }
    const d = held[0]!;
    const phone = text(d.data.phoneE164);
    steps.push({
      kind: 'licence', number, owner: { type: 'driver', id: d.id }, state: 'active', records,
      inherit: phone ? [{ type: 'invite', id: phone }] : [],
      ...(primaryLicence.get(d.id) === number ? { proof: { recordId: d.id, field: 'licenceDigest' as const, stored: String(d.data.licenseNumber ?? '') } } : {}),
    });
  }

  // ── Registration numbers: vehicle records, and the cabs of owner drivers who may not have one yet ──
  const plates = new Map<string, Row[]>();
  const primaryPlate = new Map<string, string>();
  for (const v of vehicles) {
    const numbers = read('vehicles', v, 'plate');
    if (numbers[0]) primaryPlate.set(v.id, numbers[0]);
    for (const n of numbers) add(plates, n, v);
  }
  const cabs = new Map<string, Row[]>();
  for (const d of drivers) {
    if (text(d.data.vendorId)) continue;
    for (const n of read('drivers', d, 'plate')) add(cabs, n, d);
  }
  for (const number of new Set([...plates.keys(), ...cabs.keys()])) {
    const cars = plates.get(number) ?? [];
    const owners = cabs.get(number) ?? [];
    const records = [...cars.map((v) => refTo('vehicles', v)), ...owners.map((d) => refTo('drivers', d))];
    if (cars.length > 1 || (!cars.length && owners.length > 1)) {
      problems.push({ type: 'duplicate', kind: 'plate', ending: ending(number), records });
      steps.push({ kind: 'plate', number, owner: null, state: 'active', inherit: [], records });
      continue;
    }
    const car = cars[0];
    if (!car) {
      steps.push({ kind: 'plate', number, owner: { type: 'driver', id: owners[0]!.id }, state: 'active', inherit: [], records });
      continue;
    }
    const paired = (d: Row) => text(car.data.assignedDriverId) === d.id || text(d.data.assignedVehicleId) === car.id;
    // A free record without a driver is the one the office will pair with its only owner driver.
    const waiting = !text(car.data.vendorId) && !text(car.data.assignedDriverId) && owners.length === 1;
    const outsiders = waiting ? [] : owners.filter((d) => !paired(d));
    if (outsiders.length) problems.push({ type: 'cab-of-another', kind: 'plate', ending: ending(number), records: [refTo('vehicles', car), ...outsiders.map((d) => refTo('drivers', d))] });
    steps.push({
      kind: 'plate', number, owner: { type: 'vehicle', id: car.id }, state: 'active', records: [refTo('vehicles', car)],
      inherit: owners.filter((d) => !outsiders.includes(d)).map((d) => ({ type: 'driver' as const, id: d.id })),
      ...(primaryPlate.get(car.id) === number ? { proof: { recordId: car.id, field: 'vehicleDigest' as const, stored: String(car.data.vehicleNumber ?? '') } } : {}),
    });
  }

  // ── Invitations still waiting for their driver ──
  const signedUp = new Set(drivers.map((d) => text(d.data.phoneE164)).filter(Boolean));
  const invited = new Map<string, Row[]>();
  for (const i of invites) {
    if (signedUp.has(i.id)) continue;
    const typed = String(i.data.licenseNumber ?? '');
    if (!compact(typed)) continue;
    if (!isIdentity('licence', typed)) problems.push({ type: 'unreadable', kind: 'licence', ending: ending(compact(typed)), records: [refTo('driver_invites', i)] });
    else add(invited, normalizeIdentity('licence', typed), i);
  }
  for (const [number, held] of invited) {
    const records = held.map((i) => refTo('driver_invites', i));
    const registered = licences.get(number);
    if (registered) problems.push({ type: 'invited-registered', kind: 'licence', ending: ending(number), records: [...records, ...registered.map((d) => refTo('drivers', d))] });
    else if (held.length > 1) problems.push({ type: 'invited-twice', kind: 'licence', ending: ending(number), records });
    else steps.push({ kind: 'licence', number, owner: { type: 'invite', id: held[0]!.id }, state: 'reserved', reservedUntil: now + holdDays * 86_400_000, inherit: [], records });
  }

  return { steps, problems, driversWithoutLicence };
}

const sameOwner = (held: DocumentData, o: Owner) => held.ownerType === o.type && held.ownerId === o.id;

/** What a claim needs, given what is saved now. */
export function claimAction(held: DocumentData | undefined, step: Step, now: number): 'write' | 'keep' | 'taken' {
  const open = !held || claimIsFree(held, now);
  if (!step.owner) {
    if (held?.conflict === true) return 'keep';
    // A claim somebody already holds closes the number; it is left with them.
    return open ? 'write' : 'taken';
  }
  // A number marked as shared is given out once a run finds only one record left with it.
  if (held?.conflict === true) return 'write';
  if (open) return 'write';
  if (sameOwner(held!, step.owner)) return held!.state === step.state || held!.state === 'active' ? 'keep' : 'write';
  return step.inherit.some((o) => sameOwner(held!, o)) ? 'write' : 'taken';
}

const proofMissing = (saved: DocumentData | undefined, step: Step) => !!step.proof && saved?.[step.proof.field] !== storedDigest(step.proof.stored);

async function readAll(refs: DocumentReference[]): Promise<(DocumentData | undefined)[]> {
  const out: (DocumentData | undefined)[] = [];
  for (let i = 0; i < refs.length; i += 300) out.push(...(await db.getAll(...refs.slice(i, i + 300))).map((s) => s.data()));
  return out;
}

/** Writes one step, after checking inside the transaction that its records still carry the number. */
async function applyStep(step: Step, secret: string, now: number): Promise<boolean> {
  return db.runTransaction(async (tx) => {
    const ref = db.collection(CLAIMS).doc(claimId(step.kind, step.number, secret));
    const proofRef = step.proof ? db.collection(OWNERS).doc(step.proof.recordId) : null;
    const [claim, proof, ...records] = await Promise.all([
      tx.get(ref), proofRef ? tx.get(proofRef) : Promise.resolve(null), ...step.records.map((r) => tx.get(db.doc(`${r.collection}/${r.id}`))),
    ]);
    const stillThere = records.every((snap, i) => {
      const kind = step.kind;
      return !!snap!.exists && numbersOn(step.records[i]!.collection, snap!.data()!, kind).some((v) => normalizeIdentity(kind, v) === step.number);
    });
    if (!stillThere) return false;
    const held = claim!.data();
    const action = claimAction(held, step, now);
    if (action === 'taken') return false;
    const stamp = FieldValue.serverTimestamp();
    if (action === 'write') {
      tx.set(ref, {
        kind: step.kind, state: step.state, ownerType: step.owner?.type ?? '', ownerId: step.owner?.id ?? '', hint: ending(step.number),
        conflict: step.owner ? FieldValue.delete() : true,
        reservedUntil: step.reservedUntil ? Timestamp.fromMillis(step.reservedUntil) : null,
        source: 'backfill', updatedAt: stamp, ...(held ? {} : { createdAt: stamp }),
      }, { merge: true });
      tx.create(ref.collection('events').doc(), { action: step.owner ? 'backfilled' : 'shared-number', ownerType: step.owner?.type ?? '', ownerId: step.owner?.id ?? '', at: stamp });
    }
    if (proofRef && proofMissing(proof?.data(), step)) tx.set(proofRef, { [step.proof!.field]: storedDigest(step.proof!.stored), updatedAt: stamp }, { merge: true });
    return true;
  });
}

export const backfillIdentityClaims = onCall({ timeoutSeconds: 300 }, async (request) => {
  const admin = await requireSuperAdmin(request.auth);
  let secret: string;
  try { secret = identitySecret(); } catch {
    throw new HttpsError('failed-precondition', 'Registration is not configured on the server yet (IDENTITY_HMAC_KEY).', { code: 'identity-not-configured' });
  }
  const dryRun = request.data?.dryRun !== false;
  const now = Date.now();
  const rows = async (name: string): Promise<Row[]> => (await db.collection(name).get()).docs.map((d) => ({ id: d.id, data: d.data() }));
  const [drivers, vehicles, invites, claims, ops] = await Promise.all([rows('drivers'), rows('vehicles'), rows('driver_invites'), rows(CLAIMS), db.doc('settings/operations').get()]);
  const { steps, problems, driversWithoutLicence } = planBackfill(drivers, vehicles, invites, partnerRulesOf(ops.data()).inviteHoldDays, now);

  // A claim whose driver or vehicle record has been removed still closes its number.
  const existing = new Map<string, Set<string>>([['driver', new Set(drivers.map((d) => d.id))], ['vehicle', new Set(vehicles.map((v) => v.id))]]);
  for (const c of claims) {
    const ids = existing.get(c.data.ownerType);
    if (ids && !claimIsFree(c.data, now) && !ids.has(c.data.ownerId)) {
      problems.push({ type: 'record-gone', kind: c.data.kind, ending: String(c.data.hint ?? ''), records: [{ collection: c.data.ownerType === 'driver' ? 'drivers' : 'vehicles', id: String(c.data.ownerId), label: '(removed)' }] });
    }
  }

  const held = await readAll(steps.map((s) => db.collection(CLAIMS).doc(claimId(s.kind, s.number, secret))));
  const proofs = new Map<string, DocumentData | undefined>();
  const proofIds = [...new Set(steps.flatMap((s) => (s.proof ? [s.proof.recordId] : [])))];
  (await readAll(proofIds.map((id) => db.collection(OWNERS).doc(id)))).forEach((data, i) => proofs.set(proofIds[i]!, data));

  const pending: Step[] = [];
  let alreadyProtected = 0;
  steps.forEach((step, i) => {
    const action = claimAction(held[i], step, now);
    if (action === 'taken') {
      // For a shared number this is already listed; the claim there stays.
      if (step.owner) problems.push({ type: 'held-by-another', kind: step.kind, ending: ending(step.number), records: step.records });
    } else if (action === 'write' || proofMissing(step.proof ? proofs.get(step.proof.recordId) : undefined, step)) pending.push(step);
    else alreadyProtected++;
  });

  let written = 0;
  if (!dryRun) {
    for (const step of pending.slice(0, WRITES_PER_RUN)) if (await applyStep(step, secret, now)) written++;
  }
  const counts = {
    drivers: drivers.length, vehicles: vehicles.length, invites: invites.length, driversWithoutLicence,
    alreadyProtected, toProtect: pending.length, written, remaining: dryRun ? pending.length : pending.length - written, problemCount: problems.length,
  };
  if (!dryRun) await audit({ action: 'identity_claims_backfilled', entity: 'system', entityId: CLAIMS, performedBy: admin.uid, performedByName: admin.name, role: 'admin', meta: { ...counts } });
  return { dryRun, ...counts, problems: problems.slice(0, PROBLEMS_SHOWN) };
});
