// A whole trip is run inside the Drive tab. Until the driver slides to start it, Drive is the map; from then to the end (and
// its summary) Drive is that trip's page. My Trips only shows the booking and its status.
import React, { useEffect } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import { goTab } from '../navigation/navItems';
import { useDriverData } from '../context/DriverData';
import { useNow } from '../hooks/useNow';
import { closeDriveTrip, openOnDrive, useDriveTripId } from '../services/driveTrip';
import { DriveHome } from '../components/nx/DriveHome';
import { arrivalWindow, pickupTimeCame, tripIsActive } from '../components/nx/tripFormat';
import { DriveTrip, TripFlowScreen } from './TripFlowScreen';
import type { TripDetails } from '../types/driver';

const over = (t: TripDetails) => t.status === 'Completed' || t.subStatus === 'Trip Ended' || t.status === 'Cancelled' || t.status === 'Rejected';

/** The trip Drive is showing, or null for the map. */
function useShownTrip(): { shown: TripDetails | null; openId: string | null | undefined } {
  const { bookings, activeTrip, rules } = useDriverData();
  const openId = useDriveTripId();
  const now = useNow(15000);
  const opened = openId ? bookings.find((b) => b.id === openId) ?? null : null;
  // A trip already under way is always shown, however the app was opened. One whose pickup time has come but that the driver has
  // not started is not: Drive shows its "Slide to Start Trip" panel first, and the start steps open only after the slide.
  const underWay = activeTrip && !over(activeTrip) && tripIsActive(activeTrip) ? activeTrip : null;
  const running = underWay;
  // A slid but not yet started trip gives way to one under way, and goes back to the map if its start window closes again.
  const keep = !!opened && (over(opened) || tripIsActive(opened) || (!running && arrivalWindow(opened, rules, now).open));
  return { shown: keep ? opened : running, openId };
}

export function DriveScreen() {
  const { shown, openId } = useShownTrip();
  const shownId = shown && !over(shown) && tripIsActive(shown) ? shown.id : null;
  // Remembered once started, so its summary stays on Drive after the trip ends.
  useEffect(() => {
    if (shownId && openId !== undefined) openOnDrive(shownId);
  }, [shownId, openId]);
  return shown ? <DriveTrip trip={shown} onClose={closeDriveTrip} /> : <DriveHome />;
}

/**
 * The separate trip page, now only for a finished or cancelled booking. Whatever else opens it (a notification, Bookings,
 * an accepted duty) is sent on: a trip that Drive runs to Drive, any other open duty to its card on My Trips.
 */
export function TripPage(props: NativeStackScreenProps<RootStackParamList, 'TripFlow'>) {
  const { bookings, activeTrip, rules } = useDriverData();
  const { shown } = useShownTrip();
  const now = useNow(15000);
  const { params } = props.route;
  const trip = bookings.find((b) => b.id === params.bookingId) ?? null;
  const live = !!trip && !params.detailsOnly && !over(trip) && (tripIsActive(trip) || arrivalWindow(trip, rules, now).open);
  const toDrive = live && (trip.id === shown?.id || trip.id === activeTrip?.id);
  const toList = !!trip && !over(trip) && !toDrive;
  const tab = !!trip && (tripIsActive(trip) || pickupTimeCame(trip, now)) ? 'active' : 'upcoming';
  useEffect(() => {
    if (toDrive) goTab('Local');
    else if (toList) goTab('Trip', { tab });
  }, [toDrive, toList, tab]);
  if (toDrive || toList) return null;
  return <TripFlowScreen {...props} />;
}
