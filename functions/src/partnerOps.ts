// Partner requests and partner-side duty operations shared by the Driver and Partner (vendor) apps:
//
//   requestDutyCancellation   owner-driver / vendor asks the office to cancel an assigned duty before it starts.
//                             The potential charge is quoted from the time the request is SUBMITTED; the duty stays
//                             assigned until the office decides.
//   submitPartnerRequest      bank-detail change or document renewal, for office approval.
//   decidePartnerRequest      office decision (approve / decline; for a cancellation: apply or waive the charge).
//   acknowledgeAssignment     the assigned driver has seen / acknowledged a dispatched duty (shown to the vendor).
//   setVehicleAvailability    vendor marks when and where a fleet vehicle is available for new duties.
//   createWalletRecharge /    generic wallet top-up (no longer offered in the partner apps; kept for existing callers and
//   verifyWalletRecharge      for orders already in flight).
//   getDuesSummary /          "Pay outstanding dues": the amount is derived from the confirmed ledger debits on the
//   createDuesPayment /       server; the payment is verified and applied once (see planDues / applyDuesPayment).
//   verifyDuesPayment
//   setSecurityDeposit        office records a partner's security deposit; requestDepositRefund asks for it at
//   requestDepositRefund      full & final settlement.
//
// Every record is server-written (firestore.rules deny client writes) and audited.
import { partnerRulesOf } from './domain/partnerRules';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import Razorpay from 'razorpay';
import { DocumentData, FieldValue, Timestamp, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { pickupInstant } from './domain/time';
import { walletTotals } from './domain/finance';
import { penaltyAwaitsAck } from './domain/bookingFlow';
import { recomputeWallet, walletId } from './ledger';
import { notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { mailOfficePartnerRequest } from './officeMail';
import { approved, requireAdmin, requirePermission, text, requireAction, requireDuty, requireStaffFlag } from './shared';
import { bookingRulesOf, commitmentOf, rulesFor } from './domain/bookingRules';
import { penaltyOffFor, reasonsOf } from './domain/unallocationReasons';
import { announceToPartners, prioritiseRepublished } from './marketplace';
import { requiredDepositOf } from './domain/securityDeposit';
import { paidOf, releaseAfterFailureInTx, type FailureOutcome } from './bookingLifecycle';
import { txnsRef } from './bookingPayments';
import { sendCustomerMessage } from './customerComms';
import { AUTO_CANCEL_CUSTOMER_REASON } from './domain/autoCancel';
import { assertDutyDeposit } from './partnerMoneyRules';

const RAZORPAY_KEY_ID = defineSecret('RAZORPAY_KEY_ID');
const RAZORPAY_KEY_SECRET = defineSecret('RAZORPAY_KEY_SECRET');

type PartyType = 'driver' | 'vendor';
interface Party { type: PartyType; uid: string; data: DocumentData; name: string }

const docId = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw new HttpsError('invalid-argument', `Invalid ${what}.`);
  return v;
};
const code = (b: DocumentData, id: string) => text(b.bookingId) || id;
const millisOf = (v: unknown): number | null => {
  if (v instanceof Timestamp) return v.toMillis();
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') return (v as Timestamp).toMillis();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v) { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  return null;
};

/** The signed-in partner: an approved vendor, or an approved driver (owner-driver or a vendor's employee). */
async function partyOf(uid: string | undefined): Promise<Party> {
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const [v, d] = await Promise.all([db.doc(`vendors/${uid}`).get(), db.doc(`drivers/${uid}`).get()]);
  if (v.exists && approved(v.data()!.status)) return { type: 'vendor', uid, data: v.data()!, name: text(v.data()!.companyName || v.data()!.name, 120) };
  if (d.exists && approved(d.data()!.status)) return { type: 'driver', uid, data: d.data()!, name: text(d.data()!.name, 120) };
  throw new HttpsError('permission-denied', 'Your partner account is not active.');
}

// ── Cancellation policy ─────────────────────────────────────────────────────

export interface CancellationPolicy {
  /** Pickup within this many hours → the last-minute charge applies (takes priority). */
  lastMinuteHours: number;
  lastMinuteCharge: number;
  /** Requests within this many hours of accepting the duty are free (when pickup is further away). */
  graceHours: number;
  afterGraceCharge: number;
}
export const DEFAULT_CANCELLATION_POLICY: CancellationPolicy = { lastMinuteHours: 4, lastMinuteCharge: 1000, graceHours: 4, afterGraceCharge: 500 };

const wholeRupees = (v: unknown, fallback: number, max = 100000) => (Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : fallback);
const hours = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 72 ? v : fallback);

/** settings/operations.partnerCancellation, validated; anything missing falls back to the published policy. */
export function cancellationPolicyOf(settings: DocumentData | undefined): CancellationPolicy {
  const p = (settings?.partnerCancellation ?? {}) as Record<string, unknown>;
  const d = DEFAULT_CANCELLATION_POLICY;
  return {
    lastMinuteHours: hours(p.lastMinuteHours, d.lastMinuteHours),
    lastMinuteCharge: wholeRupees(p.lastMinuteCharge, d.lastMinuteCharge),
    graceHours: hours(p.graceHours, d.graceHours),
    afterGraceCharge: wholeRupees(p.afterGraceCharge, d.afterGraceCharge),
  };
}

export type CancellationRule = 'last_minute' | 'grace' | 'after_grace' | 'off' | 'reason';
export interface CancellationQuote { amount: number; rule: CancellationRule; ruleLabel: string }

/**
 * Potential charge for a request submitted at `requestedAt`.
 * The last-minute rule takes priority over the acceptance grace period.
 */
export function cancellationQuote(pickupAt: number, acceptedAt: number, requestedAt: number, policy: CancellationPolicy = DEFAULT_CANCELLATION_POLICY): CancellationQuote {
  const h = 3600000;
  if (requestedAt >= pickupAt - policy.lastMinuteHours * h) {
    return { amount: policy.lastMinuteCharge, rule: 'last_minute', ruleLabel: `Within ${policy.lastMinuteHours} hours of pickup` };
  }
  if (requestedAt <= acceptedAt + policy.graceHours * h) {
    return { amount: 0, rule: 'grace', ruleLabel: `Within ${policy.graceHours} hours of accepting` };
  }
  return { amount: policy.afterGraceCharge, rule: 'after_grace', ruleLabel: `More than ${policy.graceHours} hours after accepting` };
}

/** When the vendor accepted / was given this duty, or the owner-driver accepted it. */
export function acceptedAtOf(b: DocumentData, type: PartyType): number | null {
  const fields = type === 'vendor' ? ['assignedVendorAt', 'acceptedAt', 'confirmedAt', 'assignedAt'] : ['acceptedAt', 'assignedAt'];
  for (const f of fields) { const m = millisOf(b[f]); if (m) return m; }
  return null;
}

/** Who holds this duty and may ask to cancel it. A vendor's employee driver goes through the vendor. */
function holderOf(b: DocumentData, party: Party): PartyType | null {
  if (party.type === 'vendor') return b.assignedVendorId === party.uid ? 'vendor' : null;
  if (b.assignedDriverId !== party.uid) return null;
  if (party.data.vendorId || b.assignedVendorId) return null;
  return 'driver';
}

const notStarted = (b: DocumentData) => !b.tripSubStatus || b.tripSubStatus === 'Not Started';

