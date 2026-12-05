// What the On Duty switch does for Local and Rental orders. A Local Duty still runs behind it (the server rings, ranks and
// accepts immediate local orders against one), but the driver never sets one up: On Duty starts or resumes it, Off Duty
// pauses it, and the selfie is asked when the office's rule says: once a day, or after each ride (functions/src/localShifts.ts).
import type { LocalShift } from '../types/driver';
import { ActionError } from './callables';
import { createAutoDuty, endLocalShift, localShiftAction } from './localDutyService';
import { getCurrentPosition } from './locationService';
import { selfieValid } from '../utils/selfieDue';

export type DutyStart = { kind: 'on' } | { kind: 'selfie'; shiftId: string };

/** A planned duty may be started this long before its time (the server's rule). */
const EARLY_START_MS = 30 * 60000;

const over = (s: LocalShift, now: number) => s.endRequested || (!!s.endsAt && s.endsAt.getTime() <= now);

/** The duty that is taking orders now: running, not paused, not ending. */
export const runningDuty = (shifts: LocalShift[], now: number): LocalShift | null => shifts.find((s) => s.status === 'Active' && !s.paused && !over(s, now)) ?? null;

/** Starts a duty whose selfie is in, from where the driver is. */
export async function startDutyShift(shiftId: string): Promise<void> {
  const here = await getCurrentPosition(8000).catch(() => null);
  const started = await localShiftAction(shiftId, 'start', here ? { lat: here.lat, lng: here.lng, accuracy: here.accuracy } : null);
  // Already running (a new selfie was asked during the duty): it goes back to taking orders if it was paused.
  if ((started as { already?: boolean } | undefined)?.already) await localShiftAction(shiftId, 'resume');
}

/** On Duty: resume the running duty, else start the planned one, else make one. Asks for the selfie when today's is missing. */
export async function switchDutyOn(shifts: LocalShift[], city: string, now = Date.now()): Promise<DutyStart> {
  // A duty whose time is over is closed first: two running duties would confuse which one an order joins.
  for (const s of shifts.filter((x) => x.status === 'Active' && over(x, now))) {
    const closed = await endLocalShift(s.id);
    if (closed.status === 'Ending') throw new ActionError('Finish the orders in hand, then go on duty again.');
  }
  const active = shifts.find((s) => s.status === 'Active' && !over(s, now));
  if (active) {
    // The selfie has run out (a new day, or a ride used it): a new one first, then the duty goes on.
    if (!selfieValid(active, now)) return { kind: 'selfie', shiftId: active.id };
    if (active.paused) await localShiftAction(active.id, 'resume');
    return { kind: 'on' };
  }
  const planned = shifts.find((s) => s.status === 'Scheduled' && !s.plannedByVendor && (s.endsAt?.getTime() ?? 0) > now && (s.startsAt?.getTime() ?? 0) <= now + EARLY_START_MS);
  const duty = planned ? { shiftId: planned.id, verified: selfieValid(planned, now) } : await createAutoDuty(city.trim().length >= 2 ? city.trim() : 'Local area');
  if (!duty.verified) return { kind: 'selfie', shiftId: duty.shiftId };
  await startDutyShift(duty.shiftId);
  return { kind: 'on' };
}

/** Off Duty: no more local orders. The duty is paused, so the next On Duty needs no new selfie. */
export async function switchDutyOff(shifts: LocalShift[], now = Date.now()): Promise<void> {
  const running = runningDuty(shifts, now);
  if (running) await localShiftAction(running.id, 'pause');
}
