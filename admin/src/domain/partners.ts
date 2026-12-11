/**
 * Master Admin partner registry vocabulary for Driver Partners, Vendor Drivers, Vendors and
 * Vehicles: approval (what the office decided about the application) and account status (whether
 * the ID may take new duties) are separate, each change is kept in a history list.
 *
 * Stored records predate these fields, so approval / account are derived from the existing
 * status fields when the new ones are absent. Writes keep the existing fields in step because the
 * server's eligibility checks (approved status, fleetStatus) read those.
 */
import { arrayUnion, deleteField, doc, serverTimestamp, Timestamp, updateDoc, addDoc, collection, getDoc, getDocs, query, where, writeBatch } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { normalizeVendorStatus } from "../utils/vendorStatus";
import { notifyPartner as sendPartnerNotice } from "../services/partnerNotices";
import { VehicleActionError, activeTripFor, formatRegNumber, mapVehicle, regKey, validateRegNumber } from "../services/vehicleService";
import { ActionError, callFunction } from "../services/callables";
import { formatName } from "./names";
import type { Booking, Vehicle } from "../types";
import { addSignupVehicles, type SignupVehicle } from "../services/signupVehicles";

export type PartnerKind = "driver" | "vendor-driver" | "vendor" | "vehicle";
export const APPROVALS = ["Unapproved", "Changes requested", "Approved", "Rejected", "Incomplete"] as const;
export type Approval = (typeof APPROVALS)[number];
export const ACCOUNTS = ["Active", "Suspended", "Reactivation pending", "Inactive", "Dispute hold", "Permanent block", "Closed"] as const;
export type Account = (typeof ACCOUNTS)[number];
export const DURATIONS = [["1 day", 1], ["1 week", 7], ["1 month", 30], ["Custom", 0]] as const;
export type AccountAction = "Suspend ID" | "Mark inactive" | "Permanent block" | "Open dispute" | "Reactivate ID" | "Resolve dispute";

/** What the office decided about one uploaded file. The vendor app shows it beside that document. */
export interface DocVerdict {
  url: string;
  ok: boolean;
  why: string;
  /** The expiry date that was checked: changing it needs a new check. */
  expiry: string;
  /** Which paper it is, so a later upload in its place is known as a re-upload. */
  slot: string;
}

export interface HistoryEntry {
  documents?: DocVerdict[];
  action: string;
  from?: string;
  to?: string;
  reason?: string;
  remarks?: string;
  until?: string;
  byName: string;
  at: Timestamp;
}

export type Raw = Record<string, unknown> & { id: string };

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function approvalOf(kind: PartnerKind, r: Raw): Approval {
  const stored = str(r.approvalStatus);
  if ((APPROVALS as readonly string[]).includes(stored)) return stored as Approval;
  if (kind === "vendor") {
    switch (normalizeVendorStatus(r as { status?: unknown; submittedAt?: unknown })) {
      case "APPROVED":
      case "SUSPENDED": return "Approved";
      case "CHANGES_REQUESTED": return "Changes requested";
      case "REJECTED": return "Rejected";
      case "INCOMPLETE": return "Incomplete";
      default: return "Unapproved";
    }
  }
  if (kind === "vehicle") {
    const d = str(r.docStatus);
    if (/approved|verified/i.test(d)) return "Approved";
    if (/reject/i.test(d)) return "Rejected";
    if (!str(r.vehicleNumber) && !str(r.number)) return "Incomplete";
    return "Unapproved";
  }
  const s = str(r.status);
  if (s === "Approved" || s === "Suspended") return "Approved";
  if (s === "Rejected") return "Rejected";
  if (str(r.docStatus) === "Rejected") return "Changes requested";
  if (!str(r.licenseNumber) && !(r.licenseInfo && typeof r.licenseInfo === "object")) return "Incomplete";
  return "Unapproved";
}

export function accountOf(kind: PartnerKind, r: Raw): Account {
  const stored = str(r.accountStatus);
  if ((ACCOUNTS as readonly string[]).includes(stored)) return stored as Account;
  if (kind === "vendor") return normalizeVendorStatus(r as { status?: unknown; submittedAt?: unknown }) === "SUSPENDED" ? "Suspended" : "Active";
  if (kind === "vehicle") {
    const s = str(r.status);
    if (/suspend/i.test(s)) return "Suspended";
    // Maintenance ("Under repair") is the vehicle's service status, not an account hold.
    if (/inactive/i.test(s)) return "Inactive";
    return "Active";
  }
  if (str(r.status) === "Suspended" || str(r.fleetStatus) === "Suspended") return "Suspended";
  if (str(r.fleetStatus) === "Inactive") return "Inactive";
  return "Active";
}

