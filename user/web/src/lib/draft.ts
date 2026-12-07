// The booking draft and its tab-lifetime persistence (kept free of React and Firebase so it can be tested).
import type { GeoPlace, PaymentMethod, TripType } from '@core/types';
import { isValidLatLng } from '@core/utils/geo';

export interface BookingDraft {
  pickup: GeoPlace | null;
  drop: GeoPlace | null;
  /** Ordered intermediate places for an outstation round trip. */
  stops: GeoPlace[];
  tripType: TripType;
  /** Pickup instant. Required to continue: every booking is an advance booking. */
  scheduledAt: Date | null;
  /** True only when the rider chose that pickup time. A time the form filled in itself (30 minutes from now) is worked
   *  out again each time a form opens, so it never stays behind the clock. */
  scheduleByRider: boolean;
  /** Round trips only: when the trip ends (billing counts Indian calendar dates from pickup to here). */
  tripEndAt: Date | null;
  /** Round trips: how many calendar days the trip lasts. The return time is never asked; the package decides it. */
  tripDays: number;
  /** True when `tripDays` was raised from 1 to 2 only because an overnight package was picked; the server is then still asked for 1 day. */
  daysAuto: boolean;
  /** Round trips (time-based): the package the rider picked ('same:eight' | 'same:five' | 'same:full' | 'next' | 'morning'); '' = the cheapest that fits. */
  timePackage: string;
  categoryId: string;
  /** The booking server records Cash or UPI. */
  payment: PaymentMethod;
  /** The booking's fuel. '' until one is chosen: the cab list then takes CNG wherever a CNG fare is offered. */
  fuelType: '' | 'cng' | 'diesel';
  /** A code the rider has applied (re-validated against every fare). */
  promoCode: string;
  notes: string;
  roofCarrier: boolean;
  pets: boolean;
  waSame: boolean;
  waCode: string;
  waNumber: string;
  email: string;
  /** The booker's name (prefilled from the profile; a different name is sent inside the notes). */
  customerName: string;
  /** Booking for someone else: who travels (sent to the server inside the notes). */
  forOther: boolean;
  passengerName: string;
  passengerMobile: string;
  /** Dial code of the passenger's number; '+91' unless another is picked. */
  passengerCode: string;
  /** Airport transfers: optional flight number (sent inside the notes). */
  flight: string;
  /** Local Rental package hours; null = the shortest package each car offers. */
  rentalHours: number | null;
  /** A Multicity tour: a Round Trip through several cities (the stops), priced from the Multicity rates. */
  multicity: boolean;
  /**
   * Local / Rental on the phone map sheet: 'now' = ride now (the pickup is kept at the earliest time the server accepts),
   * 'later' = a scheduled date and time. '' everywhere else (the other forms always ask for a date and time).
   */
  pickupWhen: '' | 'now' | 'later';
}

/** Local Rental packages the booking server offers (each car shows which it can book). */
export const RENTAL_PACKAGE_HOURS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

export const EMPTY_DRAFT: BookingDraft = {
  pickup: null,
  drop: null,
  stops: [],
  tripType: 'One Way',
  scheduledAt: null,
  scheduleByRider: false,
  tripEndAt: null,
  tripDays: 1,
  daysAuto: false,
  timePackage: '',
  categoryId: '',
  payment: 'Cash',
  fuelType: '',
  promoCode: '',
  notes: '',
  roofCarrier: false,
  pets: false,
  waSame: true,
  waCode: '+91',
  waNumber: '',
  email: '',
  customerName: '',
  forOther: false,
  passengerName: '',
  passengerMobile: '',
  passengerCode: '+91',
  flight: '',
  rentalHours: null,
  multicity: false,
  pickupWhen: '',
};

const STORAGE_KEY = 'nesam.booking.v1';

function validPlace(p: unknown): GeoPlace | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  if (!isValidLatLng(o as { lat?: number; lng?: number }) || typeof o.name !== 'string') return null;
  return {
    id: String(o.id ?? 'draft'),
    name: o.name,
    address: String(o.address ?? o.name),
    type: (o.type as GeoPlace['type']) ?? 'other',
    lat: o.lat as number,
    lng: o.lng as number,
  };
}

