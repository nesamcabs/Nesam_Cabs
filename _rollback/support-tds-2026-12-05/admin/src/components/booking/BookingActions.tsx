import { useMemo, useState } from "react";
import type { Booking, Driver, Vehicle, Vendor } from "../../types";
import { ConfirmDialog, Modal } from "../Feedback";
import PostingOptions, { postingPayload, usePostingOptions } from "./PostingOptions";
import UnallocationFields, { NO_CHOICE, choicePayload, choiceProblem, type UnallocationChoice } from "./UnallocationFields";
import { Field, Notice, inputCls, inputErrCls, primaryBtn, secondaryBtn } from "../FormKit";
import {
  assignDriver, assignVendor, approveBooking, cancelBooking, publishToMarketplace, recordPayment, rejectBooking, updateRefund, refundGatewayPayment, voidPayment,
  type CollectorType, type PaymentMethodName,
} from "../../services/bookingOpsService";
import { ActionError } from "../../services/callables";
import { paymentOf, refundNext } from "../../domain/bookingFlow";
import { routeLabel } from "../../domain/officeStage";
import { FAULT_LABEL, FAULT_REASON, OTHER_CANCEL_REASON, REJECT_REASONS, cancelReasons,needsFault, reachedPickup, type CancelFault } from "../../domain/cancellation";
import { formatDateTime12 } from "../../utils/time";
import { money } from "../../utils/displayFormat";
import { displayName } from "../../utils/displayFormat";
import { bookingRef } from "../../utils/recordCode";
import { fuelRuleBlocks } from "../../domain/fuelRule";
import { useOperationsSettings } from "../../hooks/useOperationsSettings";

const rupees = (n: number) => money(n);
const code = (b: Booking) => bookingRef(b);
const msg = (e: unknown, fallback: string) => (e instanceof ActionError ? e.message : fallback);

// ── Approve ───────────────────────────────────────────────────────────────

export function ApproveDialog({ booking, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await approveBooking(booking.id, note);
      const failed = r.customerChannels.filter((c) => c.status !== "sent");
      onDone(`${code(booking)} approved — it is not visible to partners yet. Now choose how to fulfil it: publish to the marketplace, assign a Nesam partner, or assign a Nesam driver.${failed.length ? ` Customer message issue: ${failed.map((f) => `${f.channel} ${f.status === "not_configured" ? "not set up" : "failed"}`).join(", ")}.` : ""}`);
    } catch (e) {
      setError(msg(e, "The booking was not approved."));
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog
      title="Approve booking" confirmLabel="Approve" busy={busy} error={error} onConfirm={go} onCancel={onClose}
      message={
        <div className="space-y-3">
          <p>Approving <strong>{code(booking)}</strong> confirms the request is valid and tells the customer it is being arranged. It does <strong>not</strong> publish the booking: afterwards you choose to publish it to the marketplace, assign a Nesam partner, or assign a Nesam driver.</p>
          <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={inputCls} /></Field>
        </div>
      }
    />
  );
}

// ── Reject ────────────────────────────────────────────────────────────────

