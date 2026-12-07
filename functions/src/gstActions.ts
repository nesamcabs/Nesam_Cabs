// Every change to a GST record is made here, never by a browser: issuing an invoice by hand, voiding, credit notes,
// verifying a GSTIN, the further GST registrations, and the configuration health report. firestore.rules denies clients
// any write to invoices and to the invoice number counter.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, type DocumentData } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { derivedPaymentFields, txnsRef } from './bookingPayments';
import { requireAction, requireAdmin, requirePermission, requireSuperAdmin, text } from './shared';
import { SUPPORTED_BRANDS } from './brandContext';
import { gstState } from './domain/gst';
import { gstinProblem, gstinState, normalizeGstin, recordGstin } from './domain/gstin';
import { PRIMARY_REGISTRATION, supplierById, type GstRegistration } from './domain/gstSupplier';
import { buildInvoiceLines, companyProblems, istIsoDate, parseAmount, round2, splitInclusive } from './domain/gstInvoice';
import { GST_REGISTRATIONS_DOC, loadSupplierProfile } from './fareGstContext';
import { contextFor, customerSnapshot, ecoFields, isTaxInvoice, live, loadContext, nextNumber, paymentFields, recipientOf, syncGstSafely, taxFields, taxFor, tripSnapshot } from './gstDocuments';
import { TARIFF_DOC } from './quote';
import { parseTariffConfig, istDate } from './domain/tariff';
import { resolveGstRule } from './domain/gstConfig';

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const bad = (m: string) => new HttpsError('invalid-argument', m);
const refuse = (m: string) => new HttpsError('failed-precondition', m);
const docId = (v: unknown, label: string) => { if (typeof v !== 'string' || !ID.test(v)) throw bad(`Invalid ${label}.`); return v; };
const reasonOf = (v: unknown) => { const r = text(v, 300); if (r.length < 5) throw bad('Give the reason (at least 5 characters).'); return r; };
const stamp = () => FieldValue.serverTimestamp();

async function financeStaff(auth: Parameters<typeof requirePermission>[0], action: 'create' | 'approve') {
  const admin = await requirePermission(auth, 'finance');
  requireAction(admin, 'Invoices', action);
  return admin;
}

/**
 * Issues a bill by hand for a booking. Every amount comes from the booking's saved fare; nothing is re-priced with today's
 * settings. Staff may supply billing details, confirm a customer GSTIN, and confirm the place of supply only where the
 * booking saved none (recorded with the reason).
 */
