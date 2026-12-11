/**
 * Admin booking operations. Every one is a server function that validates the
 * booking state machine, checks the caller's permission and writes an audit
 * entry; the screens only collect input and show the result.
 */
import { callFunction, newId } from "./callables";

export interface ChannelResult {
  channel: string;
  status: string;
  error?: string;
}

/** Approval is a review decision only: it does not publish the booking or notify partners. */
export const approveBooking = (bookingId: string, note = "") =>
  callFunction<unknown, { ok: boolean; published: boolean; customerChannels: ChannelResult[]; autoPublish?: { state: string; reason?: string } | null }>("approveBooking", { bookingId, note }, 120000);

/** Fulfilment route 1: publish an approved booking to Open Duties. `payout` (whole rupees) needs finance access; omit it to use the tariff's partner payout. */
export const publishToMarketplace = (bookingId: string, payout?: number, options: Record<string, unknown> = {}) =>
  callFunction<unknown, { bookingId: string; offeredPayout: number; partnersNotified: number; duplicate?: boolean; priority?: { groupSize: number; firstStageSeconds: number } }>("postBookingToMarketplace", { booking: bookingId, ...(payout != null ? { payout } : {}), ...options }, 120000);

/** Audited exception to the pickup GPS gate: staff mark a trip as reached with a written reason. */
export const overrideReachedPickup = (bookingId: string, reason: string) =>
  callFunction<unknown, { ok: boolean }>("overrideReachedPickup", { bookingId, reason });

/** What the server will bill (preview) or billed for a trip the office closes. */
export interface CloseSummary {
  quotedFare: number; fare: number; totalKm: number | null; extraKm: number; extraKmAmount: number | null;
  tollCharges: number; tolls: { name: string; amount: number }[]; amountDue: number; fareReview: boolean;
}
export interface OfficeCloseInput {
  bookingId: string;
  totalKm: number;
  charges: { toll: number; parking: number; permit: number };
  /** true = only work out the figures; nothing is saved. */
  dryRun: boolean;
  reason?: string;
  requestId?: string;
}
export const officeCloseTrip = (i: OfficeCloseInput) => callFunction<OfficeCloseInput, { ok: boolean; duplicate: boolean; summary: CloseSummary }>("officeCloseTrip", i);

export type OfficeDutyAction = "end" | "pause" | "resume" | "release";
/** The office's control of a driver's local duty. "release" takes one not-yet-picked-up order off it. */
export const officeLocalDuty = (i: { shiftId: string; action: OfficeDutyAction; reason: string; bookingId?: string }) =>
  callFunction<typeof i, { ok: boolean; status: string }>("officeLocalDuty", i);

/** Finance moves a partner settlement through Processing / Paid / Failed / On Hold. */
export const updateSettlement = (i: { bookingId: string; action: "processing" | "paid" | "failed" | "hold" | "release"; reference?: string; method?: "UPI" | "Bank Transfer"; reason?: string; holdOwner?: string; holdDeadline?: string }) =>
  callFunction<typeof i, { ok: boolean }>("updateSettlement", i);

/** Saves one section of the tariff (base rates, a city's local fare, a rental minimum or a rental package) against the version the editor loaded. */
export const saveTariffSection = (i: { section: "petCharge" | "baseRates" | "localPickupDrop" | "rentalMinimum" | "rentalPackage" | "extraCharges" | "brandOverride" | "fareGst" | "displayMarkup" | "strikeRule" | "roundTripTimeBased" | "hillStation"; expectedVersion: number; reason: string; class?: string; cityId?: string; hours?: number; minHours?: number; brand?: string; service?: string; clearOverride?: boolean; data?: unknown }) =>
  callFunction<typeof i & { latest: boolean }, { version: number; extraChargesVersion?: number }>("saveTariffSection", { ...i, latest: true });

export interface ExtraUsageInput {
  stops: { stopId: string; waitedMinutes: number }[] | null; hill: boolean | null; carrier: boolean | null;
}
/** Records what happened on a trip (per stop; null = not recorded). No amount is sent: the server prices it on approval. */
export const recordExtraUsage = (i: { bookingId: string; expectedRevision: number; usage: ExtraUsageInput; note?: string }) =>
  callFunction<typeof i, { revision: number }>("recordExtraUsage", i);
/** Finance approves or rejects one specific revision; approval posts the server-computed customer charge and partner credit. */
export const reviewExtraUsage = (i: { bookingId: string; revision: number; decision: "approve" | "reject"; note?: string }) =>
  callFunction<typeof i, { status: "approved" | "rejected"; revision: number; customerTotalPaise?: number }>("reviewExtraUsage", i);