export const requestDutyCancellation = onCall({ timeoutSeconds: 60 }, async (request) => {
  const party = await partyOf(request.auth?.uid);
  const input = request.data ?? {};
  const bookingId = docId(input.bookingId, 'booking');
  const reason = text(input.reason, 40);
  const details = text(input.details, 500);
  if (details.length < 10) throw new HttpsError('invalid-argument', 'Describe the issue in at least 10 characters.');
  const quoted = input.quotedPenalty;
  const ref = db.doc(`bookings/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, settings] = await Promise.all([tx.get(ref), tx.get(db.doc('settings/operations'))]);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const b = snap.data()!;
    const holder = holderOf(b, party);
    if (!holder) {
      throw new HttpsError('permission-denied', party.type === 'driver' && (party.data.vendorId || b.assignedVendorId)
        ? 'Your vendor manages changes to this duty. Contact your vendor or the NESAM office.'
        : 'This duty is not assigned to you.');
    }
    if (!['Approved', 'Confirmed', 'Assigned'].includes(String(b.status)) || !notStarted(b)) {
      throw new HttpsError('failed-precondition', 'This duty has started or closed. Call the NESAM office for changes.', { code: 'started' });
    }
    const requestRef = db.doc(`partner_requests/cancel_${bookingId}_${holder}_${party.uid}`);
    const existing = await tx.get(requestRef);
    if (existing.exists) {
      const st = String(existing.data()!.status);
      throw new HttpsError('failed-precondition', st === 'Pending'
        ? 'Your cancellation request is already with the office.'
        : 'A cancellation request for this duty has already been decided. Call the NESAM office.', { code: 'exists' });
    }
    const pickupAt = pickupInstant(b)?.getTime() ?? null;
    const acceptedAt = acceptedAtOf(b, holder) ?? Date.now();
    if (!pickupAt) throw new HttpsError('failed-precondition', 'This duty has no pickup time. Call the NESAM office.');
    const now = Date.now();
    // The office's reason list: it also says whether this reason is charged at all.
    const chosen = reasonsOf(settings.data()).find((r) => r.id === reason && r.partner);
    if (!chosen) throw new HttpsError('invalid-argument', 'Select a reason.');
    // Booking Rules & Penalties: the charges this partner was shown when committing (Vendor / Driver Cancellation), else today's.
    const rules = rulesFor(bookingRulesOf(settings.data()), b);
    const commitment = commitmentOf(b);
    const mine = commitment && commitment.party === holder && commitment.partyId === party.uid ? commitment : null;
    const chargesOn = mine ? mine.terms.cancellationCharges : rules.penalties[holder === 'vendor' ? 'vendorCancellation' : 'driverCancellation'].enabled;
    const policy = mine?.terms.cancellationPolicy ?? cancellationPolicyOf(settings.data());
    const quote: CancellationQuote = !chargesOn
      ? { amount: 0, rule: 'off', ruleLabel: 'Cancellation charges are off' }
      : !chosen.penalty ? { amount: 0, rule: 'reason', ruleLabel: 'No charge for this reason' }
        : penaltyOffFor(settings.data(), b) ? { amount: 0, rule: 'reason', ruleLabel: 'No charge for this service' }
        : chosen.amount ? { amount: chosen.amount, rule: 'reason', ruleLabel: 'Set for this reason' }
        : cancellationQuote(pickupAt, Math.min(acceptedAt, now), now, policy);
    // The charge shown on the form must be the one recorded; if the window moved while the form was open, show the new one.
    if (quoted !== undefined && quoted !== quote.amount) {
      throw new HttpsError('failed-precondition', 'The cancellation window changed. Review the updated charge, then submit again.', { code: 'quote-changed', amount: quote.amount, ruleLabel: quote.ruleLabel });
    }
    const stamp = FieldValue.serverTimestamp();
    const bookingCode = code(b, bookingId);
    const route = `${text(b.pickupCity || b.pickup || b.from, 80)} → ${text(b.dropCity || b.drop || b.to, 80)}`;
    tx.create(requestRef, {
      id: requestRef.id, type: 'cancellation', status: 'Pending', partyType: holder, partyId: party.uid, partyName: party.name,
      [holder === 'vendor' ? 'vendorId' : 'driverId']: party.uid,
      bookingId, bookingCode, route, pickupAt: Timestamp.fromMillis(pickupAt), acceptedAt: Timestamp.fromMillis(acceptedAt), requestedAt: stamp,
      reason, reasonLabel: chosen.label, details, quotedPenalty: quote.amount, rule: quote.rule, ruleLabel: quote.ruleLabel,
      finalPenalty: null, decidedAt: null, decidedBy: '', adminReason: '', createdAt: stamp, updatedAt: stamp,
    });
    tx.update(ref, {
      cancellationRequest: { requestId: requestRef.id, status: 'Pending', partyType: holder, partyId: party.uid, reason, quotedPenalty: quote.amount, requestedAt: stamp },
      updatedAt: stamp,
    });
    tx.create(ref.collection('events').doc(), { type: 'partner_cancellation_requested', actorId: party.uid, actorRole: holder, reason, quotedPenalty: quote.amount, at: stamp });
    auditInTx(tx, { action: 'partner_cancellation_requested', entity: 'booking', entityId: bookingId, performedBy: party.uid, performedByName: party.name, role: holder, bookingId, next: { reason, quotedPenalty: quote.amount, rule: quote.rule }, reason: details });
    const n: NotifyInput = {
      recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'warning', sound: 'general', push: true,
      title: 'Partner cancellation request', message: `${party.name} (${holder}) asked to cancel ${bookingCode}: ${chosen.label}. Potential charge ${inr(quote.amount)}.`,
      bookingId, bookingCode, cta: { label: 'Review request', page: 'partner-requests', bookingId },
    };
    pushes.push({ id: notifyInTx(tx, n), input: n });
    return { requestId: requestRef.id, quotedPenalty: quote.amount, ruleLabel: quote.ruleLabel };
  });
  await pushAfterCommit(pushes);
  void mailOfficePartnerRequest('Duty cancellation request', [['Request ID', out.requestId], ['Penalty Quote', `₹${out.quotedPenalty}`]]).catch(() => null);
  return { ok: true, ...out };
});

// ── Bank change / document renewal ──────────────────────────────────────────

export const RENEWABLE_DOCUMENTS: Record<'driver' | 'vehicle', Record<string, { label: string; field: string; urlField: string }>> = {
  driver: { licence: { label: 'Driving licence', field: 'licenseExpiry', urlField: 'licenseInfo.renewedDocUrl' } },
  vehicle: {
    rc: { label: 'RC', field: 'rcExpiry', urlField: 'rcDocUrl' }, insurance: { label: 'Insurance', field: 'insuranceExpiry', urlField: 'insuranceDocUrl' },
    fitness: { label: 'Fitness certificate', field: 'fitnessExpiry', urlField: 'fitnessDocUrl' }, permit: { label: 'Permit', field: 'permitExpiry', urlField: 'statePermitDocUrl' },
    puc: { label: 'PUC', field: 'pucExpiry', urlField: 'pucDocUrl' },
  },
};

export const submitPartnerRequest = onCall(async (request) => {
  const party = await partyOf(request.auth?.uid);
  const input = request.data ?? {};
  const type = input.type === 'bank_change' ? 'bank_change' : input.type === 'document_renewal' ? 'document_renewal' : null;
  if (!type) throw new HttpsError('invalid-argument', 'Unknown request.');
  const stamp = FieldValue.serverTimestamp();
  const pushes: { id: string; input: NotifyInput }[] = [];
  let payload: Record<string, unknown>;
  let title: string;
  let entityRef: FirebaseFirestore.DocumentReference | null = null;

  if (type === 'bank_change') {
    const accountHolder = text(input.accountHolder, 120);
    // The full account number comes from newer apps; older ones only send the last four digits.
    const accountNumber = String(input.accountNumber ?? '').replace(/\D/g, '');
    const last4 = accountNumber ? accountNumber.slice(-4) : String(input.accountLast4 ?? '').replace(/\D/g, '');
    const ifsc = text(input.ifsc, 11).toUpperCase();
    const bankName = text(input.bankName, 80);
    const branchName = text(input.branchName, 80);
    const upiId = text(input.upiId, 80);
    if (accountHolder.length < 3) throw new HttpsError('invalid-argument', 'Enter the account holder name.');
    if (accountNumber && !/^\d{8,20}$/.test(accountNumber)) throw new HttpsError('invalid-argument', 'Enter the full account number (8 to 20 digits).');
    if (!/^\d{4}$/.test(last4)) throw new HttpsError('invalid-argument', 'Enter the account number.');
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw new HttpsError('invalid-argument', 'Enter a valid IFSC (for example HDFC0001234).');
    if (accountNumber && (bankName.length < 2 || branchName.length < 2)) throw new HttpsError('invalid-argument', 'Enter the bank name and the branch name.');
    if (upiId && !/^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(upiId)) throw new HttpsError('invalid-argument', 'Enter a valid UPI ID (for example name@bank) or leave it empty.');
    payload = { accountHolder, accountLast4: last4, ifsc, bankName, branchName, upiId, ...(accountNumber ? { accountNumber } : {}), note: text(input.note, 300) };
    title = 'Bank detail change';
  } else {
    const entityType = input.entityType === 'vehicle' ? 'vehicle' : input.entityType === 'driver' ? 'driver' : null;
    if (!entityType) throw new HttpsError('invalid-argument', 'Choose a driver or a vehicle.');
    const entityId = docId(input.entityId, entityType);
    const doc = RENEWABLE_DOCUMENTS[entityType][text(input.document, 20)];
    if (!doc) throw new HttpsError('invalid-argument', 'Choose the document to renew.');
    const expiry = text(input.expiry, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || Date.parse(`${expiry}T23:59:59+05:30`) <= Date.now()) throw new HttpsError('invalid-argument', 'Enter a new expiry date in the future.');
    const filePath = text(input.filePath, 400);
    const ownFolder = party.type === 'vendor' ? `vendors/${party.uid}/` : `drivers/${party.uid}/`;
    if (!filePath.startsWith(ownFolder) || filePath.includes('..')) throw new HttpsError('invalid-argument', 'Upload the renewed document first.');
    // The download URL of that same object (shown to staff in the vehicle / driver desks once approved).
    const fileUrl = text(input.fileUrl, 1200);
    if (fileUrl && (!fileUrl.startsWith('https://firebasestorage.googleapis.com/') || !fileUrl.includes(encodeURIComponent(filePath)))) {
      throw new HttpsError('invalid-argument', 'The uploaded file link does not match the document.');
    }
    entityRef = db.doc(`${entityType === 'driver' ? 'drivers' : 'vehicles'}/${entityId}`);
    const e = await entityRef.get();
    if (!e.exists) throw new HttpsError('not-found', `${entityType === 'driver' ? 'Driver' : 'Vehicle'} not found.`);
    const ed = e.data()!;
    const mine = party.type === 'vendor'
      ? ed.vendorId === party.uid
      : entityType === 'driver' ? entityId === party.uid : ed.assignedDriverId === party.uid && !ed.vendorId;
    if (!mine) throw new HttpsError('permission-denied', 'You can renew documents only for your own drivers and vehicles.');
    payload = {
      entityType, entityId, entityName: text(entityType === 'driver' ? ed.name : ed.vehicleNumber, 80), document: text(input.document, 20), documentLabel: doc.label,
      field: doc.field, urlField: doc.urlField, expiry, filePath, fileUrl, fileName: text(input.fileName, 120), previousExpiry: text(ed[doc.field], 30),
    };
    title = `${doc.label} renewal`;
  }

  const ref = db.collection('partner_requests').doc();
  await db.runTransaction(async (tx) => {
    pushes.length = 0;
    if (type === 'bank_change') {
      const open = await tx.get(db.collection('partner_requests').where('partyId', '==', party.uid).where('type', '==', 'bank_change').where('status', '==', 'Pending').limit(1));
      if (!open.empty) throw new HttpsError('failed-precondition', 'A bank change request is already with the office.');
    }
    tx.create(ref, {
      id: ref.id, type, status: 'Pending', partyType: party.type, partyId: party.uid, partyName: party.name,
      [party.type === 'vendor' ? 'vendorId' : 'driverId']: party.uid, ...payload, createdAt: stamp, requestedAt: stamp, updatedAt: stamp,
      decidedAt: null, decidedBy: '', adminReason: '',
    });
    auditInTx(tx, { action: `partner_${type}_requested`, entity: 'partner_request', entityId: ref.id, performedBy: party.uid, performedByName: party.name, role: party.type, next: Object.fromEntries(Object.entries(payload).filter(([k]) => k !== 'accountNumber')) });
    const n: NotifyInput = {
      recipientType: 'admin', recipientId: 'admin', category: 'approvals', severity: 'info', sound: 'general', push: false,
      title: `${title} request`, message: `${party.name} (${party.type}) sent a ${title.toLowerCase()} request for review.`, cta: { label: 'Review request', page: 'partner-requests' },
    };
    pushes.push({ id: notifyInTx(tx, n), input: n });
  });
  await pushAfterCommit(pushes);
  void mailOfficePartnerRequest(`Partner ${type} change request`, [['Request ID', ref.id], ['Party', party.uid]]).catch(() => null);
  void entityRef;
  return { ok: true, requestId: ref.id };
});

// ── Office decision ─────────────────────────────────────────────────────────

export const decidePartnerRequest = onCall({ timeoutSeconds: 60 }, async (request) => {
  const admin = await requireAdmin(request.auth);
  const input = request.data ?? {};
  const requestId = docId(input.requestId, 'request');
  const decision = input.decision === 'approve' ? 'approve' : input.decision === 'decline' ? 'decline' : null;
  if (!decision) throw new HttpsError('invalid-argument', 'Choose approve or decline.');
  const adminReason = text(input.reason, 300);
  if (adminReason.length < 5) throw new HttpsError('invalid-argument', 'Give a short reason (at least 5 characters). The partner sees it.');
  const ref = db.doc(`partner_requests/${requestId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  let walletToRecompute: { type: PartyType; id: string } | null = null;
  let republished: { bookingId: string; b: DocumentData; offer: DocumentData } | null = null;
  let closedBooking: { bookingId: string; b: DocumentData } | null = null;

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    walletToRecompute = null;
    republished = null;
    closedBooking = null;
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Request not found.');
    const r = snap.data()!;
    if (r.status !== 'Pending') throw new HttpsError('failed-precondition', `This request is already ${String(r.status).toLowerCase()}.`);
    const need = r.type === 'cancellation' ? 'operations' : r.type === 'bank_change' ? 'finance' : 'people';
    if (!admin.permissions.includes(need as never)) throw new HttpsError('permission-denied', `Your role does not include ${need} access.`);
    // Staff ID rights per request type: a cancellation ends an allocation; a bank change touches payout details.
    if (r.type === 'cancellation') { requireAction(admin, 'Bookings', 'approve'); if (decision === 'approve') requireDuty(admin, 'remove'); }
    else if (r.type === 'bank_change') { requireAction(admin, 'Accounts', 'approve'); requireStaffFlag(admin, 'sensitive', 'bankDetails', 'Bank settlement details'); }
    else requireAction(admin, r.partyType === 'vendor' ? 'Vendors' : 'Driver Partners', 'approve');
    const stamp = FieldValue.serverTimestamp();
    const partyType = r.partyType as PartyType;
    const partyId = text(r.partyId);
    let finalPenalty: number | null = null;
    let message = '';

    if (r.type === 'cancellation') {
      const bookingRef = db.doc(`bookings/${text(r.bookingId)}`);
      const [bs, market, verification, ops, txns] = await Promise.all([
        tx.get(bookingRef), tx.get(db.doc(`marketplace_trips/${text(r.bookingId)}`)), tx.get(db.doc(`vehicle_verifications/${text(r.bookingId)}`)),
        tx.get(db.doc('settings/operations')), tx.get(txnsRef(text(r.bookingId))),
      ]);
      if (!bs.exists) throw new HttpsError('not-found', 'Booking not found.');
      const b = bs.data()!;
      if (decision === 'approve') {
        const holderStill = partyType === 'vendor' ? b.assignedVendorId === partyId : b.assignedDriverId === partyId;
        if (!holderStill) throw new HttpsError('failed-precondition', 'This duty is no longer assigned to the partner. Decline the request instead.');
        if (!notStarted(b)) throw new HttpsError('failed-precondition', 'The trip has started; it cannot be cancelled from a partner request.');
        const apply = input.penalty === 'apply';
        if (input.penalty !== 'apply' && input.penalty !== 'waive') throw new HttpsError('invalid-argument', 'Choose whether to apply or waive the quoted charge.');
        finalPenalty = apply ? Number(r.quotedPenalty) || 0 : 0;
        // A confirmed partner failure: released, then republished while the claim cutoff is open (Republish After Partner Failure),
        // closed with this reason after it, or handed to the office for reassignment when republishing is off.
        const rules = bookingRulesOf(ops.data());
        const commitment = commitmentOf(b);
        const outcome: FailureOutcome = releaseAfterFailureInTx(tx, {
          bookingId: text(r.bookingId), b, market, verification, rules, paid: paidOf(b.fare, txns), nowMs: Date.now(), failure: 'partner_cancelled',
          party: partyType, partyId, partyName: text(r.partyName, 120), commitmentId: commitment?.id ?? `request_${requestId}`,
          detail: `${partyType === 'vendor' ? 'Vendor' : 'Driver'} cancellation approved (${text(r.reasonLabel) || 'partner request'}). ${adminReason}`,
          actor: { uid: admin.uid, name: admin.name, role: 'admin' },
          extra: {
            cancellationRequest: { requestId, status: 'Approved', partyType, partyId, quotedPenalty: Number(r.quotedPenalty) || 0, finalPenalty, decidedAt: stamp },
            ...(finalPenalty > 0 ? { penaltyApplied: { penaltyId: `cancel_${requestId}`, amount: finalPenalty, party: partyType, partyId, partyName: text(r.partyName, 120), failure: 'partner_cancelled', at: Timestamp.now() } } : {}),
          },
        }, pushes);
        if (outcome === 'republished' && market.exists) republished = { bookingId: text(r.bookingId), b, offer: market.data()! };
        if (outcome === 'cancelled') closedBooking = { bookingId: text(r.bookingId), b };
        tx.create(bookingRef.collection('events').doc(), { type: 'partner_cancellation_approved', actorId: admin.uid, actorRole: 'admin', partyType, partyId, finalPenalty, outcome, at: stamp });
        if (finalPenalty > 0) {
          const penaltyRef = db.doc(`penalties/cancel_${requestId}`);
          tx.create(penaltyRef, {
            id: penaltyRef.id, entityType: partyType === 'vendor' ? 'Vendor' : 'Driver', entityId: partyId, entityName: text(r.partyName, 120),
            driverId: partyType === 'driver' ? partyId : '', vendorId: partyType === 'vendor' ? partyId : '',
            dutyDriverId: partyType === 'vendor' ? text(b.assignedDriverId, 128) : '',
            category: 'Trip Cancellation', reason: `Duty cancellation approved — ${text(r.ruleLabel)}. ${adminReason}`.slice(0, 500), description: text(r.details, 1000), notes: text(r.details, 1000),
            amount: finalPenalty, customerCompensation: 0, bookingDocumentId: text(r.bookingId), bookingCode: text(r.bookingCode), incidentDate: new Date().toISOString().slice(0, 10),
            // The partner saw and accepted this charge when submitting; it is recorded as an approved debit.
            status: 'Deducted', requiresAcknowledgement: false, acknowledged: false, cancellationRequestId: requestId,
            // The liable party and the incident, as on an automatic penalty.
            liableParty: { type: partyType, id: partyId, name: text(r.partyName, 120) }, incidentId: penaltyRef.id, failure: 'partner_cancelled', appliedAt: stamp,
            issuedBy: admin.uid, issuedByName: admin.name, issuedAt: stamp, createdBy: admin.uid, createdAt: stamp, updatedAt: stamp,
            deductedAt: stamp, deductedBy: admin.uid, ledgerEntryId: `penalty_${penaltyRef.id}`,
            history: [{ status: 'Deducted', by: admin.uid, byName: admin.name, at: Timestamp.now(), note: 'Approved cancellation charge' }],
          });
          tx.set(db.doc(`wallet_ledger/penalty_${penaltyRef.id}`), {
            schema: 2, actorType: partyType, actorId: partyId, walletId: walletId(partyType, partyId), [partyType === 'vendor' ? 'vendorId' : 'driverId']: partyId,
            type: 'penalty_deduction', direction: 'debit', netAmount: finalPenalty, grossAmount: finalPenalty, commissionAmount: 0, status: 'completed',
            bookingId: text(r.bookingId), bookingCode: text(r.bookingCode), payoutRequestId: '', penaltyId: penaltyRef.id, source: 'cancellation', createdAt: stamp, finalizedAt: stamp,
          });
          walletToRecompute = { type: partyType, id: partyId };
        }
        message = finalPenalty > 0
          ? `${text(r.bookingCode)} is cancelled. A cancellation charge of ${inr(finalPenalty)} is recorded in your wallet. ${adminReason}`
          : `${text(r.bookingCode)} is cancelled with no charge. ${adminReason}`;
      } else {
        tx.update(bookingRef, { 'cancellationRequest.status': 'Declined', 'cancellationRequest.decidedAt': stamp, updatedAt: stamp });
        tx.create(bookingRef.collection('events').doc(), { type: 'partner_cancellation_declined', actorId: admin.uid, actorRole: 'admin', partyType, partyId, at: stamp });
        message = `Your cancellation request for ${text(r.bookingCode)} was declined. The duty remains assigned. ${adminReason}`;
      }
    } else if (r.type === 'bank_change') {
      if (decision === 'approve') {
        const profile = db.doc(`${partyType === 'vendor' ? 'vendors' : 'drivers'}/${partyId}`);
        tx.update(profile, { payoutSummary: { accountHolderName: text(r.accountHolder), bankLast4: text(r.accountLast4), ifsc: text(r.ifsc), upiId: text(r.upiId), bankName: text(r.bankName), branchName: text(r.branchName) }, bankUpdatedAt: stamp, updatedAt: stamp });
        // The account payouts are actually sent to lives in the private payout record: update it from the full number, then drop that
        // number from the request so it is not kept there.
        if (text(r.accountNumber, 30)) {
          const details = { accountHolderName: text(r.accountHolder), accountNumber: text(r.accountNumber, 30), ifsc: text(r.ifsc), upiId: text(r.upiId), bankName: text(r.bankName), branchName: text(r.branchName) };
          tx.set(db.doc(`${partyType === 'vendor' ? 'vendor_kyc' : 'driver_private'}/${partyId}`), partyType === 'vendor' ? { payout: details } : { bank: details }, { merge: true });
          tx.update(snap.ref, { accountNumber: FieldValue.delete() });
        }
        message = `Your bank details now end in ${text(r.accountLast4)}. ${adminReason}`;
      } else message = `Your bank change request was declined. ${adminReason}`;
    } else if (r.type === 'document_renewal') {
      if (decision === 'approve') {
        const entity = db.doc(`${r.entityType === 'driver' ? 'drivers' : 'vehicles'}/${text(r.entityId)}`);
        tx.update(entity, {
          [text(r.field)]: text(r.expiry),
          // The office approved this date: duty checks trust it from now on (DVF-01).
          ...(r.entityType === 'driver' ? { 'licenseInfo.expiryDate': text(r.expiry), verifiedLicenseExpiry: text(r.expiry) } : {}),
          ...(text(r.urlField) && text(r.fileUrl) ? { [text(r.urlField)]: text(r.fileUrl) } : {}),
          [`renewals.${text(r.document)}`]: { path: text(r.filePath), url: text(r.fileUrl), expiry: text(r.expiry), approvedAt: stamp, approvedBy: admin.uid },
          updatedAt: stamp,
        });
        message = `${text(r.documentLabel)} for ${text(r.entityName)} is renewed until ${text(r.expiry)}. ${adminReason}`;
      } else message = `${text(r.documentLabel)} renewal for ${text(r.entityName)} was declined. ${adminReason}`;
    } else {
      throw new HttpsError('failed-precondition', 'Unknown request type.');
    }

    tx.update(ref, { status: decision === 'approve' ? 'Approved' : 'Declined', finalPenalty, adminReason, decidedAt: stamp, decidedBy: admin.uid, decidedByName: admin.name, updatedAt: stamp });
    auditInTx(tx, { action: `partner_request_${decision}d`, entity: 'partner_request', entityId: requestId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId: text(r.bookingId) || undefined, previous: { status: 'Pending' }, next: { status: decision, finalPenalty }, reason: adminReason });
    const n: NotifyInput = {
      recipientType: partyType, recipientId: partyId, category: r.type === 'cancellation' ? 'trips' : 'approvals', severity: decision === 'approve' ? 'success' : 'warning', sound: 'general', push: true,
      title: r.type === 'cancellation' ? (decision === 'approve' ? 'Duty cancelled by NESAM' : 'Cancellation request declined') : decision === 'approve' ? 'Request approved' : 'Request declined',
      message, bookingId: text(r.bookingId) || undefined, bookingCode: text(r.bookingCode) || undefined, cta: { label: 'Open', page: r.type === 'cancellation' ? 'trips' : 'requests' }, sentBy: admin.uid,
    };
    pushes.push({ id: notifyInTx(tx, n), input: n });
    return { status: decision === 'approve' ? 'Approved' : 'Declined', finalPenalty };
  });
  await pushAfterCommit(pushes);
  const w = walletToRecompute as { type: PartyType; id: string } | null;
  if (w) await recomputeWallet(w.type, w.id);
  const again = republished as { bookingId: string; b: DocumentData; offer: DocumentData } | null;
  const closed = closedBooking as { bookingId: string; b: DocumentData } | null;
  if (closed) await sendCustomerMessage(closed.bookingId, closed.b, 'booking_cancelled', { reason: AUTO_CANCEL_CUSTOMER_REASON }).catch((err) => console.warn('customer message failed', err));
  // With Driver Priority on, the republished duty is dispatched again; otherwise everyone it is for is told.
  if (again && !(await prioritiseRepublished(again.bookingId).catch((err) => { console.warn('republish priority failed', err); return false; }))) {
    await announceToPartners(again.bookingId, again.b, again.offer, 'all', 4.5, `republish_${Date.now()}`).catch((err) => console.warn('republish announce failed', err));
  }
  return { ok: true, ...out };
});

