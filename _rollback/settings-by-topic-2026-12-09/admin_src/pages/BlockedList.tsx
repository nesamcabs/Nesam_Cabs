import { useEffect, useMemo, useState } from "react";
import { subscribeDrivers, subscribeVendors } from "../services/adminFirestoreService";
import { BLOCK_STATES, KIND_NAME, blockedRows, type BlockKind, type BlockedRow } from "../domain/blockedList";
import type { Raw } from "../domain/partners";
import { formatDateTime12 } from "../utils/time";
import { partyRef } from "../utils/recordCode";
import { Modal } from "../components/Feedback";
import { Badge, PageHeader, Tabs } from "../components/ui";

type View = "now" | "earlier";
const TONE = { Suspended: "amber", "Permanent block": "red", "Dispute hold": "blue", Inactive: "neutral" } as const;
const when = (d: Date | null) => (d ? formatDateTime12(d) : "—");

/** People & Fleet → Blocked List: every ID held now, and every ID that was held and is active again, with its history. */
export default function BlockedList() {
  const [drivers, setDrivers] = useState<Raw[]>([]);
  const [vendors, setVendors] = useState<Raw[]>([]);
  const [view, setView] = useState<View>("now");
  const [state, setState] = useState<string>("all");
  const [kind, setKind] = useState<"all" | BlockKind>("all");
  const [find, setFind] = useState("");
  const [open, setOpen] = useState<BlockedRow | null>(null);
  useEffect(() => subscribeDrivers((d) => setDrivers(d as unknown as Raw[])), []);
  useEffect(() => subscribeVendors((v) => setVendors(v as unknown as Raw[])), []);

  const all = useMemo(() => blockedRows(drivers, vendors), [drivers, vendors]);
  const nowCount = all.filter((r) => r.now).length;
  const rows = useMemo(() => {
    const q = find.trim().toLowerCase();
    return all.filter((r) => (view === "now" ? r.now : !r.now)
      && (state === "all" || r.state === state) && (kind === "all" || r.kind === kind)
      && (!q || r.name.toLowerCase().includes(q) || r.phone.includes(q) || partyRef(r.kind === "vendor" ? "vendor" : "driver", r.id).toLowerCase().includes(q)));
  }, [all, view, state, kind, find]);

  return (
    <div className="p-4 md:p-6 space-y-4">
      <PageHeader title="Blocked List" />
      <Tabs label="Blocked list" value={view} onChange={setView} tabs={[{ id: "now", label: "Held now", count: nowCount }, { id: "earlier", label: "Held earlier", count: all.length - nowCount }]} />
      <div className="flex flex-wrap gap-2 items-center">
        <input className="ds-input" style={{ maxWidth: 260 }} placeholder="Name, mobile or ID" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search" />
        {view === "now" ? (
          <select className="ds-select" style={{ maxWidth: 200 }} value={state} onChange={(e) => setState(e.target.value)} aria-label="Hold type">
            <option value="all">All hold types</option>{BLOCK_STATES.map((s) => <option key={s}>{s}</option>)}
          </select>
        ) : null}
        <select className="ds-select" style={{ maxWidth: 200 }} value={kind} onChange={(e) => setKind(e.target.value as "all" | BlockKind)} aria-label="Who">
          <option value="all">Everyone</option>{(Object.keys(KIND_NAME) as BlockKind[]).map((k) => <option key={k} value={k}>{KIND_NAME[k]}</option>)}
        </select>
      </div>
      {!rows.length ? <p className="text-sm text-muted">{view === "now" ? "No ID is held right now." : "No ID was held earlier."}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="text-left text-muted"><th className="py-2 pr-3">Name</th><th className="pr-3">Who</th><th className="pr-3">{view === "now" ? "Held as" : "Last held as"}</th><th className="pr-3">Since</th><th className="pr-3">Until</th><th className="pr-3">Reason</th><th className="pr-3">By</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => {
                const last = [...r.history].reverse().find((h) => (BLOCK_STATES as readonly string[]).includes(h.to));
                const shown = r.now ? r.state : (last?.to ?? "");
                return (
                  <tr key={r.key} className="border-t border-line">
                    <td className="py-2 pr-3"><strong className="text-ink">{r.name}</strong><div className="text-[12px] text-muted">{partyRef(r.kind === "vendor" ? "vendor" : "driver", r.id)}{r.phone ? ` · ${r.phone}` : ""}</div></td>
                    <td className="pr-3">{KIND_NAME[r.kind]}</td>
                    <td className="pr-3"><Badge tone={TONE[shown as keyof typeof TONE] ?? "neutral"}>{shown || "—"}</Badge></td>
                    <td className="pr-3">{when(r.since)}</td>
                    <td className="pr-3">{r.until ? when(r.until) : r.now ? "Until the office reactivates" : "—"}</td>
                    <td className="pr-3 max-w-[260px]">{r.reason || "—"}</td>
                    <td className="pr-3">{r.by || "—"}</td>
                    <td><button type="button" className="px-3 py-1 text-sm font-semibold border border-line-strong rounded" onClick={() => setOpen(r)}>History</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {open ? (
        <Modal title="History" subtitle={`${open.name} · ${KIND_NAME[open.kind]}`} onClose={() => setOpen(null)}>
          {!open.history.length ? <p className="text-sm text-muted">No history is kept for this ID.</p> : (
            <ol className="grid gap-3">
              {[...open.history].reverse().map((h, i) => (
                <li key={i} className="border-t border-line pt-2 text-[13px]">
                  <strong className="text-ink">{h.action || "Change"}</strong>{h.to ? <> → <Badge tone={TONE[h.to as keyof typeof TONE] ?? (h.to === "Active" ? "green" : "neutral")}>{h.to}</Badge></> : null}
                  <div className="text-[12px] text-muted">{when(h.at)} · {h.by || "Office"}</div>
                  {h.reason ? <div>Reason: {h.reason}</div> : null}
                  {h.remarks ? <div className="text-muted">{h.remarks}</div> : null}
                </li>
              ))}
            </ol>
          )}
        </Modal>
      ) : null}
    </div>
  );
}
