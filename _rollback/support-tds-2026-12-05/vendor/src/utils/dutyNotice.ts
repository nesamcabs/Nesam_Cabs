// A duty notification's message, read back into its parts so the popup can set them out like a duty card. The server writes it as
//   "Ooty → Salem · 28 Nov 2026, 04:20 PM · HATCHBACK (CNG) · payout ₹3,051.60[. Assign a driver and vehicle.]"
// (functions/src/marketplace.ts). Any other message is shown as it is. Pure functions only.

export interface DutyNotice {
  from: string;
  to: string;
  /** "04:20 PM" and "28 Nov 2026"; both '' when the message has no pickup time. */
  time: string;
  date: string;
  vehicle: string;
  fuel: '' | 'CNG' | 'Diesel / Petrol';
  /** "₹3,051.60". */
  payout: string;
  /** What the message asks for after the payout ("Assign a driver and vehicle."). */
  note: string;
}

const WHEN = /^(\d{1,2} [A-Za-z]{3,9} \d{4}),\s*(\d{1,2}:\d{2}\s*[AP]M)$/i;

export function parseDutyNotice(message: string): DutyNotice | null {
  const parts = (message || '').split(' · ').map((p) => p.trim()).filter(Boolean);
  const route = (parts[0] ?? '').split(' → ');
  const paid = parts.length > 1 ? /^payout\s+(₹[\d,]+(?:\.\d+)?)(?:\.\s*(.*))?$/i.exec(parts[parts.length - 1]) : null;
  if (route.length !== 2 || !route[0] || !route[1] || !paid) return null;
  const middle = parts.slice(1, -1);
  const when = middle.map((p) => WHEN.exec(p)).find(Boolean);
  const car = middle.filter((p) => !WHEN.test(p)).join(' · ');
  const vehicle = car.replace(/\s*\(CNG\)\s*$/i, '').trim();
  return {
    from: route[0], to: route[1], time: when?.[2] ?? '', date: when?.[1] ?? '',
    // The server marks a CNG booking; every other one takes a petrol or diesel car.
    vehicle, fuel: !car ? '' : /\(CNG\)\s*$/i.test(car) ? 'CNG' : 'Diesel / Petrol',
    payout: paid[1], note: (paid[2] ?? '').trim(),
  };
}
