// Admin "Add driver". The method is the vendor app's Add driver form (vendor/src/components/fleet/DriverForm.tsx): the selfie
// and licence come first and the scan fills the empty boxes, then the driver's details, Aadhaar and PAN (optional), and the
// mobile number. The office rules stay the admin's own: Nesam / Fleet Driver, the checks, the call reference and approval.
// It looks like AddVehicleSheet and shares its parts and styles.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ActionError, callFunction } from "../../services/callables";
import { readIdScan, readLicenceScan } from "../../services/driverScan";
import { DRIVER_FILES, saveDriverPapers, type DriverFileKey } from "../../services/driverOfficeFiles";
import { decideApproval } from "../../domain/partners";
import { isLicenceNumber, normalizeLicenceNumber } from "../../ocr";
import { useOfficeData } from "../../hooks/useOfficeData";
import { formatName } from "../../domain/names";
import { isoDateIST } from "../../utils/time";
import { Modal } from "../Feedback";
import { Badge, Button, Icon, InfoTip } from "../ui";
import { DateField } from "../DateTimePicker";
import { Note, Paper, PaperRow } from "./AddVehicleSheet";
import "../../styles/addVehicle.css";
import { displayName } from "../../utils/displayFormat";

const MAX_FILE = 10 * 1024 * 1024;

const CHECKS = [
  "Driver identity and registered mobile consent checked",
  "Selfie checked against the DL identity",
  "Current official record / uploaded documents checked by office",
];

const EMPTY = {
  code: "", name: "", phone: "", validUntil: "", licenceClass: "", aadhaar: "", pan: "",
  role: "Nesam Driver", vendorId: "", shownNumber: "", shownName: "", reference: "", note: "",
};

type Scanned = "licence" | "aadhaar" | "pan";

const shownDate = (iso: string) => iso.split("-").reverse().join("-");
const groupAadhaar = (v: string) => v.replace(/(\d{4})(?=\d)/g, "$1 ");
const mobileOf = (v: string) => v.replace(/\D/g, "").slice(-10);