// ── Driver response to a dispatched duty ────────────────────────────────────

export const acknowledgeAssignment = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const bookingId = docId(request.data?.bookingId, 'booking');
  const step = request.data?.step === 'acknowledged' ? 'acknowledged' : 'viewed';
  const ref = db.doc(`bookings/${bookingId}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const b = snap.data()!;
    if (b.assignedDriverId !== uid) throw new HttpsError('permission-denied', 'This duty is not assigned to you.');
    const current = (b.driverResponse ?? {}) as Record<string, unknown>;
    // The response belongs to the current assignment only.
    const sameAssignment = current.driverId === uid;
    if (sameAssignment && (step === 'viewed' ? current.viewedAt : current.acknowledgedAt)) return;
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, {
      driverResponse: {
        driverId: uid,
        viewedAt: sameAssignment && current.viewedAt ? current.viewedAt : stamp,
        acknowledgedAt: step === 'acknowledged' ? stamp : sameAssignment ? current.acknowledgedAt ?? null : null,
      },
    });
  });
  return { ok: true };
});

// ── Vehicle availability ────────────────────────────────────────────────────

export const setVehicleAvailability = onCall(async (request) => {
  const party = await partyOf(request.auth?.uid);
  if (party.type !== 'vendor') throw new HttpsError('permission-denied', 'Only a fleet vendor can update vehicle availability.');
  const vehicleId = docId(request.data?.vehicleId, 'vehicle');
  const availableFrom = text(request.data?.availableFrom, 30);
  const location = text(request.data?.location, 120);
  const at = Date.parse(availableFrom);
  if (!Number.isFinite(at)) throw new HttpsError('invalid-argument', 'Choose the date and time the vehicle is available from.');
  if (at > Date.now() + 90 * 86400000) throw new HttpsError('invalid-argument', 'Availability can be set up to 90 days ahead.');
  const ref = db.doc(`vehicles/${vehicleId}`);
  const snap = await ref.get();
  if (!snap.exists || snap.data()!.vendorId !== party.uid) throw new HttpsError('permission-denied', 'This vehicle is not in your fleet.');
  await ref.update({ availability: { availableFrom: Timestamp.fromMillis(at), location, updatedAt: FieldValue.serverTimestamp(), updatedBy: party.uid }, updatedAt: FieldValue.serverTimestamp() });
  return { ok: true };
});

// ── Working wallet recharge ─────────────────────────────────────────────────

export const RECHARGE_MIN = 100;
export const RECHARGE_MAX = 100000;
const UNSET = 'UNSET';
const configured = (...values: string[]) => values.every((v) => v && v !== UNSET);
const safeEq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export const createWalletRecharge = onCall({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
  const party = await partyOf(request.auth?.uid);
  const amount = request.data?.amount;
  const { topupMin, topupMax } = partnerRulesOf((await db.doc('settings/operations').get()).data());
  if (!Number.isSafeInteger(amount) || amount < topupMin || amount > topupMax) {
    throw new HttpsError('invalid-argument', `Enter an amount from ₹${topupMin} to ₹${topupMax.toLocaleString('en-IN')}, in whole rupees.`);
  }
  const keyId = RAZORPAY_KEY_ID.value();
  const keySecret = RAZORPAY_KEY_SECRET.value();
  if (!configured(keyId, keySecret)) throw new HttpsError('failed-precondition', 'PAYMENT_NOT_CONFIGURED');
  const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
  const order = await razorpay.orders.create({ amount: amount * 100, currency: 'INR', receipt: `wr_${party.uid}`.slice(0, 40), notes: { purpose: 'wallet_recharge', partyType: party.type, partyId: party.uid } });
  await db.doc(`wallet_recharges/${order.id}`).set({
    orderId: order.id, partyType: party.type, partyId: party.uid, partyName: party.name, [party.type === 'vendor' ? 'vendorId' : 'driverId']: party.uid,
    amount, amountPaise: amount * 100, currency: 'INR', status: 'created', createdAt: FieldValue.serverTimestamp(),
  });
  return { orderId: order.id, amount: order.amount, currency: order.currency, keyId, name: party.name, phone: text(party.data.phone, 20) };
});

export const verifyWalletRecharge = onCall({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
  const party = await partyOf(request.auth?.uid);
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = (request.data ?? {}) as Record<string, string | undefined>;
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) throw new HttpsError('invalid-argument', 'Missing payment verification fields.');
  const keyId = RAZORPAY_KEY_ID.value();
  const keySecret = RAZORPAY_KEY_SECRET.value();
  if (!configured(keyId, keySecret)) throw new HttpsError('failed-precondition', 'PAYMENT_NOT_CONFIGURED');
  const orderRef = db.doc(`wallet_recharges/${docId(razorpayOrderId, 'order')}`);
  const order = await orderRef.get();
  if (!order.exists || order.data()!.partyId !== party.uid) throw new HttpsError('failed-precondition', 'This payment does not belong to your wallet.');
  const expected = createHmac('sha256', keySecret).update(`${razorpayOrderId}|${razorpayPaymentId}`).digest('hex');
  if (!safeEq(expected, razorpaySignature)) throw new HttpsError('invalid-argument', 'Payment signature verification failed.');
  const p = (await (new Razorpay({ key_id: keyId, key_secret: keySecret }) as unknown as { payments: { fetch(id: string): Promise<{ order_id: string; status: string; amount: number }> } }).payments.fetch(razorpayPaymentId));
  if (p.order_id !== razorpayOrderId) throw new HttpsError('failed-precondition', 'The payment does not belong to this order.');
  if (p.status === 'failed') {
    await orderRef.update({ status: 'failed', lastPaymentId: razorpayPaymentId, updatedAt: FieldValue.serverTimestamp() });
    throw new HttpsError('failed-precondition', 'The payment failed. You have not been charged; please try again.');
  }
  if (p.status !== 'captured') return { verified: true, status: 'pending', message: 'Your payment is being confirmed. The wallet updates shortly.' };
  if (p.amount !== order.data()!.amountPaise) throw new HttpsError('failed-precondition', 'The paid amount does not match the order.');
  await creditRecharge(orderRef.id, razorpayPaymentId, party.type, party.uid);
  return { verified: true, status: 'credited' };
});

/** Idempotent: one ledger credit per provider payment, whatever the number of callbacks. */
export async function creditRecharge(orderId: string, paymentId: string, type: PartyType, id: string): Promise<void> {
  const orderRef = db.doc(`wallet_recharges/${orderId}`);
  const entryId = `recharge_${paymentId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80)}`;
  await db.runTransaction(async (tx: Transaction) => {
    const [o, e] = await Promise.all([tx.get(orderRef), tx.get(db.doc(`wallet_ledger/${entryId}`))]);
    if (e.exists || !o.exists || o.data()!.status === 'credited') return;
    const amount = Number(o.data()!.amount);
    const stamp = FieldValue.serverTimestamp();
    tx.set(db.doc(`wallet_ledger/${entryId}`), {
      schema: 2, actorType: type, actorId: id, walletId: walletId(type, id), [type === 'vendor' ? 'vendorId' : 'driverId']: id,
      type: 'wallet_recharge', direction: 'credit', netAmount: amount, grossAmount: amount, commissionAmount: 0, status: 'available',
      bookingId: '', bookingCode: '', payoutRequestId: '', rechargeOrderId: orderId, reference: paymentId, source: 'wallet_recharge', createdAt: stamp, finalizedAt: stamp,
    });
    tx.update(orderRef, { status: 'credited', paymentId, ledgerEntryId: entryId, creditedAt: stamp });
    auditInTx(tx, { action: 'wallet_recharged', entity: 'wallet', entityId: walletId(type, id), performedBy: id, performedByName: text(o.data()!.partyName), role: type, next: { amount, paymentId } });
  });
  await recomputeWallet(type, id);
  // A payment made to keep a cash duty (Updates → Pay to Confirm) confirms it; any other recharge is left alone.
  await (await import('./dutyPayments')).confirmDutyPayment(orderId, paymentId);
}

// ── Outstanding dues payment ────────────────────────────────────────────────
// A partner owes NESAM only what the ledger says is confirmed and not yet covered:
//   • cash_collected — cash the partner collected on a trip whose customer payment the office has confirmed;
//   • penalty_deduction — a finalised penalty;
//   • office_adjustment — a debit the Master account entered by hand (walletAdjustments.ts).
// Both are `completed` debits, so wallets/{type}_{id}.available is already negative by the uncovered amount, and later trip
// earnings (and any other available credit) are netted against it in AGGREGATE — the ledger does not record which debit an
// earning offset. The amount to pay is therefore always derived here from the ledger, never from the client.
//
// A checkout is bound to a SNAPSHOT taken when the order is created: the exact debits disclosed to the partner, each with the
// amount allocated to it, plus the ledger position (outstanding, other available credits, earlier dues payments). The payment
// may settle only those debits, each capped by its allocation and by what is still unpaid (`duePaidPaise`), and only up to the
// amount the ledger can still PROVE is owed: any available credit that arrived since the snapshot (a settlement completing, a
// waived debit's offset…) might have covered the disclosed dues, so it reduces what can be applied. Dues created after the
// snapshot are never in it and can never absorb the payment. Whatever cannot be applied is HELD for finance review — the
// ledger lacks the information to say which due it should clear, and no refund / release policy has been approved.
//
//   applied  → one `due_payment` credit (status available) that offsets exactly the covered debits;
//   held     → one `due_payment_held` credit with status `held`: visible in the partner's ledger, excluded from the available,
//              pending and earnings totals (so it cannot be withdrawn), linked to the order and payment.
// applied + held = the verified captured amount. Everything is one transaction per payment, keyed by the provider payment id.

const DUE_ENTRY_TYPES = ['cash_collected', 'penalty_deduction', 'office_adjustment'];
const DUES_ORDER_TTL_MS = 30 * 60 * 1000;
const DUES_LOCK_MS = 60 * 1000;
const FINAL_DUE_STATES = ['applied', 'partly_applied', 'held'];
const toPaise = (rupees: unknown) => Math.round((Number(rupees) || 0) * 100);

export interface DueAllocation { entryId: string; amountPaise: number; type: string; reference: string }
interface DebitPosition { entryId: string; amountPaise: number }
export interface DuesPlan {
  outstandingPaise: number;
  payablePaise: number;
  /** Available credits other than dues payments (trip earnings, tolls, recharges…) — they net against dues. */
  creditPaise: number;
  /** Available credits that are earlier dues payments. */
  dueCreditPaise: number;
  /** All debits contributing to the disclosed balance, including those already offset by earnings. */
  debitPositions: DebitPosition[];
  allocations: DueAllocation[];
}
export interface DuesResult { capturedPaise: number; appliedPaise: number; heldPaise: number }

/**
 * What a partner owes and which ledger debits it settles. Earnings net against the oldest debits first, so what is still
 * outstanding belongs to the newest ones: those are allocated first.
 */
export function planDues(entries: { id: string; data: DocumentData }[]): DuesPlan {
  const totals = walletTotals(entries.map((e) => e.data));
  const outstandingPaise = Math.max(0, -Math.round(totals.available * 100));
  let creditPaise = 0;
  let dueCreditPaise = 0;
  for (const { data: d } of entries) {
    if (d.schema !== 2 || d.direction !== 'credit' || d.status !== 'available') continue;
    if (d.type === 'due_payment') dueCreditPaise += toPaise(d.netAmount);
    else creditPaise += toPaise(d.netAmount);
  }
  const rows = entries
    .filter((e) => isOpenDue(e.data))
    .map((e) => ({ id: e.id, data: e.data, remaining: remainingPaise(e.data) }))
    .filter((r) => r.remaining > 0)
    .sort((a, b) => (millisOf(b.data.createdAt) ?? 0) - (millisOf(a.data.createdAt) ?? 0) || b.id.localeCompare(a.id));
  const allocations: DueAllocation[] = [];
  let left = outstandingPaise;
  for (const r of rows) {
    if (left <= 0) break;
    const amountPaise = Math.min(left, r.remaining);
    allocations.push({ entryId: r.id, amountPaise, type: String(r.data.type), reference: text(r.data.bookingCode) || text(r.data.reference) || r.id });
    left -= amountPaise;
  }
  const debitPositions = entries
    .map((e) => ({ entryId: e.id, amountPaise: activeDebitPaise(e.data) }))
    .filter((e) => e.amountPaise > 0)
    .sort((a, b) => a.entryId.localeCompare(b.entryId));
  return { outstandingPaise, payablePaise: outstandingPaise - left, creditPaise, dueCreditPaise, debitPositions, allocations };
}

function activeDebitPaise(d: DocumentData | undefined): number {
  return d?.schema === 2 && d.direction === 'debit' && (d.status === 'completed' || d.status === 'reserved')
    && typeof d.netAmount === 'number' && Number.isFinite(d.netAmount) ? Math.max(0, toPaise(d.netAmount)) : 0;
}

/** A confirmed due that is still in force: a completed due-type debit (a waived / cancelled one is no longer a due). */
function isOpenDue(d: DocumentData): boolean {
  return d.schema === 2 && d.direction === 'debit' && d.status === 'completed' && DUE_ENTRY_TYPES.includes(d.type);
}
const remainingPaise = (d: DocumentData) => toPaise(d.netAmount) - Math.round(Number(d.duePaidPaise) || 0);

/** Identifies the exact disclosure: the same dues, amounts and ledger position give the same key. */
const snapshotKeyOf = (plan: DuesPlan) =>
  createHash('sha256').update(JSON.stringify([plan.outstandingPaise, plan.creditPaise, plan.dueCreditPaise, plan.debitPositions, plan.allocations.map((a) => [a.entryId, a.amountPaise])])).digest('hex').slice(0, 32);

/** Only a partner with their own wallet can owe: a vendor's employee driver settles through the vendor. */
async function duesParty(uid: string | undefined): Promise<Party> {
  const party = await partyOf(uid);
  if (party.type === 'driver' && party.data.vendorId) throw new HttpsError('permission-denied', 'Your fleet operator settles dues with NESAM.', { code: 'employee-denied' });
  return party;
}

const ledgerQuery = (party: { type: PartyType; uid: string }) => db.collection('wallet_ledger').where('walletId', '==', walletId(party.type, party.uid));
const entriesOf = (snap: { docs: { id: string; data(): DocumentData }[] }) => snap.docs.map((d) => ({ id: d.id, data: d.data() }));
const dueLabel = (a: DueAllocation) => `${a.type === 'penalty_deduction' ? 'Penalty' : a.type === 'office_adjustment' ? 'NESAM office adjustment' : 'Cash collected'} · ${a.reference}`;
const itemsOf = (allocations: DueAllocation[]) => allocations.map((a) => ({ label: dueLabel(a), amount: a.amountPaise / 100 }));

/** Read-only: the payable amount and what it covers, so the partner sees the same figure the server will charge. */
export const getDuesSummary = onCall(async (request) => {
  const party = await duesParty(request.auth?.uid);
  const plan = planDues(entriesOf(await ledgerQuery(party).get()));
  return { payable: plan.payablePaise / 100, items: itemsOf(plan.allocations) };
});

/** A saved order may be handed out again only if it is still open and describes exactly the dues disclosed now. */
function reusableOrder(order: DocumentData | undefined, party: Party, key: string, plan: DuesPlan): boolean {
  return !!order && order.status === 'created' && order.partyType === party.type && order.partyId === party.uid && order.currency === 'INR'
    && order.snapshot?.key === key && order.amountPaise === plan.payablePaise && (millisOf(order.createdAt) ?? 0) > Date.now() - DUES_ORDER_TTL_MS;
}

export const createDuesPayment = onCall({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
  const party = await duesParty(request.auth?.uid);
  const keyId = RAZORPAY_KEY_ID.value();
  const keySecret = RAZORPAY_KEY_SECRET.value();
  if (!configured(keyId, keySecret)) throw new HttpsError('failed-precondition', 'PAYMENT_NOT_CONFIGURED');
  const lockRef = db.doc(`due_payment_locks/${party.type}_${party.uid}`);
  const token = randomBytes(8).toString('hex');
  const respond = (id: string, o: DocumentData) => ({
    orderId: id, amount: o.amountPaise, currency: o.currency, keyId, name: party.name, phone: text(party.data.phone, 20), payable: o.amountPaise / 100, items: o.items ?? [],
  });

  // 1 — in one transaction: read the ledger, take the party's order-creation lock, or hand back the open order that matches.
  const step = await db.runTransaction(async (tx: Transaction) => {
    const [lock, ledger] = await Promise.all([tx.get(lockRef), tx.get(ledgerQuery(party))]);
    const plan = planDues(entriesOf(ledger));
    if (plan.payablePaise <= 0) throw new HttpsError('failed-precondition', 'You have no confirmed dues to pay.', { code: 'no-dues' });
    if (plan.payablePaise < 100) throw new HttpsError('failed-precondition', 'The outstanding amount is under ₹1 and will be adjusted from your next settlement.', { code: 'dues-too-small' });
    const key = snapshotKeyOf(plan);
    const l = lock.data();
    if (l?.status === 'creating' && Date.now() - (Number(l.startedMs) || 0) < DUES_LOCK_MS) {
      throw new HttpsError('failed-precondition', 'A payment is already being prepared. Please try again in a moment.', { code: 'order-in-progress' });
    }
    if (typeof l?.orderId === 'string') {
      const open = await tx.get(db.doc(`due_payments/${l.orderId}`));
      if (open.exists && reusableOrder(open.data(), party, key, plan)) return { reuse: { id: open.id, data: open.data()! } };
    }
    tx.set(lockRef, { status: 'creating', token, startedMs: Date.now(), snapshotKey: key, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { plan, key };
  });
  if ('reuse' in step && step.reuse) return respond(step.reuse.id, step.reuse.data);
  const { plan, key } = step as { plan: DuesPlan; key: string };

  // 2 — the gateway order, outside any transaction; only its owner may release the lock.
  let orderId: string;
  try {
    const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
    const order = await razorpay.orders.create({ amount: plan.payablePaise, currency: 'INR', receipt: `dp_${party.uid}`.slice(0, 40), notes: { purpose: 'dues_payment', partyType: party.type, partyId: party.uid } });
    orderId = String(order.id);
  } catch (err) {
    await db.runTransaction(async (tx: Transaction) => {
      const lock = await tx.get(lockRef);
      if (lock.data()?.token === token && lock.data()?.status === 'creating') {
        tx.update(lockRef, { status: 'idle', updatedAt: FieldValue.serverTimestamp() });
      }
    });
    throw err;
  }

  // 3 — fence a late gateway response: it must never replace a newer request's lock.
  const saved = {
    orderId, partyType: party.type, partyId: party.uid, partyName: party.name, [party.type === 'vendor' ? 'vendorId' : 'driverId']: party.uid,
    amountPaise: plan.payablePaise, currency: 'INR', allocations: plan.allocations, items: itemsOf(plan.allocations),
    snapshot: { key, outstandingPaise: plan.outstandingPaise, creditPaise: plan.creditPaise, dueCreditPaise: plan.dueCreditPaise, debitPositions: plan.debitPositions },
    status: 'created', reconciliation: 'none',
  };
  const published = await db.runTransaction(async (tx: Transaction) => {
    const lock = await tx.get(lockRef);
    const ownsLock = lock.data()?.token === token && lock.data()?.status === 'creating';
    // Keep the provider order traceable even when its lease was taken over, but do not offer it at checkout.
    tx.set(db.doc(`due_payments/${orderId}`), {
      ...saved, status: ownsLock ? 'created' : 'superseded', createdAt: FieldValue.serverTimestamp(),
    });
    if (ownsLock) {
      tx.update(lockRef, { status: 'open', orderId, snapshotKey: key, updatedAt: FieldValue.serverTimestamp() });
    }
    return ownsLock;
  });
  if (!published) throw new HttpsError('failed-precondition', 'This payment preparation was superseded. Please reopen payment to use the current order.', { code: 'order-superseded' });
  return respond(orderId, { ...saved, items: saved.items });
});

/** The partner-facing outcome of a payment: the same truthful answer however many times it is asked for. */
function duesOutcome(r: DuesResult) {
  const status = r.heldPaise === 0 ? 'applied' : r.appliedPaise === 0 ? 'held' : 'partly_applied';
  return { verified: true, status, captured: r.capturedPaise / 100, applied: r.appliedPaise / 100, held: r.heldPaise / 100, reconciliation: r.heldPaise > 0 ? 'review' : 'none' };
}
const storedResult = (o: DocumentData): DuesResult => ({ capturedPaise: Number(o.capturedPaise) || 0, appliedPaise: Number(o.appliedPaise) || 0, heldPaise: Number(o.heldPaise) || 0 });

export const verifyDuesPayment = onCall({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
  const party = await duesParty(request.auth?.uid);
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = (request.data ?? {}) as Record<string, string | undefined>;
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) throw new HttpsError('invalid-argument', 'Missing payment verification fields.');
  const keyId = RAZORPAY_KEY_ID.value();
  const keySecret = RAZORPAY_KEY_SECRET.value();
  if (!configured(keyId, keySecret)) throw new HttpsError('failed-precondition', 'PAYMENT_NOT_CONFIGURED');
  const orderRef = db.doc(`due_payments/${docId(razorpayOrderId, 'order')}`);
  const order = await orderRef.get();
  if (!order.exists || order.data()!.partyId !== party.uid || order.data()!.partyType !== party.type) throw new HttpsError('failed-precondition', 'This payment does not belong to your account.');
  const expected = createHmac('sha256', keySecret).update(`${razorpayOrderId}|${razorpayPaymentId}`).digest('hex');
  if (!safeEq(expected, razorpaySignature)) throw new HttpsError('invalid-argument', 'Payment signature verification failed.');
  // The webhook may have settled this payment first: answer with the stored outcome instead of settling it again.
  if (FINAL_DUE_STATES.includes(order.data()!.status) && order.data()!.paymentId === razorpayPaymentId) return duesOutcome(storedResult(order.data()!));
  const p = await (new Razorpay({ key_id: keyId, key_secret: keySecret }) as unknown as { payments: { fetch(id: string): Promise<{ order_id: string; status: string; amount: number; currency: string }> } }).payments.fetch(razorpayPaymentId);
  if (p.order_id !== razorpayOrderId) throw new HttpsError('failed-precondition', 'The payment does not belong to this order.');
  if (p.status === 'failed') {
    if (order.data()!.status === 'created') await orderRef.update({ status: 'failed', lastPaymentId: razorpayPaymentId, updatedAt: FieldValue.serverTimestamp() });
    throw new HttpsError('failed-precondition', 'The payment failed. You have not been charged; please try again.');
  }
  if (p.status !== 'captured') return { verified: true, status: 'pending', message: 'Your payment is being confirmed. Your dues update shortly.' };
  if (p.currency !== 'INR' || p.amount !== order.data()!.amountPaise) throw new HttpsError('failed-precondition', 'The paid amount does not match the order.');
  return duesOutcome(await applyDuesPayment(orderRef.id, razorpayPaymentId, party.type, party.uid, p.amount));
});

/**
 * Idempotent per provider payment id: one settlement, whatever the number of verifications / webhooks, in whichever order.
 * `capturedPaise` is the amount the provider reports as captured (already checked against the order by the callers).
 */
export async function applyDuesPayment(orderId: string, paymentId: string, type: PartyType, id: string, capturedPaise: number): Promise<DuesResult> {
  const orderRef = db.doc(`due_payments/${orderId}`);
  const safePayment = paymentId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
  const appliedId = `duepay_${safePayment}`;
  const heldId = `dueheld_${safePayment}`;
  const wid = walletId(type, id);
  const result = await db.runTransaction(async (tx: Transaction) => {
    const [o, ledger] = await Promise.all([tx.get(orderRef), tx.get(ledgerQuery({ type, uid: id }))]);
    if (!o.exists) throw new HttpsError('not-found', 'Payment order not found.');
    const order = o.data()!;
    if (order.partyId !== id || order.partyType !== type) throw new HttpsError('permission-denied', 'This payment belongs to another account.');
    if (order.currency !== 'INR' || !Number.isSafeInteger(capturedPaise) || capturedPaise !== order.amountPaise) throw new HttpsError('failed-precondition', 'The paid amount does not match the order.');
    const docs = ledger.docs;
    const stamp = FieldValue.serverTimestamp();
    const owner = { schema: 2, actorType: type, actorId: id, walletId: wid, [type === 'vendor' ? 'vendorId' : 'driverId']: id, bookingId: '', bookingCode: '', payoutRequestId: '', commissionAmount: 0, dueOrderId: orderId, reference: paymentId, createdAt: stamp };
    const heldEntry = (paise: number, reason: string) => tx.set(db.doc(`wallet_ledger/${heldId}`), { ...owner, type: 'due_payment_held', direction: 'credit', netAmount: paise / 100, grossAmount: paise / 100, status: 'held', source: reason });

    if (FINAL_DUE_STATES.includes(order.status)) {
      if (order.paymentId === paymentId) return storedResult(order);
      // A second captured payment against an order that is already settled: keep the money, held for review.
      const prior = docs.find((d) => d.id === heldId);
      // Per-payment results stay unchanged for retries; order totals include every distinct captured payment.
      const duplicateHeldPaise = docs.reduce((sum, d) => {
        const entry = d.data();
        return sum + (entry.dueOrderId === orderId && entry.source === 'dues_payment_duplicate'
          && entry.direction === 'credit' ? toPaise(entry.netAmount) : 0);
      }, 0) + (prior ? 0 : capturedPaise);
      const primary = storedResult(order);
      if (!prior) heldEntry(capturedPaise, 'dues_payment_duplicate');
      tx.update(orderRef, {
        totalCapturedPaise: primary.capturedPaise + duplicateHeldPaise,
        totalAppliedPaise: primary.appliedPaise,
        totalHeldPaise: primary.heldPaise + duplicateHeldPaise,
        reconciliation: 'review', unmatchedPaymentIds: FieldValue.arrayUnion(paymentId), updatedAt: stamp,
      });
      if (prior) { const p = toPaise(prior.data().netAmount); return { capturedPaise: p, appliedPaise: 0, heldPaise: p }; }
      auditInTx(tx, { action: 'dues_payment_held', entity: 'wallet', entityId: wid, performedBy: id, performedByName: text(order.partyName), role: type, next: { orderId, paymentId, heldPaise: capturedPaise, reason: 'duplicate_payment' } });
      return { capturedPaise, appliedPaise: 0, heldPaise: capturedPaise };
    }

    // Only the dues disclosed in the snapshot may be settled, each within its allocation and what is still unpaid …
    const byId = new Map(docs.map((d) => [d.id, d.data()]));
    const caps = (order.allocations as DueAllocation[]).map((a) => {
      const e = byId.get(a.entryId);
      return { a, cap: e && isOpenDue(e) ? Math.max(0, Math.min(a.amountPaise, remainingPaise(e))) : 0 };
    });
    // Exclude new/increased debits when proving the old balance. Otherwise cancelling an older, already-offset debit
    // and adding a new due could make the same earnings appear available to pay the disclosed due twice.
    const now = planDues(entriesOf({ docs }));
    const snap = (order.snapshot ?? {}) as { outstandingPaise?: number; debitPositions?: DebitPosition[] };
    // Older orders without the debit baseline cannot prove this allocation: retain captured funds for review.
    const originalDebitsNow = Array.isArray(snap.debitPositions)
      ? snap.debitPositions.reduce((sum, d) => sum + Math.max(0, Math.min(d.amountPaise, activeDebitPaise(byId.get(d.entryId)))), 0)
      : 0;
    const provable = Math.max(0, Math.min(Number(snap.outstandingPaise) || 0,
      originalDebitsNow - now.creditPaise - now.dueCreditPaise));
    // A cancelled/reduced debit can clear the balance without adding a credit. Never turn that reduction into a top-up.
    let room = Math.min(capturedPaise, provable, now.payablePaise);
    const applied: DueAllocation[] = [];
    for (const { a, cap } of caps) {
      const amountPaise = Math.min(cap, room);
      if (amountPaise <= 0) continue;
      applied.push({ ...a, amountPaise });
      room -= amountPaise;
    }
    const appliedPaise = applied.reduce((s, a) => s + a.amountPaise, 0);
    const heldPaise = capturedPaise - appliedPaise;

    for (const a of applied) {
      const prior = Math.round(Number(byId.get(a.entryId)!.duePaidPaise) || 0);
      tx.update(db.doc(`wallet_ledger/${a.entryId}`), { duePaidPaise: prior + a.amountPaise, duePaymentIds: FieldValue.arrayUnion(paymentId), dueLastPaidAt: stamp });
    }
    if (appliedPaise > 0) {
      tx.set(db.doc(`wallet_ledger/${appliedId}`), { ...owner, type: 'due_payment', direction: 'credit', netAmount: appliedPaise / 100, grossAmount: appliedPaise / 100, status: 'available', source: 'dues_payment', coveredEntries: applied.map((a) => ({ entryId: a.entryId, amountPaise: a.amountPaise })), finalizedAt: stamp });
    }
    if (heldPaise > 0) heldEntry(heldPaise, 'dues_payment_held');
    tx.update(orderRef, {
      status: heldPaise === 0 ? 'applied' : appliedPaise === 0 ? 'held' : 'partly_applied',
      reconciliation: heldPaise > 0 ? 'review' : 'none',
      ...(heldPaise > 0 ? { reviewReason: 'The disclosed dues changed while the payment was in progress, so part of the payment could not be applied to them.' } : {}),
      paymentId, capturedPaise, appliedPaise, heldPaise,
      totalCapturedPaise: capturedPaise, totalAppliedPaise: appliedPaise, totalHeldPaise: heldPaise,
      ledgerEntryId: appliedPaise > 0 ? appliedId : '', heldEntryId: heldPaise > 0 ? heldId : '', appliedEntries: applied.map((a) => ({ entryId: a.entryId, amountPaise: a.amountPaise })), appliedAt: stamp,
    });
    auditInTx(tx, { action: heldPaise > 0 ? 'dues_payment_partly_held' : 'dues_paid', entity: 'wallet', entityId: wid, performedBy: id, performedByName: text(order.partyName), role: type, next: { orderId, paymentId, capturedPaise, appliedPaise, heldPaise, entries: applied.map((a) => a.entryId) } });
    return { capturedPaise, appliedPaise, heldPaise };
  });
  await recomputeWallet(type, id);
  return result;
}

// ── Security deposit ────────────────────────────────────────────────────────

export const DEPOSIT_STATUSES = ['Not paid', 'Active', 'Refund requested', 'Refunded', 'Adjusted'] as const;

export const setSecurityDeposit = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'finance');
  requireAction(admin, 'Accounts', 'approve');
  const input = request.data ?? {};
  const partyType = input.partyType === 'vendor' ? 'vendor' : input.partyType === 'driver' ? 'driver' : null;
  if (!partyType) throw new HttpsError('invalid-argument', 'Choose a vendor or a driver.');
  const partyId = docId(input.partyId, partyType);
  const amount = input.amount;
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 1000000) throw new HttpsError('invalid-argument', 'Enter the deposit in whole rupees.');
  const status = String(input.status);
  if (!(DEPOSIT_STATUSES as readonly string[]).includes(status)) throw new HttpsError('invalid-argument', 'Choose a deposit status.');
  const reference = text(input.reference, 120);
  const ref = db.doc(`partner_deposits/${partyType}_${partyId}`);
  await db.runTransaction(async (tx) => {
    const [p, d] = await Promise.all([tx.get(db.doc(`${partyType === 'vendor' ? 'vendors' : 'drivers'}/${partyId}`)), tx.get(ref)]);
    if (!p.exists) throw new HttpsError('not-found', 'Partner not found.');
    const stamp = FieldValue.serverTimestamp();
    const history = [...(Array.isArray(d.data()?.history) ? d.data()!.history : []).slice(-19), { status, amount, reference, by: admin.uid, byName: admin.name, at: Timestamp.now() }];
    tx.set(ref, { partyType, partyId, [partyType === 'vendor' ? 'vendorId' : 'driverId']: partyId, amount, status, reference, history, updatedAt: stamp, updatedBy: admin.uid }, { merge: true });
    auditInTx(tx, { action: 'security_deposit_updated', entity: 'partner_deposit', entityId: ref.id, performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: d.data() ? { amount: d.data()!.amount, status: d.data()!.status } : undefined, next: { amount, status } });
  });
  return { ok: true };
});

export const requestDepositRefund = onCall(async (request) => {
  const party = await partyOf(request.auth?.uid);
  const ref = db.doc(`partner_deposits/${party.type}_${party.uid}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const d = await tx.get(ref);
    if (!d.exists || d.data()!.status !== 'Active' || !(Number(d.data()!.amount) > 0)) throw new HttpsError('failed-precondition', 'There is no active security deposit to refund.');
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, { status: 'Refund requested', refundRequestedAt: stamp, updatedAt: stamp, history: FieldValue.arrayUnion({ status: 'Refund requested', by: party.uid, byName: party.name, at: Timestamp.now() }) });
    const n: NotifyInput = {
      recipientType: 'admin', recipientId: 'admin', category: 'payments', severity: 'info', sound: 'general', push: false,
      title: 'Security deposit refund requested', message: `${party.name} (${party.type}) asked for the security deposit refund at full & final settlement.`, cta: { label: 'Open', page: 'full-final' },
    };
    pushes.push({ id: notifyInTx(tx, n), input: n });
  });
  await pushAfterCommit(pushes);
  return { ok: true };
});