export const disputeOf = (r: Raw) => str(r.disputeStatus) || "None";
export const isHold = (a: Account) => a !== "Active";

const who = () => auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff";
const colOf = (kind: PartnerKind) => (kind === "vendor" ? "vendors" : kind === "vehicle" ? "vehicles" : "drivers");

/** Fields the server and partner apps already read, kept in step with the account status. */
function legacyAccountFields(kind: PartnerKind, approval: Approval, account: Account): Record<string, unknown> {
  const hold = isHold(account);
  if (kind === "vendor") return { status: hold ? "SUSPENDED" : approval === "Approved" ? "APPROVED" : undefined };
  if (kind === "vehicle") return { status: hold ? "Inactive" : "Active" };
  return { fleetStatus: hold ? "Suspended" : "Active", status: hold ? "Suspended" : approval === "Approved" ? "Approved" : undefined, ...(hold ? { presenceStatus: "Offline" } : {}) };
}

function clean(o: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

/** The documents the office rejected, which the partner has to upload again. */
export interface Reupload {
  /** Names as the reviewer saw them, e.g. "Insurance" or "Permit (TN01AB1234)". */
  docs: string[];
  /** Vendor applications: the parts of the form the vendor app opens for correction. */
  sections?: ("documents" | "fleet")[];
}

async function notifyPartner(kind: PartnerKind, r: Raw, title: string, message: string, reupload?: Reupload) {
  const warning = /reject|suspend|block|hold|change/i.test(title);
  // The documents lead both lines, so they stay readable when a long message is cut short.
  const names = reupload?.docs.join(", ");
  const send = (audience: "driver" | "vendor", id: string, about: string) =>
    sendPartnerNotice(audience, id, {
      title: `${about}${names ? `Re-upload: ${names}` : title}`,
      message: names ? `${title}. Please re-upload: ${names}.\n${message}` : message,
      category: "approvals",
      severity: warning ? "warning" : "success",
    });
  if (kind === "vehicle") {
    // A vehicle has no app of its own: its vendor, or the paired owner-driver, is told when something must be fixed.
    if (!warning) return;
    const plate = str(r.vehicleNumber) || str(r.number) || "Vehicle";
    const about = names ? `${plate} · ` : `${plate}: `;
    if (str(r.vendorId)) await send("vendor", str(r.vendorId), about);
    else if (str(r.assignedDriverId)) await send("driver", str(r.assignedDriverId), about);
    return;
  }
  await send(kind === "vendor" ? "vendor" : "driver", r.id, "");
  // The vendor looks after their own drivers' papers, so they hear what is wrong too.
  if (kind === "vendor-driver" && names && str(r.vendorId)) await send("vendor", str(r.vendorId), `${str(r.name) || "Driver"} · `);
}

/**
 * An already-approved driver sent new documents that the office does not accept: the documents are rejected with the
 * reason, while the account itself keeps working (same as the KYC review desk).
 */
export async function rejectDriverDocuments(kind: "driver" | "vendor-driver", r: Raw, reason: string, reupload?: Reupload, verdicts?: DocVerdict[]) {
  const entry: HistoryEntry = { action: "Documents rejected", from: "Approved", to: "Approved", reason, byName: who(), at: Timestamp.now(), ...(verdicts?.length ? { documents: verdicts } : {}) };
  await updateDoc(doc(db, colOf(kind), r.id), { docStatus: "Rejected", rejectionReason: reason, reviewedAt: new Date().toISOString(), approvalHistory: arrayUnion(entry), updatedAt: serverTimestamp() });
  await notifyPartner(kind, r, "Document update rejected", reason, reupload?.docs.length ? reupload : undefined);
}

/**
 * Who already has this registration number: a vehicle record of a vendor, or one paired with a different driver. A number
 * can belong to one partner only, so an owner-driver is not paired until the office has corrected whichever record is wrong.
 */
export function plateHolder(driverId: string, plate: string, vehicles: readonly object[]): { vehicleId: string; holder: string } | null {
  const key = regKey(plate);
  if (!key) return null;
  for (const record of vehicles) {
    const v = record as Record<string, unknown>;
    if (regKey(str(v.vehicleNumber) || str(v.number)) !== key) continue;
    const vendorId = str(v.vendorId);
    const pairedWith = str(v.assignedDriverId);
    if (!vendorId && (!pairedWith || pairedWith === driverId)) continue;
    const driver = pairedWith && pairedWith !== driverId ? `driver ${str(v.assignedDriverName) || "(name not recorded)"}` : "";
    const holder = vendorId ? [`Nesam partner ${str(v.vendorName) || "(name not recorded)"}`, driver].filter(Boolean).join(" · ") : driver;
    return { vehicleId: str(v.id), holder };
  }
  return null;
}

/**
 * An owner-driver registers with their vehicle, but it is kept on the driver record (vehicleInfo), not as a vehicle record, and
 * a duty needs an approved vehicle record paired with the driver. On approval it is made from the registration and paired, with
 * its documents Pending: the office approves them in Verification, then duties unlock. A free owner-driver vehicle with the same
 * number is paired instead of a duplicate. Never throws: returns a line for the office, or null when there is nothing to do.
 */
export async function attachRegisteredVehicle(r: Raw): Promise<string | null> {
  if (str(r.vendorId) || str(r.assignedVehicleId)) return null;
  const info = (r.vehicleInfo && typeof r.vehicleInfo === "object" ? r.vehicleInfo : {}) as Record<string, unknown>;
  const typed = str(info.vehicleNumber) || str(r.vehicleNumber);
  if (!regKey(typed)) return null;
  const number = formatRegNumber(typed);
  try {
    const all = await getDocs(collection(db, "vehicles"));
    // Every record with this number is checked, so a free duplicate never gets round another partner's record.
    const taken = plateHolder(r.id, number, all.docs.map((d) => ({ ...d.data(), id: d.id })));
    if (taken) return `Vehicle ${number} is already registered to another partner: ${taken.holder}. Correct it in Vehicles before pairing this driver.`;
    // The server makes or pairs the vehicle record: one registration number has one Car ID.
    const done = await callFunction<{ driverId: string }, { added: boolean; paired: boolean }>("attachDriverVehicle", { driverId: r.id });
    if (!done.paired) return null;
    return `Vehicle ${number} ${done.added ? "added" : "paired"}. Approve its documents in Verification to unlock duties.`;
  } catch (e) {
    const why = e instanceof ActionError ? `${e.message} ` : "";
    return `The vehicle ${number} could not be added automatically. ${why}Add it in Vehicles and pair this driver.`;
  }
}

export type OwnVehicleState = "not-linked" | "record-missing" | "pending" | "rejected" | "approved";

/**
 * Whether an owner-driver can take duties with their vehicle. The registration number kept on the driver record is only what
 * they typed at registration: duties need a vehicle record paired with the driver, with its documents approved.
 */
export function ownVehicleState(driver: Raw, vehicles: ReadonlyMap<string, { docStatus?: unknown }>): OwnVehicleState {
  const id = str(driver.assignedVehicleId);
  if (!id) return "not-linked";
  const v = vehicles.get(id);
  if (!v) return "record-missing";
  return v.docStatus === "Approved" ? "approved" : v.docStatus === "Rejected" ? "rejected" : "pending";
}

/** On approval a partner's sign-up vehicles go into the fleet. Never throws: returns a line for the office, or null. */
async function listSignupVehicles(r: Raw): Promise<string | null> {
  const fleet = (r.fleet && typeof r.fleet === "object" ? r.fleet : {}) as { vehicles?: SignupVehicle[] };
  if (!fleet.vehicles?.length) return null;
  const business = (r.business && typeof r.business === "object" ? r.business : {}) as Record<string, unknown>;
  try {
    const { added, failed } = await addSignupVehicles(r.id, str(business.businessName) || str(r.companyName), fleet.vehicles);
    if (failed.length) return `Not added to the fleet: ${failed.join("; ")}`;
    return added.length ? `Vehicle ${added.join(", ")} added to the fleet. Set the category and approve it in Verification.` : null;
  } catch {
    return "The sign-up vehicles could not be added to the fleet. Add them in Vehicles.";
  }
}

/** Returns a line for the office when approving a partner also added (or could not add) their vehicle. */
export async function decideApproval(kind: PartnerKind, r: Raw, decision: Approval, reason: string, reupload?: Reupload, verdicts?: DocVerdict[]): Promise<string | null> {
  const again = decision !== "Approved" && reupload?.docs.length ? reupload : undefined;
  const from = approvalOf(kind, r);
  const entry: HistoryEntry = { action: `Approval: ${decision}`, from, to: decision, reason, byName: who(), at: Timestamp.now(), ...(verdicts?.length ? { documents: verdicts } : {}) };
  const base: Record<string, unknown> = { approvalStatus: decision, approvalHistory: arrayUnion(entry), updatedAt: serverTimestamp() };
  if (kind === "vendor") {
    const status = { Approved: "APPROVED", "Changes requested": "CHANGES_REQUESTED", Rejected: "REJECTED", Incomplete: "INCOMPLETE", Unapproved: "PENDING_APPROVAL" }[decision];
    Object.assign(base, {
      status: isHold(accountOf(kind, r)) && decision === "Approved" ? "SUSPENDED" : status, verified: decision === "Approved",
      review: { action: decision, note: reason, reviewedAt: serverTimestamp(), reviewedBy: auth.currentUser?.uid ?? "", reviewedByEmail: auth.currentUser?.email ?? "", flaggedSections: again?.sections ?? [] },
      ...(decision === "Approved" ? { approvedAt: serverTimestamp() } : {}),
    });
  } else if (kind === "vehicle") {
    // With a rejected document the partner app has to show "Documents rejected" and offer the upload again.
    Object.assign(base, { docStatus: decision === "Approved" ? "Approved" : decision === "Rejected" || again ? "Rejected" : "Pending", rejectionReason: decision === "Approved" ? "" : reason });
  } else {
    const hold = isHold(accountOf(kind, r));
    Object.assign(base, {
      status: hold ? "Suspended" : decision === "Approved" ? "Approved" : decision === "Rejected" ? "Rejected" : "Pending",
      docStatus: decision === "Approved" ? "Approved" : decision === "Changes requested" || decision === "Rejected" ? "Rejected" : "Pending",
      verified: decision === "Approved", rejectionReason: decision === "Approved" ? "" : reason, reviewedAt: new Date().toISOString(),
      // The licence date the office has now seen: duty checks use it while a newer upload waits for review (DVF-01).
      ...(decision === "Approved" ? { approvedAt: new Date().toISOString() } : {}),
    });
  }
  await updateDoc(doc(db, colOf(kind), r.id), base);
  // DVF-01: the licence date the office has now seen, written on its own and best-effort. Rules older than Phase 0 do not
  // know the field; the server's hourly expiry job fills it in anyway, so the approval itself never depends on this write.
  if (decision === "Approved" && kind !== "vendor" && kind !== "vehicle" && r.licenseExpiry !== undefined) {
    await updateDoc(doc(db, colOf(kind), r.id), { verifiedLicenseExpiry: r.licenseExpiry }).catch(() => undefined);
  }
  const titles: Record<Approval, string> = { Approved: "Account approved", "Changes requested": "Application needs changes", Rejected: "Application rejected", Incomplete: "Application incomplete", Unapproved: "Application under review" };
  await notifyPartner(kind, r, titles[decision], reason || (decision === "Approved" ? "Your Nesam partner account is approved." : "Open the app to see what to update."), again);
  if (decision !== "Approved") return null;
  return kind === "driver" ? attachRegisteredVehicle(r) : kind === "vendor" ? listSignupVehicles(r) : null;
}

export async function changeAccount(kind: PartnerKind, r: Raw, action: AccountAction, p: { reason: string; remarks: string; until?: Date | null; handler?: string; holdDuties?: boolean }) {
  const approval = approvalOf(kind, r);
  const from = accountOf(kind, r);
  const to: Account =
    action === "Suspend ID" ? "Suspended"
    : action === "Mark inactive" ? "Inactive"
    : action === "Permanent block" ? "Permanent block"
    : action === "Open dispute" ? (p.holdDuties ? "Dispute hold" : from)
    : "Active";
  const dispute = action === "Open dispute" ? "Open" : action === "Resolve dispute" ? "Resolved" : undefined;
  const entry: HistoryEntry = {
    action, from, to, reason: p.reason, remarks: p.remarks, byName: who(), at: Timestamp.now(),
    ...(p.until ? { until: p.until.toISOString() } : {}),
  };
  await updateDoc(doc(db, colOf(kind), r.id), clean({
    accountStatus: to, ...(dispute ? { disputeStatus: dispute, disputeHandler: p.handler ?? who() } : {}),
    holdUntil: p.until ? Timestamp.fromDate(p.until) : null, statusHistory: arrayUnion(entry), updatedAt: serverTimestamp(),
    ...legacyAccountFields(kind, approval, to),
    // A vehicle under repair stays under repair when a dispute is opened or resolved; only Reactivate ID puts it back in service.
    ...(kind === "vehicle" && to === "Active" && str(r.status) === "Maintenance" && action !== "Reactivate ID" ? { status: "Maintenance" } : {}),
  }));
  if (from !== to && kind !== "vehicle") await notifyPartner(kind, r, to === "Active" ? "Account reactivated" : `Account ${to.toLowerCase()}`, p.reason);
  if (from !== to) await queueAccountNotice(kind, r, to, p.reason, p.until ?? null);
}

/** Suspension / reactivation email for the Communication › Account notices queue. */
async function queueAccountNotice(kind: PartnerKind, r: Raw, to: Account, reason: string, until: Date | null) {
  const email = str(r.email).trim();
  const name = str(r.companyName) || str(r.name) || str(r.registrationNumber) || r.id;
  const reactivated = to === "Active";
  const subject = reactivated ? "Your NESAM account is active again" : `Your NESAM account is ${to.toLowerCase()}`;
  const body = reactivated
    ? `Hello ${name}, your NESAM account has been reactivated. You can take new duties again. Reason: ${reason}.`
    : `Hello ${name}, your NESAM account status is now ${to}${until ? ` until ${until.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}` : ""}. Reason: ${reason}. Please contact the NESAM office for help.`;
  await addDoc(collection(db, "account_notices"), {
    entity: r.id, entityKind: kind, name, to: email, subject, body, accountStatus: to,
    status: email ? "Queued" : "Email not supplied", createdBy: auth.currentUser?.uid ?? "", createdByName: who(), at: serverTimestamp(),
  }).catch(() => undefined);
}

export async function editPartnerProfile(kind: PartnerKind, id: string, patch: Record<string, unknown>, note: string) {
  const named = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, (k === "name" || k === "companyName") && typeof v === "string" ? formatName(v) : v]));
  await updateDoc(doc(db, colOf(kind), id), { ...named, statusHistory: arrayUnion({ action: "Profile edited", reason: note, byName: who(), at: Timestamp.now() }), updatedAt: serverTimestamp() });
}

