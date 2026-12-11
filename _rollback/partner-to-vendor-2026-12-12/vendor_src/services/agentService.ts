// Agent accounts (functions/src/agents.ts): a separate sign-in inside the Partner app, reached by "Agent Login" or by
// the office's 12-hour invite link (<portal>/?agent=CODE).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { doc, onSnapshot } from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { auth, db, storage } from '../config/firebase';
import { callPublic } from './backend';
import { callFunction } from './callables';
import { PickerError, uriToBlob, type LocalFile } from './storageService';

export type AgentStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export interface AgentRecord { code?: string; name?: string; business?: string; status: AgentStatus; reason?: string }
export interface AgentGate { on: boolean; invite?: 'open' | 'expired' | 'used' | 'cancelled' | 'invalid'; expiresAtMs?: number }
export interface AgentForm { name: string; business: string; address: string; upi: string; email: string; panNumber: string; termsVersion?: string }
/** The four photos of an application, all required. */
export interface AgentPhotos { aadhaarFront: LocalFile; aadhaarBack: LocalFile; panPhoto: LocalFile; selfie: LocalFile }

const KEY = 'nesam.agentMode';

const readLink = (): string => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return '';
  const m = /[?&]agent=([A-Za-z0-9_-]{20,64})/.exec(window.location?.search ?? '');
  return m ? m[1]! : '';
};

let linkToken = readLink();
let agentMode = !!linkToken;

export const agentLinkToken = (): string => linkToken;
export const isAgentMode = (): boolean => agentMode;

export function setAgentMode(on: boolean): void {
  agentMode = on;
  void (on ? AsyncStorage.setItem(KEY, '1') : AsyncStorage.removeItem(KEY)).catch(() => undefined);
}

/** Remembered across a reload or app restart, so a signed-in agent never sees the fleet screens. */
export async function restoreAgentMode(): Promise<void> {
  if (linkToken) return setAgentMode(true);
  try {
    if ((await AsyncStorage.getItem(KEY)) === '1') agentMode = true;
  } catch {
    // Starts as the fleet sign-in.
  }
  return undefined;
}

/** Leaving the agent side: forget the choice and take the invite code off the address. */
export function leaveAgentMode(): void {
  if (linkToken && typeof window !== 'undefined') window.history?.replaceState(null, '', window.location.pathname);
  linkToken = '';
  setAgentMode(false);
}

export const getAgentGate = (token = ''): Promise<AgentGate> => callPublic<AgentGate>('getAgentGate', token ? { token } : {});

export function subscribeToAgent(uid: string, onData: (agent: AgentRecord | null) => void, onError: (e: unknown) => void): () => void {
  return onSnapshot(doc(db, 'agents', uid), (snap) => onData(snap.exists() ? (snap.data() as AgentRecord) : null), onError);
}

/** One photo into the applicant's own folder (storage.rules agents/{uid}). Returns its path. */
async function uploadPhoto(kind: 'aadhaar-front' | 'aadhaar-back' | 'pan' | 'selfie', file: LocalFile): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new PickerError('Your session has expired. Please sign in again.');
  if (!/^image\/(jpeg|png|webp)$/.test(file.mimeType)) throw new PickerError('Take a photo (JPG or PNG).');
  if (!file.size || file.size >= 10 * 1024 * 1024) throw new PickerError('The photo must be smaller than 10 MB.');
  const ext = file.mimeType === 'image/png' ? 'png' : file.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const path = `agents/${uid}/${kind}-${Date.now()}.${ext}`;
  await uploadBytes(ref(storage, path), await uriToBlob(file.uri), { contentType: file.mimeType });
  return path;
}

export async function submitAgentApplication(token: string, form: AgentForm, photos: AgentPhotos): Promise<void> {
  const [aadhaarFront, aadhaarBack, panPhoto, selfie] = await Promise.all([
    uploadPhoto('aadhaar-front', photos.aadhaarFront),
    uploadPhoto('aadhaar-back', photos.aadhaarBack),
    uploadPhoto('pan', photos.panPhoto),
    uploadPhoto('selfie', photos.selfie),
  ]);
  await callFunction('submitAgentApplication', { token, form: { ...form, aadhaarFront, aadhaarBack, panPhoto, selfie } });
}

