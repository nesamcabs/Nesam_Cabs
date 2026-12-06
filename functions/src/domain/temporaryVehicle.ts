// A temporary vehicle ID: a brand-new vehicle that has only its purchase invoice and insurance, so the office registers it by
// hand and fixes the last day it may run. It is a Car ID that fits the registration pattern, so every place that shows or
// checks a vehicle number keeps working, and it can never meet a real plate: no RTO office is numbered 00.
// While it is temporary the vehicle's `rcExpiry` is that last day, so the one rule that already keeps a vehicle off a trip
// whose documents run out first (functions/src/eligibility.ts) stops it from the moment the validity ends.
// Pure.

/** The most days ahead the office may fix the validity. */
export const TEMPORARY_MAX_DAYS = 180;

export const formatTemporaryId = (n: number): string => `TN 00 TR ${String(Math.max(1, Math.floor(n))).padStart(4, '0')}`;

/** "TN 00 TR 0007" in any spelling. */
export const isTemporaryId = (v: unknown): boolean => /^[A-Z]{2}00TR\d{4}$/.test(String(v ?? '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, ''));

const DAY = 86400000;
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY;

/** Why a validity date cannot be used ('' = fine). `today` is the India calendar day, "2026-12-06". */
export function temporaryValidityProblem(validUntil: unknown, today: string): string {
  const v = typeof validUntil === 'string' ? validUntil.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(dayNumber(v))) return 'Choose the last day this temporary ID is valid.';
  if (v <= today) return 'The validity must end after today.';
  if (dayNumber(v) - dayNumber(today) > TEMPORARY_MAX_DAYS) return `A temporary ID can be valid for at most ${TEMPORARY_MAX_DAYS} days.`;
  return '';
}
