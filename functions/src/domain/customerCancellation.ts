// What a customer pays for cancelling their own booking. The server decides it from the booking's saved record; whatever
// amount an app writes is ignored. The amounts and timings are the published policy the customer apps show before they
// confirm (user/app config/constants.ts, mirrored by the other customer sites): keep them the same.
//
//   Local Pickup & Drop / Hourly Rental: free until the driver reaches the pickup; ₹50 once there.
//   Scheduled booking:                   free while Pending or more than 1 hour before pickup; after that ₹100.
//   Instant booking:                     free before a driver is assigned and for 3 minutes after; after that ₹50.
//
// The Nesam websites, People Taxi and One Way all use the Local rule. (The Nesam mobile app still shows the Scheduled rule
// for local rides, so for those it can show more than the server charges; never less.) Pure.

export const SCHEDULED_FREE_CANCEL_BEFORE_MS = 60 * 60 * 1000;
export const SCHEDULED_CANCELLATION_FEE = 100;
export const FREE_CANCEL_AFTER_ASSIGN_MS = 3 * 60 * 1000;
export const INSTANT_CANCELLATION_FEE = 50;
export const LOCAL_ARRIVED_CANCELLATION_FEE = 50;
const LOCAL_MAX_KM = 40;

export type CancellationFeeRule =
  | 'local_before_arrival' | 'local_driver_arrived'
  | 'scheduled_free' | 'scheduled_late'
  | 'instant_free' | 'instant_late';

type Doc = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const millis = (v: unknown): number | null => {
  const t = v as { toMillis?: () => number } | null | undefined;
  if (t && typeof t.toMillis === 'function') return t.toMillis();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v) { const n = Date.parse(v); return Number.isFinite(n) ? n : null; }
  return null;
};

/** The same test the customer apps use for "a local ride" (user/app utils/localTrip.ts isLocalBooking). */
function localRide(b: Doc): boolean {
  const tripType = text(b.tripType);
  if (tripType === 'Local Rental') return true;
  if (tripType === 'Round Trip' || tripType === 'Airport Taxi') return false;
  const service = text(b.service) || 'Local';
  const km = typeof b.distanceKm === 'number' && Number.isFinite(b.distanceKm) ? b.distanceKm : Number(b.distanceKm) || 0;
  return service !== 'Outstation' && service !== 'Airport' && (service === 'Local' || (km > 0 && km <= LOCAL_MAX_KM));
}

/**
 * Whether the booking was still waiting for approval when it was cancelled. A customer's cancel changes only the cancel
 * fields, so everything the office or a partner wrote before it is still there. `previousStatus` is used when known.
 */
function wasPending(b: Doc, previousStatus: string): boolean {
  if (['Pending', 'Approved', 'Confirmed', 'Assigned'].includes(previousStatus)) return previousStatus === 'Pending';
  return !b.approvedAt && !b.assignedAt && !text(b.assignedDriverId) && !text(b.assignedVendorId);
}

/** The fee for a customer cancellation made at `atMs`, from the booking as it stood then. */
export function customerCancellationFee(b: Doc, atMs: number, previousStatus = ''): { fee: number; rule: CancellationFeeRule } {
  // A driver is on the duty and has not been marked as boarded: the stage says where they are.
  const hasDriver = !!text(b.assignedDriverId);
  if (localRide(b)) {
    return hasDriver && text(b.tripStage) === 'Reached Pickup'
      ? { fee: LOCAL_ARRIVED_CANCELLATION_FEE, rule: 'local_driver_arrived' }
      : { fee: 0, rule: 'local_before_arrival' };
  }
  const pickup = millis(b.scheduledAt);
  if (b.rideTiming === 'scheduled' && pickup !== null) {
    return pickup - atMs > SCHEDULED_FREE_CANCEL_BEFORE_MS || wasPending(b, previousStatus)
      ? { fee: 0, rule: 'scheduled_free' }
      : { fee: SCHEDULED_CANCELLATION_FEE, rule: 'scheduled_late' };
  }
  const assigned = millis(b.assignedAt);
  return hasDriver && assigned !== null && atMs - assigned > FREE_CANCEL_AFTER_ASSIGN_MS
    ? { fee: INSTANT_CANCELLATION_FEE, rule: 'instant_late' }
    : { fee: 0, rule: 'instant_free' };
}

/**
 * The cancellation charge that may be billed: only one the server has settled. A cancellation the office or the system made
 * carries its record (or, on older bookings, its refund record). A booking a customer app has just cancelled has neither,
 * and the number on it is not a charge until the server has calculated it.
 */
export function settledCancellationCharge(b: Doc): unknown {
  const record = b.cancellation as { charge?: unknown } | null | undefined;
  if (record) return record.charge ?? b.cancellationFee;
  return b.refund ? b.cancellationFee : 0;
}
