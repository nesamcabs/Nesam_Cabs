// Operational (post-approval) types for the Vendor app. The Vendor Web
// dashboard types in ./vendor.ts carried mock-oriented unions; these mirror
// the documents firestore.rules actually governs.

/** How a published duty treats an expense: inside the payout, paid on top by the customer, or not part of the trip. */
export type TermValue = 'Included' | 'At actuals' | 'Not applicable';
export interface DutyTerms {
  driverBata: TermValue;
  toll: TermValue;
  parking: TermValue;
  stateTax: TermValue;
  nightAllowance: TermValue;
}

export interface MarketTrip {
  /** The server's mark of a local booking, and whether it was a "Ride now" (utils/immediateLocal.ts). */
  localDuty?: boolean;
  rideNow?: boolean;
  addOns?: { roofCarrier: boolean; pets: boolean };
  id: string;
  bookingId: string;
  route: string;
  /** Area-level places; lat / lng are approximate (about a kilometre) and only on duties that carry them. */
  /** `district` is what a partner reads before taking the duty; absent on duties published before it was sent. */
  pickup: { address: string; city: string; district?: string; time: string; lat?: number; lng?: number };
  drop: { address: string; city: string; district?: string; lat?: number; lng?: number };
  /** The expense terms the duty was published on (Publish duty); null for a duty published without them. */
  terms?: DutyTerms | null;
  /** A tour's places between pickup and drop, in order (Multicity / round trip). */
  via?: string[];
  travelDate: string;
  service: string;
  tripType: string;
  /** Round Trip: the time-based package sold (Customer UX v7), one line, e.g. "Next-Day Return · 400 km included · ends 17 Nov, 11:45 pm". */
  packageLine?: string;
  /** How long a round trip or an hourly rental was booked for ("2 Days", "5 Hrs"). */
  duration?: string;
  vehicleCategory: string;
  /** The category's id, and its display name set in the admin panel (e.g. "Wagon R or Similar"); `vehicleCategory` stays the class used for matching. */
  vehicleCategoryId: string;
  carName: string;
  /** 'cng' or 'diesel_petrol' as booked; empty on duties published before it was recorded. */
  fuelType: string;
  /** Bidding duties: the payout starts at `startOffer` and rises `stepPercent`% every `intervalMinutes` (0 when it does not rise). */
  startOffer: number;
  stepPercent: number;
  intervalMinutes: number;
  distanceKm: number;
  offeredPayout: number;
  status: string;
  bidCount: number;
  createdMs: number;
  /** 'accept_offer' = take the current offer; 'bid_review' = counter-bid NESAM reviews; '' = older post (both). */
  mode: 'accept_offer' | 'bid_review' | '';
  publishedMs: number;
  /** Pickup instant (ms); 0 when the post does not carry one. */
  pickupMs: number;
  /** Offer closes at this time (ms); 0 = until pickup. */
  cutoffMs: number;
  /** Set on a duty offered to this vendor by Priority Dispatch: stage 1 is the first group, until `endsAtMs`. */
  priority?: { stage: 1 | 2; endsAtMs: number; cycle: number };
}

export type BidStatus = 'Pending Review' | 'Accepted' | 'Rejected' | 'Outbid' | string;

export interface VendorBid {
  id: string;
  tripId: string;
  bookingId: string;
  offeredPayout: number;
  vendorCounterRate: number;
  biddingNote: string;
  status: BidStatus;
  submittedAt: Date | null;
  autoAcceptConsent: boolean;
}

export interface VendorBooking {
  /** "Pay to confirm" on a cash duty (server-written): what is owed and by when. */
  payToConfirm?: { status: string; amount: number; share: number; penalty: number; payByMs: number };
  /** What the office's fuel rule reads (utils/fuelRule.ts): which cars may take this duty. */
  fuel?: import('../utils/fuelRule').FuelFacts;
  addOns?: { roofCarrier: boolean; pets: boolean; carrierCharge: number; petCharge: number };
  id: string;
  bookingId: string;
  customerName: string;
  /** Always empty for vendors: the customer's number is never shared with a vendor. */
  customerPhone: string;
  customerPhoneMasked: string;
  pickupAddress: string;
  dropAddress: string;
  /** The assignment-missed penalty this duty was accepted on (Booking Rules & Penalties); null when none was recorded. */
  missedPenalty?: { amount: number; automatic: boolean } | null;
  /** The driver no-show penalty and waiting time this duty was accepted on; null when none was recorded. */
  noShow?: { amount: number; waitMinutes: number } | null;
  /** A tour's places between pickup and drop, in order (Multicity / round trip). */
  via?: string[];
  date: string;
  time: string;
  vehicleCategory: string;
  status: string;
  tripStage: string;
  driverId: string;
  driverName: string;
  driverPhone: string;
  vehicleId: string;
  vehicleNumber: string;
  fare: number;
  /** The agreed fleet payout recorded on the booking; 0 when none is recorded (see payoutRecorded). */
  vendorPayout: number;
  payoutRecorded: boolean;
  /** true once NESAM finance finalized the trip; vendorPayout is then the finalized amount. */
  payoutFinalized: boolean;
  tollCharges: number;
  paymentMethod: string;
  confirmedAt: Date | null;
  completedAt: Date | null;
  pickupAt: Date | null;
  tripType: string;
  packageLine?: string;
  includedKm: number;
  /** How long it was booked for ("2 Days", "5 Hrs"); '' for any other trip. */
  duration?: string;
  tripSubStatus: string;
  paymentStatus: string;
  acceptedAt: Date | null;
  /** Driver + vehicle must be confirmed by this time (server-set when the duty is accepted). */
  assignBy: Date | null;
  driverResponse: { viewedAt: Date | null; acknowledgedAt: Date | null } | null;
  cancellationRequest: { requestId: string; status: string; quotedPenalty: number } | null;
  /** What the assigned driver's app recorded, stage by stage (functions/src/trips.ts advanceTrip / verifyBoarding). */
  trip: TripProgress;
  /** Collections recorded on the booking (bookings/{id}.paymentSummary); null before any is recorded. */
  payment: BookingPayment | null;
  /** The local duty a driver took this order on (local_shifts/{id}); '' otherwise. */
  localShiftId?: string;
  /** Hourly-rental package hours, and the time it used (server record at trip end). */
  rentalHours?: number;
  rentalUsage?: { usedMinutes: number; overtimeMinutes: number; extraHours: number; extraHourRate: number; indicativeExtra: number } | null;
}

