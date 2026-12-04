import { useEffect, useState } from "react";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, primaryBtn } from "./FormKit";
import { Icon } from "./ui";
import InfoTip from "./ui/InfoTip";
import PowerSwitch from "./PowerSwitch";
import DropButton from "./booking/DropButton";
import "../styles/bookingRules.css";
import "../styles/unallocationReasons.css";
import { ActionError } from "../services/callables";
import { saveUnallocationReasons, useUnallocationPenaltyOff, useUnallocationReasons } from "../services/unallocationService";
import { AUTO_PUBLISH_TRIP_LABEL, AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from "../domain/publishing";
import { BUILT_IN_REASONS, MAX_AMOUNT, MAX_LABEL, MAX_REASONS, MIN_LABEL, type UnallocationReason } from "../domain/unallocationReasons";

function problemOf(rows: UnallocationReason[]): string | null {
  if (rows.some((r) => r.label.trim().length < MIN_LABEL)) return `Each reason needs at least ${MIN_LABEL} characters.`;
  if (new Set(rows.map((r) => r.label.trim().toLowerCase())).size !== rows.length) return "Two reasons have the same name.";
  const high = rows.find((r) => (r.amount ?? 0) > MAX_AMOUNT);
  if (high) return `The penalty for “${high.label}” cannot be more than ₹${MAX_AMOUNT.toLocaleString("en-IN")}.`;
  const hidden = rows.find((r) => !r.office && !r.partner);
  if (hidden) return `Show “${hidden.label}” to the office or to partners, or remove it.`;
  if (!rows.some((r) => r.office)) return "Keep at least one reason for the office.";
  return null;
}

/** Service & Fare Settings → Rules & penalties: why a duty is taken back, and which reasons are charged. */
export default function UnallocationReasonsCard() {
  const saved = useUnallocationReasons();
  const pricingAccess = useCan("pricing");
  const settingsEdit = useCanDo("Settings", "edit");
  const canEdit = pricingAccess && settingsEdit;
  const savedOff = useUnallocationPenaltyOff();
  const [rows, setRows] = useState<UnallocationReason[]>([]);
  const [off, setOff] = useState<AutoPublishTripType[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // The reasons are a drop-down: closed until asked for.
  const [open, setOpen] = useState(false);

  // Saved values arrive (or change elsewhere): shown unless there are unsaved edits.
  useEffect(() => { if (saved && !dirty) setRows(saved); }, [saved, dirty]);
  useEffect(() => { if (savedOff && !dirty) setOff(savedOff); }, [savedOff, dirty]);

  const change = (next: UnallocationReason[]) => { setRows(next); setDirty(true); setMsg(null); };
  const setService = (t: AutoPublishTripType, on: boolean) => { setOff(on ? off.filter((x) => x !== t) : [...off, t]); setDirty(true); setMsg(null); };
  const patch = (id: string, p: Partial<UnallocationReason>) => change(rows.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const problem = problemOf(rows);

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await saveUnallocationReasons(rows.map((r) => ({ ...r, label: r.label.trim() })), off);
      setDirty(false);
      setMsg({ tone: "ok", text: "Saved. These reasons apply from the next removal or cancellation request." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The reasons were not saved." });
    } finally {
      setBusy(false);
    }
  };

  const tick = (r: UnallocationReason, key: "penalty" | "office" | "partner", name: string) => (
    <span className="urx-tick">
      {key === "partner" && BUILT_IN_REASONS.includes(r.id)
        // The four built-in reasons always show in partner apps: a plain mark, not a greyed box.
        ? <span role="img" aria-label={`${r.label}: always in the partner app`} title="Always shown in the partner app"><Icon name="check" size={15} /></span>
        : <input type="checkbox" aria-label={`${r.label || "New reason"}: ${name}`} checked={r[key]} disabled={!canEdit} onChange={(e) => patch(r.id, { [key]: e.target.checked })} />}
    </span>
  );

  return (
    <section className="brx-stop urx" aria-label="Duty removal reasons">
      <div className="brx-stop__head">
        <h3>Duty removal reasons<InfoTip title="Duty removal reasons" how={<ul className="list-disc space-y-1 pl-4">
          <li><b>Office</b>: shown when the office removes or reassigns a duty. <b>Partner app</b>: shown when a driver or Nesam partner asks to cancel.</li>
          <li><b>Penalty</b> ON charges this reason; OFF never charges it. The Cancellation switches for Driver / Nesam Partner still apply.</li>
          <li><b>Amount</b>: the fixed charge for this reason, whenever the duty is taken back. Left empty, the Cancellation fee schedule above decides it by time.</li>
          <li><b>Penalty for</b>: one choice for all reasons. A duty of an unticked service still asks the reason, but is never charged.</li>
          <li>When the office takes a duty back, it sees the amount and can apply or waive it. A fleet driver’s duty is charged to the Nesam partner.</li>
          <li>Moving a duty to another driver of the same Nesam partner is not charged and asks no reason.</li>
          <li>Reasons you add appear in partner apps only after the new app build. Vehicle breakdown, Health issue, Personal emergency and Other reason cannot be removed.</li>
        </ul>} /></h3>
      </div>
      <div className="urx-card">
        <div className="ap-bar">
          <span className="ap-bar__ico" aria-hidden="true"><Icon name="user-round-x" size={17} /></span>
          <span className="ap-bar__title">Reasons and penalty</span>
          <span className="ap-bar__off">{rows.length} reasons · {rows.filter((r) => r.penalty).length} with penalty</span>
          <span className="ap-bar__switch"><DropButton open={open} onToggle={() => setOpen(!open)} name="Duty removal reasons" /></span>
        </div>
        {open && <>
        <div className="urx-services" role="group" aria-label="Services charged a removal penalty">
          <span className="urx-services__title">Penalty for</span>
          {AUTO_PUBLISH_TRIP_TYPES.map((t) => (
            <label key={t} className="urx-service">
              <input type="checkbox" checked={!off.includes(t)} disabled={!canEdit || !savedOff} onChange={(e) => setService(t, e.target.checked)} />
              {AUTO_PUBLISH_TRIP_LABEL[t]}
            </label>
          ))}
        </div>
        <div aria-hidden="true" className="urx-row urx-row--head">
          <span>Reason</span><span>Penalty</span><span>Amount ₹</span><span>Office</span><span>Partner app</span><span />
        </div>
        {rows.map((r) => (
          <div key={r.id} className="urx-row">
            <input value={r.label} maxLength={MAX_LABEL} disabled={!canEdit} aria-label="Reason name" placeholder="Reason name" className="urx-name"
              onChange={(e) => patch(r.id, { label: e.target.value })} />
            <span className="urx-tick">
              <PowerSwitch checked={r.penalty} disabled={!canEdit} label={`${r.label || "New reason"}: penalty`} onChange={(on) => patch(r.id, { penalty: on })} />
            </span>
            <input className="urx-amount" inputMode="numeric" maxLength={6} value={r.amount ?? ""} disabled={!canEdit || !r.penalty}
              aria-label={`${r.label || "New reason"}: penalty amount in rupees`} placeholder={r.penalty ? "Schedule" : "—"}
              title={r.penalty ? "Empty: the Cancellation fee schedule decides" : "Penalty is off"}
              onChange={(e) => patch(r.id, { amount: Number(e.target.value.replace(/\D/g, "")) || undefined })} />
            {tick(r, "office", "office")}
            {tick(r, "partner", "partner app")}
            {canEdit && !BUILT_IN_REASONS.includes(r.id) ? (
              <button type="button" aria-label={`Remove ${r.label || "new reason"}`} onClick={() => change(rows.filter((x) => x.id !== r.id))} className="urx-del">
                <Icon name="trash-2" size={14} />
              </button>
            ) : <span />}
          </div>
        ))}
        </>}
        {canEdit && (open || dirty) && (
          <div className="urx-foot">
            <button type="button" disabled={rows.length >= MAX_REASONS} className="urx-add"
              onClick={() => { setOpen(true); change([...rows, { id: `r_${Date.now().toString(36)}`, label: "", penalty: false, office: true, partner: false }]); }}>
              <Icon name="plus" size={14} />Add reason
            </button>
            <span className="urx-foot__end">
              {dirty && <span className="brx-save__state is-dirty">Unsaved changes</span>}
              {dirty && !busy && <button type="button" className="ds-btn ds-btn-secondary" onClick={() => { setDirty(false); setRows(saved ?? []); setOff(savedOff ?? []); setMsg(null); }}>Discard</button>}
              <button type="button" onClick={save} disabled={!dirty || !!problem || busy} className={primaryBtn}><Icon name="save" size={14} />{busy ? "Saving…" : "Save reasons"}</button>
            </span>
          </div>
        )}
      </div>
      {problem && dirty && <p className="mt-2 text-center text-[13px] font-semibold text-red-700" role="alert">{problem}</p>}
      {msg && <div className="mt-2"><Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice></div>}
    </section>
  );
}