export default function AddDriverSheet({ role, onClose, onDone }: { role: "Nesam Driver" | "Fleet Driver"; onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const [f, setF] = useState({ ...EMPTY, role: role as string });
  const [files, setFiles] = useState<Partial<Record<DriverFileKey, File>>>({});
  const [notes, setNotes] = useState<Partial<Record<Scanned, string>>>({});
  const [reading, setReading] = useState(0);
  const [checks, setChecks] = useState([false, false, false]);
  const [approve, setApprove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorBox = useRef<HTMLDivElement>(null);
  const set = (p: Partial<typeof EMPTY>) => setF((x) => ({ ...x, ...p }));
  const today = isoDateIST(new Date());

  // The refusal is shown at the top of a long form, so it is brought into view.
  useEffect(() => {
    if (error) errorBox.current?.scrollIntoView({ block: "center" });
  }, [error]);

  // ── Is this licence or mobile number already on record? ──
  const licenceOk = isLicenceNumber(f.code);
  // Not looked at while saving: the record just made would show up as "already added".
  const licenceTaken = !busy && licenceOk ? data.drivers.find((d) => normalizeLicenceNumber(d.licenseNumber) === normalizeLicenceNumber(f.code)) : undefined;
  const mobile = mobileOf(f.phone);
  const mobileOk = /^[6-9]\d{9}$/.test(mobile);
  const mobileTaken = !busy && mobileOk ? data.drivers.find((d) => mobileOf(d.phone || "") === mobile) : undefined;

  // ── Fill the form from a scanned paper ──
  // Reading takes some seconds, so the form is looked at again when the answer comes: nothing typed meanwhile is replaced.
  const latest = useRef(f);
  latest.current = f;
  const note = (kind: Scanned, text: string) => setNotes((n) => ({ ...n, [kind]: text }));

  const readLicence = async (file: File) => {
    note("licence", "Reading the details…");
    const had = latest.current;
    const out = await readLicenceScan(file, { name: had.name, licenceNumber: had.code, expiryDate: had.validUntil, licenceClass: had.licenceClass }, today);
    if (!out.ok) return note("licence", out.message);
    if (out.unread) return note("licence", "Could not read this file. Use a sharp, straight, close photo, or type the details.");
    const now = latest.current;
    const v = out.values;
    const patch: Partial<typeof EMPTY> = {};
    const filled: string[] = [];
    if (v.licenceNumber && !now.code) { patch.code = v.licenceNumber.toUpperCase(); filled.push("DL number"); }
    // A licence prints the name in capitals: it is filled the way it is saved.
    if (v.name && !now.name.trim()) { patch.name = formatName(v.name); filled.push("name"); }
    if (v.expiryDate && !now.validUntil) { patch.validUntil = v.expiryDate; filled.push("valid till date"); }
    if (v.licenceClass && !now.licenceClass) { patch.licenceClass = v.licenceClass; filled.push("class"); }
    set(patch);
    note("licence", filled.length ? `Filled: ${filled.join(", ")}. Please check with the card.`
      : out.dates.length ? `Found these dates: ${out.dates.map(shownDate).join(", ")}. Choose the right one.`
      : "Nothing new was filled. Check the details below.");
  };

  const readId = async (kind: "aadhaar" | "pan", file: File) => {
    note(kind, "Reading the scan…");
    const { number, problem } = await readIdScan(kind, file);
    if (number && !latest.current[kind]) {
      latest.current = { ...latest.current, [kind]: number };
      set({ [kind]: number });
      return note(kind, "Filled: number. Please check.");
    }
    // A side that shows no number says nothing against a number already there.
    note(kind, number || latest.current[kind] ? "File attached. Check the number below." : `File attached. ${problem}`);
  };

  const counted = async (job: Promise<unknown>) => {
    setReading((n) => n + 1);
    try { await job; } finally { setReading((n) => n - 1); }
  };

  const pick = (key: DriverFileKey, file: File) => {
    const okType = file.type.startsWith("image/") || (key !== "selfie" && file.type === "application/pdf");
    if (!okType || !file.size || file.size >= MAX_FILE) {
      return setError(key === "selfie" ? "Choose a photo smaller than 10 MB." : "Choose a photo or PDF smaller than 10 MB.");
    }
    setError(null);
    setFiles((x) => ({ ...x, [key]: file }));
    if (key === "licence") void counted(readLicence(file));
    // The back is read only while something is still missing.
    else if (key === "licenceBack" && (!latest.current.code || !latest.current.validUntil)) void counted(readLicence(file));
    else if (key === "aadhaar" || (key === "aadhaarBack" && !latest.current.aadhaar)) void counted(readId("aadhaar", file));
    else if (key === "pan") void counted(readId("pan", file));
  };
  const drop = (key: DriverFileKey) => setFiles((x) => ({ ...x, [key]: undefined }));
  const doc = (key: DriverFileKey) => ({ file: files[key], onPick: (file: File) => pick(key, file), onDrop: () => drop(key), disabled: busy || reading > 0 });

  // ── The office rules ──
  // A paper that has already run out never counts as checked, and cannot be approved (the server refuses it too).
  const expired = !!f.validUntil && f.validUntil < today;
  const expiredText = expired ? `This driving licence expired on ${shownDate(f.validUntil)}. It cannot be approved. Untick approval to save the record on hold, or enter the renewed validity.` : "";
  const pending = checks.filter((c) => !c).length + (f.shownNumber ? 0 : 1) + (f.validUntil && !expired ? 0 : 1) + (f.reference ? 0 : 1) + (approve ? 0 : 1);
  // Approval needs the selfie and both sides of the licence. Without them the record can still be saved on hold.
  const missingPhotos = [files.selfie ? "" : "driver selfie", files.licence ? "" : "licence front photo", files.licenceBack ? "" : "licence back photo"].filter(Boolean).join(" and ");
  const photoText = approve && missingPhotos ? `Add the ${missingPhotos} to approve, or untick approval to save the record on hold.` : "";

  const problem = () => {
    if (approve && expired) return expiredText;
    if (photoText) return photoText;
    if (!licenceOk) return "Enter the DL number (Driver ID), e.g. TN01 20110012345.";
    if (licenceTaken) return "This DL number already has a permanent ID.";
    if (f.name.trim().length < 2) return "Enter the driver name.";
    if (f.aadhaar && (!/^\d{12}$/.test(f.aadhaar) || /^(\d)\1{11}$/.test(f.aadhaar))) return "Enter a valid 12-digit Aadhaar number, or leave it empty.";
    if (f.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(f.pan)) return "Enter a valid PAN (e.g. ABCDE1234F), or leave it empty.";
    if (!mobileOk) return "Enter a valid 10-digit registered mobile.";
    if (mobileTaken) return "This mobile number already has a Driver ID.";
    if (f.role === "Fleet Driver" && !f.vendorId) return "Choose the Nesam partner this driver works for.";
    if (f.shownNumber && normalizeLicenceNumber(f.shownNumber) !== normalizeLicenceNumber(f.code)) return "The number shown on the DL does not match. Keep the record on Hold.";
    return "";
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (reading > 0) return setError("Please wait until the scan has been read.");
    const wrong = problem();
    if (wrong) return setError(wrong);
    setError(null);
    setBusy(true);
    const name = formatName(f.name.trim());
    try {
      // The record is always made on hold. It is approved only after the selfie and licence front are really saved.
      const wanted = approve && !pending;
      const held = wanted || (f.shownNumber && f.validUntil) ? "Unapproved" : "Incomplete";
      const vendorId = f.role === "Fleet Driver" ? f.vendorId : "";
      // The server makes the Driver ID (one licence has one) and records who added it and when.
      const r = await callFunction<unknown, { driverId: string }>("officeCreateDriver", {
        entry: { reason: f.reference, remarks: f.note },
        name, phone: mobile, licenseNumber: f.code.trim().toUpperCase(), licenseExpiry: f.validUntil, licenceClass: f.licenceClass,
        vendorId, status: "Pending", approvalStatus: held,
      });
      // The record is already made: a paper or an approval that fails is reported, not thrown.
      const failed = await saveDriverPapers(r.driverId, files, { aadhaarNumber: f.aadhaar, panNumber: f.pan });
      let outcome: string = held;
      let why = "";
      if (wanted) {
        outcome = "on hold";
        const lost = failed.filter((x) => x === DRIVER_FILES.selfie.label || x === DRIVER_FILES.licence.label || x === DRIVER_FILES.licenceBack.label);
        if (lost.length) why = " Not approved, because the selfie or a licence side did not upload. Add it from the driver’s profile with Upload a document.";
        else {
          try {
            const record = { id: r.driverId, name, vendorId, status: "Pending", approvalStatus: held, accountStatus: "Active" };
            await decideApproval(vendorId ? "vendor-driver" : "driver", record, "Approved", "");
            outcome = "Approved";
          } catch {
            why = " The approval did not go through. Approve from the driver’s profile.";
          }
        }
      }
      onDone(`${name} (${f.role}) registered · ${outcome}.${why}${failed.length ? ` Not saved: ${failed.join(", ")}.` : ""}`);
    } catch (err) {
      setError(err instanceof ActionError ? err.message : "The record was not created. Check your permissions and try again.");
      setBusy(false);
    }
  };

  return (
    <Modal title={`Add ${role}`} onClose={onClose} busy={busy} size="lg" footNote="Permanent ID · Audited office entry"
      footer={<Button variant="primary" type="submit" form="add-form" loading={busy} disabled={reading > 0 || !!licenceTaken || !!mobileTaken}>{reading > 0 ? "Reading scan…" : "Verify"}</Button>}>
      <form id="add-form" onSubmit={save} className="avx" noValidate>
        {error ? <div ref={errorBox} className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div> : null}

        {/* The selfie and licence come first: scanning the licence fills the details under them. */}
        <section className="avx-card avx-list">
          <PaperRow icon="camera" title="Driver selfie" action="Upload" imagesOnly {...doc("selfie")} />
        </section>

        <section className="avx-card">
          <strong className="avx-title">Driving licence photo<InfoTip title="Scan the licence" what="A photo or PDF fills the empty boxes. Check every value against the card. The file is saved with the driver." /></strong>
          <div className="avx-sides">
            <Paper label="Front" of="Licence" action="Scan" {...doc("licence")} />
            <Paper label="Back" of="Licence" action="Scan" {...doc("licenceBack")} />
          </div>
          <Note text={notes.licence} />
        </section>

        <section className="avx-card">
          <label className="ds-field"><span>Name</span><input className="ds-input" value={f.name} placeholder="As on the driving licence" onChange={(e) => set({ name: e.target.value })} onBlur={() => set({ name: formatName(f.name) })} /></label>
          <label className="ds-field avx-plate"><span>Driving licence number · Driver ID</span><input className="ds-input" value={f.code} placeholder="TN01 20110012345" onChange={(e) => set({ code: e.target.value.toUpperCase() })} /></label>
          {licenceTaken ? <p className="avx-warn" role="alert">This DL number is already added{licenceTaken.name ? ` (${displayName(licenceTaken.name)})` : ""}.</p> : null}
          <div className="avx-pair">
            <div className="ds-field"><span>Licence valid till</span><DateField label="Licence valid till" value={f.validUntil} onChange={(validUntil) => set({ validUntil })} /></div>
            <label className="ds-field"><span>Licence class · optional</span><input className="ds-input" value={f.licenceClass} onChange={(e) => set({ licenceClass: e.target.value })} /></label>
          </div>
          {expired ? <p className="avx-warn" role="alert">{expiredText}</p> : null}
        </section>

        <section className="avx-card">
          <strong className="avx-title">Aadhaar card</strong>
          <div className="avx-sides">
            <Paper label="Front" of="Aadhaar" action="Scan" {...doc("aadhaar")} />
            <Paper label="Back" of="Aadhaar" action="Scan" {...doc("aadhaarBack")} />
          </div>
          <Note text={notes.aadhaar} />
          <label className="ds-field avx-plate"><span>Aadhaar number</span><input className="ds-input" inputMode="numeric" value={groupAadhaar(f.aadhaar)} placeholder="1234 5678 9012" onChange={(e) => set({ aadhaar: e.target.value.replace(/\D/g, "").slice(0, 12) })} /></label>
          <div className="avx-list"><PaperRow icon="file-text" title="PAN card" action="Scan" {...doc("pan")} note={notes.pan} /></div>
          <label className="ds-field avx-plate"><span>PAN number</span><input className="ds-input" value={f.pan} placeholder="ABCDE1234F" onChange={(e) => set({ pan: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) })} /></label>
        </section>

        <section className="avx-card">
          <label className="ds-field avx-plate"><span>Driver’s mobile number</span><input className="ds-input" inputMode="tel" value={f.phone} placeholder="10-digit mobile" onChange={(e) => set({ phone: e.target.value })} /></label>
          {mobileTaken ? <p className="avx-warn" role="alert">This number already has a driver ID{mobileTaken.name ? ` (${displayName(mobileTaken.name)})` : ""}.</p> : null}
          <div className="ds-field"><span>Driver for<InfoTip title="Nesam Driver" what="A Nesam Driver is self-driven. After approving the driver, add the own vehicle from Fleet → Vehicles." /></span><div className="ds-seg">{(["Nesam Driver", "Fleet Driver"] as const).map((r) => <button key={r} type="button" aria-pressed={f.role === r} onClick={() => set({ role: r, vendorId: "" })}>{r}</button>)}</div></div>
          {f.role === "Fleet Driver" ? <label className="ds-field"><span>Nesam Partner</span><select className="ds-select" value={f.vendorId} onChange={(e) => set({ vendorId: e.target.value })}><option value="">Choose Nesam partner</option>{data.vendors.map((v) => <option key={v.id} value={v.id}>{displayName(v.companyName) || displayName(v.name)}</option>)}</select></label> : null}
        </section>

        <section className="avx-card">
          <strong className="avx-title">Office verification<InfoTip title="Approval" what="Missing, expired or mismatched details stay Pending or on Hold. All documents must remain valid through the assigned trip." /></strong>
          <div className="avx-pair">
            <label className="ds-field"><span>Number shown on DL</span><input className="ds-input" value={f.shownNumber} onChange={(e) => set({ shownNumber: e.target.value.toUpperCase() })} /></label>
            <label className="ds-field"><span>Name shown on DL</span><input className="ds-input" value={f.shownName} onChange={(e) => set({ shownName: e.target.value })} /></label>
          </div>
          <div className="avx-pair">
            <label className="ds-field"><span>Verification / call reference</span><input className="ds-input" value={f.reference} onChange={(e) => set({ reference: e.target.value })} /></label>
            <label className="ds-field"><span>Office note · optional</span><input className="ds-input" value={f.note} onChange={(e) => set({ note: e.target.value })} /></label>
          </div>
          <div className="avx-checks">
            {CHECKS.map((l, i) => <label key={l} className="avx-check"><input type="checkbox" checked={checks[i]} onChange={(e) => setChecks(checks.map((c, j) => (j === i ? e.target.checked : c)))} />{l}</label>)}
            <label className="avx-check avx-approve"><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} />Approve after all verification checks pass</label>
          </div>
          {photoText ? <p className="avx-warn" role="alert">{photoText}</p> : null}
          <div className="avx-state"><Badge tone={pending || photoText ? "amber" : "green"}>{pending ? `${pending} checks pending` : photoText ? "Photos pending" : "All checks passed"}</Badge></div>
        </section>
      </form>
    </Modal>
  );
}
