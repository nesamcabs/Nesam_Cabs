// Partner requests and partner operations for the Vendor app (functions/src/partnerOps.ts): duty cancellation,
// bank change, security deposit, settlement statements and the office's operating limits. Lists are Firestore
// listeners; every change goes through a server function.
import { setPartnerRules } from '../utils/partnerRules';
import { fuelRuleOf, type FuelRule } from '../utils/fuelRule';
import { collection, doc, onSnapshot, query, where, type DocumentData, type Timestamp } from 'firebase/firestore';
import { db } from '../config/firebase';
import { callFunction } from './callables';
import { SUPPORT } from '../config/constants';

export interface OperationsConfig {
  assignmentWindowHours: number;
  assignBeforePickupHours: number;
  /** False when the office has switched the assignment deadline off: only the pickup time limits it. */
  assignmentDeadlineOn: boolean;
  /** What missing the assignment deadline costs, in rupees; 0 = no penalty. */
  missedAssignmentPenalty: number;
  /** True when that penalty is applied by the server itself (Booking Rules & Penalties); otherwise the office reviews it. */
  missedPenaltyAutomatic: boolean;
  /** What the vendor pays when its driver does not show; 0 = no automatic penalty. */
  noShowPenalty: number;
  /** Minutes after pickup before a driver who has not marked "Reached pickup" counts as a no-show. */
  noShowWaitMinutes: number;
  cancellation: { lastMinuteHours: number; lastMinuteCharge: number; graceHours: number; afterGraceCharge: number };
  cancelReasons?: CancelReason[];
  /** Services with no cancellation charge. */
  penaltyOff?: string[];
  /** False when the office has switched the vendor cancellation charges off. */
  cancellationCharges: boolean;
  /** Every duty's reporting time is this many minutes before its pickup time. */
  reportingMinutes: number;
  /** Services with no early reporting time. */
  reportingOff?: string[];
  /** Services with no assignment deadline, no driver no-show and no customer no-show wait. Read through opsFor. */
  assignmentOff?: string[];
  driverNoShowOff?: string[];
  /** Services switched off under Partner penalties (Assignment missed, No-Show, Nesam Partner cancellation). */
  assignmentPenaltyOff?: string[];
  noShowPenaltyOff?: string[];
  vendorCancelOff?: string[];
  customerNoShowOff?: string[];
  /** The Late Arrival penalty and the services it applies to (['all'] or a list); null while it is off. */
  lateArrival: { amount: number; tripTypes: string[] } | null;
  /** Minutes the driver waits at the pickup before a duty closes as a customer no-show; 0 = not set. */
  customerWaitMinutes: number;
  supportPhone: string;
  /** Seconds after publication before vendors may accept or bid (settings/operations.dutyRelease); 0 = immediately. */
  vendorReleaseSeconds: number;
  /** Which fuel may serve a duty (settings/operations.fuelRule). */
  fuelRule: FuelRule;
}

export interface PartnerRequestRecord {
  id: string;
  type: 'cancellation' | 'bank_change' | 'document_renewal';
  status: 'Pending' | 'Approved' | 'Declined';
  bookingId: string;
  bookingCode: string;
  route: string;
  reasonLabel: string;
  quotedPenalty: number;
  finalPenalty: number | null;
  ruleLabel: string;
  adminReason: string;
  requestedAt: Date | null;
  decidedAt: Date | null;
  documentLabel: string;
  entityName: string;
  expiry: string;
  accountLast4: string;
  ifsc: string;
}

export interface SecurityDeposit { amount: number; status: string; /** This partner's own amount, in place of the common one. */ requiredAmount?: number }

/** The office's security-deposit policy (settings/security_deposit, set on the admin Security Deposit page). */
export interface DepositPolicy { required: boolean; amount: number; message: string; /** "Paid first": the unpaid get a new duty after these minutes. */ priorityOn?: boolean; minutes?: number }
export const NO_DEPOSIT_POLICY: DepositPolicy = { required: false, amount: 0, message: '' };

export interface SettlementDue {
  id: string;
  bookingCode: string;
  amount: number;
  entitlement: number;
  collectedByPartner: number;
  status: string;
  completedAt: Date | null;
}

const date = (v: unknown): Date | null => (v && typeof (v as Timestamp).toDate === 'function' ? (v as Timestamp).toDate() : null);
const s = (v: unknown) => (typeof v === 'string' ? v : '');
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const hours = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 72 ? v : d);
const rupees = (v: unknown, d: number) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : d);

