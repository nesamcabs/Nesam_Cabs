// COM-01 / COM-02 / COM-04 (Phase 0): the SMS side of the Communication Hub. Reads and saves only through the server
// (functions/src/smsGuard.ts): DLT registration details and the on/off switch (Master), one approved DLT template per
// message purpose, the limits, and 30 days of SMS use with an estimated spend.
import { useEffect, useState } from "react";
import { callFunction, ActionError } from "../../services/callables";
import { useAccess } from "../AccessContext";

interface SmsConfig { dltEnforced: boolean; principalEntityId: string; headers: string[]; telemarketer: string; chainBound: boolean; perNumberHour: number; perNumberDay: number; dailyCap: number; costPerSms: number }
interface Template { id: string; purpose: string; dltTemplateId: string; providerTemplateId: string; header: string; body: string; variables: string[]; approved: boolean; updatedByName?: string }
interface Hub {
  config: SmsConfig;
  purposes: { purpose: string; category: string }[];
  templates: Template[];
  usage: { day: string; sent: number; blocked: number }[];
  last30Days: { sent: number; estimatedCost: number };
  provider: { sms: string | null; legacyTemplate: boolean };
}

const msg = (e: unknown) => (e instanceof ActionError ? e.message : "Not saved. Try again.");
const CATEGORY: Record<string, string> = { transactional: "Transactional (OTP)", service_implicit: "Service (after a booking)", service_explicit: "Service (notice)", promotional: "Promotional" };

