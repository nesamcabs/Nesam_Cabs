/**
 * Trip actions. Each is a server function that validates the step order, stamps
 * the time, records where it happened and ignores a repeated tap. The app never
 * writes a trip's status or step itself.
 */
import * as Application from 'expo-application';
import { CLIENT_PLATFORM } from './platform';
import { callFunction, newId } from './callables';
import type { TollReceipt, TripSubStatus } from '../types/driver';

export interface Fix {
  lat: number;
  lng: number;
  accuracy?: number | null;
  capturedAt?: number | null;
}

export type TripStep = Exclude<TripSubStatus, 'Not Started'>;

/** One idempotency key per button press attempt: a retry or double tap changes nothing the second time. */
export const newRequestId = () => newId('trip');

const fixOf = (f?: Fix | null) => (f ? { lat: f.lat, lng: f.lng, accuracy: f.accuracy ?? undefined, capturedAt: f.capturedAt ?? undefined } : undefined);

export function advanceTrip(args: { bookingId: string; to: TripStep; location?: Fix | null; endOdometer?: number; totalKm?: number; tolls?: TollReceipt[]; requestId: string;
  /** A metered Local ride: the server works out the kilometres and hours itself. */
  meter?: { endAtMs: number }; points?: object[];
  /** The closing screen of a typed-kilometre trip: the end photo was taken, the kilometres checked, the money received. */
  flow?: 2; kmConfirmed?: boolean; collectedBy?: 'Cash' | 'UPI' }) {
  return callFunction<unknown, { ok: boolean; duplicate: boolean; stage: TripStep }>('advanceTrip', {
    bookingId: args.bookingId,
    to: args.to,
    location: fixOf(args.location),
    platform: CLIENT_PLATFORM,
    // DVF-05: the server keeps the office's minimum app version for trip steps (none on the web).
    appVersion: Application.nativeApplicationVersion ?? '',
    requestId: args.requestId,
    ...(args.endOdometer !== undefined ? { endOdometer: args.endOdometer } : {}),
    ...(args.totalKm !== undefined ? { totalKm: args.totalKm } : {}),
    ...(args.tolls ? { tolls: args.tolls } : {}),
    ...(args.meter ? { meter: args.meter, points: args.points ?? [] } : {}),
    ...(args.flow ? { flow: args.flow, kmConfirmed: args.kmConfirmed === true, ...(args.collectedBy ? { collectedBy: args.collectedBy } : {}) } : {}),
  });
}

/** The customer's bill line by line (before GST), its GST and total, as the server worked it out. */
export interface CustomerBill {
  lines: { key: string; label: string; detail?: string; amount: number }[];
  tax: { label: string; amount: number }[];
  total: number;
}

export interface TypedBill {
  bill?: CustomerBill;
  /** The kilometres the fare covered, and those run beyond them. */
  coveredKm?: number;
  extraKm?: number;
  /** Already paid by the customer. */
  paid?: number;
  km: number;
  bookedKm: number;
  kmCheck: 'ok' | 'confirm';
  fare: number;
  tolls: number;
  toCollect: number;
  /** The server will record the payment itself when the trip is closed. */
  autoRecord: boolean;
  companyPays: boolean;
  method: 'Cash' | 'UPI';
  /** DVF-02: receipts the server will not bill, with the reason (a newer server only). */
  heldTolls?: { id: string; name: string; amount: number; reasonText: string }[];
}

/** What the typed kilometres come to, before the trip is closed. Refused when they are far beyond the booking. */
export const previewTypedEnd = (bookingId: string, totalKm: number, tolls: TollReceipt[]) =>
  callFunction<unknown, TypedBill>('previewTripEnd', { bookingId, totalKm, tolls, platform: CLIENT_PLATFORM });

/**
 * The customer's number for the call button. The server releases it only to the booking's current
 * assigned driver from 8 hours before pickup, and logs every request. Raw numbers are never stored.
 */
export const revealCustomerContact = (bookingId: string) =>
  callFunction<unknown, { phone: string; name: string }>('getCustomerContact', { bookingId, platform: CLIENT_PLATFORM });

/** Closes a trip whose customer did not come. The server checks the wait and records where the driver is. */
export const driverCustomerNoShow = (bookingId: string, location: Fix | null, calledCustomer: boolean) =>
  callFunction<unknown, { ok: boolean; duplicate: boolean; charge: number }>('driverCustomerNoShow', { bookingId, location: fixOf(location), calledCustomer, platform: CLIENT_PLATFORM });

export const verifyBoarding = (bookingId: string, otp: string) => callFunction<unknown, { ok: boolean }>('verifyBoarding', { bookingId, otp });

export interface CollectionInput {
  bookingId: string;
  amount: number;
  /** One of the methods recordPayment accepts (settings/payment_methods, Cash / UPI / Bank Transfer by default). */
  method: string;
  reference: string;
  notes?: string;
  requestId: string;
}

/** The driver records money collected from the customer; it is saved as a payment against them. */
export const recordCollection = (i: CollectionInput) =>
  callFunction<unknown, { id: string; duplicate: boolean }>('recordPayment', {
    bookingId: i.bookingId,
    amount: i.amount,
    method: i.method,
    reference: i.reference,
    notes: i.notes ?? '',
    requestId: i.requestId,
    collectorType: 'driver',
  });

export const acknowledgePenalty = (penaltyId: string) => callFunction<unknown, { ok: boolean }>('acknowledgePenalty', { penaltyId, confirmed: true });
export const disputePenalty = (penaltyId: string, note: string) => callFunction<unknown, { ok: boolean }>('disputePenalty', { penaltyId, note });
