import { useRef, useState } from "react";
import type { Booking } from "../../types";
import { Modal } from "../Feedback";
import { Field, Notice, inputCls, primaryBtn, secondaryBtn } from "../FormKit";
import { officeCloseTrip, type CloseSummary } from "../../services/bookingOpsService";
import { ActionError } from "../../services/callables";
import { money } from "../../utils/displayFormat";
import { displayName } from "../../utils/displayFormat";
import { bookingRef } from "../../utils/recordCode";

const rupees = (n: number) => money(n);
const CHARGES = [["toll", "Toll"], ["parking", "Parking / entry"], ["permit", "State permit / extra bata"]] as const;
type ChargeKey = (typeof CHARGES)[number][0];

/**
 * The office closes a trip on the road when the driver cannot (phone dead, no signal). The server works out the fare with the
 * same rules as the driver's Trip End: the office first previews the figures, then confirms with a reason.
 */
export default function OfficeCloseTripDialog({ booking, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: (text: string) => void }) {
  const [km, setKm] = useState("");
  const [charges, setCharges] = useState<Record<ChargeKey, string>>({ toll: "", parking: "", permit: "" });
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<CloseSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id for this dialog, so pressing Close again after a lost reply cannot close or charge the trip twice.
  const requestId = useRef(`close_${booking.id}_${Date.now().toString(36)}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 100));

  const amounts = () => Object.fromEntries(CHARGES.map(([k]) => [k, charges[k].trim() ? Number(charges[k]) : 0])) as Record<ChargeKey, number>;
  // Any change to what is billed throws the preview away, so what is confirmed is what was shown.
  const edit = (fn: () => void) => { fn(); setPreview(null); setError(null); };

  const run = async (dryRun: boolean) => {
    const totalKm = Number(km);
    if (!(totalKm > 0)) return setError("Enter the total kilometres driven for the whole trip.");
    if (Object.values(amounts()).some((n) => !Number.isFinite(n) || n < 0)) return setError("Enter each charge as an amount in rupees, or leave it empty.");
    if (!dryRun && reason.trim().length < 5) return setError("Give the reason (at least 5 characters). It is kept on the trip record.");
    setBusy(true);
    setError(null);
    try {
      const res = await officeCloseTrip({ bookingId: booking.id, totalKm, charges: amounts(), dryRun, ...(dryRun ? {} : { reason: reason.trim(), requestId: requestId.current }) });
      if (dryRun) { setPreview(res.summary); setBusy(false); }
      else onDone(`Trip closed by the office. Amount due ${rupees(res.summary.amountDue)}.`);
    } catch (e) {
      setError(e instanceof ActionError ? e.message : dryRun ? "The figures could not be worked out." : "The trip was not closed.");
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Close trip from office" subtitle={bookingRef(booking)} onClose={onClose} busy={busy}
      footer={<>
        <button onClick={onClose} disabled={busy} className={secondaryBtn}>Cancel</button>
        {preview
          ? <button onClick={() => run(false)} disabled={busy} className={primaryBtn}>{busy ? "Closing…" : "Close trip"}</button>
          : <button onClick={() => run(true)} disabled={busy} className={primaryBtn}>{busy ? "Working…" : "Preview fare"}</button>}
      </>}
    >
      <div className="space-y-3 text-sm">
        {error && <Notice tone="error">{error}</Notice>}
        <Notice tone="warn">Use this only when the driver cannot end the trip in the app. Confirm the kilometres and charges with the driver first. A closed trip cannot be reopened.</Notice>
        <Field label="Total kilometres (whole trip)" required><input type="number" inputMode="decimal" min="0" value={km} onChange={(e) => edit(() => setKm(e.target.value))} className={inputCls} /></Field>
        <div className="grid grid-cols-3 gap-2">
          {CHARGES.map(([k, label]) => (
            <Field key={k} label={`${label} ₹`}><input type="number" inputMode="decimal" min="0" value={charges[k]} onChange={(e) => edit(() => setCharges((c) => ({ ...c, [k]: e.target.value })))} className={inputCls} /></Field>
          ))}
        </div>
        <p className="text-xs text-muted">Add only charges the driver has not already uploaded in the app.</p>
        {preview && (
          <>
            <div className="rounded-lg bg-surface-2 border border-line p-3 space-y-1">
              <div className="flex justify-between"><span>Total km</span><strong>{preview.totalKm ?? km} km</strong></div>
              {preview.extraKm > 0 && <div className="flex justify-between"><span>Extra km</span><strong>{preview.extraKm} km{preview.extraKmAmount !== null ? ` · ${rupees(preview.extraKmAmount)}` : ""}</strong></div>}
              <div className="flex justify-between"><span>Quoted fare → final fare</span><strong>{rupees(preview.quotedFare)} → {rupees(preview.fare)}</strong></div>
              {preview.tolls.map((t, i) => <div key={i} className="flex justify-between"><span>{displayName(t.name)}</span><strong>{rupees(t.amount)}</strong></div>)}
              <div className="flex justify-between border-t border-line pt-1"><span>Total amount due</span><strong>{rupees(preview.amountDue)}</strong></div>
              {preview.fareReview && <Notice tone="warn">This trip ran past the booked package. Review the fare before collecting or releasing payouts.</Notice>}
            </div>
            <Field label="Reason for closing from the office" required><textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className={inputCls} maxLength={300} /></Field>
          </>
        )}
      </div>
    </Modal>
  );
}
