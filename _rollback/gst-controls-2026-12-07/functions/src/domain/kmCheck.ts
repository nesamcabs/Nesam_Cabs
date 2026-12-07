// A typing mistake in the total kilometres at Trip End (700 for a 500 km trip, 5000 for 500) is caught here, before the bill
// is closed. Pure rules. The driver app only shows what this says (functions/src/trips.ts).

/** More than this share above or below the booked distance asks the driver to confirm. */
export const KM_CONFIRM_SHARE = 0.2;
/** More than this many times the booked distance is refused. */
export const KM_BLOCK_TIMES = 2;
/** Short city transfers vary by a few km: differences this small never ask, and this far over never blocks. */
const KM_CONFIRM_SLACK = 5;
const KM_BLOCK_SLACK = 50;

export interface KmCheck {
  level: 'ok' | 'confirm' | 'block';
  /** The distance the entry was compared with; 0 when the booking names none (nothing is checked then). */
  bookedKm: number;
}

/** `quotedKm` is the route as booked; `includedKm` the package coverage (a round trip's daily minimum), 0 when none. */
export function kmCheck(totalKm: number, quotedKm: number, includedKm = 0): KmCheck {
  const booked = Math.round(quotedKm > 0 ? quotedKm : includedKm > 0 ? includedKm : 0);
  if (!booked || !(totalKm > 0)) return { level: 'ok', bookedKm: booked };
  // Driving anything up to the package coverage is expected, so the upper limits start from the larger of the two.
  const top = Math.max(booked, Math.round(includedKm) || 0);
  if (totalKm > Math.max(top * KM_BLOCK_TIMES, top + KM_BLOCK_SLACK)) return { level: 'block', bookedKm: booked };
  const over = totalKm > Math.max(top * (1 + KM_CONFIRM_SHARE), top + KM_CONFIRM_SLACK);
  const under = totalKm < Math.min(booked * (1 - KM_CONFIRM_SHARE), booked - KM_CONFIRM_SLACK);
  return { level: over || under ? 'confirm' : 'ok', bookedKm: booked };
}
