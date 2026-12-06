import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { arrayUnion, doc, serverTimestamp, Timestamp, updateDoc } from "firebase/firestore";
import { categoryTitle } from "../../domain/categoryLabel";
import type { Raw } from "../../domain/partners";
import { useOfficeData } from "../../hooks/useOfficeData";
import { subscribeVehicleCategories } from "../../services/adminFirestoreService";
import { auth, db } from "../../services/firebase";
import {
  FUEL_TYPES, VehicleActionError, activeTripFor, eligibleDrivers, mapVehicle, saveVehicle, uploadVehicleDocument, validateVehicleInput,
  type FleetVehicle, type VehicleDocKind, type VehicleFieldErrors, type VehicleInput,
} from "../../services/vehicleService";
import type { Vehicle, VehicleCategory } from "../../types";
import { displayName } from "../../utils/displayFormat";
import { BookingLink } from "../peek/BookingLink";
import { DateField } from "../DateTimePicker";
import { Modal } from "../Feedback";
import InfoTip from "../ui/InfoTip";
import FileViewer from "./FileViewer";
import "../../styles/vehicleFiles.css";

/** What the history line calls each changed value. */
const LABEL: Partial<Record<keyof VehicleInput, string>> = {
  vehicleNumber: "vehicle number", categoryId: "category", category: "category", make: "make", model: "model", year: "year",
  seatingCapacity: "seats", fuelType: "fuel type", assignedDriverId: "driver", rcNumber: "RC number", rcDocUrl: "RC file",
  insuranceExpiry: "insurance date", insuranceDocUrl: "insurance file", permitExpiry: "permit date", statePermitDocUrl: "permit file",
  fitnessExpiry: "fitness date", fitnessDocUrl: "fitness file",
};

const inputFrom = (v: FleetVehicle, categories: VehicleCategory[]): VehicleInput => {
  // Older vehicles store only the category name; link it to the master record.
  const cat =
    categories.find((c) => c.id === v.categoryId) ||
    categories.find((c) => c.name.trim().toLowerCase() === v.category.toLowerCase() || (c.code || "").toLowerCase() === v.category.toLowerCase());
  return {
    vehicleNumber: v.vehicleNumber,
    // Owner and operational status are not on this form: Transfer attachment and the service buttons change them.
    vendorId: v.vendorId, vendorName: v.vendorName, status: v.status,
    categoryId: cat?.id || v.categoryId, category: cat?.name || v.category,
    make: v.make, model: v.model, year: v.year, seatingCapacity: v.seatingCapacity,
    fuelType: (FUEL_TYPES as readonly string[]).includes(v.fuelType) ? v.fuelType : "",
    assignedDriverId: v.assignedDriverId,
    rcNumber: v.rcNumber, rcDocUrl: v.rcDocUrl,
    insuranceExpiry: v.insuranceExpiry, insuranceDocUrl: v.insuranceDocUrl,
    fitnessExpiry: v.fitnessExpiry, fitnessDocUrl: v.fitnessDocUrl,
    permitExpiry: v.permitExpiry, statePermitDocUrl: v.statePermitDocUrl,
  };
};