export const issueGstInvoice = onCall(async (request) => {
  const admin = await financeStaff(request.auth, 'create');
  const input = request.data ?? {};
  const bookingId = docId(input.bookingId, 'booking');
  const proForma = input.documentType === 'Pro forma';
  if (!proForma && input.documentType !== undefined && !['Tax invoice', 'Bill of supply'].includes(input.documentType)) throw bad('Choose Tax invoice or Pro forma.');
  const b = (await db.doc(`bookings/${bookingId}`).get()).data();
  if (!b) throw new HttpsError('not-found', 'This booking no longer exists.');
  if (!proForma && b.status !== 'Completed') throw refuse('Only completed trips can be invoiced.');
  if (['Cancelled', 'Rejected'].includes(b.status)) throw refuse('This booking is cancelled.');
  if (!(parseAmount(b.fare) > 0)) throw refuse('The booking has no fare.');
  if (typeof b.fareBreakdown?.gst !== 'number' || typeof b.fareBreakdown?.gstRate !== 'number') {
    throw refuse('This booking has no saved GST amount, so no bill can be built from it. Confirm the fare with an office fare override first (it records the GST), or issue it with the accountant.');
  }
  const supplied = contextFor(await loadContext(), b);
  if (!supplied.ok) throw refuse(supplied.reason);
  const ctx = supplied.ctx;
  const missing = companyProblems(ctx.company);
  if (missing.length) throw refuse(`Add ${missing.join(', ')} in Settings → Company before issuing invoices.`);

  const recipient = await recipientOf(b);
  const billing = (input.billing ?? {}) as Record<string, unknown>;
  const entered = normalizeGstin(billing.gstin);
  let gstinConfirmed = false;
  if (entered && entered !== recipient.gstin) {
    const problem = gstinProblem(entered);
    if (problem) throw bad(problem);
    if (input.gstinConfirmed !== true) throw refuse('Confirm that you verified this customer GSTIN before billing with it.');
    Object.assign(recipient, { gstin: entered, state: gstinState(entered), gstinPending: undefined });
    gstinConfirmed = true;
  } else if (recipient.gstinPending) {
    if (input.billWithoutGstin !== true) throw refuse(`The customer GSTIN ${recipient.gstinPending} is not verified. Verify it, or choose to bill without it.`);
    delete recipient.gstinPending;
  }
  recipient.name = text(billing.name, 200) || recipient.name;
  recipient.address = text(billing.address, 400) || recipient.address;
  recipient.email = text(billing.email, 200) || recipient.email;

  const confirmed = input.confirmedPlaceOfSupply ? gstState(input.confirmedPlaceOfSupply) : '';
  if (input.confirmedPlaceOfSupply && !confirmed) throw bad('Choose a valid place of supply.');
  const confirmationReason = confirmed ? reasonOf(input.confirmationReason) : '';
  const found = await taxFor(ctx, b, recipient, confirmed || undefined);
  if (!found.ok) throw refuse(found.reason);
  const tax = found.tax;
  if (confirmed && tax.placeOfSupply !== confirmed) throw refuse(`The booking already determines the place of supply (state code ${tax.placeOfSupply}); it cannot be replaced here.`);
  const documentType = proForma ? 'Pro forma' : tax.documentType;
  const lines = buildInvoiceLines(b, tax.sac, tax.split);
  const txns = (await txnsRef(bookingId).get()).docs.map((d) => ({ ...d.data(), id: d.id }) as DocumentData);

  const issued = await db.runTransaction(async (tx) => {
    const bookingRef = db.doc(`bookings/${bookingId}`);
    const [snap, existing] = await Promise.all([tx.get(bookingRef), tx.get(db.collection('invoices').where('bookingDocumentId', '==', bookingId))]);
    const fresh = snap.data();
    if (!fresh || fresh.fare !== b.fare || fresh.status !== b.status) throw new HttpsError('aborted', 'The booking changed while the bill was being prepared. Try again.');
    const current = existing.docs.map((d) => d.data()).find((i) => isTaxInvoice(i) && live(i));
    if (current && !proForma) throw refuse(`Invoice ${current.invoiceNumber} already exists for this trip.`);
    const today = istIsoDate(Date.now());
    const n = await nextNumber(tx, proForma ? 'proforma' : documentType === 'Bill of supply' ? 'bill' : 'invoice', today, ctx.code);
    const { summary } = derivedPaymentFields(fresh, txns as never);
    const legacyPaid = !txns.length && (fresh.payment === 'Paid' || fresh.paymentStatus === 'Paid');
    tx.create(db.doc(`invoices/${n.id}`), {
      id: n.id, invoiceNumber: n.number, sourceType: 'trip', bookingId: text(fresh.bookingId) || bookingId, bookingDocumentId: bookingId, customerId: text(fresh.customerId),
      invoiceDate: today, dueDate: today, customerSnapshot: customerSnapshot(recipient), tripSnapshot: tripSnapshot(fresh),
      ...taxFields(ctx, { ...tax, documentType }), ...(proForma ? {} : ecoFields(ctx, fresh, tax)), ...lines,
      ...(proForma ? { paidAmount: 0, balanceAmount: lines.grandTotal, paymentStatus: 'Pending' } : paymentFields(lines.grandTotal, legacyPaid ? lines.grandTotal : summary.totalPaid - summary.refunded)),
      invoiceStatus: 'Issued', terms: proForma ? 'Pro forma only. Not a tax invoice.' : `Computer-generated ${documentType.toLowerCase()}. ${tax.classification} under SAC ${tax.sac}.`,
      ...(confirmed ? { placeConfirmation: { code: confirmed, reason: confirmationReason, byUid: admin.uid, byName: admin.name } } : {}),
      ...(gstinConfirmed ? { gstinConfirmedBy: { uid: admin.uid, name: admin.name } } : {}),
      autoGenerated: false, createdBy: admin.uid, createdByName: admin.name, createdAt: stamp(), updatedAt: stamp(),
    });
    n.save();
    // A pro forma is not the trip's bill: it is never linked, so the tax invoice is still issued.
    if (!proForma) tx.update(bookingRef, { invoiceId: n.id, invoiceNumber: n.number });
    auditInTx(tx, { action: 'gst_document_issued', entity: 'invoice', entityId: n.id, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId, next: { invoiceNumber: n.number, documentType, grandTotal: lines.grandTotal, taxSplit: tax.split, placeOfSupply: tax.placeOfSupply }, reason: confirmationReason || undefined });
    return { id: n.id, invoiceNumber: n.number, documentType };
  });
  return issued;
});

