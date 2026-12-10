// FIN-09: payment corrections after a trip is financially final (Accounts → booking → Payments → Correct).
//
//   requestPaymentCorrection  finance staff (Accounts create) say what went wrong with one receipt, with a reason. A
//                             low-risk correction made by someone who may approve is applied at once; anything else waits.
//   decidePaymentCorrection   finance staff (Accounts approve) approve or reject a waiting one. A high-risk correction
//                             (partner ledger already holds the cash, books closed, or above the limit) needs a second
//                             person: the one who asked can never approve it (maker-checker).
//   setFinancePeriodLock      the Master closes the books through a date; corrections then post in the open period.
//
// Every effect is additive: the original receipt keeps its amount, method and collector and is marked Reversed with a
// pointer to the correction; a new receipt is added where money really arrived another way; the partner's ledger moves
// only by a compensating entry cashcorr_{id}. Issued GST invoices are never touched (domain/paymentCorrection.ts).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { amountDueFor, summarizePayments, PaymentTxn } from './domain/bookingFlow';
import {
  CORRECTION_KINDS, CORRECTION_LABEL, CorrectionKind, CorrectionRefused, DEFAULT_APPROVAL_ABOVE, Receipt, istDay, ledgerCash, planCorrection,
} from './domain/paymentCorrection';
import { derivedPaymentFields, txnsRef } from './bookingPayments';
import { recomputeWallet } from './ledger';
import { notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { requestIdOf, requireAdmin, requireAction, text } from './shared';
import type { AdminAccess } from './permissions';
import type { PartnerType } from './domain/finance';

const correctionRef = (id: string) => db.doc(`payment_corrections/${id}`);
export const financePeriodsRef = () => db.doc('settings/finance_periods');
const ledgerRef = (id: string) => db.doc(`wallet_ledger/${id}`);
const docId = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw new HttpsError('invalid-argument', `Invalid ${what}.`);
  return v;
};
const millis = (v: unknown): number | null => {
  const t = v as { toMillis?: () => number } | null | undefined;
  return typeof t?.toMillis === 'function' ? t.toMillis() : null;
};
const receiptOf = (id: string, d: DocumentData): Receipt => ({
  id, amount: typeof d.amount === 'number' ? d.amount : 0, method: String(d.method ?? ''), status: d.status, collectorType: d.collectorType,
  collectorId: d.collectorId, paymentDate: millis(d.paymentDate), correctionId: d.correctionPending === true ? text(d.correctionId, 128) || undefined : undefined,
});
const asTxn = (d: DocumentData): PaymentTxn => ({
  amount: typeof d.amount === 'number' ? d.amount : 0, method: String(d.method ?? ''), kind: d.kind, collectorType: d.collectorType, status: d.status,
  paymentDate: millis(d.paymentDate),
});

async function financeStaff(auth: Parameters<typeof requireAdmin>[0], action: 'create' | 'approve'): Promise<AdminAccess> {
  const admin = await requireAdmin(auth);
  if (!admin.isSuper && !admin.permissions.includes('finance')) throw new HttpsError('permission-denied', 'Payment corrections need finance access.');
  requireAction(admin, 'Accounts', action);
  return admin;
}
const mayApprove = (a: AdminAccess) => a.isSuper || (a.permissions.includes('finance') && (() => { try { requireAction(a, 'Accounts', 'approve'); return true; } catch { return false; } })());

interface Loaded {
  b: DocumentData;
  receipts: FirebaseFirestore.QueryDocumentSnapshot[];
  cashEntry: DocumentData | null;
  corrections: DocumentData[];
  lockedThrough: string;
  approvalAbove: number;
}

async function load(tx: Transaction, bookingId: string): Promise<Loaded> {
  const [snap, all, cashE, corr, periods, trip] = await Promise.all([
    tx.get(db.doc(`bookings/${bookingId}`)), tx.get(txnsRef(bookingId)), tx.get(ledgerRef(`cash_${bookingId}`)),
    tx.get(db.collection('wallet_ledger').where('bookingId', '==', bookingId).where('type', '==', 'cash_correction')),
    tx.get(financePeriodsRef()), tx.get(db.doc('settings/trip_payments')),
  ]);
  if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
  const limit = trip.data()?.correctionApprovalAbove;
  return {
    b: snap.data()!, receipts: all.docs, cashEntry: cashE.exists ? cashE.data()! : null, corrections: corr.docs.map((d) => d.data()),
    lockedThrough: /^\d{4}-\d{2}-\d{2}$/.test(String(periods.data()?.lockedThrough ?? '')) ? String(periods.data()!.lockedThrough) : '',
    approvalAbove: typeof limit === 'number' && Number.isFinite(limit) && limit >= 0 ? limit : DEFAULT_APPROVAL_ABOVE,
  };
}

