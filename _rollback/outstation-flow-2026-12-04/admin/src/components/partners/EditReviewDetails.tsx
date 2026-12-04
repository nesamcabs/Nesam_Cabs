import { useEffect, useState, type FormEvent } from "react";
import type { PartnerKind, Raw } from "../../domain/partners";
import { saveVehicleDetails, vehicleFormOf, type VehicleForm } from "../../domain/vehicleDetails";
import { useOfficeData } from "../../hooks/useOfficeData";
import { subscribeVehicleCategories } from "../../services/adminFirestoreService";
import { FUEL_TYPES, VehicleActionError } from "../../services/vehicleService";
import type { VehicleCategory } from "../../types";
import { useAccess, useCan, useCanDo, useStaffFlag } from "../AccessContext";
import { DateField } from "../DateTimePicker";
import { Modal } from "../Feedback";
import { Button, Icon } from "../ui";
import { DetailsSheet } from "./PartnerOfficeControls";
import { displayName } from "../../utils/displayFormat";

const MODULE = { driver: "Driver Partners", "vendor-driver": "Vendor Drivers", vendor: "Vendors", vehicle: "Vehicles" } as const;

/** Same limits as the database rules; licence and name (verification evidence) also need the approval right. */
export function useEditRights(kind: PartnerKind) {
  const access = useAccess();
  const fleet = useCan("fleet");
  const people = useCan("people");
  const canEdit = useCanDo(MODULE[kind], "edit");
  const canApprove = useCanDo(MODULE[kind], "approve");
  const docFlag = useStaffFlag("partnerRights", "approveDriverDocs");
  return {
    mayEdit: access.isSuper || ((kind === "vehicle" ? fleet : people) && canEdit),
    evidence: access.isSuper || (canApprove && (kind === "vendor" || docFlag)),
  };
}

/** "Edit details" inside a review: the office corrects what the driver or vendor typed wrongly, before deciding. */
export default function EditReviewDetails({ kind, raw, name, onSaved }: { kind: PartnerKind; raw: Raw; name: string; onSaved: (t: string) => void }) {
  const { mayEdit, evidence } = useEditRights(kind);
  const [open, setOpen] = useState(false);
  if (!mayEdit) return null;
  const done = (t: string) => { setOpen(false); onSaved(t); };
  return (
    <>
      <div className="vrf-edit"><Button size="sm" icon="pencil" onClick={() => setOpen(true)}>Edit details</Button><span>Typed wrongly? Correct it before you decide.</span></div>
      {open && (kind === "vehicle"
        ? <VehicleSheet raw={raw} name={name} onClose={() => setOpen(false)} onDone={done} />
        : <DetailsSheet kind={kind} raw={raw} name={name} evidence={evidence} onClose={() => setOpen(false)} onDone={done} />)}
    </>
  );
}

export function VehicleSheet({ raw, name, onClose, onDone }: { raw: Raw; name: string; onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const [categories, setCategories] = useState<VehicleCategory[] | null>(null);
  const [form, setForm] = useState<VehicleForm>(() => vehicleFormOf(raw));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => subscribeVehicleCategories(setCategories, () => setCategories([])), []);
  const set = (patch: Partial<VehicleForm>) => { setForm((f) => ({ ...f, ...patch })); setError(null); };
  // An older record may carry only the category's name: it is matched to the list so the box shows it.
  const categoryId = form.categoryId || categories?.find((c) => c.name === form.category)?.id || "";

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 5) return setError("Write what was wrong (at least 5 characters).");
    setBusy(true);
    setError(null);
    try {
      await saveVehicleDetails({ raw, form, reason: reason.trim(), categories: categories ?? [], drivers: data.drivers, bookings: data.bookings ?? [] });
      onDone(`${name}: details corrected.`);
    } catch (err) {
      setError(err instanceof VehicleActionError ? err.message : "Not saved. Check your permissions and try again.");
      setBusy(false);
    }
  };

  const text = (key: keyof VehicleForm, label: string, extra: { type?: string; max?: number; upper?: boolean } = {}) => (
    <label className="ds-field"><span>{label}</span><input className="ds-input" type={extra.type ?? "text"} min={extra.type === "number" ? 1 : undefined} max={extra.type === "number" ? extra.max : undefined} maxLength={40} value={form[key]} onChange={(e) => set({ [key]: extra.upper ? e.target.value.toUpperCase() : e.target.value })} /></label>
  );
  const date = (key: "insuranceExpiry" | "permitExpiry" | "fitnessExpiry", label: string) => (
    <label className="ds-field"><span>{label}</span><DateField label={label} clearable={false} value={form[key]} onChange={(v) => set({ [key]: v })} /></label>
  );

  return (
    <Modal title="Edit vehicle details" subtitle={name} onClose={onClose} busy={busy} centered footNote="Changes are kept in the vehicle's history"
      footer={<Button variant="primary" type="submit" form="vehicle-details-form" loading={busy} disabled={categories === null || data.bookings === null}>Save details</Button>}>
      <form id="vehicle-details-form" onSubmit={save} className="vrf-form" noValidate>
        {error && <div className="ds-error vrf-form-wide" role="alert"><Icon name="circle-alert" />{error}</div>}
        {text("vehicleNumber", "Vehicle number", { upper: true })}
        {text("rcNumber", "RC number", { upper: true })}
        <label className="ds-field"><span>Category</span>
          <select className="ds-select" value={categoryId} onChange={(e) => set({ categoryId: e.target.value, category: categories?.find((c) => c.id === e.target.value)?.name ?? form.category })}>
            <option value="">{form.category ? `Now: ${form.category}` : "Choose"}</option>
            {(categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.description?.trim() && c.description.trim() !== c.name ? `${displayName(c.name)} · ${c.description.trim()}` : displayName(c.name)}</option>)}
          </select>
        </label>
        <label className="ds-field"><span>Fuel type</span>
          <select className="ds-select" value={form.fuelType} onChange={(e) => set({ fuelType: e.target.value })}>
            {!(FUEL_TYPES as readonly string[]).includes(form.fuelType) && <option value={form.fuelType}>{form.fuelType ? `Now: ${form.fuelType}` : "Choose"}</option>}
            {FUEL_TYPES.map((f) => <option key={f}>{f}</option>)}
          </select>
        </label>
        {text("seatingCapacity", "Seats", { type: "number", max: 60 })}
        {text("year", "Year")}
        {text("make", "Make")}
        {text("model", "Model")}
        <div className="vrf-dates vrf-form-wide">
          {date("insuranceExpiry", "Insurance valid till")}
          {date("permitExpiry", "Permit valid till")}
          {date("fitnessExpiry", "FC valid till")}
        </div>
        <label className="ds-field vrf-form-wide"><span>What was wrong</span><input className="ds-input" value={reason} maxLength={200} onChange={(e) => { setReason(e.target.value); setError(null); }} /></label>
        <p className="ds-note vrf-form-wide">Match every value with the uploaded RC and papers before saving. Earlier bookings keep the old vehicle number.</p>
      </form>
    </Modal>
  );
}
