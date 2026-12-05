import { useEffect, useState } from "react";
import { ActionError, callFunction } from "../services/callables";
import { useAccess } from "./AccessContext";
import { Notice } from "./FormKit";
import { Lane, Tile } from "./RuleBoard";
import InfoTip from "./ui/InfoTip";
import "../styles/deviceRules.css";

interface Rules { on: boolean; driverLimit: number; vendorLimit: number; vendorLogout: boolean }
const message = (e: unknown) => (e instanceof ActionError ? e.message : "Not saved. Please try again.");
const validNumber = (v: string) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 10;

/** Rules & Limits → Dispatch & security: how many phones a Driver ID or Partner ID stays signed in on. */
export default function DeviceRulesCard({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const isMaster = useAccess().isSuper;
  const [saved, setSaved] = useState<Rules | null>(null);
  const [form, setForm] = useState({ on: false, driver: "1", vendor: "2", vendorLogout: true });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const fill = (r: Rules) => { setSaved(r); setForm({ on: r.on, driver: String(r.driverLimit), vendor: String(r.vendorLimit), vendorLogout: r.vendorLogout }); };

  useEffect(() => {
    let live = true;
    callFunction<Record<string, never>, Rules>("getDeviceRules", {})
      .then((r) => { if (live) fill(r); })
      .catch((e) => { if (live) setMsg({ tone: "error", text: message(e) }); });
    return () => { live = false; };
  }, []);

  const dirty = !!saved && (form.on !== saved.on || form.vendorLogout !== saved.vendorLogout || form.driver !== String(saved.driverLimit) || form.vendor !== String(saved.vendorLimit));
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  const locked = !isMaster || !saved || busy;
  const ok = validNumber(form.driver) && validNumber(form.vendor);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      fill(await callFunction<Rules, Rules>("saveDeviceRules", { on: form.on, driverLimit: Number(form.driver), vendorLimit: Number(form.vendor), vendorLogout: form.vendorLogout }));
      setMsg({ tone: "ok", text: "Device rules saved." });
    } catch (e) { setMsg({ tone: "error", text: message(e) }); }
    setBusy(false);
  };

  const toggle = (id: string, label: string, on: boolean, set: (v: boolean) => void) => (
    <div className={`rb-switch ${on ? "is-on" : ""}`}>
      <label htmlFor={`dvr-${id}`}>{label}</label>
      <input id={`dvr-${id}`} type="checkbox" role="switch" checked={on} disabled={locked} onChange={(e) => { setMsg(null); set(e.target.checked); }} />
    </div>
  );
  const number = (label: string, value: string, set: (v: string) => void) => (
    <Tile label={label} unit="phones" info={null} value={value} disabled={locked} inputMode="numeric" onChange={(v) => { setMsg(null); set(v.replace(/\D/g, "")); }} />
  );

  return (
    <div className="rb-sheet dvr-sheet">
      <div className="rb-head">
        <h3>Login devices</h3>
        <InfoTip title="Login devices" how={<ul className="list-disc space-y-1 pl-4">
          <li><b>Limit on</b>: a sign-in on a new phone logs out the oldest one. A driver on a running trip cannot move to another phone.</li>
          <li><b>Limit off</b>: any number of phones. You can still log out or block a phone from a profile.</li>
          <li>One person can be given more phones from their profile → Login devices.</li>
          <li>Phones need the new app build to appear here. Older builds are reached only by “Log out all”, within an hour.</li>
        </ul>} />
      </div>
      <Lane icon="smartphone" title="Phones per ID" fieldsClass="dvr-fields">
        <div className="rb-switches">
          {toggle("on", "Limit phones per ID", form.on, (on) => setForm((f) => ({ ...f, on })))}
          {toggle("logout", "Nesam Partner may log phones out", form.vendorLogout, (vendorLogout) => setForm((f) => ({ ...f, vendorLogout })))}
        </div>
        {number("Driver ID", form.driver, (driver) => setForm((f) => ({ ...f, driver })))}
        {number("Nesam Partner ID", form.vendor, (vendor) => setForm((f) => ({ ...f, vendor })))}
      </Lane>
      {!ok ? <p className="rb-error" role="alert">Enter 1 to 10 phones.</p> : null}
      {msg && <div className="rb-note"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
      <div className="rb-foot">
        {isMaster
          ? <button type="button" disabled={locked || !dirty || !ok} onClick={() => void save()}>{busy ? "Saving…" : "Save device rules"}</button>
          : <p>Only the Master account can change these.</p>}
      </div>
    </div>
  );
}
