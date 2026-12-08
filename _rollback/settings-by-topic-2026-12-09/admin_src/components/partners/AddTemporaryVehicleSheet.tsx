// Admin "Add temporary vehicle": a brand-new vehicle that has only its purchase invoice and insurance, so there is no RC yet.
// Everything is typed by the office (no scans, no uploads): the same details as Add vehicle, with the invoice in place of the RC.
// The office fixes the last day the temporary ID is valid and the server makes the ID (functions/src/identityRegistration.ts
// registerVehicle). Until that day the vehicle runs like any approved one; on it the documents-run-out rule
// (functions/src/eligibility.ts, rcExpiry) keeps it off every trip. Once the RC arrives, "Edit vehicle details" replaces the
// temporary ID with the real registration number.
// It is its own form on purpose: the normal Add vehicle (AddVehicleSheet.tsx) starts from the RC and is unchanged.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ActionError, callFunction } from "../../services/callables";
import { FUEL_TYPES, VehicleActionError, approvalBlockers, eligibleDrivers, newVehicleId, type FleetVehicle } from "../../services/vehicleService";
import {
  ALL_CATEGORIES, GENERIC_SEATS, MAKES, OTHER_MAKE, OTHER_MODEL, categoryFor, defaultSeats, lockedSeats, matchModel, modelsOf,
  seatChoices, usualFuel,
} from "../../config/vehicleCatalog";
import { isVehicleYear, vehicleYearMessage } from "../../domain/vehicleYear";
import { pairNewVehicle } from "../../domain/partners";
import { useOfficeData } from "../../hooks/useOfficeData";
import { isoDateIST } from "../../utils/time";
import { Modal } from "../Feedback";
import { Badge, Button, Icon, InfoTip } from "../ui";
import { DateField } from "../DateTimePicker";
import dieselIcon from "../../assets/fuel/diesel.png";
import petrolIcon from "../../assets/fuel/petrol.png";
import cngIcon from "../../assets/fuel/cng.png";
import electricIcon from "../../assets/fuel/electric.png";
import "../../styles/addVehicle.css";

/** The most days ahead the office may fix the validity (the server refuses more: functions/src/domain/temporaryVehicle.ts). */
const MAX_DAYS = 180;
const FUEL_ICON: Record<string, string> = { Diesel: dieselIcon, Petrol: petrolIcon, CNG: cngIcon, Electric: electricIcon };

const CHECKS = [
  "Purchase invoice checked against the vehicle (chassis and engine number)",
  "Insurance validity checked",
  "Temporary ID validity checked against the temporary registration, if one was given",
];

const shownDate = (iso: string) => iso.split("-").reverse().join("-");
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const fuelFor = (category: string, fuel: string) => (category === "Bike" && fuel === "Diesel" ? "Petrol" : fuel);

const EMPTY = {
  validUntil: "", invoiceNumber: "", invoiceDate: "",
  make: "", model: "", category: "", year: "", seats: 0, fuel: "Diesel", color: "", roofCarrier: false,
  insurancePolicyNo: "", insuranceExpiry: "", permitNumber: "", permitExpiry: "", fitnessExpiry: "",
  role: "Nesam Driver", vendorId: "", driverId: "", reference: "", note: "",
};