/** Voids a document. It is kept, marked cancelled, and its number is never used again. */
export const voidGstInvoice = onCall(async (request) => {
  const admin = await financeStaff(request.auth, 'approve');
  const invoiceId = docId(request.data?.invoiceId, 'invoice');
  const reason = reasonOf(request.data?.reason);
  return db.runTransaction(async (tx) => {
    const ref = db.doc(`invoices/${invoiceId}`);
    const inv = (await tx.get(ref)).data();
    if (!inv) throw new HttpsError('not-found', 'This invoice no longer exists.');
    if (inv.invoiceStatus === 'Cancelled') throw refuse('This invoice is already void.');
    const bookingRef = inv.bookingDocumentId ? db.doc(`bookings/${inv.bookingDocumentId}`) : null;
    const [related, booking] = await Promise.all([
      inv.bookingDocumentId ? tx.get(db.collection('invoices').where('bookingDocumentId', '==', inv.bookingDocumentId)) : null,
      bookingRef ? tx.get(bookingRef) : null,
    ]);
    const notes = (related?.docs ?? []).map((d) => d.data()).filter((i) => ['Credit note', 'Debit note'].includes(i.documentType) && live(i) && i.originalInvoiceNumber === inv.invoiceNumber);
    if (notes.length) throw refuse(`Void ${notes.map((i) => i.invoiceNumber).join(', ')} first: ${notes.length === 1 ? 'it amends' : 'they amend'} this invoice.`);
    tx.update(ref, { invoiceStatus: 'Cancelled', voidReason: reason, voidedBy: admin.uid, voidedByName: admin.name, voidedAt: stamp(), updatedAt: stamp() });
    if (bookingRef && booking?.exists && booking.data()!.invoiceId === invoiceId) tx.update(bookingRef, { invoiceId: '', invoiceNumber: '', updatedAt: stamp() });
    auditInTx(tx, { action: 'gst_document_voided', entity: 'invoice', entityId: invoiceId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: { invoiceStatus: inv.invoiceStatus, invoiceNumber: inv.invoiceNumber, grandTotal: inv.grandTotal }, next: { invoiceStatus: 'Cancelled' }, reason });
    return { id: invoiceId };
  });
});