// ── An approved agent's account (functions/src/agentBookings.ts) ──────────

export const AGENT_TERMS_VERSION = '2026-12-06';

export interface AgentBid { id: string; name: string; amount: number }
export interface AgentBookingCard {
  id: string; code: string; status: string; tripType: string; vehicle: string; pickup: string; drop: string; date: string; time: string;
  customer: string; fare: number; mode: 'fixed' | 'bid'; payment: 'Cash' | 'Online'; payout: number; bidStart: number; kmLimit: number; extraKmRate: number; paid: boolean; paymentLink: string;
  share: number; shareFinal: boolean; driver: { name: string; phone: string; vehicle: string } | null; otp: string; bids: AgentBid[];
  canCancel: boolean; cancelCharge: number;
}
export interface AgentHomeData {
  agent: { code: string; name: string; business: string; upi: string };
  rules: { on: boolean; ready: boolean; priceRule: 'fare' | 'extra'; maxExtra: number; deposit: number; cancelCharge: number; fixed: boolean; bid: boolean };
  depositHeld: number;
  wallet: { available: number; pending: number; reserved: number; paidOut: number; earned: number };
  withdraw: { on: boolean; min: number; tdsPercent: number };
  entries: { type: string; direction: 'credit' | 'debit'; amount: number; status: string; note: string }[];
  payouts: { amount: number; status: string; reference: string }[];
  bookings: AgentBookingCard[];
  categories: { id: string; name: string }[];
}
export interface AgentPlace { name: string; address: string; lat: number; lng: number; type: 'airport' | 'other' }
export interface AgentTrip {
  tripType: 'One Way' | 'Round Trip' | 'Local Rental' | 'Airport Taxi' | 'Multicity';
  categoryId: string; scheduledAt: string; pickup: AgentPlace; drop: AgentPlace; tripDays?: number; rentalHours?: number; notes: string;
  /** Multicity only: the cities between the pickup and the final drop, in order. */
  stops?: AgentPlace[];
}
/** The NESAM fare is never sent to an agent. `total`, `taxable` and `maxBid` come back only when the agent's own fare was sent. */
export interface AgentQuote {
  categoryName: string; roadKm: number; companyPercent: number; bidOpen: boolean;
  total?: number; taxable?: number; maxBid?: number;
}

export const loadAgentHome = () => callFunction<Record<string, never>, AgentHomeData>('agentHome', {});
export const searchPlaces = (query: string) => callFunction<{ query: string }, { places: AgentPlace[] }>('searchGooglePlaces', { query }, 30000);
export const quoteAgentTrip = (trip: AgentTrip, fare?: number) => callFunction<{ trip: AgentTrip; fare?: number }, AgentQuote>('agentQuote', { trip, ...(fare ? { fare } : {}) }, 60000);
/** The agent fixes the fare, the km limit, the rate beyond it and the bidding range; there is no fixed payout. */
export const bookAgentTrip = (data: {
  requestId: string; trip: AgentTrip; customerName: string; customerPhone: string; payment: 'Cash' | 'Online';
  fare: number; kmLimit: number; extraKmRate: number; bidStart: number; bidClose: number;
}) => callFunction<typeof data, { id: string; bookingCode: string; published: boolean }>('agentBook', data, 120000);
export const awardAgentBid = (bookingId: string, bidId: string) => callFunction('agentAwardBid', { bookingId, bidId });
export const cancelAgentBooking = (bookingId: string, reason: string) => callFunction<{ bookingId: string; reason: string }, { charge: number }>('agentCancel', { bookingId, reason });
export const agentPaymentLink = (bookingId: string) => callFunction<{ bookingId: string }, { url: string; amount: number }>('agentPaymentLink', { bookingId });
export const requestAgentPayout = (requestId: string, amount: number) => callFunction('requestAgentPayout', { requestId, amount });