// ── Vehicle controls (the vendor app has no service status or remove: the office does both) ──

/** Under repair (no new duties) or back in service. The account status is separate and is not touched. */
export async function setVehicleRepair(r: Raw, underRepair: boolean, reason: string, bookings: Booking[]) {
  const trip = underRepair ? activeTripFor(mapVehicle(r as unknown as Vehicle), bookings) : null;
  if (trip) throw new VehicleActionError(`This vehicle is on duty ${trip.bookingId || trip.id}. Reassign that duty or wait for it to end.`);
  const entry: HistoryEntry = {
    action: underRepair ? "Marked under repair" : "Back in service", from: underRepair ? "In service" : "Under repair", to: underRepair ? "Under repair" : "In service",
    reason, byName: who(), at: Timestamp.now(),
  };
  await updateDoc(doc(db, "vehicles", r.id), { status: underRepair ? "Maintenance" : "Active", statusHistory: arrayUnion(entry), updatedAt: serverTimestamp() });
}

/** Corrects a wrongly typed registration number, here and on the drivers paired with the vehicle. Earlier bookings keep the old one. */
export async function correctVehicleNumber(r: Raw, number: string, reason: string, _drivers: readonly { id: string; assignedVehicleId?: string }[], bookings: Booking[]) {
  const invalid = validateRegNumber(number);
  if (invalid) throw new VehicleActionError(invalid);
  const current = mapVehicle(r as unknown as Vehicle);
  const oldKey = regKey(current.vehicleNumber);
  const newKey = regKey(number);
  if (newKey === oldKey) throw new VehicleActionError("This is already the vehicle's number.");
  const trip = activeTripFor(current, bookings);
  if (trip) throw new VehicleActionError(`This vehicle is on duty ${trip.bookingId || trip.id}. Change the number after that duty ends.`);
  const all = await getDocs(collection(db, "vehicles"));
  if (all.docs.some((d) => d.id !== r.id && regKey(str(d.data().vehicleNumber) || str(d.data().number)) === newKey)) {
    throw new VehicleActionError(`${formatRegNumber(number)} is already on another vehicle record. Open that record first.`);
  }
  // The server writes the number, here and on the paired drivers, and keeps one Car ID per registration number.
  try {
    await callFunction("changeVehicleNumber", { vehicleId: r.id, vehicleNumber: formatRegNumber(number), mode: "correction", reason });
  } catch (e) {
    if (e instanceof ActionError) throw new VehicleActionError(e.message);
    throw e;
  }
}

