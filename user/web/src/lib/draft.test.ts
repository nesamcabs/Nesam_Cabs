import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_DRAFT, loadDraft, saveDraft } from './draft';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

const place = (name: string, lat: number, lng: number) => ({ id: name, name, address: `${name}, India`, type: 'other' as const, lat, lng });

describe('booking draft persistence', () => {
  beforeEach(() => {
    (globalThis as unknown as { sessionStorage: MemoryStorage }).sessionStorage = new MemoryStorage();
  });
  afterEach(() => {
    delete (globalThis as unknown as { sessionStorage?: MemoryStorage }).sessionStorage;
  });

  it('starts empty and keeps what the rider entered across a reload', () => {
    expect(loadDraft()).toEqual(EMPTY_DRAFT);
    const later = new Date(Date.now() + 3 * 3600000);
    saveDraft({ ...EMPTY_DRAFT, pickup: place('Theni', 10.01, 77.47), drop: place('Madurai', 9.92, 78.12), tripType: 'Round Trip', scheduledAt: later, categoryId: 'sedan', payment: 'UPI', promoCode: 'WELCOME50', notes: 'Gate 2' });
    const back = loadDraft();
    expect(back.pickup?.name).toBe('Theni');
    expect(back.drop?.lat).toBeCloseTo(9.92);
    expect(back.tripType).toBe('Round Trip');
    expect(back.scheduledAt?.getTime()).toBe(later.getTime());
    expect(back.payment).toBe('UPI');
    expect(back.promoCode).toBe('WELCOME50');
    expect(back.notes).toBe('Gate 2');

    saveDraft({ ...EMPTY_DRAFT, tripType: 'Local Rental' });
    expect(loadDraft().tripType).toBe('Local Rental');

    saveDraft({ ...EMPTY_DRAFT, tripType: 'Airport Taxi' });
    expect(loadDraft().tripType).toBe('Airport Taxi');
  });

  it('drops a schedule that has already passed and places without coordinates', () => {
    sessionStorage.setItem(
      'nesam.booking.v1',
      JSON.stringify({ scheduledAt: new Date(Date.now() - 60000).toISOString(), pickup: { name: 'Nowhere', lat: 0, lng: 0 }, drop: { name: 'Bad' }, payment: 'Card' }),
    );
    const d = loadDraft();
    expect(d.scheduledAt).toBeNull();
    expect(d.pickup).toBeNull();
    expect(d.drop).toBeNull();
    // Only Cash and UPI are recorded by the booking server.
    expect(d.payment).toBe('Cash');
  });

  it('keeps a separate WhatsApp contact across reloads and restores the same-number choice', () => {
    saveDraft({ ...EMPTY_DRAFT, waSame: false, waCode: '+44', waNumber: '7700900123' });
    expect(loadDraft()).toMatchObject({ waSame: false, waCode: '+44', waNumber: '7700900123' });
    saveDraft({ ...loadDraft(), waSame: true });
    expect(loadDraft().waSame).toBe(true);
  });

  it('preserves paid travel add-on choices across a reload and clears them for a new trip', () => {
    saveDraft({ ...EMPTY_DRAFT, roofCarrier: true, pets: true });
    expect(loadDraft()).toMatchObject({ roofCarrier: true, pets: true });
    saveDraft({ ...EMPTY_DRAFT });
    expect(loadDraft()).toMatchObject({ roofCarrier: false, pets: false });
  });

  it('keeps every rental duration from 1 through 15 across reloads', () => {
    for (let rentalHours = 1; rentalHours <= 15; rentalHours++) {
      saveDraft({ ...EMPTY_DRAFT, tripType: 'Local Rental', rentalHours });
      expect(loadDraft().rentalHours).toBe(rentalHours);
    }
  });

  it('survives corrupt storage', () => {
    sessionStorage.setItem('nesam.booking.v1', '{not json');
    expect(loadDraft()).toEqual(EMPTY_DRAFT);
  });
});

describe('fuel on the booking draft', () => {
  beforeEach(() => {
    (globalThis as unknown as { sessionStorage: MemoryStorage }).sessionStorage = new MemoryStorage();
  });
  afterEach(() => {
    delete (globalThis as unknown as { sessionStorage?: MemoryStorage }).sessionStorage;
  });

  it('starts with no fuel picked, keeps a picked Diesel or CNG across a reload, and invents none', () => {
    expect(EMPTY_DRAFT.fuelType).toBe('');
    for (const fuelType of ['diesel', 'cng', ''] as const) {
      saveDraft({ ...EMPTY_DRAFT, fuelType });
      expect(loadDraft().fuelType).toBe(fuelType);
    }
    sessionStorage.setItem('nesam.booking.v1', JSON.stringify({ fuelType: 'petrol' }));
    expect(loadDraft().fuelType).toBe('');
  });
});