/** A credit note against a tax invoice (CGST Act s.34): the whole invoice, or part of its taxable supply. */
export const issueGstCreditNote = onCall(async (request) => {
  const admin = await financeStaff(request.auth, 'approve');
  const input = request.data ?? {};
  const invoiceId = docId(input.invoiceId, 'invoice');
  const reason = reasonOf(input.reason);
  const full = input.full === true;
  const amount = full ? 0 : round2(Number(input.amount));
  if (!full && !(amount > 0)) throw bad('Enter the amount to credit.');
  const profile = await loadSupplierProfile();
  return db.runTransaction(async (tx) => {
    const original = (await tx.get(db.doc(`invoices/${invoiceId}`))).data();
    if (!original) throw new HttpsError('not-found', 'This invoice no longer exists.');
    if (!live(original) || !['Tax invoice', 'Debit note', undefined].includes(original.documentType)) throw refuse('A credit note is issued against a live tax invoice or debit note.');
    const related = original.bookingDocumentId ? (await tx.get(db.collection('invoices').where('bookingDocumentId', '==', original.bookingDocumentId))).docs.map((d) => d.data()) : [];
    const prior = related.filter((i) => i.documentType === 'Credit note' && live(i) && i.originalInvoiceNumber === original.invoiceNumber);
    const sum = (k: string) => round2(prior.reduce((s, i) => s + (Number(i[k]) || 0), 0));
    const left = round2(original.grandTotal - sum('grandTotal'));
    if (!(left > 0)) throw refuse('This invoice has already been credited in full.');
    const split = original.taxSplit ?? (original.igst > 0 ? 'IGST' : original.utgst > 0 ? 'CGST + UTGST' : original.cgst > 0 ? 'CGST + SGST' : '');
    if (original.totalTax > 0 && !split) throw refuse('This invoice records no tax split. Prepare the credit note with the accountant.');
    let money: Record<string, number>;
    if (full) {
      if (prior.length) throw refuse(`₹${left} is left to credit. Enter that amount instead.`);
      money = { taxableAmount: original.taxableAmount, cgst: original.cgst ?? 0, sgst: original.sgst ?? 0, utgst: original.utgst ?? 0, igst: original.igst ?? 0, totalTax: original.totalTax, tolls: original.tolls ?? 0, grandTotal: original.grandTotal };
    } else {
      const taxableLeft = round2(original.taxableAmount + original.totalTax - sum('taxableAmount') - sum('totalTax'));
      if (amount > Math.min(left, taxableLeft) + 0.005) throw refuse(`At most ₹${Math.min(left, taxableLeft)} of the taxable supply is left to credit.`);
      const parts = splitInclusive(amount, Number(original.gstRate) || 0, split as never);
      money = { taxableAmount: parts.taxableAmount, cgst: parts.cgst, sgst: parts.sgst, utgst: parts.utgst, igst: parts.igst, totalTax: parts.totalTax, tolls: 0, grandTotal: parts.grandTotal };
    }
    const gstin = normalizeGstin(original.companySnapshot?.gstin);
    const code = profile.registrations.find((r) => r.gstin === gstin)?.code;
    const today = istIsoDate(Date.now());
    const n = await nextNumber(tx, 'credit', today, code);
    tx.create(db.doc(`invoices/${n.id}`), {
      id: n.id, invoiceNumber: n.number, documentType: 'Credit note', sourceType: 'credit_note', originalInvoiceNumber: original.invoiceNumber, originalInvoiceDate: original.invoiceDate,
      bookingId: original.bookingId ?? '', bookingDocumentId: original.bookingDocumentId ?? '', customerId: original.customerId ?? '', invoiceDate: today, dueDate: today,
      companySnapshot: original.companySnapshot, customerSnapshot: original.customerSnapshot, tripSnapshot: original.tripSnapshot ?? {},
      placeOfSupply: original.placeOfSupply ?? '', placeOfSupplyCode: original.placeOfSupplyCode ?? '', taxSplit: split, sac: original.sac ?? '', classification: original.classification ?? '', reverseCharge: original.reverseCharge ?? 'No',
      ...(original.eco95 === true ? { eco95: true } : {}), gstRate: original.gstRate, ...money, subtotal: money.taxableAmount, discount: 0,
      items: [{ description: `Credit against ${original.invoiceNumber}: ${reason}`, sacCode: original.sac ?? '', quantity: 1, rate: money.taxableAmount, amount: money.taxableAmount }],
      paidAmount: 0, balanceAmount: 0, paymentStatus: 'Pending', invoiceStatus: 'Issued', terms: `Credit note against invoice ${original.invoiceNumber} dated ${original.invoiceDate}.`,
      autoGenerated: false, createdBy: admin.uid, createdByName: admin.name, createdAt: stamp(), updatedAt: stamp(),
    });
    n.save();
    auditInTx(tx, { action: 'gst_credit_note_issued', entity: 'invoice', entityId: n.id, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId: original.bookingDocumentId, previous: { invoiceNumber: original.invoiceNumber }, next: { invoiceNumber: n.number, grandTotal: money.grandTotal }, reason });
    return { id: n.id, invoiceNumber: n.number };
  });
});

