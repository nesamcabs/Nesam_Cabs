// Keeps an on-duty driver able to take orders. The driver can be on duty with no duty running behind the switch (a new
// day, a duty that ran out or was paused, an app reopened, a refusal that has since been cleared). Instead of asking the
// driver to switch something else on, the app starts or resumes it itself, asks for the selfie when only that is missing,
// and keeps trying while the server says no. Mounted once for the signed-in driver (DriverData).
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { runningDuty, switchDutyOn } from '../services/dutySwitch';
import { askedOffDuty, dutyQueue, dutyReason, dutyState, setAskedOffDuty, setDutyState, useDutyRetries } from '../services/dutyState';
import { openDutySelfie } from '../navigation/openDutySelfie';
import { useNow } from './useNow';
import type { DriverStatus, LocalShift } from '../types/driver';

/** A moment for the duty list to catch up with the switch before anything is repaired. */
export const SETTLE_MS = 3000;
export const REPAIR_EVERY_MS = 60_000;

interface Input {
  status: DriverStatus;
  city: string;
  shifts: LocalShift[];
  shiftsLoaded: boolean;
  /** A trip in hand that pauses new requests: nothing is started or asked until it is over. */
  busyWithTrip: boolean;
}

export function useDutyKeeper({ status, city, shifts, shiftsLoaded, busyWithTrip }: Input): void {
  const now = useNow(30_000);
  const retries = useDutyRetries();
  const online = status !== 'Offline';
  const running = runningDuty(shifts, now);
  // A running duty whose selfie has run out (a ride used it) gets no orders either: the Drive page offers the selfie.
  const selfieOver = !!running?.selfieDueAt && running.selfieDueAt.getTime() <= now;
  const needed = online && shiftsLoaded && !busyWithTrip && (!running || selfieOver);
  const latest = useRef({ shifts, city });
  useEffect(() => {
    latest.current = { shifts, city };
  });
  /** The selfie screen opens by itself once per duty; after that the Drive page offers it. */
  const asked = useRef('');

  // On duty again, from here or another phone: an earlier "off" no longer holds.
  useEffect(() => {
    if (online) setAskedOffDuty(false);
  }, [online]);

  useEffect(() => {
    if (!needed) {
      setDutyState({ phase: 'idle' });
      return undefined;
    }
    let alive = true;
    const repair = () =>
      void dutyQueue(async () => {
        if (!alive || askedOffDuty()) return;
        // A retry in the background leaves the last reason on screen instead of blinking.
        if (dutyState().phase === 'idle') setDutyState({ phase: 'starting' });
        try {
          const duty = await switchDutyOn(latest.current.shifts, latest.current.city);
          if (!alive) return;
          if (duty.kind !== 'selfie') return setDutyState({ phase: 'idle' });
          setDutyState({ phase: 'selfie', shiftId: duty.shiftId });
          if (asked.current !== duty.shiftId) {
            asked.current = duty.shiftId;
            openDutySelfie(duty.shiftId);
          }
        } catch (e) {
          if (alive) setDutyState({ phase: 'blocked', reason: dutyReason(e) });
        }
        return undefined;
      });
    // "Try again" runs at once.
    const first = setTimeout(repair, dutyState().phase === 'starting' ? 0 : SETTLE_MS);
    const timer = setInterval(repair, REPAIR_EVERY_MS);
    const back = AppState.addEventListener('change', (state) => {
      if (state === 'active') repair();
    });
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(timer);
      back?.remove();
    };
  }, [needed, retries]);
}