export function loadDraft(): BookingDraft {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_DRAFT;
    const d = JSON.parse(raw) as Record<string, unknown>;
    const at = typeof d.scheduledAt === 'string' ? new Date(d.scheduledAt) : null;
    const endAt = typeof d.tripEndAt === 'string' ? new Date(d.tripEndAt) : null;
    const scheduled = at && !Number.isNaN(at.getTime()) && at.getTime() > Date.now() ? at : null;
    return {
      ...EMPTY_DRAFT,
      pickup: validPlace(d.pickup),
      drop: validPlace(d.drop),
      stops: Array.isArray(d.stops) ? d.stops.map(validPlace).filter((p): p is GeoPlace => p !== null).slice(0, 8) : [],
      tripType: (['One Way', 'Round Trip', 'Local Rental', 'Airport Taxi'] as const).includes(d.tripType as TripType)
        ? (d.tripType as TripType)
        : 'One Way',
      // A schedule that has already passed is dropped rather than kept as a blocker.
      scheduledAt: scheduled,
      scheduleByRider: !!scheduled && d.scheduleByRider === true,
      // The end only makes sense after a still-valid pickup.
      tripDays: typeof d.tripDays === 'number' && Number.isInteger(d.tripDays) && d.tripDays >= 1 && d.tripDays <= 60 ? d.tripDays : 1,
      daysAuto: d.daysAuto === true,
      timePackage: typeof d.timePackage === 'string' && /^(same:(five|eight|full)|next|morning)$/.test(d.timePackage) ? d.timePackage : '',
      tripEndAt: scheduled && endAt && !Number.isNaN(endAt.getTime()) && endAt.getTime() >= scheduled.getTime() ? endAt : null,
      categoryId: typeof d.categoryId === 'string' ? d.categoryId : '',
      payment: d.payment === 'UPI' ? 'UPI' : 'Cash',
      fuelType: d.fuelType === 'cng' || d.fuelType === 'diesel' ? d.fuelType : '',
      promoCode: typeof d.promoCode === 'string' ? d.promoCode : '',
      notes: typeof d.notes === 'string' ? d.notes.slice(0, 300) : '',
      roofCarrier: d.roofCarrier === true,
      pets: d.pets === true,
      waSame: d.waSame !== false,
      waCode: typeof d.waCode === 'string' ? d.waCode : '+91',
      waNumber: typeof d.waNumber === 'string' ? d.waNumber : '',
      email: typeof d.email === 'string' ? d.email : '',
      customerName: typeof d.customerName === 'string' ? d.customerName.slice(0, 60) : '',
      forOther: d.forOther === true,
      passengerName: typeof d.passengerName === 'string' ? d.passengerName.slice(0, 60) : '',
      passengerMobile: typeof d.passengerMobile === 'string' ? d.passengerMobile.slice(0, 16) : '',
      passengerCode: typeof d.passengerCode === 'string' && /^\+\d{1,4}$/.test(d.passengerCode) ? d.passengerCode : '+91',
      flight: typeof d.flight === 'string' ? d.flight.slice(0, 12) : '',
      rentalHours: typeof d.rentalHours === 'number' && RENTAL_PACKAGE_HOURS.includes(d.rentalHours) ? d.rentalHours : null,
      multicity: d.multicity === true && d.tripType === 'Round Trip',
      pickupWhen: d.pickupWhen === 'now' || d.pickupWhen === 'later' ? d.pickupWhen : '',
    };
  } catch {
    return EMPTY_DRAFT;
  }
}

export function saveDraft(d: BookingDraft): void {
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...d, scheduledAt: d.scheduledAt?.toISOString() ?? null, tripEndAt: d.tripEndAt?.toISOString() ?? null }),
    );
  } catch {
    /* storage unavailable (private mode): the draft just lives in memory */
  }
}
