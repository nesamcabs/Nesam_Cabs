import { navigationRef } from './navigationRef';

/** Today's selfie, asked by the On Duty switch from whichever page it was slid on. */
export function openDutySelfie(shiftId: string): void {
  if (navigationRef.isReady()) navigationRef.navigate('PreTrip', { shiftId });
}
