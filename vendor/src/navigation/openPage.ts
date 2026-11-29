// Where a notification's call-to-action (in-app popup, Alerts list or push tap) leads. Page names come from the server
// (functions notifications `cta.page`) and utils/notificationModel ctaOf.
import { goSection, navigationRef } from './navigationRef';

export function openPage(page: string, bookingId?: string): void {
  if (!navigationRef.isReady()) return;
  switch (page) {
    case 'market':
    case 'marketplace':
      return goSection('Trips');
    case 'bids':
      return navigationRef.navigate('MyBids');
    case 'trip':
    case 'trips':
    case 'booking':
    case 'booking-detail':
    case 'bookings':
      if (bookingId) return navigationRef.navigate('Booking', { id: bookingId });
      return goSection('Bookings');
    case 'assign':
      if (bookingId) return navigationRef.navigate('Assign', { id: bookingId });
      return goSection('Bookings', { tab: 'Accepted' });
    case 'driver-trip-requests':
      return navigationRef.navigate('DriverTripRequests');
    case 'wallet':
    case 'payouts':
      return goSection('Account');
    case 'earnings':
    case 'statements':
      return goSection('Earnings');
    case 'drivers':
      return goSection('Fleet', { tab: 'Drivers' });
    // Older notices about local duty, which drivers now run themselves: a driver's local orders are the fleet's trips.
    case 'local-duty':
    case 'local':
      return goSection('Bookings');
    case 'fleet':
    case 'vehicles':
      return goSection('Fleet', { tab: 'Vehicles' });
    case 'documents':
      return navigationRef.navigate('Documents');
    case 'links':
    case 'partner-links':
      return goSection('Fleet', { tab: 'Vehicles', swap: Date.now() });
    case 'profile':
    case 'account':
      return goSection('Account');
    case 'penalties':
      return goSection('Account', { tab: 'Penalties' });
    default:
      return navigationRef.navigate('Alerts');
  }
}
