/**
 * Admin (phone / walk-in) bookings. The booking server prices every booking
 * with the same engine as customer bookings: this module asks it for a quote
 * (re-asked automatically whenever a price input changes) and books against that
 * quote. The base fare is never typed in. A different amount can only be charged
 * as an explicit override with a reason, which the server stores and audits.
 */
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";
import { db } from "./firebase";
import { COLLECTIONS, describeDataError } from "./adminFirestoreService";
import { ActionError, callFunction } from "./callables";
import type { Booking, MasterLocation, VehicleCategory } from "../types";
import type { BookingFareBreakdown } from "./bookingFareTypes";
import type { PickedPoint } from "../components/MapLocationPicker";

export { ActionError as AdminBookingError, newId as newRequestIdWithPrefix } from "./callables";
export type { PickedPoint };

export interface ManualBookingForm {
  rentalHours?: number;
  addOns?: { roofCarrier: boolean; pets: boolean };
  /** The fuel chosen. "cng" is priced on the CNG rate card (the vehicle must offer CNG); "diesel" and nothing chosen use the
   * standard Diesel / Petrol rate. Only a chosen fuel is saved on the booking. */
  fuelType?: "cng" | "diesel";
  customerId: string;
  customerName: string;
  customerPhone: string;
  whatsappSame: boolean;
  whatsappCountryCode: string;
  whatsappNumber: string;
  /** Optional. */
  email: string;
  serviceId: string;
  pickup: PickedPoint | null;
  drop: PickedPoint | null;
  /** Round trips and Multicity: intermediate stops, in order. */
  stops?: PickedPoint[];
  /** Door number / landmark added to the pickup address. */
  pickupAddress: string;
  dropAddress: string;
  categoryId: string;
  tripType: "One Way" | "Round Trip" | "Local Rental" | "Airport Taxi" | "Multicity" | "Local";
  /** Required: NESAM takes advance bookings only. A local "YYYY-MM-DDTHH:mm" value. */
  pickupAt: string;
  /** Round trips / Multicity: when the trip ends. Billing counts Indian calendar dates from pickup to here. */
  tripEndAt: string;
  tripDays?: number;
  paymentMethod: string;
  advanceEnabled: boolean;
  advanceAmount: string;
  advanceMethod: string;
  advanceReference: string;
  discountType: "none" | "percentage" | "fixed";
  discountValue: string;
  discountReason: string;
  notes: string;
  /** Coupon code; the server validates and prices it (never a discount computed here). */
  couponCode?: string;
  overrideEnabled: boolean;
  overrideFare: string;
  overrideReason: string;
  channel: "nesam" | "onewaycarrentals" | "people_taxi";
  multicity?: boolean;
  flightNumber?: string;
  driverSlipNote?: string;
  waitingHours?: number;
  extraPickups?: number;
  extraDrops?: number;
  airportDirection?: "to_airport" | "from_airport";
}
export type ManualBookingField = keyof ManualBookingForm;

export const emptyManualBooking = (): ManualBookingForm => ({
  customerId: "",
  customerName: "",
  customerPhone: "",
  whatsappSame: true,
  whatsappCountryCode: "+91",
  whatsappNumber: "",
  email: "",
  serviceId: "",
  pickup: null,
  drop: null,
  pickupAddress: "",
  dropAddress: "",
  categoryId: "",
  tripType: "One Way",
  pickupAt: "",
  tripEndAt: "",
  tripDays: 1,
  paymentMethod: "Cash",
  advanceEnabled: false,
  advanceAmount: "",
  advanceMethod: "UPI",
  advanceReference: "",
  discountType: "none",
  discountValue: "",
  discountReason: "",
  notes: "",
  overrideEnabled: false,
  overrideFare: "",
  overrideReason: "",
  channel: "nesam",
  multicity: false,
  flightNumber: "",
  driverSlipNote: "",
  waitingHours: 0,
  extraPickups: 0,
  extraDrops: 0,
  airportDirection: "to_airport",
});

export const PAYMENT_METHODS = ["Cash", "UPI", "Bank Transfer"] as const;
export const COUNTRY_CODES = ["+91", "+971", "+966", "+974", "+965", "+968", "+973", "+94", "+977", "+880", "+65", "+60", "+44", "+1", "+61"];

export const inIndia = (l: MasterLocation) =>
  typeof l.lat === "number" && typeof l.lng === "number" && l.lat >= 6.5 && l.lat <= 35.7 && l.lng >= 68.1 && l.lng <= 97.4;

