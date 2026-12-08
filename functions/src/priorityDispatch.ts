// Automatic Priority Dispatch for a Fixed payout duty published to Drivers only or to All eligible partners.
//
// When priority is on for the booking's service (Service & Fare Settings → Driver priority):
//   1. every eligible partner is ranked and N (3) form the first group (domain/priorityScore.ts firstGroupOf: the top N; on an
//      All-partners duty the best vendor, vendor driver and owner driver first): owner drivers and vendor drivers by the Driver
//      Priority score (domain/priorityScore.ts) and, on an All-partners duty, vendors by Vendor Reliability
//      (domain/vendorReliability.ts), both out of 100. The group all get the duty at the same moment and may all accept or
//      claim it; the first valid one wins.
//   2. after the first stage (30 s), or at once when every member declined or the group is empty, the duty opens to every
//      remaining eligible driver at the same moment. Group members who did not decline can still accept. A driver who declined
//      is never offered it again in this publish cycle.
// The duty is not on the public Open feed while it is dispatched: the marketplace record is `Dispatching` and each offered
// partner gets dispatch_offers/{bookingId}__{partnerId}, which only that partner can read (firestore.rules). In the records
// below `driverId` in a ranking row or a group list is the partner's ID: a driver's, or a vendor's (kind 'vendor').
//
// The stage is decided by the server clock against the stored deadline, so an accept is judged correctly even if no job has
// run yet. The switch itself (offers + notifications for the second stage) is made by advancePriorityDispatch, which is
// idempotent and guarded by a transaction, and is triggered by: a delayed Vercel Queues message (or a Cloud Tasks task on
// Firebase) at the deadline, the drivers' and the admin panel's own countdowns, the admin panel's minute sweep and the periodic
// jobs. Any of them may run any number of times: the second stage opens once and each notification has its own dedupe key.
//
// Records (server-written only):
//   priority_dispatch/{bookingId}            current cycle: state, deadline, the ranking with scores, group, declines, offers
//   priority_dispatch/{bookingId}/events     publish, offers, declines, timeout, opening, accept, manual assignment, cancel …
//   dispatch_offers/{bookingId}__{driverId}  what one driver sees (card, stage, countdown deadline, status)
//   driver_activity/{driverId}               login / online / active-duty / trip seconds per India day, last offer time
//   dispatch_config/priority + dispatch_config_history   the settings, versioned with who / when / why
import { DriverGroup, driverGroupBlocker, driverGroupOf } from './domain/publishing';
import { partnerRulesOf } from './domain/partnerRules';
import { VENDOR_DRIVER_DUTIES_PATH, dutyTypeBlocker } from './domain/vendorDriverDuties';
import { fleetDutiesOn } from './fleetDuties';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { DocumentData, DocumentSnapshot, FieldValue, QueryDocumentSnapshot, Timestamp, Transaction } from 'firebase-admin/firestore';
import { send as queueSend } from '@vercel/queue';
import { db } from './admin';
import { auditInTx } from './audit';
import { awaitingFulfilment } from './domain/advanceBooking';
import { penaltyAwaitsAck, tripSubStatusOf } from './domain/bookingFlow';
import { bookingRulesOf, claimCutoffMs, millisOf } from './domain/bookingRules';
import { CLASS_MATRIX, VEHICLE_CLASSES, scheduleConfigOf, vehicleClassOf, type DutyClass } from './domain/eligibility';
import { bookingDutyFacts, dutyLocalMode, immediateLocalModeOf, isPoint, kmBetween, localDutyProblem, queueProblem, rideNowOf } from './domain/localShift';
import { selfieRulesOf } from './domain/selfieRules';
import { DUTY_VISIBILITY_PATH, dutyKindOf, panelOfDriver, panelShows } from './domain/dutyVisibility';
import { bookingWindowFrom } from './domain/advanceBooking';
import type { VendorReliability } from './domain/vendorReliability';
import { loadVendorReliability } from './vendorReliability';
import * as P from './domain/priorityScore';
import { formatDateTime12, pickupInstant } from './domain/time';
import { assertDriverEligible, assertScheduleFree, assertVehicleEligible, bookingDutyClass, driverAccessTo } from './eligibility';
import { vendorDocsComplete } from './domain/vendorDocs';
import { inr, notify } from './notify';
import { approved, requireAction, requireAdmin, requirePermission, text } from './shared';
import { asOffered, driverReportText } from './domain/driverReporting';

export const DISPATCHING = 'Dispatching';
export const DISPATCH = 'priority_dispatch';
export const OFFERS = 'dispatch_offers';
export const ACTIVITY = 'driver_activity';
/** When a vendor was last offered a priority duty (ties go to the partner offered longest ago). */
export const VENDOR_ACTIVITY = 'vendor_activity';
export type PartnerKind = 'driver' | 'vendor';
export const CONFIG_DOC = 'dispatch_config/priority';
export const CONFIG_HISTORY = 'dispatch_config_history';
export const QUEUE_TOPIC = 'priority-dispatch';
const OPEN_STATES = ['first_stage', 'open_to_all'];
const ONLINE = ['Online', 'On Trip'];
const OUT_OF_SERVICE = ['Inactive', 'Maintenance', 'Accident Hold'];
/** An open-to-all duty is re-checked for newly eligible drivers at most this often. */
const REFRESH_MS = 2 * 60000;
/** Writes one transaction may make (Firestore allows 500). */
const MAX_TX_WRITES = 450;
const PRESENCE_FRESH_MS = 10 * 60000;

const offerRef = (bookingId: string, driverId: string) => db.doc(`${OFFERS}/${bookingId}__${driverId}`);
const eventRef = (bookingId: string) => db.collection(`${DISPATCH}/${bookingId}/events`).doc();
const codeOf = (b: DocumentData, id: string) => text(b.bookingId) || id;
const idOf = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw new HttpsError('invalid-argument', `Invalid ${what}.`);
  return v;
};
const accountActive = (d: DocumentData) => approved(d.status) && d.fleetStatus !== 'Suspended' && (!d.accountStatus || d.accountStatus === 'Active');
const classesFor = (duty: DutyClass | null): string[] => (duty ? VEHICLE_CLASSES.filter((v) => CLASS_MATRIX[v].includes(duty)) : []);

export async function loadPrioritySettings(tx?: Transaction): Promise<P.PrioritySettings> {
  const ref = db.doc(CONFIG_DOC);
  const snap = tx ? await tx.get(ref) : await ref.get();
  return P.prioritySettingsOf(snap.data());
}

// ── Eligibility and ranking ────────────────────────────────────────────────

export interface Candidate {
  kind: PartnerKind;
  /** The partner's ID: a driver's, or the vendor's own. */
  driverId: string;
  name: string;
  vehicleNumber: string;
  /** '' for an owner-driver; the vendor of a vendor (fleet) driver, or the vendor itself. */
  vendorId: string;
  score: number;
  lastOfferedAtMs: number | null;
  /** A driver's priority score; null for a vendor. */
  breakdown: P.ScoreBreakdown | null;
  /** A vendor's reliability; null for a driver. */
  reliability: VendorReliability | null;
  online: boolean;
  awayKm: number | null;
}
export interface Exclusion { driverId: string; name: string; reason: string }
export interface Ranking {
  /** 'drivers': a Drivers-only duty. 'all': vendors are ranked with the drivers. */
  audience: 'all' | 'drivers';
  /** One kind of driver only, or '' for owner and vendor drivers. */
  driverGroup: DriverGroup;
  service: P.PriorityService;
  requireOnline: boolean;
  eligible: Candidate[];
  excluded: Exclusion[];
  group: Candidate[];
}

/** Why a driver cannot take this duty now because of being offline / out of the area, or ''. Shared by the ranking and the accept. */
export function liveProblem(d: DocumentData, presence: DocumentData | undefined, activity: DocumentData | undefined, b: DocumentData, s: P.PrioritySettings, nowMs: number): { problem: string; online: boolean; awayKm: number | null } {
  const service = P.priorityServiceOf(b);
  const pickupMs = pickupInstant(b)?.getTime() ?? null;
  const requireOnline = pickupMs === null || pickupMs - nowMs <= s.onlineWithinMinutes * 60000;
  const seen = Math.max(Number(activity?.lastBeatMs) || 0, millisOf(presence?.at) ?? 0);
  const online = ONLINE.includes(String(d.presenceStatus)) && seen > 0 && nowMs - seen <= s.staleSeconds * 1000;
  const pos = presence && nowMs - (millisOf(presence.at) ?? 0) <= PRESENCE_FRESH_MS ? { lat: Number(presence.lat), lng: Number(presence.lng) } : null;
  const pick = { lat: Number(b.pickupLat), lng: Number(b.pickupLng) };
  const awayKm = pos && isPoint(pos) && isPoint(pick) ? Math.round(kmBetween(pos, pick) * 10) / 10 : null;
  if (requireOnline && !online) {
    return { problem: ONLINE.includes(String(d.presenceStatus)) ? 'Online session is stale (no recent heartbeat)' : 'Not online now', online, awayKm };
  }
  const radius = s.services[service].radiusKm;
  if (radius > 0 && isPoint(pick)) {
    if (awayKm === null && requireOnline) return { problem: 'Current location unknown', online, awayKm };
    if (awayKm !== null && awayKm > radius) return { problem: `Outside the service area (${awayKm} km from pickup, limit ${radius} km)`, online, awayKm };
  }
  return { problem: '', online, awayKm };
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 160);

