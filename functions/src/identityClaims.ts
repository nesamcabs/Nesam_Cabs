// One driving licence has one Driver ID and one registration number has one Car ID; one Aadhaar and one PAN have one
// Driver ID and one fleet partner account. The claim of a number is a
// document (identity_claims, id = HMAC of the number) taken inside the same transaction that writes the record, so
// two requests at once cannot both win and a failed registration leaves nothing behind. identity_owners/{record id}
// holds digests of the numbers a record was claimed with, which firestore.rules check at approval. Browsers and apps
// can neither read nor write either collection.
import { FieldValue, Timestamp, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { claimId, isIdentity, isPersonal, normalizeIdentity, storedDigest, storedSpellings, type IdentityKind, type IdentitySide } from './domain/identityKeys';

export const CLAIMS = 'identity_claims';
export const OWNERS = 'identity_owners';

/** `vendor`: held by a fleet partner's application. */
export type OwnerType = 'driver' | 'invite' | 'vehicle' | 'vendor';
export interface Owner { type: OwnerType; id: string }

export interface Want {
  kind: IdentityKind;
  /** For Aadhaar and PAN only: as a driver (the default) or as a fleet partner. */
  side?: IdentitySide;
  number: string;
  owner: Owner;
  /** `reserved`: held for someone who has not signed up yet. It lapses at `reservedUntil`. */
  state: 'active' | 'reserved';
  reservedUntil?: number;
  /** Earlier holders this owner takes over from: the invite of the same phone, or the owner-driver whose cab it is. */
  inherit?: Owner[];
  /** Records that may already carry the number without having a claim, and are this same person or vehicle. */
  ownRecords?: string[];
}

export interface Drop {
  kind: IdentityKind;
  side?: IdentitySide;
  number: string;
  owner: Owner;
  /** `release`: a typing mistake, the number is free again. `lock`: a real earlier number, kept with this owner. */
  how: 'release' | 'lock';
}

/** What identity_owners records for a record: the number exactly as the record stores it. */
export interface Proof { recordId: string; kind: IdentityKind; stored: string }

const TAKEN: Record<IdentityKind, string> = {
  licence: 'This driving licence is already registered with NESAM. Sign in with the registered mobile number, or call the NESAM office. A second Driver ID cannot be created.',
  plate: 'This registration number already has a NESAM Car ID. Use Swap vehicle, or call the NESAM office. A second Car ID cannot be created.',
  aadhaar: 'This Aadhaar number is already registered with NESAM. Sign in with the registered mobile number, or call the NESAM office.',
  pan: 'This PAN is already registered with NESAM. Sign in with the registered mobile number, or call the NESAM office.',
};
const INVALID: Record<IdentityKind, string> = {
  licence: 'Enter a valid driving licence number.',
  plate: 'Enter a valid registration number (e.g. TN 01 AB 1234).',
  aadhaar: 'Enter a valid 12-digit Aadhaar number.',
  pan: 'Enter a valid PAN (e.g. ABCDE1234F).',
};
export class IdentityTaken extends Error {
  constructor(public readonly kind: IdentityKind) {
    super(TAKEN[kind]);
    this.name = 'IdentityTaken';
  }
}
export class IdentityInvalid extends Error {
  constructor(public readonly kind: IdentityKind) {
    super(INVALID[kind]);
    this.name = 'IdentityInvalid';
  }
}

/** The server's secret for claim ids. Without it nothing can be registered: a missing setting never lets a duplicate in. */
export function identitySecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = (env.IDENTITY_HMAC_KEY ?? '').trim();
  if (secret.length < 32) throw new Error('IDENTITY_HMAC_KEY_MISSING');
  return secret;
}

const sameOwner = (d: DocumentData, o: Owner) => d.ownerType === o.type && d.ownerId === o.id;
/** A number nobody holds: never claimed, let go, or a reservation whose time is over. */
export const claimIsFree = (d: DocumentData | undefined, now: number): boolean =>
  !d || d.state === 'released' || (d.state === 'reserved' && Number(d.reservedUntil?.toMillis?.() ?? 0) <= now);
const free = claimIsFree;

/** Records written before claims existed. Read inside the transaction, like the claim itself. */
async function heldByOldRecord(db: Firestore, tx: Transaction, want: Want): Promise<boolean> {
  const spellings = storedSpellings(want.kind, want.number);
  const vendorSide = want.side === 'vendor';
  // Where records keep this number. A fleet owner who gave only a PAN has it as the identity number.
  const places: [string, string][] = want.kind === 'licence' ? [['drivers', 'licenseNumber']]
    : want.kind === 'plate' ? [['vehicles', 'vehicleNumber']]
      : vendorSide ? [['vendor_kyc', 'identityProof.number'], ...(want.kind === 'pan' ? [['vendor_kyc', 'identityProof.panNumber'] as [string, string]] : [])]
        : [['driver_private', want.kind === 'aadhaar' ? 'identity.aadhaarNumber' : 'identity.panNumber']];
  const own = new Set([want.owner.id, ...(want.ownRecords ?? []), ...(want.inherit ?? []).map((o) => o.id)]);
  for (const [collection, field] of places) {
    for (let i = 0; i < spellings.length; i += 30) {
      const snap = await tx.get(db.collection(collection).where(field, 'in', spellings.slice(i, i + 30)).limit(5));
      if (snap.docs.some((d) => !own.has(d.id))) return true;
    }
  }
  return false;
}