const TRIP_TYPES = ['all', 'one_way', 'round_trip', 'multicity', 'local', 'rental', 'airport'];

/** The booking rules the vendor is told before accepting. Same reading as functions/src/domain/bookingRules.ts. */
function dutyRulesOf(raw: unknown): Pick<OperationsConfig, 'cancellationCharges' | 'reportingMinutes' | 'reportingOff' | 'lateArrival' | 'customerWaitMinutes' | 'assignmentOff' | 'driverNoShowOff' | 'customerNoShowOff' | 'assignmentPenaltyOff' | 'noShowPenaltyOff' | 'vendorCancelOff'> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as {
    reportingMinutesBefore?: unknown; customerNoShowWaitMinutes?: unknown; reportingOff?: unknown;
    assignmentOff?: unknown; driverNoShowOff?: unknown; customerNoShowOff?: unknown;
    assignmentPenaltyOff?: unknown; noShowPenaltyOff?: unknown; vendorCancelOff?: unknown;
    lateArrival?: { enabled?: unknown; amount?: unknown; tripTypes?: unknown };
    penalties?: { vendorCancellation?: { enabled?: unknown } };
  };
  const minutes = (v: unknown, min: number): number | null => (Number.isInteger(v) && (v as number) >= min && (v as number) <= 240 ? (v as number) : null);
  const late = r.lateArrival;
  const amount = rupees(late?.amount, 0);
  const tripTypes = Array.isArray(late?.tripTypes) ? late.tripTypes.filter((t): t is string => TRIP_TYPES.includes(t as string)) : ['all'];
  const kinds = (v: unknown): string[] => (Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : []);
  return {
    assignmentOff: kinds(r.assignmentOff),
    driverNoShowOff: kinds(r.driverNoShowOff),
    customerNoShowOff: kinds(r.customerNoShowOff),
    assignmentPenaltyOff: kinds(r.assignmentPenaltyOff),
    noShowPenaltyOff: kinds(r.noShowPenaltyOff),
    vendorCancelOff: kinds(r.vendorCancelOff),
    cancellationCharges: r.penalties?.vendorCancellation?.enabled !== false,
    reportingMinutes: minutes(r.reportingMinutesBefore, 0) ?? 15,
    reportingOff: Array.isArray(r.reportingOff) ? r.reportingOff.filter((t): t is string => typeof t === 'string') : [],
    lateArrival: late?.enabled === true && amount > 0 && tripTypes.length ? { amount, tripTypes } : null,
    customerWaitMinutes: minutes(r.customerNoShowWaitMinutes, 1) ?? 0,
  };
}

/** The service a duty counts as (functions/src/domain/publishing.ts autoTripTypeOf). */
export function serviceKindOf(...names: string[]): string {
  const has = (re: RegExp) => names.some((x) => re.test(x));
  if (has(/airport/i)) return 'airport';
  if (has(/multi/i)) return 'multicity';
  if (has(/round/i)) return 'round_trip';
  if (has(/rental|hour/i)) return 'rental';
  if (has(/pickup\s*&|local/i)) return 'local';
  return 'one_way';
}

/** The rules for one service: a deadline or no-show rule the office switched off for it reads as off (server rulesFor). */
export function opsFor(ops: OperationsConfig, kind: string): OperationsConfig {
  const assignment = !ops.assignmentOff?.includes(kind), driver = !ops.driverNoShowOff?.includes(kind), customer = !ops.customerNoShowOff?.includes(kind);
  const missed = !ops.assignmentPenaltyOff?.includes(kind), noShow = !ops.noShowPenaltyOff?.includes(kind), cancel = !ops.vendorCancelOff?.includes(kind);
  if (assignment && driver && customer && missed && noShow && cancel) return ops;
  return {
    ...ops,
    ...(assignment ? {} : { assignmentWindowHours: 72, assignBeforePickupHours: 0, assignmentDeadlineOn: false }),
    ...(assignment && missed ? {} : { missedAssignmentPenalty: 0, missedPenaltyAutomatic: false }),
    ...(driver && noShow ? {} : { noShowPenalty: 0, noShowWaitMinutes: 0 }),
    ...(cancel ? {} : { cancellationCharges: false }),
    ...(customer ? {} : { customerWaitMinutes: 0 }),
  };
}