// ── Helpers used by the marketplace ─────────────────────────────────────────

/**
 * New duty acceptance waits until every penalty notice that needs acknowledgement has been read.
 * Running and accepted duties are not affected.
 */
export async function assertPenaltiesAcknowledged(tx: Transaction, kind: PartyType, uid: string, reader: 'self' | 'fleet' = 'self'): Promise<void> {
  // No limit(1): a settled notice that was never read matches the query too, and must not hide a pending one.
  const unread = await tx.get(db.collection('penalties').where(kind === 'vendor' ? 'vendorId' : 'driverId', '==', uid).where('requiresAcknowledgement', '==', true).where('acknowledged', '==', false));
  const open = unread.docs.find((p) => penaltyAwaitsAck(p.data()));
  if (open) {
    // A vendor driver cannot see or acknowledge the vendor's notice, so they are told who has to.
    const message = reader === 'fleet' ? 'Your fleet partner has a penalty notice to acknowledge. Ask them to open it in the Partner app, then try again.'
      : 'Acknowledge your penalty notice before accepting a new duty.';
    throw new HttpsError('failed-precondition', message, { code: 'penalty-ack', penaltyId: open.id });
  }
}

/**
 * A partner taking a new duty needs the office's smallest wallet balance (Rules & Limits; 0 means no limit). A vendor
 * driver is covered by the vendor's wallet. `reader` is who sees the refusal. Duties already taken are not affected.
 */