/** What the ranking needs to know about the offer: the published one, or what is about to be published. */
export interface OfferHint { driverGroup?: unknown; audience?: unknown; eligibleVehicleClasses?: unknown; excludedPartners?: unknown; rideNow?: unknown; publishedAt?: unknown }

/**
 * Every approved driver (owner drivers and vendor drivers), and on an All-partners duty every approved vendor, checked against
 * the duty; the eligible ones ranked by score, and the first group. Reads only.
 */
export async function rankForBooking(bookingId: string, b: DocumentData, offer: OfferHint | null, s: P.PrioritySettings, nowMs = Date.now()): Promise<Ranking> {
  const service = P.priorityServiceOf(b);
  const pickupMs = pickupInstant(b)?.getTime() ?? null;
  const audience = offer?.audience === 'all' ? 'all' as const : 'drivers' as const;
  const driverGroup = driverGroupOf({ audience, driverGroup: offer?.driverGroup });
  const classes: string[] = Array.isArray(offer?.eligibleVehicleClasses) && offer!.eligibleVehicleClasses.length ? (offer!.eligibleVehicleClasses as string[]) : classesFor(bookingDutyClass(b));
  const excludedPartners = new Set(Array.isArray(offer?.excludedPartners) ? (offer!.excludedPartners as string[]) : []);
  const since = (days: number) => Timestamp.fromMillis(nowMs - days * P.DAY_MS);
  const [driversSnap, heldSnap, opsSnap, penaltySnap, tripsSnap, ratingsSnap, officeDuties, visibility] = await Promise.all([
    db.collection('drivers').where('status', '==', 'Approved').limit(500).get(),
    db.collection('bookings').where('status', 'in', ['Assigned', 'Ongoing']).limit(3000).get(),
    db.doc('settings/operations').get(),
    db.collection('penalties').where('requiresAcknowledgement', '==', true).where('acknowledged', '==', false).limit(2000).get(),
    db.collection('bookings').where('status', '==', 'Completed').where('completedAt', '>=', since(s.lookbackDays.trips)).limit(10000).get(),
    db.collection('driverRatings').where('createdAt', '>=', since(s.lookbackDays.rating)).limit(10000).get(),
    db.doc(VENDOR_DRIVER_DUTIES_PATH).get(),
    db.doc(DUTY_VISIBILITY_PATH).get(),
  ]);
  const cfg = scheduleConfigOf(opsSnap.data());
  // An immediate Local / Rental duty: a driver must also be online on a running Local Duty that serves it.
  const rideNow = typeof offer?.rideNow === 'boolean' ? offer.rideNow : rideNowOf(b, pickupMs, bookingWindowFrom(opsSnap.data()).minLeadMinutes);
  const localNow = immediateLocalModeOf(bookingDutyFacts(b), rideNow, millisOf(offer?.publishedAt) ?? nowMs, pickupMs, nowMs);
  // Rules & Limits → who sees which duty: a panel switched off for this kind is not ranked.
  const kind = dutyKindOf(bookingDutyFacts(b), b, rideNow, millisOf(offer?.publishedAt) ?? nowMs, pickupMs, nowMs);
  const requireOnline = localNow !== null || pickupMs === null || pickupMs - nowMs <= s.onlineWithinMinutes * 60000;
  const shiftSnap = localNow ? await db.collection('local_shifts').where('status', '==', 'Active').limit(500).get() : null;
  const shiftByDriver = new Map((shiftSnap?.docs ?? []).map((x) => [text(x.data().driverId), { id: x.id, data: x.data() }]));
  // A driver-only duty is for owner-drivers and vendor (fleet) drivers alike; a vendor driver drives a vehicle of their own vendor.
  const drivers = driversSnap.docs;
  const vehicleIds = [...new Set([...drivers.map((x) => text(x.data().assignedVehicleId)), ...[...shiftByDriver.values()].map((x) => text(x.data.vehicleId))].filter(Boolean))];
  const vendorIds = [...new Set(drivers.map((x) => text(x.data().vendorId)).filter(Boolean))];
  const [vehicles, presence, activity, vendors] = await Promise.all([
    vehicleIds.length ? db.getAll(...vehicleIds.map((id) => db.doc(`vehicles/${id}`))) : Promise.resolve([]),
    drivers.length ? db.getAll(...drivers.map((x) => db.doc(`driver_presence/${x.id}`))) : Promise.resolve([]),
    drivers.length ? db.getAll(...drivers.map((x) => db.doc(`${ACTIVITY}/${x.id}`))) : Promise.resolve([]),
    vendorIds.length ? db.getAll(...vendorIds.map((id) => db.doc(`vendors/${id}`))) : Promise.resolve([]),
  ]);
  const vendorById = new Map(vendors.map((v) => [v.id, v.data()]));
  const vehicleById = new Map(vehicles.map((v) => [v.id, v.data()]));
  const presenceById = new Map(presence.map((p) => [p.id, p.data()]));
  const activityById = new Map(activity.map((a) => [a.id, a.data()]));
  const unreadNotices = penaltySnap.docs.map((p) => p.data()).filter(penaltyAwaitsAck);
  const penalised = new Set(unreadNotices.map((p) => text(p.driverId)).filter(Boolean));
  const penalisedVendors = new Set(unreadNotices.map((p) => text(p.vendorId)).filter(Boolean));
  const heldByDriver = new Map<string, QueryDocumentSnapshot[]>();
  const heldByVehicle = new Map<string, QueryDocumentSnapshot[]>();
  for (const h of heldSnap.docs) {
    const x = h.data();
    for (const [map, key] of [[heldByDriver, text(x.assignedDriverId)], [heldByVehicle, text(x.assignedVehicleId)]] as const) {
      if (!key) continue;
      map.set(key, [...(map.get(key) ?? []), h]);
    }
  }
  const tripSince = nowMs - s.lookbackDays.trips * P.DAY_MS;
  const trips = new Map<string, number>();
  for (const t of tripsSnap.docs) {
    const x = t.data();
    const at = millisOf(x.completedAt) ?? millisOf(x.tripEndedAt);
    if (x.status !== 'Completed' || at === null || at < tripSince || !text(x.assignedDriverId)) continue;
    trips.set(x.assignedDriverId, (trips.get(x.assignedDriverId) ?? 0) + 1);
  }
  const ratingSince = nowMs - s.lookbackDays.rating * P.DAY_MS;
  const ratings = new Map<string, { sum: number; count: number }>();
  for (const r of ratingsSnap.docs) {
    const x = r.data();
    const at = millisOf(x.createdAt);
    const stars = Number(x.stars);
    if (at === null || at < ratingSince || x.excludedFromScore === true || !Number.isInteger(stars) || stars < 1 || stars > 5 || !text(x.driverId)) continue;
    const cur = ratings.get(x.driverId) ?? { sum: 0, count: 0 };
    ratings.set(x.driverId, { sum: cur.sum + stars, count: cur.count + 1 });
  }

  const eligible: Candidate[] = [];
  const excluded: Exclusion[] = [];
  for (const snap of driversSnap.docs) {
    const d = snap.data();
    const name = text(d.name) || 'Driver';
    const out = (reason: string) => excluded.push({ driverId: snap.id, name, reason });
    const vendorId = text(d.vendorId);
    if (!accountActive(d)) { out('Account not active'); continue; }
    if (driverGroupBlocker({ audience, driverGroup }, !!vendorId)) { out(vendorId ? 'This duty is not sent to vendor drivers' : 'This duty is not sent to owner drivers'); continue; }
    if (dutyTypeBlocker(officeDuties.data(), snap.id, d, b) || !panelShows(visibility.data(), panelOfDriver(d), kind)) { out('The office has switched this duty type off for this driver'); continue; }
    if (vendorId && !approved(vendorById.get(vendorId)?.status)) { out('Their vendor is not approved'); continue; }
    if (vendorId && !vendorDocsComplete(vendorById.get(vendorId)!)) { out('Their vendor’s documents are not verified'); continue; }
    if (vendorId && !fleetDutiesOn(vendorById.get(vendorId))) { out('Their vendor has switched duties off for drivers'); continue; }
    if (d.docStatus === 'Rejected') { out('Driver documents rejected'); continue; }
    if (excludedPartners.has(snap.id) || (vendorId && excludedPartners.has(vendorId))) { out('Released from this duty after a missed commitment'); continue; }
    if (penalised.has(snap.id)) { out('Penalty notice not acknowledged'); continue; }
    // As on the accept: on a duty open to vendors too, a vendor's unread penalty also stops its driver.
    if (audience === 'all' && vendorId && penalisedVendors.has(vendorId)) { out('Their vendor has not acknowledged a penalty notice'); continue; }
    const duty = localNow ? shiftByDriver.get(snap.id) : undefined;
    if (localNow) {
      if (d.presenceStatus === 'Offline') { out('Not online now'); continue; }
      const problem = localDutyProblem(duty?.data, { mode: localNow, classes, pickup: { lat: Number(b.pickupLat), lng: Number(b.pickupLng) }, pickupMs }, nowMs, selfieRulesOf(opsSnap.data()));
      if (problem) { out(problem); continue; }
      const inShift = heldSnap.docs.filter((h) => h.data().localShiftId === duty!.id).map((h) => ({ id: h.id, code: codeOf(h.data(), h.id), mode: dutyLocalMode(bookingDutyFacts(h.data())), status: String(h.data().status), subStatus: tripSubStatusOf(h.data()) }));
      const full = queueProblem(inShift, localNow, partnerRulesOf(opsSnap.data()).maxHeldOrders);
      if (full) { out(full); continue; }
    }
    // Orders already on this duty do not clash with the next one (the duty's own queue rule above covers them).
    const outsideDuty = (list: QueryDocumentSnapshot[]) => (duty ? list.filter((h) => h.data().localShiftId !== duty.id) : list);
    try { assertDriverEligible(d, b, cfg); } catch (e) { out(errText(e)); continue; }
    // On Local Duty the duty's own vehicle takes the order.
    const vehicleId = duty ? text(duty.data.vehicleId) : text(d.assignedVehicleId);
    const v = vehicleId ? vehicleById.get(vehicleId) : undefined;
    if (!vehicleId) { out('No approved vehicle attached'); continue; }
    if (!v) { out('Attached vehicle not found'); continue; }
    if (text(v.vendorId) !== vendorId) { out(vendorId ? 'Vehicle does not belong to their vendor' : 'Vehicle belongs to a fleet'); continue; }
    if (v.docStatus !== 'Approved') { out('Vehicle documents not approved'); continue; }
    if (OUT_OF_SERVICE.includes(v.status)) { out('Vehicle not in service'); continue; }
    if (v.assignedDriverId && v.assignedDriverId !== snap.id) { out('Vehicle paired with another driver'); continue; }
    try { assertVehicleEligible(v, vehicleId, b, cfg); } catch (e) { out(errText(e)); continue; }
    const vClass = vehicleClassOf({ vehicleClass: v.vehicleClass, category: v.category, make: v.make, model: v.model, name: v.name, seatingCapacity: v.seatingCapacity });
    if (classes.length && vClass && !classes.includes(vClass)) { out('Vehicle category cannot serve this duty'); continue; }
    if (driverAccessTo(d, v, b, visibility.data()) !== 'accept') { out('Vehicle category cannot take this duty'); continue; }
    try {
      assertScheduleFree(outsideDuty(heldByDriver.get(snap.id) ?? []), name, b, bookingId, cfg);
      assertScheduleFree(outsideDuty(heldByVehicle.get(vehicleId) ?? []), `Vehicle ${text(v.vehicleNumber)}`, b, bookingId, cfg);
    } catch (e) { out(`Not available at the booking time: ${errText(e)}`); continue; }
    const act = activityById.get(snap.id);
    const live = liveProblem(d, presenceById.get(snap.id), act, b, s, nowMs);
    if (live.problem) { out(live.problem); continue; }
    const hours = P.hoursSummary(act?.days, nowMs, s.lookbackDays.hours, s.dailyCapHours);
    const rating = ratings.get(snap.id) ?? { sum: 0, count: 0 };
    const breakdown = P.priorityScore({ completedTrips: trips.get(snap.id) ?? 0, eligibleHours: hours.eligible, ratingSum: rating.sum, ratingCount: rating.count }, s);
    eligible.push({
      kind: 'driver', driverId: snap.id, name, vehicleNumber: text(v.vehicleNumber, 20), vendorId, score: breakdown.total, breakdown, reliability: null,
      lastOfferedAtMs: typeof act?.lastOfferedAtMs === 'number' ? act.lastOfferedAtMs : null, online: live.online, awayKm: live.awayKm,
    });
  }
  // Vendors are ranked only for a kind they are shown (immediate Local / Rental is for drivers unless the office switches it on).
  if (audience === 'all' && panelShows(visibility.data(), 'partner', kind)) {
    // Vendors claim for their fleet, so the same account rules as their claim apply; online and area rules are a driver's.
    const vendorSnap = await db.collection('vendors').where('status', 'in', ['APPROVED', 'Approved', 'Active']).limit(300).get();
    const ids = vendorSnap.docs.map((x) => x.id);
    const [reliability, offeredBefore] = await Promise.all([
      loadVendorReliability(ids, nowMs),
      ids.length ? db.getAll(...ids.map((id) => db.doc(`${VENDOR_ACTIVITY}/${id}`))) : Promise.resolve([]),
    ]);
    const lastById = new Map(offeredBefore.map((x) => [x.id, x.data()?.lastOfferedAtMs]));
    for (const snap of vendorSnap.docs) {
      const d = snap.data();
      const name = text(d.companyName || d.name) || 'Vendor';
      const out = (reason: string) => excluded.push({ driverId: snap.id, name, reason });
      if (!approved(d.status)) { out('Account not active'); continue; }
      if (!vendorDocsComplete(d)) { out('Documents are not verified'); continue; }
      if (excludedPartners.has(snap.id)) { out('Released from this duty after a missed commitment'); continue; }
      if (penalisedVendors.has(snap.id)) { out('Penalty notice not acknowledged'); continue; }
      const r = reliability.get(snap.id)!;
      const last = lastById.get(snap.id);
      eligible.push({ kind: 'vendor', driverId: snap.id, name, vehicleNumber: '', vendorId: snap.id, score: r.rankingScore, breakdown: null, reliability: r, lastOfferedAtMs: typeof last === 'number' ? last : null, online: false, awayKm: null });
    }
  }
  const ranked = P.rankDrivers(eligible);
  return { audience, driverGroup, service, requireOnline, eligible: ranked, excluded, group: P.firstGroupOf(ranked, s.groupSize, audience) };
}

