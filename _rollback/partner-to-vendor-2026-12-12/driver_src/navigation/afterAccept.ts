// Where the driver goes once a duty is accepted. A Local or Rental duty stays on the Drive tab (one that runs at once
// goes straight into its steps there); any other duty is sent on by the trip page to its card on My Trips.
// The id is the booking's document id: `bookingId` on an offer is the NT code shown to people.
import { openOnDrive } from '../services/driveTrip';
import type { MarketplaceOffer } from '../types/driver';
import { isLocalOrRental, isWantedNow } from '../utils/dispatch';
import { goTab } from './navItems';
import { navigationRef } from './navigationRef';

export function afterAccept(o: MarketplaceOffer) {
  if (!isLocalOrRental(o)) {
    if (navigationRef.isReady()) navigationRef.navigate('TripFlow', { bookingId: o.id });
    return;
  }
  if (isWantedNow(o, Date.now())) openOnDrive(o.id);
  goTab('Local');
}
