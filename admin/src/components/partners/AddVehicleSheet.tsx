// Admin "Add vehicle". The method is the vendor app's Register vehicle form (vendor/src/components/fleet/VehicleForm.tsx): the RC
// front and back come first and fill the empty boxes, make and model set the category and seats, fuel is four boxes, and each
// paper is scanned in its own row. The office rules stay the admin's own: Nesam Driver / Nesam Partner, pairing, the three checks,
// the call reference and approval. A fuel is never locked here, as only the office may change one.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ActionError, callFunction } from "../../services/callables";
import {
  FUEL_TYPES, VehicleActionError, approvalBlockers, eligibleDrivers, formatRegNumber, newVehicleId, regKey,
  uploadVehicleDocument, validateRegNumber, type FleetVehicle,
} from "../../services/vehicleService";
import { readVehicleScan } from "../../services/vehicleScan";
import {
  ALL_CATEGORIES, GENERIC_SEATS, MAKES, OTHER_MAKE, OTHER_MODEL, categoryFor, defaultSeats, lockedSeats, matchModel, modelsOf,
  registerMake, registerModel, seatChoices, taxiMake, usualFuel,
} from "../../config/vehicleCatalog";
import type { DocumentType, FieldKey } from "../../ocr";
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

const MAX_FILE = 10 * 1024 * 1024;
const FUEL_ICON: Record<string, string> = { Diesel: dieselIcon, Petrol: petrolIcon, CNG: cngIcon, Electric: electricIcon };

/** Each paper or photo: where it is saved on the vehicle, and the file's name in storage. */
const DOCS = {
  rc: { field: "rcDocUrl", kind: "rc" },
  rcBack: { field: "rcBackDocUrl", kind: "rc-back" },
  photo: { field: "photoUrl", kind: "photo" },
  backPhoto: { field: "backPhotoUrl", kind: "back-photo" },
  insurance: { field: "insuranceDocUrl", kind: "insurance" },
  permit: { field: "statePermitDocUrl", kind: "permit" },
  fitness: { field: "fitnessDocUrl", kind: "fitness" },
  roof: { field: "roofCarrierPhotoUrl", kind: "roof-carrier" },
} as const;
type DocKey = keyof typeof DOCS;

const CHECKS = [
  "Registration certificate checked against the vehicle",
  "Insurance, fitness and permit validity checked",
  "Current official record / uploaded documents checked by office",
];

const shownDate = (iso: string) => iso.split("-").reverse().join("-");

/** A bike has no diesel version, so the form's starting fuel does not carry over to one. */
const fuelFor = (category: string, fuel: string) => (category === "Bike" && fuel === "Diesel" ? "Petrol" : fuel);

const EMPTY = {
  code: "", make: "", model: "", category: "", year: "", seats: 0, fuel: "Diesel", color: "",
  insuranceExpiry: "", permitExpiry: "", fitnessExpiry: "", roofCarrier: false,
  role: "Nesam Driver", vendorId: "", driverId: "", shownNumber: "", reference: "", note: "",
};