/** A compact row for the stored ranking and the admin views. */
export const rankRow = (c: Candidate, i: number) => {
  const s = c.breakdown;
  return {
    rank: i + 1, kind: c.kind, driverId: c.driverId, name: c.name, vendorId: c.vendorId, vehicleNumber: c.vehicleNumber, score: c.score, display: s ? s.display : c.score.toFixed(2),
    trips: s?.trips.count ?? 0, tripPoints: s?.trips.points ?? 0, hours: s?.hours.eligible ?? 0, hourPoints: s?.hours.points ?? 0,
    ratingCount: s?.rating.count ?? 0, ratingAverage: s ? s.rating.average : null, ratingAdjusted: s?.rating.adjusted ?? 0, ratingPoints: s?.rating.points ?? 0,
    // A vendor's score is its reliability: each rate (null = not enough data) with the records behind it.
    reliability: c.reliability ? { completion: c.reliability.completion, onTime: c.reliability.onTime, score: c.reliability.score } : null,
    online: c.online, awayKm: c.awayKm, lastOfferedAtMs: c.lastOfferedAtMs,
  };
};

// ── Publish ────────────────────────────────────────────────────────────────

export interface PriorityPlan { settings: P.PrioritySettings; ranking: Ranking }

/** Run before the publish transaction: null when priority is off for this booking's service (the existing flow then runs). */
export async function planPriorityDispatch(bookingId: string, b: DocumentData, offer: OfferHint | null): Promise<PriorityPlan | null> {
  const settings = await loadPrioritySettings();
  if (!settings.services[P.priorityServiceOf(b)].enabled) return null;
  return { settings, ranking: await rankForBooking(bookingId, b, offer, settings) };
}

export interface PriorityStart { cycle: number; endsAtMs: number; groupIds: string[]; /** The group members that are vendors. */ vendorIds: string[]; audience: 'all' | 'drivers'; firstStageSeconds: number; service: P.PriorityService }

/** The cycle and deadline a new publish gets (call inside the transaction, after reading the previous dispatch record). */
export function priorityStartOf(prev: DocumentSnapshot | null, plan: PriorityPlan, nowMs: number): PriorityStart {
  const groupIds = plan.ranking.group.map((c) => c.driverId);
  return {
    cycle: (Number(prev?.data()?.cycle) || 0) + 1,
    endsAtMs: groupIds.length ? nowMs + plan.settings.firstStageSeconds * 1000 : nowMs,
    groupIds, vendorIds: plan.ranking.group.filter((c) => c.kind === 'vendor').map((c) => c.driverId), audience: plan.ranking.audience,
    firstStageSeconds: plan.settings.firstStageSeconds, service: plan.ranking.service,
  };
}

