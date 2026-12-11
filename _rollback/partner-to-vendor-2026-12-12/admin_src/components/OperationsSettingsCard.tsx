import { useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../services/firebase";
import { describeDataError, subscribeToDocument } from "../services/adminFirestoreService";
import { DEFAULT_UNASSIGNED_THRESHOLDS } from "../domain/bookingFlow";
import { useCan, useCanDo } from "./AccessContext";
import { Notice } from "./FormKit";
import { Lane, Tile } from "./RuleBoard";
import InfoTip from "./ui/InfoTip";
import { OPS_HELP } from "../domain/helpContent";

interface Ops { unassignedAlertHours?: number; unassignedCriticalHours?: number }
interface Sec {
  enforceIntegrity?: boolean; allowWebDriverTrips?: boolean; integrityTtlHours?: number;
  // Phone checks the Driver app applies itself (driver/src/utils/deviceGate.ts).
  requireLocation?: boolean; locationCheck?: "always" | "duty"; blockDeveloperOptions?: boolean; developerOptionsAction?: "block" | "logout";
}

const phoneForm = (sec: Sec | null | undefined) => ({
  needGps: sec?.requireLocation === true,
  gpsWhen: sec?.locationCheck === "duty" ? ("duty" as const) : ("always" as const),
  noDev: sec?.blockDeveloperOptions === true,
  devAction: sec?.developerOptionsAction === "logout" ? ("logout" as const) : ("block" as const),
});

/**
 * Operations & security settings (settings/operations, settings/security).
 * Both are read by the server functions, not just by this screen.
 */
export default function OperationsSettingsCard({ part, onDirtyChange }: { /** Unassigned booking alerts (Dispatch), or the driver phone and device checks (Verification). */ part: "alerts" | "security"; onDirtyChange?: (dirty: boolean) => void }) {
  const alerts = part === "alerts";
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsSystem && editsSettings;
  const [ops, setOps] = useState<Ops | null | undefined>(undefined);
  const [sec, setSec] = useState<Sec | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({ warn: String(DEFAULT_UNASSIGNED_THRESHOLDS.warningHours), crit: String(DEFAULT_UNASSIGNED_THRESHOLDS.criticalHours), enforce: false, allowWeb: true, ttl: "24", ...phoneForm(null) });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  useEffect(() => {
    const a = subscribeToDocument<Ops>("settings/operations", setOps, setLoadError);
    const b = subscribeToDocument<Sec>("settings/security", setSec, setLoadError);
    return () => { a(); b(); };
  }, []);
  useEffect(() => {
    if (ops === undefined || sec === undefined || dirty) return;
    setForm({
      warn: String(ops?.unassignedAlertHours ?? DEFAULT_UNASSIGNED_THRESHOLDS.warningHours),
      crit: String(ops?.unassignedCriticalHours ?? DEFAULT_UNASSIGNED_THRESHOLDS.criticalHours),
      enforce: sec?.enforceIntegrity === true, allowWeb: sec?.allowWebDriverTrips !== false, ttl: String(sec?.integrityTtlHours ?? 24),
      ...phoneForm(sec),
    });
  }, [ops, sec, dirty]);

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => { setForm((f) => ({ ...f, [k]: v })); setDirty(true); setMsg(null); };
  const warn = Number(form.warn), crit = Number(form.crit), ttl = Number(form.ttl);
  // The saved value (else the usual one), for the ⓘ.
  const now = {
    warn: String(ops?.unassignedAlertHours ?? DEFAULT_UNASSIGNED_THRESHOLDS.warningHours),
    crit: String(ops?.unassignedCriticalHours ?? DEFAULT_UNASSIGNED_THRESHOLDS.criticalHours),
    enforce: sec?.enforceIntegrity === true ? "On" : "Off",
    allowWeb: sec?.allowWebDriverTrips !== false ? "On" : "Off",
    ttl: String(sec?.integrityTtlHours ?? 24),
    needGps: sec?.requireLocation === true ? "On" : "Off",
    gpsWhen: sec?.locationCheck === "duty" ? "Only on duty" : "Whole app",
    noDev: sec?.blockDeveloperOptions === true ? "On" : "Off",
    devAction: sec?.developerOptionsAction === "logout" ? "Log out" : "Block screen",
  };
  const info = (k: keyof typeof now) => <InfoTip {...OPS_HELP[k]} current={ops === undefined || sec === undefined ? undefined : now[k]} />;
  const problem = alerts
    ? !(warn > 0 && warn <= 72) ? "The warning window must be between 1 and 72 hours."
      : !(crit > 0 && crit <= warn) ? "The urgent window must be more than 0 and no longer than the warning window." : null
    : !(ttl > 0 && ttl <= 72) ? "Device re-check must be between 1 and 72 hours." : null;

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      if (alerts) await setDoc(doc(db, "settings", "operations"), { unassignedAlertHours: warn, unassignedCriticalHours: crit, updatedAt: serverTimestamp() }, { merge: true });
      else await setDoc(doc(db, "settings", "security"), { enforceIntegrity: form.enforce, allowWebDriverTrips: form.allowWeb, integrityTtlHours: ttl, requireLocation: form.needGps, locationCheck: form.gpsWhen, blockDeveloperOptions: form.noDev, developerOptionsAction: form.devAction, updatedAt: serverTimestamp() }, { merge: true });
      setDirty(false);
      setMsg({ tone: "ok", text: "Settings saved." });
    } catch (e) {
      setMsg({ tone: "error", text: describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };

  const choice = <K extends "gpsWhen" | "devAction">(k: K, label: string, options: [(typeof form)[K], string][]) => (
    <div className="rb-tile">
      <div className="rb-name"><label id={`ops-${k}-name`}>{label}</label>{info(k)}</div>
      <div className="rb-seg" role="radiogroup" aria-labelledby={`ops-${k}-name`}>
        {options.map(([value, text]) => (
          <button key={value} type="button" role="radio" aria-checked={form[k] === value} disabled={!canEdit} onClick={() => { if (form[k] !== value) set(k, value); }}>{text}</button>
        ))}
      </div>
    </div>
  );

  const toggle = (k: "enforce" | "allowWeb" | "needGps" | "noDev", label: string) => (
    <div className="rb-switch">
      <label htmlFor={`ops-${k}`}>{label}</label>
      {info(k)}
      <input id={`ops-${k}`} type="checkbox" role="switch" checked={form[k]} onChange={(e) => set(k, e.target.checked)} disabled={!canEdit} />
    </div>
  );

  return (
    <div className="rb-sheet rb-ops">
      <div className="rb-head"><h3>{alerts ? "Unassigned booking alerts" : "Driver phone security"}</h3></div>
      {loadError && <div className="rb-note"><Notice tone="error">{loadError}</Notice></div>}
      {alerts ? <Lane icon="bell-ring" title="Unassigned booking alerts">
        <Tile label="Warning before pickup" unit="hours" info={info("warn")} value={form.warn} disabled={!canEdit} onChange={(v) => set("warn", v.replace(/[^\d.]/g, ""))} />
        <Tile label="Urgent before pickup" unit="hours" info={info("crit")} value={form.crit} disabled={!canEdit} onChange={(v) => set("crit", v.replace(/[^\d.]/g, ""))} />
      </Lane> : <>
      <Lane icon="smartphone" title="Driver phone checks" fieldsClass="rb-security">
        {toggle("needGps", "Location (GPS) must be on")}
        {choice("gpsWhen", "When location is needed", [["always", "Whole app"], ["duty", "Only on duty"]])}
        {toggle("noDev", "Do not allow Developer options")}
        {choice("devAction", "If Developer options are on", [["block", "Block screen"], ["logout", "Log out"]])}
      </Lane>
      <Lane icon="smartphone" title="Driver device security" fieldsClass="rb-security">
        <div className="rb-switches">
          {toggle("enforce", "Require a verified device for trip actions")}
          {toggle("allowWeb", "Allow drivers to run trips from the web portal (a browser cannot be verified)")}
        </div>
        <Tile label="Re-check device every" unit="hours" info={info("ttl")} value={form.ttl} disabled={!canEdit} inputMode="numeric" onChange={(v) => set("ttl", v.replace(/\D/g, ""))} />
      </Lane>
      </>}

      {problem && dirty && <p className="rb-error" role="alert">{problem}</p>}
      {msg && <div className="rb-note"><Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice></div>}
      <div className="rb-foot">
        {canEdit ? <button type="button" onClick={save} disabled={!dirty || !!problem || busy}>{busy ? "Saving…" : "Save"}</button> : <p>Changing these needs system access.</p>}
      </div>
    </div>
  );
}