function plan(l: Loaded, c: DocumentData, nowMs: number) {
  const target = l.receipts.find((d) => d.id === c.paymentId);
  if (!target) throw new HttpsError('not-found', 'Receipt not found.');
  const receipts = l.receipts.map((d) => receiptOf(d.id, d.data()));
  const original = receiptOf(target.id, target.data());
  // The receipt's own hold for this very correction is not a second correction.
  if (original.correctionId === c.id) original.correctionId = undefined;
  const before = summarizePayments(amountDueFor(l.b), l.receipts.map((d) => asTxn(d.data())), l.b.refund ?? null);
  try {
    return {
      target, original, plan: planCorrection({
        kind: c.kind, original, receipts, newAmount: c.next?.amount, newMethod: c.next?.method, newReference: c.next?.reference,
        newPaymentDate: c.next?.paymentDateMs ?? null, duplicateOfId: c.duplicateOfId, balanceDueBefore: before.balanceDue,
        lockedThrough: l.lockedThrough, approvalAbove: l.approvalAbove, ledgerHoldsCash: !!l.cashEntry && l.cashEntry.status !== 'cancelled', nowMs,
      }),
    };
  } catch (e) {
    if (e instanceof CorrectionRefused) throw new HttpsError('failed-precondition', e.message);
    throw e;
  }
}