/** Deletes a vehicle record (sold, or added by mistake) and unpairs its driver in the same write. */
export async function removeVehicleRecord(r: Raw, drivers: readonly { id: string; assignedVehicleId?: string }[], bookings: Booking[]) {
  const trip = activeTripFor(mapVehicle(r as unknown as Vehicle), bookings);
  if (trip) throw new VehicleActionError(`This vehicle is on duty ${trip.bookingId || trip.id} and cannot be removed.`);
  const batch = writeBatch(db);
  for (const d of drivers) if (d.assignedVehicleId === r.id) batch.update(doc(db, "drivers", d.id), { assignedVehicleId: "", assignedVehicleNumber: "", updatedAt: serverTimestamp() });
  batch.delete(doc(db, "vehicles", r.id));
  await batch.commit();
}

/** Moves a driver or vehicle to another vendor (or out of one). Earlier trips stay with the old partner. */
export async function transferAttachment(kind: "driver" | "vendor-driver" | "vehicle", id: string, toVendor: { id: string; name: string } | null, reason: string, reference: string) {
  const entry = { action: `Transferred to ${toVendor?.name ?? "Nesam Driver (own vehicle)"}`, reason, remarks: reference, byName: who(), at: Timestamp.now() };
  const subject = doc(db, colOf(kind), id);
  const current = (await getDoc(subject)).data() ?? {};
  const isVehicle = kind === "vehicle";
  // As with the partner's OTP move on the server: a move releases the vehicle ↔ driver pairing on both records.
  const pairedId = str(current.vendorId) !== (toVendor?.id ?? "") ? str(isVehicle ? current.assignedDriverId : current.assignedVehicleId) : "";
  const paired = pairedId ? doc(db, isVehicle ? "drivers" : "vehicles", pairedId) : null;
  const other = paired ? (await getDoc(paired)).data() : undefined;
  const batch = writeBatch(db);
  if (paired && str(other?.[isVehicle ? "assignedVehicleId" : "assignedDriverId"]) === id) {
    batch.update(paired, { ...(isVehicle ? { assignedVehicleId: "", assignedVehicleNumber: "" } : { assignedDriverId: "", assignedDriverName: "" }), updatedAt: serverTimestamp() });
  }
  batch.update(subject, {
    ...(pairedId ? (isVehicle ? { assignedDriverId: "", assignedDriverName: "" } : { assignedVehicleId: "", assignedVehicleNumber: "" }) : {}),
    vendorId: toVendor?.id ?? "", ...(kind === "vehicle" ? { vendorName: toVendor?.name ?? "" } : { vendor: toVendor?.name ?? null }),
    statusHistory: arrayUnion(entry), transfers: arrayUnion({ to: toVendor?.name ?? "Nesam Driver", toId: toVendor?.id ?? "", reason, reference, byName: who(), at: Timestamp.now() }),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

/**
 * Converts a driver between a Nesam Driver (own account, own wallet) and a Fleet Driver (employed by a Nesam partner). Office
 * only. Same ID, sign-in and history; nothing is moved. It is refused while anything is still open, so no money or duty is
 * left half-way: an assigned or running duty, an active local duty, an open penalty, or any wallet balance.
 * `toVendor` null makes the driver a Nesam Driver.
 */
export async function convertDriverAccount(driverId: string, toVendor: { id: string; name: string } | null, reason: string) {
  const ref = doc(db, "drivers", driverId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new ActionError("This driver no longer exists.");
  const cur = snap.data();
  const fromId = str(cur.vendorId);
  if ((toVendor?.id ?? "") === fromId) throw new ActionError(toVendor ? "This driver is already in that fleet." : "This driver is already a Nesam Driver.");
  const [duties, shifts, penalties, wallet] = await Promise.all([
    getDocs(query(collection(db, "bookings"), where("assignedDriverId", "==", driverId), where("status", "in", ["Assigned", "Ongoing"]))),
    getDocs(query(collection(db, "local_shifts"), where("driverId", "==", driverId), where("status", "==", "Active"))),
    getDocs(query(collection(db, "penalties"), where("driverId", "==", driverId))),
    getDoc(doc(db, "wallets", `driver_${driverId}`)),
  ]);
  const blockers: string[] = [];
  if (!duties.empty) blockers.push(`${duties.size} assigned or running ${duties.size === 1 ? "duty" : "duties"}`);
  if (!shifts.empty) blockers.push("a local duty that is still on");
  const open = penalties.docs.filter((d) => ["Pending", "Acknowledged", "Disputed", "Applied"].includes(str(d.data().status))).length;
  if (open) blockers.push(`${open} open ${open === 1 ? "penalty" : "penalties"}`);
  const w = wallet.data() ?? {};
  const held = ["available", "pending", "reserved"].some((k) => Math.abs(Number(w[k]) || 0) >= 0.5);
  if (held) blockers.push("a wallet balance (settle it, or adjust it to zero, first)");
  if (blockers.length) throw new ActionError(`Cannot convert yet: ${blockers.join(", ")}.`);

  const label = toVendor ? `Fleet Driver of ${toVendor.name}` : "Nesam Driver";
  const batch = writeBatch(db);
  // A vehicle paired under the old arrangement is released on both records.
  const pairedId = str(cur.assignedVehicleId);
  if (pairedId) {
    const paired = doc(db, "vehicles", pairedId);
    if (str((await getDoc(paired)).data()?.assignedDriverId) === driverId) batch.update(paired, { assignedDriverId: "", assignedDriverName: "", updatedAt: serverTimestamp() });
  }
  batch.update(ref, {
    assignedVehicleId: "", assignedVehicleNumber: "",
    ...(toVendor
      ? { vendorId: toVendor.id, vendorName: toVendor.name, vendor: toVendor.name, fleetStatus: "Active" }
      : { vendorId: "", vendorName: "", vendor: null, fleetStatus: deleteField() }),
    previousVendorId: fromId, previousAccountType: fromId ? "vendor_driver" : "owner_driver", linkedAt: serverTimestamp(),
    statusHistory: arrayUnion({ action: `Converted to ${label}`, reason, remarks: "", byName: who(), at: Timestamp.now() }),
    transfers: arrayUnion({ to: toVendor?.name ?? "Nesam Driver", toId: toVendor?.id ?? "", reason, reference: "Converted", byName: who(), at: Timestamp.now() }),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

/** Pairs a vehicle just added by the office with its driver, on both records. */
export async function pairNewVehicle(vehicleId: string, number: string, driver: { id: string; name: string }) {
  const batch = writeBatch(db);
  batch.update(doc(db, "vehicles", vehicleId), { assignedDriverId: driver.id, assignedDriverName: driver.name, updatedAt: serverTimestamp() });
  batch.update(doc(db, "drivers", driver.id), { assignedVehicleId: vehicleId, assignedVehicleNumber: formatRegNumber(number), updatedAt: serverTimestamp() });
  await batch.commit();
}

/** Full & Final: closes the ID with the reconciled settlement recorded. History is kept. */
export async function closeFullFinal(kind: PartnerKind, r: Raw, p: { balance: number; deposit: number; reference: string; reason: string; name: string }) {
  await addDoc(collection(db, "ff_records"), {
    partnerKind: kind, partnerId: r.id, partnerName: p.name, balance: p.balance, depositRefund: p.deposit, reference: p.reference, reason: p.reason,
    status: "Closed", closedByName: who(), closedBy: auth.currentUser?.uid ?? "", closedAt: serverTimestamp(),
  });
  await changeAccount(kind, r, "Mark inactive", { reason: `Full & Final: ${p.reason}`, remarks: p.reference });
  await updateDoc(doc(db, colOf(kind), r.id), { accountStatus: "Closed", ffClosedAt: serverTimestamp() });
}