export async function assertDutyWallet(tx: Transaction, ops: unknown, kind: PartyType, uid: string, reader: 'self' | 'fleet' | 'office' = 'self', paysAfter = false): Promise<void> {
  // The mandatory deposit first (Updates → Deposit Rule); it is off unless the office switched it on.
  await assertDutyDeposit(tx, kind, uid, reader);
  // A cash duty taken on "pay to confirm" is paid for after acceptance, so the wallet minimum does not stop it.
  const minimum = paysAfter ? 0 : partnerRulesOf(ops).minDutyWallet;
  if (!minimum) return;
  const available = Number((await tx.get(db.doc(`wallets/${kind}_${uid}`))).data()?.available) || 0;
  if (available >= minimum) return;
  const message = reader === 'self' ? `Your wallet needs at least ₹${minimum} to take a new duty. Recharge and try again.`
    : reader === 'fleet' ? `Your fleet partner’s wallet is below ₹${minimum}. Ask them to recharge it, then try again.`
    : `This fleet partner’s wallet is below ₹${minimum}, so it cannot take a new duty.`;
  throw new HttpsError('failed-precondition', message, { code: 'wallet-low', minimum });
}

/** Assignment window for a vendor-accepted duty: hours after acceptance, but never later than the cut-off before pickup. */
export function assignByFor(acceptedAt: number, pickupAt: number | null, settings: DocumentData | undefined, booking: DocumentData = {}): number {
  const s = (settings ?? {}) as Record<string, unknown>;
  const windowH = hours(s.vendorAssignmentWindowHours, 2);
  const beforeH = hours(s.vendorAssignBeforePickupHours, 1);
  const byWindow = acceptedAt + windowH * 3600000;
  if (!pickupAt) return byWindow;
  // Deadline switched off, or not for this service (Booking rules & penalties): only the pickup itself limits it.
  if (rulesFor(bookingRulesOf(s), booking).paused.assignment) return pickupAt;
  const preferred = Math.min(byWindow, pickupAt - beforeH * 3600000);
  // Urgent duties (that cut-off has already passed): never later than the pickup itself.
  return preferred > acceptedAt ? preferred : Math.min(byWindow, pickupAt);
}