/** Writes every effect of an approved correction inside the caller's transaction. Returns the wallet to recompute. */
function apply(tx: Transaction, bookingId: string, l: Loaded, c: DocumentData & { id: string }, p: ReturnType<typeof plan>, by: AdminAccess, pushes: { id: string; input: NotifyInput }[]) {
  const stamp = FieldValue.serverTimestamp();
  const bookingRef = db.doc(`bookings/${bookingId}`);
  const code = text(l.b.bookingId) || bookingId;
  const o = p.target.data();
  const rows: DocumentData[] = l.receipts.map((d) => d.data());
  const effects: Record<string, unknown> = {};

  if (p.plan.flagOnly) {
    tx.update(p.target.ref, { disputeId: c.id, disputedAt: stamp, correctionPending: FieldValue.delete() });
    tx.update(bookingRef, { paymentDispute: { open: true, correctionId: c.id, paymentId: p.target.id, openedAt: Timestamp.now(), openedBy: by.uid }, updatedAt: stamp });
    effects.flagged = p.target.id;
  } else {
    tx.update(p.target.ref, { status: 'Reversed', correctionId: c.id, correctionPending: FieldValue.delete(), reversedAt: stamp, reversedBy: by.uid, reverseReason: text(c.reason, 300) });
    tx.set(db.doc(`payments/${bookingId}_${p.target.id}`), { status: 'Reversed', correctionId: c.id, reversedBy: by.uid, reverseReason: text(c.reason, 300) }, { merge: true });
    rows[l.receipts.findIndex((d) => d.id === p.target.id)] = { ...o, status: 'Reversed' };
    effects.reversed = p.target.id;
    if (p.plan.add) {
      const a = p.plan.add;
      const company = a.collector === 'company';
      const newId = `${c.id}_new`;
      const txn = {
        id: newId, bookingId, bookingCode: code, amount: a.amount, method: a.method, kind: 'final', status: 'Success',
        collectorType: company ? 'admin' : o.collectorType, collectorId: company ? by.uid : o.collectorId, collectorName: company ? 'NESAM office' : text(o.collectorName),
        paymentDate: Timestamp.fromMillis(a.paymentDateMs), reference: a.reference, notes: `Correction of receipt ${p.target.id}: ${CORRECTION_LABEL[c.kind as CorrectionKind]}.`,
        enteredBy: by.uid, enteredByRole: 'admin', enteredByName: by.name, correctionId: c.id, correctsPaymentId: p.target.id, createdAt: stamp,
      };
      tx.create(txnsRef(bookingId).doc(newId), txn);
      tx.set(db.doc(`payments/${bookingId}_${newId}`), {
        id: `${bookingId}_${newId}`, bookingId: code, bookingDocumentId: bookingId, customerId: l.b.customerId ?? '', customer: l.b.customer ?? '',
        amount: a.amount, method: a.method, status: 'Success', gateway: company ? 'Received by NESAM' : `Collected by ${o.collectorType}`, reference: a.reference,
        date: new Date(a.paymentDateMs).toISOString(), verifiedBy: by.uid, collectorType: txn.collectorType, collectorId: txn.collectorId, collectorName: txn.collectorName,
        kind: 'final', correctionId: c.id, createdAt: stamp,
      });
      rows.push(txn);
      effects.added = newId;
    }
    const { summary, fields } = derivedPaymentFields(l.b, rows);
    const bookingPatch: Record<string, unknown> = { ...fields, updatedAt: stamp };
    if (p.target.id === 'trip_end_cash' && l.b.cashAutoRecorded) Object.assign(bookingPatch, { 'cashAutoRecorded.reversed': true, 'cashAutoRecorded.correctionId': c.id });
    if (l.b.paymentDispute?.open && l.b.paymentDispute?.paymentId === p.target.id) bookingPatch.paymentDispute = { ...l.b.paymentDispute, open: false, closedBy: c.id, closedAt: Timestamp.now() };
    tx.update(bookingRef, bookingPatch);
    effects.summary = { totalPaid: summary.totalPaid, balanceDue: summary.balanceDue, status: summary.status, partnerCashHeld: summary.partnerCashHeld };

    // The partner's ledger already holds this trip's cash: move it by the difference, as a new entry.
    if (l.cashEntry && l.cashEntry.status !== 'cancelled') {
      const delta = Math.round((summary.partnerCashHeld - ledgerCash(l.cashEntry, l.corrections)) * 100) / 100;
      if (Math.abs(delta) >= 0.01) {
        const e = l.cashEntry;
        tx.create(ledgerRef(`cashcorr_${c.id}`), {
          schema: 2, actorType: e.actorType, actorId: e.actorId, walletId: e.walletId, ...(e.vendorId ? { vendorId: e.vendorId } : {}), ...(e.driverId ? { driverId: e.driverId } : {}),
          bookingId, bookingCode: code, payoutRequestId: '', type: 'cash_correction', direction: delta > 0 ? 'debit' : 'credit',
          netAmount: Math.abs(delta), grossAmount: Math.abs(delta), commissionAmount: 0, status: delta > 0 ? 'completed' : 'available',
          source: 'payment_correction', correctionId: c.id, correctsEntryId: `cash_${bookingId}`, createdAt: stamp, finalizedAt: stamp,
        });
        effects.ledger = { entryId: `cashcorr_${c.id}`, direction: delta > 0 ? 'debit' : 'credit', amount: Math.abs(delta), walletId: e.walletId };
        const n: NotifyInput = {
          recipientType: e.actorType === 'vendor' ? 'vendor' : 'driver', recipientId: String(e.actorId), category: 'payments', severity: 'info', sound: 'general', push: true,
          title: 'Cash record corrected',
          message: delta < 0
            ? `${code}: NESAM corrected the cash recorded for this trip. ${inr(Math.abs(delta))} is added back to your wallet.`
            : `${code}: NESAM corrected the cash recorded for this trip. ${inr(delta)} more cash is now recorded with you.`,
          bookingId, bookingCode: code, cta: { label: 'Open wallet', page: 'wallet' },
        };
        pushes.push({ id: notifyInTx(tx, n), input: n });
      }
    }
  }
  tx.create(bookingRef.collection('events').doc(), { type: 'payment_corrected', actorId: by.uid, actorRole: 'admin', correctionId: c.id, kind: c.kind, paymentId: p.target.id, at: stamp });
  auditInTx(tx, {
    action: 'payment_correction_applied', entity: 'payment', entityId: p.target.id, performedBy: by.uid, performedByName: by.name, role: 'admin', bookingId, reason: text(c.reason, 300),
    previous: { amount: o.amount, method: o.method, collectorType: o.collectorType, status: o.status ?? 'Success' },
    next: { correctionId: c.id, kind: c.kind, ...effects },
  });
  const wallet = (effects.ledger as { walletId?: string } | undefined)?.walletId;
  return { effects, wallet: wallet && l.cashEntry ? { type: l.cashEntry.actorType as PartnerType, id: String(l.cashEntry.actorId) } : null };
}