export default function SmsHub() {
  const isMaster = useAccess().isSuper;
  const [hub, setHub] = useState<Hub | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [cfg, setCfg] = useState<SmsConfig | null>(null);
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState<Template | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => callFunction<unknown, Hub>("getCommHub", {}).then((h) => { setHub(h); setCfg(h.config); }, (e) => setError(msg(e)));
  useEffect(() => { void load(); }, []);

  const saveConfig = async () => {
    if (!cfg) return;
    if (reason.trim().length < 5) return setError("Write the reason for this change.");
    setBusy(true); setError(null); setNote(null);
    try { await callFunction("saveCommConfig", { config: cfg, reason: reason.trim() }); setReason(""); setNote("Saved."); await load(); } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  };
  const saveTemplate = async () => {
    if (!editing) return;
    setBusy(true); setError(null); setNote(null);
    try {
      await callFunction("saveCommTemplate", { purpose: editing.purpose, template: { ...editing, variables: editing.variables.filter(Boolean) } });
      setEditing(null); setNote("Template saved."); await load();
    } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  };

  if (!hub || !cfg) return error ? <div className="ds-error" role="alert">{error}</div> : <p className="text-sm text-muted" role="status">Loading…</p>;
  const tpl = (p: string) => hub.templates.find((t) => t.id === p);
  const num = (k: keyof SmsConfig, label: string) => (
    <label className="ds-field"><span>{label}</span><input className="ds-input" inputMode="numeric" disabled={!isMaster} value={String(cfg[k])} onChange={(e) => setCfg({ ...cfg, [k]: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} /></label>
  );
  return (
    <div className="space-y-4">
      {error && <div className="ds-error" role="alert">{error}</div>}
      {note && <div className="text-sm font-semibold text-green-700" role="status">{note}</div>}

      <section className="bg-white rounded-xl border border-line shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-ink">TRAI DLT registration</h3>
          <span className={`text-xs font-bold ${cfg.dltEnforced ? "text-green-700" : "text-brand"}`}>{hub.config.dltEnforced ? "DLT checks ON" : "DLT checks OFF (messages go as before)"}</span>
        </div>
        <p className="text-xs text-muted">Switch on only when the Principal Entity is active, the headers and every template below are approved on the DLT portal and set up at the SMS provider ({hub.provider.sms || "not configured"}). The server refuses to switch on while the OTP, booking approved and driver assigned templates are missing.</p>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="ds-field"><span>Principal Entity ID</span><input className="ds-input" disabled={!isMaster} value={cfg.principalEntityId} onChange={(e) => setCfg({ ...cfg, principalEntityId: e.target.value.trim() })} /></label>
          <label className="ds-field"><span>Headers (6 letters, comma separated)</span><input className="ds-input" disabled={!isMaster} value={cfg.headers.join(", ")} onChange={(e) => setCfg({ ...cfg, headers: e.target.value.toUpperCase().split(/[ ,]+/).filter(Boolean) })} /></label>
          <label className="ds-field"><span>Telemarketer</span><input className="ds-input" disabled={!isMaster} value={cfg.telemarketer} onChange={(e) => setCfg({ ...cfg, telemarketer: e.target.value })} /></label>
          {num("perNumberHour", "SMS per number per hour")}
          {num("perNumberDay", "SMS per number per day")}
          {num("dailyCap", "All SMS per day (cap)")}
          {num("costPerSms", "Cost per SMS (₹, for the estimate)")}
          <label className="ds-field"><span>Telemarketer chain bound</span><select className="ds-select" disabled={!isMaster} value={cfg.chainBound ? "yes" : "no"} onChange={(e) => setCfg({ ...cfg, chainBound: e.target.value === "yes" })}><option value="no">Not yet</option><option value="yes">Yes, confirmed</option></select></label>
          <label className="ds-field"><span>DLT checks</span><select className="ds-select" disabled={!isMaster} value={cfg.dltEnforced ? "on" : "off"} onChange={(e) => setCfg({ ...cfg, dltEnforced: e.target.value === "on" })}><option value="off">Off</option><option value="on">On</option></select></label>
        </div>
        {isMaster ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="ds-field flex-1 min-w-[220px]"><span>Reason (recorded)</span><input className="ds-input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
            <button type="button" className="ds-btn ds-btn-primary" disabled={busy} onClick={saveConfig}>{busy ? "Saving…" : "Save DLT settings"}</button>
          </div>
        ) : <p className="text-xs text-muted">Only the Master account changes these.</p>}
      </section>

      <section className="bg-white rounded-xl border border-line shadow-sm p-4 space-y-2">
        <h3 className="text-sm font-bold text-ink">Templates, one per message</h3>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted"><th className="py-1">Message</th><th>Type</th><th>DLT template ID</th><th>Status</th><th /></tr></thead>
          <tbody>
            {hub.purposes.map((p) => {
              const t = tpl(p.purpose);
              return (
                <tr key={p.purpose} className="border-t border-line">
                  <td className="py-1.5 font-semibold text-ink">{p.purpose.replace(/_/g, " ")}</td>
                  <td className="text-xs text-muted">{CATEGORY[p.category] ?? p.category}</td>
                  <td className="font-mono text-xs">{t?.dltTemplateId || "—"}</td>
                  <td className={`text-xs font-semibold ${t?.approved ? "text-green-700" : "text-muted"}`}>{t?.approved ? "Approved" : t ? "Saved, not approved" : "Not set"}</td>
                  <td className="text-right"><button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => setEditing(t ?? { id: p.purpose, purpose: p.purpose, dltTemplateId: "", providerTemplateId: "", header: cfg.headers[0] ?? "", body: "", variables: [], approved: false })}>Edit</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {editing && (
          <div className="border border-line rounded-lg p-3 space-y-2">
            <div className="text-sm font-bold text-ink">{editing.purpose.replace(/_/g, " ")}</div>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="ds-field"><span>DLT template ID</span><input className="ds-input" value={editing.dltTemplateId} onChange={(e) => setEditing({ ...editing, dltTemplateId: e.target.value.trim() })} /></label>
              <label className="ds-field"><span>SMS provider template ID</span><input className="ds-input" value={editing.providerTemplateId} onChange={(e) => setEditing({ ...editing, providerTemplateId: e.target.value.trim() })} /></label>
              <label className="ds-field"><span>Header</span><input className="ds-input" value={editing.header} onChange={(e) => setEditing({ ...editing, header: e.target.value.toUpperCase().trim() })} /></label>
            </div>
            <label className="ds-field"><span>Approved text (use {"{#var#}"} where a value goes)</span><textarea className="ds-input" rows={2} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} /></label>
            <label className="ds-field"><span>Value names, in order (e.g. bookingId, otp)</span><input className="ds-input" value={editing.variables.join(", ")} onChange={(e) => setEditing({ ...editing, variables: e.target.value.split(/[ ,]+/) })} /></label>
            {isMaster && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={editing.approved} onChange={(e) => setEditing({ ...editing, approved: e.target.checked })} /> Approved on the DLT portal</label>}
            <div className="flex gap-2"><button type="button" className="ds-btn ds-btn-primary ds-btn-sm" disabled={busy} onClick={saveTemplate}>Save template</button><button type="button" className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => setEditing(null)}>Cancel</button></div>
          </div>
        )}
      </section>

      <section className="bg-white rounded-xl border border-line shadow-sm p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-ink">SMS sent, last 30 days</h3>
          <span className="text-sm font-bold text-ink">{hub.last30Days.sent.toLocaleString("en-IN")} SMS · about ₹{hub.last30Days.estimatedCost.toLocaleString("en-IN")}</span>
        </div>
        <div className="flex flex-wrap gap-1 text-xs">
          {hub.usage.filter((u) => u.sent || u.blocked).slice(0, 14).map((u) => <span key={u.day} className="rounded border border-line px-2 py-0.5">{u.day.slice(5)}: {u.sent}{u.blocked ? ` · ${u.blocked} held back` : ""}</span>)}
          {!hub.usage.some((u) => u.sent || u.blocked) && <span className="text-muted">No SMS counted yet.</span>}
        </div>
      </section>
    </div>
  );
}
