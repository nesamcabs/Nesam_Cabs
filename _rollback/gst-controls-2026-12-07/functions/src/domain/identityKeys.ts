// The server's one way to write a driving licence number and a registration number, and the keys of their claims.
// The same rules as shared/ocr/ids.ts; both are tested against shared/ocr/test/id-vectors.json. Pure.
import { createHash, createHmac } from 'crypto';

export type IdentityKind = 'licence' | 'plate';

export const compact = (v: unknown): string => String(v ?? '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const normalizeLicenceNumber = (v: unknown): string => compact(v);
export const isLicenceNumber = (v: unknown): boolean => {
  const n = compact(v);
  return /^[A-Z]{2}[A-Z0-9]{7,18}$/.test(n) && (n.match(/\d/g)?.length ?? 0) >= 4;
};
export function normalizeVehicleNumber(v: unknown): string {
  const n = compact(v);
  const m = /^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{1,4})$/.exec(n);
  return m ? `${m[1]}${m[2]!.padStart(2, '0')}${m[3]}${m[4]!.padStart(4, '0')}` : n;
}
export const isVehicleNumber = (v: unknown): boolean => {
  const n = compact(v);
  return (n.length >= 6 && /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(n)) || /^\d{2}BH\d{4}[A-Z]{1,2}$/.test(n);
};
export const normalizeIdentity = (kind: IdentityKind, v: unknown): string => (kind === 'licence' ? normalizeLicenceNumber(v) : normalizeVehicleNumber(v));
export const isIdentity = (kind: IdentityKind, v: unknown): boolean => (kind === 'licence' ? isLicenceNumber(v) : isVehicleNumber(v));

/** The claim document of a number. Keyed with a server secret, so the id gives the number away to nobody. */
export const claimId = (kind: IdentityKind, number: unknown, secret: string): string =>
  `${kind}_${createHmac('sha256', secret).update(`${kind}:${normalizeIdentity(kind, number)}`).digest('hex')}`;

/** The digest of a number exactly as a record stores it. firestore.rules compare it with hashing.sha256() at approval. */
export const storedDigest = (raw: unknown): string => createHash('sha256').update(String(raw ?? ''), 'utf8').digest('hex');

/**
 * The ways one number may already be written in old records, for the safety net that looks at records which have no
 * claim yet. It cannot know every spelling: the claims of existing records must still be filled in before this is relied on.
 */
export function storedSpellings(kind: IdentityKind, raw: unknown): string[] {
  const typed = String(raw ?? '').trim();
  const plain = compact(typed);
  const out = new Set<string>([typed, typed.toUpperCase(), plain, normalizeIdentity(kind, typed)]);
  if (kind === 'licence') {
    const m = /^([A-Z]{2}\d{2})(\d{11})$/.exec(plain);
    if (m) { out.add(`${m[1]} ${m[2]}`); out.add(`${m[1]}-${m[2]}`); }
  } else {
    const m = /^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{1,4})$/.exec(plain);
    if (m) {
      const [, state, district, series, number] = m as unknown as string[];
      for (const d of new Set([district!, String(Number(district)), district!.padStart(2, '0')])) {
        for (const n of new Set([number!, String(Number(number)), number!.padStart(4, '0')])) {
          for (const form of [`${state}${d}${series}${n}`, `${state} ${d} ${series} ${n}`, `${state}-${d}-${series}-${n}`, `${state} ${d} ${series}${n}`, `${state}${d} ${series} ${n}`]) out.add(form);
        }
      }
    }
  }
  return [...out].filter(Boolean);
}
