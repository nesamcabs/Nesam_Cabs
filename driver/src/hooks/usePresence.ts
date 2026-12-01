import { useCallback, useEffect, useRef, useState } from 'react';
import { useDriverData } from '../context/DriverData';
import { useNow } from './useNow';
import { setDriverPresence } from '../services/driverService';
import { ActionError, onSelfieNeeded } from '../services/callables';
import { runningDuty, switchDutyOff, switchDutyOn } from '../services/dutySwitch';
import { selfieValid } from '../utils/selfieDue';
import { openDutySelfie } from '../navigation/openDutySelfie';
import type { DriverStatus } from '../types/driver';
import { describeError } from '../utils/retry';

/**
 * Duty status (Online / Offline) for the top-bar switch and the Home screen. While a trip is assigned the status is
 * locked — it follows the trip (On Trip) and the server-side presence sync in DriverData flips it back afterwards.
 * The switch also turns Local and Rental orders on and off (services/dutySwitch.ts).
 */
export function usePresence(onMessage: (kind: 'ok' | 'error', text: string) => void) {
  const { account, activeTrip, shifts } = useDriverData();
  const [busy, setBusy] = useState(false);
  const now = useNow(60_000);
  const status: DriverStatus = account.driver.presenceStatus;
  const online = status === 'Online' || status === 'On Trip';

  // More than one selfie a day (Admin → Driver verification): when the duty's selfie runs out while the driver is on duty
  // with no trip in hand, the selfie screen opens once for that due time. A trip in hand is never interrupted.
  const running = runningDuty(shifts, now);
  const dueMs = running?.selfieDueAt?.getTime() ?? null;
  const askedFor = useRef(0);
  // An order or a resume the server refuses for a missing selfie opens it too (services/callables.ts).
  useEffect(() => {
    onSelfieNeeded(openDutySelfie);
    return () => onSelfieNeeded(null);
  }, []);
  useEffect(() => {
    if (!running || dueMs === null || status !== 'Online' || activeTrip) return undefined;
    const ask = () => {
      if (askedFor.current === dueMs || selfieValid(running)) return;
      askedFor.current = dueMs;
      openDutySelfie(running.id);
    };
    const wait = dueMs - Date.now();
    if (wait <= 0) { ask(); return undefined; }
    const t = setTimeout(ask, Math.min(wait + 1000, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [running?.id, dueMs, status, activeTrip]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = useCallback(
    async (next: DriverStatus) => {
      if (activeTrip) {
        onMessage('error', 'Finish your current trip before changing your duty status.');
        return;
      }
      setBusy(true);
      try {
        // Local orders never stop a driver from going on or off duty: what keeps them off is said, and the rest works.
        let localOff = '';
        if (next === 'Online') {
          try {
            const duty = await switchDutyOn(shifts, account.driver.city ?? '');
            if (duty.kind === 'selfie') {
              // Today's selfie first; the duty starts, and the driver goes on duty, when it is sent.
              openDutySelfie(duty.shiftId);
              return;
            }
          } catch (e) {
            localOff = e instanceof ActionError ? e.message : describeError(e, 'Please try again.');
          }
        }
        await setDriverPresence(account.driver.id, next);
        if (localOff) onMessage('error', `You are on duty, but Local and Rental orders are off: ${localOff}`);
        if (next === 'Offline') await switchDutyOff(shifts).catch(() => undefined);
      } catch (e) {
        onMessage('error', describeError(e, 'Could not update your status.'));
      } finally {
        setBusy(false);
      }
    },
    [account.driver.id, account.driver.city, activeTrip, shifts, onMessage],
  );

  return { status, online, busy, locked: !!activeTrip, change, toggle: () => change(online ? 'Offline' : 'Online') };
}
