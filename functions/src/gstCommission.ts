// Fares → GST & tax: saving the GST controls, partners' GST details, and the monthly commission tax invoices.
// business_config/gst_controls is readable by staff; partner_gst and commission_invoices are server-only (the default
// deny rule), so every read and write goes through here.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp, type DocumentData } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { requireAction, requireAdmin, requirePermission, requireSuperAdmin, text } from './shared';
import { gstSplit, gstState } from './domain/gst';
import { gstinProblem, normalizeGstin } from './domain/gstin';
import { companyProblems, documentId, istIsoDate, splitInclusive, stateName } from './domain/gstInvoice';
import { GST_CONTROLS_DOC, autoMonth, autoSince, commissionByPartner, gstControlsOf, gstControlsProblems, partnerPlaceOfSupply } from './domain/gstControls';
import { loadContext, nextNumber } from './gstDocuments';

export const PARTNER_GST = 'partner_gst';
export const COMMISSION_INVOICES = 'commission_invoices';
/** One record per month of the last making run: what was held and why. Server-only, like the invoices. */
export const COMMISSION_RUNS = 'commission_invoice_runs';
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const bad = (m: string) => new HttpsError('invalid-argument', m);
const refuse = (m: string) => new HttpsError('failed-precondition', m);
const stamp = () => FieldValue.serverTimestamp();
const reasonOf = (v: unknown) => { const r = text(v, 300); if (r.length < 5) throw bad('Give the reason (at least 5 characters).'); return r; };
const monthOf = (v: unknown) => { if (typeof v !== 'string' || !MONTH.test(v)) throw bad('Choose a month.'); return v; };

async function reader(auth: Parameters<typeof requireAdmin>[0]) {
  const admin = await requireAdmin(auth);
  if (!admin.permissions.includes('pricing') && !admin.permissions.includes('finance')) throw new HttpsError('permission-denied', 'Your role does not include pricing or finance access.');
  return admin;
}
async function financeStaff(auth: Parameters<typeof requirePermission>[0], action: 'create' | 'approve') {
  const admin = await requirePermission(auth, 'finance');
  requireAction(admin, 'Invoices', action);
  return admin;
}

/** Master account only: these decide what tax the company declares. */
export const saveGstControls = onCall(async (request) => {
  const admin = await requireSuperAdmin(request.auth);
  const input = (request.data ?? {}) as Record<string, any>;
  const reason = reasonOf(input.reason);
  const problems = gstControlsProblems(input);
  if (problems.length) throw bad(problems.join(' '));
  const next = gstControlsOf(input);
  const ref = db.doc(GST_CONTROLS_DOC);
  await db.runTransaction(async (tx) => {
    const previous = gstControlsOf((await tx.get(ref)).data());
    next.commission.since = autoSince(previous, next, istIsoDate(Date.now()).slice(0, 7));
    tx.set(ref, { ...next, updatedBy: admin.uid, updatedByName: admin.name, updatedAt: stamp() });
    tx.create(db.collection('gst_config_history').doc(), { kind: 'controls', previous, next, reason, byUid: admin.uid, byName: admin.name, at: stamp() });
    auditInTx(tx, { action: 'gst_controls_saved', entity: 'business_config', entityId: 'gst_controls', performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: { ...previous }, next: { ...next }, reason });
  });
  return next;
});

/** The state and GSTIN the office saved for one partner. An empty GSTIN means "unregistered", confirmed by the office. */
export const savePartnerGst = onCall(async (request) => {
  const admin = await financeStaff(request.auth, 'create');
  const input = (request.data ?? {}) as Record<string, unknown>;
  const type = input.type === 'vendor' ? 'vendor' : input.type === 'driver' ? 'driver' : '';
  const id = typeof input.id === 'string' && ID.test(input.id) ? input.id : '';
  if (!type || !id) throw bad('Choose a partner.');
  const gstin = normalizeGstin(input.gstin);
  if (gstin) { const problem = gstinProblem(gstin); if (problem) throw bad(problem); }
  const state = gstin ? '' : gstState(input.state);
  if (!gstin && input.state && !state) throw bad('Choose a valid state.');
  if (!(await db.doc(`${type === 'vendor' ? 'vendors' : 'drivers'}/${id}`).get()).exists) throw new HttpsError('not-found', 'That partner no longer exists.');
  const ref = db.doc(`${PARTNER_GST}/${type}_${id}`);
  await db.runTransaction(async (tx) => {
    const previous = (await tx.get(ref)).data() ?? {};
    tx.set(ref, { type, partnerId: id, gstin, state, updatedBy: admin.uid, updatedByName: admin.name, updatedAt: stamp() });
    auditInTx(tx, { action: 'partner_gst_saved', entity: type, entityId: id, performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: { gstin: previous.gstin ?? '', state: previous.state ?? '' }, next: { gstin, state } });
  });
  // A partner who was held is tried again at the next periodic run instead of tomorrow.
  const lastMonth = db.collection(COMMISSION_RUNS).orderBy('month', 'desc').limit(1);
  await Promise.all((await lastMonth.get()).docs.map((d) => d.ref.update({ day: '' })));
  return { gstin, state };
});