export interface FixedRouteFareData {
  brand?: string; fareService?: string;
  originLocationId: string; destinationLocationId: string; vehicleCategoryId: string; serviceId: string;
  customerFare: number; partnerPayout: number; gstMode: "included" | "excluded"; peakAdjustment: "apply" | "exclude"; reverseDirection: boolean;
  status: "Active" | "Inactive"; priority: number; effectiveFrom: string; effectiveUntil: string;
}
/** Creates (no ruleId), edits (ruleId + the version the editor loaded) or enables / disables a fixed route fare. */
export const saveFixedRouteFare = (i: { ruleId?: string; expectedVersion?: number; reason: string; action?: "status" | "delete"; status?: "Active" | "Inactive"; data?: FixedRouteFareData }) =>
  callFunction<typeof i, { id: string; version: number; deleted?: boolean }>("saveFixedRouteFare", i);

/** Fulfilment route 2: reserve an approved booking to a Vendor, which then assigns its own driver and vehicle. */
export const assignVendor = (i: { bookingId: string; vendorId: string; payout?: number; reason?: string }) =>
  callFunction<typeof i, { ok: boolean; vendorName: string; payout: number }>("assignVendor", i);

export const rejectBooking = (bookingId: string, reason: string) => callFunction<unknown, { ok: boolean }>("rejectBooking", { bookingId, reason });

export interface CancelInput {
  bookingId: string;
  reason: string;
  cancellationCharge?: number;
  refundEligible?: boolean;
  refundAmount?: number;
  refundMethod?: string;
  /** An accepted trip that did not run: whose side it was. */
  faultParty?: "customer" | "driver" | "other";
}
export const cancelBooking = (i: CancelInput) => callFunction<CancelInput, { ok: boolean; refundAmount: number; amountPaid: number }>("cancelBooking", i);

/** Runs the auto-cancel check now (bookings nobody accepted, 30 minutes after pickup). */
export const runBookingAutoCancel = () => callFunction<unknown, { ok: boolean; ran: boolean; cancelled?: number }>("runBookingAutoCancel", {});

export interface RefundUpdate {
  bookingId: string;
  status: "Processing" | "Completed" | "Failed" | "Rejected";
  method?: string;
  reference?: string;
  note?: string;
  amount?: number;
}
export const updateRefund = (i: RefundUpdate) => callFunction<RefundUpdate, { ok: boolean }>("updateRefund", i);

export interface AssignInput {
  bookingId: string;
  /** Empty / omitted removes the current assignment. */
  driverId?: string;
  vehicleId?: string;
  reason: string;
  force?: boolean;
  /** The customer agreed to a vehicle outside the booked category; `reason` records it. */
  customerApprovedVehicle?: boolean;
  /** Taking the duty from whoever holds it: the office's reason, and apply / waive for its charge (unallocationService). */
  reasonId?: string;
  quotedPenalty?: number;
  penalty?: "apply" | "waive";
  waiverNote?: string;
}
export const assignDriver = (i: AssignInput) => callFunction<AssignInput, { ok: boolean; action: "assign" | "reassign" | "remove" }>("assignDriver", i);

export const acknowledgeUnassignedAlert = (bookingId: string) => callFunction<unknown, { ok: boolean }>("acknowledgeUnassignedAlert", { bookingId });

export type PaymentMethodName = "Cash" | "UPI" | "Bank Transfer";
export type CollectorType = "admin" | "driver" | "vendor" | "staff" | "system";

export interface PaymentInput {
  bookingId: string;
  amount: number;
  method: string;
  kind?: "advance" | "partial" | "final";
  collectorType: CollectorType;
  reference?: string;
  notes?: string;
  paymentDate?: string;
  /** Idempotency key: a retried request never records the payment twice. */
  requestId?: string;
}
export const recordPayment = (i: PaymentInput) =>
  callFunction<PaymentInput, { id: string; duplicate: boolean }>("recordPayment", { ...i, requestId: i.requestId ?? newId("pay") });

export const voidPayment = (bookingId: string, paymentId: string, reason: string) =>
  callFunction<unknown, unknown>("voidPayment", { bookingId, paymentId, reason });

