import { useId, useState, type ReactNode } from "react";
import { Notice } from "../FormKit";
import InfoTip from "../ui/InfoTip";
import { DateField } from "../DateTimePicker";
import { ActionError } from "../../services/callables";
import { describeDataError } from "../../services/adminFirestoreService";
import { ENTRY_MAX } from "../../domain/ownFleet";
import type { OwnFleet } from "./useOwnFleet";
import "../../styles/ruleBoard.css";
import "../../styles/updates.css";
import "../../styles/ownFleet.css";

export const rupees = (n: number) => `${n < 0 ? "−" : ""}₹${Math.abs(Math.round(n)).toLocaleString("en-IN")}`;

/** One page of the Own Fleet group: a white sheet, its heading with ⓘ, and the notes every page shares. */
export function Shell({ title, info, fleet, needsAccount = true, toolbar, children }: {
  title: string; info: { what: string; how: string; caution?: string }; fleet: OwnFleet; needsAccount?: boolean; toolbar?: ReactNode; children: ReactNode;
}) {
  const missing = needsAccount && fleet.ready && !fleet.vendorId;
  return (
    <div className="up-page of-page">
      <div className="rb-sheet up-sheet">
        <div className="rb-head"><h3>{title}</h3><InfoTip title={title} what={info.what} how={info.how} caution={info.caution} /></div>
        {fleet.error ? <div className="rb-note"><Notice tone="error">{fleet.error}</Notice></div> : null}
        {!fleet.canEdit && fleet.ready && fleet.vendorId ? <div className="rb-note"><Notice tone="info">You can look, but changing these needs system access with the edit right.</Notice></div> : null}
        {!fleet.ready && !fleet.error ? <p className="up-empty">Loading…</p> : null}
        {missing ? <p className="up-empty">First choose the NESAM Own account on the “NESAM Own Fleet” page.</p> : null}
        {toolbar && fleet.ready && !missing ? <div className="of-bar">{toolbar}</div> : null}
        {fleet.ready && !missing ? children : null}
      </div>
    </div>
  );
}

export function Slot({ label, children }: { label: string; children: ReactNode }) {
  return <div className="rb-tile"><div className="rb-name"><span className="up-name">{label}</span></div><div className="rb-box up-text">{children}</div></div>;
}

export function NumSlot({ label, value, disabled, onChange, max = ENTRY_MAX }: { label: string; value: string; disabled?: boolean; onChange: (v: string) => void; max?: number }) {
  const id = useId();
  return <Slot label={label}><input id={id} aria-label={label} inputMode="numeric" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, String(max).length))} /></Slot>;
}

export function TextSlot({ label, value, disabled, onChange, placeholder, max = 200 }: { label: string; value: string; disabled?: boolean; onChange: (v: string) => void; placeholder?: string; max?: number }) {
  const id = useId();
  return <Slot label={label}><input id={id} aria-label={label} value={value} maxLength={max} placeholder={placeholder} disabled={disabled} onChange={(e) => onChange(e.target.value)} /></Slot>;
}

export function SelectSlot({ label, value, disabled, onChange, children }: { label: string; value: string; disabled?: boolean; onChange: (v: string) => void; children: ReactNode }) {
  const id = useId();
  return <Slot label={label}><select id={id} aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>{children}</select></Slot>;
}

export function DateSlot({ label, value, disabled, onChange }: { label: string; value: string; disabled?: boolean; onChange: (v: string) => void }) {
  return <Slot label={label}><DateField label={label} value={value} clearable={false} disabled={disabled} onChange={onChange} /></Slot>;
}

/** Runs a save, keeps its busy flag, and says what happened in the page's own words. */
export function useDo() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (work: () => Promise<unknown>, done = "Saved.") => {
    if (busy) return false;
    setBusy(true); setMsg(null);
    try {
      await work();
      setMsg({ ok: true, text: done });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ActionError ? e.message : describeDataError(e) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, msg, run, clear: () => setMsg(null) };
}

export function Said({ msg }: { msg: { ok: boolean; text: string } | null }) {
  return msg ? <div className="rb-note"><Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice></div> : null;
}

/** The whole rupees typed in a box, or null when it is not a usable amount. */
export function amountOf(text: string, allowZero = false): number | null {
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return n > ENTRY_MAX || (!allowZero && n < 1) ? null : n;
}