const monthRange = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const ist = 330 * 60000;
  return { from: Timestamp.fromMillis(Date.UTC(y, m - 1, 1) - ist), to: Timestamp.fromMillis(Date.UTC(y, m, 1) - ist) };
};

/**
 * One tax invoice per partner for a finished month, from the commission recorded in the ledger. Safe to repeat: a partner
 * who already has a live invoice for the month is skipped. A partner whose place of supply cannot be proved is listed.
 * An automatic run also leaves alone a partner whose invoice the office voided: only the button makes it again.
 */
async function makeCommissionInvoices(month: string, admin: { uid: string; name: string }, options: { automatic: boolean; budgetMs: number }) {
  const [ctx, controlsSnap, ownSnap] = await Promise.all([loadContext(), db.doc(GST_CONTROLS_DOC).get(), db.doc('settings/own_fleet').get()]);
  const controls = gstControlsOf(controlsSnap.data());
  if (!controls.commission.on) throw refuse('Switch on commission GST in Fares → GST & tax first.');
  const missing = companyProblems(ctx.company);
  if (missing.length) throw refuse(`Add ${missing.join(', ')} in Settings → Company.`);
  const supplierState = ctx.company.gstin.slice(0, 2);
  const { from, to } = monthRange(month);
  // A range on one field needs no composite index; the type is filtered here.
  const ledger = await db.collection('wallet_ledger').where('createdAt', '>=', from).where('createdAt', '<', to).get();
  const partners = commissionByPartner(ledger.docs.map((d) => d.data()), String(ownSnap.data()?.vendorId ?? ''));
  const started = Date.now();
  const report = { partners: partners.length, issued: 0, skipped: 0, held: [] as { type: string; id: string; name: string; reason: string }[], done: true };
  const existing = new Set((await db.collection(COMMISSION_INVOICES).where('month', '==', month).get()).docs.map((d) => d.data()).filter((i) => options.automatic || i.invoiceStatus !== 'Cancelled').map((i) => i.walletId as string));
  for (const p of partners) {
    if (existing.has(p.walletId)) { report.skipped++; continue; }
    // The caller runs it again for the rest: finished partners are skipped.
    if (Date.now() - started > options.budgetMs) { report.done = false; break; }
    const [profileSnap, savedSnap] = await Promise.all([db.doc(`${p.type === 'vendor' ? 'vendors' : 'drivers'}/${p.id}`).get(), db.doc(`${PARTNER_GST}/${p.walletId}`).get()]);
    const profile: DocumentData = profileSnap.data() ?? {};
    const name = text(p.type === 'vendor' ? profile.companyName || profile.contactPerson : profile.name, 200) || 'Partner';
    const address = [profile.address, profile.city, profile.pincode].map((v) => text(v, 300)).filter(Boolean).join(', ');
    const found = partnerPlaceOfSupply({ saved: savedSnap.data(), profileGstin: text(profile.gstin, 20), address, supplierState });
    if (!found.ok) { report.held.push({ type: p.type, id: p.id, name, reason: found.reason }); continue; }
    const split = gstSplit(supplierState, found.place);
    const money = splitInclusive(p.amount, controls.commission.rate, split);
    const created = await db.runTransaction(async (tx) => {
      const same = await tx.get(db.collection(COMMISSION_INVOICES).where('month', '==', month).where('walletId', '==', p.walletId));
      if (same.docs.some((d) => d.data().invoiceStatus !== 'Cancelled')) return false;
      const today = istIsoDate(Date.now());
      const n = await nextNumber(tx, 'commission', today, 'NE');
      const id = documentId(n.number);
      tx.create(db.doc(`${COMMISSION_INVOICES}/${id}`), {
        id, invoiceNumber: n.number, month, invoiceDate: today, invoiceMonth: today.slice(0, 7), invoiceStatus: 'Issued', documentType: 'Tax invoice',
        walletId: p.walletId, partnerType: p.type, partnerId: p.id,
        partnerSnapshot: { name, phone: text(profile.phone, 20), address, gstin: found.gstin },
        companySnapshot: { ...ctx.company, sacCode: controls.commission.sac }, sac: controls.commission.sac,
        placeOfSupply: stateName(found.place), placeOfSupplyCode: found.place, placeBasis: found.basis, taxSplit: split,
        ...money, trips: p.trips, reference: controls.reference, autoGenerated: options.automatic, createdBy: admin.uid, createdByName: admin.name, createdAt: stamp(),
      });
      n.save();
      auditInTx(tx, { action: 'commission_invoice_issued', entity: 'invoice', entityId: id, performedBy: admin.uid, performedByName: admin.name, role: 'admin', next: { invoiceNumber: n.number, month, grandTotal: money.grandTotal, taxSplit: split, partner: p.walletId } });
      return true;
    });
    if (created) report.issued++; else report.skipped++;
  }
  await db.doc(`${COMMISSION_RUNS}/${month}`).set({ month, day: istIsoDate(Date.now()), done: report.done, held: report.held, issued: report.issued, automatic: options.automatic, at: stamp() });
  return report;
}