// ── Security deposit top-up (online) ────────────────────────────────────────
// A partner adds to its own refundable deposit by paying through Razorpay. The order is created here for a whole-rupee amount
// the partner chose; the deposit changes only after the captured payment is verified (checkout callback or signed webhook, in
// either order, once per order). The deposit stays separate from the working wallet: nothing here touches the ledger.

export const DEPOSIT_TOPUP_MIN = 100;
export const DEPOSIT_TOPUP_MAX = 100000;
export const DEPOSIT_TOTAL_MAX = 1000000;
/** Only an open deposit (or none yet) can be topped up; once a refund is requested or settled the office decides. */
const TOPUP_OPEN_STATES = ['Not paid', 'Active'];

export const createDepositPayment = onCall({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
  const party = await partyOf(request.auth?.uid);
  const amount = request.data?.amount;
  if (party.type !== 'driver') {
    const { topupMin, topupMax } = partnerRulesOf((await db.doc('settings/operations').get()).data());
    if (!Number.isSafeInteger(amount) || amount < topupMin || amount > topupMax) {
      throw new HttpsError('invalid-argument', `Enter an amount from ₹${topupMin.toLocaleString('en-IN')} to ₹${topupMax.toLocaleString('en-IN')}, in whole rupees.`);
    }
  }
  const dep = await db.doc(`partner_deposits/${party.type}_${party.uid}`).get();
  const status = dep.exists ? String(dep.data()!.status) : 'Not paid';
  if (!TOPUP_OPEN_STATES.includes(status)) throw new HttpsError('failed-precondition', 'Your deposit is being refunded or has been settled, so it cannot be topped up now. Contact the NESAM office.');
  // An owner driver does not choose an amount: it is the office's fixed recharge, less what is already held, in one payment.
  if (party.type === 'driver') {
    const policy = (await db.doc('settings/security_deposit').get()).data();
    const required = requiredDepositOf('driver', policy, dep.data());
    if (required <= 0) throw new HttpsError('failed-precondition', 'NESAM has not set the security deposit amount yet.');
    const remaining = required - (status === 'Active' ? Number(dep.data()!.amount) || 0 : 0);
    if (remaining <= 0) throw new HttpsError('failed-precondition', 'Your security deposit is already paid.');
    if (amount !== remaining) throw new HttpsError('invalid-argument', `Your security deposit is ₹${remaining.toLocaleString('en-IN')}. Open the wallet again and pay that amount.`);
  }
  if ((Number(dep.data()?.amount) || 0) + amount > DEPOSIT_TOTAL_MAX) throw new HttpsError('failed-precondition', `The deposit cannot go above ₹${DEPOSIT_TOTAL_MAX.toLocaleString('en-IN')}.`);
  const keyId = RAZORPAY_KEY_ID.value();
  const keySecret = RAZORPAY_KEY_SECRET.value();
  if (!configured(keyId, keySecret)) throw new HttpsError('failed-precondition', 'PAYMENT_NOT_CONFIGURED');
  const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
  const order = await razorpay.orders.create({ amount: amount * 100, currency: 'INR', receipt: `dt_${party.uid}`.slice(0, 40), notes: { purpose: 'deposit_topup', partyType: party.type, partyId: party.uid } });
  await db.doc(`deposit_payments/${order.id}`).set({
    orderId: order.id, partyType: party.type, partyId: party.uid, partyName: party.name, [party.type === 'vendor' ? 'vendorId' : 'driverId']: party.uid,
    amount, amountPaise: amount * 100, currency: 'INR', status: 'created', createdAt: FieldValue.serverTimestamp(),
  });
  return { orderId: order.id, amount: order.amount, currency: order.currency, keyId, name: party.name, phone: text(party.data.phone, 20) };
});