export function RejectDialog({ booking, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: (text: string) => void }) {
  const [reason, setReason] = useState("");
  const [typing, setTyping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (reason.trim().length < 5) return setError(typing ? "Type the reason for rejecting this booking (at least 5 characters)." : "Select the reason for rejecting this booking.");
    setBusy(true);
    setError(null);
    try {
      await rejectBooking(booking.id, reason.trim());
      onDone(`${code(booking)} rejected.`);
    } catch (e) {
      setError(msg(e, "The booking was not rejected."));
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog
      title="Reject booking" confirmLabel="Reject booking" danger busy={busy} error={error} onConfirm={go} onCancel={onClose}
      message={
        <div className="space-y-3">
          <p>The customer is told the booking could not be accepted. Any amount already paid becomes a pending refund.</p>
          <Field label="Reason" required>
            <select
              value={typing ? OTHER_CANCEL_REASON : reason} className={inputCls}
              onChange={(e) => { const other = e.target.value === OTHER_CANCEL_REASON; setTyping(other); setReason(other ? "" : e.target.value); setError(null); }}
            >
              <option value="">Select reason</option>
              {REJECT_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
              <option value={OTHER_CANCEL_REASON}>{OTHER_CANCEL_REASON}</option>
            </select>
          </Field>
          {typing && <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus aria-label="Type the rejection reason" placeholder="Type the reason" className={inputCls} />}
        </div>
      }
    />
  );
}

// ── Assign / change / reassign / remove driver ────────────────────────────

interface AssignProps {
  booking: Booking;
  drivers: Driver[];
  vehicles: Vehicle[];
  vendors: Vendor[];
  onClose: () => void;
  onDone: (text: string) => void;
}

export function AssignDriverModal({ booking, drivers, vehicles, vendors, onClose, onDone }: AssignProps) {
  const hasDriver = !!booking.assignedDriverId;
  const hasVendorOnly = !hasDriver && !!booking.assignedVendorId;
  const [driverId, setDriverId] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [reason, setReason] = useState("");
  const [removing, setRemoving] = useState(false);
  const [substitute, setSubstitute] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [search, setSearch] = useState("");
  const [choice, setChoice] = useState<UnallocationChoice>(NO_CHOICE);
  const [refresh, setRefresh] = useState(0);

  const vendorName = (id?: string) => vendors.find((v) => v.id === id)?.companyName || vendors.find((v) => v.id === id)?.name || "";
  const eligible = useMemo(
    () =>
      drivers
        .filter((d) => d.status === "Approved" && d.fleetStatus !== "Suspended")
        .filter((d) => !search.trim() || `${d.name} ${d.phone} ${d.vehicleNumber ?? ""} ${d.assignedVehicleNumber ?? ""}`.toLowerCase().includes(search.toLowerCase()))
        .sort((a, b) => Number(b.presenceStatus === "Online") - Number(a.presenceStatus === "Online") || (a.name || "").localeCompare(b.name || "")),
    [drivers, search],
  );
  const chosen = drivers.find((d) => d.id === driverId);
  // Vehicles of the chosen driver's owner that are approved and in service.
  const ownerVehicles = useMemo(
    () => vehicles.filter((v) => (v.vendorId || "") === (chosen?.vendorId || "") && v.docStatus === "Approved" && !["Inactive", "Maintenance"].includes(v.status || "") && (!v.assignedDriverId || v.assignedDriverId === driverId)),
    [vehicles, chosen, driverId],
  );
  const pairedVehicle = chosen?.assignedVehicleId ? vehicles.find((v) => v.id === chosen.assignedVehicleId) : undefined;
  const effectiveVehicle = vehicles.find((v) => v.id === (vehicleId || chosen?.assignedVehicleId));
  const oldVehicle = booking.assignedVehicleNumber || "—";
  const { fuelRule } = useOperationsSettings();
  const wrongFuel = (v: object | undefined) => fuelRuleBlocks({ fuelRule }, booking, v);
  const action = removing ? "remove" : hasDriver ? "reassign" : "assign";
  // Who answers for the duty now: the Nesam partner when there is one, else the driver. Moving it away from them asks the
  // office's reason and may be charged; another driver of the same partner does not.
  const holder = booking.assignedVendorId || drivers.find((d) => d.id === booking.assignedDriverId)?.vendorId || booking.assignedDriverId || "";
  const unallocating = !!holder && (removing || (!!chosen && (chosen.vendorId || chosen.id) !== holder));
  const note = reason.trim();
  const noteNeeded = unallocating ? choice.reason?.id === "other" || (!removing && substitute) : action !== "assign";
  const sent = unallocating ? [choice.reason?.label, note].filter(Boolean).join(". ").slice(0, 300) : note;

  const submit = async (force = false) => {
    if (!removing && !driverId) return setError("Choose a driver.");
    if (unallocating) {
      const problem = choiceProblem(choice);
      if (problem) return setError(problem);
    }
    if (noteNeeded && note.length < 5) return setError(unallocating ? "Write what happened (at least 5 characters)." : "Give the reason for changing the assignment (at least 5 characters).");
    if (!removing && substitute && reason.trim().length < 10) return setError("Record who agreed to the different vehicle, and when (at least 10 characters).");
    setBusy(true);
    setError(null);
    try {
      // A customer-approved change names the exact vehicle, the paired one included.
      const agreed = !removing && substitute;
      await assignDriver({ bookingId: booking.id, driverId: removing ? "" : driverId, vehicleId: vehicleId || (agreed ? chosen?.assignedVehicleId : undefined) || undefined, reason: sent, force, ...(agreed ? { customerApprovedVehicle: true } : {}), ...(unallocating ? choicePayload(choice) : {}) });
      const charged = unallocating && choice.apply && choice.quote?.amount ? ` ${rupees(choice.quote.amount)} penalty deducted from ${displayName(choice.quote.partyName) || "the partner"}.` : "";
      onDone((removing ? `Assignment removed from ${code(booking)}. It is approved and awaiting fulfilment again — choose a new route.` : `${chosen?.name || "Driver"} ${hasDriver ? "now assigned to" : "assigned to"} ${code(booking)}.`) + charged);
    } catch (e) {
      setConflict(e instanceof ActionError && (e.details as { conflict?: boolean } | undefined)?.conflict === true);
      if (e instanceof ActionError && (e.details as { code?: string } | undefined)?.code === "quote-changed") setRefresh((n) => n + 1);
      setError(msg(e, "The assignment was not changed."));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={removing ? "Remove assignment" : hasDriver ? "Change / reassign driver" : "Assign driver"}
      subtitle={`Booking ${code(booking)} · ${routeLabel(booking)}`}
      onClose={onClose} busy={busy} size="lg"
      footer={
        <>
          <button onClick={onClose} disabled={busy} className={secondaryBtn}>Cancel</button>
          {conflict && <button onClick={() => submit(true)} disabled={busy} className="px-4 py-2.5 bg-amber-600 text-white rounded-lg text-sm font-semibold disabled:opacity-60">Assign anyway</button>}
          <button onClick={() => submit(false)} disabled={busy} className={removing ? "px-4 py-2.5 bg-red-600 text-white rounded-lg text-sm font-semibold disabled:opacity-60" : primaryBtn}>
            {busy ? "Saving…" : removing ? "Remove assignment" : hasDriver ? "Reassign driver" : "Assign driver"}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {error && <Notice tone="error">{error}</Notice>}
        {(hasDriver || hasVendorOnly) && (
          <div className="rounded-lg border border-line bg-gray-50 p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div><div className="text-xs font-semibold text-muted uppercase">Current driver</div><div className="font-semibold text-ink">{displayName(booking.assignedDriverName) || displayName(booking.driver) || (hasVendorOnly ? `Held by ${displayName(booking.assignedVendorName) || "a Nesam partner"} (no driver yet)` : "—")}</div></div>
            <div><div className="text-xs font-semibold text-muted uppercase">Current vehicle</div><div className="font-semibold text-ink">{oldVehicle}</div></div>
          </div>
        )}
        {booking.status === "Pending" && <Notice tone="warn">Approve this booking before assigning a driver.</Notice>}
        {(hasDriver || hasVendorOnly) && (
          <label className="flex items-center gap-2 font-semibold text-body">
            <input type="checkbox" checked={removing} onChange={(e) => { setRemoving(e.target.checked); setError(null); }} className="w-4 h-4 accent-brand" />
            Remove the assignment only (the booking returns to approved, awaiting fulfilment)
          </label>
        )}
        {!removing && (
          <>
            <Field label="Find driver"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, phone or vehicle number" className={inputCls} /></Field>
            <Field label="New driver" required>
              <select value={driverId} onChange={(e) => { setDriverId(e.target.value); setVehicleId(""); setConflict(false); }} size={Math.min(8, Math.max(3, eligible.length))} className={`${inputCls} h-auto`}>
                {eligible.length === 0 && <option value="" disabled>No approved drivers match.</option>}
                {eligible.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.presenceStatus === "Online" ? "● " : "○ "}{displayName(d.name)} · {d.phone} · {d.assignedVehicleNumber || d.vehicleNumber || "no vehicle"}{d.vendorId ? ` · fleet: ${vendorName(d.vendorId) || "vendor"}` : " · independent"}
                  </option>
                ))}
              </select>
              <span className="block text-xs text-muted mt-1">● online   ○ offline — only approved, non-suspended drivers are listed.</span>
            </Field>
            {chosen && (
              <Field label="Vehicle" hint={pairedVehicle ? `Paired vehicle: ${pairedVehicle.vehicleNumber}` : "This driver has no paired vehicle record."}>
                <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className={inputCls}>
                  <option value="">{pairedVehicle ? `Use paired vehicle (${pairedVehicle.vehicleNumber})` : "No vehicle record"}</option>
                  {ownerVehicles.filter((v) => v.id !== pairedVehicle?.id).map((v) => <option key={v.id} value={v.id}>{v.vehicleNumber} · {v.category}{wrongFuel(v) ? " · CNG, not for this duty" : ""}</option>)}
                </select>
              </Field>
            )}
            {chosen && !substitute && wrongFuel(effectiveVehicle) && (
              <Notice tone="warn">{effectiveVehicle?.vehicleNumber} is a CNG vehicle and this is a Diesel / Petrol duty. Choose another vehicle, or tick “Customer agreed to a different vehicle” below.</Notice>
            )}
          </>
        )}
        {!removing && (
          <label className="flex items-start gap-2 text-body">
            <input type="checkbox" checked={substitute} onChange={(e) => { setSubstitute(e.target.checked); setError(null); }} className="w-4 h-4 mt-0.5 accent-brand" />
            <span><span className="font-semibold">Customer agreed to a different vehicle</span><span className="block text-xs text-muted">Booked: {booking.vehicleCategory || booking.vehicle || "—"}. Tick only after the customer has said yes. The booked category, seats and fuel rule are then not enforced for this vehicle; its documents still are.</span></span>
          </label>
        )}
        {unallocating && <UnallocationFields bookingId={booking.id} value={choice} onChange={setChoice} refresh={refresh} />}
        {(unallocating || action !== "assign" || reason || (substitute && !removing)) && (
          <Field label={substitute && !removing ? "Customer approval note" : unallocating ? "Note" : `Reason for ${removing ? "removal" : hasDriver ? "reassignment" : "assignment"}`} required={noteNeeded || (substitute && !removing)}>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={unallocating ? 230 : 300} placeholder={substitute && !removing ? "e.g. Customer agreed on a 4:10 PM call to an Innova" : unallocating ? "What happened (the partner sees this)" : "e.g. Driver unavailable, customer request"} className={`${inputCls} ${error && noteNeeded && note.length < 5 ? inputErrCls : ""}`} />
          </Field>
        )}
        {!unallocating && action === "assign" && !reason && !(substitute && !removing) && <button type="button" onClick={() => setReason(" ")} className="text-xs text-brand font-semibold hover:underline">+ Add a reason (optional)</button>}

        {(chosen || removing) && (
          <div className="rounded-lg border-2 border-[#F5D0D0] bg-brand-soft p-3 space-y-1" aria-label="Summary of the change">
            <div className="text-xs font-bold uppercase text-brand">Review the change</div>
            {removing ? (
              <div>{displayName(booking.assignedDriverName) || displayName(booking.driver) || (hasVendorOnly ? displayName(booking.assignedVendorName) : "") || "The current driver"} ({oldVehicle}) will be removed and the booking returns to <strong>Approved</strong>.</div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
                  <div><span className="text-muted">Current driver:</span> <strong>{displayName(booking.assignedDriverName) || displayName(booking.driver) || "none"}</strong></div>
                  <div><span className="text-muted">Current vehicle:</span> <strong>{oldVehicle}</strong></div>
                  <div><span className="text-muted">New driver:</span> <strong>{displayName(chosen?.name)}</strong></div>
                  <div><span className="text-muted">New vehicle:</span> <strong>{effectiveVehicle?.vehicleNumber || chosen?.assignedVehicleNumber || chosen?.vehicleNumber || "—"}</strong></div>
                </div>
                {chosen?.presenceStatus !== "Online" && <div className="text-amber-800">This driver is currently offline.</div>}
              </>
            )}
            <div className="text-xs text-muted">The change, who made it, when and why is kept permanently in the booking’s assignment history.</div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ── Fulfilment: publish / assign vendor ───────────────────────────────────

export function PublishDialog({ booking, canSetPayout, onClose, onDone }: { booking: Booking; canSetPayout: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const [payout, setPayout] = useState("");
  const options = usePostingOptions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    const manual = payout.trim() ? Number(payout) : undefined;
    if (manual !== undefined && (!Number.isSafeInteger(manual) || manual <= 0)) return setError("Enter the payout in whole rupees, or leave it blank to use the tariff's partner payout.");
    const opts = postingPayload(options.value);
    if (!opts.ok) return setError(opts.error);
    setBusy(true);
    setError(null);
    try {
      const r = await publishToMarketplace(booking.id, manual, opts.data);
      onDone(`${code(booking)} published at ${rupees(r.offeredPayout)} payout. ${r.partnersNotified} driver/Nesam partner${r.partnersNotified === 1 ? "" : "s"} notified.`);
    } catch (e) {
      setError(msg(e, "The booking was not published."));
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog
      title="Publish to marketplace" confirmLabel="Publish to Open Duties" busy={busy} error={error} onConfirm={go} onCancel={onClose}
      message={
        <div className="space-y-3">
          <p><strong>{code(booking)}</strong> becomes visible in Open Duties to eligible approved Nesam drivers and Nesam partners, and they are notified. The first valid claim (or an awarded bid) takes it.</p>
          {canSetPayout ? (
            <Field label="Partner payout (₹)" hint="Leave blank to use the tariff's partner payout."><input value={payout} onChange={(e) => setPayout(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className={inputCls} /></Field>
          ) : (
            <p className="text-xs text-muted">The payout comes from the tariff's partner rate. Setting it by hand needs finance access.</p>
          )}
          <PostingOptions value={options.value} onChange={options.set} />
        </div>
      }
    />
  );
}

export function AssignVendorModal({ booking, vendors, canSetPayout, onClose, onDone }: { booking: Booking; vendors: Vendor[]; canSetPayout: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const eligible = useMemo(
    () => vendors.filter((v) => ["APPROVED", "Approved", "Active"].includes(String(v.status))).sort((a, b) => (a.companyName || a.name || "").localeCompare(b.companyName || b.name || "")),
    [vendors],
  );
  const [vendorId, setVendorId] = useState("");
  const [payout, setPayout] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = eligible.find((v) => v.id === vendorId);
  const go = async () => {
    if (!vendorId) return setError("Choose a Nesam partner.");
    const manual = payout.trim() ? Number(payout) : undefined;
    if (manual !== undefined && (!Number.isSafeInteger(manual) || manual <= 0)) return setError("Enter the payout in whole rupees, or leave it blank to use the tariff's partner payout.");
    setBusy(true);
    setError(null);
    try {
      const r = await assignVendor({ bookingId: booking.id, vendorId, ...(manual !== undefined ? { payout: manual } : {}), reason: reason.trim() });
      onDone(`${code(booking)} reserved to ${r.vendorName} at ${rupees(r.payout)} payout. The Nesam partner now assigns a driver and vehicle.`);
    } catch (e) {
      setError(msg(e, "The Nesam partner was not assigned."));
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Assign Nesam partner" subtitle={`Booking ${code(booking)} · ${routeLabel(booking)}`} onClose={onClose} busy={busy}
      footer={<><button onClick={onClose} disabled={busy} className={secondaryBtn}>Cancel</button><button onClick={go} disabled={busy} className={primaryBtn}>{busy ? "Assigning…" : "Assign Nesam partner"}</button></>}
    >
      <div className="space-y-4 text-sm">
        {error && <Notice tone="error">{error}</Notice>}
        <Notice tone="info">The Nesam partner holds the booking and then assigns its own driver and vehicle. The customer is told a partner has confirmed and driver details will follow — not that a driver is assigned.</Notice>
        <Field label="Approved Nesam partner" required>
          <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} className={inputCls}>
            <option value="">Choose a Nesam partner…</option>
            {eligible.map((v) => <option key={v.id} value={v.id}>{displayName(v.companyName) || displayName(v.name)}{v.phone ? ` · ${v.phone}` : ""}</option>)}
          </select>
        </Field>
        {canSetPayout ? (
          <Field label="Agreed payout (₹)" hint="Leave blank to use the tariff's partner payout."><input value={payout} onChange={(e) => setPayout(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className={inputCls} /></Field>
        ) : (
          <p className="text-xs text-muted">The payout comes from the tariff's partner rate. Setting it by hand needs finance access.</p>
        )}
        <Field label="Note (optional)"><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Regular partner for this route" className={inputCls} /></Field>
        {chosen && <p className="text-xs text-muted">After assigning, only {displayName(chosen.companyName) || displayName(chosen.name)}’s own drivers can be given this booking.</p>}
      </div>
    </Modal>
  );
}

// ── Cancel ────────────────────────────────────────────────────────────────

export function CancelBookingModal({ booking, canCharge, onClose, onDone }: { booking: Booking; canCharge: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const pay = paymentOf(booking);
  const [reason, setReason] = useState("");
  // An accepted trip past its pickup time: the office records what it found before cancelling.
  const [askFault] = useState(() => needsFault(booking));
  const [fault, setFault] = useState<CancelFault | "">("");
  const [charge, setCharge] = useState("0");
  const [typing, setTyping] = useState(false);
  const chooseFault = (next: CancelFault) => {
    // Typed text stays; a picked line belongs to the old finding, so the new one's usual line replaces it.
    if (!typing) setReason(FAULT_REASON[next]);
    setFault(next);
  };
  const pickReason = (value: string) => {
    setTyping(value === OTHER_CANCEL_REASON);
    setReason(value === OTHER_CANCEL_REASON ? "" : value);
    setError(null);
  };
  const [refundEligible, setRefundEligible] = useState(true);
  const [refundAmount, setRefundAmount] = useState("");
  const [method, setMethod] = useState("UPI");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chargeN = Number(charge) || 0;
  const refundable = Math.max(0, pay.totalPaid - chargeN);
  const amountN = refundAmount.trim() === "" ? refundable : Number(refundAmount);

  const go = async () => {
    if (askFault && !fault) return setError("Check with the customer and the driver, then choose what happened.");
    if (reason.trim().length < 5) return setError(typing ? "Type the cancellation reason (at least 5 characters)." : "Select the cancellation reason.");
    if (!Number.isFinite(chargeN) || chargeN < 0) return setError("Enter the cancellation charge (0 or more).");
    if (refundEligible && refundable > 0 && !(amountN > 0 && amountN <= refundable + 0.005)) return setError(`The refund must be between ₹1 and ${rupees(refundable)}.`);
    setBusy(true);
    setError(null);
    try {
      const r = await cancelBooking({
        bookingId: booking.id, reason: reason.trim(), ...(fault ? { faultParty: fault } : {}), cancellationCharge: chargeN, refundEligible: refundEligible && refundable > 0,
        ...(refundEligible && refundable > 0 ? { refundAmount: amountN, refundMethod: method } : {}),
      });
      onDone(`${code(booking)} cancelled.${r.refundAmount > 0 ? ` Refund of ${rupees(r.refundAmount)} is pending.` : ""}`);
    } catch (e) {
      setError(msg(e, "The booking was not cancelled."));
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Cancel booking" subtitle={`${code(booking)} · ${booking.customer}`} onClose={onClose} busy={busy}
      footer={<><button onClick={onClose} disabled={busy} className={secondaryBtn}>Keep booking</button><button onClick={go} disabled={busy} className="px-4 py-2.5 bg-red-600 text-white rounded-lg text-sm font-semibold disabled:opacity-60">{busy ? "Cancelling…" : "Cancel booking"}</button></>}
    >
      <div className="space-y-3 text-sm">
        {error && <Notice tone="error">{error}</Notice>}
        {askFault && (
          <fieldset className="rounded-lg border border-line p-3 space-y-2">
            <legend className="px-1 font-semibold">What happened? (check first)</legend>
            <Notice tone="info">
              {booking.assignedDriverId
                ? reachedPickup(booking)
                  ? `Driver app record: Reached pickup was marked${booking.reachedPickupAt ? ` at ${formatDateTime12(booking.reachedPickupAt)}` : ""}. Confirm with the customer.`
                  : "Driver app record: Reached pickup was not marked. Confirm with the driver and the customer."
                : "A Nesam partner accepted this booking but no driver is set. Confirm with the Nesam partner and the customer."}
            </Notice>
            {(Object.keys(FAULT_LABEL) as CancelFault[]).map((k) => (
              <label key={k} className="flex items-center gap-2 font-semibold">
                <input type="radio" name="cancel-fault" checked={fault === k} onChange={() => chooseFault(k)} className="w-4 h-4 accent-brand" />{FAULT_LABEL[k]}
              </label>
            ))}
          </fieldset>
        )}
        <Field label="Cancellation reason" required hint="The customer and the driver / partner see this text.">
          <select value={typing ? OTHER_CANCEL_REASON : reason} onChange={(e) => pickReason(e.target.value)} className={inputCls}>
            <option value="">Select reason</option>
            {cancelReasons(fault).map((r) => <option key={r} value={r}>{r}</option>)}
            <option value={OTHER_CANCEL_REASON}>{OTHER_CANCEL_REASON}</option>
          </select>
        </Field>
        {typing && <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus aria-label="Type the cancellation reason" placeholder="Type the reason" className={inputCls} />}
        <div className="rounded-lg border border-line bg-gray-50 p-3 flex justify-between"><span>Customer has paid</span><strong>{rupees(pay.totalPaid)}</strong></div>
        {canCharge ? (
          <Field label="Cancellation charge (₹)" hint="Deducted from what the customer paid."><input value={charge} onChange={(e) => setCharge(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" className={inputCls} /></Field>
        ) : (
          <Notice tone="info">No cancellation charge is applied. A charge needs finance access.</Notice>
        )}
        {pay.totalPaid > 0 && (
          <div className="space-y-2">
            <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={refundEligible} onChange={(e) => setRefundEligible(e.target.checked)} className="w-4 h-4 accent-brand" />Customer is eligible for a refund</label>
            {refundEligible && refundable > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Refund amount (₹)" hint={`Up to ${rupees(refundable)}`}><input value={refundAmount} onChange={(e) => setRefundAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder={String(refundable)} inputMode="decimal" className={inputCls} /></Field>
                <Field label="Refund method"><select value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}><option>UPI</option><option>Bank Transfer</option><option>Cash</option><option value="Wallet">Customer wallet</option></select></Field>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ── Payments ──────────────────────────────────────────────────────────────

export function RecordPaymentModal({ booking, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: (text: string) => void }) {
  const pay = paymentOf(booking);
  const [amount, setAmount] = useState(pay.balanceDue > 0 ? String(pay.balanceDue) : "");
  const [method, setMethod] = useState<PaymentMethodName>("Cash");
  // After a finished trip the money is normally with the driver; recording it as the office's would credit their wallet wrongly.
  const [collector, setCollector] = useState<CollectorType>(booking.status === "Completed" && booking.assignedDriverId ? "driver" : "admin");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useMemo(() => `pay_${crypto.randomUUID().replace(/-/g, "")}`, []);
  const n = Number(amount);

  const go = async () => {
    if (!(n > 0)) return setError("Enter the amount received.");
    if (n > pay.balanceDue + 0.005) return setError(`The amount is more than the balance due (${rupees(pay.balanceDue)}).`);
    if (method !== "Cash" && reference.trim().length < 4) return setError(`Enter the ${method === "UPI" ? "UPI transaction" : "transfer"} reference.`);
    setBusy(true);
    setError(null);
    try {
      await recordPayment({ bookingId: booking.id, amount: n, method, collectorType: collector, reference: reference.trim(), notes: notes.trim(), requestId });
      onDone(`${rupees(n)} recorded for ${code(booking)}.`);
    } catch (e) {
      setError(msg(e, "The payment was not recorded."));
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Record payment" subtitle={`${code(booking)} · balance due ${rupees(pay.balanceDue)}`} onClose={onClose} busy={busy}
      footer={<><button onClick={onClose} disabled={busy} className={secondaryBtn}>Cancel</button><button onClick={go} disabled={busy || pay.balanceDue <= 0} className={primaryBtn}>{busy ? "Saving…" : "Record payment"}</button></>}
    >
      <div className="space-y-3 text-sm">
        {error && <Notice tone="error">{error}</Notice>}
        {pay.balanceDue <= 0 && <Notice tone="ok">This booking is fully paid.</Notice>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Amount received (₹)" required><input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" className={inputCls} /></Field>
          <Field label="Payment method" required>
            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethodName)} className={inputCls}><option>Cash</option><option>UPI</option><option>Bank Transfer</option></select>
          </Field>
          <Field label="Collected by" required>
            <select value={collector} onChange={(e) => setCollector(e.target.value as CollectorType)} className={inputCls}>
              <option value="admin">Admin / office</option>
              {booking.assignedDriverId && <option value="driver">Driver — {displayName(booking.assignedDriverName) || displayName(booking.driver)}</option>}
              {booking.assignedVendorId && <option value="vendor">Nesam Partner — {displayName(booking.assignedVendorName)}</option>}
              <option value="staff">Other staff</option>
            </select>
          </Field>
          {method !== "Cash" && <Field label={method === "UPI" ? "UPI transaction ID" : "Transfer reference"} required><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} className={inputCls} /></Field>}
        </div>
        <Field label="Notes"><input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} className={inputCls} /></Field>
        <p className="text-xs text-muted">Each payment is its own permanent record. Earlier payments are never overwritten; a mistake is voided with a reason, not edited.</p>
      </div>
    </Modal>
  );
}

export function VoidPaymentDialog({ booking, paymentId, amountLabel, onClose, onDone }: { booking: Booking; paymentId: string; amountLabel: string; onClose: () => void; onDone: (text: string) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (reason.trim().length < 10) return setError("Give a reason of at least 10 characters.");
    setBusy(true);
    setError(null);
    try {
      await voidPayment(booking.id, paymentId, reason.trim());
      onDone("Payment voided. It stays in the history.");
    } catch (e) {
      setError(msg(e, "The payment was not voided."));
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog title="Void payment" confirmLabel="Void payment" danger busy={busy} error={error} onConfirm={go} onCancel={onClose}
      message={<div className="space-y-3"><p>Void the <strong>{amountLabel}</strong> payment? It no longer counts toward the amount paid, but the record is kept.</p><Field label="Reason" required><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className={inputCls} /></Field></div>} />
  );
}

// ── Refund processing ─────────────────────────────────────────────────────

export function RefundModal({ booking, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: (text: string) => void }) {
  const r = booking.refund;
  const options = refundNext(r?.status) as ("Processing" | "Completed" | "Failed" | "Rejected")[];
  const [status, setStatus] = useState<"Processing" | "Completed" | "Failed" | "Rejected">(options[0] ?? "Processing");
  // Money paid from the customer wallet can only go back to it, so that is the starting choice for such a booking.
  const [method, setMethod] = useState(r?.method || ((booking.paymentSummary?.paidByMethod?.Wallet ?? 0) > 0 ? "Wallet" : "UPI"));
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Paid online: the refund can go straight back to the customer's card / UPI / bank through Razorpay.
  const paidOnline = booking.paymentSummary?.paidByMethod?.Gateway ?? 0;
  const canGateway = paidOnline > 0 && !!r && ["Pending", "Processing", "Failed"].includes(r.status);
  const [confirmGateway, setConfirmGateway] = useState(false);
  const sendGateway = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await refundGatewayPayment(booking.id);
      onDone(`Refund of ${rupees(out.amount)} sent to the customer's original payment through Razorpay (${out.refunds.map((x) => x.id).join(", ")}).`);
    } catch (e) {
      setError(msg(e, "Razorpay could not send the refund."));
      setBusy(false);
      setConfirmGateway(false);
    }
  };
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await updateRefund({ bookingId: booking.id, status, method, reference: reference.trim(), note: note.trim() });
      onDone(`Refund marked ${status.toLowerCase()}.`);
    } catch (e) {
      setError(msg(e, "The refund was not updated."));
      setBusy(false);
    }
  };
  return (
    <Modal title="Process refund" subtitle={`${code(booking)} · ${rupees(r?.amount ?? 0)} · currently ${r?.status ?? "—"}`} onClose={onClose} busy={busy}
      footer={<><button onClick={onClose} disabled={busy} className={secondaryBtn}>Cancel</button><button onClick={go} disabled={busy || options.length === 0} className={primaryBtn}>{busy ? "Saving…" : "Update refund"}</button></>}>
      <div className="space-y-3 text-sm">
        {error && <Notice tone="error">{error}</Notice>}
        {canGateway && (
          <div className="rounded-xl border border-green-200 bg-green-50 p-3">
            <div className="font-semibold text-green-900">Refund to the original online payment</div>
            <p className="text-xs text-green-800 mt-1">
              {rupees(paidOnline)} of this booking was paid online. Razorpay can send {rupees(r?.amount ?? 0)} back to the customer's card, UPI or bank, and the refund is then completed here with Razorpay's reference. It usually reaches the customer in 5–7 working days.
            </p>
            {confirmGateway ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <button onClick={sendGateway} disabled={busy} className={primaryBtn}>{busy ? "Sending…" : `Yes, refund ${rupees(r?.amount ?? 0)} now`}</button>
                <button onClick={() => setConfirmGateway(false)} disabled={busy} className={secondaryBtn}>Not now</button>
              </div>
            ) : (
              <button onClick={() => setConfirmGateway(true)} disabled={busy} className={`${secondaryBtn} mt-2`}>Refund through Razorpay</button>
            )}
          </div>
        )}
        {options.length === 0 ? <Notice tone="info">This refund is {r?.status?.toLowerCase()} and can no longer be changed.</Notice> : (
          <>
            <Field label="New status" required><select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={inputCls}>{options.map((o) => <option key={o}>{o}</option>)}</select></Field>
            {status === "Completed" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Refund method" required><select value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}><option>UPI</option><option>Bank Transfer</option><option>Cash</option><option value="Wallet">Customer wallet</option></select></Field>
                {method !== "Cash" && method !== "Wallet" && <Field label="Transaction reference" required><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} className={inputCls} /></Field>}
              </div>
            )}
            <Field label={status === "Rejected" ? "Reason for rejecting" : "Note"} required={status === "Rejected"}><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={inputCls} /></Field>
          </>
        )}
        {(r?.history?.length ?? 0) > 0 && (
          <div><div className="text-xs font-bold uppercase text-muted mb-1">History</div>
            <ul className="text-xs text-body space-y-1">{r!.history!.map((h, i) => <li key={i}>{h.status} · {rupees(h.amount)}{h.reference ? ` · ${h.reference}` : ""} · {displayName(h.byName)} · {formatDateTime12(h.at)}</li>)}</ul></div>
        )}
      </div>
    </Modal>
  );
}
