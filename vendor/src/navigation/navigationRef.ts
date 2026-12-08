import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { CommonActions, createNavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList, RouteName, Section, WalletTab } from './types';

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

// Web: the screen being left is hidden with aria-hidden while the button that opened the next one still has focus, and
// Chrome warns ("Blocked aria-hidden on an element because its descendant retained focus"). Release that focus as the
// navigation action is dispatched, before the old screen is hidden.
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  navigationRef.addListener('__unsafe_action__', ({ data }) => {
    if (data.noop) return;
    const el = document.activeElement;
    if (el instanceof HTMLElement && el !== document.body) el.blur();
  });
}

/** The sidebar and bottom bar order: Fleet · My Trips (route Bookings) · Bookings (route Trips) · Earnings · Account. */
export const SECTIONS: Section[] = ['Fleet', 'Bookings', 'Trips', 'Earnings', 'Account'];

/** The page the app opens on, and the one Back returns to: Bookings (open duties). */
export const HOME = 'Trips' satisfies Section;

/** Which section a route belongs to, for highlighting the sidebar / bottom bar. */
export function sectionOf(route: string | undefined): Section | '' {
  switch (route) {
    case 'Trips': case 'MyBids': case 'Duty': return 'Trips';
    case 'Bookings': case 'Booking': case 'Assign': return 'Bookings';
    case 'Fleet': case 'FleetAdd': case 'Vehicle': case 'Driver': case 'Documents': return 'Fleet';
    case 'Earnings': return 'Earnings';
    case 'Account': case 'Wallet': case 'Score': case 'Penalty': case 'Business': case 'Agreements': case 'Alerts': return 'Account';
    default: return '';
  }
}

/**
 * Open a top-level page. The history becomes [HOME, page] so Back (and the Android back button) returns to HOME.
 */
export function goSection<T extends Section>(name: T, params?: RootStackParamList[T]): void {
  if (!navigationRef.isReady()) return;
  const routes = name === HOME ? [{ name: HOME }] : [{ name: HOME }, { name, params }];
  navigationRef.dispatch(CommonActions.reset({ index: routes.length - 1, routes }));
}

/** The wallet page, with Account behind it: history becomes [HOME, Account, Wallet]. */
export function openWallet(tab?: WalletTab): void {
  if (!navigationRef.isReady()) return;
  navigationRef.dispatch(CommonActions.reset({ index: 2, routes: [{ name: HOME }, { name: 'Account' }, { name: 'Wallet', params: tab ? { tab } : undefined }] }));
}

export function goHome(): void {
  goSection(HOME);
}

export function goBack(): void {
  if (!navigationRef.isReady()) return;
  if (navigationRef.canGoBack()) navigationRef.goBack();
  else goHome();
}

/** The focused route name, kept in sync with the navigation state. */
export function useCurrentRoute(): RouteName | undefined {
  const [name, setName] = useState<RouteName | undefined>(() => (navigationRef.isReady() ? (navigationRef.getCurrentRoute()?.name as RouteName) : undefined));
  useEffect(() => {
    const update = () => setName(navigationRef.getCurrentRoute()?.name as RouteName | undefined);
    update();
    return navigationRef.addListener('state', update);
  }, []);
  return name;
}
