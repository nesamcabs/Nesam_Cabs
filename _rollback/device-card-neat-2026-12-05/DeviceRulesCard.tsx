import { useEffect, useState } from "react";
import { ActionError, callFunction } from "../services/callables";
import { useAccess } from "./AccessContext";
import { Notice, inputCls, primaryBtn } from "./FormKit";
import { Switch } from "./booking/ruleControls";
import { Icon } from "./ui";
import InfoTip from "./ui/InfoTip";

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

  const number = (label: string, value: string, set: (v: string) => void) => (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <label className="flex-1 min-w-[180px] text-[13px] font-semibold">{label}
        <input className={`${inputCls} !w-[80px] ml-3`} inputMode="numeric" aria-label={label} value={value} disabled={locked} onChange={(e) => { setMsg(null); set(e.target.value.replace(/\D/g, "")); }} />
      </label>
      {!validNumber(value) && <span className="text-[11px] text-brand" role="alert">1 to 10</span>}
    </li>
  );
  const toggle = (label: string, on: boolean, set: (v: boolean) => void) => (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="flex-1 text-[13px] font-semibold">{label}</span>
      <Switch label={label} checked={on} disabled={locked} onChange={(v) => { setMsg(null); set(v); }} />
    </li>
  );

  return (
    <section className="rounded-xl border border-line bg-white" aria-label="Login devices">
      <h2 className="px-4 py-3 border-b border-line text-[14px] font-bold">Login devices
        <InfoTip title="Login devices" how={<ul className="list-disc space-y-1 pl-4">
          <li><b>Limit on</b>: a sign-in on a new phone logs out the oldest one. A driver on a running trip cannot move to another phone.</li>
          <li><b>Limit off</b>: any number of phones. You can still log out or block a phone from a profile.</li>
          <li>One person can be given more phones from their profile → Login devices.</li>
          <li>Phones need the new app build to appear here. Older builds are reached only by “Log out all”, within an hour.</li>
        </ul>} /></h2>
      <ul className="divide-y divide-line">
        {toggle("Limit phones per ID", form.on, (on) => setForm((f) => ({ ...f, on })))}
        {number("Phones per Driver ID", form.driver, (driver) => setForm((f) => ({ ...f, driver })))}
        {number("Phones per Nesam Partner ID", form.vendor, (vendor) => setForm((f) => ({ ...f, vendor })))}
        {toggle("Nesam Partner may log phones out", form.vendorLogout, (vendorLogout) => setForm((f) => ({ ...f, vendorLogout })))}
      </ul>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-t border-line">
        <span className="flex-1 text-[12px] text-muted">{!isMaster ? "Only the Master account can change these." : dirty ? "Changes not saved." : ""}</span>
        {isMaster && <button type="button" className={primaryBtn} disabled={locked || !dirty || !ok} onClick={() => void save()}><Icon name="save" size={14} />{busy ? "Saving…" : "Save device rules"}</button>}
      </div>
      {msg && <div className="px-4 pb-3"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
    </section>
  );
}