// FIN-09: correcting a receipt after the trip is final (functions/src/paymentCorrections.ts). Nothing is deleted: the
// original is marked Reversed, a new receipt is added where the money really arrived, the partner ledger is compensated.
export type CorrectionKind = "recorded_in_error" | "paid_to_company" | "method_changed" | "duplicate_entry" | "amount_corrected" | "dispute";
export interface CorrectionInput {
  bookingId: string;
  paymentId: string;
  kind: CorrectionKind;
  reason: string;
  amount?: number;
  method?: string;
  reference?: string;
  /** "YYYY-MM-DD" (India) the money reached NESAM, for "paid to company". */
  paymentDate?: string;
  duplicateOfId?: string;
}
export interface CorrectionRisk { affectsLedger: boolean; afterPeriodClose: boolean; overLimit: boolean; highRisk: boolean; reasons: string[] }
export const requestPaymentCorrection = (i: CorrectionInput) =>
  callFunction<CorrectionInput & { requestId: string }, { id: string; status: "Applied" | "Requested"; duplicate: boolean; risk: CorrectionRisk | null }>(
    "requestPaymentCorrection", { ...i, ...(i.paymentDate ? { paymentDate: `${i.paymentDate}T12:00:00+05:30` } : {}), requestId: newId("corr") });
export const decidePaymentCorrection = (correctionId: string, decision: "approve" | "reject", note: string) =>
  callFunction<unknown, { id: string; status: string }>("decidePaymentCorrection", { correctionId, decision, note });

export interface FareAdjustmentInput {
  enabled: boolean;
  name: string;
  direction: "increase" | "decrease";
  percent: number;
  startDate: string;
  endDate: string;
  reason: string;
  expectedVersion?: number;
  offServices?: string[];
  offClasses?: string[];
  /** Services switched off for one vehicle class only. */
  offByClass?: Record<string, string[]>;
  perVehicle?: boolean;
  rates?: Record<string, Record<string, number>>;
  /** 'per_km': rupees for each km in place of the percentage (percent is then 0). */
  unit?: "percent" | "per_km";
  perKm?: number;
  kmRates?: Record<string, Record<string, number>>;
}
/** `scoped` is answered by a server that knows the on / off and per-vehicle choices. */
export const saveFareAdjustment = (i: FareAdjustmentInput) => callFunction<FareAdjustmentInput, { version: number; scoped?: boolean; byVehicle?: boolean; byKm?: boolean }>("saveFareAdjustment", i);

export interface PlatformFeeInput {
  /** Per service: outstation, local, rental, airport, multicity. */
  services: Record<string, { enabled: boolean; percent: number; min: number; cap: number }>;
  expectedVersion?: number;
}
export interface NightAllowanceInput { enabled: boolean; amount: number; /** Rupees per booking for each vehicle class (0 = none for that vehicle). */ classes?: Record<string, number>; /** Rupees per booking the partner gets for each vehicle class. */ partnerClasses?: Record<string, number>; offServices?: string[]; offClasses?: string[]; /** Services switched off for one vehicle class only. */ offByClass?: Record<string, string[]>; expectedVersion?: number }
export const saveNightAllowance = (i: NightAllowanceInput) => callFunction<NightAllowanceInput, { version: number; scoped?: boolean; perVehicle?: boolean }>("saveNightAllowance", i);

export type BaseFareService = "One Way" | "Round Trip" | "Multicity" | "Airport Taxi";
/** Base fare: an on / off switch per service and, per car and service, what the customer pays, what the partner gets and the km it covers. */
export interface BaseFareInput {
  enabled: Record<BaseFareService, boolean>;
  rates: Record<string, Partial<Record<BaseFareService, { customer: number; partner: number; km: number } | null>>>;
  expectedVersion?: number;
}
export const saveBaseFare = (i: BaseFareInput) => callFunction<BaseFareInput, { version: number }>("saveBaseFare", i);

export const savePlatformFee = (i: PlatformFeeInput) => callFunction<PlatformFeeInput, { version: number }>("savePlatformFee", i);