export const verifyDepositPayment = onCall({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
  const party = await partyOf(request.auth?.uid);
  const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = (request.data ?? {}) as Record<string, string | undefined>;
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) throw new HttpsError('invalid-argument', 'Missing payment verification fields.');
  const keyId = RAZORPAY_KEY_ID.value();
  const keySecret = RAZORPAY_KEY_SECRET.value();
  if (!configured(keyId, keySecret)) throw new HttpsError('failed-precondition', 'PAYMENT_NOT_CONFIGURED');
  const orderRef = db.doc(`deposit_payments/${docId(razorpayOrderId, 'order')}`);
  const order = await orderRef.get();
  if (!order.exists || order.data()!.partyId !== party.uid || order.data()!.partyType !== party.type) throw new HttpsError('failed-precondition', 'This payment does not belong to your account.');
  const expected = createHmac('sha256', keySecret).update(`${razorpayOrderId}|${razorpayPaymentId}`).digest('hex');
  if (!safeEq(expected, razorpaySignature)) throw new HttpsError('invalid-argument', 'Payment signature verification failed.');
  const amount = Number(order.data()!.amount);
  // The webhook may have settled this order first.
  if (order.data()!.status === 'credited') return { verified: true, status: 'credited', amount };
  if (order.data()!.status === 'held') return { verified: true, status: 'held', amount };
  const p = await (new Razorpay({ key_id: keyId, key_secret: keySecret }) as unknown as { payments: { fetch(id: string): Promise<{ order_id: string; status: string; amount: number; currency: string }> } }).payments.fetch(razorpayPaymentId);
  if (p.order_id !== razorpayOrderId) throw new HttpsError('failed-precondition', 'The payment does not belong to this order.');
  if (p.status === 'failed') {
    await orderRef.update({ status: 'failed', lastPaymentId: razorpayPaymentId, updatedAt: FieldValue.serverTimestamp() });
    throw new HttpsError('failed-precondition', 'The payment failed. You have not been charged; please try again.');
  }
  if (p.status !== 'captured') return { verified: true, status: 'pending', amount, message: 'Your payment is being confirmed. The deposit updates shortly.' };
  if (p.currency !== 'INR' || p.amount !== order.data()!.amountPaise) throw new HttpsError('failed-precondition', 'The paid amount does not match the order.');
  const status = await applyDepositTopup(orderRef.id, razorpayPaymentId, party.type, party.uid);
  return { verified: true, status, amount };
});

