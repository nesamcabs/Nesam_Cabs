import { useState } from "react";
import { BRAND_LABELS, BRANDS, serviceLabel } from "../services/tariffService";
import { callFunction } from "../services/callables";
import { gstStateLabel, stateOfGstin } from "../domain/gstStates";
import { gstinProblem, normalizeGstin } from "../domain/gstin";
import { Badge, Button } from "./ui";
import { useAccess } from "./AccessContext";
import InfoTip from "./ui/InfoTip";
import { displayName } from "../utils/displayFormat";

export interface GstRegistrationRow { id: string; code: string; gstin: string; legalName: string; address: string; active: boolean }
const SERVICES = ["One Way", "Round Trip", "Airport Taxi", "Local Rental", "Multicity"];

/**
 * Further GST registrations (the company GSTIN is the first one). A registration supplies only what is assigned to it here;
 * the pickup state never chooses one. Master account only; the server checks every number again.
 */
export default function GstRegistrations({ registrations, assignments, onSaved }: {
  registrations: GstRegistrationRow[]; assignments: Record<string, string>; onSaved: () => void;
}) {
  const access = useAccess();
  const [rows, setRows] = useState(registrations);
  const [map, setMap] = useState(assignments);
  const [add, setAdd] = useState({ brand: "*", service: "*", id: "" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const canEdit = access.isSuper;
  const dirty = JSON.stringify([rows, map]) !== JSON.stringify([registrations, assignments]);
  const patch = (id: string, change: Partial<GstRegistrationRow>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const isNew = (id: string) => !registrations.some((r) => r.id === id);
  const brandName = (b: string) => (b === "*" ? "All brands" : BRAND_LABELS[b as keyof typeof BRAND_LABELS] ?? b);

  const save = async () => {
    const bad = rows.find((r) => gstinProblem(r.gstin));
    if (bad) return setMessage(`${bad.gstin || "GSTIN"}: ${gstinProblem(bad.gstin)}`);
    if (reason.trim().length < 5) return setMessage("Enter the reason for this change (at least 5 characters).");
    setBusy(true);
    setMessage("");
    try {
      await callFunction("saveGstRegistrations", { registrations: rows, assignments: map, reason: reason.trim() });
      setReason("");
      setMessage("Registrations saved. New quotes use them.");
      onSaved();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "The registrations could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gst-more">
      <h3>Further GST registrations<InfoTip title="Further GST registrations" how="Only if the business bills from another registration. Without an assignment, everything is billed by the company GSTIN above. Each registration numbers its own invoices with its two letters." /></h3>
      <fieldset disabled={!canEdit || busy}>
        {rows.map((r) => (
          <div key={r.id} className="grid grid-cols-1 md:grid-cols-2 gap-2 mb-3">
            <label className="ds-field"><span>GSTIN {r.gstin && !gstinProblem(r.gstin) ? `· ${gstStateLabel(stateOfGstin(r.gstin))}` : ""}</span><input className="ds-input" maxLength={15} value={r.gstin} disabled={!isNew(r.id)} onChange={(e) => patch(r.id, { gstin: normalizeGstin(e.target.value) })} /></label>
            <label className="ds-field"><span>Two letters for invoice numbers</span><input className="ds-input" maxLength={2} value={r.code} disabled={!isNew(r.id)} onChange={(e) => patch(r.id, { code: e.target.value.toUpperCase().replace(/[^A-Z]/g, "") })} /></label>
            <label className="ds-field"><span>Legal name</span><input className="ds-input" value={r.legalName} onChange={(e) => patch(r.id, { legalName: e.target.value })} /></label>
            <label className="ds-field"><span>Registered address</span><input className="ds-input" value={r.address} onChange={(e) => patch(r.id, { address: e.target.value })} /></label>
            <label className="ds-check"><input type="checkbox" checked={r.active} onChange={(e) => patch(r.id, { active: e.target.checked })} />In use</label>
          </div>
        ))}
        {canEdit && <Button onClick={() => setRows((all) => [...all, { id: `reg_${Date.now().toString(36)}`, code: "", gstin: "", legalName: "", address: "", active: true }])}>Add a registration</Button>}
        {rows.length > 0 && <>
          <h4 className="text-[12px] font-bold mt-3">What each one supplies</h4>
          <ul className="text-[12px] mb-2">
            {Object.entries(map).map(([key, id]) => {
              const [b, s] = key.split("|");
              const reg = rows.find((r) => r.id === id);
              return <li key={key} className="flex items-center gap-2 py-1">{brandName(b)} · {s === "*" ? "All services" : serviceLabel(s as never)} → {id === "primary" ? "Company GSTIN" : reg?.gstin || id}
                {canEdit && <Button variant="ghost" onClick={() => setMap(({ [key]: _drop, ...rest }) => rest)}>Remove</Button>}</li>;
            })}
            {!Object.keys(map).length && <li className="text-muted">Nothing assigned: the company GSTIN supplies every booking.</li>}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <label className="ds-field"><span>Brand</span><select className="ds-select" value={add.brand} onChange={(e) => setAdd({ ...add, brand: e.target.value })}><option value="*">All brands</option>{BRANDS.map((b) => <option key={b.id} value={b.id}>{displayName(b.name)}</option>)}</select></label>
            <label className="ds-field"><span>Service</span><select className="ds-select" value={add.service} onChange={(e) => setAdd({ ...add, service: e.target.value })}><option value="*">All services</option>{SERVICES.map((s) => <option key={s} value={s}>{serviceLabel(s as never)}</option>)}</select></label>
            <label className="ds-field"><span>Registration</span><select className="ds-select" value={add.id} onChange={(e) => setAdd({ ...add, id: e.target.value })}><option value="">Choose</option><option value="primary">Company GSTIN</option>{rows.map((r) => <option key={r.id} value={r.id}>{r.gstin || "new"}</option>)}</select></label>
            <Button onClick={() => add.id && !(add.brand === "*" && add.service === "*") && setMap((m) => ({ ...m, [`${add.brand}|${add.service}`]: add.id }))} disabled={!add.id || (add.brand === "*" && add.service === "*")}>Assign</Button>
          </div>
        </>}
        {dirty && <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="ds-field" style={{ flex: "1 1 260px" }}><span>Reason for change *</span><input className="ds-input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
          <Button variant="primary" onClick={() => void save()}>{busy ? "Saving…" : "Save registrations"}</Button>
        </div>}
      </fieldset>
      {!canEdit && <p className="text-[12px] text-muted mt-1">Only the Master account can change registrations.</p>}
      {message && <p className="text-[12px] mt-2" role="status">{message}</p>}
      {registrations.some((r) => !r.active) && <Badge tone="amber">Some registrations are switched off</Badge>}
    </div>
  );
}