export default function AddTemporaryVehicleSheet({ onClose, onDone }: { onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const [id] = useState(newVehicleId);
  const [f, setF] = useState(EMPTY);
  const [makeChoice, setMakeChoice] = useState("");
  const [modelChoice, setModelChoice] = useState("");
  const [checks, setChecks] = useState([false, false, false]);
  const [approve, setApprove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorBox = useRef<HTMLDivElement>(null);
  const set = (p: Partial<typeof EMPTY>) => setF((x) => ({ ...x, ...p }));
  const today = isoDateIST(new Date());
  const earliest = addDays(today, 1);
  const latest = addDays(today, MAX_DAYS);

  useEffect(() => {
    if (error) errorBox.current?.scrollIntoView({ block: "center" });
  }, [error]);

  // ── Make → model → category + seats (the same choices as Add vehicle) ──
  const catalogMake = makeChoice && makeChoice !== OTHER_MAKE ? makeChoice : "";
  const catalogModel = catalogMake && modelChoice !== OTHER_MODEL ? matchModel(catalogMake, modelChoice) : undefined;
  const typedMake = makeChoice === OTHER_MAKE;
  const typedModel = typedMake || (!!catalogMake && modelChoice === OTHER_MODEL);
  const fixedSeats = lockedSeats(f.category, catalogModel);
  const seatOptions = fixedSeats ? [fixedSeats] : catalogModel ? seatChoices(catalogModel) : GENERIC_SEATS;
  useEffect(() => {
    if (fixedSeats && f.seats !== fixedSeats) set({ seats: fixedSeats });
  }, [fixedSeats, f.seats]);

  const pickMake = (v: string) => {
    setMakeChoice(v);
    setModelChoice("");
    set(v === OTHER_MAKE || !v ? { make: "", model: "" } : { make: v, model: "", category: "", seats: 0 });
  };
  const pickModel = (v: string) => {
    setModelChoice(v);
    if (v === OTHER_MODEL || !v) return set({ model: "", category: "", seats: 0 });
    const cm = matchModel(catalogMake, v);
    if (!cm) return;
    const seats = defaultSeats(cm);
    set({ model: cm.name, seats, category: categoryFor(cm, seats), fuel: usualFuel(catalogMake, cm.name) });
  };
  const pickCategory = (category: string) => setF((x) => ({ ...x, category, fuel: fuelFor(category, x.fuel) }));
  const pickSeats = (seats: number) => setF((x) => ({ ...x, seats, category: catalogModel ? categoryFor(catalogModel, seats) : x.category }));

  const isBike = f.category === "Bike";
  const noCarrier = isBike || f.category === "Auto";
  const roofRequired = !noCarrier && f.fuel === "CNG";
  const roofOffered = !noCarrier && (f.seats === 6 || roofRequired);
  const roofOn = roofRequired || f.roofCarrier;

  // ── The office rules ──
  const expired = !!f.insuranceExpiry && f.insuranceExpiry <= today;
  const insuranceShort = !!f.insuranceExpiry && !expired && !!f.validUntil && f.insuranceExpiry < f.validUntil;
  const pending = checks.filter((c) => !c).length + (f.insuranceExpiry && !expired ? 0 : 1) + (approve ? 0 : 1);
  const blockers = approvalBlockers({
    category: f.category, temporary: true, tempValidUntil: f.validUntil, invoiceNumber: f.invoiceNumber.trim(),
    insuranceExpiry: f.insuranceExpiry, permitExpiry: isBike ? "" : f.permitExpiry, fitnessExpiry: isBike ? "" : f.fitnessExpiry,
    // The bike photos are not asked here: they are taken when the vehicle is verified.
    photoUrl: "attached", backPhotoUrl: "attached",
  } as FleetVehicle);

  const pairable = f.role === "Nesam Driver" || f.vendorId
    ? eligibleDrivers(f.role === "Nesam Partner" ? f.vendorId : "", data.drivers).filter((d) => !d.assignedVehicleId || !data.vehicleById.has(d.assignedVehicleId))
    : [];

  const problem = () => {
    if (!f.validUntil) return "Choose the last day this temporary ID is valid.";
    if (f.validUntil < earliest || f.validUntil > latest) return `The validity must be after today and within ${MAX_DAYS} days.`;
    // Only the validity is needed to make the ID; everything else is filled in when the office has it.
    if (f.year && !isVehicleYear(f.year)) return vehicleYearMessage();
    if (f.role === "Nesam Partner" && !f.vendorId) return "Choose the Nesam partner this vehicle belongs to.";
    if (approve && expired) return `The insurance expired on ${shownDate(f.insuranceExpiry)}. It cannot be approved.`;
    if (approve && !pending && blockers.length) return `Cannot approve yet — ${blockers.join("; ")}.`;
    return "";
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const wrong = problem();
    if (wrong) return setError(wrong);
    setError(null);
    setBusy(true);
    const vendorId = f.role === "Nesam Partner" ? f.vendorId : "";
    try {
      const approvalStatus = approve && !pending ? "Approved" : f.insuranceExpiry ? "Unapproved" : "Incomplete";
      // The server makes the temporary ID and fixes the validity as the vehicle's registration end date.
      const r = await callFunction<unknown, { vehicleId: string; vehicleNumber: string }>("registerVehicle", {
        vehicleId: id,
        entry: { reason: f.reference, remarks: f.note },
        vehicle: {
          source: "admin", temporary: true, tempValidUntil: f.validUntil,
          invoiceNumber: f.invoiceNumber.trim(), invoiceDate: f.invoiceDate,
          make: f.make.trim(), model: f.model.trim(), category: f.category, year: f.year, color: f.color.trim(), seatingCapacity: f.seats, fuelType: f.fuel,
          vendorId, vendorName: data.vendorById.get(vendorId)?.companyName || "",
          status: "Active", docStatus: approvalStatus === "Approved" ? "Approved" : "Pending", approvalStatus, accountStatus: "Active", rejectionReason: "",
          insurancePolicyNo: f.insurancePolicyNo.trim(), insuranceExpiry: f.insuranceExpiry,
          permitNumber: isBike ? "" : f.permitNumber.trim(), permitExpiry: isBike ? "" : f.permitExpiry, fitnessExpiry: isBike ? "" : f.fitnessExpiry,
          roofCarrier: roofOffered && roofOn,
        },
      });
      let pairNote = "";
      const driver = pairable.find((d) => d.id === f.driverId);
      if (driver) {
        pairNote = await pairNewVehicle(r.vehicleId, r.vehicleNumber, { id: driver.id, name: driver.name })
          .then(() => ` Paired with ${driver.name}.`)
          .catch(() => ` It was not paired with ${driver.name}: pair them in the vehicle's Edit vehicle details.`);
      }
      onDone(`Temporary ID ${r.vehicleNumber} created · valid till ${shownDate(f.validUntil)} · ${approvalStatus}.${pairNote}`);
    } catch (err) {
      setError(err instanceof ActionError || err instanceof VehicleActionError ? err.message : "The record was not created. Check your permissions and try again.");
      setBusy(false);
    }
  };

  return (
    <Modal title="Add temporary vehicle" onClose={onClose} busy={busy} size="lg" footNote="Temporary ID · Audited office entry"
      footer={<Button variant="primary" type="submit" form="add-temp-form" loading={busy}>Create temporary ID</Button>}>
      <form id="add-temp-form" onSubmit={save} className="avx" noValidate>
        {error ? <div ref={errorBox} className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div> : null}

        {/* Same layout as Add vehicle; the temporary ID card stands where the RC is, and nothing is scanned or uploaded. */}
        <section className="avx-card">
          <strong className="avx-title">Temporary ID<InfoTip title="Temporary ID" what="For a new vehicle that has only its purchase invoice and insurance. The system makes the ID when you save, and every detail is typed here. The vehicle can take trips until the last valid day you choose; after that it is kept off every trip until the real registration number is entered in Edit vehicle details." /></strong>
          <div className="avx-pair">
            <label className="ds-field"><span>Valid until (last day)</span>
              <DateField label="Temporary ID valid until" value={f.validUntil} min={earliest} max={latest} clearable={false} onChange={(validUntil) => set({ validUntil })} />
            </label>
            <label className="ds-field"><span>Invoice date · optional</span>
              <DateField label="Invoice date" value={f.invoiceDate} max={today} onChange={(invoiceDate) => set({ invoiceDate })} />
            </label>
          </div>
          <label className="ds-field avx-plate">
            <span>Purchase invoice number · optional</span>
            <input className="ds-input" value={f.invoiceNumber} placeholder="INV-0000" onChange={(e) => set({ invoiceNumber: e.target.value.toUpperCase() })} />
          </label>
        </section>

        <section className="avx-card">
          <div className="avx-pair">
            <Select label="Make" value={makeChoice} onChange={pickMake} placeholder="Choose make" options={MAKES} />
            <Select label="Model" value={modelChoice} onChange={pickModel} placeholder={makeChoice ? "Choose model" : "Choose make first"} disabled={!makeChoice}
              options={catalogMake ? [...modelsOf(catalogMake).map((m) => m.name), OTHER_MODEL] : typedMake ? [OTHER_MODEL] : []} />
          </div>
          {typedModel ? (
            <div className="avx-pair">
              {typedMake ? <label className="ds-field"><span>Make name</span><input className="ds-input" value={f.make} onChange={(e) => set({ make: e.target.value })} /></label> : <span />}
              <label className="ds-field"><span>Model name</span><input className="ds-input" value={f.model} onChange={(e) => set({ model: e.target.value })} /></label>
            </div>
          ) : null}
          <div className="avx-trio">
            {typedModel
              ? <Select label="Category" value={f.category} onChange={pickCategory} placeholder="Choose" options={[...ALL_CATEGORIES]} />
              : <label className="ds-field"><span>Category</span><input className="ds-input" value={f.category} placeholder="From model" readOnly /></label>}
            <label className="ds-field"><span>Year</span><input className="ds-input" inputMode="numeric" value={f.year} placeholder="2026" onChange={(e) => set({ year: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></label>
            <label className="ds-field"><span>Seats (without driver)</span>
              <select className="ds-select" value={f.seats || ""} disabled={!!fixedSeats || (!catalogModel && !typedModel)} onChange={(e) => pickSeats(Number(e.target.value))}>
                <option value="">Choose</option>
                {seatOptions.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
          <label className="ds-field"><span>Colour · optional</span><input className="ds-input" value={f.color} onChange={(e) => set({ color: e.target.value })} /></label>
          <div className="ds-field"><span>Fuel type</span>
            <div className="avx-fuels" role="radiogroup" aria-label="Fuel type">
              {FUEL_TYPES.filter((x) => !isBike || x !== "Diesel").map((x) => (
                <button key={x} type="button" role="radio" aria-checked={f.fuel === x} data-fuel={x} onClick={() => set({ fuel: x })}>
                  <i><img src={FUEL_ICON[x]} alt="" /></i>{x}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* The papers, one row each as in Add vehicle, but typed: a number and the date it runs to. Every one is optional. */}
        <section className="avx-card avx-list">
          <TypedRow icon="shield-check" title="Insurance" state={f.insuranceExpiry ? `Valid till ${shownDate(f.insuranceExpiry)}` : ""}>
            <label className="ds-field"><span>Policy number</span><input className="ds-input" value={f.insurancePolicyNo} onChange={(e) => set({ insurancePolicyNo: e.target.value.toUpperCase() })} /></label>
            <TillField label="Insurance valid until" value={f.insuranceExpiry} onChange={(insuranceExpiry) => set({ insuranceExpiry })} />
          </TypedRow>
          {isBike ? null : (
            <>
              <TypedRow icon="file-text" title="Permit" state={f.permitExpiry ? `Valid till ${shownDate(f.permitExpiry)}` : ""}>
                <label className="ds-field"><span>Permit number</span><input className="ds-input" value={f.permitNumber} onChange={(e) => set({ permitNumber: e.target.value.toUpperCase() })} /></label>
                <TillField label="Permit valid until" value={f.permitExpiry} onChange={(permitExpiry) => set({ permitExpiry })} />
              </TypedRow>
              <TypedRow icon="badge-check" title="Fitness certificate (FC)" state={f.fitnessExpiry ? `Valid till ${shownDate(f.fitnessExpiry)}` : ""}>
                <TillField label="Fitness certificate valid until" value={f.fitnessExpiry} onChange={(fitnessExpiry) => set({ fitnessExpiry })} />
              </TypedRow>
            </>
          )}
          {roofOffered ? <label className="avx-check avx-roof"><input type="checkbox" checked={roofOn} disabled={roofRequired} onChange={(e) => set({ roofCarrier: e.target.checked })} />{roofRequired ? "Roof carrier (CNG)" : "Roof carrier available"}</label> : null}
          {expired ? <p className="avx-warn" role="alert">The insurance expired on {shownDate(f.insuranceExpiry)}. It cannot be approved. Untick approval to save the record on hold, or enter the renewed validity.</p> : null}
          {insuranceShort ? <p className="avx-warn" role="status">The insurance ends before the temporary ID does ({shownDate(f.insuranceExpiry)}). The vehicle stays off trips that end after it.</p> : null}
        </section>

        <section className="avx-card">
          <div className="ds-field"><span>Vehicle for</span><div className="ds-seg">{(["Nesam Driver", "Nesam Partner"] as const).map((r) => <button key={r} type="button" aria-pressed={f.role === r} onClick={() => set({ role: r, vendorId: "", driverId: "" })}>{r}</button>)}</div></div>
          {f.role === "Nesam Partner" && <label className="ds-field"><span>Nesam Partner</span><select className="ds-select" value={f.vendorId} onChange={(e) => set({ vendorId: e.target.value, driverId: "" })}><option value="">Choose Nesam partner</option>{data.vendors.map((v) => <option key={v.id} value={v.id}>{v.companyName || v.name}</option>)}</select></label>}
          <label className="ds-field"><span>{f.role === "Nesam Driver" ? "Nesam Driver" : "Fleet Driver"} · optional<InfoTip title="Which drivers show" what="Approved drivers without a vehicle." /></span><select className="ds-select" value={f.driverId} onChange={(e) => set({ driverId: e.target.value })} disabled={f.role === "Nesam Partner" && !f.vendorId}><option value="">{f.role === "Nesam Driver" ? "No driver yet / NESAM own vehicle" : "No driver yet"}</option>{pairable.map((d) => <option key={d.id} value={d.id}>{[d.name, d.phone].filter(Boolean).join(" · ")}</option>)}</select></label>
        </section>

        <section className="avx-card">
          <strong className="avx-title">Office verification<InfoTip title="Approval" what="Missing or expired papers stay Pending. The vehicle takes trips only once it is approved and only while the temporary ID is valid." /></strong>
          <div className="avx-pair">
            <label className="ds-field"><span>Verification / call reference · optional</span><input className="ds-input" value={f.reference} onChange={(e) => set({ reference: e.target.value })} /></label>
            <label className="ds-field"><span>Office note · optional</span><input className="ds-input" value={f.note} onChange={(e) => set({ note: e.target.value })} /></label>
          </div>
          <div className="avx-checks">
            {CHECKS.map((l, i) => <label key={l} className="avx-check"><input type="checkbox" checked={checks[i]} onChange={(e) => setChecks(checks.map((c, j) => (j === i ? e.target.checked : c)))} />{l}</label>)}
            <label className="avx-check avx-approve"><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} />Approve after all verification checks pass</label>
          </div>
          <div className="avx-state"><Badge tone={pending || blockers.length ? "amber" : "green"}>{pending ? `${pending} checks pending` : blockers.length ? "Details pending" : "All checks passed"}</Badge></div>
        </section>
      </form>
    </Modal>
  );
}

/** One paper, as a row of the Add vehicle list but without a scan or upload: what it is, what is typed, and its date. */
function TypedRow({ icon, title, state, children }: { icon: "shield-check" | "file-text" | "badge-check"; title: string; state: string; children: ReactNode }) {
  return (
    <div className="avx-row">
      <div className="avx-row-head">
        <Icon name={icon} size={16} />
        <span className="avx-row-name"><strong>{title}</strong><small>{state || "Not added"}</small></span>
      </div>
      {children}
    </div>
  );
}

function TillField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <div className="ds-field avx-till"><span>Valid till</span><DateField label={label} value={value} onChange={onChange} /></div>;
}

function Select({ label, value, onChange, placeholder, options, disabled }: { label: string; value: string; onChange: (v: string) => void; placeholder: string; options: readonly string[]; disabled?: boolean }) {
  return (
    <label className="ds-field"><span>{label}</span>
      <select className="ds-select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}