export const requestPaymentCorrection = onCall(async (request) => {
  const admin = await financeStaff(request.auth, 'create');
  const input = (request.data ?? {}) as Record<string, unknown>;
  const id = requestIdOf(input.requestId);
  const bookingId = docId(input.bookingId, 'booking');
  const paymentId = docId(input.paymentId, 'receipt');
  const kind = String(input.kind ?? '') as CorrectionKind;
  if (!(CORRECTION_KINDS as readonly string[]).includes(kind)) throw new HttpsError('invalid-argument', 'Choose what went wrong.');
  const reason = text(input.reason, 300);
  if (reason.length < 10) throw new HttpsError('invalid-argument', 'Give a reason of at least 10 characters.');
  const amount = input.amount === undefined || input.amount === null || input.amount === '' ? undefined : Number(input.amount);
  if (amount !== undefined && (!Number.isFinite(amount) || amount <= 0 || amount > 10000000 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6)) throw new HttpsError('invalid-argument', 'Enter a valid amount.');
  const dateIn = typeof input.paymentDate === 'string' || typeof input.paymentDate === 'number' ? new Date(input.paymentDate).getTime() : null;
  if (dateIn !== null && !Number.isFinite(dateIn)) throw new HttpsError('invalid-argument', 'Enter a valid payment date.');
  const next = {
    ...(amount !== undefined ? { amount } : {}), ...(text(input.method, 30) ? { method: text(input.method, 30) } : {}),
    ...(text(input.reference, 120) ? { reference: text(input.reference, 120) } : {}), ...(dateIn !== null ? { paymentDateMs: dateIn } : {}),
  };
  const duplicateOfId = input.duplicateOfId ? docId(input.duplicateOfId, 'receipt') : undefined;
  const pushes: { id: string; input: NotifyInput }[] = [];
  let wallet: { type: PartnerType; id: string } | null = null;

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    wallet = null;
    const existing = await tx.get(correctionRef(id));
    if (existing.exists) {
      const e = existing.data()!;
      if (e.requestedBy !== admin.uid || e.paymentId !== paymentId) throw new HttpsError('permission-denied', 'Request already used.');
      return { id, status: String(e.status), duplicate: true, risk: e.risk ?? null };
    }
    const l = await load(tx, bookingId);
    const c = { id, bookingId, paymentId, kind, reason, next, ...(duplicateOfId ? { duplicateOfId } : {}) };
    const p = plan(l, c, Date.now());
    const now = Date.now();
    const auto = !p.plan.risk.highRisk && mayApprove(admin);
    const record: Record<string, unknown> = {
      id, bookingId, bookingCode: text(l.b.bookingId) || bookingId, paymentId, kind, kindLabel: CORRECTION_LABEL[kind], reason,
      original: { amount: p.original.amount, method: p.original.method, collectorType: p.original.collectorType ?? '', collectorId: p.original.collectorId ?? '', paymentDateMs: p.original.paymentDate ?? null },
      next: p.plan.add ? { amount: p.plan.add.amount, method: p.plan.add.method, reference: p.plan.add.reference, paymentDateMs: p.plan.add.paymentDateMs, collector: p.plan.add.collector } : null,
      ...(duplicateOfId ? { duplicateOfId } : {}),
      risk: p.plan.risk, needsSecondPerson: p.plan.risk.highRisk,
      status: auto ? 'Applied' : 'Requested', requestedBy: admin.uid, requestedByName: admin.name, requestedAt: FieldValue.serverTimestamp(),
      postingDay: istDay(now), lockedThrough: l.lockedThrough,
    };
    if (auto) {
      const r = apply(tx, bookingId, l, { ...c, id }, p, admin, pushes);
      wallet = r.wallet;
      Object.assign(record, { decidedBy: admin.uid, decidedByName: admin.name, decidedAt: FieldValue.serverTimestamp(), effects: r.effects, selfApplied: true });
    } else {
      // Holds the receipt: no second correction (or a void) of it while this one waits.
      tx.update(p.target.ref, { correctionId: id, correctionPending: true });
      const n: NotifyInput = {
        recipientType: 'admin', recipientId: 'admin', category: 'payments', severity: 'warning', sound: 'general', push: true,
        title: 'Payment correction waiting for approval',
        message: `${record.bookingCode}: ${CORRECTION_LABEL[kind]} on ${inr(p.original.amount)} asked by ${admin.name}. ${p.plan.risk.highRisk ? `Needs a second person (${p.plan.risk.reasons.join('; ')}).` : ''}`.trim(),
        bookingId, bookingCode: String(record.bookingCode), cta: { label: 'Review', page: 'booking-detail', bookingId },
      };
      pushes.push({ id: notifyInTx(tx, n), input: n });
      auditInTx(tx, {
        action: 'payment_correction_requested', entity: 'payment', entityId: paymentId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId, reason,
        previous: record.original as Record<string, unknown>, next: { correctionId: id, kind, next: record.next, risk: p.plan.risk },
      });
    }
    tx.create(correctionRef(id), record);
    return { id, status: String(record.status), duplicate: false, risk: p.plan.risk };
  });
  await pushAfterCommit(pushes);
  if (wallet) await recomputeWallet((wallet as { type: PartnerType }).type, (wallet as { id: string }).id).catch((e) => console.warn('[corrections] wallet recompute', e));
  return out;
});

