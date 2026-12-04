import type { Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { gstState } from './domain/gst';
import { gstinState, recordGstin } from './domain/gstin';
import { parseSupplierProfile, supplierFor, type SupplierProfile } from './domain/gstSupplier';
import { stateFromAddress } from './domain/gstInvoice';
import { stateCodesOfPin } from './domain/pincodeLookup';
import { placePincode } from './domain/hillStations';
import { reverseGstState } from './placePincode';
import type { GeoPlace } from './domain/types';

export const GST_REGISTRATIONS_DOC = 'business_config/gst_registrations';

/** The company registration (Settings → Company) and any further registrations with their brand / service assignments. */
export async function loadSupplierProfile(tx?: Transaction): Promise<SupplierProfile> {
  const refs = [db.doc('settings/config'), db.doc(GST_REGISTRATIONS_DOC)];
  const [company, extra] = await Promise.all(refs.map((ref) => (tx ? tx.get(ref) : ref.get())));
  return parseSupplierProfile(company!.data(), extra!.data());
}

/** The supplier fields of a pricing request. '' state = no usable registration: the split stays pending. */
export function supplierInput(profile: SupplierProfile, brand: string | undefined, service: string): { supplierState: string; supplierGstin?: string; supplierRegistrationId?: string } {
  const s = supplierFor(profile, brand, service);
  return s ? { supplierState: s.state, supplierGstin: s.gstin, supplierRegistrationId: s.registrationId } : { supplierState: '' };
}

/**
 * The pickup's state, for any pickup in India, from trusted sources only:
 *   1. the master location at these coordinates;
 *   2. the server's own reverse geocode of the coordinates (needs GOOGLE_MAPS_SERVER_API_KEY).
 * '' when neither can say. Address text sent by an app is never used: the booking is priced with its split pending, and
 * the office confirms the place of supply before an invoice is issued.
 */
export async function fareBoardingState(pickup: GeoPlace, requestedId?: unknown): Promise<string> {
  return (await masterState(pickup, requestedId)) || (await reverseGstState(pickup));
}

/** What an address and its pincode suggest, for the office to check when confirming a pending place of supply. Never used for pricing. */
export function addressStateSuggestion(place: Pick<GeoPlace, 'name' | 'address' | 'pincode'>): string {
  const named = stateFromAddress(place.address);
  const pinStates = stateCodesOfPin(placePincode(place));
  if (named) return !pinStates.size || pinStates.has(named) ? named : '';
  return pinStates.size === 1 ? [...pinStates][0]! : '';
}

async function masterState(pickup: GeoPlace, requestedId: unknown): Promise<string> {
  const id = pickup.id !== 'pin' ? pickup.id : typeof requestedId === 'string' ? requestedId : '';
  if (!id || id === 'pin' || id.includes('/') || id.length > 150) return '';
  const location = (await db.doc(`locations/${id}`).get()).data();
  if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) return '';
  // A caller cannot select a cheaper state's master while supplying another map position.
  if (Math.abs(location.lat - pickup.lat) > 0.0001 || Math.abs(location.lng - pickup.lng) > 0.0001) return '';
  let current = location;
  const seen = new Set([id]);
  for (let hop = 0; hop < 5; hop++) {
    const state = gstState(current.state);
    if (state) return state;
    const parent = current.parentLocationId;
    if (typeof parent !== 'string' || !parent || parent.includes('/') || seen.has(parent)) return '';
    seen.add(parent);
    const row = (await db.doc(`locations/${parent}`).get()).data();
    if (!row) return '';
    current = row;
  }
  return '';
}

/** The recipient fields of a pricing request: only a verified GSTIN makes a registered recipient. */
export function recipientInput(record: Record<string, unknown> | undefined): { recipientState: string; recipientAddressState: string; recipientGstinPending?: boolean } {
  const gstin = recordGstin(record);
  return { recipientState: gstinState(gstin.verified), recipientAddressState: gstState(record?.billingState || record?.state), ...(gstin.entered && !gstin.verified ? { recipientGstinPending: true } : {}) };
}
