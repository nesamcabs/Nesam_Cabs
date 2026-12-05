// Vendor Reliability over the last 30 days. Pure rules only (no Firebase writes), shared by the admin vendor profile and the
// priority ranking.
//
//   score = Duty Completion 60% + On-time Driver Assignment 40%
//
// Duty Completion: duties the vendor was responsible for that reached an outcome.
//   completed   a Completed booking of this vendor (including one its driver accepted directly: the vendor is responsible)
//   failed      a recorded partner failure of this vendor (missed assignment deadline, an approved cancellation it asked for),
//               or an office cancellation of its duty recorded as the partner's mistake
//   left out    anything cancelled because of the customer or NESAM: customer cancellations, other office cancellations,
//               auto-cancel, customer no-show, and an assignment the office removed
//
// On-time Driver Assignment: only duties the vendor had to give a driver separately (it accepted them, won them by bid, or the
// office gave them to it). A duty a vendor driver accepted directly has its driver from the start and is not counted.
//   on time     a driver was named by the "Assign by" time
//   late        named after it, or the time passed with no driver named by the vendor
//   left out    still before the time, or the duty ended before it (cancelled, or taken back by the office)
//
// Each measure needs 5 records. With fewer it is "Not enough data"; only the ranking then starts that measure at 75 / 100.

export const RELIABILITY_DAYS = 30;
export const RELIABILITY_MIN_RECORDS = 5;
export const RELIABILITY_START = 75;
export const RELIABILITY_WEIGHTS = { completion: 0.6, onTime: 0.4 } as const;

type Doc = Record<string, any>;
const millis = (v: unknown): number | null => {
  const t = v as { toMillis?: () => number } | null | undefined;
  return t && typeof t.toMillis === 'function' ? t.toMillis() : null;
};

export interface ReliabilityMeasure {
  /** Percent, 0–100; null with fewer than the minimum records ("Not enough data"). */
  rate: number | null;
  good: number;
  /** The eligible records the rate is made of. */
  total: number;
}
export interface VendorReliability {
  completion: ReliabilityMeasure;
  onTime: ReliabilityMeasure;
  /** The score shown; null until both measures have enough records. */
  score: number | null;
  /** The score the priority ranking uses (a measure without enough records counts as 75). */
  rankingScore: number;
}

const measureOf = (good: number, total: number, minRecords: number): ReliabilityMeasure => ({
  rate: total >= minRecords ? (good * 100) / total : null, good, total,
});

export function reliabilityOf(
  completion: { good: number; total: number }, onTime: { good: number; total: number },
  limits: { minRecords: number; startScore: number } = { minRecords: RELIABILITY_MIN_RECORDS, startScore: RELIABILITY_START },
): VendorReliability {
  const c = measureOf(completion.good, completion.total, limits.minRecords);
  const t = measureOf(onTime.good, onTime.total, limits.minRecords);
  const rankingScore = RELIABILITY_WEIGHTS.completion * (c.rate ?? limits.startScore) + RELIABILITY_WEIGHTS.onTime * (t.rate ?? limits.startScore);
  return { completion: c, onTime: t, score: c.rate === null || t.rate === null ? null : rankingScore, rankingScore };
}

/** What one booking says about vendors' completion since `sinceMs`: one row per outcome, with a key so none counts twice. */
export function completionRecordsOf(bookingId: string, b: Doc, sinceMs: number): { key: string; vendorId: string; completed: boolean }[] {
  const out: { key: string; vendorId: string; completed: boolean }[] = [];
  const within = (at: number | null) => at !== null && at >= sinceMs;
  const vendorId = typeof b.assignedVendorId === 'string' ? b.assignedVendorId : '';
  if (vendorId && b.status === 'Completed' && within(millis(b.completedAt) ?? millis(b.tripEndedAt))) out.push({ key: `done_${bookingId}`, vendorId, completed: true });
  // The office cancelled the duty and recorded it as the partner's mistake ("Driver / partner mistake").
  if (vendorId && b.status === 'Cancelled' && b.cancellation?.fault === 'driver' && within(millis(b.cancellation?.at) ?? millis(b.cancelledAt))) {
    out.push({ key: `fault_${bookingId}`, vendorId, completed: false });
  }
  for (const f of Array.isArray(b.failures) ? (b.failures as Doc[]) : []) {
    if (f?.party !== 'vendor' || typeof f.partyId !== 'string' || !f.partyId || !within(millis(f.at))) continue;
    out.push({ key: `fail_${bookingId}_${f.commitmentId || millis(f.at)}`, vendorId: f.partyId, completed: false });
  }
  return out;
}

/** The outcome of one "assign a driver by" obligation, or null while it is open or when it never fell due. */
export function assignmentOutcomeOf(record: Doc | null | undefined, b: Doc, nowMs: number): { atMs: number; onTime: boolean } | null {
  const assignBy = millis(record?.assignBy);
  if (!record || assignBy === null) return null;
  const assigned = millis(record.assignedAt);
  if (assigned !== null) return { atMs: assigned, onTime: assigned <= assignBy };
  const ended = millis(record.closedAt) ?? (['Cancelled', 'Rejected'].includes(String(b.status)) ? millis(b.cancelledAt) : null);
  // Ended before it fell due: nothing was missed.
  if (ended !== null && ended < assignBy) return null;
  return nowMs >= assignBy ? { atMs: assignBy, onTime: false } : null;
}