export const decidePaymentCorrection = onCall(async (request) => {
  const admin = await financeStaff(request.auth, 'approve');
  const id = docId(request.data?.correctionId, 'correction');
  const decision = request.data?.decision === 'approve' ? 'approve' : request.data?.decision === 'reject' ? 'reject' : null;
  if (!decision) throw new HttpsError('invalid-argument', 'Approve or reject.');
  const note = text(request.data?.note, 300);
  if (decision === 'reject' && note.length < 5) throw new HttpsError('invalid-argument', 'Say why it is rejected.');
  const pushes: { id: string; input: NotifyInput }[] = [];
  let wallet: { type: PartnerType; id: string } | null = null;

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    wallet = null;
    const cs = await tx.get(correctionRef(id));
    if (!cs.exists) throw new HttpsError('not-found', 'Correction not found.');
    const c = { ...cs.data()!, id } as DocumentData & { id: string };
    if (c.status !== 'Requested') throw new HttpsError('failed-precondition', `This correction is already ${String(c.status).toLowerCase()}.`);
    const l = await load(tx, String(c.bookingId));
    const target = l.receipts.find((d) => d.id === c.paymentId);
    if (decision === 'reject') {
      if (target && target.data().correctionId === id && target.data().correctionPending === true) tx.update(target.ref, { correctionId: FieldValue.delete(), correctionPending: FieldValue.delete() });
      tx.update(cs.ref, { status: 'Rejected', decidedBy: admin.uid, decidedByName: admin.name, decidedAt: FieldValue.serverTimestamp(), decisionNote: note });
      auditInTx(tx, { action: 'payment_correction_rejected', entity: 'payment', entityId: String(c.paymentId), performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId: String(c.bookingId), reason: note, next: { correctionId: id } });
      return { id, status: 'Rejected' };
    }
    // Maker-checker: whoever asked never approves their own high-risk correction, the Master included.
    if (c.needsSecondPerson && c.requestedBy === admin.uid) throw new HttpsError('permission-denied', 'A second person must approve this correction: you asked for it.');
    // Re-planned on today's records: anything that changed since it was asked is checked again.
    const p = plan(l, c, Date.now());
    if (p.plan.risk.highRisk && c.requestedBy === admin.uid) throw new HttpsError('permission-denied', 'A second person must approve this correction: you asked for it.');
    const r = apply(tx, String(c.bookingId), l, c, p, admin, pushes);
    wallet = r.wallet;
    tx.update(cs.ref, {
      status: 'Applied', decidedBy: admin.uid, decidedByName: admin.name, decidedAt: FieldValue.serverTimestamp(), decisionNote: note, effects: r.effects, risk: p.plan.risk,
    });
    return { id, status: 'Applied' };
  });
  await pushAfterCommit(pushes);
  if (wallet) await recomputeWallet((wallet as { type: PartnerType }).type, (wallet as { id: string }).id).catch((e) => console.warn('[corrections] wallet recompute', e));
  return out;
});

/** The Master closes the books through a day (India date). Corrections after it post in the open period and need a second person. */
export const setFinancePeriodLock = onCall(async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper) throw new HttpsError('permission-denied', 'Only the Master account closes the books.');
  const day = text(request.data?.lockedThrough, 10);
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new HttpsError('invalid-argument', 'Use a date like 2026-11-30, or leave it empty to open the books.');
  if (day && day >= istDay(Date.now())) throw new HttpsError('invalid-argument', 'The books can be closed only through a day that has passed.');
  const reason = text(request.data?.reason, 300);
  if (reason.length < 5) throw new HttpsError('invalid-argument', 'Give a reason.');
  await db.runTransaction(async (tx) => {
    const before = String((await tx.get(financePeriodsRef())).data()?.lockedThrough ?? '');
    tx.set(financePeriodsRef(), { lockedThrough: day, updatedBy: admin.uid, updatedByName: admin.name, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    auditInTx(tx, { action: 'finance_period_lock_changed', entity: 'settings', entityId: 'finance_periods', performedBy: admin.uid, performedByName: admin.name, role: 'admin', reason, previous: { lockedThrough: before }, next: { lockedThrough: day } });
  });
  return { lockedThrough: day };
});
