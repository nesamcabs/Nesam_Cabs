/**
 * Who supplies a booking. The primary registration is the company GSTIN (Settings → Company). More registrations can be
 * added and assigned to a brand and / or a service. The pickup state NEVER selects a registration: only that assignment.
 */
import { gstinProblem, gstinState, normalizeGstin } from './gstin';

export interface GstRegistration { id: string; /** two letters used in this registration's document numbers */ code: string; gstin: string; legalName: string; address: string; active: boolean }
export interface SupplierProfile {
  primary: { gstin: string; legalName: string; address: string };
  registrations: GstRegistration[];
  /** "brand|service", "brand|*" or "*|service" → registration id. */
  assignments: Record<string, string>;
}
export interface Supplier { registrationId: string; code: string; gstin: string; state: string; legalName: string; address: string }
export const PRIMARY_REGISTRATION = 'primary';

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function parseSupplierProfile(company: Record<string, unknown> | undefined, extra: Record<string, unknown> | undefined): SupplierProfile {
  const registrations = (Array.isArray(extra?.registrations) ? extra!.registrations as Record<string, unknown>[] : []).flatMap((r) => {
    const id = str(r.id, 40), code = str(r.code, 2).toUpperCase(), gstin = normalizeGstin(r.gstin);
    return /^[a-z0-9_-]{1,40}$/i.test(id) && id !== PRIMARY_REGISTRATION && /^[A-Z]{2}$/.test(code) && gstin
      ? [{ id, code, gstin, legalName: str(r.legalName, 200), address: str(r.address, 400), active: r.active !== false }] : [];
  });
  const raw = extra?.assignments && typeof extra.assignments === 'object' ? extra.assignments as Record<string, unknown> : {};
  const assignments = Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string' && e[0].includes('|')));
  return { primary: { gstin: normalizeGstin(company?.gst), legalName: str(company?.companyName, 200), address: str(company?.address, 400) }, registrations, assignments };
}

/** A registration by id; null when it does not exist, is switched off or its GSTIN is not valid. */
export function supplierById(profile: SupplierProfile, id: string): Supplier | null {
  const found = id === PRIMARY_REGISTRATION
    ? { id: PRIMARY_REGISTRATION, code: 'NE', ...profile.primary, active: true }
    : profile.registrations.find((r) => r.id === id);
  if (!found || !found.active || gstinProblem(found.gstin)) return null;
  return { registrationId: found.id, code: found.code, gstin: found.gstin, state: gstinState(found.gstin), legalName: found.legalName, address: found.address };
}

/** The registration for a brand and service. An assignment that points at an unusable registration supplies nothing, rather than silently billing from another. */
export function supplierFor(profile: SupplierProfile, brand: string | undefined, service: string): Supplier | null {
  const id = (brand ? profile.assignments[`${brand}|${service}`] ?? profile.assignments[`${brand}|*`] : undefined) ?? profile.assignments[`*|${service}`] ?? PRIMARY_REGISTRATION;
  return supplierById(profile, id);
}