export function mapOperations(d: DocumentData | undefined): OperationsConfig {
  const c = (d?.partnerCancellation ?? {}) as Record<string, unknown>;
  // Booking Rules & Penalties, once the office has saved them, decide the penalty: on with an amount (and a saved deadline) it
  // is applied automatically, otherwise there is none. Before that the office's earlier flat amount applies, after its review.
  const saved = d?.bookingRules && typeof d.bookingRules === 'object' ? (d.bookingRules as { penalties?: { vendorAssignmentMissed?: { enabled?: unknown; amount?: unknown } } }) : null;
  const rule = saved?.penalties?.vendorAssignmentMissed;
  // The same reading as the server: the No-Show penalty needs the rule on, an amount and a saved waiting time.
  const noShow = (d?.bookingRules ?? {}) as { driverNoShowWaitMinutes?: unknown; penalties?: { driverNoShow?: { enabled?: unknown; amount?: unknown } } };
  const noShowRule = noShow.penalties?.driverNoShow;
  const noShowWait = rupees(noShow.driverNoShowWaitMinutes, 0);
  const noShowAmount = noShowRule?.enabled === true && noShowWait > 0 ? rupees(noShowRule.amount, 0) : 0;
  const deadlineSaved = typeof d?.vendorAssignmentWindowHours === 'number' || typeof d?.vendorAssignBeforePickupHours === 'number';
  const automatic = rule?.enabled === true && rupees(rule.amount, 0) > 0 && deadlineSaved;
  const deadlineOn = (d?.bookingRules as { paused?: { assignment?: unknown } } | undefined)?.paused?.assignment !== true;
  return {
    // With the deadline off the window is as long as the longest allowed, so every assign-by works out to the pickup time.
    assignmentWindowHours: deadlineOn ? hours(d?.vendorAssignmentWindowHours, 2) : 72,
    assignBeforePickupHours: deadlineOn ? hours(d?.vendorAssignBeforePickupHours, 1) : 0,
    assignmentDeadlineOn: deadlineOn,
    missedAssignmentPenalty: saved ? (automatic ? rupees(rule?.amount, 0) : 0) : rupees(d?.missedAssignmentPenalty, 500),
    missedPenaltyAutomatic: automatic,
    noShowPenalty: noShowAmount,
    noShowWaitMinutes: noShowAmount > 0 ? noShowWait : 0,
    cancellation: { lastMinuteHours: hours(c.lastMinuteHours, 4), lastMinuteCharge: rupees(c.lastMinuteCharge, 1000), graceHours: hours(c.graceHours, 4), afterGraceCharge: rupees(c.afterGraceCharge, 500) },
    cancelReasons: partnerReasonsOf(d?.unallocationReasons),
    penaltyOff: Array.isArray(d?.unallocationPenaltyOff) ? d.unallocationPenaltyOff : [],
    ...dutyRulesOf(d?.bookingRules),
    fuelRule: fuelRuleOf(d),
    // Read when it is shown, so it follows the number set under Updates → Support Numbers.
    get supportPhone() { return s(d?.supportPhone) || SUPPORT.phone; },
    // Same reading as functions/src/release.ts releaseConfigOf: waves are off unless enabled.
    vendorReleaseSeconds: (() => {
      const r = (d?.dutyRelease ?? {}) as Record<string, unknown>;
      if (r.enabled !== true) return 0;
      const v = r.vendorsSeconds;
      return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 3600 ? v : 180;
    })(),
  };
}

/** "₹500 penalty after office review" · "₹500 penalty, applied automatically" · "No automatic penalty". */
export function missedPenaltyText(p: { amount: number; automatic: boolean }): string {
  if (!(p.amount > 0)) return 'No automatic penalty';
  return `₹${p.amount.toLocaleString('en-IN')} penalty${p.automatic ? ', applied automatically' : ' after office review'}`;
}

/** The penalty for a duty: the one frozen when this vendor accepted it, else the one in force today. */
export const missedPenaltyOf = (ops: OperationsConfig, committed?: { amount: number; automatic: boolean } | null) =>
  committed ?? { amount: ops.missedAssignmentPenalty, automatic: ops.missedPenaltyAutomatic };

/** "₹200 penalty if your driver has not marked “Reached pickup” 30 min after pickup" · "No automatic penalty". */
export function noShowText(p: { amount: number; waitMinutes: number }): string {
  if (!(p.amount > 0 && p.waitMinutes > 0)) return 'No automatic penalty';
  return `₹${p.amount.toLocaleString('en-IN')} penalty if your driver has not marked “Reached pickup” ${p.waitMinutes} min after pickup`;
}

