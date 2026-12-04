import { useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../services/firebase";
import { describeDataError, subscribeToDocument } from "../services/adminFirestoreService";
import { DEFAULT_UNASSIGNED_THRESHOLDS } from "../domain/bookingFlow";
import { useCan, useCanDo } from "./AccessContext";
import { Field, Notice, inputCls } from "./FormKit";
import InfoTip from "./ui/InfoTip";
import { OPS_HELP } from "../domain/helpContent";

interface Ops { unassignedAlertHours?: number; unassignedCriticalHours?: number }
interface Sec { enforceIntegrity?: boolean; allowWebDriverTrips?: boolean; integrityTtlHours?: number }

/**
 * Operations & security settings (settings/operations, settings/security).
 * Both are read by the server functions, not just by this screen.
 */
export default function OperationsSettingsCard() {
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsSystem && editsSettings;
  const [ops, setOps] = useState<Ops | null | undefined>(undefined);
  const [sec, setSec] = useState<Sec | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({ warn: String(DEFAULT_UNASSIGNED_THRESHOLDS.warningHours), crit: String(DEFAULT_UNASSIGNED_THRESHOLDS.criticalHours), enforce: false, allowWeb: true, ttl: "24" });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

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
  };
  const info = (k: keyof typeof now) => <InfoTip {...OPS_HELP[k]} current={ops === undefined || sec === undefined ? undefined : now[k]} />;
  const problem =
    !(warn > 0 && warn <= 72) ? "The warning window must be between 1 and 72 hours."
    : !(crit > 0 && crit <= warn) ? "The urgent window must be more than 0 and no longer than the warning window."
    : !(ttl > 0 && ttl <= 72) ? "Device re-check must be between 1 and 72 hours."
    : null;

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await setDoc(doc(db, "settings", "operations"), { unassignedAlertHours: warn, unassignedCriticalHours: crit, updatedAt: serverTimestamp() }, { merge: true });
      await setDoc(doc(db, "settings", "security"), { enforceIntegrity: form.enforce, allowWebDriverTrips: form.allowWeb, integrityTtlHours: ttl, updatedAt: serverTimestamp() }, { merge: true });
      setDirty(false);
      setMsg({ tone: "ok", text: "Settings saved." });
    } catch (e) {
      setMsg({ tone: "error", text: describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="set-sheet">
      <div className="set-head"><h3>Operations & Security</h3></div>
      {loadError && <div className="set-note"><Notice tone="error">{loadError}</Notice></div>}
      <div className="set-split">
        <section>
          <div className="set-title"><h3>Unassigned booking alerts</h3></div>
          <div className="set-body set-grid">
            <Field label="Warning before pickup (hours)" info={info("warn")}><input value={form.warn} onChange={(e) => set("warn", e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" disabled={!canEdit} className={inputCls} /></Field>
            <Field label="Urgent before pickup (hours)" info={info("crit")}><input value={form.crit} onChange={(e) => set("crit", e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" disabled={!canEdit} className={inputCls} /></Field>
          </div>
        </section>

        <section>
          <div className="set-title"><h3>Driver device security</h3></div>
          <div className="set-body set-stack">
            <div className="inf-line"><label className="set-check"><input type="checkbox" checked={form.enforce} onChange={(e) => set("enforce", e.target.checked)} disabled={!canEdit} />Require a verified device for trip actions</label>{info("enforce")}</div>
            <div className="inf-line"><label className="set-check"><input type="checkbox" checked={form.allowWeb} onChange={(e) => set("allowWeb", e.target.checked)} disabled={!canEdit} />Allow drivers to run trips from the web portal (a browser cannot be verified)</label>{info("allowWeb")}</div>
            <Field label="Re-check device every (hours)" info={info("ttl")} className="set-short"><input value={form.ttl} onChange={(e) => set("ttl", e.target.value.replace(/\D/g, ""))} inputMode="numeric" disabled={!canEdit} className={inputCls} /></Field>
          </div>
        </section>
      </div>

      {problem && dirty && <p className="set-error" role="alert">{problem}</p>}
      {msg && <div className="set-note"><Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice></div>}
      <div className="set-foot">
        {canEdit ? <button type="button" onClick={save} disabled={!dirty || !!problem || busy} className="set-save">{busy ? "Saving…" : "Save"}</button> : <p>Changing these needs system access.</p>}
      </div>
    </div>
  );
}