export interface TripProgress {
  assignedAt: Date | null;
  reachedPickupAt: Date | null;
  boardingVerifiedAt: Date | null;
  startedAt: Date | null;
  endedAt: Date | null;
  startOdometer: number;
  endOdometer: number;
  /** Total kilometres the driver entered at trip end. */
  totalKm: number;
  extraKm: number;
  tolls: { name: string; amount: number }[];
  /** Final customer fare after the trip (0 until the trip ends). */
  finalFare: number;
  /** The entered kilometres and the odometer disagree; the office reviews it. */
  distanceFlagged: boolean;
  /** Vehicle photo check before the start: 'Submitted' when done. */
  vehicleCheck: string;
}

export interface BookingPayment {
  amountDue: number;
  /** Received directly by your driver / business (cash, UPI to the partner): adjusted at settlement. */
  partnerCashHeld: number;
  /** Received by NESAM (advance, company UPI, gateway). */
  companyCollected: number;
  balanceDue: number;
  status: string;
}

export type VehicleStatus = 'Active' | 'Maintenance' | 'Inactive';
export type ReviewStatus = 'Pending' | 'Approved' | 'Rejected';
export interface DocVerdict {
  ok: boolean;
  why: string;
  /** The expiry date the office checked. */
  expiry: string;
}

export interface FleetVehicle {
  id: string;
  vehicleNumber: string;
  category: string;
  /** The duty class the category maps to; absent on older vehicle records. */
  vehicleClass?: string;
  make: string;
  model: string;
  year: string;
  /** Optional vehicle colour (vehicles/{id}.color). */
  color?: string;
  seatingCapacity: number;
  fuelType: string;
  status: VehicleStatus;
  /** The office's hold on the vehicle and any dispute on it; only the office writes these. */
  accountStatus?: string;
  disputeStatus?: string;
  docStatus: ReviewStatus;
  rejectionReason: string;
  /** The office's latest decision on each uploaded file, by its URL. */
  docVerdicts?: Record<string, DocVerdict>;
  assignedDriverId: string;
  assignedDriverName: string;
  rcNumber: string;
  rcDocUrl: string;
  /** The back of the RC; vehicles added before it was asked for have none. */
  rcBackDocUrl?: string;
  insuranceExpiry: string;
  insuranceDocUrl: string;
  fitnessExpiry: string;
  fitnessDocUrl: string;
  permitExpiry: string;
  statePermitDocUrl: string;
  /** Optional photo of the vehicle (vehicles/{id}.photoUrl). On a bike this is the front photo. */
  photoUrl?: string;
  /** A bike's back photo (vehicles/{id}.backPhotoUrl). */
  backPhotoUrl?: string;
  /** A roof carrier is fitted (offered for 6-passenger and CNG vehicles) and its photo. */
  roofCarrier?: boolean;
  roofCarrierPhotoUrl?: string;
}

export interface FleetDriver {
  id: string;
  name: string;
  phone: string;
  photoUrl: string;
  approvalStatus: string;
  presenceStatus: string;
  fleetStatus: 'Active' | 'Suspended';
  licenseNumber: string;
  licenseExpiry: string;
  vehicleType: string;
  ownVehicleNumber: string;
  assignedVehicleId: string;
  assignedVehicleNumber: string;
  rating: number;
  docStatus: string;
}

export interface DriverInviteRecord {
  phone: string;
  name: string;
  vehicleAssignment: string;
  createdAt: Date | null;
  /** NESAM's decision on a driver the vendor added: Pending until the office approves (or rejects with a reason). */
  approval: 'Pending' | 'Approved' | 'Rejected';
  rejectionReason: string;
  licenseNumber: string;
}

export interface VendorPayoutRequest {
  id: string;
  amount: number;
  method: 'UPI' | 'Bank Transfer';
  details: string;
  status: string;
  requestedAt: string;
  utr: string;
  processedAt: string;
  createdMs: number;
  /** TDS taken from this payout; the rest of `amount` is what is transferred. */
  tdsAmount?: number;
}

/** wallets/vendor_{uid}, written only by the server (functions/src/ledger.ts). */
export interface WalletDetails {
  /** Withdrawable now; negative when cash collected exceeds earnings. */
  available: number;
  /** Earnings on trips whose customer payment is not verified yet. */
  pending: number;
  /** Held for open payout requests. */
  reserved: number;
  paidOut: number;
  cashCollected: number;
  tripEarnings: number;
  tollReimbursements: number;
}

/** wallet_ledger entry (schema 2) for this vendor. */
export interface LedgerRecord {
  id: string;
  type: string;
  direction: 'credit' | 'debit';
  amount: number;
  status: string;
  bookingCode: string;
  /** The trip an entry belongs to; empty for a payout, recharge or office entry. */
  bookingId?: string;
  createdAt: Date | null;
}
