import { useEffect, useState, type FormEvent } from "react";
import type { PartnerKind, Raw } from "../../domain/partners";
import { detailFields, PartnerDetailError, savePartnerDetails } from "../../domain/partnerDetails";
import { saveVehicleDetails, vehicleFormOf, type VehicleForm } from "../../domain/vehicleDetails";
import type { VerifyDoc } from "../../domain/verificationDocs";
import { useOfficeData } from "../../hooks/useOfficeData";
import { subscribeVehicleCategories } from "../../services/adminFirestoreService";
import { FUEL_TYPES, VehicleActionError } from "../../services/vehicleService";
import type { VehicleCategory } from "../../types";
import { DateField } from "../DateTimePicker";
import { Button, Icon } from "../ui";
import { useEditRights } from "./EditReviewDetails";

/** The record under review, as shown below each document. */
export interface ViewerRecord {
  kind: PartnerKind;
  raw: Raw;
  name: string;
  /** The review's detail boxes, without the owner. */
  facts: [string, string][];
}

interface Box { key: string; label: string; value: string; type?: "text" | "date" | "number" | "select"; options?: { value: string; label: string }[] }

const VEHICLE_DATES: Record<string, [keyof VehicleForm, string]> = {
  insurance: ["insuranceExpiry", "Insurance valid till"],
  permit: ["permitExpiry", "Permit valid till"],
  fitness: ["fitnessExpiry", "FC valid till"],
};
const DRIVER_KEYS = ["name", "licenseNumber", "licenseExpiry"];

type Props = ViewerRecord & { doc: VerifyDoc; editing: boolean; onEditing: (on: boolean) => void };

/** The details to compare with the document on screen, corrected in the same place so the paper stays in view. */
export default function ViewerDetails({ kind, raw, name, facts, doc, editing, onEditing }: Props) {
  const rights = useEditRights(kind);
  const [saved, setSaved] = useState(false);
  // A vendor application has no fields the office may correct against its papers.
  const mayEdit = kind !== "vendor" && rights.mayEdit && (kind === "vehicle" || rights.evidence);

  if (editing) return <EditBoxes kind={kind} raw={raw} name={name} doc={doc} onCancel={() => onEditing(false)} onSaved={() => { setSaved(true); onEditing(false); }} />;
  if (!facts.length && !mayEdit) return null;
  return (
    <div className="vrf-info">
      <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || "Not recorded"}</dd></div>)}</dl>
      {mayEdit && <Button size="sm" icon="pencil" onClick={() => { setSaved(false); onEditing(true); }}>Edit</Button>}
      {saved && <span className="vrf-info-saved" role="status"><Icon name="circle-check" size={14} />Saved</span>}
    </div>
  );
}

function EditBoxes({ kind, raw, name, doc, onCancel, onSaved }: { kind: PartnerKind; raw: Raw; name: string; doc: VerifyDoc; onCancel: () => void; onSaved: () => void }) {
  const data = useOfficeData();
  const vehicle = kind === "vehicle";
  const [categories, setCategories] = useState<VehicleCategory[] | null>(null);
  // Only what was typed here; every other box follows the saved record.
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [reason, setReason] = useState(`Corrected after checking: ${doc.label}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => (vehicle ? subscribeVehicleCategories(setCategories, () => setCategories([])) : undefined), [vehicle]);

  const boxes: Box[] = [];
  let before: VehicleForm | null = null;
  let categoryId = "";
  if (vehicle) {
    const f = vehicleFormOf(raw);
    before = f;
    categoryId = f.categoryId || categories?.find((c) => c.name === f.category)?.id || "";
    const text = (key: keyof VehicleForm, label: string, type: Box["type"] = "text"): Box => ({ key, label, value: f[key], type });
    const date = VEHICLE_DATES[doc.key.split(":")[1] ?? ""];
    boxes.push(
      text("vehicleNumber", "Vehicle number"), text("make", "Make"), text("model", "Model"),
      {
        key: "categoryId", label: "Category", value: categoryId, type: "select",
        options: [...(categoryId ? [] : [{ value: "", label: f.category ? `Now: ${f.category}` : "Choose" }]), ...(categories ?? []).map((c) => ({ value: c.id, label: c.name }))],
      },
      {
        key: "fuelType", label: "Fuel type", value: f.fuelType, type: "select",
        options: [...((FUEL_TYPES as readonly string[]).includes(f.fuelType) ? [] : [{ value: f.fuelType, label: f.fuelType ? `Now: ${f.fuelType}` : "Choose" }]), ...FUEL_TYPES.map((x) => ({ value: x, label: x }))],
      },
      text("seatingCapacity", "Seats", "number"), text("year", "Year"), text("rcNumber", "RC number"),
      ...(date ? [text(date[0], date[1], "date")] : []),
    );
  } else {
    for (const f of detailFields(kind, raw)) {
      if (!DRIVER_KEYS.includes(f.key) && !f.key.startsWith("vehicleInfo.")) continue;
      const missing = f.options && !f.options.includes(f.value) ? [{ value: f.value, label: f.value ? `Now: ${f.value}` : "Choose" }] : [];
      boxes.push({ key: f.key, label: f.label, value: f.value, type: f.type, options: f.options && [...missing, ...f.options.map((x) => ({ value: x, label: x }))] });
    }
  }
  const valueOf = (b: Box) => changes[b.key] ?? b.value;
  const set = (key: string, value: string) => { setChanges((c) => ({ ...c, [key]: value })); setError(null); };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const edited = Object.fromEntries(boxes.filter((b) => valueOf(b).trim() !== b.value.trim()).map((b) => [b.key, valueOf(b)]));
    if (!Object.keys(edited).length) return setError("Nothing was changed.");
    if (reason.trim().length < 5) return setError("Write what was wrong (at least 5 characters).");
    setBusy(true);
    setError(null);
    try {
      if (before) {
        const form: VehicleForm = { ...before, ...edited };
        if (edited.categoryId !== undefined) form.category = categories?.find((c) => c.id === edited.categoryId)?.name ?? before.category;
        await saveVehicleDetails({ raw, form, reason: reason.trim(), categories: categories ?? [], drivers: data.drivers, bookings: data.bookings ?? [] });
      } else {
        await savePartnerDetails(kind, raw, edited, reason);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof VehicleActionError || err instanceof PartnerDetailError ? err.message : "Not saved. Check your permissions and try again.");
      setBusy(false);
    }
  };

  return (
    <form className="vrf-info vrf-info--edit" onSubmit={save} aria-label={`Edit details of ${name}`} noValidate>
      {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
      <div className="vrf-info-boxes">
        {boxes.map((b) => (
          <label key={b.key} className="ds-field"><span>{b.label}</span>
            {b.type === "date" ? <DateField label={b.label} clearable={false} value={valueOf(b)} onChange={(v) => set(b.key, v)} />
              : b.type === "select" ? (
                <select className="ds-select" value={valueOf(b)} onChange={(e) => set(b.key, e.target.value)}>
                  {b.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : <input className="ds-input" type={b.type === "number" ? "number" : "text"} maxLength={200} value={valueOf(b)} onChange={(e) => set(b.key, /Number$/.test(b.key) ? e.target.value.toUpperCase() : e.target.value)} />}
          </label>
        ))}
        <label className="ds-field vrf-info-reason"><span>What was wrong</span><input className="ds-input" maxLength={200} value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} /></label>
      </div>
      <div className="vrf-info-actions">
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" icon="check" loading={busy} disabled={vehicle && (categories === null || data.bookings === null)}>Save</Button>
      </div>
    </form>
  );
}