/** Booking Rules & Penalties (Fare Settings). The server validates, audits and versions it (functions/src/bookingRulesConfig.ts). */
export interface BookingRulesInput {
  autoApprove: boolean;
  /** Services Auto Approve leaves to the office. */
  autoApproveOff?: string[];
  /** Services switched off under Reporting time, the reminder before it and "Trip not started". */
  reportingOff?: string[];
  preAlertOff?: string[];
  startAlertOff?: string[];
  /** Services switched off under the assignment deadline and the two no-show waits. */
  assignmentOff?: string[];
  driverNoShowOff?: string[];
  customerNoShowOff?: string[];
  autoCancelOff?: string[];
  graceOff?: string[];
  republishOff?: string[];
  assignmentPenaltyOff?: string[];
  noShowPenaltyOff?: string[];
  vendorCancelOff?: string[];
  driverCancelOff?: string[];
  /** Auto Publish after approval (domain/publishing.ts). */
  autoPublish?: {
    enabled: boolean; tripTypes: string[]; mode: "fixed" | "bid"; audience: "all" | "drivers" | "vendors"; driverGroup: "" | "owner" | "fleet";
    /** Each trip type's own switch, method and recipients. */
    services?: Record<string, { enabled: boolean; mode: "fixed" | "bid"; audience: "all" | "drivers" | "vendors"; driverGroup: "" | "owner" | "fleet" }>;
  };
  /** Bidding: the offer starts this percent below the driver payout. */
  bidStartBelowPercent?: number;
  bidRule?: { autoAssign: boolean; waitMinutes: number; urgentFixed: boolean };
  autoCancelUnclaimed: boolean;
  graceMinutes: number;
  republishOnFailure: boolean;
  /** Hours after a vendor accepts, and the latest hours before pickup, to name driver + vehicle. Omit to leave it as it is. */
  vendorAssignment?: { windowHours: number; beforePickupHours: number } | null;
  driverNoShowWaitMinutes: number | null;
  customerNoShowWaitMinutes: number | null;
  penalties: Record<"vendorAssignmentMissed" | "vendorCancellation" | "driverCancellation" | "driverNoShow", { enabled: boolean; amount: number | null }>;
  /** Every duty's reporting time: this many minutes before its pickup time. */
  reportingMinutesBefore?: number;
  /** Late Arrival at Pickup (reached after the reporting time): the amount and the services it applies to. */
  lateArrival?: { enabled: boolean; amount: number | null; tripTypes: string[] };
  /** Wrong driver / vehicle on the trip photos: charged only after the office's phone confirmation. */
  photoMismatch?: { enabled: boolean; amount: number | null; mode: "automatic" | "manual"; reason: string; tripTypes: string[]; warnings: number };
  /** Timing rules switched off, with the minutes each had (domain/bookingRules.ts PausedRules). */
  paused?: { reporting: number | null; assignment: boolean; driverNoShow: number | null; customerNoShow: number | null };
  /** "Reached pickup" only within this many km of the pickup, for each service switched on. */
  reachedDistance?: Record<string, { enabled: boolean; km: number | null; unit: "km" | "m" }>;
  /** "Trip not started" alert: minutes after the reporting time. */
  startAlert?: { enabled: boolean; afterMinutes: number };
  /** Reminder to the driver and their partner this many minutes before the reporting time. */
  preAlert?: { enabled: boolean; beforeMinutes: number };
  /** The same for closing the trip: within this many km of where it ends. */
  tripEndDistance?: Record<string, { enabled: boolean; km: number | null; unit: "km" | "m" }>;
  /** Customer No-Show charge by vehicle category id (every service except Local and Rental). */
  customerNoShowCharge?: { enabled: boolean; amounts: Record<string, number> };
  /** Local / Rental cancellation by vehicle category id; omit to leave it as saved. */
  localCancellation?: Record<"before" | "after" | "noShow", { enabled: boolean; amounts: Record<string, number> }>;
  partnerCancellation?: { lastMinuteHours: number; lastMinuteCharge: number; graceHours: number; afterGraceCharge: number } | null;
  reason?: string;
  expectedVersion?: number;
}
export const saveBookingRules = (i: BookingRulesInput) => callFunction<BookingRulesInput, { version: number }>("saveBookingRules", i);

export interface IssuePenaltyInput {
  party: "Driver" | "Vendor";
  partyId: string;
  category: string;
  reason: string;
  description: string;
  amount: number;
  customerCompensation?: number;
  bookingId?: string;
  incidentDate: string;
  requestId?: string;
}
export const issuePenalty = (i: IssuePenaltyInput) =>
  callFunction<IssuePenaltyInput, { id: string; duplicate: boolean }>("issuePenalty", { ...i, requestId: i.requestId ?? newId("pen") });

export const transitionPenalty = (penaltyId: string, status: "Pending" | "Paid" | "Deducted" | "Waived", note = "", reference = "") =>
  callFunction<unknown, { status: string }>("transitionPenalty", { penaltyId, status, note, reference });

export const sendVerificationCode = (bookingId: string, channels: ("whatsapp" | "sms" | "email")[]) =>
  callFunction<unknown, { sent: ChannelResult[]; expiresInMinutes: number }>("sendVerificationCode", { bookingId, channels });

