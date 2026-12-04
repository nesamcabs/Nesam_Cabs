import { useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { describeDataError, subscribeToDocument } from "../services/adminFirestoreService";
import { FUEL_BRANDS, fuelRuleOf, type FuelBrandId, type FuelRuleForm } from "../domain/fuelRule";
import { DUTY_TYPES, type DutyTypeId } from "../domain/vendorDriverDuties";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, primaryBtn } from "./FormKit";
import { Switch } from "./booking/ruleControls";
import DropButton from "./booking/DropButton";
import { Icon } from "./ui";
import InfoTip from "./ui/InfoTip";
import "../styles/bookingRules.css";
import "../styles/fuelRule.css";

type Ops = Record<string, any>;

const WHO = [
  { duty: "Diesel / Petrol duty", cars: [["Diesel", true], ["Petrol", true], ["CNG", false]] },
  { duty: "CNG duty", cars: [["Diesel", true], ["Petrol", true], ["CNG", true]] },
] as const;

/**
 * Service & Fare Settings → Rules & penalties: whether a CNG vehicle may be given a Diesel / Petrol duty, for which brand
 * and which service. Saved to settings/operations.fuelRule; the server enforces it (functions/src/domain/fuelRule.ts).
 */
export default function FuelRuleCard() {
  // The right firestore.rules asks for to write settings.
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsSystem && editsSettings;
  const [ops, setOps] = useState<Ops | null | undefined>(undefined);
  // What has been changed but not saved; null while nothing has.
  const [draft, setDraft] = useState<FuelRuleForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // The brand and service table is a drop-down: closed until asked for.
  const [open, setOpen] = useState(false);

  useEffect(() => subscribeToDocument<Ops>("settings/operations", setOps, (m) => setMsg({ tone: "error", text: m })), []);

  const saved = fuelRuleOf(ops);
  const form = draft ?? saved;
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(saved);
  const locked = !canEdit || ops === undefined || busy;

  const edit = (change: (f: FuelRuleForm) => void) => {
    const next = structuredClone(form);
    change(next);
    setMsg(null);
    setDraft(next);
  };
  const setCells = (brands: readonly FuelBrandId[], services: readonly DutyTypeId[], on: boolean) => edit((f) => {
    for (const brand of brands) {
      f.off[brand] = DUTY_TYPES.map((t) => t.id).filter((id) => (services.includes(id) ? !on : f.off[brand].includes(id)));
    }
  });
  const allBrands = FUEL_BRANDS.map((b) => b.id);
  const allServices = DUTY_TYPES.map((t) => t.id);
  const checked = FUEL_BRANDS.reduce((n, b) => n + allServices.length - form.off[b.id].length, 0);

  const save = async () => {
    if (!draft || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await setDoc(doc(db, "settings", "operations"), {
        fuelRule: { ...draft, updatedByName: auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff", updatedAt: serverTimestamp() },
        updatedAt: serverTimestamp(),
      }, { merge: true });
      setDraft(null);
      setMsg({ tone: "ok", text: "Fuel rule saved." });
    } catch (e) {
      setMsg({ tone: "error", text: describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };

  /** One tick that covers several cells: ticked when all are, a dash when only some are. */
  const Tick = ({ brands, services, label }: { brands: readonly FuelBrandId[]; services: readonly DutyTypeId[]; label: string }) => {
    const on = brands.reduce((n, brand) => n + services.filter((s) => !form.off[brand].includes(s)).length, 0);
    const all = on === brands.length * services.length;
    return (
      <input type="checkbox" className="fr-tick" aria-label={label} checked={all} disabled={locked || !form.on}
        ref={(el) => { if (el) el.indeterminate = !all && on > 0; }} onChange={() => setCells(brands, services, !all)} />
    );
  };

  return (
    <section className="brx-stop fr" aria-label="Vehicle fuel rule">
      <div className="brx-stop__head">
        <h3>Vehicle fuel rule<InfoTip title="Vehicle fuel rule" how={<ul className="list-disc space-y-1 pl-4">
          <li><b>On</b>: a CNG vehicle cannot be given a Diesel / Petrol duty, for the brands and services ticked below. This covers NESAM Drivers, Fleet Drivers and NESAM Partners, and the office’s own assignment.</li>
          <li><b>Off</b>: the fuel is not checked anywhere.</li>
          <li>A CNG duty always takes CNG, Diesel or Petrol. Auto and Bike duties are not checked. A vehicle with no fuel on record, or an Electric one, is not held back.</li>
          <li>The check is made when a vehicle is given the duty. A trip already assigned is not stopped at its start.</li>
          <li>To give one booking to a CNG car after the customer agrees: Assign driver → “Customer agreed to a different vehicle”.</li>
        </ul>} /></h3>
      </div>

      <div className="brx-card">
        <div className="fr-top">
          <span className="fr-ico"><Icon name="fuel" size={18} /></span>
          <span className="fr-title">
            <b>No CNG car on a Diesel / Petrol duty</b>
            <small className={form.on && checked ? "is-on" : ""}>{!form.on ? "Off: any fuel may take any duty." : !checked ? "No brand or service is ticked, so nothing is checked." : `Checked for ${checked} of ${allBrands.length * allServices.length} brand and service choices.`}</small>
          </span>
          <Switch label="Vehicle fuel rule" checked={form.on} disabled={locked} onChange={(on) => { setOpen(on); edit((f) => { f.on = on; }); }} />
          <DropButton open={open} onToggle={() => setOpen(!open)} name="Vehicle fuel rule" />
        </div>

        {open && <>
        <div className="fr-who">
          {WHO.map((row) => (
            <div key={row.duty} className="fr-who__row">
              <b>{row.duty}</b>
              <Icon name="arrow-right" size={14} />
              <span className="fr-who__cars">
                {row.cars.map(([fuel, may]) => {
                  const allowed = may || !form.on;
                  return (
                    <span key={fuel} className={`fr-car ${allowed ? "is-yes" : "is-no"}`}>
                      <Icon name={allowed ? "check" : "x"} size={12} strokeWidth={3.2} />{fuel} car<span className="sr-only">{allowed ? " allowed" : " not allowed"}</span>
                    </span>
                  );
                })}
              </span>
            </div>
          ))}
        </div>

        <div className={`fr-scroll ${form.on ? "" : "is-dim"}`}>
          <table className="fr-table">
            <thead>
              <tr>
                <th scope="col"><label><Tick brands={allBrands} services={allServices} label="Every service of every brand" />Service</label></th>
                {FUEL_BRANDS.map((b) => (
                  <th key={b.id} scope="col"><label><Tick brands={[b.id]} services={allServices} label={`Every service of ${b.label}`} />{b.label}</label></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {DUTY_TYPES.map((t) => (
                <tr key={t.id}>
                  <th scope="row"><label><Tick brands={allBrands} services={[t.id]} label={`${t.label} for every brand`} />{t.label}</label></th>
                  {FUEL_BRANDS.map((b) => (
                    <td key={b.id}><Tick brands={[b.id]} services={[t.id]} label={`${t.label}, ${b.label}`} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>}

        {/* Unsaved changes keep Save in sight, even with the table closed. */}
        {(open || dirty) && <div className="fr-foot">
          <span>{!canEdit ? "You can see this rule. Changing it needs system access with Settings edit." : dirty ? "Changes not saved." : ops?.fuelRule?.updatedByName ? `Last saved by ${ops.fuelRule.updatedByName}.` : "Usual setting: on for every brand and service."}</span>
          {dirty && !busy && <button type="button" className="ds-btn ds-btn-secondary" onClick={() => { setDraft(null); setMsg(null); }}>Discard</button>}
          {canEdit && <button type="button" onClick={() => void save()} disabled={!dirty || busy} className={primaryBtn}><Icon name="save" size={14} />{busy ? "Saving…" : "Save fuel rule"}</button>}
        </div>}
      </div>
      {msg && <div className="mt-2"><Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice></div>}
    </section>
  );
}