export default function AddVehicleSheet({ onClose, onDone }: { onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const [id] = useState(newVehicleId);
  const [f, setF] = useState(EMPTY);
  const [makeChoice, setMakeChoice] = useState("");
  const [modelChoice, setModelChoice] = useState("");
  const [files, setFiles] = useState<Partial<Record<DocKey, File>>>({});
  const [notes, setNotes] = useState<Partial<Record<DocumentType, string>>>({});
  const [reading, setReading] = useState(0);
  const [checks, setChecks] = useState([false, false, false]);
  const [approve, setApprove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorBox = useRef<HTMLDivElement>(null);
  const set = (p: Partial<typeof EMPTY>) => setF((x) => ({ ...x, ...p }));
  const today = isoDateIST(new Date());

  // The refusal is shown beside the button's end of a long form, so it is brought into view.
  useEffect(() => {
    if (error) errorBox.current?.scrollIntoView({ block: "center" });
  }, [error]);

  const plate = regKey(f.code);
  const plateOk = !validateRegNumber(f.code);
  const taken = plateOk ? data.vehicles.find((v) => regKey(v.vehicleNumber || v.number) === plate) : undefined;

  // ── Make → model → category + seats ──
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

  // ── Fill the form from a scanned paper ──
  // Reading takes some seconds, so the form is looked at again when the answer comes: nothing typed meanwhile is replaced.
  const latest = useRef({ f, makeChoice });
  latest.current = { f, makeChoice };
  // A year taken from the registration date gives way to the year of manufacture when the back of the RC is read.
  const rcRegYear = useRef("");
  const note = (type: DocumentType, text: string) => setNotes((n) => ({ ...n, [type]: text }));

  const readInto = async (type: Exclude<DocumentType, "licence">, file: File, rcBack: boolean) => {
    note(type, "Reading the details…");
    setReading((n) => n + 1);
    const had = latest.current.f;
    const asked: Partial<Record<FieldKey, string>> = type === "rc"
      // The fuel is always asked for: the box starts with a default, and the RC is what says which it is.
      ? { vehicleNumber: had.code, make: had.make, model: had.model, year: had.year === rcRegYear.current ? "" : had.year, regYear: had.year, colour: had.color, fuelType: "" }
      : { expiryDate: type === "insurance" ? had.insuranceExpiry : type === "permit" ? had.permitExpiry : had.fitnessExpiry };
    const out = await readVehicleScan(type, file, asked, today, validateRegNumber(had.code) ? undefined : regKey(had.code));
    setReading((n) => n - 1);
    if (!out.ok) return note(type, out.message);
    const v = out.values;
    const now = latest.current.f;
    const filled: string[] = [];
    const patch: Partial<typeof EMPTY> = {};
    if (type === "rc") {
      if (v.vehicleNumber && !now.code) {
        patch.code = v.vehicleNumber.toUpperCase();
        filled.push("number");
      }
      // A commercial model name ("TOUR S") says the make even when the maker was not read.
      const mk = registerMake(v.make ?? "") || taxiMake(v.model ?? "");
      if ((mk || v.make) && !now.make && !latest.current.makeChoice) {
        const cm = mk && v.model ? registerModel(mk, v.model) : undefined;
        setMakeChoice(mk || OTHER_MAKE);
        setModelChoice(cm ? cm.name : v.model ? OTHER_MODEL : "");
        patch.make = mk || v.make;
        patch.model = cm?.name ?? v.model ?? "";
        filled.push("make");
        if (patch.model) filled.push("model");
        if (mk && cm) {
          patch.seats = defaultSeats(cm);
          patch.category = categoryFor(cm, patch.seats);
          patch.fuel = usualFuel(mk, cm.name);
        }
      }
      const fuel = FUEL_TYPES.find((x) => x.toLowerCase() === (v.fuelType ?? "").toLowerCase());
      if (fuel) {
        patch.fuel = fuel;
        filled.push("fuel");
      }
      if (v.year && (!now.year || now.year === rcRegYear.current)) {
        rcRegYear.current = "";
        patch.year = v.year;
        filled.push("year");
      } else if (v.regYear && !now.year) {
        rcRegYear.current = v.regYear;
        patch.year = v.regYear;
        filled.push("year (from the registration date)");
      }
      if (v.colour && !now.color) patch.color = v.colour;
    } else if (v.expiryDate) {
      const key = type === "insurance" ? "insuranceExpiry" : type === "permit" ? "permitExpiry" : "fitnessExpiry";
      if (!now[key]) {
        patch[key] = v.expiryDate;
        filled.push("valid till date");
      }
    }
    setF((x) => {
      const next = { ...x, ...patch };
      return { ...next, fuel: fuelFor(next.category, next.fuel) };
    });
    const done = filled.length ? `Filled: ${filled.join(", ")}. Please check.`
      : out.unread ? "Could not read this file. Use a sharp, straight, close photo, or type the details."
      : out.dates.length ? `Found these dates: ${out.dates.map(shownDate).join(", ")}. Choose the right one.`
      : type === "rc" ? "Nothing new was filled. Check the details below." : "Date not filled. Choose or check it.";
    // The maker and model of a smart card RC are printed on its back.
    if (type === "rc" && !now.make && !patch.make && !out.unread) {
      return note(type, `${filled.length ? `Filled: ${filled.join(", ")}. ` : ""}Make and model were not found. ${rcBack ? "Choose them below." : "Add the Back side, or choose them below."}`);
    }
    return note(type, `${out.otherVehicle ? "This paper shows a different vehicle number. " : ""}${done}`);
  };

  const pick = (key: DocKey, file: File) => {
    if (!(file.type.startsWith("image/") || file.type === "application/pdf") || !file.size || file.size >= MAX_FILE) {
      return setError("Choose a photo or PDF smaller than 10 MB.");
    }
    setError(null);
    setFiles((x) => ({ ...x, [key]: file }));
    if (key === "rc" || key === "rcBack") void readInto("rc", file, key === "rcBack");
    else if (key === "insurance" || key === "permit" || key === "fitness") void readInto(key, file, false);
  };
  const drop = (key: DocKey) => setFiles((x) => ({ ...x, [key]: undefined }));
  const doc = (key: DocKey) => ({ file: files[key], onPick: (file: File) => pick(key, file), onDrop: () => drop(key), disabled: busy || reading > 0 });

  // Which papers this vehicle shows: a bike has no permit or FC; only a roof carrier that is ticked has its photo.
  const shownDocs = (Object.keys(DOCS) as DocKey[]).filter((k) =>
    k === "backPhoto" ? isBike : k === "permit" || k === "fitness" ? !isBike : k === "roof" ? roofOffered && roofOn : true);

  // ── The office rules ──
  // A paper that has run out never counts as checked, and cannot be approved (the server refuses it too).
  const expired = !!f.insuranceExpiry && f.insuranceExpiry <= today;
  const expiredText = expired ? `The insurance expired on ${shownDate(f.insuranceExpiry)}. It cannot be approved. Untick approval to save the record on hold, or enter the renewed validity.` : "";
  const pending = checks.filter((c) => !c).length + (f.shownNumber ? 0 : 1) + (f.insuranceExpiry && !expired ? 0 : 1) + (f.reference ? 0 : 1) + (approve ? 0 : 1);
  const has = (k: DocKey) => (shownDocs.includes(k) && files[k] ? "attached" : "");
  const blockers = approvalBlockers({
    category: f.category, rcNumber: plate, rcDocUrl: has("rc"), insuranceExpiry: f.insuranceExpiry, insuranceDocUrl: has("insurance"),
    permitExpiry: isBike ? "" : f.permitExpiry, statePermitDocUrl: has("permit"), fitnessExpiry: isBike ? "" : f.fitnessExpiry, fitnessDocUrl: has("fitness"),
    photoUrl: has("photo"), backPhotoUrl: has("backPhoto"),
  } as FleetVehicle);

  // Drivers a new vehicle can be paired with: approved, of the chosen owner, and without a vehicle record already.
  const pairable = f.role === "Nesam Driver" || f.vendorId
    ? eligibleDrivers(f.role === "Nesam Partner" ? f.vendorId : "", data.drivers).filter((d) => !d.assignedVehicleId || !data.vehicleById.has(d.assignedVehicleId))
    : [];

  const problem = () => {
    if (validateRegNumber(f.code)) return validateRegNumber(f.code);
    if (taken) return "This registration already has a permanent ID.";
    if (!f.make.trim()) return "Choose the make.";
    if (!f.model.trim()) return "Choose the model.";
    if (!(ALL_CATEGORIES as readonly string[]).includes(f.category)) return "Choose the category.";
    if (!isVehicleYear(f.year)) return vehicleYearMessage();
    if (f.seats < (isBike ? 1 : 2)) return "Choose the passenger seats.";
    if (f.role === "Nesam Partner" && !f.vendorId) return "Choose the Nesam partner this vehicle belongs to.";
    if (f.shownNumber && regKey(f.shownNumber) !== plate) return "The number shown on the RC does not match. Keep the record on Hold.";
    if (approve && expired) return expiredText;
    if (approve && !pending && blockers.length) return `Cannot approve yet — ${blockers.join("; ")}.`;
    return "";
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (reading > 0) return setError("Please wait until the scan has been read.");
    const wrong = problem();
    if (wrong) return setError(wrong);
    setError(null);
    setBusy(true);
    const number = formatRegNumber(f.code);
    const vendorId = f.role === "Nesam Partner" ? f.vendorId : "";
    try {
      // The files are saved first, so the record is never created without the papers that were attached to it.
      const urls: Record<string, string> = {};
      for (const key of shownDocs) {
        const file = files[key];
        if (file) urls[DOCS[key].field] = await uploadVehicleDocument(id, vendorId, DOCS[key].kind, file);
      }
      const approvalStatus = approve && !pending ? "Approved" : f.shownNumber && f.insuranceExpiry ? "Unapproved" : "Incomplete";
      // The server makes the Car ID (one registration number has one) and records who added it and when.
      const r = await callFunction<unknown, { vehicleId: string }>("registerVehicle", {
        vehicleId: id,
        entry: { reason: f.reference, remarks: f.note },
        vehicle: {
          source: "admin", vehicleNumber: number, number, rcNumber: plate,
          make: f.make.trim(), model: f.model.trim(), category: f.category, year: f.year, color: f.color, seatingCapacity: f.seats, fuelType: f.fuel,
          vendorId, vendorName: data.vendorById.get(vendorId)?.companyName || "",
          status: "Active", docStatus: approvalStatus === "Approved" ? "Approved" : "Pending", approvalStatus, accountStatus: "Active", rejectionReason: "",
          insuranceExpiry: f.insuranceExpiry, permitExpiry: isBike ? "" : f.permitExpiry, fitnessExpiry: isBike ? "" : f.fitnessExpiry,
          roofCarrier: roofOffered && roofOn,
          ...urls,
        },
      });
      let pairNote = "";
      const driver = pairable.find((d) => d.id === f.driverId);
      if (driver) {
        // The vehicle is already registered: a pairing that fails is reported, not thrown.
        pairNote = await pairNewVehicle(r.vehicleId, number, { id: driver.id, name: driver.name })
          .then(() => ` Paired with ${driver.name}.`)
          .catch(() => ` It was not paired with ${driver.name}: pair them in the vehicle's Edit vehicle details.`);
      }
      onDone(`${number} registered · ${approvalStatus}.${pairNote}`);
    } catch (err) {
      setError(err instanceof ActionError || err instanceof VehicleActionError ? err.message : "The record was not created. Check your permissions and try again.");
      setBusy(false);
    }
  };

  return (
    <Modal title="Add vehicle" onClose={onClose} busy={busy} size="lg" footNote="Permanent ID · Audited office entry"
      footer={<Button variant="primary" type="submit" form="add-form" loading={busy} disabled={reading > 0 || !!taken}>{reading > 0 ? "Reading scan…" : "Verify"}</Button>}>
      <form id="add-form" onSubmit={save} className="avx" noValidate>
        {error ? <div ref={errorBox} className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div> : null}

        {/* The RC comes first: scanning it fills the number and the details under it. */}
        <section className="avx-card">
          <strong className="avx-title">Registration certificate (RC)<InfoTip title="Scan the RC" what="A photo or PDF of each side fills the empty boxes. Check every value against the RC. The file is saved with the vehicle." /></strong>
          <div className="avx-sides">
            <Paper label="Front" action="Scan" {...doc("rc")} />
            <Paper label="Back" action="Scan" {...doc("rcBack")} />
          </div>
          <Note text={notes.rc} />
          <label className="ds-field avx-plate">
            <span>Registration number · Vehicle ID</span>
            <input className="ds-input" value={f.code} placeholder="TN 01 AB 1234" onChange={(e) => set({ code: e.target.value.toUpperCase() })} />
          </label>
          {taken ? <p className="avx-warn" role="alert">{taken.vehicleNumber || taken.number} is already registered{taken.vendorName ? ` to ${taken.vendorName}` : ""}.</p> : null}
        </section>

        {taken ? null : (
          <>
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
                <label className="ds-field"><span>Year</span><input className="ds-input" inputMode="numeric" value={f.year} placeholder="2022" onChange={(e) => set({ year: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></label>
                <label className="ds-field"><span>Seats (without driver)</span>
                  <select className="ds-select" value={f.seats || ""} disabled={!!fixedSeats || (!catalogModel && !typedModel)} onChange={(e) => pickSeats(Number(e.target.value))}>
                    <option value="">Choose</option>
                    {seatOptions.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              </div>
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

            <section className="avx-card avx-list">
              {isBike ? (
                <>
                  <PaperRow icon="camera" title="Front photo" action="Upload" imagesOnly {...doc("photo")} />
                  <PaperRow icon="camera" title="Back photo" action="Upload" imagesOnly {...doc("backPhoto")} />
                </>
              ) : <PaperRow icon="camera" title="Vehicle photo" action="Upload" imagesOnly {...doc("photo")} />}
              <PaperRow icon="shield-check" title="Insurance" action="Scan" {...doc("insurance")} note={notes.insurance}>
                <ValidTill label="Insurance valid until" value={f.insuranceExpiry} onChange={(insuranceExpiry) => set({ insuranceExpiry })} />
              </PaperRow>
              {isBike ? null : (
                <>
                  <PaperRow icon="file-text" title="Permit" action="Scan" {...doc("permit")} note={notes.permit}>
                    <ValidTill label="Permit valid until" value={f.permitExpiry} onChange={(permitExpiry) => set({ permitExpiry })} />
                  </PaperRow>
                  <PaperRow icon="badge-check" title="Fitness certificate (FC)" action="Scan" {...doc("fitness")} note={notes.fitness}>
                    <ValidTill label="FC valid until" value={f.fitnessExpiry} onChange={(fitnessExpiry) => set({ fitnessExpiry })} />
                  </PaperRow>
                </>
              )}
              {roofOffered ? (
                <>
                  <label className="avx-check avx-roof"><input type="checkbox" checked={roofOn} disabled={roofRequired} onChange={(e) => set({ roofCarrier: e.target.checked })} />{roofRequired ? "Roof carrier (CNG)" : "Roof carrier available"}</label>
                  {roofOn ? <PaperRow icon="package" title="Roof carrier photo" action="Upload" imagesOnly {...doc("roof")} /> : null}
                </>
              ) : null}
              {expired ? <p className="avx-warn" role="alert">{expiredText}</p> : null}
            </section>

            <section className="avx-card">
              <div className="ds-field"><span>Vehicle for</span><div className="ds-seg">{(["Nesam Driver", "Nesam Partner"] as const).map((r) => <button key={r} type="button" aria-pressed={f.role === r} onClick={() => set({ role: r, vendorId: "", driverId: "" })}>{r}</button>)}</div></div>
              {f.role === "Nesam Partner" && <label className="ds-field"><span>Nesam Partner</span><select className="ds-select" value={f.vendorId} onChange={(e) => set({ vendorId: e.target.value, driverId: "" })}><option value="">Choose Nesam partner</option>{data.vendors.map((v) => <option key={v.id} value={v.id}>{v.companyName || v.name}</option>)}</select></label>}
              <label className="ds-field"><span>{f.role === "Nesam Driver" ? "Nesam Driver" : "Fleet Driver"} · optional<InfoTip title="Which drivers show" what="Approved drivers without a vehicle." /></span><select className="ds-select" value={f.driverId} onChange={(e) => set({ driverId: e.target.value })} disabled={f.role === "Nesam Partner" && !f.vendorId}><option value="">{f.role === "Nesam Driver" ? "No driver yet / NESAM own vehicle" : "No driver yet"}</option>{pairable.map((d) => <option key={d.id} value={d.id}>{[d.name, d.phone].filter(Boolean).join(" · ")}</option>)}</select></label>
            </section>

            <section className="avx-card">
              <strong className="avx-title">Office verification<InfoTip title="Approval" what="Missing, expired or mismatched details stay Pending or on Hold. All documents must remain valid through the assigned trip." /></strong>
              <div className="avx-pair">
                <label className="ds-field"><span>Number shown on RC</span><input className="ds-input" value={f.shownNumber} onChange={(e) => set({ shownNumber: e.target.value.toUpperCase() })} /></label>
                <label className="ds-field"><span>Verification / call reference</span><input className="ds-input" value={f.reference} onChange={(e) => set({ reference: e.target.value })} /></label>
              </div>
              <label className="ds-field"><span>Office note · optional</span><input className="ds-input" value={f.note} onChange={(e) => set({ note: e.target.value })} /></label>
              <div className="avx-checks">
                {CHECKS.map((l, i) => <label key={l} className="avx-check"><input type="checkbox" checked={checks[i]} onChange={(e) => setChecks(checks.map((c, j) => (j === i ? e.target.checked : c)))} />{l}</label>)}
                <label className="avx-check avx-approve"><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} />Approve after all verification checks pass</label>
              </div>
              <div className="avx-state"><Badge tone={pending || blockers.length ? "amber" : "green"}>{pending ? `${pending} checks pending` : blockers.length ? "Documents pending" : "All checks passed"}</Badge></div>
            </section>
          </>
        )}
      </form>
    </Modal>
  );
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

interface PaperProps {
  file?: File;
  action: "Scan" | "Upload";
  onPick: (file: File) => void;
  onDrop: () => void;
  disabled: boolean;
  imagesOnly?: boolean;
}

/** The buttons of one file: choose it, then view, replace or take it away. */
function Buttons({ name, file, action, onPick, onDrop, disabled, imagesOnly }: PaperProps & { name: string }) {
  const view = () => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  return (
    <span className="avx-buttons">
      {file ? <button type="button" className="avx-link" onClick={view}>View</button> : null}
      <label className="avx-pill" data-again={file ? "" : undefined} aria-disabled={disabled}>
        <Icon name={action === "Scan" ? "camera" : "upload"} size={13} />
        {file ? "Replace" : action}
        <input type="file" className="sr-only" disabled={disabled} accept={imagesOnly ? "image/*" : "image/*,application/pdf"} aria-label={`${action} ${name}`}
          onChange={(e) => { const picked = e.target.files?.[0]; e.target.value = ""; if (picked) onPick(picked); }} />
      </label>
      {file ? <button type="button" className="avx-link" disabled={disabled} onClick={onDrop} aria-label={`Remove ${name}`}>Remove</button> : null}
    </span>
  );
}

/** One side of a two-sided card (the RC here; the licence and Aadhaar in AddDriverSheet). */
export function Paper({ label, of = "RC", ...props }: PaperProps & { label: string; of?: string }) {
  return (
    <div className="avx-side" data-done={props.file ? "" : undefined}>
      <strong>{label}</strong>
      <small title={props.file?.name}>{props.file ? props.file.name : "Not added"}</small>
      <Buttons name={`${of} ${label.toLowerCase()}`} {...props} />
    </div>
  );
}

export function PaperRow({ icon, title, note, children, ...props }: PaperProps & { icon: "camera" | "shield-check" | "file-text" | "badge-check" | "package"; title: string; note?: string; children?: ReactNode }) {
  return (
    <div className="avx-row">
      <div className="avx-row-head">
        <Icon name={icon} size={16} />
        <span className="avx-row-name"><strong>{title}</strong><small title={props.file?.name}>{props.file ? props.file.name : "Not added"}</small></span>
        <Buttons name={title} {...props} />
      </div>
      {children}
      <Note text={note} />
    </div>
  );
}

function ValidTill({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <div className="ds-field avx-till"><span>Valid till</span><DateField label={label} value={value} onChange={onChange} /></div>;
}

/** What came of reading a scan: green when something was filled, amber when the person has to act. */
export function Note({ text }: { text?: string }) {
  return text ? <p className="avx-note" data-ok={text.startsWith("Filled:") ? "" : undefined} role="status">{text}</p> : null;
}
