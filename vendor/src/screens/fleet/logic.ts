// Fleet status words (reference wAccount / wDocState): account state, document state and what the office still has to do.
import type { FleetDriver, FleetVehicle } from '../../types/operations';
import type { Tone } from '../../components/kit/core';
import { daysUntil } from '../../utils/wallet';
import { partnerRules } from '../../utils/partnerRules';

export type DocState = 'Verified' | 'Expiring soon' | 'Expired' | 'Waiting for approval' | 'Rejected';

export const VEHICLE_DOCS: { key: 'insuranceExpiry' | 'permitExpiry' | 'fitnessExpiry'; label: string }[] = [
  { key: 'insuranceExpiry', label: 'Insurance' },
  { key: 'permitExpiry', label: 'Permit' },
  { key: 'fitnessExpiry', label: 'Fitness (FC)' },
];

/** A person's name for showing only, each word starting with a capital ("SURESH KUMAR" → "Suresh Kumar"). The saved name is not changed. */
export const titleCaseName = (name: string) => name.toLowerCase().replace(/(^|[\s.-])([a-z])/g, (_, before: string, letter: string) => before + letter.toUpperCase());

/** The dated documents a vehicle has to keep valid: a bike has only its insurance. */
export const vehicleDocsFor = (v: FleetVehicle) => (v.category === 'Bike' ? VEHICLE_DOCS.filter((d) => d.key === 'insuranceExpiry') : VEHICLE_DOCS);

/** The earliest document expiry of a vehicle (yyyy-mm-dd) and how many days remain. */
export function nextExpiry(v: FleetVehicle): { label: string; date: string; days: number } | null {
  const list = vehicleDocsFor(v).map((d) => ({ label: d.label, date: v[d.key], days: daysUntil(v[d.key]) }))
    .filter((x): x is { label: string; date: string; days: number } => x.days !== null)
    .sort((a, b) => a.days - b.days);
  return list[0] ?? null;
}

export function vehicleDocState(v: FleetVehicle): DocState {
  if (v.docStatus === 'Rejected') return 'Rejected';
  if (v.docStatus !== 'Approved') return 'Waiting for approval';
  const n = nextExpiry(v);
  if (n && n.days < 0) return 'Expired';
  if (n && n.days <= partnerRules().expiryWarningDays) return 'Expiring soon';
  return 'Verified';
}

export function driverDocState(d: FleetDriver): DocState {
  if (d.approvalStatus === 'Rejected' || d.docStatus === 'Rejected') return 'Rejected';
  if (d.approvalStatus !== 'Approved') return 'Waiting for approval';
  const days = daysUntil(d.licenseExpiry);
  if (days !== null && days < 0) return 'Expired';
  if (days !== null && days <= partnerRules().expiryWarningDays) return 'Expiring soon';
  return 'Verified';
}

export const docTone = (s: DocState): Tone => (s === 'Verified' ? 'green' : s === 'Rejected' || s === 'Expired' ? 'red' : 'amber');

/** The one status a vehicle shows on the Fleet list, and can be filtered by. */
export type VehicleState = 'Active' | 'Suspended' | 'Inactive' | 'Dispute' | 'Rejected' | 'Waiting' | 'Expired' | 'Expiry soon';

/** An office dispute still open on the vehicle, with or without its duties on hold. */
export const vehicleDisputed = (v: FleetVehicle) => v.disputeStatus === 'Open' || v.accountStatus === 'Dispute hold';

/** A suspension is named first, then a dispute, then a vehicle out of service (every office hold sets that), then what its documents say. */
export function vehicleState(v: FleetVehicle): VehicleState {
  if (v.accountStatus === 'Suspended') return 'Suspended';
  if (vehicleDisputed(v)) return 'Dispute';
  if (v.status !== 'Active') return 'Inactive';
  const doc = vehicleDocState(v);
  if (doc === 'Verified') return 'Active';
  if (doc === 'Expiring soon') return 'Expiry soon';
  return doc === 'Waiting for approval' ? 'Waiting' : doc;
}

export const vehicleStatusTone = (v: FleetVehicle): Tone => (v.status === 'Active' ? 'neutral' : v.status === 'Maintenance' ? 'amber' : 'neutral');

export const VEHICLE_FILTERS = ['All', 'Active', 'Suspended', 'Inactive', 'Dispute', 'Rejected', 'Waiting', 'Expired', 'Expiry soon'] as const;
export const DRIVER_FILTERS = ['All', 'Active', 'Suspended', 'On trip', 'Verified', 'Waiting for approval', 'Expiring soon', 'Expired', 'Rejected'] as const;

export function vehicleMatches(v: FleetVehicle, q: string, filter: string): boolean {
  const query = q.trim().toLowerCase().replace(/\s+/g, '');
  if (query && ![v.vehicleNumber, v.id, v.model, v.make, v.category, v.assignedDriverName].some((x) => (x || '').toLowerCase().replace(/\s+/g, '').includes(query))) return false;
  if (filter === 'All') return true;
  const state = vehicleState(v);
  // A vehicle with a paper expiring soon can still take duties, so it is listed under Active too.
  return filter === state || (filter === 'Active' && state === 'Expiry soon');
}

export function driverMatches(d: FleetDriver, q: string, filter: string): boolean {
  const query = q.trim().toLowerCase().replace(/\s+/g, '');
  if (query && ![d.name, d.phone, d.licenseNumber, d.id, d.assignedVehicleNumber].some((x) => (x || '').toLowerCase().replace(/\s+/g, '').includes(query))) return false;
  if (filter === 'All') return true;
  if (filter === 'Active') return d.fleetStatus !== 'Suspended';
  if (filter === 'Suspended') return d.fleetStatus === 'Suspended';
  if (filter === 'On trip') return d.presenceStatus === 'On Trip';
  return filter === driverDocState(d);
}
