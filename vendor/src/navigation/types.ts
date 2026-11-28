// Every NESAM Partner page. The five sections (Fleet · My Trips · Bookings · Earnings · Account) sit in the sidebar on wide
// screens and the bottom bar on phones. My Trips is the route "Bookings" and Bookings (open duties) the route "Trips".
// Account also holds the wallet, notifications and the office call.
export type FleetTab = 'Vehicles' | 'Drivers' | 'Local duty';
export type BookingTab = 'Accepted' | 'Upcoming' | 'On Trip' | 'Completed' | 'Cancelled';
export type WalletTab = 'All' | 'Trips' | 'Payments' | 'Penalties' | 'Payouts';

export type RootStackParamList = {
  Trips: undefined;
  Bookings: { tab?: BookingTab } | undefined;
  /** `swap` is a timestamp: opening the Fleet page with it set opens the Swap panel (a new value reopens it). */
  Fleet: { tab?: FleetTab; swap?: number } | undefined;
  Earnings: undefined;

  MyBids: undefined;
  Duty: { id: string };
  Booking: { id: string };
  Assign: { id: string };
  DriverTripRequests: undefined;

  FleetAdd: { kind: 'vehicle' | 'driver' };
  Vehicle: { id: string };
  Driver: { id: string };
  /** One local duty (continuous local orders for a driver). */
  LocalShift: { id: string };
  Documents: undefined;

  Penalty: { id: string };
  /** `tab` opens the wallet's activity on that tab, directly under the balance. */
  Account: { tab?: WalletTab } | undefined;
  Business: undefined;
  Agreements: undefined;
  Alerts: undefined;
};

export type RouteName = keyof RootStackParamList;
export type Section = 'Bookings' | 'Fleet' | 'Trips' | 'Earnings' | 'Account';

declare global {
  // React Navigation's documented global typing hook.
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