/** The marketplace record's `priority` field and the booking's `priorityDispatch` summary (no names or scores on either). */
export const marketPriorityOf = (st: PriorityStart) => ({ cycle: st.cycle, stage: 1, firstStageEndsAt: Timestamp.fromMillis(st.endsAtMs), groupSize: st.groupIds.length });
export const bookingPriorityOf = (st: PriorityStart, state = 'first_stage') => ({ cycle: st.cycle, state, stage: state === 'open_to_all' ? 2 : 1, service: st.service, firstStageEndsAt: Timestamp.fromMillis(st.endsAtMs), groupSize: st.groupIds.length });

/** Who an offer record belongs to. A vendor's has no driverId, so it never reads as a driver's (firestore.rules). */
const ownerFields = (partnerId: string, kind: PartnerKind) => (kind === 'vendor' ? { driverId: '', partnerType: 'vendor', vendorPartyId: partnerId } : { driverId: partnerId });
const activityRef = (partnerId: string, kind: PartnerKind) => db.doc(`${kind === 'vendor' ? VENDOR_ACTIVITY : ACTIVITY}/${partnerId}`);

function offerDoc(bookingId: string, partnerId: string, kind: PartnerKind, cycle: number, stage: 1 | 2, card: Record<string, unknown>, endsAtMs: number, nowMs: number) {
  return { bookingId, ...ownerFields(partnerId, kind), cycle, stage, status: 'Offered', firstStageEndsAt: Timestamp.fromMillis(endsAtMs), offer: card, createdAt: Timestamp.fromMillis(nowMs), updatedAt: Timestamp.fromMillis(nowMs) };
}

/** Writes the new cycle: the dispatch record, the first group's offers and the publish event. Reads must be done. */
export function writePriorityPublish(tx: Transaction, i: { bookingId: string; bookingCode: string; plan: PriorityPlan; start: PriorityStart; card: Record<string, unknown>; actor: { uid: string; name: string }; nowMs: number }) {
  const { plan, start: st, nowMs } = i;
  const s = plan.settings;
  const rows = plan.ranking.eligible.map(rankRow);
  const inGroup = new Set(st.groupIds);
  tx.set(db.doc(`${DISPATCH}/${i.bookingId}`), {
    bookingId: i.bookingId, bookingCode: i.bookingCode, cycle: st.cycle, service: st.service, state: 'first_stage', stage: 1,
    publishedAt: Timestamp.fromMillis(nowMs), publishedBy: i.actor.uid, publishedByName: i.actor.name,
    firstStageSeconds: s.firstStageSeconds, firstStageEndsAt: Timestamp.fromMillis(st.endsAtMs), openedToAllAt: null, openReason: '',
    settingsVersion: s.version, settings: { groupSize: s.groupSize, firstStageSeconds: s.firstStageSeconds, weights: s.weights, lookbackDays: s.lookbackDays, tripTarget: s.tripTarget, hoursTarget: s.hoursTarget, dailyCapHours: s.dailyCapHours, ratingPrior: s.ratingPrior, onlineWithinMinutes: s.onlineWithinMinutes, radiusKm: s.services[st.service].radiusKm },
    requireOnline: plan.ranking.requireOnline, audience: st.audience, vendorPartnerIds: st.vendorIds,
    ranking: rows.filter((r, n) => n < 150 || inGroup.has(r.driverId)), eligibleCount: rows.length,
    excluded: plan.ranking.excluded.slice(0, 150), excludedCount: plan.ranking.excluded.length,
    groupIds: st.groupIds, openIds: [], declinedIds: [], acceptedBy: '', acceptedByName: '', acceptedAt: null,
    notified1At: null, notified2At: null, offersClosed: null, lastRefreshAtMs: nowMs, updatedAt: Timestamp.fromMillis(nowMs),
  });
  for (const c of plan.ranking.group) {
    tx.set(offerRef(i.bookingId, c.driverId), offerDoc(i.bookingId, c.driverId, c.kind, st.cycle, 1, i.card, st.endsAtMs, nowMs));
    tx.set(activityRef(c.driverId, c.kind), { lastOfferedAtMs: nowMs }, { merge: true });
  }
  tx.create(eventRef(i.bookingId), {
    type: 'published', cycle: st.cycle, at: Timestamp.fromMillis(nowMs), actorId: i.actor.uid, actorName: i.actor.name,
    group: rows.filter((r) => inGroup.has(r.driverId)), eligibleCount: rows.length, firstStageEndsAt: Timestamp.fromMillis(st.endsAtMs), settingsVersion: s.version,
  });
}

const when = (b: DocumentData) => { const at = pickupInstant(b); return at ? ` · ${formatDateTime12(at)}` : ''; };
const routeOf = (card: Record<string, unknown>, b: DocumentData) => text(card.route as string) || `${text(b.pickup)} → ${text(b.drop)}`;

async function notifyDrivers(bookingId: string, b: DocumentData, card: Record<string, unknown>, ids: string[], kind: 'first' | 'open', cycle: number, seconds = 0, vendorIds: unknown = []): Promise<number> {
  const vendors = new Set<string>(Array.isArray(vendorIds) ? vendorIds : []);
  let sent = 0;
  const rules = bookingRulesOf((await db.doc('settings/operations').get()).data());
  // A driver is told the reporting time; a vendor the pickup time.
  const messageFor = (time: string) => `${routeOf(card, b)}${time} · ${text(b.vehicleCategory)}`;
  const payoutText = ` · payout ${inr(Number(card.offeredPayout) || 0)}`;
  // A vendor driver is not told the partner payout.
  const driverIds = ids.filter((id) => !vendors.has(id));
  const driverDocs = driverIds.length ? await db.getAll(...driverIds.map((id) => db.doc(`drivers/${id}`))) : [];
  const fleetDrivers = new Set(driverDocs.filter((d) => d.data()?.vendorId).map((d) => d.id));
  const forDriver = messageFor(driverReportText(asOffered(b), rules)), forVendor = messageFor(when(b));
  for (let i = 0; i < ids.length; i += 25) {
    await Promise.all(ids.slice(i, i + 25).map(async (id) => {
      const base = (vendors.has(id) ? forVendor : forDriver) + (fleetDrivers.has(id) ? '' : payoutText);
      const n = await notify({
        recipientType: vendors.has(id) ? 'vendor' : 'driver', recipientId: id, category: 'bookings', severity: 'info', sound: 'new_booking', event: 'new_duty', push: true,
        title: kind === 'first' ? 'Priority duty for you' : 'New trip available',
        message: kind === 'first' ? `${base}. Accept within ${seconds} seconds before it opens to other ${vendors.size ? 'partners' : 'drivers'}.` : base,
        bookingId, bookingCode: codeOf(b, bookingId), cta: { label: 'View duty', page: 'marketplace', bookingId },
        dedupeKey: `priority_${kind}_${bookingId}_${cycle}_${id}`,
      }).catch(() => null);
      if (n) sent++;
    }));
  }
  return sent;
}

/** After the publish commits: tell the first group, arrange the switch at the deadline, open at once when the group is empty. */
export async function afterPriorityPublish(bookingId: string, b: DocumentData, card: Record<string, unknown>, st: PriorityStart): Promise<number> {
  const sent = st.groupIds.length ? await notifyDrivers(bookingId, b, card, st.groupIds, 'first', st.cycle, st.firstStageSeconds, st.vendorIds) : 0;
  await db.doc(`${DISPATCH}/${bookingId}`).update({ notified1At: Timestamp.now() }).catch(() => null);
  if (!st.groupIds.length) {
    await advancePriorityDispatch(bookingId, { reason: 'empty_group', source: 'publish' }).catch((err) => console.warn('priority open failed', bookingId, err));
  } else {
    await scheduleAdvance(bookingId, st.cycle, st.endsAtMs);
  }
  return sent;
}

// ── The switch to the second stage ─────────────────────────────────────────

/** 1 = first group only, 2 = open to every eligible driver, 0 = the cycle is over. By the server clock and the stored deadline. */
export function dispatchStageAt(d: DocumentData | undefined, nowMs: number): 0 | 1 | 2 {
  if (!d) return 0;
  if (d.state === 'open_to_all') return 2;
  if (d.state !== 'first_stage') return 0;
  const group: string[] = Array.isArray(d.groupIds) ? d.groupIds : [];
  const declined: string[] = Array.isArray(d.declinedIds) ? d.declinedIds : [];
  const ends = millisOf(d.firstStageEndsAt) ?? 0;
  return !group.length || nowMs >= ends || group.every((id) => declined.includes(id)) ? 2 : 1;
}

export interface AdvanceResult { changed: boolean; state: string; offered?: number; dueAtMs?: number }

/**
 * Opens the duty to every eligible driver when the first stage is over (deadline, every member declined, empty group), or, once
 * open, offers it to drivers who became eligible since. Closes the cycle when the booking moved on or its cutoff passed.
 * Idempotent: the transition happens once per cycle, offers are only added for drivers without one, notifications are deduplicated.
 */
