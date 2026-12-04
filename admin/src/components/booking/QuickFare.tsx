import { categoryCarName } from "../../domain/categoryLabel";
import { serviceLabel } from "../../domain/serviceNames";
import { localOnlyClassOf } from "../../domain/localPricing";
import DateTime12Input from "../DateTime12Input";
import { useEffect, useId, useMemo, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { MasterLocation, TravelService, VehicleCategory } from "../../types";
import { subscribeLocations, subscribeServices, subscribeVehicleCategories } from "../../services/adminFirestoreService";
import {
  bookableCategories, bookableLocations, emptyManualBooking, newRequestId, pointFromLocation, quoteAdminBooking,
  type FareQuote, type ManualBookingForm,
} from "../../services/adminBookingService";
import { ActionError } from "../../services/callables";
import { mainCityPlaces, placeDetail, placeLabel, searchPlaces, type LatLng, type PlaceResult } from "../../services/geoService";
import { nearestMainCity } from "../../services/mainCities";
import { saveEnquiry, type Enquiry } from "../../services/enquiryService";
import MapLocationPicker, { type PickedPoint } from "../MapLocationPicker";
import { Modal } from "../Feedback";
import { Button, Icon } from "../ui";
import type { IconName } from "../ui/Icon";
import { FareBreakupCard } from "./Enquiries";
import { addDaysISO, isoDateIST, ROUND_TRIP_MAX_DAYS } from "../../utils/time";
import { DateField, DayChip, TimeField } from "../DateTimePicker";
import { refDateTime, rupee } from "../../domain/officeStage";
import { subscribeBusinessAccounts, type BusinessAccount } from "../../services/businessService";
import { displayName } from "../../utils/displayFormat";

/** The trip half of a booking: everything the estimate depends on, no customer details. */
export interface QuickTrip {
  businessId: string;
  serviceId: string;
  tripType: ManualBookingForm["tripType"] | "Local Rental" | "Airport Taxi";
  /** A Multicity trip: priced and booked as a Round Trip, but chosen and named as Multicity. */
  multicity?: boolean;
  /** A pickup and drop inside one city: a One Way trip priced from that city's Local Pickup & Drop fare. */
  local?: boolean;
  pickupText: string;
  dropText: string;
  pickup: PickedPoint | null;
  drop: PickedPoint | null;
  /** Round trips: intermediate stops, in order. A stop with no point yet is not priced. */
  stops?: { text: string; point: PickedPoint | null }[];
  date: string;
  time: string;
  /** Round trips: how many days the trip lasts. It ends on the last day, at the pickup time. */
  days: number;
  rentalHours?: number;
  /** Airport transfers: whether the airport is the drop ("to") or the pickup ("from"). */
  airportDirection: "to" | "from";
  /** Extras & terms the office records with the booking. */
  hill: boolean;
  carrier: boolean;
  pets?: boolean;
  /** Priced on the class's CNG rate card instead of the standard (Diesel / Petrol) rate; only vehicles that offer CNG. */
  fuel?: "cng" | "diesel";
  waitingMin: string;
  priceEntered: "Excluding GST" | "Including GST";
}

export const emptyTrip = (): QuickTrip => ({
  businessId: "", serviceId: "", tripType: "One Way", pickupText: "", dropText: "", pickup: null, drop: null, stops: [],
  date: isoDateIST(new Date(Date.now() + 86400000)), time: "08:00", days: 1, rentalHours: 1, airportDirection: "to",
  hill: false, carrier: false, pets: false, waitingMin: "0", priceEntered: "Excluding GST",
});

export interface CategoryEstimate {
  category: VehicleCategory;
  quote: FareQuote | null;
  error: string | null;
}

/** Local "YYYY-MM-DDTHH:mm" India time → the value the booking form expects. */
export const tripPickupAt = (t: QuickTrip) => (t.date && t.time ? `${t.date}T${t.time}` : "");
// A Multicity quote has no return date: it is priced for the pickup day.
export const tripEndAt = (t: QuickTrip) => (t.tripType !== "Round Trip" ? "" : t.multicity && t.date ? `${t.date}T23:59` : t.date && t.time ? `${addDaysISO(t.date, Math.max(1, t.days) - 1)}T${t.time}` : "");

/** The chosen stops of a round trip or Multicity tour, in order. */
export const roundStopPoints = (t: QuickTrip): PickedPoint[] =>
  (t.tripType === "Round Trip" || t.tripType === "Multicity" || t.multicity) ? (t.stops ?? []).flatMap((s) => (s.point ? [s.point] : [])) : [];

/** The booking-form view of a trip (customer fields left empty for a quote). */
export function tripToForm(t: QuickTrip, categoryId: string, base: ManualBookingForm = emptyManualBooking()): ManualBookingForm {
  const isMulti = t.tripType === "Multicity" || t.multicity === true;
  return {
    ...base,
    serviceId: t.serviceId,
    pickup: t.pickup,
    drop: t.drop,
    stops: roundStopPoints(t),
    categoryId,
    rentalHours: t.tripType === "Local Rental" ? (t.rentalHours ?? 1) : undefined,
    addOns: { roofCarrier: t.carrier, pets: t.pets === true },
    fuelType: t.fuel,
    tripType: isMulti ? "Multicity" : t.tripType,
    multicity: isMulti,
    tripDays: t.days,
    pickupAt: tripPickupAt(t),
    tripEndAt: tripEndAt(t),
  };
}

/** Pickup instant shown on cards. Inputs are India time. */
export function tripPickupDate(t: QuickTrip): Date | null {
  const v = tripPickupAt(t);
  return v ? new Date(Date.parse(`${v}:00Z`) - 330 * 60000) : null;
}

export function useQuickData() {
  const [services, setServices] = useState<TravelService[]>([]);
  const [locations, setLocations] = useState<MasterLocation[]>([]);
  const [categories, setCategories] = useState<VehicleCategory[]>([]);
  const [business, setBusiness] = useState<BusinessAccount[]>([]);
  useEffect(() => {
    const u = [subscribeServices(setServices), subscribeLocations(setLocations), subscribeVehicleCategories(setCategories), subscribeBusinessAccounts(setBusiness, () => undefined)];
    return () => u.forEach((x) => x());
  }, []);
  const activeServices = useMemo(() => services.filter((s) => s.status === "Active" && s.adminBookingEnabled !== false), [services]);
  const pickups = useMemo(() => bookableLocations(locations, "pickup"), [locations]);
  const drops = useMemo(() => bookableLocations(locations, "drop"), [locations]);
  const cats = useMemo(() => bookableCategories(categories).sort((a, b) => (a.displayOrder ?? 99) - (b.displayOrder ?? 99)), [categories]);
  return { services: activeServices, allServices: services, locations, pickups, drops, categories: cats, business: business.filter((b) => b.status === "Active") };
}
export type QuickData = ReturnType<typeof useQuickData>;

const locLabel = (l: MasterLocation) => [l.name, l.area && l.area !== l.name ? l.area : "", l.city && l.city !== l.name ? l.city : ""].filter(Boolean).join(", ");

/** The built-in services: the platform's trip types, offered before any configured service. */
export const TRIP_SERVICES: { key: string; tripType: QuickTrip["tripType"]; label: string; multicity?: boolean; local?: boolean }[] = [
  { key: "Pickup & Drop", tripType: "One Way", label: "Local", local: true },
  { key: "Local Rental", tripType: "Local Rental", label: "Rental" },
  { key: "One Way", tripType: "One Way", label: "One Way" },
  { key: "Round Trip", tripType: "Round Trip", label: "Round Trip" },
  // Multicity is priced from the Round Trip rates (the tariff inherits them), so it uses that trip type.
  { key: "Multicity", tripType: "Round Trip", label: "Multicity", multicity: true },
  { key: "Airport Taxi", tripType: "Airport Taxi", label: "Airport" },
];
/** The service record (Services page) behind each built-in trip type. */
const SERVICE_RECORD_TYPE: Record<string, string> = { "One Way": "One Way Taxi", "Round Trip": "Outstation Cab", Multicity: "Multicity", "Local Rental": "Local Rental", "Pickup & Drop": "Local Pickup & Drop", "Airport Taxi": "Airport Taxi" };
/** A built-in trip type is offered unless its service is switched off for the office on the Services page (no record yet = on). */
export const tripServiceOffered = (key: string, data: Pick<QuickData, "allServices">, current?: string): boolean => {
  if (key === current) return true;
  const rec = data.allServices.find((s) => s.serviceType === SERVICE_RECORD_TYPE[key]);
  return !rec || (rec.status === "Active" && rec.adminBookingEnabled !== false);
};
export const TRIP_OPTION = "trip:";
const TYPE_ICON: Record<string, IconName> = { "One Way": "arrow-right", "Round Trip": "arrow-left-right", Multicity: "route", "Local Rental": "clock", "Pickup & Drop": "map-pin", "Airport Taxi": "plane" };
/** A configured service's name reduced to the trip type it only renames ("Outstation Round Trip" -> roundtrip). */
const TRIP_TYPE_WORDS = new Set(["oneway", "roundtrip", "multicity", "rental", "pickupdrop", "airport"]);
export const isTripTypeAlias = (name: string) => TRIP_TYPE_WORDS.has(name.toLowerCase().replace(/[^a-z]/g, "").replace(/(outstation|taxi|transfer|tour|cabs?|hourly|local|service)/g, ""));
export const tripServiceLabel = (t: Pick<QuickTrip, "tripType" | "multicity" | "local">) => TRIP_SERVICES.find((x) => x.tripType === t.tripType && !!x.multicity === !!t.multicity && !!x.local === !!t.local)?.label ?? "One Way";
export const tripOptionKey = (t: Pick<QuickTrip, "tripType" | "multicity" | "local">) => (t.multicity ? "Multicity" : t.local && t.tripType === "One Way" ? "Pickup & Drop" : t.tripType);

/** Local rentals are priced to a city-disposal point beside the pickup, as the customer apps book them. */
const DISPOSAL_ID = "place-local-disposal";
const DISPOSAL_NAME = "Local City Disposal";
const disposalFor = (p: PickedPoint): PickedPoint => ({
  lat: p.lat + 0.04, lng: p.lng + 0.04, name: DISPOSAL_NAME, address: `${p.name} & City Limits (Within city disposal)`, type: "other", confirmed: true, placeId: DISPOSAL_ID,
});

/** A new pickup; a local rental's drop follows it. */
export const withPickup = (t: QuickTrip, pickup: PickedPoint | null, pickupText: string): Partial<QuickTrip> =>
  t.tripType === "Local Rental" ? { pickup, pickupText, drop: pickup ? disposalFor(pickup) : null, dropText: pickup ? DISPOSAL_NAME : "" } : { pickup, pickupText };

/** A new trip type. Only what it cannot use is cleared: the city-disposal drop outside a local rental. */
export function withTripType(t: QuickTrip, tripType: QuickTrip["tripType"]): Partial<QuickTrip> {
  if (tripType === "Local Rental") return { tripType, ...withPickup({ ...t, tripType }, t.pickup, t.pickupText) };
  return t.drop?.placeId === DISPOSAL_ID ? { tripType, drop: null, dropText: "" } : { tripType };
}

export const airportSide = (t: QuickTrip): "pickup" | "drop" => (t.airportDirection === "from" ? "pickup" : "drop");

/** Trip type implied by a service name (One Way / Round Trip / Local Rental / Airport). */
export function tripTypeForService(s?: TravelService): QuickTrip["tripType"] {
  const n = `${s?.name ?? ""} ${(s as { category?: string } | undefined)?.category ?? ""}`;
  if (/round/i.test(n)) return "Round Trip";
  if (/rental|hour/i.test(n)) return "Local Rental";
  if (/airport/i.test(n)) return "Airport Taxi";
  return "One Way";
}

/** Straight-line km between two points. */
const straightKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot((a.lat - b.lat) * 111.2, (a.lng - b.lng) * 111.2 * Math.cos((a.lat * Math.PI) / 180));

export function validateTrip(t: QuickTrip): string | null {
  if (!t.pickup) return "Select the locations and calculate the route, or record an authorised manual distance with a reason.";
  if (!t.drop) return "Select the locations and calculate the route, or record an authorised manual distance with a reason.";
  if (t.local && t.tripType === "One Way" && straightKm(t.pickup, t.drop) > 40) return "Local is for trips inside one city. For a longer trip choose Outstation.";
  if (!t.date || !t.time) return "Choose the pickup date and time.";
  const at = tripPickupDate(t);
  if (!at || at.getTime() < Date.now() + 30 * 60000) return "Pickup must be at least 30 minutes from now.";
  if (t.tripType === "Local Rental" && (!Number.isInteger(t.rentalHours ?? 1) || (t.rentalHours ?? 1) < 1 || (t.rentalHours ?? 1) > 15)) return "Choose rental hours from 1 to 15.";
  if (t.tripType === "Round Trip" && !t.multicity && (!(t.days >= 1) || t.days > ROUND_TRIP_MAX_DAYS)) return `Choose 1 to ${ROUND_TRIP_MAX_DAYS} days.`;
  if (t.tripType === "Round Trip" && !t.multicity && (t.stops ?? []).some((s) => !s.point)) return "Choose each stop on the map, or remove it.";
  if ((t.multicity || t.tripType === "Multicity") && (!t.stops?.length || t.stops.some((s) => !s.point))) return "Add at least one via-stop city for Multicity.";
  if (t.tripType === "Airport Taxi" && t[airportSide(t)]?.type !== "airport") return `Choose the airport as the ${airportSide(t)} for this transfer.`;
  return null;
}

/** Auto and Bike are local vehicles: listed for Local and Rental only, never for One Way, Round Trip, Multicity or Airport. */
export const vehiclesForTrip = (t: Pick<QuickTrip, "tripType" | "multicity" | "local">, categories: VehicleCategory[]) =>
  t.tripType === "Local Rental" || (t.tripType === "One Way" && t.local && !t.multicity) ? categories : categories.filter((c) => !localOnlyClassOf(c.name));

/** One quote per bookable category, in parallel. Each category that cannot be priced carries its error. */
export async function estimateAll(t: QuickTrip, categories: VehicleCategory[], channel?: "nesam" | "people_taxi" | "onewaycarrentals"): Promise<CategoryEstimate[]> {
  // On CNG only the cab types with CNG turned on are priced and listed; the others are left out, not shown as "unavailable".
  const forTrip = vehiclesForTrip(t, categories);
  const offered = t.fuel === "cng" ? forTrip.filter((c) => c.cngEnabled === true) : forTrip;
  return Promise.all(
    offered.map(async (category) => {
      try {
        const quote = await quoteAdminBooking({ ...tripToForm(t, category.id), ...(channel ? { channel } : {}) }, newRequestId(), { businessAccountId:t.businessId });
        return { category, quote, error: null };
      } catch (e) {
        return { category, quote: null, error: e instanceof ActionError ? e.message : "This category could not be priced." };
      }
    }),
  );
}

/** Breakup lines of a quote, in the reference order. */
export function breakupLines(q: FareQuote): { label: string; amount: number }[] {
  const f = q.quote;
  const lines: { label: string; amount: number }[] = [];
  const base = (f.baseFare || 0) + (f.distanceFare || 0) + (f.timeFare || 0) + (f.minimumFareAdjustment || 0);
  if (base) lines.push({ label: "Base fare", amount: base });
  if (f.driverAllowance) lines.push({ label: "Driver allowance", amount: f.driverAllowance });
  if (f.nightCharge) lines.push({ label: "Night charge", amount: f.nightCharge });
  if (f.peakCharge) lines.push({ label: "Peak-hour charge", amount: f.peakCharge });
  if (f.routeToll) lines.push({ label: "Route toll", amount: f.routeToll });
  if (f.airportEntry) lines.push({ label: "Airport entry charge", amount: f.airportEntry });
  if (f.globalAdjustment?.amount) lines.push({ label: f.globalAdjustment.name || "Fare adjustment", amount: f.globalAdjustment.direction === "decrease" ? -f.globalAdjustment.amount : f.globalAdjustment.amount });
  if (f.discount) lines.push({ label: "Discount", amount: -f.discount });
  return lines;
}

const partnerPayoutOf = (q: FareQuote | null) => {
  const p = (q as { pricing?: { partner?: { basePaise?: number } | null } } | null)?.pricing?.partner;
  return p?.basePaise ? Math.round(p.basePaise) / 100 : null;
};
const includedKmOf = (q: FareQuote | null) => {
  const p = (q as { pricing?: { includedKm?: number; quotedKm?: number } } | null)?.pricing;
  return p?.includedKm || p?.quotedKm || Math.round(q?.quote.distanceKm ?? 0);
};
const extraKmRateOf = (q: FareQuote | null) => {
  const p = (q as { pricing?: { extraKmRatePaise?: number } } | null)?.pricing;
  return p?.extraKmRatePaise ? p.extraKmRatePaise / 100 : undefined;
};
export const estimateFacts = { partnerPayoutOf, includedKmOf, extraKmRateOf };

// ── Trip fields ───────────────────────────────────────────────────────────

interface PlaceOption {
  key: string;
  label: string;
  detail: string;
  point: () => PickedPoint;
  /** Where the suggestion came from (the desk list shows these as headings). */
  group?: "Cities" | "Saved places" | "Map results";
  icon?: IconName;
}

const placeFromResult = (r: PlaceResult): PickedPoint => ({ lat: r.lat, lng: r.lng, name: r.name, address: r.address, type: r.type, confirmed: true, placeId: r.id });

/**
 * Pickup / drop search: saved locations plus address suggestions from the map search. Only a
 * chosen suggestion sets the point (address + coordinates); typed text alone never prices a trip.
 */
export function PlaceField({ label, placeholder, text, value, saved, near, airport, onChange, variant, pin: pinKind, onRemove, onPin, pinned, inputId, inputClassName }: {
  label: string;
  placeholder: string;
  text: string;
  value: PickedPoint | null;
  saved: MasterLocation[];
  near: LatLng | null;
  airport?: boolean;
  onChange: (text: string, point: PickedPoint | null) => void;
  /** "cf": drawn as the customer sites draw a location field (label above the value, a pin dot, a remove button for stops).
   *  "desk": the Quick Fare desk's route card draws the label, address and map button; the field draws the text and a grouped list. */
  variant?: "cf" | "desk";
  pin?: "pickup" | "drop" | "stop";
  onRemove?: () => void;
  /** Opens the pin check for this place: a small location button inside the box. */
  onPin?: () => void;
  pinned?: boolean;
  /** "desk" only: the input's own id (for an outside label) and extra classes. */
  inputId?: string;
  inputClassName?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [found, setFound] = useState<PlaceResult[]>([]);
  const [foundQuery, setFoundQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const q = text.trim();

  useEffect(() => {
    if (value || q.length < 3) {
      setFound([]);
      setSearching(false);
      setFailed(false);
      return undefined;
    }
    const ctl = new AbortController();
    setSearching(true);
    const t = setTimeout(() => {
      searchPlaces(q, near, ctl.signal)
        .then((r) => {
          if (ctl.signal.aborted) return;
          setFound(r);
          setFoundQuery(q);
          setFailed(false);
        })
        .catch(() => {
          if (ctl.signal.aborted) return;
          setFound([]);
          setFailed(true);
        })
        .finally(() => {
          if (!ctl.signal.aborted) setSearching(false);
        });
    }, 350);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, value, near?.lat, near?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const options = useMemo<PlaceOption[]>(() => {
    const lower = q.toLowerCase();
    const locs = saved.filter((l) => (!airport || l.type === "Airport") && (!lower || locLabel(l).toLowerCase().includes(lower))).slice(0, 5);
    const results = [...(airport ? [] : mainCityPlaces(q)), ...(foundQuery === q ? found : [])].filter(r => !airport || r.type === "airport");
    const remoteOption = (r: PlaceResult, group: PlaceOption["group"]): PlaceOption => ({ key: r.id, label: placeLabel(r), detail: placeDetail(r), point: () => placeFromResult(r), group, icon: r.type === "airport" ? "plane" : group === "Cities" ? "building-2" : "map-pin" });
    const built: PlaceOption[] = [
      ...results.filter(r => r.kind === "city").map((r) => remoteOption(r, "Cities")),
      ...locs.map((l): PlaceOption => ({ key: `loc-${l.id}`, label: l.type === "City" ? [l.name, l.state].filter(Boolean).join(", ") : l.name, detail: l.type === "City" ? "" : [l.city, l.state].filter(Boolean).join(", "), point: () => pointFromLocation(l), group: "Saved places", icon: l.type === "Airport" ? "plane" : "star" })),
      ...results.filter(r => r.kind !== "city").map((r) => remoteOption(r, "Map results")),
    ];
    const apart = (a: PickedPoint, b: PickedPoint) => Math.hypot((a.lat - b.lat) * 111.2, (a.lng - b.lng) * 111.2 * Math.cos((a.lat * Math.PI) / 180));
    // The same name at the same spot is one place. The same name somewhere else is a different place and stays, so the
    // right one can be chosen (a village near Trichy must not hide the town of the same name near Erode).
    const kept: { o: PlaceOption; p: PickedPoint }[] = [];
    for (const o of built) {
      const p = o.point();
      const twin = kept.some((k) => k.o.key === o.key || (k.o.label.toLowerCase() === o.label.toLowerCase() && k.o.detail.toLowerCase() === o.detail.toLowerCase() && apart(k.p, p) < 5));
      if (!twin) kept.push({ o, p });
    }
    // Places that share a name are told apart by the main city they are nearest to.
    return kept.slice(0, 5).map(({ o, p }, _i, all) => {
      const shared = all.filter((x) => x.o.label.toLowerCase() === o.label.toLowerCase()).length > 1;
      const near = shared ? nearestMainCity(p.lat, p.lng, o.label) : null;
      return near ? { ...o, detail: [o.detail, `Near ${near.name} · ${Math.round(near.km)} km`].filter(Boolean).join(" · ") } : o;
    });
  }, [q, saved, found, foundQuery, airport]);

  const shown = open && !value && options.length > 0;
  useEffect(() => {
    setActive(-1);
  }, [options]);
  useEffect(() => {
    if (shown && active >= 0) document.getElementById(`${id}-opt-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, shown, id]);
  const pick = (o: PlaceOption) => {
    onChange(o.label, o.point());
    setOpen(false);
    setActive(-1);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (options.length) setActive((i) => (e.key === "ArrowDown" ? (i + 1) % options.length : (i - 1 + options.length) % options.length));
    } else if (e.key === "Enter" && shown && options[active]) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === "Escape" && shown) {
      e.preventDefault();
      setOpen(false);
    }
  };

  const hint = value
    ? ""
    : searching
      ? "Searching places…"
      : failed
        ? "Place search is unavailable. Choose a saved location or set the pin."
        : q.length >= 3 && !options.length
          ? "No matching place. Refine the search or set the pin."
          : q
            ? "Choose a suggestion to set the location."
            : "";
  if (variant === "desk") {
    // Only a problem is explained here; a normal search shows no helper text.
    const problem = failed ? "Place search is unavailable. Choose a saved place or set it on the map." : !value && !searching && q.length >= 3 && !options.length ? "No matching place. Refine the search or set it on the map." : "";
    return (
      <div className="dk-place">
        <input
          id={inputId ?? `${id}-input`}
          className={inputClassName ? `dk-place__input ${inputClassName}` : "dk-place__input"}
          role="combobox"
          aria-label={label}
          aria-expanded={shown}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 && active < options.length ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          placeholder={placeholder}
          value={text}
          onChange={(e) => {
            onChange(e.target.value, null);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKey}
        />
        {searching && !value ? <span className="ds-spinner dk-place__spin" aria-hidden="true" /> : null}
        {shown && (
          <ul id={`${id}-list`} role="listbox" className="dk-place__list" aria-label={`${label} suggestions`}>
            {options.map((o, i) => (
              <li key={o.key} role="presentation">
                {o.group && o.group !== options[i - 1]?.group ? <span className="dk-place__group" aria-hidden="true">{o.group}</span> : null}
                <div id={`${id}-opt-${i}`} role="option" aria-selected={i === active} className="dk-place__opt" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
                  <span className="dk-place__icon" aria-hidden="true"><Icon name={o.icon ?? "map-pin"} size={15} /></span>
                  <span className="min-w-0">
                    <strong>{o.label}</strong>
                    {o.detail && <small>{o.detail}</small>}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
        {problem ? <p className="dk-place__problem" role="alert">{problem}</p> : null}
      </div>
    );
  }
  if (variant === "cf") {
    return (
      <div className="cf-place">
        <div className="bf-field">
          <span className={`bf-pin bf-pin--${pinKind ?? "pickup"}`} aria-hidden="true" />
          <div className="bf-field__main">
            <label className="bf-label" htmlFor={`${id}-input`}>{label}</label>
            <input
              id={`${id}-input`}
              className="cf-trigger"
              role="combobox"
              aria-expanded={shown}
              aria-controls={`${id}-list`}
              aria-autocomplete="list"
              aria-activedescendant={shown && active >= 0 && active < options.length ? `${id}-opt-${active}` : undefined}
              autoComplete="off"
              value={text}
              onChange={(e) => {
                onChange(e.target.value, null);
                setOpen(true);
                setActive(-1);
              }}
              onFocus={() => setOpen(true)}
              onBlur={() => setOpen(false)}
              onKeyDown={onKey}
            />
            {value && value.address && value.address !== value.name && value.placeId !== DISPOSAL_ID ? <small className="bf-addr">{value.address}</small> : null}
          </div>
          {text ? (
            <button type="button" className="cf-clear" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange("", null)}><Icon name="x" size={16} /></button>
          ) : null}
          {onRemove ? <button type="button" className="bf-stop-remove" aria-label={`Delete ${label.toLowerCase()}`} title={`Delete ${label.toLowerCase()}`} onClick={onRemove}><Icon name="trash-2" size={17} /></button> : null}
        </div>
        {shown && (
          <ul id={`${id}-list`} role="listbox" className="cf-list">
            {options.map((o, i) => (
              <li key={o.key} id={`${id}-opt-${i}`} role="option" aria-selected={i === active} className="cf-opt" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
                <strong>{o.label}</strong>
                {o.detail && <small>{o.detail}</small>}
              </li>
            ))}
          </ul>
        )}
        {hint ? <p className={failed ? "bf-error" : "bf-hint"} role={failed ? "alert" : undefined}>{hint}</p> : null}
      </div>
    );
  }
  return (
    <div className="ds-field">
      <label htmlFor={`${id}-input`} className="sr-only">{label}</label>
      <div className="ds-combo">
        <input
          id={`${id}-input`}
          className="ds-input"
          role="combobox"
          aria-expanded={shown}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 && active < options.length ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          placeholder={placeholder}
          value={text}
          onChange={(e) => {
            onChange(e.target.value, null);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKey}
        />
        {onPin && (
          <button type="button" className={`ds-combo-pin ${text ? "has-clear" : ""} ${pinned ? "is-pinned" : ""}`} aria-label={`${label.replace(/\s*\*$/, "")} pin${pinned ? " (verified)" : ""}`} title={`${label.replace(/\s*\*$/, "")} pin`} onClick={onPin}>
            <Icon name={pinned ? "map-pin-check" : "map-pin"} size={14} />
          </button>
        )}
        {text && (
          <button type="button" className="ds-combo-clear" aria-label={`Clear ${label.replace(/\s*\*$/, "").toLowerCase()}`} onClick={() => onChange("", null)}>
            <Icon name="x" size={13} />
          </button>
        )}
        {shown && (
          <ul id={`${id}-list`} role="listbox" className="ds-combo-list">
            {options.map((o, i) => (
              <li key={o.key} id={`${id}-opt-${i}`} role="option" aria-selected={i === active} className="ds-combo-opt" title={`${o.label}\n${o.detail}`} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}>
                <strong>{o.label}</strong>
                {o.detail && <small>{o.detail}</small>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {hint && <small className={`text-[10px] ${failed ? "text-warn" : "text-faint"}`} role={failed ? "alert" : undefined}>{hint}</small>}
    </div>
  );
}

export function TripFields({ trip, set, data, compact, idPrefix, action, allowedTripTypes }: { trip: QuickTrip; set: (p: Partial<QuickTrip>) => void; data: QuickData; compact?: boolean; idPrefix: string; action?: ReactNode; allowedTripTypes?: QuickTrip["tripType"][] }) {
  const [pin, setPin] = useState<"pickup" | "drop" | null>(null);
  const today = isoDateIST(new Date());
  const rental = trip.tripType === "Local Rental";
  const airportAt = trip.tripType === "Airport Taxi" ? airportSide(trip) : null;
  const pickPoint = (side: "pickup" | "drop", p: PickedPoint | null, text: string) => set(side === "pickup" ? withPickup(trip, p, text) : { drop: p, dropText: text });
  // One pill per trip type. A configured service that is only another name for one of them (One Way Taxi, Outstation Round Trip,
  // Multicity Tour, a second Pickup & Drop ...) is not listed again; only genuinely different services go under "More services".
  const types = TRIP_SERVICES.filter((x) => (!allowedTripTypes || allowedTripTypes.includes(x.tripType)) && tripServiceOffered(x.key, data, tripOptionKey(trip)));
  const others = data.services.filter((s) => (!allowedTripTypes || allowedTripTypes.includes(tripTypeForService(s))) && (!isTripTypeAlias(s.name) || s.id === trip.serviceId));
  const pickType = (x: (typeof TRIP_SERVICES)[number]) => set({ serviceId: "", multicity: !!x.multicity, local: !!x.local, ...withTripType(trip, x.tripType) });
  const pickOther = (id: string) => {
    if (!id) return;
    set({ serviceId: id, multicity: false, local: false, ...withTripType(trip, tripTypeForService(data.services.find((x) => x.id === id))) });
  };
  return (
    <>
      <div className="qf">
        <div className="qf-types" role="radiogroup" aria-label="Service">
          {types.map((x) => {
            const on = !trip.serviceId && tripOptionKey(trip) === x.key;
            return (
              <button key={x.key} type="button" role="radio" aria-checked={on} className="qf-type" data-on={on ? "true" : undefined} onClick={() => pickType(x)}>
                <Icon name={TYPE_ICON[x.key] ?? "car-front"} size={15} />
                {x.label}
              </button>
            );
          })}
          {others.length > 0 && (
            <select className="ds-select qf-other" data-on={trip.serviceId ? "true" : undefined} aria-label="Other services" value={others.some((s) => s.id === trip.serviceId) ? trip.serviceId : ""} onChange={(e) => pickOther(e.target.value)}>
              <option value="">More services…</option>
              {others.map((s) => <option key={s.id} value={s.id}>{serviceLabel(s.name)}</option>)}
            </select>
          )}
          {airportAt && (
            <span className="qf-seg" role="group" aria-label="Airport direction">
              {(["to", "from"] as const).map((d) => (
                <button key={d} type="button" aria-pressed={trip.airportDirection === d} data-on={trip.airportDirection === d ? "true" : undefined} onClick={() => set({ airportDirection: d })}>
                  {d === "to" ? "To airport" : "From airport"}
                </button>
              ))}
            </span>
          )}
        </div>

        <div className="qf-route" data-single={rental ? "true" : undefined}>
          <div className="qf-f">
            <span className="qf-label">Pickup</span>
            <PlaceField
              label={compact ? "Pickup" : "Pickup location *"}
              placeholder={airportAt === "pickup" ? "Search airport" : "Search pickup location"}
              text={trip.pickupText}
              value={trip.pickup}
              saved={data.pickups}
              near={null}
              airport={airportAt === "pickup"}
              onChange={(text, p) => pickPoint("pickup", p, text)}
              onPin={() => setPin("pickup")}
              pinned={!!trip.pickup?.confirmed}
            />
          </div>
          {!rental && (
            <div className="qf-f">
              <span className="qf-label">Drop</span>
              <PlaceField
                label={compact ? "Drop" : "Drop location *"}
                placeholder={airportAt === "drop" ? "Search airport" : "Search drop location"}
                text={trip.dropText}
                value={trip.drop}
                saved={data.drops}
                near={trip.pickup}
                airport={airportAt === "drop"}
                onChange={(text, p) => pickPoint("drop", p, text)}
                onPin={() => setPin("drop")}
                pinned={!!trip.drop?.confirmed}
              />
            </div>
          )}
        </div>

        {trip.tripType === "Round Trip" && !trip.multicity && (trip.stops ?? []).length > 0 && (
          <div className="qf-route">
            {(trip.stops ?? []).map((s, i) => (
              <div className="qf-f" key={i}>
                <span className="qf-label">Stop {i + 1}</span>
                <PlaceField label={`Stop ${i + 1}`} placeholder={`Search stop ${i + 1}`} text={s.text} value={s.point} saved={data.drops} near={trip.pickup} airport={false}
                  onChange={(text, p) => set({ stops: (trip.stops ?? []).map((x, n) => (n === i ? { text, point: p } : x)) })} />
              </div>
            ))}
          </div>
        )}

        <div className="qf-when">
          <div className="qf-f">
            <span className="qf-labelrow">
              <label htmlFor={`${idPrefix}-date`} className="qf-label">Pickup date</label>
              <DayChip value={trip.date} onChange={(date) => set({ date })} />
            </span>
            <DateField id={`${idPrefix}-date`} label="Pickup date" min={today} value={trip.date} onChange={(date) => set({ date })} />
          </div>
          <div className="qf-f">
            <label htmlFor={`${idPrefix}-time`} className="qf-label">Pickup time</label>
            <TimeField id={`${idPrefix}-time`} label="Pickup time" value={trip.time} onChange={(time) => set({ time })} />
          </div>
          {trip.tripType === "Round Trip" && !trip.multicity && (
            <label className="qf-f"><span className="qf-label">Number of days</span>
              <select className="ds-select" value={trip.days} onChange={(e) => set({ days: Number(e.target.value) })}>
                {Array.from({ length: ROUND_TRIP_MAX_DAYS }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n} {n === 1 ? "day" : "days"}</option>)}
              </select>
            </label>
          )}
          {rental ? (
            <label className="qf-f"><span className="qf-label">Rental hours</span>
              <select className="ds-select" value={trip.rentalHours ?? 1} onChange={(e) => set({ rentalHours: Number(e.target.value) })}>
                {Array.from({ length: 15 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{h} {h === 1 ? "hour" : "hours"}</option>)}
              </select>
            </label>
          ) : null}
          {trip.tripType === "Round Trip" && !trip.multicity && (
            <div className="qf-f qf-stops">
              <span className="qf-label">Stops</span>
              <div className="qf-stopbtns">
                <button type="button" className="qf-chipbtn" disabled={(trip.stops ?? []).length >= 8} onClick={() => set({ stops: [...(trip.stops ?? []), { text: "", point: null }] })}><Icon name="plus" size={13} />Add stop</button>
                {(trip.stops ?? []).map((_, i) => (
                  <button key={i} type="button" className="qf-chipbtn qf-chipbtn--del" onClick={() => set({ stops: (trip.stops ?? []).filter((_, n) => n !== i) })} aria-label={`Remove stop ${i + 1}`}>Stop {i + 1}<Icon name="x" size={13} /></button>
                ))}
              </div>
            </div>
          )}
          {action && <div className="qf-action">{action}</div>}
        </div>
      </div>
      {pin && (
        <LocationPinDialog
          side={pin}
          context={compact ? "Dashboard Quick fare" : "New booking"}
          value={pin === "pickup" ? trip.pickup : trip.drop}
          startNear={pin === "drop" ? trip.pickup : null}
          onChange={(p) => pickPoint(pin, p, p?.name || p?.address || (pin === "pickup" ? trip.pickupText : trip.dropText))}
          onClose={() => setPin(null)}
        />
      )}
    </>
  );
}

/** Map check for a pickup / drop / stop: drag the pin to the exact spot, then confirm. Shared by New booking and the Quick Fare desk. */
export function LocationPinDialog({ side, context, value, startNear, onChange, onClose }: {
  side: "pickup" | "drop" | "stop";
  context: string;
  value: PickedPoint | null;
  startNear: LatLng | null;
  onChange: (p: PickedPoint | null) => void;
  onClose: () => void;
}) {
  const label = side === "pickup" ? "Pickup" : side === "drop" ? "Drop" : "Stop";
  return (
    <Modal title="Verify location pin" onClose={onClose} size="lg" footer={<Button variant="primary" onClick={onClose}>Use verified pin</Button>}>
      <p className="text-[12px] text-muted mb-3">The pin must represent the selected pickup / drop address. Saved rule matching uses these coordinates.</p>
      <p className="text-[12px] font-semibold text-ink mb-3">{label} · {context}</p>
      <MapLocationPicker label={label} tone={side === "pickup" ? "pickup" : "drop"} value={value} startNear={startNear} onChange={onChange} />
    </Modal>
  );
}

export const extrasNote = (t: QuickTrip) =>
  [t.hill ? "Hill travel" : "", t.carrier ? "Roof carrier required" : "", t.pets ? "Travelling with pets" : "", Number(t.waitingMin) > 0 ? `Expected waiting ${t.waitingMin} min` : ""].filter(Boolean).join(" · ");

// ── Estimate list ─────────────────────────────────────────────────────────

/** How the quoted fare treated GST: inside the configured fare, or added on top. */
export const gstEntryOf = (q: FareQuote | null): QuickTrip["priceEntered"] => ((q as { pricing?: { gstInFare?: boolean } } | null)?.pricing?.gstInFare ? "Including GST" : "Excluding GST");

export function EstimateList({ estimates, selected, onSelect }: { estimates: CategoryEstimate[]; selected: string; onSelect: (id: string) => void; priceEntered?: string }) {
  return (
    <div className="ds-estimates">
      {estimates.map(({ category, quote, error }) => {
        const on = category.id === selected;
        const seats = (category as { seatingCapacity?: number; seats?: number }).seatingCapacity ?? (category as { seats?: number }).seats;
        return (
          <div key={category.id} className="ds-estimate" data-on={on ? "true" : undefined}>
            <button type="button" className="ds-estimate-head" onClick={() => quote && onSelect(category.id)} disabled={!quote} aria-pressed={on}>
              <span className="ds-radio" aria-hidden="true">{on && <Icon name="check" size={12} />}</span>
              <span className="min-w-0">
                <strong>{categoryCarName(category)}</strong>
                <small>{category.name !== categoryCarName(category) ? `${displayName(category.name)} · ` : ""}{seats ? `${seats} passengers · ` : ""}AC</small>
              </span>
              <span className="ds-estimate-km">{quote ? `${estimateFacts.includedKmOf(quote)} km included` : error}</span>
              <span className="ds-estimate-price">
                <strong>{quote ? rupee(quote.quote.total) : "—"}</strong>
                <small>Estimated total</small>
              </span>
              <span className="ds-estimate-pick">{on ? "Selected" : "Select"}<Icon name={on ? "chevron-up" : "chevron-down"} size={13} /></span>
            </button>
            {on && quote && (
              <div className="ds-estimate-body">
                <FareBreakupCard
                  vehicle={category.name}
                  lines={breakupLines(quote)}
                  total={quote.quote.total}
                  gstRate={quote.quote.gstRate ?? 0}
                  gstAmount={quote.quote.gst}
                  extraKm={estimateFacts.extraKmRateOf(quote)}
                  payout={estimateFacts.partnerPayoutOf(quote)}
                  priceEntered={gstEntryOf(quote)}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Save for follow-up ────────────────────────────────────────────────────

export function SaveEnquiryDialog({ trip, estimate, serviceName, onClose, onSaved }: {
  trip: QuickTrip;
  estimate: CategoryEstimate;
  serviceName: string;
  onClose: () => void;
  onSaved: (e: Enquiry) => void;
}) {
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [callback, setCallback] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = isoDateIST(new Date());
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const digits = phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
    if (phone && !/^[6-9]\d{9}$/.test(digits)) return setError("Enter a 10-digit mobile number or leave it blank.");
    const q = estimate.quote!;
    setBusy(true);
    try {
      const at = tripPickupDate(trip);
      const { Timestamp } = await import("firebase/firestore");
      const saved = await saveEnquiry({
        pickup: trip.pickup?.address || trip.pickupText,
        drop: trip.drop?.address || trip.dropText,
        pickupPoint: trip.pickup, dropPoint: trip.drop,
        roundStops: roundStopPoints(trip).map((p, i) => ({ id: p.placeId ?? `stop-${i + 1}`, name: p.name || p.address, address: p.address, lat: p.lat, lng: p.lng })),
        pickupAt: at ? Timestamp.fromDate(at) : null,
        serviceId: trip.serviceId, service: serviceName, tripType: trip.tripType === "Airport Taxi" ? "Airport" : trip.tripType,
        categoryId: estimate.category.id, vehicle: estimate.category.name,
        includedKm: estimateFacts.includedKmOf(q), extraKmRate: estimateFacts.extraKmRateOf(q),
        estimate: q.quote.total, breakup: breakupLines(q), gstRate: q.quote.gstRate ?? 0, payout: estimateFacts.partnerPayoutOf(q),
        customerName: name.trim(), phone: digits ? `+91${digits}` : "", whatsapp: digits ? `+91 ${digits}` : "",
        followUpAt: callback ? Timestamp.fromDate(new Date(callback)) : null,
        note: [note.trim(), extrasNote(trip)].filter(Boolean).join(" · "), source: "Phone",
        validUntil: Timestamp.fromDate(new Date(Date.now() + 86400000)),
        handler: null, nextAction: "", due: null, handoverNote: "",
      });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The enquiry was not saved.");
      setBusy(false);
    }
  };
  return (
    <Modal title="Save enquiry for follow-up" onClose={onClose} busy={busy} footer={<Button variant="primary" type="submit" form="save-enquiry" loading={busy}>Save enquiry</Button>}>
      <form id="save-enquiry" onSubmit={save} className="grid gap-4" noValidate>
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <div className="ds-sheet-card" style={{ marginBottom: 0 }}>
          <strong style={{ marginTop: 0 }}>{displayName(trip.pickup?.name) || trip.pickupText} → {displayName(trip.drop?.name) || trip.dropText}</strong>
          <small>Estimate {rupee(estimate.quote?.quote.total ?? null)}</small>
        </div>
        <label className="ds-field"><span>Callback mobile · optional</span><input className="ds-input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        <label className="ds-field"><span>Customer name · optional</span><input className="ds-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="ds-field">
          <span>Callback time · optional</span>
          <DateTime12Input value={callback} onChange={setCallback} />
          <span className="flex gap-3 text-[10px]">
            <button type="button" className="ds-link" style={{ fontSize: 10 }} onClick={() => setCallback(`${today}T${(callback.slice(11) || "11:00")}`)}>Today</button>
            <button type="button" className="ds-link" style={{ fontSize: 10 }} onClick={() => setCallback(`${isoDateIST(new Date(Date.now() + 86400000))}T${(callback.slice(11) || "11:00")}`)}>Tomorrow</button>
          </span>
        </label>
        <label className="ds-field"><span>Enquiry note</span><textarea className="ds-input" rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <p className="text-[11px] text-faint">With a callback number this becomes a follow-up. Without a contact it is saved as a draft enquiry.</p>
      </form>
    </Modal>
  );
}

export const refPickupLabel = (t: QuickTrip) => {
  const d = tripPickupDate(t);
  return d ? refDateTime(d) : "";
};