/**
 * Records that staff checked a customer's or company's GSTIN (for example on the GST portal's public search). This is a
 * staff verification: no government verification service is connected.
 */
export const verifyGstin = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'people');
  const input = request.data ?? {};
  const kind = input.kind === 'business' ? 'business' : input.kind === 'customer' ? 'customer' : '';
  if (!kind) throw bad('Choose a customer or a business account.');
  requireAction(admin, kind === 'customer' ? 'Customers' : 'Business accounts', 'edit');
  const id = docId(input.id, kind);
  const revoke = input.revoke === true;
  const method = text(input.method, 120), note = text(input.note, 300);
  if (!revoke && method.length < 5) throw bad('Say how you checked it, for example "GST portal search on 29 Nov".');
  const ref = db.doc(`${kind === 'customer' ? 'customers' : 'business_accounts'}/${id}`);
  const result = await db.runTransaction(async (tx) => {
    const record = (await tx.get(ref)).data();
    if (!record) throw new HttpsError('not-found', 'That record no longer exists.');
    const { entered } = recordGstin(record);
    if (!entered) throw refuse('No GSTIN is saved on this record.');
    const problem = gstinProblem(entered);
    if (!revoke && problem) throw refuse(problem);
    if (!revoke && input.gstin && normalizeGstin(input.gstin) !== entered) throw refuse('The saved GSTIN changed. Reload and check it again.');
    const verification = revoke ? FieldValue.delete() : { status: 'verified', gstin: entered, method, note, byUid: admin.uid, byName: admin.name, at: stamp() };
    tx.update(ref, { gstinVerification: verification, updatedAt: stamp() });
    auditInTx(tx, { action: revoke ? 'gstin_verification_removed' : 'gstin_verified', entity: kind, entityId: id, performedBy: admin.uid, performedByName: admin.name, role: 'admin', next: { gstin: entered, method }, reason: note || undefined });
    return { gstin: entered, verified: !revoke };
  });
  // Bills that were waiting for this verification are tried again.
  const waiting = await db.collection('bookings').where(kind === 'customer' ? 'customerId' : 'businessAccountId', '==', id).limit(50).get();
  await Promise.all(waiting.docs.filter((d) => d.data().status === 'Completed' && !d.data().invoiceId).slice(0, 10).map((d) => syncGstSafely(d.id)));
  return result;
});

const SERVICE_KEYS = ['One Way', 'Round Trip', 'Airport Taxi', 'Local Rental', 'Multicity'];