/** The No-Show terms for a duty: the ones kept when this vendor accepted it, else the ones in force today. */
export const noShowOf = (ops: OperationsConfig, committed?: { amount: number; waitMinutes: number } | null) =>
  committed ?? { amount: ops.noShowPenalty, waitMinutes: ops.noShowWaitMinutes };

export const subscribeToOperations = (cb: (c: OperationsConfig) => void) =>
  onSnapshot(doc(db, 'settings', 'operations'), (snap) => {
    setPartnerRules(snap.data());
    cb(mapOperations(snap.data()));
  }, () => cb(mapOperations(undefined)));

export const subscribeToPartnerRequests = (vendorId: string, cb: (r: PartnerRequestRecord[]) => void) =>
  onSnapshot(query(collection(db, 'partner_requests'), where('vendorId', '==', vendorId)), (snap) => cb(snap.docs.map((x) => {
    const d = x.data();
    return {
      id: x.id, type: d.type === 'bank_change' ? 'bank_change' : d.type === 'document_renewal' ? 'document_renewal' : 'cancellation',
      status: d.status === 'Approved' ? 'Approved' : d.status === 'Declined' ? 'Declined' : 'Pending',
      bookingId: s(d.bookingId), bookingCode: s(d.bookingCode), route: s(d.route), reasonLabel: s(d.reasonLabel), quotedPenalty: n(d.quotedPenalty),
      finalPenalty: typeof d.finalPenalty === 'number' ? d.finalPenalty : null, ruleLabel: s(d.ruleLabel), adminReason: s(d.adminReason),
      requestedAt: date(d.requestedAt) ?? date(d.createdAt), decidedAt: date(d.decidedAt), documentLabel: s(d.documentLabel), entityName: s(d.entityName),
      expiry: s(d.expiry), accountLast4: s(d.accountLast4), ifsc: s(d.ifsc),
    } as PartnerRequestRecord;
  }).sort((a, b) => (b.requestedAt?.getTime() ?? 0) - (a.requestedAt?.getTime() ?? 0))), () => cb([]));

export const subscribeToDeposit = (vendorId: string, cb: (d: SecurityDeposit | null) => void) =>
  onSnapshot(doc(db, 'partner_deposits', `vendor_${vendorId}`), (snap) => cb(snap.exists() ? { amount: n(snap.data().amount), status: s(snap.data().status) || 'Not paid', ...(n(snap.data().requiredAmount) > 0 ? { requiredAmount: n(snap.data().requiredAmount) } : {}) } : null), () => cb(null));

/** One security-deposit payment: added to the deposit, or held for the office to review. */
export interface DepositPaymentRecord { id: string; amount: number; status: 'Added' | 'Held for review'; at: Date | null; reference: string; note: string }

/** The vendor's own deposit payments, newest first. Unpaid orders (status 'created') are not history. Rules: deposit_payments read by vendorId. */
export const subscribeToDepositPayments = (vendorId: string, cb: (list: DepositPaymentRecord[]) => void, onError?: () => void) =>
  onSnapshot(query(collection(db, 'deposit_payments'), where('vendorId', '==', vendorId)), (snap) => cb(snap.docs.flatMap((x) => {
    const d = x.data();
    if (d.status !== 'credited' && d.status !== 'held') return [];
    return [{
      id: x.id, amount: n(d.amount), status: d.status === 'credited' ? 'Added' : 'Held for review',
      at: date(d.creditedAt) ?? date(d.heldAt) ?? date(d.createdAt), reference: s(d.paymentId), note: d.status === 'held' ? s(d.heldReason) : '',
    } as DepositPaymentRecord];
  }).sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0))), () => (onError ? onError() : cb([])));

export const subscribeToDepositPolicy =(cb: (p: DepositPolicy) => void) =>
  onSnapshot(doc(db, 'settings', 'security_deposit'), (snap) => {
    const d = snap.data();
    const first = d?.priorityOn === true ? { priorityOn: true, minutes: rupees(d.priorityMinutes, 0) || 5 } : {};
    cb({ ...(d && d.vendorRequired === true && rupees(d.vendorAmount, 0) > 0 ? { required: true, amount: rupees(d.vendorAmount, 0), message: s(d.message) } : NO_DEPOSIT_POLICY), ...first });
  }, () => cb(NO_DEPOSIT_POLICY));