/** Locations the admin can start a pin from (active, enabled for admin bookings, with coordinates). */
export function bookableLocations(locations: MasterLocation[], role: "pickup" | "drop") {
  return locations.filter(
    (l) => l.status === "Active" && l.adminBookingEnabled !== false && (role === "pickup" ? l.pickupEnabled !== false : l.dropEnabled !== false) && inIndia(l),
  );
}

export function pointFromLocation(l: MasterLocation): PickedPoint {
  return { lat: l.lat as number, lng: l.lng as number, name: l.name, address: [l.name, l.address || l.city].filter(Boolean).join(", "), type: l.type === "Airport" ? "airport" : "other", confirmed: true };
}

/** Categories the server lists for booking (active, named) — same test as the server's mapCategory. Their fares come from Fare Settings. */
export const bookableCategories = (categories: VehicleCategory[]) => categories.filter((c) => c.status === "Active" && !!c.name?.trim());

export const normalizePhone = (v: string) => {
  const digits = v.replace(/[\s()-]/g, "").replace(/^\+?91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : "";
};

/** Optional email: a format check only when something is entered. */
export const emailError = (v: string): string | null => {
  const e = v.trim();
  if (!e) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? null : "Enter a valid email address or leave it blank.";
};

export function whatsappError(f: Pick<ManualBookingForm, "whatsappSame" | "whatsappCountryCode" | "whatsappNumber">): string | null {
  if (f.whatsappSame) return null;
  const cc = f.whatsappCountryCode.trim();
  const n = f.whatsappNumber.replace(/[\s()-]/g, "");
  if (!/^\+[1-9]\d{0,2}$/.test(cc)) return "Enter the country code, for example +91.";
  if (!/^\d+$/.test(n)) return "The WhatsApp number can contain digits only.";
  if (cc === "+91") return /^[6-9]\d{9}$/.test(n) ? null : "Enter a valid 10-digit WhatsApp number.";
  return n.length >= 6 && n.length <= 14 && cc.length - 1 + n.length <= 15 ? null : "Enter a valid WhatsApp number for that country code.";
}

const round5 = (n: number) => n.toFixed(5);

/** Everything that decides the price. A quote is valid only while these are unchanged. */
export const quoteKey = (f: ManualBookingForm) => {
  const isMulticity = f.tripType === "Multicity" || f.multicity === true;
  return JSON.stringify([
    f.serviceId, f.pickup && [round5(f.pickup.lat), round5(f.pickup.lng)], f.drop && [round5(f.drop.lat), round5(f.drop.lng)],
    (f.stops ?? []).map((s) => [round5(s.lat), round5(s.lng)]),
    f.categoryId, isMulticity ? "Multicity" : f.tripType, f.pickupAt,
    (f.tripType === "Round Trip" || isMulticity) ? (f.tripEndAt || f.tripDays) : "",
    f.rentalHours, f.discountType, f.discountType === "none" ? "" : f.discountValue.trim(),
    (f.couponCode ?? "").trim(), f.channel || "nesam", f.addOns, f.waitingHours, f.extraPickups, f.extraDrops,
  ]);
};

/** The discount as a number, or an error message. null value = no discount. */
export function discountOf(f: Pick<ManualBookingForm, "discountType" | "discountValue">): { value: { type: "percentage" | "fixed"; value: number } | null; error: string | null } {
  if (f.discountType === "none") return { value: null, error: null };
  const raw = f.discountValue.trim();
  const n = Number(raw);
  if (!raw || !Number.isFinite(n) || n <= 0) return { value: null, error: "Enter a discount greater than zero." };
  if (f.discountType === "percentage" && n > 100) return { value: null, error: "A percentage discount cannot exceed 100%." };
  if (f.discountType === "fixed" && !/^\d+$/.test(raw)) return { value: null, error: "Enter the fixed discount in whole rupees." };
  return { value: { type: f.discountType, value: n }, error: null };
}

/** Is there enough to ask the server for a price? */
export function readyToQuote(f: ManualBookingForm): boolean {
  const isRental = f.tripType === "Local Rental";
  const isMulticity = f.tripType === "Multicity" || f.multicity === true;
  if (!f.pickup?.confirmed) return false;
  if (!isRental && !f.drop?.confirmed) return false;
  if (isMulticity && (!f.stops || f.stops.length === 0 || !f.stops.every((s) => s.confirmed))) return false;
  if (!f.categoryId) return false;
  if (discountOf(f).error) return false;
  if (pickupTimeError(f.pickupAt)) return false;
  if ((f.tripType === "Round Trip" || isMulticity) && !f.tripEndAt && !f.tripDays) return false;
  return true;
}

/**
 * Form date-times are India wall-clock values ("YYYY-MM-DDTHH:mm"). Read them as IST, whatever the
 * browser's own time zone, so a 08:00 pickup is 08:00 India time on every staff machine.
 */
export function indiaInstant(v: string): Date {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(v) ? new Date(`${v.length === 16 ? `${v}:00` : v}+05:30`) : new Date(v);
}

/** Mirrors the server's default window (settings/operations can change it; the server is authoritative). */
export const ADMIN_MIN_LEAD_MINUTES = 30;

export function pickupTimeError(pickupAt: string, now = Date.now()): string | null {
  if (!pickupAt) return "Choose the pickup date and time. NESAM takes advance bookings only.";
  const t = indiaInstant(pickupAt).getTime();
  if (!Number.isFinite(t)) return "Enter a valid pickup date and time.";
  if (t < now + ADMIN_MIN_LEAD_MINUTES * 60000) return `Pickup must be at least ${ADMIN_MIN_LEAD_MINUTES} minutes from now.`;
  if (t > now + 180 * 86400000) return "Pickups can be booked up to 180 days ahead.";
  return null;
}

export function validateManualBooking(f: ManualBookingForm, now = Date.now()): Partial<Record<ManualBookingField, string>> {
  const e: Partial<Record<ManualBookingField, string>> = {};
  if (f.customerName.trim().length < 2) e.customerName = "Enter the customer name.";
  // A saved customer whose number this account sees masked is booked on the number held by the server.
  if (!normalizePhone(f.customerPhone) && !(f.customerId && /[*•]/.test(f.customerPhone))) {
    e.customerPhone = "Enter a valid 10-digit Indian mobile number.";
  }
  const wa = whatsappError(f);
  if (wa) e.whatsappNumber = wa;
  const em = emailError(f.email);
  if (em) e.email = em;
  const isRental = f.tripType === "Local Rental";
  const isMulticity = f.tripType === "Multicity" || f.multicity === true;
  if (!f.pickup) e.pickup = "Choose the pickup point on the map.";
  else if (!f.pickup.confirmed) e.pickup = "Confirm the pickup location (press “Confirm location”).";
  if (!isRental) {
    if (!f.drop) e.drop = "Choose the drop point on the map.";
    else if (!f.drop.confirmed) e.drop = "Confirm the drop location (press “Confirm location”).";
    else if (f.pickup && Math.abs(f.pickup.lat - f.drop.lat) < 0.0009 && Math.abs(f.pickup.lng - f.drop.lng) < 0.0009) e.drop = "Pickup and drop must be different places.";
  }
  if (isMulticity && (!f.stops || f.stops.length === 0)) {
    e.stops = "Add at least one via-stop city for Multicity.";
  }
  if (!f.categoryId) e.categoryId = "Choose a vehicle category.";
  const t = pickupTimeError(f.pickupAt, now);
  if (t) e.pickupAt = t;
  if (f.tripType === "Round Trip") {
    if (!f.tripEndAt && !f.tripDays) e.tripEndAt = "Choose when the round trip ends. It decides the chargeable days.";
    else if (f.tripEndAt && f.pickupAt && indiaInstant(f.tripEndAt).getTime() < indiaInstant(f.pickupAt).getTime()) e.tripEndAt = "The trip cannot end before it starts.";
  }
  const d = discountOf(f);
  if (d.error) e.discountValue = d.error;
  if (f.discountType !== "none" && f.discountReason.trim().length > 0 && f.discountReason.trim().length < 3) e.discountReason = "Give a short reason or leave it blank.";
  if (f.advanceEnabled) {
    const a = Number(f.advanceAmount);
    if (!f.advanceAmount.trim() || !Number.isFinite(a) || a <= 0) e.advanceAmount = "Enter the advance amount received.";
    else if (Math.abs(a * 100 - Math.round(a * 100)) > 1e-6) e.advanceAmount = "Use at most two decimal places.";
    if (f.advanceMethod !== "Cash" && f.advanceReference.trim().length < 4) e.advanceReference = `Enter the ${f.advanceMethod === "UPI" ? "UPI transaction" : "transfer"} reference.`;
  }
  return e;
}

export function validateOverride(f: ManualBookingForm, calculatedTotal: number | null): Partial<Record<ManualBookingField, string>> {
  const e: Partial<Record<ManualBookingField, string>> = {};
  if (!f.overrideEnabled) return e;
  const fare = Number(f.overrideFare);
  if (!/^\d+$/.test(f.overrideFare.trim()) || !(fare >= 1) || fare > 1000000) e.overrideFare = "Enter the fare in whole rupees.";
  else if (calculatedTotal !== null && fare === calculatedTotal) e.overrideFare = "This is the calculated fare — turn the override off instead.";
  if (f.overrideReason.trim().length < 10) e.overrideReason = "Give a reason of at least 10 characters.";
  return e;
}

const pointPayload = (p: PickedPoint) => ({ lat: p.lat, lng: p.lng, address: p.address.trim(), name: p.name, type: p.type });

const bookingRequest = (f: ManualBookingForm, requestId: string) => {
  const isMulticity = f.tripType === "Multicity" || f.multicity === true;
  const rawPhone = f.customerPhone ? normalizePhone(f.customerPhone) : "";
  const phone = rawPhone || (f.customerPhone.includes("*") ? f.customerPhone : "");
  return {
    requestId,
    customerId: f.customerId,
    customerName: f.customerName.trim(),
    customerPhone: phone,
    customerWhatsapp: f.whatsappSame ? { sameAsMobile: true } : { sameAsMobile: false, countryCode: f.whatsappCountryCode.trim(), number: f.whatsappNumber.replace(/[\s()-]/g, "") },
    customerEmail: f.email.trim(),
    serviceId: f.serviceId,
    pickupPoint: f.pickup ? pointPayload(f.pickup) : null,
    dropPoint: f.drop ? pointPayload(f.drop) : null,
    stops: (f.tripType === "Round Trip" || isMulticity) ? (f.stops ?? []).map(pointPayload) : [],
    pickupAddress: f.pickupAddress.trim(),
    dropAddress: f.dropAddress.trim(),
    categoryId: f.categoryId,
    addOns: f.addOns,
    fuelType: f.fuelType === "cng" || f.fuelType === "diesel" ? f.fuelType : undefined,
    tripType: isMulticity ? "Multicity" : f.tripType === "Local" ? "One Way" : f.tripType,
    multicity: isMulticity,
    rentalHours: f.tripType === "Local Rental" ? (f.rentalHours ?? 1) : undefined,
    tripDays: f.tripDays,
    scheduledAt: f.pickupAt && Number.isFinite(indiaInstant(f.pickupAt).getTime()) ? indiaInstant(f.pickupAt).toISOString() : null,
    tripEndAt: (f.tripType === "Round Trip" || isMulticity) && f.tripEndAt && Number.isFinite(indiaInstant(f.tripEndAt).getTime()) ? indiaInstant(f.tripEndAt).toISOString() : null,
    paymentMethod: f.paymentMethod,
    bookingSource: f.channel || "nesam",
    source: f.channel && f.channel !== "nesam" ? f.channel : "admin",
    brand: f.channel || "nesam",
    notes: f.notes.trim(),
    flightNumber: f.flightNumber?.trim() || undefined,
    driverSlipNote: f.driverSlipNote?.trim() || undefined,
    tripExtras: {
      hillTravel: false,
      roofCarrier: f.addOns?.roofCarrier === true,
      pets: f.addOns?.pets === true,
      waitingHours: f.waitingHours ?? 0,
      extraPickups: f.extraPickups ?? 0,
      extraDrops: f.extraDrops ?? 0,
      waitingMinutes: (f.waitingHours ?? 0) * 60,
    },
    discount: (() => {
      const d = discountOf(f).value;
      return d ? { ...d, reason: f.discountReason.trim() } : null;
    })(),
    couponCode: (f.couponCode ?? "").trim(),
  };
};

export interface FareQuote {
  addOnRates?: { carrierCharge: number; petCharge: number };
  quote: BookingFareBreakdown & {
    subtotalBeforeAdjustment?: number;
    globalAdjustment?: { id: string; name: string; direction: string; percent: number; amount: number } | null;
    discountDetail?: { type: string; value: number; amount: number; source: string; reason: string } | null;
  };
  breakup: NonNullable<Booking["fareBreakup"]>;
  service: string;
  categoryName: string;
  adjustmentApplied?: { name: string; direction: string; percent: number; amount: number } | null;
  /** Present when the quote was priced with a coupon the server accepted. */
  couponCode?: string;
  couponDiscount?: number;
  /** The real road distance and time of the journey (round trips count out and back). */
  roadKm?: number;
  roadMinutes?: number;
  /** "cng" when the server priced this quote on the CNG rate card. */
  fuelType?: "cng";
  /** Whether this vehicle category offers CNG. */
  cngAvailable?: boolean;
}
/** @deprecated use FareQuote */
export type AdminQuote = FareQuote;

export const quoteAdminBooking = async (f: ManualBookingForm, requestId: string, extras: { businessAccountId?: string; businessBilledTo?: string } = {}) => {
  const result = await callFunction<unknown, FareQuote>("createAdminBooking", { ...bookingRequest(f, requestId), ...extras, quoteOnly: true });
  if ((f.addOns?.roofCarrier && !result.quote.addOns?.roofCarrier) || (f.addOns?.pets && !result.quote.addOns?.pets)) throw new ActionError('Carrier and pet pricing is not available from the booking server yet. Please retry after the pricing update.');
  // A booking API deployed before office CNG support (functions/src/adminBookings.ts) ignores the fuel and returns the standard
  // Diesel / Petrol price unmarked. The current API either confirms CNG or refuses with its reason, so only an older one lands here.
  if (f.fuelType === "cng" && result.fuelType !== "cng") throw new ActionError("The booking API returned its standard Diesel price for a CNG request: the deployed API does not support CNG for office quotes yet. Deploy the latest booking API, then try again.");
  return result;
};

export interface CreatedAdminBooking {
  id: string;
  bookingId: string;
  fare: number;
  otp?: string;
}

/** Optional Master Admin booking details stored with the booking (see officeBookingExtras on the server). */
export interface OfficeBookingExtras {
  passenger?: { name: string; phone: string; whatsapp?: string } | null;
  enquirySource?: "Phone" | "WhatsApp" | "Office" | "App";
  businessAccountId?: string;
  businessBilledTo?: "Company pays" | "Passenger pays";
  tripExtras?: { hillTravel: boolean; roofCarrier: boolean; pets?: boolean; waitingMinutes: number; waitingHours?: number; extraPickups?: number; extraDrops?: number };
  enquiryId?: string;
  termsAccepted?: boolean;
  flightNumber?: string;
  driverSlipNote?: string;
}

export function createAdminBooking(f: ManualBookingForm, requestId: string, expectedFare: number, extras: OfficeBookingExtras = {}): Promise<CreatedAdminBooking> {
  const override = f.overrideEnabled ? { fare: Number(f.overrideFare), reason: f.overrideReason.trim() } : null;
  const advance = f.advanceEnabled
    ? { amount: Number(f.advanceAmount), method: f.advanceMethod, reference: f.advanceReference.trim() }
    : null;
  return callFunction<unknown, CreatedAdminBooking>("createAdminBooking", { ...bookingRequest(f, requestId), expectedFare, override, advance, ...extras });
}

/** Why a booking's fare cannot be changed now ("" when it can). Mirrors the server checks. */
export function fareOverrideBlocker(b: Booking): string {
  if (b.status === "Cancelled" || b.status === "Rejected") return "Cancelled or rejected bookings cannot be repriced.";
  if (b.payment === "Paid" || b.paymentStatus === "Paid") return "This booking is already paid.";
  if (b.invoiceId) return `Invoice ${b.invoiceNumber || b.invoiceId} exists — void it before changing the fare.`;
  return "";
}

export async function overrideBookingFare(bookingId: string, fare: number, reason: string): Promise<number> {
  const res = await callFunction<unknown, { fare: number }>("overrideBookingFare", { bookingId, fare, reason: reason.trim() });
  return res.fare;
}

/** Contact corrections only; the price, payment and trip status have their own flows. */
export async function updateBookingContact(
  bookingId: string,
  c: { customer: string; phone: string; notes: string; email?: string; keepEmail?: boolean; whatsapp?: { countryCode: string; number: string; e164: string; sameAsMobile: boolean } },
) {
  // The raw number is held in booking_contacts, written only by the server; partners never read it.
  // A blank phone keeps the saved one; so does a blank email with keepEmail.
  await callFunction("updateBookingContact", { bookingId, customer: c.customer, phone: c.phone, notes: c.notes, email: c.email ?? "", keepEmail: c.keepEmail === true });
}

export const newRequestId = () => `adm_${crypto.randomUUID().replace(/-/g, "")}`;
