// Quick swap: move a driver or a vehicle that is already on NESAM into a vendor's fleet straight from the admin panel, with no OTP.
// The admin types the driver's mobile number or the vehicle's registration number, picks the destination vendor and confirms. The move
// is written with the same audit trail as a manual transfer (history entry, who and when); earlier trips and accounts stay with the old
// partner. A driver or vehicle with a booked or running duty cannot be moved until that duty is finished or reassigned.
import { useMemo, useState, type FormEvent } from "react";
import { useOfficeData } from "../../hooks/useOfficeData";
import { transferAttachment } from "../../domain/partners";
import { Modal } from "../Feedback";
import Button from "../ui/Button";
import Badge from "../ui/Badge";
import InfoTip from "../ui/InfoTip";
import { displayName } from "../../utils/displayFormat";

const ACTIVE = ["Approved", "Confirmed", "Assigned", "Ongoing"];
const OWN = "__own";
const digits = (v: string) => v.replace(/\D/g, "");
const plateKey = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");
const str = (v: unknown) => (typeof v === "string" ? v : "");

export default function QuickSwap({ kind, onClose, onDone }: { kind: "vendor-driver" | "vehicle"; onClose: () => void; onDone: (message: string) => void }) {
  const data = useOfficeData();
  const isVehicle = kind === "vehicle";
  const [query, setQuery] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const found = useMemo(() => {
    if (isVehicle) {
      const k = plateKey(query);
      return k.length >= 6 ? data.vehicles.find((v) => plateKey(str(v.vehicleNumber) || str(v.number)) === k) ?? null : null;
    }
    const d = digits(query).slice(-10);
    return d.length === 10 ? data.drivers.find((x) => digits(str(x.phone)).slice(-10) === d) ?? null : null;
  }, [query, isVehicle, data.vehicles, data.drivers]);
  const typed = isVehicle ? plateKey(query).length >= 6 : digits(query).length >= 10;

  const currentVendorId = found ? str((found as { vendorId?: string }).vendorId) : "";
  const currentFleet = found ? (isVehicle ? str((found as { vendorName?: string }).vendorName) : data.vendorById.get(currentVendorId)?.companyName || "") : "";
  const duties = !found ? [] : (data.bookings ?? []).filter((b) => ACTIVE.includes(b.status) && (isVehicle ? b.assignedVehicleId === found.id : b.assignedDriverId === found.id));
  const vendors = data.vendors.filter((v) => /approved|active/i.test(String(v.status)) && v.id !== currentVendorId);
  const label = found ? (isVehicle ? str((found as { vehicleNumber?: string }).vehicleNumber) || str((found as { number?: string }).number) : str((found as { name?: string }).name) || "Driver") : "";

  const ownLabel = isVehicle ? "NESAM fleet / Nesam Driver" : "Nesam Driver (own vehicle)";

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!found) { setError(isVehicle ? "Enter a registration number that is on NESAM." : "Enter a mobile number that is on NESAM."); return; }
    if (duties.length) { setError(`${duties.length} booked or running ${duties.length === 1 ? "duty blocks" : "duties block"} this swap. Finish or reassign ${duties.length === 1 ? "it" : "them"} first.`); return; }
    const vendor = vendors.find((v) => v.id === to);
    if (!vendor && !(to === OWN && currentVendorId)) { setError("Choose where to move it."); return; }
    setBusy(true); setError("");
    try {
      const target = vendor ? { id: vendor.id, name: vendor.companyName || vendor.name } : null;
      await transferAttachment(isVehicle ? "vehicle" : "vendor-driver", found.id, target, "Direct swap by admin (no OTP)", note.trim());
      onDone(`${label} moved to ${target?.name ?? ownLabel}.`);
    } catch {
      setError("The swap was not saved. Try again.");
      setBusy(false);
    }
  };

  return (
    <Modal title={isVehicle ? "Swap vehicle" : "Swap driver"} onClose={onClose} busy={busy} centered
      footer={<Button variant="primary" type="submit" form="quick-swap" loading={busy} disabled={!found || !to}>Swap now</Button>}>
      <form id="quick-swap" onSubmit={save} className="grid gap-3 text-center" noValidate>
        <div className="ds-field">
          {/* The ⓘ sits outside the label, so tapping the words still goes to the box. */}
          <span className="flex items-center justify-center gap-1.5">
            <label htmlFor="quick-swap-find">{isVehicle ? "Vehicle registration number" : "Driver mobile number"}</label>
            <InfoTip title={isVehicle ? "Swap vehicle" : "Swap driver"} how={<>It moves directly; no OTP is sent. Only approved, active Nesam partners are listed, and any vehicle–driver pairing is released. The permanent ID and earlier trips and payouts stay as they were. The swap is recorded in the status history with your name.</>} />
          </span>
          <input id="quick-swap-find" className="ds-input" value={query} onChange={(e) => { setQuery(e.target.value); setError(""); }} placeholder={isVehicle ? "TN 01 AB 1234" : "98765 43210"} inputMode={isVehicle ? "text" : "tel"} autoFocus autoCapitalize={isVehicle ? "characters" : "off"} />
        </div>

        {found ? (
          <div className="ds-sheet-card grid justify-items-center gap-0.5" style={{ marginBottom: 0 }}>
            <span>{isVehicle ? "Vehicle on NESAM" : "Driver on NESAM"}</span>
            <strong>{label}</strong>
            <small>
              {isVehicle ? [str((found as { make?: string }).make), str((found as { model?: string }).model)].filter(Boolean).join(" ") || "Model not recorded" : `+91 ${digits(str((found as { phone?: string }).phone)).slice(-10)}`}
              {" · "}Now with: {currentFleet || (isVehicle ? "NESAM fleet" : "No fleet (own vehicle)")}
            </small>
            {duties.length > 0 ? <Badge tone="red">{duties.length} booked / running {duties.length === 1 ? "duty" : "duties"}</Badge> : null}
          </div>
        ) : typed ? (
          <div className="ds-error" role="alert">{isVehicle ? "No vehicle with this registration number is on NESAM." : "No driver with this mobile number is on NESAM."}</div>
        ) : null}

        <label className="ds-field">
          <span className="text-center">Move to</span>
          <select className="ds-select" value={to} onChange={(e) => { setTo(e.target.value); setError(""); }} disabled={!found}>
            <option value="">Choose where to move</option>
            {currentVendorId ? <option value={OWN}>{ownLabel}</option> : null}
            {vendors.map((v) => <option key={v.id} value={v.id}>{displayName(v.companyName) || displayName(v.name)}</option>)}
          </select>
        </label>
        <label className="ds-field"><span className="text-center">Note · optional</span><input className="ds-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Owner asked on call" /></label>
        {error ? <div className="ds-error" role="alert">{error}</div> : null}
      </form>
    </Modal>
  );
}