export const verifyCustomerCode = (bookingId: string, code: string) => callFunction<unknown, { verified: boolean }>("verifyCustomerCode", { bookingId, code });

export interface LegalPublishInput {
  type: string;
  role: string;
  title: string;
  body: string;
  checkboxText: string;
  requiresAcceptance: boolean;
  changeSummary: string;
  expectedVersion: number;
  expectedRevision: number;
  expectedStatus: 'Missing' | 'Draft' | 'Published';
  reviewed: boolean;
}
export const publishLegalDocument = (i: LegalPublishInput) => callFunction<LegalPublishInput, { key: string; version: number }>("publishLegalDocument", i);
export const saveLegalDraft = (i: Omit<LegalPublishInput, 'reviewed'>) => callFunction<unknown, { key: string; draftRevision: number }>('saveLegalDraft', i);
export const seedLegalDocuments = () => callFunction<unknown, { created: number; total: number }>("seedLegalDocuments", {});

export interface RequiredLegalDoc { key: string; title: string; version: number; type: string; checkboxText: string }
export const getLegalStatus = (role: string) => callFunction<unknown, { missing: RequiredLegalDoc[]; required: RequiredLegalDoc[] }>("getLegalStatus", { role });
export const acceptLegalDocuments = (role: string, docs: RequiredLegalDoc[], checkboxText: string) =>
  callFunction<unknown, { accepted: number }>("acceptLegalDocuments", {
    role, confirmed: true, accept: docs.map((d) => ({ key: d.key, version: d.version })), checkboxText, source: "admin_web",
    device: { platform: "web", appVersion: "admin" },
  });

// ── Payment gateway (Razorpay) ──
export interface GatewayStatus {
  keyConfigured: boolean;
  mode: "live" | "test" | "unset";
  keyIdHint: string;
  webhookConfigured: boolean;
  onlineEnabled: boolean;
  updatedByName: string;
  updatedAt: string | null;
}
/** Whether Razorpay keys and the webhook secret are set (never the keys themselves), the mode, and the office's online switch. */
export const getPaymentGatewayStatus = () => callFunction<Record<string, never>, GatewayStatus>("getPaymentGatewayStatus", {});
/**
 * The payment choices a customer may use for this trip (Payment options rules for its pickup place and date), and
 * `online`: true only when the Razorpay keys are configured and online payments are switched on. Any signed-in staff.
 */
export interface TripPaymentOptions {
  online: boolean;
  provider: string;
  choices: { id: import("../domain/paymentChoices").PayOptionId; percent: number; recommended: boolean }[];
  fallback: boolean;
}
export const getTripPaymentOptions = (pickup: { name?: string; address?: string } | null, scheduledAt: string) =>
  callFunction<{ pickup: { name: string; address: string } | null; scheduledAt: string }, TripPaymentOptions>("getPaymentOptions", {
    pickup: pickup ? { name: pickup.name ?? "", address: pickup.address ?? "" } : null,
    scheduledAt,
  });
/** The office's on/off switch for customer online payments (UPI, cards, net banking through Razorpay). */
export const setOnlinePayments = (enabled: boolean) => callFunction<{ enabled: boolean }, { onlineEnabled: boolean }>("setOnlinePayments", { enabled });
/** The office's switch for recording trip cash by itself at Trip End. */
export const setAutoRecordCash = (enabled: boolean) => callFunction<{ enabled: boolean }, { autoRecordCash: boolean }>("setAutoRecordCash", { enabled });
/** The customer payment choices (Fare Settings › Payment options). */
export type { PaymentChoices, OptionRule, PayOptionId } from "../domain/paymentChoices";
export const getPaymentChoiceSettings = () => callFunction<Record<string, never>, import("../domain/paymentChoices").PaymentChoices & { updatedByName: string; updatedAt: string | null }>("getPaymentChoiceSettings", {});
export const savePaymentChoiceSettings = (i: Omit<import("../domain/paymentChoices").PaymentChoices, "version"> & { expectedVersion?: number }) =>
  callFunction<typeof i, { version: number }>("savePaymentChoiceSettings", i);
/** Sends the booking's pending refund back to the customer's original online payment through Razorpay, then completes it. */
export const refundGatewayPayment = (bookingId: string) =>
  callFunction<{ bookingId: string }, { refunded: boolean; amount: number; refunds: { id: string; status: string; amount: number }[] }>("refundGatewayPayment", { bookingId }, 90000);