/** Further GST registrations and which brand / service each supplies. Master account only. */
export const saveGstRegistrations = onCall(async (request) => {
  const admin = await requireSuperAdmin(request.auth);
  const input = request.data ?? {};
  const reason = reasonOf(input.reason);
  const rows: unknown[] = Array.isArray(input.registrations) ? input.registrations : [];
  if (rows.length > 20) throw bad('Use at most 20 further registrations.');
  const registrations: GstRegistration[] = rows.map((value) => {
    const r = (value ?? {}) as Record<string, unknown>;
    const id = text(r.id, 40), code = text(r.code, 2).toUpperCase(), gstin = normalizeGstin(r.gstin);
    if (!/^[a-z0-9_-]{1,40}$/i.test(id) || id === PRIMARY_REGISTRATION) throw bad('Each registration needs its own id.');
    if (!/^[A-Z]{2}$/.test(code) || code === 'NE') throw bad('Give each registration two letters of its own for its invoice numbers (not NE).');
    const problem = gstinProblem(gstin);
    if (problem) throw bad(`${gstin || 'GSTIN'}: ${problem}`);
    const legalName = text(r.legalName, 200), address = text(r.address, 400);
    if (!legalName || !address) throw bad(`${gstin}: enter the legal name and registered address.`);
    return { id, code, gstin, legalName, address, active: r.active !== false };
  });
  for (const key of ['id', 'code', 'gstin'] as const) if (new Set(registrations.map((r) => r[key])).size !== registrations.length) throw bad(`Two registrations share the same ${key}.`);
  const ids = new Set([PRIMARY_REGISTRATION, ...registrations.map((r) => r.id)]);
  const assignments: Record<string, string> = {};
  for (const [key, value] of Object.entries((input.assignments ?? {}) as Record<string, unknown>)) {
    const [brand, service] = key.split('|');
    if (!['*', ...SUPPORTED_BRANDS].includes(brand!) || !['*', ...SERVICE_KEYS].includes(service!) || (brand === '*' && service === '*')) throw bad(`Unknown assignment "${key}".`);
    if (typeof value !== 'string' || !ids.has(value)) throw bad(`"${key}" names a registration that is not in the list.`);
    assignments[key] = value;
  }
  const ref = db.doc(GST_REGISTRATIONS_DOC);
  return db.runTransaction(async (tx) => {
    const before = (await tx.get(ref)).data() ?? {};
    for (const old of (before.registrations ?? []) as GstRegistration[]) {
      const next = registrations.find((r) => r.id === old.id);
      // Documents and bookings refer to a registration: it is switched off, never removed or repointed.
      if (!next) throw refuse(`Registration ${old.gstin} cannot be removed. Switch it off instead.`);
      if (next.gstin !== old.gstin || next.code !== old.code) throw refuse(`The GSTIN and letters of ${old.gstin} cannot change. Add a new registration instead.`);
    }
    tx.set(ref, { registrations, assignments, updatedBy: admin.uid, updatedByName: admin.name, updatedAt: stamp() });
    const change = { previous: { registrations: before.registrations ?? [], assignments: before.assignments ?? {} }, next: { registrations, assignments } };
    tx.create(db.collection('gst_config_history').doc(), { kind: 'registrations', ...change, reason, byUid: admin.uid, byName: admin.name, at: stamp() });
    auditInTx(tx, { action: 'gst_registrations_saved', entity: 'business_config', entityId: 'gst_registrations', performedBy: admin.uid, performedByName: admin.name, role: 'admin', ...change, reason });
    return { count: registrations.length };
  });
});

const BRANDS_FOR_STATUS = [...SUPPORTED_BRANDS];

/** What is configured and what is missing, so incomplete GST setup is visible instead of silently defaulted. */
export const getGstStatus = onCall(async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.permissions.includes('pricing') && !admin.permissions.includes('finance')) throw new HttpsError('permission-denied', 'Your role does not include pricing or finance access.');
  const [ctx, tariffSnap, districtIndex, districtSettings] = await Promise.all([
    loadContext(), db.doc(TARIFF_DOC).get(), db.doc('business_config/local_fare_index').get(),
    Promise.all(['common', ...BRANDS_FOR_STATUS].map((b) => db.doc(`business_config/local_settings_${b}`).get())),
  ]);
  const tariff = tariffSnap.exists ? parseTariffConfig(tariffSnap.data()) : null;
  const today = istDate(Date.now());
  const missingRules = BRANDS_FOR_STATUS.flatMap((brand) => SERVICE_KEYS.filter((service) => !resolveGstRule(tariff?.fareGst, brand, service, '', today)).map((service) => ({ brand, service })));
  const registrations = [
    { id: PRIMARY_REGISTRATION, code: 'NE', ...ctx.profile.primary, active: true },
    ...ctx.profile.registrations,
  ].map((r) => ({ id: r.id, code: r.code, gstin: r.gstin, legalName: r.legalName, address: r.address, active: r.active, problem: gstinProblem(r.gstin), state: supplierById(ctx.profile, r.id)?.state ?? '' }));
  const districtsInUse = Object.keys(districtIndex.data()?.districts ?? {}).length > 0;
  const districtNeedsRule = districtsInUse && missingRules.some((m) => m.service === 'Local Rental' || m.service === 'One Way');
  return {
    mapsKeyConfigured: !!(process.env.GOOGLE_MAPS_SERVER_API_KEY ?? '').trim(),
    companyProblems: companyProblems(ctx.company),
    registrations,
    assignments: ctx.profile.assignments,
    taxPolicyApproved: ctx.policy?.approved === true,
    missingRules,
    districtLegacy: districtNeedsRule ? districtSettings.map((s) => s.data()?.gst).filter(Boolean) : [],
    districtNeedsRule,
    today,
  };
});