export async function advancePriorityDispatch(bookingId: string, opts: { nowMs?: number; reason?: string; source?: string; force?: boolean } = {}): Promise<AdvanceResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const dRef = db.doc(`${DISPATCH}/${bookingId}`);
  const pre = (await dRef.get()).data();
  if (!pre || !OPEN_STATES.includes(pre.state)) return { changed: false, state: pre?.state ?? 'none' };
  const [bSnap, mSnap, opsSnap] = await Promise.all([db.doc(`bookings/${bookingId}`).get(), db.doc(`marketplace_trips/${bookingId}`).get(), db.doc('settings/operations').get()]);
  const b = bSnap.data(), m = mSnap.data();
  if (!b || !m || m.status !== DISPATCHING || !awaitingFulfilment(b)) {
    const state = await endPriorityDispatch(bookingId, {});
    return { changed: true, state };
  }
  const cutoff = claimCutoffMs(b, bookingRulesOf(opsSnap.data()));
  if (cutoff !== null && nowMs >= cutoff) {
    const state = await endPriorityDispatch(bookingId, { why: 'unassigned' });
    return { changed: true, state };
  }
  if (pre.state === 'first_stage' && dispatchStageAt(pre, nowMs) === 1) return { changed: false, state: 'first_stage', dueAtMs: millisOf(pre.firstStageEndsAt) ?? undefined };
  if (pre.state === 'open_to_all' && !opts.force && nowMs - (Number(pre.lastRefreshAtMs) || 0) < REFRESH_MS) return { changed: false, state: 'open_to_all' };

  const settings = await loadPrioritySettings();
  const ranking = await rankForBooking(bookingId, b, m, settings, nowMs);
  const card = (m.priorityCard && typeof m.priorityCard === 'object' ? m.priorityCard : {}) as Record<string, unknown>;
  const out = await db.runTransaction(async (tx) => {
    const [dSnap, m2, b2] = await Promise.all([tx.get(dRef), tx.get(db.doc(`marketplace_trips/${bookingId}`)), tx.get(db.doc(`bookings/${bookingId}`))]);
    const d = dSnap.data();
    if (!d || d.cycle !== pre.cycle || !OPEN_STATES.includes(d.state) || m2.data()?.status !== DISPATCHING || !awaitingFulfilment(b2.data() ?? {})) return null;
    const transition = d.state === 'first_stage';
    if (transition && dispatchStageAt(d, nowMs) !== 2) return null;
    const group: string[] = Array.isArray(d.groupIds) ? d.groupIds : [];
    const declined = new Set<string>(Array.isArray(d.declinedIds) ? d.declinedIds : []);
    const offered = new Set<string>([...group, ...(Array.isArray(d.openIds) ? d.openIds : [])]);
    const room = Math.max(0, MAX_TX_WRITES - 10 - (transition ? group.length : 0));
    const targets = ranking.eligible.filter((c) => !declined.has(c.driverId) && !offered.has(c.driverId)).slice(0, room);
    const stamp = Timestamp.fromMillis(nowMs);
    if (!transition && !targets.length) {
      tx.update(dRef, { lastRefreshAtMs: nowMs, eligibleCount: ranking.eligible.length });
      return { transition, targets: [] as string[], vendorPartnerIds: [] as string[], cycle: d.cycle as number, reason: 'refresh' };
    }
    const reason = !transition ? 'refresh' : !group.length ? 'empty_group' : group.every((id) => declined.has(id)) ? 'all_declined' : 'timeout';
    const endsAtMs = millisOf(d.firstStageEndsAt) ?? nowMs;
    for (const c of targets) tx.set(offerRef(bookingId, c.driverId), offerDoc(bookingId, c.driverId, c.kind, d.cycle, 2, card, endsAtMs, nowMs));
    const vendorPartnerIds = [...new Set<string>([...(Array.isArray(d.vendorPartnerIds) ? d.vendorPartnerIds : []), ...targets.filter((c) => c.kind === 'vendor').map((c) => c.driverId)])];
    if (transition) for (const id of group) if (!declined.has(id)) tx.set(offerRef(bookingId, id), { stage: 2, updatedAt: stamp }, { merge: true });
    tx.update(dRef, {
      openIds: [...(Array.isArray(d.openIds) ? d.openIds : []), ...targets.map((c) => c.driverId)], lastRefreshAtMs: nowMs, eligibleCount: ranking.eligible.length,
      notified2At: null, updatedAt: stamp, vendorPartnerIds,
      ...(transition ? { state: 'open_to_all', stage: 2, openedToAllAt: stamp, openReason: reason } : {}),
    });
    if (transition) {
      tx.update(db.doc(`marketplace_trips/${bookingId}`), { 'priority.stage': 2, 'priority.openedToAllAt': stamp, updatedAt: stamp });
      tx.update(db.doc(`bookings/${bookingId}`), { 'priorityDispatch.state': 'open_to_all', 'priorityDispatch.stage': 2, 'priorityDispatch.openedToAllAt': stamp });
      if (reason === 'timeout') {
        const silent = group.filter((id) => !declined.has(id));
        tx.create(eventRef(bookingId), { type: 'timeout', cycle: d.cycle, at: stamp, driverIds: silent, names: silent.map((id) => (d.ranking ?? []).find((r: { driverId: string }) => r.driverId === id)?.name ?? id) });
      }
      tx.create(eventRef(bookingId), { type: 'opened_to_all', cycle: d.cycle, at: stamp, reason, offered: targets.length, source: opts.source ?? '' });
    } else {
      tx.create(eventRef(bookingId), { type: 'offered_more', cycle: d.cycle, at: stamp, offered: targets.length, driverIds: targets.map((c) => c.driverId) });
    }
    return { transition, targets: targets.map((c) => c.driverId), vendorPartnerIds, cycle: d.cycle as number, reason };
  });
  if (!out) return { changed: false, state: (await dRef.get()).data()?.state ?? 'none' };
  if (out.targets.length) {
    await notifyDrivers(bookingId, b, card, out.targets, 'open', out.cycle, 0, out.vendorPartnerIds);
    await dRef.update({ notified2At: Timestamp.now() }).catch(() => null);
  }
  return { changed: out.transition || out.targets.length > 0, state: 'open_to_all', offered: out.targets.length };
}

/** Arranges advancePriorityDispatch at the deadline: Vercel Queues (durable) on Vercel, Cloud Tasks on Firebase. */
export async function scheduleAdvance(bookingId: string, cycle: number, atMs: number): Promise<string> {
  const delay = Math.max(0, Math.ceil((atMs - Date.now()) / 1000));
  const payload = { bookingId, cycle };
  if (process.env.VERCEL && process.env.PRIORITY_DISPATCH_QUEUE !== 'off') {
    try {
      await queueSend(QUEUE_TOPIC, payload, { delaySeconds: delay, idempotencyKey: `pd_${bookingId}_${cycle}`, retentionSeconds: Math.max(3600, delay + 3600) });
      return 'vercel-queue';
    } catch (err) {
      console.warn('[priority] queue send failed; the sweep and the app countdowns will open it', bookingId, err);
    }
  } else if (process.env.FUNCTION_TARGET || process.env.K_SERVICE) {
    try {
      const { getFunctions } = await import('firebase-admin/functions');
      await getFunctions().taskQueue('locations/asia-south1/functions/priorityDispatchTask').enqueue(payload, { scheduleDelaySeconds: delay, id: `pd_${bookingId}_${cycle}` });
      return 'cloud-tasks';
    } catch (err) {
      console.warn('[priority] task enqueue failed', bookingId, err);
    }
  }
  if (process.env.VERCEL || process.env.FUNCTION_TARGET || process.env.K_SERVICE) {
    // Best effort on a warm instance; never the only path.
    const t = setTimeout(() => void advancePriorityDispatch(bookingId, { source: 'timer' }).catch(() => null), delay * 1000 + 300);
    (t as { unref?: () => void }).unref?.();
    return 'timer';
  }
  return 'none';
}

/** The delayed message (Vercel Queues consumer, Cloud Tasks task). Throws while the deadline is not reached, so it is retried. */
export async function handlePriorityQueueMessage(message: unknown): Promise<void> {
  const m = (message && typeof message === 'object' ? message : {}) as { bookingId?: unknown };
  const bookingId = typeof m.bookingId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(m.bookingId) ? m.bookingId : '';
  if (!bookingId) return;
  const r = await advancePriorityDispatch(bookingId, { source: 'queue' });
  if (r.state === 'first_stage' && r.dueAtMs && r.dueAtMs > Date.now() + 500) throw new Error('first stage not over yet');
}

export const priorityDispatchTask = onTaskDispatched({ retryConfig: { maxAttempts: 8, minBackoffSeconds: 2, maxBackoffSeconds: 30 }, rateLimits: { maxConcurrentDispatches: 50 } }, async (req) => {
  await handlePriorityQueueMessage(req.data);
});