/**
 * Idempotent per order: adds the paid amount to the deposit once, whichever of the checkout callback and the webhook gets here first.
 * If the deposit stopped being open while the partner was paying (refund requested or settled), the money is kept as `held` for the
 * office to review instead of being added.
 */
export async function applyDepositTopup(orderId: string, paymentId: string, type: PartyType, id: string): Promise<'credited' | 'held'> {
  const orderRef = db.doc(`deposit_payments/${orderId}`);
  const depRef = db.doc(`partner_deposits/${type}_${id}`);
  return db.runTransaction(async (tx: Transaction) => {
    const [o, d] = await Promise.all([tx.get(orderRef), tx.get(depRef)]);
    if (!o.exists) throw new HttpsError('failed-precondition', 'Unknown deposit payment.');
    const od = o.data()!;
    if (od.status === 'credited') return 'credited';
    if (od.status === 'held') return 'held';
    const amount = Number(od.amount);
    const stamp = FieldValue.serverTimestamp();
    const current = d.exists ? Number(d.data()!.amount) || 0 : 0;
    const status = d.exists ? String(d.data()!.status) : 'Not paid';
    if (!TOPUP_OPEN_STATES.includes(status) || current + amount > DEPOSIT_TOTAL_MAX) {
      tx.update(orderRef, { status: 'held', paymentId, heldAt: stamp, heldReason: !TOPUP_OPEN_STATES.includes(status) ? `Deposit status was ${status}` : 'Deposit limit exceeded' });
      auditInTx(tx, { action: 'security_deposit_topup_held', entity: 'partner_deposit', entityId: depRef.id, performedBy: id, performedByName: text(od.partyName), role: type, next: { amount, paymentId, depositStatus: status } });
      return 'held';
    }
    const total = current + amount;
    const history = [...(Array.isArray(d.data()?.history) ? d.data()!.history : []).slice(-19), { status: 'Active', amount: total, reference: paymentId, by: id, byName: text(od.partyName), at: Timestamp.now() }];
    tx.set(depRef, { partyType: type, partyId: id, [type === 'vendor' ? 'vendorId' : 'driverId']: id, amount: total, status: 'Active', reference: paymentId, history, updatedAt: stamp, updatedBy: id }, { merge: true });
    tx.update(orderRef, { status: 'credited', paymentId, creditedAt: stamp });
    auditInTx(tx, { action: 'security_deposit_topped_up', entity: 'partner_deposit', entityId: depRef.id, performedBy: id, performedByName: text(od.partyName), role: type, previous: d.exists ? { amount: current, status } : undefined, next: { amount: total, status: 'Active', added: amount, paymentId } });
    return 'credited';
  });
}
