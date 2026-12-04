// The workspace navigation, shared by the desktop sidebar, the tablet rail and the phone bottom bar.
import { useEffect, useState } from 'react';
import { StackActions } from '@react-navigation/native';
import type { NxIconName } from '../components/nx/Icon';
import { navigationRef } from './navigationRef';
import type { TabName } from './types';

export interface NavItem {
  id: TabName;
  label: string;
  icon: NxIconName;
  /** Shown in the phone bottom bar. The sidebar shows every item. */
  phone: boolean;
  /** Owner-drivers only: a vendor's employee is paid by the vendor and gets trips from them. */
  ownerOnly?: boolean;
  /** Fleet drivers only: local duty is planned by the driver's fleet partner. */
  fleetOnly?: boolean;
}

// The Driver workspace: Drive · Bookings · My Trips · Earnings · Profile. Profile holds the wallet, notifications and help
// (phones have no header); Overview (the old dashboard, with the account alerts and the day's figures) stays in the sidebar only.
export const NAV_ITEMS: NavItem[] = [
  { id: 'Local', label: 'Drive', icon: 'car', phone: true },
  { id: 'Marketplace', label: 'Bookings', icon: 'clipboard', phone: true },
  { id: 'Trip', label: 'My Trips', icon: 'routePins', phone: true },
  { id: 'Earnings', label: 'Earnings', icon: 'wallet', phone: true, ownerOnly: true },
  { id: 'Home', label: 'Overview', icon: 'home', phone: false },
  { id: 'Profile', label: 'Profile', icon: 'userCircle', phone: true },
];

// An auto or bike driver takes local rides only: there is no Bookings page, and My Trips is opened from Profile, not the bar.
const NOT_ON_AN_AUTO_OR_BIKE_BAR: readonly TabName[] = ['Marketplace', 'Trip'];

export const navItemsFor = (fleet: boolean, autoOrBike = false) =>
  NAV_ITEMS.filter((i) => !(fleet && i.ownerOnly) && !(!fleet && i.fleetOnly) && !(autoOrBike && NOT_ON_AN_AUTO_OR_BIKE_BAR.includes(i.id)));

// Whether the driver at the wheel is on an auto or bike, for links and highlights that are worked out outside any component.
let autoOrBikeNav = false;
export const setAutoOrBikeNav = (value: boolean) => {
  autoOrBikeNav = value;
};
/** A link, notification tap or back button that points at Bookings opens Drive on an auto or bike. */
const openTab = (screen: TabName): TabName => (autoOrBikeNav && screen === 'Marketplace' ? 'Local' : screen);

/** Page heading and caption for each page (the reference's `titles` table). */
export const PAGE_TITLES: Record<string, [string, string]> = {
  Tabs: ['Drive', 'Local and Rental orders, one after another.'],
  Home: ['Overview', 'Your day at a glance.'],
  Marketplace: ['Bookings', 'Available duties for your vehicle.'],
  Local: ['Drive', 'Local and Rental orders, one after another.'],
  Trip: ['My Trips', 'Your accepted and assigned journeys.'],
  Earnings: ['Earnings', 'What was credited, and what is under settlement review.'],
  Profile: ['My Profile', 'Your vehicle, documents & preferences.'],
  TripFlow: ['Trip Details', 'Start, navigate, board and close your trip.'],
  PreTrip: ['Trip photos', 'Live trip-start photographs.'],
  Notifications: ['Notifications', 'Approvals, payments and penalties.'],
  UpdateDocuments: ['Update documents', 'Refresh your licence and vehicle papers.'],
  ProfileSection: ['My Profile', 'Your vehicle, documents & preferences.'],
};

/** Which workspace page a route belongs to (a trip page highlights My Trips). */
export function navOwner(route: string): TabName | null {
  if (route === 'Tabs') return 'Local';
  // On an auto or bike a ride is run from Drive, and My Trips sits under Profile.
  if (route === 'TripFlow' || route === 'PreTrip') return autoOrBikeNav ? 'Local' : 'Trip';
  if (autoOrBikeNav && route === 'Trip') return 'Profile';
  if (autoOrBikeNav && route === 'Marketplace') return 'Local';
  if (route === 'UpdateDocuments' || route === 'ProfileSection') return 'Profile';
  return (['Home', 'Marketplace', 'Local', 'Trip', 'Earnings', 'Profile'] as string[]).includes(route) ? (route as TabName) : null;
}

const readRoute = () => (navigationRef.isReady() ? (navigationRef.getCurrentRoute()?.name ?? 'Local') : 'Local');

/** The focused route's name, kept in sync with the navigation container (usable outside any navigator). */
export function useCurrentRoute(): string {
  const [name, setName] = useState(readRoute);
  useEffect(() => {
    const sync = () => setName(readRoute());
    sync();
    const unsubscribe = navigationRef.addListener('state', sync);
    // The container may become ready after this mounts.
    const t = setTimeout(sync, 0);
    return () => {
      unsubscribe();
      clearTimeout(t);
    };
  }, []);
  return name;
}

/** Opens a workspace page from anywhere, closing any trip / notification page stacked above the pages. */
export function goTab(screen: TabName, params?: Record<string, unknown>) {
  if (!navigationRef.isReady()) return;
  const root = navigationRef.getRootState();
  const top = root?.routes[root.index ?? 0]?.name;
  if (top && top !== 'Tabs' && (root?.routes.length ?? 0) > 1) navigationRef.dispatch(StackActions.popToTop());
  const to = openTab(screen);
  navigationRef.navigate('Tabs', { screen: to, params: to === screen ? params : undefined } as never);
}