// ── Closing a cycle ────────────────────────────────────────────────────────

const OFFER_END: Record<string, string> = { assigned: 'Taken', manual: 'Taken', cancelled: 'Withdrawn', unassigned: 'Expired', closed: 'Withdrawn' };

/** Marks every still-open offer of the cycle as ended (the winner's is already Accepted), then records that it was done. */
async function closeOffers(bookingId: string, cycle: number, state: string): Promise<void> {
  const snap = await db.collection(OFFERS).where('bookingId', '==', bookingId).get();
  const now = Timestamp.now();
  const open = snap.docs.filter((x) => x.data().cycle === cycle && x.data().status === 'Offered');
  for (let i = 0; i < open.length; i += 50) {
    await Promise.all(open.slice(i, i + 50).map((x) => x.ref.update({ status: OFFER_END[state] ?? 'Withdrawn', endedAt: now, updatedAt: now })));
  }
  await db.doc(`${DISPATCH}/${bookingId}`).update({ offersClosed: true }).catch(() => null);
}

/**
 * Ends the cycle when the booking moved on: accepted through priority (assigned), assigned by the office or given to a vendor
 * (manual), cancelled or rejected, or not taken by its claim cutoff (unassigned). Safe to call any number of times, from any
 * path that changes the booking. Returns the state the cycle is in.
 */
export async function endPriorityDispatch(bookingId: string, opts: { why?: 'unassigned' | 'closed'; actor?: { uid: string; name: string } } = {}): Promise<string> {
  const dRef = db.doc(`${DISPATCH}/${bookingId}`);
  const out = await db.runTransaction(async (tx) => {
    const [dSnap, bSnap, mSnap, ops] = await Promise.all([tx.get(dRef), tx.get(db.doc(`bookings/${bookingId}`)), tx.get(db.doc(`marketplace_trips/${bookingId}`)), tx.get(db.doc('settings/operations'))]);
    const d = dSnap.data();
    if (!d) return null;
    if (!OPEN_STATES.includes(d.state)) return { state: String(d.state), cycle: d.cycle as number, closed: d.offersClosed === true, changed: false };
    const b = bSnap.data() ?? {};
    const m = mSnap.data();
    let state = '';
    if (!bSnap.exists || ['Cancelled', 'Rejected'].includes(String(b.status))) state = 'cancelled';
    else if (b.assignedDriverId || b.assignedVendorId) state = d.acceptedBy && (b.assignedDriverId === d.acceptedBy || (!b.assignedDriverId && b.assignedVendorId === d.acceptedBy)) ? 'assigned' : 'manual';
    else if (opts.why === 'unassigned' || (claimCutoffMs(b, bookingRulesOf(ops.data())) ?? Infinity) <= Date.now()) state = 'unassigned';
    // The offer was closed elsewhere (its own cut-off) or replaced by an ordinary post.
    else if (!m || m.status !== DISPATCHING) state = m?.status === 'Closed' ? 'unassigned' : 'closed';
    else if (opts.why === 'closed') state = 'closed';
    if (!state) return { state: String(d.state), cycle: d.cycle as number, closed: true, changed: false };
    const stamp = Timestamp.now();
    const last = (b.lastAssignment ?? {}) as DocumentData;
    tx.update(dRef, {
      state, closedAt: stamp, offersClosed: false, updatedAt: stamp,
      ...(state === 'manual' ? { manual: { by: text(last.by), byName: text(last.byName), reason: text(last.reason), action: text(last.action), driverId: text(b.assignedDriverId), driverName: text(b.assignedDriverName), vendorId: text(b.assignedVendorId), vendorName: text(b.assignedVendorName) } } : {}),
    });
    if (bSnap.exists) tx.update(db.doc(`bookings/${bookingId}`), { 'priorityDispatch.state': state });
    if (state === 'unassigned' && m?.status === DISPATCHING) tx.update(mSnap.ref, { status: 'Closed', closedReason: 'priority_unassigned', closedAt: stamp, updatedAt: stamp });
    tx.create(eventRef(bookingId), {
      type: state === 'manual' ? 'manual_assigned' : state, cycle: d.cycle, at: stamp, actorId: opts.actor?.uid ?? text(last.by), actorName: opts.actor?.name ?? text(last.byName),
      ...(state === 'manual' ? { reason: text(last.reason), driverId: text(b.assignedDriverId), driverName: text(b.assignedDriverName), vendorName: text(b.assignedVendorName) } : {}),
      ...(state === 'cancelled' ? { reason: text(b.cancelReason || b.rejectionReason) } : {}),
    });
    return { state, cycle: d.cycle as number, closed: false, changed: true, code: codeOf(b, bookingId), pickup: text(b.pickup) };
  });
  if (!out) return 'none';
  if (!out.closed) await closeOffers(bookingId, out.cycle, out.state);
  if (out.changed && out.state === 'unassigned') {
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'critical', sound: 'general', push: true,
      title: `Unassigned · ${(out as { code?: string }).code ?? bookingId}`, message: 'No partner accepted this priority duty by its acceptance cutoff. Assign a driver or vendor, or follow the booking rules.',
      bookingId, cta: { label: 'Open booking', page: 'booking-detail', bookingId }, dedupeKey: `priority_unassigned_${bookingId}_${out.cycle}`,
    }).catch(() => null);
  }
  return out.state;
}

// ── Accepting ──────────────────────────────────────────────────────────────

export interface ClaimGate { dRef: FirebaseFirestore.DocumentReference; dispatch: DocumentData; offerSnap: DocumentSnapshot; stage: 1 | 2; cycle: number }

/**
 * Inside claimMarketplaceDuty's transaction (reads only): may this partner accept this Dispatching duty now? Checks the cycle,
 * the stage by the server clock (lazy: a passed deadline counts as open even before the switch job ran), membership of the
 * first group, a decline, and for a driver being online / in the area. A vendor may only on an All-partners dispatch. The
 * ordinary claim checks (account, vehicle, documents, schedule, penalties, cutoff, Local Duty) run as usual around it.
 */
export async function priorityClaimGate(tx: Transaction, bookingId: string, uid: string, kind: PartnerKind, driver: DocumentData, b: DocumentData, nowMs: number): Promise<ClaimGate> {
  const dRef = db.doc(`${DISPATCH}/${bookingId}`);
  const [dSnap, offerSnap, presence, activity, cfg] = await Promise.all([tx.get(dRef), tx.get(offerRef(bookingId, uid)), tx.get(db.doc(`driver_presence/${uid}`)), tx.get(db.doc(`${ACTIVITY}/${uid}`)), tx.get(db.doc(CONFIG_DOC))]);
  const d = dSnap.data();
  const stage = dispatchStageAt(d, nowMs);
  if (!d || stage === 0) throw new HttpsError('failed-precondition', 'Duty already taken.', { code: 'taken' });
  if (kind === 'vendor' && d.audience !== 'all') throw new HttpsError('failed-precondition', 'This duty is offered to drivers only.', { code: 'drivers-only' });
  const declined: string[] = Array.isArray(d.declinedIds) ? d.declinedIds : [];
  if (declined.includes(uid)) throw new HttpsError('failed-precondition', 'You declined this duty. It is with other drivers now.', { code: 'declined' });
  const group: string[] = Array.isArray(d.groupIds) ? d.groupIds : [];
  if (stage === 1 && !group.includes(uid)) {
    const ends = millisOf(d.firstStageEndsAt);
    throw new HttpsError('failed-precondition', `This duty is with priority ${d.audience === 'all' ? 'partners' : 'drivers'} first.${ends ? ` If it is not taken, it opens to you at ${formatDateTime12(new Date(ends))}.` : ''}`, { code: 'not-released', opensAtMs: ends });
  }
  if (kind === 'driver') {
    const live = liveProblem(driver, presence.data(), activity.data(), b, P.prioritySettingsOf(cfg.data()), nowMs);
    if (live.problem) throw new HttpsError('failed-precondition', `You cannot take this duty now: ${live.problem.toLowerCase()}.`, { code: 'not-eligible' });
  }
  return { dRef, dispatch: d, offerSnap, stage, cycle: Number(d.cycle) };
}

/** The accept's writes for the dispatch (with the ordinary claim's booking / marketplace writes in the same transaction). */
export function priorityClaimWrites(tx: Transaction, g: ClaimGate, bookingId: string, uid: string, name: string, nowMs: number, kind: PartnerKind = 'driver'): void {
  const stamp = Timestamp.fromMillis(nowMs);
  tx.update(g.dRef, { state: 'assigned', acceptedBy: uid, acceptedByName: name, acceptedAt: stamp, acceptedStage: g.stage, closedAt: stamp, offersClosed: false, updatedAt: stamp });
  tx.set(offerRef(bookingId, uid), { bookingId, ...ownerFields(uid, kind), cycle: g.cycle, status: 'Accepted', acceptedAt: stamp, updatedAt: stamp, ...(g.offerSnap.exists ? {} : { stage: g.stage, createdAt: stamp }) }, { merge: true });
  tx.create(eventRef(bookingId), { type: 'accepted', cycle: g.cycle, at: stamp, driverId: uid, driverName: name, partnerType: kind, stage: g.stage, inGroup: (g.dispatch.groupIds ?? []).includes(uid) });
}

