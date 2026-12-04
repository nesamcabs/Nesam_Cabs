// An assigned duty never opens its trip page by itself: the driver stays on Drive and starts the trip there ("Slide to Start
// Trip"). Only a driver who was on the trip page when it was refreshed, or the app restarted, is brought back to it.
import { useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { navigationRef } from './navigationRef';
import { useDriverData } from '../context/DriverData';

const openKey = (tripId: string) => `nesam.tripOpen.${tripId}`;
const isTripPage = (name?: string) => name === 'TripFlow' || name === 'PreTrip';

/** Notes while the driver is on a trip's page. A look at a booking's details from My Trips does not count. */
function useRememberTripPage() {
  useEffect(() => {
    let on: string | null = null;
    return navigationRef.addListener('state', () => {
      const route = navigationRef.getCurrentRoute();
      const params = route?.params as { bookingId?: string; detailsOnly?: boolean } | undefined;
      if (isTripPage(route?.name)) {
        if (!params?.bookingId || params.detailsOnly) return;
        on = params.bookingId;
        void Promise.resolve(AsyncStorage.setItem(openKey(on), '1')).catch(() => undefined);
      } else if (on) {
        void Promise.resolve(AsyncStorage.removeItem(openKey(on))).catch(() => undefined);
        on = null;
      }
    });
  }, []);
}

export function TripAutoFocus() {
  const { nextTrip } = useDriverData();
  const tripId = nextTrip?.id ?? null;
  useRememberTripPage();
  useEffect(() => {
    if (!tripId) return undefined;
    let alive = true;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = () => {
      if (!navigationRef.isReady()) {
        if (tries++ < 20) timer = setTimeout(attempt, 100);
        return;
      }
      if (isTripPage(navigationRef.getCurrentRoute()?.name)) return;
      navigationRef.navigate('TripFlow', { bookingId: tripId });
    };
    void Promise.resolve(AsyncStorage.getItem(openKey(tripId)))
      .catch(() => null)
      .then((wasOpen) => {
        if (alive && wasOpen) timer = setTimeout(attempt, 0);
      });
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [tripId]);
  return null;
}
