// Every NESAM Partner page. The five sections (Fleet · My Trips · Bookings · Earnings · Account) sit in the sidebar on wide
// screens and the bottom bar on phones. My Trips is the route "Bookings" and Bookings (open duties) the route "Trips".
// Account also leads to the wallet, notifications and the office call.
export type FleetTab = 'Vehicles' | 'Drivers';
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

  /** `plate`: the registration already typed (from Swap vehicle), so it is not typed again. */
  FleetAdd: { kind: 'vehicle' | 'driver'; plate?: string };
  Vehicle: { id: string };
  Driver: { id: string };
  Documents: undefined;

  Penalty: { id: string };
  Account: undefined;
  /** The wallet's own page, opened from Account. `tab` opens its activity on that tab. */
  Wallet: { tab?: WalletTab } | undefined;
  /** The NESAM Score page, opened from the strip on Profile. */
  Score: undefined;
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
