// The booking being put together across the three booking steps
// (Plan journey → Choose your ride → Review & book), plus the live data every
// step prices with: bookable categories, the global fare adjustment and coupons.
// Subscribed once for the session so moving between steps never re-reads them.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Coupon, GeoPlace, RideCategory, RouteInfo, TripType } from '../types';
import { useServerQuotes, type ServerQuoteState } from '../hooks/useServerQuotes';
import { scheduleProblem } from '../utils/bookingRules';
import { requestedTripDays, timePackageView, type TimePackageView } from '../utils/timePackages';
import type { HillStationInfo, ServerTimePackage } from '../services/quoteService';
import {
  subscribeToCoupons,
  subscribeToFareAdjustment,
  subscribeToRideCategories,
  type FareAdjustment,
  type RideCategoryStatus,
} from '../services/pricingService';

export interface BookingDraft {
  roofCarrier: boolean;
  pets: boolean;
  pickup: GeoPlace | null;
  drop: GeoPlace | null;
  /** Ordered intermediate places for an outstation round trip. */
  stops: GeoPlace[];
  tripType: TripType;
  /** Pickup instant; required — every booking is an advance booking. */
  scheduledAt: Date | null;
  /** 'now' only when the rider chose Ride Now for this pickup; any other pickup time is one they scheduled. */
  pickupChoice?: 'now' | 'scheduled';
  /** Round trips: when the trip ends (billing counts Indian calendar dates from pickup to here). */
  tripEndAt: Date | null;
  /** Round trips: how many calendar days the trip lasts (the return time is never asked; the package decides it). */
  tripDays: number;
  /** True when `tripDays` was raised from 1 to 2 only because an overnight package was picked; the server is then still asked for 1 day. */
  daysAuto: boolean;
  /** Round trips (time-based): the package picked — 'same:eight' | 'same:five' | 'same:full' | 'next' | 'morning'; '' = the cheapest that fits. */
  timePackage: string;
  categoryId: string;
  /** Airport transfers: which way the customer travels (UI only; the airport place carries type 'airport'). */
  airportDirection: 'to' | 'from';
  /** Airport transfers: optional flight number, sent in the booking notes. */
  flightNumber: string;
  /** A promo code the rider applied. The booking server checks it with every quote, so the fare shown is the fare booked. */
  promoCode: string;
  /** Local Rental package hours; null = the shortest package each car offers. */
  rentalHours: number | null;
  /** The fuel the rider picked ('cng' is priced on a vehicle's CNG rate card where one is saved); '' until they pick one. */
  fuelType: '' | 'cng' | 'diesel';
  /** A Multicity tour: booked as a Round Trip through its cities and priced from the Multicity rates. */
  multicity: boolean;
}

/** The services in the bottom navigation. Multicity has no booking contract on the server yet. */
export type HomeService = 'airport' | 'multicity' | 'outstation' | 'rental';

export const SERVICE_TRIP_TYPE: Record<Exclude<HomeService, 'multicity' | 'outstation'>, TripType> = {
  airport: 'Airport Taxi',
  rental: 'Local Rental',
};

export function serviceOfTripType(t: TripType): HomeService {
  return t === 'Airport Taxi' ? 'airport' : t === 'Local Rental' ? 'rental' : 'outstation';
}

interface BookingDraftValue {
  draft: BookingDraft;
  /** The service selected in the bottom navigation. */
  service: HomeService;
  /** Switch service; outstation restores the last One Way / Round Trip choice. */
  setService: (s: HomeService) => void;
  /** Merge a change; pass a function to decide from the current draft. */
  update: (patch: Partial<BookingDraft> | ((d: BookingDraft) => Partial<BookingDraft>)) => void;
  /** Clears the destination, schedule and ride choice after a booking (pickup is kept). */
  reset: () => void;
  /** The route for the current pickup → drop, once computed. */
  route: RouteInfo | null;
  setRoute: (key: string, route: RouteInfo) => void;
  routeKey: string;
  categories: RideCategory[];
  categoryStatus: RideCategoryStatus;
  adjustment: FareAdjustment | null;
  coupons: Coupon[];
  /** The booking server's own quotes for this trip — the only fare that can be booked. With a package picked, each vehicle's fare is that package's. */
  serverQuote: ServerQuoteState;
  /** Time-based round trip packages offered (for the chosen vehicle), the one in force, and the notices that go with them. */
  packages: ServerTimePackage[];
  selectedPackage: ServerTimePackage | null;
  autoDays: boolean;
  customQuote: boolean;
  /** Hill stations found on the pickup, stops and drop. */
  hillStations: HillStationInfo[];
}