export async function afterPriorityClaim(bookingId: string, cycle: number): Promise<void> {
  await closeOffers(bookingId, cycle, 'assigned').catch((err) => console.warn('priority offers close failed', bookingId, err));
}

// ── Driver: decline ────────────────────────────────────────────────────────

export const declineDispatchOffer = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const bookingId = idOf(request.data?.bookingId, 'booking');
  const dRef = db.doc(`${DISPATCH}/${bookingId}`);
  const oRef = offerRef(bookingId, uid);
  const nowMs = Date.now();
  const out = await db.runTransaction(async (tx) => {
    const [dSnap, oSnap] = await Promise.all([tx.get(dRef), tx.get(oRef)]);
    const d = dSnap.data(), o = oSnap.data();
    if (!d || !o || o.cycle !== d.cycle) throw new HttpsError('not-found', 'This offer is no longer open.', { code: 'gone' });
    if (o.status === 'Declined') return { already: true, allDeclined: false, cycle: d.cycle };
    if (o.status !== 'Offered' || !OPEN_STATES.includes(d.state)) throw new HttpsError('failed-precondition', 'Duty already taken.', { code: 'taken' });
    const declined = [...new Set([...(Array.isArray(d.declinedIds) ? d.declinedIds : []), uid])];
    const stamp = Timestamp.fromMillis(nowMs);
    tx.update(oRef, { status: 'Declined', declinedAt: stamp, updatedAt: stamp });
    tx.update(dRef, { declinedIds: declined, updatedAt: stamp });
    const name = (d.ranking ?? []).find((r: { driverId: string }) => r.driverId === uid)?.name ?? '';
    tx.create(eventRef(bookingId), { type: 'declined', cycle: d.cycle, at: stamp, driverId: uid, driverName: name, stage: dispatchStageAt(d, nowMs) });
    const group: string[] = Array.isArray(d.groupIds) ? d.groupIds : [];
    return { already: false, allDeclined: d.state === 'first_stage' && group.length > 0 && group.every((id) => declined.includes(id)), cycle: d.cycle };
  });
  // Every member of the first group declined: the duty opens to the rest at once.
  if (out.allDeclined) await advancePriorityDispatch(bookingId, { reason: 'all_declined', source: 'decline' }).catch((err) => console.warn('priority open after declines failed', err));
  return { ok: true, already: out.already, openedToAll: out.allDeclined };
});

/** Any signed-in app may ask when its countdown ends; the server decides by its own clock. */
export const priorityDispatchTick = onCall(async (request) => {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const bookingId = idOf(request.data?.bookingId, 'booking');
  const r = await advancePriorityDispatch(bookingId, { source: 'tick' });
  return { ok: true, state: r.state, dueAtMs: r.dueAtMs ?? null };
});

// ── Sweep (periodic jobs and the admin panel's minute check) ────────────────

export async function runPriorityDispatchSweep(nowMs = Date.now(), budgetMs = 25000): Promise<{ checked: number; advanced: number; closed: number }> {
  const started = Date.now();
  let advanced = 0, closed = 0;
  const open = await db.collection(DISPATCH).where('state', 'in', OPEN_STATES).limit(100).get();
  for (const d of open.docs) {
    if (Date.now() - started > budgetMs) break;
    try {
      const x = d.data();
      const r = await advancePriorityDispatch(d.id, { nowMs, source: 'sweep' });
      if (r.changed) advanced++;
      // Notifications that a crash may have skipped (each is deduplicated, so a repeat sends nothing twice).
      const fresh = (await d.ref.get()).data();
      if (fresh?.state === 'first_stage' && !fresh.notified1At && nowMs - (millisOf(x.publishedAt) ?? nowMs) > 15000) {
        const [b, m] = await Promise.all([db.doc(`bookings/${d.id}`).get(), db.doc(`marketplace_trips/${d.id}`).get()]);
        await notifyDrivers(d.id, b.data() ?? {}, (m.data()?.priorityCard ?? {}) as Record<string, unknown>, fresh.groupIds ?? [], 'first', fresh.cycle, fresh.firstStageSeconds, fresh.vendorPartnerIds);
        await d.ref.update({ notified1At: Timestamp.now() });
      }
      if (fresh?.state === 'open_to_all' && !fresh.notified2At && (fresh.openIds ?? []).length) {
        const [b, m] = await Promise.all([db.doc(`bookings/${d.id}`).get(), db.doc(`marketplace_trips/${d.id}`).get()]);
        await notifyDrivers(d.id, b.data() ?? {}, (m.data()?.priorityCard ?? {}) as Record<string, unknown>, fresh.openIds, 'open', fresh.cycle, 0, fresh.vendorPartnerIds);
        await d.ref.update({ notified2At: Timestamp.now() });
      }
    } catch (err) {
      console.warn('priority sweep failed', d.id, err);
    }
  }
  const unclosed = await db.collection(DISPATCH).where('offersClosed', '==', false).limit(50).get();
  for (const d of unclosed.docs) {
    if (Date.now() - started > budgetMs) break;
    if (OPEN_STATES.includes(d.data().state)) continue;
    await closeOffers(d.id, d.data().cycle, d.data().state).catch(() => null);
    closed++;
  }
  return { checked: open.size, advanced, closed };
}

// ── Admin: settings and preview ────────────────────────────────────────────

export const savePriorityDispatchSettings = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'pricing');
  requireAction(actor, 'Settings', 'edit');
  const v = P.validatePrioritySettings(request.data?.settings);
  if (!v.ok) throw new HttpsError('invalid-argument', v.error);
  const reason = text(request.data?.reason, 300);
  if (reason.length < 5) throw new HttpsError('invalid-argument', 'Give the reason for this change (at least 5 characters). It is kept in the history.');
  const ref = db.doc(CONFIG_DOC);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const before = P.prioritySettingsOf(snap.data());
    if (typeof request.data?.expectedVersion === 'number' && request.data.expectedVersion !== before.version) {
      throw new HttpsError('failed-precondition', 'Driver priority settings were changed by someone else. Reload and review them before saving.');
    }
    const version = before.version + 1;
    const stamp = FieldValue.serverTimestamp();
    tx.set(ref, { ...v.value, version, updatedBy: actor.uid, updatedByName: actor.name, updatedAt: stamp, reason });
    tx.create(db.collection(CONFIG_HISTORY).doc(), { version, previous: before, next: { ...v.value, version }, reason, by: actor.uid, byName: actor.name, at: stamp });
    auditInTx(tx, { action: 'priority_dispatch_settings_saved', entity: 'settings', entityId: 'dispatch_config.priority', performedBy: actor.uid, performedByName: actor.name, role: 'admin', previous: before, next: { ...v.value, version }, reason });
    return { version };
  });
});

/** The eligible drivers, their score breakdown and the first group for one booking. Writes nothing; never publishes. */
export const previewPriorityRanking = onCall({ timeoutSeconds: 60 }, async (request) => {
  await requirePermission(request.auth, 'operations');
  const value = text(request.data?.booking, 128);
  if (!value) throw new HttpsError('invalid-argument', 'Enter the booking code or ID.');
  const byCode = await db.collection('bookings').where('bookingId', '==', value).limit(2).get();
  if (byCode.size > 1) throw new HttpsError('failed-precondition', 'Duplicate booking code. Use the document ID.');
  const bookingId = byCode.empty ? idOf(value, 'booking') : byCode.docs[0].id;
  const [bSnap, mSnap, saved] = await Promise.all([db.doc(`bookings/${bookingId}`).get(), db.doc(`marketplace_trips/${bookingId}`).get(), loadPrioritySettings()]);
  if (!bSnap.exists) throw new HttpsError('not-found', 'Booking not found.');
  let settings = saved;
  if (request.data?.settings !== undefined) {
    const v = P.validatePrioritySettings(request.data.settings);
    if (!v.ok) throw new HttpsError('invalid-argument', v.error);
    settings = { ...v.value, version: saved.version };
  }
  const b = bSnap.data()!;
  // Whom the preview ranks: as asked, else the published offer's audience, else the publish default (All eligible partners).
  const asked = request.data?.audience;
  const audience = asked === 'all' || asked === 'drivers' ? asked : mSnap.data()?.audience === 'drivers' ? 'drivers' : 'all';
  const r = await rankForBooking(bookingId, b, { ...(mSnap.data() ?? {}), audience }, settings);
  return {
    bookingId, bookingCode: codeOf(b, bookingId), audience: r.audience, service: r.service, serviceLabel: P.PRIORITY_SERVICE_LABEL[r.service], enabled: settings.services[r.service].enabled,
    requireOnline: r.requireOnline, groupSize: settings.groupSize, firstStageSeconds: settings.firstStageSeconds, settingsVersion: settings.version,
    eligible: r.eligible.map(rankRow), group: r.group.map((c) => c.driverId), excluded: r.excluded,
  };
});

