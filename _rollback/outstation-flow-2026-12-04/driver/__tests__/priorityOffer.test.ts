// Driver Priority Dispatch offers (dispatch_offers) as duty cards: the stage, the server deadline for the countdown and the
// status the Bookings page uses ("Duty already taken" for Taken). The server decides everything; this only reads it.
import { mapDispatchOffer } from '../src/services/driverService';

const ts = (ms: number) => ({ toDate: () => new Date(ms) });

describe('priority offers on the duty list', () => {
  const card = { bookingId: 'NSM1001', pickup: { address: 'Theni', lat: 10.01, lng: 77.47 }, drop: { address: 'Madurai' }, offeredPayout: 2000, vehicleCategory: 'Sedan', mode: 'accept_offer', tripType: 'One Way', service: 'Outstation', pickupAt: ts(Date.parse('2026-12-01T04:30:00Z')) };

  it('carries the first-stage deadline from the server, the stage and the status', () => {
    const o = mapDispatchOffer({ bookingId: 'bk1', driverId: 'dA', cycle: 2, stage: 1, status: 'Offered', firstStageEndsAt: ts(1_800_000_000_000), updatedAt: ts(1_799_999_970_000), offer: card });
    expect(o?.id).toBe('bk1');
    expect(o?.bookingId).toBe('NSM1001');
    expect(o?.offeredPayout).toBe(2000);
    expect(o?.priority).toEqual({ stage: 1, endsAtMs: 1_800_000_000_000, status: 'Offered', cycle: 2 });
  });

  it('an opened duty is stage 2; an unknown status is treated as withdrawn; a record without its card is ignored', () => {
    expect(mapDispatchOffer({ bookingId: 'bk1', stage: 2, status: 'Taken', offer: card })?.priority?.stage).toBe(2);
    expect(mapDispatchOffer({ bookingId: 'bk1', stage: 1, status: 'Weird', offer: card })?.priority?.status).toBe('Withdrawn');
    expect(mapDispatchOffer({ bookingId: 'bk1', stage: 1, status: 'Offered' })).toBeNull();
  });
});