const Ctx = createContext<BookingDraftValue | null>(null);

export function useBookingDraft(): BookingDraftValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('BookingDraftProvider is missing');
  return v;
}

export const routeKeyOf = (pickup: GeoPlace | null, drop: GeoPlace | null) => (pickup && drop ? `${pickup.lat},${pickup.lng}>${drop.lat},${drop.lng}` : '');

/** `authKey` changes when the rider signs in or out, so the live price lists are read again with their new access (the draft itself is kept). */
export function BookingDraftProvider({ authKey = '', children }: { authKey?: string; children: React.ReactNode }) {
  const [draft, setDraft] = useState<BookingDraft>({
    pickup: null,
    drop: null,
    stops: [],
    tripType: 'One Way',
    scheduledAt: null,
    tripEndAt: null,
    tripDays: 1,
    daysAuto: false,
    timePackage: '',
    categoryId: '',
    airportDirection: 'to',
    flightNumber: '',
    roofCarrier: false,
    pets: false,
    promoCode: '',
    rentalHours: null,
    fuelType: '',
    multicity: false,
  });
  const [service, setServiceState] = useState<HomeService>('outstation');
  const lastOutstation = useRef<TripType>('One Way');
  // A route is tagged with the endpoints it was computed for; any other is stale.
  const [routeState, setRouteState] = useState<{ key: string; info: RouteInfo } | null>(null);
  const [categories, setCategories] = useState<RideCategory[]>([]);
  const [categoryStatus, setCategoryStatus] = useState<RideCategoryStatus>('loading');
  const [adjustment, setAdjustment] = useState<FareAdjustment | null>(null);
  const [coupons, setCoupons] = useState<Coupon[]>([]);

  useEffect(
    () =>
      subscribeToRideCategories((cats, status) => {
        setCategories(cats);
        setCategoryStatus(status);
        // Keep the rider's choice while it is still bookable; otherwise pre-select one.
        setDraft((d) => (cats.some((c) => c.id === d.categoryId) ? d : { ...d, categoryId: cats[Math.min(1, cats.length - 1)]?.id ?? '' }));
      }),
    [authKey],
  );
  useEffect(() => subscribeToFareAdjustment(setAdjustment), [authKey]);
  useEffect(() => subscribeToCoupons(setCoupons), [authKey]);

  const update = useCallback(
    (patch: Partial<BookingDraft> | ((d: BookingDraft) => Partial<BookingDraft>)) =>
      setDraft((d) => {
        const part = typeof patch === 'function' ? patch(d) : patch;
        // A new pickup time is a scheduled one unless the change says it is a Ride Now.
        const next: BookingDraft = { ...d, ...part, ...('scheduledAt' in part && !part.pickupChoice ? { pickupChoice: 'scheduled' as const } : {}) };
        if (next.tripType === 'One Way' || next.tripType === 'Round Trip') lastOutstation.current = next.tripType;
        return next;
      }),
    [],
  );
  const setService = useCallback((s: HomeService) => {
    setServiceState(s);
    if (s === 'multicity') return;
    const tripType = s === 'outstation' ? lastOutstation.current : SERVICE_TRIP_TYPE[s];
    // A Multicity tour left on the draft must not leak into the Round Trip or One Way form: its cities and its flag are cleared.
    setDraft((d) => (d.multicity
      ? { ...d, multicity: false, stops: [], tripType, tripEndAt: tripType === 'Round Trip' ? d.tripEndAt : null, timePackage: '', tripDays: 1, daysAuto: false }
      : d.tripType === tripType ? d : { ...d, tripType }));
  }, []);
  const reset = useCallback(() => {
    lastOutstation.current = 'One Way';
    setServiceState('outstation');
    setDraft((d) => ({ ...d, drop: null, stops: [], scheduledAt: null, tripEndAt: null, tripDays: 1, daysAuto: false, timePackage: '', tripType: 'One Way', flightNumber: '', airportDirection: 'to', promoCode: '', roofCarrier: false, pets: false, rentalHours: null, fuelType: '', multicity: false, pickupChoice: 'scheduled' }));
  }, []);
  const setRoute = useCallback((key: string, info: RouteInfo) => setRouteState({ key, info }), []);

  const routeKey = routeKeyOf(draft.pickup, draft.drop);
  const route = routeKey && routeState?.key === routeKey ? routeState.info : null;

  const quoteRequest = useMemo(() => {
    const { pickup, drop, scheduledAt, tripEndAt, tripType, promoCode } = draft;
    if (!pickup || !drop || !scheduledAt || scheduleProblem(scheduledAt)) return null;
    if (tripType === 'Round Trip' && (!tripEndAt || tripEndAt.getTime() < scheduledAt.getTime())) return null;
    return {
      pickup: { id: pickup.id, name: pickup.name, address: pickup.address, lat: pickup.lat, lng: pickup.lng, type: pickup.type },
      drop: { id: drop.id, name: drop.name, address: drop.address, lat: drop.lat, lng: drop.lng, type: drop.type },
      stops: tripType === 'Round Trip' ? draft.stops.map((p) => ({ id: p.id, name: p.name, address: p.address, lat: p.lat, lng: p.lng, type: p.type })) : [],
      tripType: draft.multicity && tripType === 'Round Trip' ? ('Multicity' as const) : tripType,
      scheduledAt: scheduledAt.toISOString(),
      tripEndAt: tripType === 'Round Trip' && tripEndAt ? tripEndAt.toISOString() : null,
      tripDays: tripType === 'Round Trip' && !draft.multicity ? requestedTripDays(draft) : null,
      addOns: { roofCarrier: draft.roofCarrier, pets: draft.pets },
      couponCode: promoCode || '',
      rentalHours: tripType === 'Local Rental' ? draft.rentalHours : null,
    };
  }, [draft]);
  const rawQuote = useServerQuotes(quoteRequest);
  // A package picked on the Choose screen decides each vehicle's fare; every screen below reads it as the vehicle's fare.
  const view = useMemo<TimePackageView>(() => timePackageView(rawQuote.data, draft.timePackage, draft.categoryId), [rawQuote.data, draft.timePackage, draft.categoryId]);
  const serverQuote = useMemo<ServerQuoteState>(() => ({ ...rawQuote, data: view.data }), [rawQuote, view.data]);

  // Auto-Days sync (Customer UX v8): choosing an overnight package (Morning Return, Next-Day Return) when fewer days were asked for makes
  // the trip that many days, in the form and the summary together. Those auto days follow the package both ways (the server is still asked
  // for the rider's own 1 day, so the same-day packages stay available and an earlier pickup returns the trip to 1 day); days the rider
  // chose themselves are never cut back (3 or more days are never reduced to 2).
  const picked = view.selected;
  useEffect(() => {
    if (draft.tripType !== 'Round Trip' || draft.multicity || !draft.scheduledAt || !picked) return;
    const start = draft.scheduledAt;
    const endFor = (days: number) => new Date(start.getTime() + (days - 1) * 86_400_000);
    if (draft.daysAuto) {
      if (picked.days <= 1) update({ tripDays: 1, daysAuto: false, tripEndAt: endFor(1) });
      else if (picked.days !== draft.tripDays) update({ tripDays: picked.days, tripEndAt: endFor(picked.days) });
      return;
    }
    if (picked.days > draft.tripDays) update({ tripDays: picked.days, daysAuto: draft.tripDays === 1, timePackage: picked.id, tripEndAt: endFor(picked.days) });
  }, [picked?.id, picked?.days, draft.tripDays, draft.daysAuto, draft.tripType, draft.multicity, draft.scheduledAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo<BookingDraftValue>(
    () => ({ draft, service, setService, update, reset, route, setRoute, routeKey, categories, categoryStatus, adjustment, coupons, serverQuote, packages: view.packages, selectedPackage: view.selected, autoDays: view.autoDays, customQuote: view.customQuote, hillStations: view.hillStations }),
    [draft, service, setService, update, reset, route, setRoute, routeKey, categories, categoryStatus, adjustment, coupons, serverQuote, view],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