/**
 * Reads everything the changes need and checks them; the returned function makes the writes. Call it before the
 * transaction's first write, then call the result with the record's own writes. If any number is taken it throws and
 * nothing at all is written.
 */
export async function planIdentity(
  db: Firestore,
  tx: Transaction,
  changes: { claim?: Want[]; drop?: Drop[]; proofs?: Proof[] },
  secret: string,
  now = Date.now(),
): Promise<() => void> {
  const wants = changes.claim ?? [];
  const drops = changes.drop ?? [];
  for (const w of wants) if (!isIdentity(w.kind, w.number)) throw new IdentityInvalid(w.kind);
  const wanted = wants.map((w) => ({ want: w, ref: db.collection(CLAIMS).doc(claimId(w.kind, w.number, secret, w.side)) }));
  if (new Set(wanted.map((w) => w.ref.id)).size !== wanted.length) throw new Error('The same number was asked for twice.');
  const dropped = drops.map((d) => ({ drop: d, ref: db.collection(CLAIMS).doc(claimId(d.kind, d.number, secret, d.side)) }))
    // Re-writing the same number differently is not a change of number.
    .filter((d) => !wanted.some((w) => w.ref.id === d.ref.id));

  const wantedNow = await Promise.all(wanted.map((w) => tx.get(w.ref)));
  const droppedNow = await Promise.all(dropped.map((d) => tx.get(d.ref)));
  for (let i = 0; i < wanted.length; i++) {
    const { want } = wanted[i]!;
    const held = wantedNow[i]!.data();
    if (held && !free(held, now) && !sameOwner(held, want.owner) && !(want.inherit ?? []).some((o) => sameOwner(held, o))) throw new IdentityTaken(want.kind);
    if (held?.conflict === true) throw new IdentityTaken(want.kind);
    // A number this owner already holds was checked when it was first claimed.
    const alreadyMine = !!held && !free(held, now) && sameOwner(held, want.owner);
    if (!alreadyMine && await heldByOldRecord(db, tx, want)) throw new IdentityTaken(want.kind);
  }

  return () => {
    const stamp = FieldValue.serverTimestamp();
    wanted.forEach(({ want, ref }, i) => {
      const held = wantedNow[i]!.data();
      // An active claim never goes back to being a reservation.
      const state = held && sameOwner(held, want.owner) && held.state === 'active' ? 'active' : want.state;
      if (held && sameOwner(held, want.owner) && held.state === state && state === 'active') return;
      tx.set(ref, {
        kind: want.kind, state, ownerType: want.owner.type, ownerId: want.owner.id, hint: normalizeIdentity(want.kind, want.number).slice(-4),
        reservedUntil: state === 'reserved' && want.reservedUntil ? Timestamp.fromMillis(want.reservedUntil) : null,
        updatedAt: stamp, ...(held ? {} : { createdAt: stamp }),
      }, { merge: true });
      tx.create(ref.collection('events').doc(), { action: held ? 'taken-over' : 'claimed', state, ownerType: want.owner.type, ownerId: want.owner.id, from: held ? `${held.ownerType}:${held.ownerId}` : null, at: stamp });
    });
    dropped.forEach(({ drop, ref }, i) => {
      const held = droppedNow[i]!.data();
      // Only the owner's own claim is ever let go.
      if (!held || !sameOwner(held, drop.owner)) return;
      tx.set(ref, { state: drop.how === 'lock' ? 'locked' : 'released', reservedUntil: null, updatedAt: stamp }, { merge: true });
      tx.create(ref.collection('events').doc(), { action: drop.how === 'lock' ? 'locked' : 'released', ownerType: drop.owner.type, ownerId: drop.owner.id, at: stamp });
    });
    // firestore.rules compare these digests at approval; they exist for licences and registration numbers only.
    for (const p of (changes.proofs ?? []).filter((x) => !isPersonal(x.kind))) {
      tx.set(db.collection(OWNERS).doc(p.recordId), { [p.kind === 'licence' ? 'licenceDigest' : 'vehicleDigest']: storedDigest(p.stored), updatedAt: stamp }, { merge: true });
    }
  };
}
