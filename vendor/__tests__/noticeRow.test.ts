// How a notice reads in the vendor Notifications list.
import { byDay, noticeRow } from '../src/utils/noticeRow';

const at = (iso: string) => new Date(iso).getTime();
const sent = at('2026-12-01T14:25:00+05:30');

describe('a notification row', () => {
  it('lays a new trip out as route, car, pickup and exact payout', () => {
    expect(noticeRow({ title: 'New trip available', message: 'Madurai → Salem · 01 Dec 2026, 02:55 PM · Sedan · payout ₹3,331.56', createdAtMs: sent }))
      .toEqual({ title: 'New trip available', route: { from: 'Madurai', to: 'Salem' }, detail: 'Sedan · Pickup 02:55 PM', amount: '₹3,331.56' });
  });

  it('names any other trip notice and keeps the pickup day when it is another day', () => {
    expect(noticeRow({ title: 'Trip assigned to your fleet', message: 'Ooty → Salem · 03 Dec 2026, 06:00 AM · SUV (CNG) · payout ₹4,481.70. Assign a driver and vehicle.', createdAtMs: sent }))
      .toEqual({ title: 'Trip assigned to your fleet', route: { from: 'Ooty', to: 'Salem' }, detail: 'Assigned · SUV (CNG) · Pickup 03 Dec, 06:00 AM',amount: '₹4,481.70' });
  });

  it('shows a closed local duty with the fare on the right and keeps the cash with the driver', () => {
    expect(noticeRow({ title: 'Local duty closed', message: 'Local duty in Local area closed: 0 orders · 0 km · fare ₹0 · cash with driver ₹0.', createdAtMs: sent }))
      .toEqual({ title: 'Local duty closed', detail: '0 orders · 0 km · cash ₹0', amount: '₹0' });
  });

  it.each([
    'TN 58 AB 1234 is ready for duty.',
    'Ravi took NTT-2026-000191 (Local) on local duty · Anna Nagar → KK Nagar · payout ₹180.',
  ])('shows any other message as sent: %s', (message) => {
    expect(noticeRow({ title: 'Notice', message, createdAtMs: sent })).toEqual({ title: 'Notice', detail: message, amount: '' });
  });

  it('files notices under Today, Yesterday, the date, then Earlier', () => {
    const list = ['2026-12-01T09:00:00+05:30', '2026-11-30T23:50:00+05:30', '2026-11-28T10:00:00+05:30'].map((d) => ({ createdAtMs: at(d) }));
    expect(byDay([...list, { createdAtMs: 0 }], sent).map((g) => g.day)).toEqual(['Today', 'Yesterday', '28 Nov 2026', 'Earlier']);
  });
});