// ── Driver activity: heartbeats ────────────────────────────────────────────

/** The driver app's heartbeat (about once a minute while it is open). The state is read on the server, never taken from the app. */
export const driverActivityPing = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const d = (await db.doc(`drivers/${uid}`).get()).data();
  if (!d) throw new HttpsError('permission-denied', 'Only a driver account records duty time.');
  const nowMs = Date.now();
  const [held, shifts, cfg] = await Promise.all([
    db.collection('bookings').where('assignedDriverId', '==', uid).where('status', 'in', ['Assigned', 'Ongoing']).get(),
    db.collection('local_shifts').where('driverId', '==', uid).where('status', '==', 'Active').limit(1).get(),
    loadPrioritySettings(),
  ]);
  const onTrip = held.docs.some((x) => x.data().status === 'Ongoing' || tripSubStatusOf(x.data()) !== 'Not Started');
  const shift = shifts.docs[0]?.data();
  const localShift = shift ? { active: !shift.paused && !shift.endRequestedAt && (millisOf(shift.endsAt) ?? 0) > nowMs } : null;
  const state = P.activityStateOf({ online: ONLINE.includes(String(d.presenceStatus)) || !!localShift?.active, onTrip, accountActive: accountActive(d), localShift });
  const ref = db.doc(`${ACTIVITY}/${uid}`);
  const credited = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() ?? {};
    const { record, creditedMs } = P.creditHeartbeat({ lastBeatMs: Number(cur.lastBeatMs) || 0, lastState: cur.lastState ?? null, days: cur.days ?? {} }, nowMs, state, cfg.staleSeconds);
    tx.set(ref, { ...cur, ...record, driverId: uid, updatedAt: Timestamp.fromMillis(nowMs) });
    return creditedMs;
  });
  return { ok: true, state, creditedSeconds: Math.round(credited / 1000), nextInSeconds: 60 };
});

// ── Admin: Drivers → Activity & Ratings ────────────────────────────────────

export const getDriverActivity = onCall({ timeoutSeconds: 60 }, async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper && !admin.permissions.includes('people') && !admin.permissions.includes('operations')) throw new HttpsError('permission-denied', 'Driver activity needs people or operations access.');
  const driverId = request.data?.driverId ? idOf(request.data.driverId, 'driver') : '';
  const s = await loadPrioritySettings();
  const nowMs = Date.now();
  const drivers = driverId
    ? [await db.doc(`drivers/${driverId}`).get()].filter((x) => x.exists)
    : (await db.collection('drivers').where('status', '==', 'Approved').limit(500).get()).docs;
  if (driverId && !drivers.length) throw new HttpsError('not-found', 'Driver not found.');
  const since = (days: number) => Timestamp.fromMillis(nowMs - days * P.DAY_MS);
  const [activity, tripsSnap, ratingsSnap] = await Promise.all([
    drivers.length ? db.getAll(...drivers.map((x) => db.doc(`${ACTIVITY}/${x.id}`))) : Promise.resolve([]),
    driverId
      ? db.collection('bookings').where('assignedDriverId', '==', driverId).where('status', '==', 'Completed').limit(2000).get()
      : db.collection('bookings').where('status', '==', 'Completed').where('completedAt', '>=', since(s.lookbackDays.trips)).limit(10000).get(),
    driverId ? db.collection('driverRatings').where('driverId', '==', driverId).limit(500).get() : db.collection('driverRatings').where('createdAt', '>=', since(s.lookbackDays.rating)).limit(10000).get(),
  ]);
  const actById = new Map(activity.map((a) => [a.id, a.data()]));
  const tripSince = nowMs - s.lookbackDays.trips * P.DAY_MS;
  const trips = new Map<string, number>();
  for (const t of tripsSnap.docs) {
    const x = t.data();
    const at = millisOf(x.completedAt) ?? millisOf(x.tripEndedAt);
    if (x.status === 'Completed' && at !== null && at >= tripSince && text(x.assignedDriverId)) trips.set(x.assignedDriverId, (trips.get(x.assignedDriverId) ?? 0) + 1);
  }
  const ratingSince = nowMs - s.lookbackDays.rating * P.DAY_MS;
  const counted = new Map<string, { sum: number; count: number }>();
  for (const r of ratingsSnap.docs) {
    const x = r.data();
    const at = millisOf(x.createdAt);
    if (at === null || at < ratingSince || x.excludedFromScore === true || !Number.isInteger(x.stars)) continue;
    const c = counted.get(x.driverId) ?? { sum: 0, count: 0 };
    counted.set(x.driverId, { sum: c.sum + x.stars, count: c.count + 1 });
  }
  const rows = drivers.map((snap) => {
    const d = snap.data()!;
    const act = actById.get(snap.id);
    const week = P.hoursSummary(act?.days, nowMs, s.lookbackDays.hours, s.dailyCapHours);
    const month = P.hoursSummary(act?.days, nowMs, 30, s.dailyCapHours);
    const r = counted.get(snap.id) ?? { sum: 0, count: 0 };
    const score = P.priorityScore({ completedTrips: trips.get(snap.id) ?? 0, eligibleHours: week.eligible, ratingSum: r.sum, ratingCount: r.count }, s);
    const ratingCount = Number(d.ratingCount) || 0;
    return {
      driverId: snap.id, name: text(d.name) || 'Driver', phone: text(d.phone, 20), vendorId: text(d.vendorId), vendorName: text(d.vendorName), presenceStatus: text(d.presenceStatus) || 'Offline',
      lastBeatMs: Number(act?.lastBeatMs) || null, lastOfferedAtMs: typeof act?.lastOfferedAtMs === 'number' ? act.lastOfferedAtMs : null,
      hours: { week, month }, completedTrips: trips.get(snap.id) ?? 0,
      // The real average customers gave (driver profile), never the adjusted value the score uses.
      actualRating: ratingCount > 0 && typeof d.rating === 'number' ? d.rating : null, reviewCount: ratingCount,
      scoreRatings: r.count, score: rankRow({ kind: 'driver', driverId: snap.id, name: text(d.name), vendorId: text(d.vendorId), vehicleNumber: text(d.assignedVehicleNumber || d.vehicleNumber, 20), score: score.total, breakdown: score, reliability: null, lastOfferedAtMs: null, online: false, awayKm: null }, 0),
    };
  });
  const ratings = driverId
    ? ratingsSnap.docs.map((x) => {
      const r = x.data();
      return {
        id: x.id, bookingId: text(r.bookingId), tripCode: text(r.tripCode), stars: Number(r.stars) || 0, createdAtMs: millisOf(r.createdAt), source: text(r.source),
        feedback: text(r.feedback, 600) || text(r.comment, 600), reason: text(r.reason), tags: Array.isArray(r.tags) ? r.tags.slice(0, 8) : [],
        excludedFromScore: r.excludedFromScore === true, exclusion: r.scoreExclusion ?? null, customerName: text(r.customerName, 80),
      };
    }).sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0))
    : [];
  return { nowMs, settingsVersion: s.version, lookbackDays: s.lookbackDays, dailyCapHours: s.dailyCapHours, rows, ratings };
});

/** Leave a review out of the priority score (or put it back), with the reason kept on the review and in the audit log. */
export const setRatingScoreExclusion = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'engagement');
  requireAction(admin, 'Support', 'edit');
  const ratingId = idOf(request.data?.ratingId, 'rating');
  const excluded = request.data?.excluded === true;
  const reason = text(request.data?.reason, 300);
  if (reason.length < 5) throw new HttpsError('invalid-argument', 'Give the reason (at least 5 characters). It is kept with the review.');
  const ref = db.doc(`driverRatings/${ratingId}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = snap.data();
    if (!snap.exists || !r) throw new HttpsError('not-found', 'This review does not exist.');
    if ((r.excludedFromScore === true) === excluded) throw new HttpsError('failed-precondition', excluded ? 'This review is already left out of the score.' : 'This review already counts in the score.');
    const entry = { excluded, reason, by: admin.uid, byName: admin.name, at: Timestamp.now() };
    tx.update(ref, { excludedFromScore: excluded, scoreExclusion: entry, scoreExclusionHistory: [...(Array.isArray(r.scoreExclusionHistory) ? r.scoreExclusionHistory : []).slice(-19), entry] });
    auditInTx(tx, {
      action: excluded ? 'driver_rating_excluded_from_score' : 'driver_rating_included_in_score', entity: 'driver_rating', entityId: ratingId,
      performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: { excludedFromScore: r.excludedFromScore === true }, next: { excludedFromScore: excluded },
      reason, bookingId: text(r.bookingId) || undefined, meta: { driverId: text(r.driverId), stars: r.stars },
    });
  });
  return { ok: true };
});
