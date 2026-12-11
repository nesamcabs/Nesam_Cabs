// The account warnings of the Bookings page, as popups (AlertPopup) one at a time, as on NESAM Partner: a cash duty to pay
// for first, then the outstanding balance (owner-drivers; a fleet driver has no wallet). × hides the balance popup until
// the app is opened again; a cash duty to pay for returns each time the page is opened. A new penalty notice has its own
// popup for the whole app (MainNavigator).
import React, { useState } from 'react';
import { useDriverData } from '../../context/DriverData';
import { AlertPopup } from './AlertPopup';
import { DutyPayPopup, useDutyPayWaiting } from './DutyPay';
import { formatINR } from '../../utils/format';
import { navigationRef } from '../../navigation/navigationRef';

/** The balance popup was closed with × since the app was opened. */
let duesClosed = false;

export function AccountAlerts() {
  const { account, wallet } = useDriverData();
  const [payClosed, setPayClosed] = useState<string[]>([]);
  const paying = useDutyPayWaiting(payClosed);
  const [, redraw] = useState(0);
  const closeDues = () => {
    duesClosed = true;
    redraw((n) => n + 1);
  };

  if (paying) return <DutyPayPopup key={paying.id} trip={paying} onClose={() => setPayClosed((ids) => [...ids, paying.id])} />;
  if (!account.driver.vendorId && wallet.available < 0 && !duesClosed) {
    return (
      <AlertPopup
        icon="wallet-outline"
        title="Outstanding balance"
        amount={formatINR(Math.abs(wallet.available))}
        text="Cash fares you collected exceed your earnings. Upcoming earnings settle this first, or pay your dues now."
        button="Pay dues"
        onPress={() => {
          closeDues();
          if (navigationRef.isReady()) navigationRef.navigate('ProfileSection', { section: 'wallet' });
        }}
        onClose={closeDues}
      />
    );
  }
  return null;
}