export const generateCommissionInvoices = onCall({ timeoutSeconds: 60 }, async (request) => {
  const admin = await financeStaff(request.auth, 'create');
  const month = monthOf(request.data?.month);
  if (month >= istIsoDate(Date.now()).slice(0, 7)) throw refuse('Commission invoices are made after the month has ended.');
  return makeCommissionInvoices(month, admin, { automatic: false, budgetMs: 40000 });
});

/**
 * Periodic job: after a month ends, makes its commission invoices without anyone pressing a button. Once everyone has
 * theirs it does nothing more; partners still held are tried once a day.
 */
export async function sweepCommissionInvoices(now = Date.now()): Promise<{ month: string; issued: number; held: number }> {
  const today = istIsoDate(now);
  const month = autoMonth(gstControlsOf((await db.doc(GST_CONTROLS_DOC).get()).data()), today);
  const nothing = { month, issued: 0, held: 0 };
  if (!month) return nothing;
  const last = (await db.doc(`${COMMISSION_RUNS}/${month}`).get()).data();
  if (last?.done && (!last.held?.length || last.day === today)) return nothing;
  // A short budget: this shares one periodic run with every other job, and continues at the next one.
  const report = await makeCommissionInvoices(month, { uid: 'system', name: 'Automatic' }, { automatic: true, budgetMs: 15000 });
  return { month, issued: report.issued, held: report.held.length };
}

/**
 * The commission invoices of up to 12 months, and the partner GST details saved so far. `by: 'issued'` picks by the month the
 * invoice was dated (the GST return it belongs to); otherwise by the month the commission was earned.
 */
export const listCommissionInvoices = onCall(async (request) => {
  await reader(request.auth);
  const months: unknown = request.data?.months;
  if (!Array.isArray(months) || !months.length || months.length > 12) throw bad('Choose up to 12 months.');
  const wanted = months.map(monthOf);
  const [invoices, partners, runs] = await Promise.all([
    db.collection(COMMISSION_INVOICES).where(request.data?.by === 'issued' ? 'invoiceMonth' : 'month', 'in', wanted).get(),
    db.collection(PARTNER_GST).get(),
    db.collection(COMMISSION_RUNS).where('month', 'in', wanted).get(),
  ]);
  return {
    held: runs.docs.flatMap((d) => d.data().held ?? []),
    invoices: invoices.docs.map((d) => { const { createdAt: _c, voidedAt: _v, ...rest } = d.data(); return rest; })
      .sort((a, b) => String(a.invoiceNumber).localeCompare(String(b.invoiceNumber))),
    partners: partners.docs.map((d) => ({ type: d.data().type, partnerId: d.data().partnerId, gstin: d.data().gstin ?? '', state: d.data().state ?? '' })),
  };
});

/** Voids a commission invoice. It is kept and its number is never used again; the month can then be generated again. */
export const voidCommissionInvoice = onCall(async (request) => {
  const admin = await financeStaff(request.auth, 'approve');
  const id = typeof request.data?.id === 'string' && ID.test(request.data.id) ? request.data.id as string : '';
  if (!id) throw bad('Invalid invoice.');
  const reason = reasonOf(request.data?.reason);
  const ref = db.doc(`${COMMISSION_INVOICES}/${id}`);
  await db.runTransaction(async (tx) => {
    const inv = (await tx.get(ref)).data();
    if (!inv) throw new HttpsError('not-found', 'This invoice no longer exists.');
    if (inv.invoiceStatus === 'Cancelled') throw refuse('This invoice is already void.');
    tx.update(ref, { invoiceStatus: 'Cancelled', voidReason: reason, voidedBy: admin.uid, voidedByName: admin.name, voidedAt: stamp() });
    auditInTx(tx, { action: 'commission_invoice_voided', entity: 'invoice', entityId: id, performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: { invoiceNumber: inv.invoiceNumber, grandTotal: inv.grandTotal }, next: { invoiceStatus: 'Cancelled' }, reason });
  });
  return { id };
});
