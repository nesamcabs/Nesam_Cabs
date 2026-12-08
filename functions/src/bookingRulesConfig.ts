// Booking Rules & Penalties: saved here only (Admin → Service & Fare Settings → Booking rules & penalties), with the settings
// permissions and the audit log every other fare setting uses. The values live in settings/operations: the lifecycle switches and
// waits under `bookingRules`, the vendor assignment deadline in the existing vendorAssignmentWindowHours /
// vendorAssignBeforePickupHours, and the cancellation charges in the existing partnerCancellation. A change applies to bookings
// published and duties accepted after it is saved; cutoffs, deadlines and penalty amounts already given to a partner are kept.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { BookingRules, MAX_GRACE_MINUTES, MAX_RULE_PENALTY, MAX_WAIT_MINUTES, PENALTY_KEYS, autoApproveOffOf, bookingRulesOf, customerNoShowChargeRuleOf, photoMismatchRuleOf, reachedDistanceRulesOf, startAlertRuleOf, preAlertRuleOf, MIN_REACHED_KM, MAX_REACHED_KM, LOCAL_CHARGE_KEYS } from './domain/bookingRules';
import { cancellationPolicyOf } from './partnerOps';
import { autoPublishRuleOf, AUTO_PUBLISH_TRIP_TYPES, DRIVER_GROUPS, OFFER_AUDIENCES, MAX_BID_START_BELOW_PERCENT, MAX_BID_WAIT_MINUTES, bidRuleOf } from './domain/publishing';
import { requireAction, requirePermission } from './shared';

export const OPERATIONS_DOC = 'settings/operations';

export async function loadOperations(tx?: Transaction): Promise<DocumentData> {
  const ref = db.doc(OPERATIONS_DOC);
  const snap = tx ? await tx.get(ref) : await ref.get();
  return snap.data() ?? {};
}

export async function loadBookingRules(tx?: Transaction): Promise<BookingRules> {
  return bookingRulesOf(await loadOperations(tx));
}

const isMinutes = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isHours = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 72;
const isRupees = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= MAX_RULE_PENALTY;

const PENALTY_LABEL: Record<(typeof PENALTY_KEYS)[number], string> = {
  vendorAssignmentMissed: 'Vendor Assignment Missed', vendorCancellation: 'Vendor Cancellation', driverCancellation: 'Driver Cancellation', driverNoShow: 'Driver No-Show',
};