export const subscribeToSettlementDues = (vendorId: string, cb: (d: SettlementDue[]) => void) =>
  onSnapshot(query(collection(db, 'settlement_dues'), where('partnerId', '==', vendorId)), (snap) => cb(snap.docs.map((x) => {
    const d = x.data();
    return { id: x.id, bookingCode: s(d.bookingCode) || x.id, amount: n(d.amount), entitlement: n(d.entitlement), collectedByPartner: n(d.collectedByPartner), status: s(d.status) || 'Due', completedAt: date(d.completedAt) };
  })), () => cb([]));

/** A reason the office offers partners; `penalty` off means that reason is never charged, `amount` is its own fixed charge. */
export interface CancelReason { id: string; label: string; penalty: boolean; amount?: number }
export const DEFAULT_CANCEL_REASONS: CancelReason[] = [
  { id: 'vehicle', label: 'Vehicle breakdown', penalty: true }, { id: 'health', label: 'Health issue', penalty: true },
  { id: 'emergency', label: 'Personal emergency', penalty: true }, { id: 'other', label: 'Other reason', penalty: true },
];

/**
 * settings/operations.unallocationReasons, the entries open to partners. The four built-in ones are always offered.
 * Same reading as functions/src/domain/unallocationReasons.ts.
 */
export function partnerReasonsOf(saved: unknown): CancelReason[] {
  if (!Array.isArray(saved)) return DEFAULT_CANCEL_REASONS;
  const out: CancelReason[] = [];
  for (const v of saved as Record<string, unknown>[]) {
    const id = typeof v?.id === 'string' ? v.id : '';
    const label = typeof v?.label === 'string' ? v.label.trim() : '';
    const builtIn = DEFAULT_CANCEL_REASONS.some((r) => r.id === id);
    if (id && label && (v.partner === true || builtIn) && !out.some((r) => r.id === id)) out.push({ id, label, penalty: v.penalty === true, ...(typeof v.amount === 'number' && v.amount > 0 ? { amount: v.amount } : {}) });
  }
  return [...out, ...DEFAULT_CANCEL_REASONS.filter((d) => !out.some((r) => r.id === d.id))];
}

/** Same rule as the server: the last-minute charge takes priority over the acceptance grace period. */
export function quoteCancellation(pickupAt: Date | null, acceptedAt: Date | null, c: OperationsConfig['cancellation'], now = Date.now()): { amount: number; rule: string } | null {
  if (!pickupAt) return null;
  const h = 3600000;
  const accepted = Math.min(acceptedAt?.getTime() ?? now, now);
  if (now >= pickupAt.getTime() - c.lastMinuteHours * h) return { amount: c.lastMinuteCharge, rule: `Within ${c.lastMinuteHours} hours of pickup` };
  if (now <= accepted + c.graceHours * h) return { amount: 0, rule: `Within ${c.graceHours} hours of accepting` };
  return { amount: c.afterGraceCharge, rule: `More than ${c.graceHours} hours after accepting` };
}

/** Assign-by for duties accepted before the server stored one (same rule as the server). */
export function assignDeadline(acceptedAt: Date | null, pickupAt: Date | null, ops: OperationsConfig, stored: Date | null): Date | null {
  if (stored) return stored;
  if (!acceptedAt) return null;
  const accepted = acceptedAt.getTime();
  const byWindow = accepted + ops.assignmentWindowHours * 3600000;
  if (!pickupAt) return new Date(byWindow);
  const preferred = Math.min(byWindow, pickupAt.getTime() - ops.assignBeforePickupHours * 3600000);
  return new Date(preferred > accepted ? preferred : Math.min(byWindow, pickupAt.getTime()));
}

export const requestCancellation = (bookingId: string, reason: string, details: string, quotedPenalty: number) =>
  callFunction('requestDutyCancellation', { bookingId, reason, details: details.trim(), quotedPenalty }, 30000);

export interface BankChangeInput { accountHolder: string; accountNumber: string; ifsc: string; bankName: string; branchName: string; upiId?: string }

/** Asks the office to change the payout bank account. The full account number goes to the office only; the last four digits are also sent for older servers. */
export const requestBankChange = (b: BankChangeInput) =>
  callFunction('submitPartnerRequest', {
    type: 'bank_change',
    accountHolder: b.accountHolder.trim(),
    accountNumber: b.accountNumber.replace(/\D/g, ''),
    accountLast4: b.accountNumber.replace(/\D/g, '').slice(-4),
    ifsc: b.ifsc.trim().toUpperCase(),
    bankName: b.bankName.trim(),
    branchName: b.branchName.trim(),
    upiId: (b.upiId ?? '').trim(),
  });

