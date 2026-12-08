// The account warnings of a page, as popups (AlertPopup) one at a time: a cash duty to pay for first, then the outstanding
// balance. A new penalty notice has its own popup for the whole app (PenaltyAckModal in MainNavigator). × hides the balance
// popup until the app is opened again; a cash duty to pay for returns each time the page is opened.
import React, { useState } from 'react';
import { useVendorData } from '../context/VendorData';
import { AlertPopup } from './AlertPopup';
import { DutyPayPopup, useDutyPayWaiting } from './DutyPay';
import { rupees } from './kit/format';
import { openWallet } from '../navigation/navigationRef';

/** The balance popup was closed with × since the app was opened. */
let duesClosed = false;

export function AccountAlerts() {
  const d = useVendorData();
  const [payClosed, setPayClosed] = useState<string[]>([]);
  const paying = useDutyPayWaiting(payClosed);
  const [, redraw] = useState(0);
  const closeDues = () => {
    duesClosed = true;
    redraw((n) => n + 1);
  };

  if (paying) return <DutyPayPopup key={paying.id} booking={paying} onClose={() => setPayClosed((ids) => [...ids, paying.id])} />;
  if (d.wallet.available < 0 && !duesClosed) {
    return (
      <AlertPopup
        icon="wallet-outline"
        title="Outstanding balance"
        amount={rupees(Math.abs(d.wallet.available))}
        text="Upcoming earnings settle this first, or pay your dues now."
        button="Pay dues"
        onPress={() => {
          closeDues();
          openWallet();
        }}
        onClose={closeDues}
      />
    );
  }
  return null;
}
