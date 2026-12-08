import { useState } from "react";
import { ActionError, callFunction } from "../services/callables";
import { Modal } from "./Feedback";
import { Button } from "./ui";
import InfoTip from "./ui/InfoTip";

type Kind = "licence" | "plate" | "aadhaar" | "pan";
interface Duplicate { kind: Kind; side: "driver" | "vendor" | ""; ending: string; records: { type: string; id: string; label: string }[] }
interface Report { drivers: number; vendors: number; vehicles: number; total: number; duplicates: Duplicate[] }

const NAME: Record<Kind, string> = { licence: "Licence", plate: "Vehicle number", aadhaar: "Aadhaar", pan: "PAN" };
const card = "rounded-xl border border-line bg-white";
const heading = "px-4 py-3 border-b border-line text-[14px] font-bold";

/** Master only: numbers already on more than one account, and freeing a number that is held in error. */
export default function DuplicateNumbersCard() {
  const [report, setReport] = useState<Report | null>(null);
  const [kind, setKind] = useState<Kind>("licence");
  const [side, setSide] = useState<"driver" | "vendor">("driver");
  const [number, setNumber] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"find" | "free" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const personal = kind === "aadhaar" || kind === "pan";
  const fail = (e: unknown) => setMessage({ ok: false, text: e instanceof ActionError ? e.message : "That could not be completed." });

  const find = async () => {
    setBusy("find");
    setMessage(null);
    try {
      setReport(await callFunction<Record<string, never>, Report>("listDuplicateNumbers", {}, 300000));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const free = async () => {
    setBusy("free");
    setMessage(null);
    try {
      const r = await callFunction<object, { released: boolean }>("releaseIdentityNumber", { kind, ...(personal ? { side } : {}), number, reason });
      setMessage(r.released ? { ok: true, text: `${NAME[kind]} freed.` } : { ok: false, text: "That number is not being held." });
      if (r.released) { setNumber(""); setReason(""); }
    } catch (e) {
      fail(e);
    } finally {
      setConfirming(false);
      setBusy(null);
    }
  };

  return (
    <section className={card} aria-label="Duplicate numbers">
      <h2 className={heading}>Duplicate numbers <span className="font-medium text-muted text-[12px]">· Master only</span><InfoTip title="Duplicate numbers" how={<><b>Find duplicates</b> only reads: licence, vehicle number, Aadhaar and PAN that are on more than one account. One person may be one driver and one partner.
        <b> Free a number</b> lets it be registered again; it changes no driver, partner or vehicle.</>} /></h2>
      <div className="grid gap-3 px-4 py-3">
        {message ? <p className={`text-[12px] font-semibold ${message.ok ? "text-green-700" : "text-brand"}`} role="alert">{message.text}</p> : null}
        {report ? (
          <div className="grid gap-2" role="status">
            <p className="text-[12.5px] font-semibold">{report.drivers} drivers · {report.vendors} partners · {report.vehicles} vehicles checked</p>
            {report.total ? (
              <>
                <p className="text-[12.5px] font-semibold text-brand">{report.total} to look at{report.total > report.duplicates.length ? ` (first ${report.duplicates.length} shown)` : ""}.</p>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {report.duplicates.map((d, i) => (
                    <li key={i} className="px-3 py-2">
                      <p className="text-[12.5px] font-semibold">{NAME[d.kind]} ending {d.ending}{d.side ? ` · as ${d.side === "vendor" ? "partner" : "driver"}` : ""}</p>
                      <p className="text-[11.5px] text-muted break-all">{d.records.map((r) => `${r.type === "Vendor" ? "Partner" : r.type}: ${r.label} (${r.id})`).join(" · ")}</p>
                    </li>
                  ))}
                </ul>
              </>
            ) : <p className="text-[12.5px] text-green-700 font-semibold">No duplicates found.</p>}
          </div>
        ) : null}
        <div><Button variant="ghost" icon="search" loading={busy === "find"} disabled={!!busy} onClick={() => void find()}>Find duplicates</Button></div>

        <div className="grid gap-2 border-t border-line pt-3">
          <p className="text-[12.5px] font-semibold">Free a number</p>
          <div className="flex flex-wrap gap-2">
            <select className="ds-select" aria-label="Kind of number" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              {(Object.keys(NAME) as Kind[]).map((k) => <option key={k} value={k}>{NAME[k]}</option>)}
            </select>
            {personal ? (
              <select className="ds-select" aria-label="Held as" value={side} onChange={(e) => setSide(e.target.value as "driver" | "vendor")}>
                <option value="driver">As driver</option>
                <option value="vendor">As partner</option>
              </select>
            ) : null}
            <input className="ds-input" aria-label="Number" placeholder="Full number" value={number} onChange={(e) => setNumber(e.target.value.toUpperCase())} />
            <input className="ds-input" aria-label="Reason" placeholder="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
            <Button variant="primary" disabled={!!busy || !number.trim() || reason.trim().length < 3} onClick={() => setConfirming(true)}>Free this number</Button>
          </div>
        </div>
      </div>
      {confirming ? (
        <Modal centered title="Free this number" onClose={() => setConfirming(false)} busy={busy === "free"}
          footer={<Button variant="primary" loading={busy === "free"} onClick={() => void free()}>Free it</Button>}>
          <p className="text-[12.5px]">{NAME[kind]} <b>{number}</b> can then be registered by another account. Your name and the reason are recorded.</p>
        </Modal>
      ) : null}
    </section>
  );
}