/** The office's one edit form for a vehicle: details, driver and papers. */
export default function VehicleEditForm({ raw, onClose, onDone }: { raw: Raw; onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const existing = useMemo(() => mapVehicle(raw as unknown as Vehicle), [raw]);
  const vehicles = useMemo(() => data.vehicles.map(mapVehicle), [data.vehicles]);
  const bookings = data.bookings ?? [];
  const [categories, setCategories] = useState<VehicleCategory[] | null>(null);
  useEffect(() => subscribeVehicleCategories(setCategories, () => setCategories([])), []);
  const [input, setInput] = useState<VehicleInput>(() => inputFrom(existing, []));
  const [before, setBefore] = useState<VehicleInput>(() => inputFrom(existing, []));
  // The category list arrives after the form opens: link an older name to it once, without counting that as a change.
  const linked = useRef(false);
  useEffect(() => {
    if (linked.current || !categories?.length) return;
    linked.current = true;
    const start = inputFrom(existing, categories);
    setBefore(start);
    setInput((prev) => ({ ...prev, categoryId: start.categoryId, category: start.category }));
  }, [categories, existing]);

  const [reason, setReason] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);

  const set = <K extends keyof VehicleInput>(key: K, value: VehicleInput[K]) => {
    setError(null);
    setInput((prev) => ({ ...prev, [key]: value }));
  };
  const errors: VehicleFieldErrors = useMemo(() => validateVehicleInput(input, { vehicles, editingId: existing.id }), [input, vehicles, existing]);
  const err = (k: keyof VehicleInput) => (submitted ? errors[k] : undefined);

  const categoryOptions = (categories ?? [])
    .filter((c) => c.status === "Active" || c.id === input.categoryId)
    .sort((a, b) => (a.displayOrder || 99) - (b.displayOrder || 99));
  const driverOptions = eligibleDrivers(input.vendorId, data.drivers);
  const currentDriver = data.drivers.find((d) => d.id === input.assignedDriverId);
  const trip = activeTripFor(existing, bookings);

  const onCategoryChange = (categoryId: string) => {
    const cat = categories?.find((c) => c.id === categoryId);
    setError(null);
    setInput((prev) => ({ ...prev, categoryId, category: cat?.name || "", seatingCapacity: prev.seatingCapacity || cat?.seatingCapacity || 0 }));
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setError(null);
    if (Object.keys(errors).length) return setError("Please fix the highlighted fields.");
    if (uploads > 0) return setError("Please wait for the document uploads to finish.");
    const changed = (Object.keys(LABEL) as (keyof VehicleInput)[]).filter((k) => String(input[k]) !== String(before[k]));
    if (!changed.length) return setError("Nothing was changed.");
    if (reason.trim().length < 5) return setError("Write what was changed and why (at least 5 characters).");
    // Category and seats decide which duties the vehicle may take, so they stay as they are while it is on one.
    if (trip && changed.some((k) => k === "categoryId" || k === "category" || k === "seatingCapacity")) {
      return setError(`This vehicle is on duty ${trip.bookingId || trip.id}. Change the category or seats after it ends.`);
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await saveVehicle({ id: existing.id, input, existing, vehicles, drivers: data.drivers, bookings });
      const names = Array.from(new Set(changed.map((k) => LABEL[k])));
      await updateDoc(doc(db, "vehicles", existing.id), {
        statusHistory: arrayUnion({ action: `Details corrected by office: ${names.join(", ")}`, reason: reason.trim(), byName: auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff", at: Timestamp.now() }),
        updatedAt: serverTimestamp(),
      });
      onDone(`${input.vehicleNumber.toUpperCase()}: details saved.`);
    } catch (ex) {
      setError(ex instanceof VehicleActionError ? ex.message : "Not saved. Check your permissions and try again.");
      savingRef.current = false;
      setSaving(false);
    }
  };

  const field = "w-full p-2.5 border rounded-lg text-[12px] focus:outline-none focus:border-brand";
  const cls = (k: keyof VehicleInput) => `${field} ${err(k) ? "border-red-400" : "border-line"}`;
  const label = "block text-[11px] font-bold text-ink mb-1";
  const problem = (k: keyof VehicleInput) => (err(k) ? <p className="text-[10px] text-red-600 mt-1">{err(k)}</p> : null);
  const busyUpload = (b: boolean) => setUploads((n) => Math.max(0, n + (b ? 1 : -1)));

  const upload = (name: string, kind: VehicleDocKind, key: "rcDocUrl" | "insuranceDocUrl" | "statePermitDocUrl" | "fitnessDocUrl") => (
    <DocumentUpload label={name} kind={kind} vehicleId={existing.id} vendorId={input.vendorId} url={input[key]} onUrl={(u) => set(key, u)} onBusy={busyUpload} />
  );
  const expiry = (name: string, id: string, hint: string, aria: string, key: "insuranceExpiry" | "permitExpiry" | "fitnessExpiry", kind: VehicleDocKind, urlKey: "insuranceDocUrl" | "statePermitDocUrl" | "fitnessDocUrl") => (
    <div className="vdx-doc">
      <label htmlFor={id}><strong>{name}</strong><small>{hint}</small></label>
      <div>
        <DateField id={id} label={aria} value={input[key]} onChange={(v) => set(key, v)} className={cls(key)} />
        {problem(key)}
      </div>
      {upload(name, kind, urlKey)}
    </div>
  );

  return (
    <Modal
      title="Edit vehicle details"
      subtitle={existing.vehicleNumber}
      onClose={onClose}
      busy={saving}
      size="lg"
      footer={
        <>
          <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 border border-line rounded-lg text-[12px] font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50">Cancel</button>
          <button type="submit" form="vehicle-edit-form" disabled={saving || uploads > 0 || categories === null || data.bookings === null} className="px-6 py-2 text-[12px] font-bold text-white rounded-lg shadow-sm hover:opacity-90 disabled:opacity-50" style={{ background: "#d6162a" }}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </>
      }
    >
      <form id="vehicle-edit-form" onSubmit={save} noValidate className="vdx space-y-4 text-xs">
        {error && <div role="alert" className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl font-semibold">{error}</div>}
        {trip && (
          <div className="p-3 bg-orange-50 border border-orange-200 text-orange-800 rounded-xl">
            On trip <BookingLink id={trip.id}>{trip.bookingId || trip.id}</BookingLink>: the number and driver are locked until the trip ends.
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-start">
          <div className="md:col-span-2">
            <label className={label} htmlFor="v-number">Registration number *</label>
            <input id="v-number" value={input.vehicleNumber} onChange={(e) => set("vehicleNumber", e.target.value.toUpperCase())} disabled={!!trip} className={`${cls("vehicleNumber")} font-mono uppercase disabled:bg-gray-50`} />
            {problem("vehicleNumber")}
            {existing.temporary ? (
              <p className="text-[10px] text-amber-700 mt-1" role="note">
                Temporary ID, valid until {(existing.tempValidUntil || "").split("-").reverse().join("-") || "—"}. When the RC arrives, type the registration number from it here, add the RC number and file below, and save. The vehicle then goes back for approval.
              </p>
            ) : null}
          </div>
          <div className="md:col-span-2">
            <label className={label} htmlFor="v-driver">Assigned driver<InfoTip title="Assigned driver" what={input.vendorId ? "Approved drivers of this Nesam partner's fleet." : "Approved independent drivers (not attached to a Nesam partner)."} /></label>
            <select id="v-driver" value={input.assignedDriverId} onChange={(e) => set("assignedDriverId", e.target.value)} disabled={!!trip} className={`${cls("assignedDriverId")} bg-white disabled:bg-gray-50`}>
              <option value="">Unassigned</option>
              {currentDriver && !driverOptions.some((d) => d.id === currentDriver.id) && <option value={currentDriver.id}>{displayName(currentDriver.name)} (current)</option>}
              {driverOptions.map((d) => {
                const other = vehicles.find((x) => x.assignedDriverId === d.id && x.id !== existing.id);
                return <option key={d.id} value={d.id}>{displayName(d.name)} ({d.phone}){other ? ` — moves from ${other.vehicleNumber}` : ""}</option>;
              })}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className={label} htmlFor="v-category">Category *</label>
            <select id="v-category" value={input.categoryId} onChange={(e) => onCategoryChange(e.target.value)} className={`${cls("categoryId")} bg-white`}>
              <option value="">{input.category && !input.categoryId ? `${input.category} (not in master list)` : "Choose category"}</option>
              {categoryOptions.map((c) => <option key={c.id} value={c.id}>{categoryTitle(c)} ({c.seatingCapacity} seats){c.status !== "Active" ? " — inactive" : ""}</option>)}
            </select>
            {problem("categoryId")}
          </div>
          <div className="md:col-span-2">
            <label className={label} htmlFor="v-make">Make *</label>
            <input id="v-make" value={input.make} onChange={(e) => set("make", e.target.value)} className={cls("make")} />
            {problem("make")}
          </div>
          <div className="md:col-span-2">
            <label className={label} htmlFor="v-model">Model *</label>
            <input id="v-model" value={input.model} onChange={(e) => set("model", e.target.value)} className={cls("model")} />
            {problem("model")}
          </div>
          <div className="md:col-span-2">
            <label className={label} htmlFor="v-year">Year *</label>
            <input id="v-year" inputMode="numeric" value={input.year} onChange={(e) => set("year", e.target.value.replace(/\D/g, "").slice(0, 4))} className={cls("year")} />
            {problem("year")}
          </div>
          <div className="md:col-span-2">
            <label className={label} htmlFor="v-seats">Seats *</label>
            <input id="v-seats" inputMode="numeric" value={input.seatingCapacity || ""} onChange={(e) => set("seatingCapacity", Number(e.target.value.replace(/\D/g, "").slice(0, 2)) || 0)} className={cls("seatingCapacity")} />
            {problem("seatingCapacity")}
          </div>
          <div className="md:col-span-2">
            <label className={label} htmlFor="v-fuel">Fuel *</label>
            <select id="v-fuel" value={input.fuelType} onChange={(e) => set("fuelType", e.target.value)} className={`${cls("fuelType")} bg-white`}>
              <option value="">Choose</option>
              {FUEL_TYPES.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
            {problem("fuelType")}
          </div>
          <div className="md:col-span-2">
            <label className={label} htmlFor="v-reason">What was changed *</label>
            <input id="v-reason" value={reason} maxLength={200} onChange={(e) => { setReason(e.target.value); setError(null); }} className={`${field} border-line`} />
          </div>
        </div>

        <div className="vdx-docs">
          <h4>Documents<InfoTip title="Documents" what="Vehicles need approved RC, insurance and permit documents before they can take trips. Earlier bookings keep the old vehicle number." /></h4>
          <div className="vdx-doc">
            <label htmlFor="v-rc"><strong>Registration certificate (RC)</strong><small>RC number</small></label>
            <div>
              <input id="v-rc" aria-label="RC number" value={input.rcNumber} onChange={(e) => set("rcNumber", e.target.value.toUpperCase())} className={`${cls("rcNumber")} font-mono uppercase`} />
            </div>
            {upload("Registration certificate (RC)", "rc", "rcDocUrl")}
          </div>
          {expiry("Insurance policy", "v-ins", "Valid till", "Insurance valid till", "insuranceExpiry", "insurance", "insuranceDocUrl")}
          {expiry("Taxi / tourist permit", "v-permit", "Valid till", "Permit valid till", "permitExpiry", "permit", "statePermitDocUrl")}
          {expiry("Fitness certificate (FC)", "v-fc", "Valid till · if applicable", "Fitness (FC) valid till", "fitnessExpiry", "fitness", "fitnessDocUrl")}
        </div>
      </form>
    </Modal>
  );
}

function DocumentUpload({ label, kind, vehicleId, vendorId, url, onUrl, onBusy }: {
  label: string; kind: VehicleDocKind; vehicleId: string; vendorId: string; url: string; onUrl: (url: string) => void; onBusy: (busy: boolean) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [viewing, setViewing] = useState(false);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setUploading(true);
    onBusy(true);
    try {
      onUrl(await uploadVehicleDocument(vehicleId, vendorId, kind, file));
    } catch (e) {
      setError(e instanceof VehicleActionError ? e.message : "Upload failed. Please try again.");
    } finally {
      setUploading(false);
      onBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div>
      <div className="flex items-center gap-2 p-2 border border-dashed border-line rounded-lg min-h-[42px]">
        {url ? (
          <button type="button" className="text-[11px] font-semibold text-brand hover:underline truncate" onClick={() => setViewing(true)}>View uploaded file</button>
        ) : (
          <span className="text-[11px] text-gray-400">No file uploaded</span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" aria-label={`${url ? "Replace" : "Upload"} ${label}`} onClick={() => inputRef.current?.click()} disabled={uploading} className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-line hover:bg-gray-50 disabled:opacity-50">
            {uploading ? "Uploading…" : url ? "Replace" : "Upload"}
          </button>
          {url && !uploading && <button type="button" aria-label={`Remove ${label}`} onClick={() => onUrl("")} className="px-2 py-1 text-[11px] text-red-600 hover:bg-red-50 rounded-md">Remove</button>}
        </div>
        <input ref={inputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
      </div>
      {error && <p className="text-[10px] text-red-600 mt-1">{error}</p>}
      {viewing && url && <FileViewer files={[{ label, url }]} index={0} onIndex={() => undefined} onClose={() => setViewing(false)} />}
    </div>
  );
}