export const saveBookingRules = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'pricing');
  requireAction(actor, 'Settings', 'edit');
  const input = (request.data ?? {}) as Record<string, any>;
  const bad = (m: string) => { throw new HttpsError('invalid-argument', m); };
  for (const k of ['autoApprove', 'autoCancelUnclaimed', 'republishOnFailure']) if (typeof input[k] !== 'boolean') bad(`Choose on or off for ${k}.`);
  // Auto Approve per service: a client that does not send it (an older admin build) keeps what is saved.
  const skip = input.autoApproveOff;
  if (skip !== undefined) {
    if (!Array.isArray(skip) || !skip.every((t) => (AUTO_PUBLISH_TRIP_TYPES as readonly unknown[]).includes(t))) bad('Auto Approve: choose valid services.');
    if (input.autoApprove && autoApproveOffOf(skip).length === AUTO_PUBLISH_TRIP_TYPES.length) bad('Auto Approve: choose at least one service.');
  }
  if (!isMinutes(input.graceMinutes, 0, MAX_GRACE_MINUTES)) bad(`Enter the grace period in whole minutes, 0 to ${MAX_GRACE_MINUTES}.`);
  const wait = (v: unknown, what: string) => (v === null ? null : isMinutes(v, 1, MAX_WAIT_MINUTES) ? (v as number) : bad(`${what}: enter whole minutes from 1 to ${MAX_WAIT_MINUTES}, or leave it not configured.`));
  const driverWait = wait(input.driverNoShowWaitMinutes ?? null, 'Driver no-show waiting time');
  const customerWait = wait(input.customerNoShowWaitMinutes ?? null, 'Customer no-show waiting time');

  const va = input.vendorAssignment;
  if (va !== null && va !== undefined && (typeof va !== 'object' || !isHours(va.windowHours) || !isHours(va.beforePickupHours))) bad('Vendor assignment deadline: enter hours from 0 to 72.');
  if (va && va.windowHours <= 0) bad('Vendor assignment deadline: the window after accepting must be more than 0 hours.');

  const given = input.penalties && typeof input.penalties === 'object' ? input.penalties : bad('Send the penalty rules.');
  const penalties: Record<string, { enabled: boolean; amount: number | null }> = {};
  for (const k of PENALTY_KEYS) {
    const p = given[k] ?? {};
    const enabled = p.enabled === true;
    if (k === 'vendorCancellation' || k === 'driverCancellation') { penalties[k] = { enabled, amount: null }; continue; }
    const amount = p.amount === null || p.amount === undefined || p.amount === 0 ? null : isRupees(p.amount) ? p.amount : bad(`${PENALTY_LABEL[k]}: enter whole rupees up to ${MAX_RULE_PENALTY.toLocaleString('en-IN')}.`);
    if (enabled && amount === null) bad(`${PENALTY_LABEL[k]}: save an amount before switching it on.`);
    penalties[k] = { enabled, amount };
  }
  // Reporting time: an older admin page does not send it, so what is saved is kept.
  const report = input.reportingMinutesBefore;
  if (report !== undefined && !isMinutes(report, 0, MAX_WAIT_MINUTES)) bad(`Reporting time: enter whole minutes before pickup, 0 to ${MAX_WAIT_MINUTES}.`);
  // Late Arrival at Pickup: a client that does not send it (an older admin build) keeps what is saved.
  const la = input.lateArrival;
  if (la !== undefined) {
    if (!la || typeof la !== 'object' || typeof la.enabled !== 'boolean') bad('Choose on or off for Late Arrival.');
    if (la.amount !== null && !isRupees(la.amount)) bad(`Late Arrival: enter whole rupees up to ${MAX_RULE_PENALTY.toLocaleString('en-IN')}.`);
    const types: unknown[] = Array.isArray(la.tripTypes) ? la.tripTypes : bad('Late Arrival: choose the services.');
    if (!types.every((t) => t === 'all' || (AUTO_PUBLISH_TRIP_TYPES as readonly unknown[]).includes(t))) bad('Late Arrival: choose valid services.');
    if (la.enabled && !la.amount) bad('Late Arrival: save an amount before switching it on.');
    if (la.enabled && !types.length) bad('Late Arrival: choose at least one service.');
  }
  // Wrong driver / vehicle: a client that does not send it (an older admin build) keeps what is saved.
  const pm = input.photoMismatch;
  if (pm !== undefined) {
    const what = 'Wrong driver / vehicle';
    if (!pm || typeof pm !== 'object' || typeof pm.enabled !== 'boolean') bad(`Choose on or off for ${what}.`);
    if (pm.amount !== null && !isRupees(pm.amount)) bad(`${what}: enter whole rupees up to ${MAX_RULE_PENALTY.toLocaleString('en-IN')}.`);
    if (pm.mode !== 'automatic' && pm.mode !== 'manual') bad(`${what}: choose Automatic or Manual.`);
    if (pm.warnings !== undefined && !(Number.isInteger(pm.warnings) && pm.warnings >= 0 && pm.warnings <= 10)) bad(`${what}: warnings must be a whole number from 0 to 10.`);
    const types: unknown[] = Array.isArray(pm.tripTypes) ? pm.tripTypes : bad(`${what}: choose the services.`);
    if (!types.every((t) => t === 'all' || (AUTO_PUBLISH_TRIP_TYPES as readonly unknown[]).includes(t))) bad(`${what}: choose valid services.`);
    if (pm.enabled && !pm.amount) bad(`${what}: save an amount before switching it on.`);
    if (pm.enabled && !types.length) bad(`${what}: choose at least one service.`);
    if (pm.enabled && String(pm.reason ?? '').trim().length < 10) bad(`${what}: write the reason (at least 10 characters).`);
  }
  // "Reached pickup" distance by service: a client that does not send it (an older admin build) keeps what is saved.
  const sa = input.startAlert;
  if (sa !== undefined && (!sa || typeof sa !== 'object' || typeof sa.enabled !== 'boolean' || !isMinutes(sa.afterMinutes, 0, MAX_WAIT_MINUTES))) {
    bad(`Trip not started alert: choose on or off and whole minutes from 0 to ${MAX_WAIT_MINUTES}.`);
  }
  const pa = input.preAlert;
  if (pa !== undefined && (!pa || typeof pa !== 'object' || typeof pa.enabled !== 'boolean' || !isMinutes(pa.beforeMinutes, 1, MAX_WAIT_MINUTES))) {
    bad(`Trip reminder: choose on or off and whole minutes from 1 to ${MAX_WAIT_MINUTES}.`);
  }
  // Services switched off under Reporting time and the two alerts: an older admin build does not send them.
  for (const [list, on, what] of [
    [input.reportingOff, input.paused?.reporting === null, 'Reporting time'],
    [input.preAlertOff, pa?.enabled === true, 'Trip reminder'],
    [input.startAlertOff, sa?.enabled === true, 'Trip not started alert'],
  ] as const) {
    if (list === undefined) continue;
    if (!Array.isArray(list) || !list.every((t) => (AUTO_PUBLISH_TRIP_TYPES as readonly unknown[]).includes(t))) bad(`${what}: choose valid services.`);
    if (on && autoApproveOffOf(list).length === AUTO_PUBLISH_TRIP_TYPES.length) bad(`${what}: choose at least one service.`);
  }
  // Services switched off under the assignment deadline and the two no-show waits: likewise kept when not sent.
  for (const [list, on, what] of [
    [input.assignmentOff, input.paused?.assignment === false, 'Nesam Partner assignment deadline'],
    [input.driverNoShowOff, driverWait !== null, 'Driver no-show wait'],
    [input.customerNoShowOff, customerWait !== null, 'Customer no-show wait'],
  ] as const) {
    if (list === undefined) continue;
    if (!Array.isArray(list) || !list.every((t) => (AUTO_PUBLISH_TRIP_TYPES as readonly unknown[]).includes(t))) bad(`${what}: choose valid services.`);
    if (on && autoApproveOffOf(list).length === AUTO_PUBLISH_TRIP_TYPES.length) bad(`${what}: choose at least one service.`);
  }
  // Services switched off under Unclaimed bookings and Partner penalties: likewise kept when not sent. The grace period has
  // no switch of its own, so it may be off for every service.
  for (const [list, on, what] of [
    [input.autoCancelOff, input.autoCancelUnclaimed, 'Auto Cancel unclaimed bookings'],
    [input.graceOff, false, 'Pickup grace period'],
    [input.republishOff, input.republishOnFailure, 'Republish after partner failure'],
    [input.assignmentPenaltyOff, penalties.vendorAssignmentMissed.enabled, 'Assignment missed penalty'],
    [input.noShowPenaltyOff, penalties.driverNoShow.enabled, 'No-Show penalty'],
    [input.vendorCancelOff, penalties.vendorCancellation.enabled, 'Nesam Partner cancellation'],
    [input.driverCancelOff, penalties.driverCancellation.enabled, 'Driver cancellation'],
  ] as const) {
    if (list === undefined) continue;
    if (!Array.isArray(list) || !list.every((t) => (AUTO_PUBLISH_TRIP_TYPES as readonly unknown[]).includes(t))) bad(`${what}: choose valid services.`);
    if (on && autoApproveOffOf(list).length === AUTO_PUBLISH_TRIP_TYPES.length) bad(`${what}: choose at least one service.`);
  }
  const rd = input.reachedDistance;
  const ed = input.tripEndDistance;
  for (const [given_, what] of [[rd, 'Reached pickup distance'], [ed, 'Trip end distance']] as const) {
    if (given_ === undefined) continue;
    if (!given_ || typeof given_ !== 'object') bad(`${what}: send the settings again.`);
    for (const type of AUTO_PUBLISH_TRIP_TYPES) {
      const row = given_[type];
      if (!row || typeof row !== 'object' || typeof row.enabled !== 'boolean') bad(`${what}: choose on or off for every service.`);
      const ok = typeof row.km === 'number' && row.km >= MIN_REACHED_KM && row.km <= MAX_REACHED_KM;
      if (row.km !== null && !ok) bad(`${what}: enter ${MIN_REACHED_KM} to ${MAX_REACHED_KM} km.`);
      if (row.enabled && !ok) bad(`${what}: enter the km before switching a service on.`);
    }
  }
  // Customer No-Show charge by vehicle category: a client that does not send it (an older admin build) keeps what is saved.
  const ns = input.customerNoShowCharge;
  if (ns !== undefined) {
    if (!ns || typeof ns !== 'object' || typeof ns.enabled !== 'boolean' || !ns.amounts || typeof ns.amounts !== 'object') bad('Choose on or off for the Customer No-Show charge.');
    const rows = Object.entries(ns.amounts as Record<string, unknown>);
    if (rows.length > 60 || !rows.every(([id, a]) => /^[A-Za-z0-9_-]{1,128}$/.test(id) && isRupees(a))) bad(`Customer No-Show charge: enter whole rupees up to ${MAX_RULE_PENALTY.toLocaleString('en-IN')} for each vehicle.`);
    if (ns.enabled && !rows.some(([, a]) => (a as number) > 0)) bad('Customer No-Show charge: enter an amount for a vehicle before switching it on.');
  }
  // Local / Rental cancellation by vehicle category: not sent (an older admin build, or never touched) keeps what is saved.
  const lc = input.localCancellation;
  if (lc !== undefined) {
    if (!lc || typeof lc !== 'object') bad('Local & Rental cancellation: send the charges again.');
    for (const key of LOCAL_CHARGE_KEYS) {
      const row = lc[key];
      if (!row || typeof row !== 'object' || typeof row.enabled !== 'boolean' || !row.amounts || typeof row.amounts !== 'object') bad('Local & Rental cancellation: choose on or off for every charge.');
      const rows = Object.entries(row.amounts as Record<string, unknown>);
      if (rows.length > 60 || !rows.every(([id, a]) => /^[A-Za-z0-9_-]{1,128}$/.test(id) && isRupees(a))) bad(`Local & Rental cancellation: enter whole rupees up to ${MAX_RULE_PENALTY.toLocaleString('en-IN')} for each vehicle.`);
      if (row.enabled && !rows.some(([, a]) => (a as number) > 0)) bad('Local & Rental cancellation: enter an amount for a vehicle before switching it on.');
    }
  }
  const pc = input.partnerCancellation;
  if (pc !== null && pc !== undefined) {
    if (typeof pc !== 'object' || !isHours(pc.lastMinuteHours) || !isHours(pc.graceHours) || !isRupees(pc.lastMinuteCharge) || !isRupees(pc.afterGraceCharge)) {
      bad('Partner cancellation charges: enter hours from 0 to 72 and whole rupees.');
    }
  }
  // Bidding start below the driver payout: a client that does not send it (an older admin build) keeps what is saved.
  const below = input.bidStartBelowPercent;
  if (below !== undefined && !(Number.isInteger(below) && below >= 1 && below <= MAX_BID_START_BELOW_PERCENT)) bad(`Bidding start: enter a whole percent from 1 to ${MAX_BID_START_BELOW_PERCENT}.`);
  // Bidding: assign by itself and the close-to-pickup rule. Not sent (an older admin build) keeps what is saved.
  const br = input.bidRule;
  if (br !== undefined && !(br && typeof br === 'object' && typeof br.autoAssign === 'boolean' && typeof br.urgentFixed === 'boolean'
    && Number.isInteger(br.waitMinutes) && br.waitMinutes >= 0 && br.waitMinutes <= MAX_BID_WAIT_MINUTES)) bad(`Bidding: choose on or off, and a wait of 0 to ${MAX_BID_WAIT_MINUTES} whole minutes.`);
  // Auto Publish: a client that does not send it (an older admin build) keeps what is saved.
  const ap = input.autoPublish;
  if (ap !== undefined) {
    if (!ap || typeof ap !== 'object' || typeof ap.enabled !== 'boolean') bad('Choose on or off for Auto Publish.');
    if (ap.services !== undefined) {
      // Each trip type has its own switch, method and recipients.
      if (!ap.services || typeof ap.services !== 'object') bad('Auto Publish: send the trip type settings again.');
      let on = 0;
      for (const type of AUTO_PUBLISH_TRIP_TYPES) {
        const s = ap.services[type];
        if (!s || typeof s !== 'object' || typeof s.enabled !== 'boolean') bad('Auto Publish: choose on or off for every trip type.');
        if (s.mode !== 'fixed' && s.mode !== 'bid') bad('Auto Publish: choose Fixed payout or Bidding.');
        if (!OFFER_AUDIENCES.includes(s.audience) || !DRIVER_GROUPS.includes(s.driverGroup ?? '')) bad('Auto Publish: choose who to send to: Vendors, Vendor drivers, Owner drivers.');
        if (s.enabled) on++;
      }
      if (ap.enabled && !on) bad('Auto Publish: choose at least one trip type.');
    } else {
      const types: unknown[] = Array.isArray(ap.tripTypes) ? ap.tripTypes : [];
      if (!types.every((t) => t === 'all' || (AUTO_PUBLISH_TRIP_TYPES as readonly unknown[]).includes(t))) bad('Auto Publish: choose valid trip types.');
      if (ap.enabled && !types.length) bad('Auto Publish: choose at least one trip type.');
      if (ap.mode !== 'fixed' && ap.mode !== 'bid') bad('Auto Publish: choose Fixed payout or Bidding.');
      if (!OFFER_AUDIENCES.includes(ap.audience) || !DRIVER_GROUPS.includes(ap.driverGroup ?? '')) bad('Auto Publish: choose who to send to: Vendors, Vendor drivers, Owner drivers.');
    }
  }
  // On/off switches of the timing rules: an older admin build does not send them, so what is saved is kept.
  const off = input.paused;
  if (off !== undefined) {
    const kept = (v: unknown, min: number) => v === null || isMinutes(v, min, MAX_WAIT_MINUTES);
    if (!off || typeof off !== 'object' || typeof off.assignment !== 'boolean' || !kept(off.reporting, 0) || !kept(off.driverNoShow, 1) || !kept(off.customerNoShow, 1)) {
      bad('Booking rules: send the on / off settings again.');
    }
  }
  const reason = String(input.reason ?? '').trim().slice(0, 300);

  const ref = db.doc(OPERATIONS_DOC);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const ops = snap.data() ?? {};
    const before = bookingRulesOf(ops);
    if (typeof input.expectedVersion === 'number' && input.expectedVersion !== before.version) {
      throw new HttpsError('failed-precondition', 'Booking rules were changed by someone else. Reload and review them before saving.');
    }
    const version = before.version + 1;
    const paused = off === undefined ? before.paused
      : { reporting: off.reporting, assignment: off.assignment, driverNoShow: off.driverNoShow, customerNoShow: off.customerNoShow };
    // A rule that is off takes its penalty with it: no reporting time = no Late Arrival, no deadline = no Assignment Missed.
    const reportingOff = paused.reporting !== null;
    if (paused.assignment) penalties.vendorAssignmentMissed.enabled = false;
    const late = la === undefined ? before.lateArrival
      : { enabled: la.enabled, amount: la.amount || null, tripTypes: la.tripTypes.includes('all') ? ['all'] : [...new Set(la.tripTypes as string[])] };
    const bookingRules = {
      autoApproveOff: skip === undefined ? before.autoApproveOff : autoApproveOffOf(skip),
      autoApprove: input.autoApprove, autoCancelUnclaimed: input.autoCancelUnclaimed, graceMinutes: input.graceMinutes, republishOnFailure: input.republishOnFailure,
      driverNoShowWaitMinutes: driverWait, customerNoShowWaitMinutes: customerWait, penalties, version,
      reportingMinutesBefore: reportingOff ? 0 : report === undefined ? before.reportingMinutesBefore : report,
      lateArrival: reportingOff ? { ...late, enabled: false } : late,
      photoMismatch: pm === undefined ? before.photoMismatch
        : photoMismatchRuleOf({ warnings: before.photoMismatch.warnings, ...pm, tripTypes: pm.tripTypes.includes('all') ? ['all'] : [...new Set(pm.tripTypes as string[])] }),
      startAlert: sa === undefined ? before.startAlert : startAlertRuleOf(sa),
      preAlert: pa === undefined ? before.preAlert : preAlertRuleOf(pa),
      reportingOff: input.reportingOff === undefined ? before.reportingOff : autoApproveOffOf(input.reportingOff),
      preAlertOff: input.preAlertOff === undefined ? before.preAlertOff : autoApproveOffOf(input.preAlertOff),
      startAlertOff: input.startAlertOff === undefined ? before.startAlertOff : autoApproveOffOf(input.startAlertOff),
      reachedDistance: rd === undefined ? before.reachedDistance : reachedDistanceRulesOf(rd),
      tripEndDistance: ed === undefined ? before.tripEndDistance : reachedDistanceRulesOf(ed),
      customerNoShowCharge: ns === undefined ? before.customerNoShowCharge : customerNoShowChargeRuleOf(ns),
      paused,
      assignmentOff: input.assignmentOff === undefined ? before.assignmentOff : autoApproveOffOf(input.assignmentOff),
      driverNoShowOff: input.driverNoShowOff === undefined ? before.driverNoShowOff : autoApproveOffOf(input.driverNoShowOff),
      customerNoShowOff: input.customerNoShowOff === undefined ? before.customerNoShowOff : autoApproveOffOf(input.customerNoShowOff),
      autoCancelOff: input.autoCancelOff === undefined ? before.autoCancelOff : autoApproveOffOf(input.autoCancelOff),
      graceOff: input.graceOff === undefined ? before.graceOff : autoApproveOffOf(input.graceOff),
      republishOff: input.republishOff === undefined ? before.republishOff : autoApproveOffOf(input.republishOff),
      assignmentPenaltyOff: input.assignmentPenaltyOff === undefined ? before.assignmentPenaltyOff : autoApproveOffOf(input.assignmentPenaltyOff),
      noShowPenaltyOff: input.noShowPenaltyOff === undefined ? before.noShowPenaltyOff : autoApproveOffOf(input.noShowPenaltyOff),
      vendorCancelOff: input.vendorCancelOff === undefined ? before.vendorCancelOff : autoApproveOffOf(input.vendorCancelOff),
      driverCancelOff: input.driverCancelOff === undefined ? before.driverCancelOff : autoApproveOffOf(input.driverCancelOff),
      ...(lc !== undefined ? { localCancellation: { before: customerNoShowChargeRuleOf(lc.before), after: customerNoShowChargeRuleOf(lc.after), noShow: customerNoShowChargeRuleOf(lc.noShow) } }
        : before.localCancellation.saved ? { localCancellation: { before: before.localCancellation.before, after: before.localCancellation.after, noShow: before.localCancellation.noShow } } : {}),
      bidStartBelowPercent: below === undefined ? before.bidStartBelowPercent : below,
      bidRule: br === undefined ? before.bidRule : bidRuleOf(br),
      updatedBy: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp(),
      autoPublish: ap === undefined ? before.autoPublish
        : autoPublishRuleOf(ap.services !== undefined ? ap : { ...ap, tripTypes: ap.tripTypes.length ? ap.tripTypes : ['all'] }),
    };
    const write: Record<string, unknown> = { bookingRules, updatedAt: FieldValue.serverTimestamp() };
    if (va) { write.vendorAssignmentWindowHours = va.windowHours; write.vendorAssignBeforePickupHours = va.beforePickupHours; }
    if (pc) write.partnerCancellation = { lastMinuteHours: pc.lastMinuteHours, lastMinuteCharge: pc.lastMinuteCharge, graceHours: pc.graceHours, afterGraceCharge: pc.afterGraceCharge };
    tx.set(ref, write, { merge: true });
    const next = bookingRulesOf({ ...ops, ...write, bookingRules: { ...bookingRules, updatedAt: null } });
    auditInTx(tx, {
      action: 'booking_rules_saved', entity: 'settings', entityId: 'operations.bookingRules', performedBy: actor.uid, performedByName: actor.name, role: 'admin',
      previous: { ...before, partnerCancellation: cancellationPolicyOf(ops) }, next: { ...next, partnerCancellation: pc ? write.partnerCancellation : cancellationPolicyOf(ops) },
      reason: reason || 'Booking rules & penalties changed',
    });
    return { version };
  });
});
