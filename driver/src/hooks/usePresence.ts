import { useCallback, useState } from 'react';
import { useDriverData } from '../context/DriverData';
import { setDriverPresence } from '../services/driverService';
import { ActionError } from '../services/callables';
import { switchDutyOff, switchDutyOn } from '../services/dutySwitch';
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
  const status: DriverStatus = account.driver.presenceStatus;
  const online = status === 'Online' || status === 'On Trip';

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