export const requestDepositRefund = () => callFunction('requestDepositRefund', {});

/** When (and where) a fleet vehicle is free for new duties. */

/** The storage path inside a Firebase download URL (…/o/<encoded path>?alt=media…). */
function storagePathOf(url: string): string {
  const m = /\/o\/([^?]+)/.exec(url);
  return m ? decodeURIComponent(m[1]!) : '';
}

/**
 * Sends a renewed vehicle document for office approval. The file is already uploaded to the vendor's own folder; the vehicle
 * stays in service with its current document until the office approves the new expiry.
 */
export const submitVehicleRenewal = (vehicleId: string, document: 'rc' | 'insurance' | 'fitness' | 'permit' | 'puc', expiry: string, fileUrl: string) =>
  callFunction('submitPartnerRequest', {
    type: 'document_renewal', entityType: 'vehicle', entityId: vehicleId, document, expiry,
    filePath: storagePathOf(fileUrl), fileUrl, fileName: storagePathOf(fileUrl).split('/').pop() ?? '',
  });

/** Outstanding dues: the amount and what it covers are decided by the server from confirmed ledger debits. */
export interface DuesItem { label: string; amount: number }
export interface DuesSummary { payable: number; items: DuesItem[] }
export interface DuesOrder extends RechargeOrder { payable: number; items: DuesItem[] }
export const getDuesSummary = () => callFunction<Record<string, never>, DuesSummary>('getDuesSummary', {});
export const createDuesPayment = () => callFunction<Record<string, never>, DuesOrder>('createDuesPayment', {});
/** The server's account of a dues payment: what was captured, applied to dues and held for NESAM to review. */
export interface DuesOutcome { status: 'applied' | 'partly_applied' | 'held' | 'pending'; captured?: number; applied?: number; held?: number; reconciliation?: string; message?: string }
export const verifyDuesPayment = (orderId: string, paymentId: string, signature: string) =>
  callFunction<unknown, DuesOutcome>('verifyDuesPayment', { razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: signature });

export interface RechargeOrder { orderId: string; amount: number; currency: string; keyId: string; name: string; phone: string }
export const createWalletRecharge = (amount: number) => callFunction<{ amount: number }, RechargeOrder>('createWalletRecharge', { amount });
export const verifyWalletRecharge = (orderId: string, paymentId: string, signature: string) =>
  callFunction<unknown, { status: string; message?: string }>('verifyWalletRecharge', { razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: signature });

/** "Pay to confirm" a cash duty (functions/src/dutyPayments.ts): the server decides the amount; `covered` means the wallet is enough. */
export const createDutyPayment = (bookingId: string) => callFunction<{ bookingId: string }, { covered: true } | (RechargeOrder & { covered: false })>('createDutyPayment', { bookingId });

/** Whether the office has opened the ledger statement for this app (settings/updates.ledgerAccess.vendor). */
export function watchLedgerAccess(onChange: (open: boolean) => void): () => void {
  return onSnapshot(doc(db, 'settings', 'updates'), (s) => onChange(s.data()?.ledgerAccess?.vendor === true), () => onChange(false));
}
/** A fresh link to this partner's ledger statement for the period (empty days are open-ended). */
export const ledgerFile = async (from: string, to: string): Promise<string> =>
  (await callFunction<{ from: string; to: string; file: boolean }, { url: string }>('partnerLedgerReport', { from, to, file: true })).url;

/** Security deposit top-up: the amount is a whole-rupee choice; the deposit changes only after the server verifies the payment. */
export const createDepositPayment = (amount: number) => callFunction<{ amount: number }, RechargeOrder>('createDepositPayment', { amount });
export const verifyDepositPayment = (orderId: string, paymentId: string, signature: string) =>
  callFunction<unknown, { status: 'credited' | 'held' | 'pending'; amount?: number; message?: string }>('verifyDepositPayment', { razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: signature });

export interface AccountDeletionReceipt { alreadyOpen: boolean; liveBookings: number; reference: string }
/** Asks the office to erase this partner's account and personal data. Nothing is deleted automatically; the office verifies and settles first. */
export const requestAccountDeletion = (role: 'driver' | 'vendor') => callFunction<{ role: string }, AccountDeletionReceipt>('requestAccountDeletion', { role });
