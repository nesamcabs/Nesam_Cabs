import { useEffect, useMemo, useState } from "react";
import { collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { describeDataError } from "../services/adminFirestoreService";
import { ErrorBanner, Toast, useToast } from "../components/Feedback";
import { inputCls, secondaryBtn } from "../components/FormKit";
import { useCan, useCanDo } from "../components/AccessContext";
import { formatDate, formatDateTime12, formatShortDateTime12, formatTime12, toDate } from "../utils/time";
import "../styles/auditLog.css";
import InfoTip from "../components/ui/InfoTip";
import { partyRef } from "../utils/recordCode";
import SharedPhones from "../components/SharedPhones";

interface EventRow {
  id: string; type: string; severity: "low" | "medium" | "high"; userId: string; role: string; bookingId?: string; platform?: string;
  source?: string; details?: Record<string, unknown>; resolved?: boolean; at?: unknown; resolutionNote?: string;
}
interface AuditRow {
  id: string; action: string; entity: string; entityId: string; performedBy: string; performedByName?: string; role: string; reason?: string;
  previous?: unknown; next?: unknown; bookingId?: string; at?: unknown;
}

const LABEL: Record<string, string> = {
  developer_options_enabled: "Developer options on", usb_debugging_enabled: "USB debugging on", root_detected: "Rooted / compromised device", emulator_detected: "Emulator detected",
  app_tampered: "App modified or tampered", debuggable_build: "Debuggable build", mock_location_detected: "Mock location", gallery_capture_attempt: "Gallery photo attempt",
  integrity_failed: "Device integrity failed", integrity_nonce_invalid: "Invalid integrity check", invalid_capture_session: "Invalid photo capture", reused_vehicle_photo: "Reused vehicle photo",
  otp_attempts_exceeded: "Too many wrong codes", otp_rate_limited: "Code requests rate-limited", trip_state_violation: "Trip steps out of order", screen_capture_detected: "Screen capture",
};
const SEV: Record<string, string> = { high: "bg-red-50 text-red-800 border-red-300", medium: "bg-amber-50 text-amber-900 border-amber-300", low: "bg-gray-100 text-gray-800 border-gray-300" };

/** Security events (suspicious device / photo / code activity) and the audit trail of important actions. */
export default function SecurityEvents({ onOpenBooking }: { onOpenBooking?: (id: string) => void }) {
  const [tab, setTab] = useState<"security" | "audit" | "phones">("security");
  const canAudit = useCan("reports") || useCan("compliance") || useCan("system");
  return (
    <div className="p-4 md:p-6 space-y-4">
      <div>
        <h1 className="text-xl font-bold text-ink">Security & Audit<InfoTip title="Security & Audit" how={<>Reports from devices are signals for review, not proof. The server’s own checks and every important action are recorded here.</>} /></h1>
      </div>
      <div role="tablist" className="flex gap-1 border-b border-line-strong">
        {([["security", "Security events"], ["phones", "Shared phones"], ["audit", "Audit log"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px ${tab === k ? "border-brand text-brand" : "border-transparent text-muted"}`}>{l}</button>
        ))}
      </div>
      {tab === "security" ? <Events onOpenBooking={onOpenBooking} /> : tab === "phones" ? (canAudit ? <SharedPhones /> : <p className="text-sm text-muted">Shared phones need reports, compliance or system access.</p>) : canAudit ? <Audit onOpenBooking={onOpenBooking} /> : <p className="text-sm text-muted">The audit log needs reports, compliance or system access.</p>}
    </div>
  );
}

function useFeed<T>(path: string, order: string, max: number) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setRows(null);
    setError(null);
    return onSnapshot(query(collection(db, path), orderBy(order, "desc"), limit(max)), (s) => setRows(s.docs.map((d) => ({ ...(d.data() as object), id: d.id }) as T)), (e) => { setError(describeDataError(e)); setRows([]); });
  }, [path, order, max, retry]);
  return { rows, error, retry: () => setRetry((n) => n + 1) };
}

function Events({ onOpenBooking }: { onOpenBooking?: (id: string) => void }) {
  const { rows, error, retry } = useFeed<EventRow>("security_events", "at", 300);
  const [sev, setSev] = useState("");
  const [open, setOpen] = useState<"open" | "resolved" | "all">("open");
  const [q, setQ] = useState("");
  const { toast, show } = useToast();
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canResolve = holdsSystem && editsSettings;
  const shown = useMemo(() => (rows ?? []).filter((r) => (!sev || r.severity === sev) && (open === "all" || (open === "resolved") === !!r.resolved) && (!q.trim() || `${r.type} ${LABEL[r.type] ?? ""} ${r.userId} ${r.bookingId ?? ""}`.toLowerCase().includes(q.toLowerCase()))), [rows, sev, open, q]);
  const resolve = async (r: EventRow) => {
    try {
      await updateDoc(doc(db, "security_events", r.id), { resolved: true, resolvedBy: auth.currentUser?.uid ?? "", resolvedAt: serverTimestamp(), resolutionNote: "Reviewed" });
      show("Marked as reviewed.");
    } catch (e) {
      show(describeDataError(e), "error");
    }
  };
  return (
    <div className="space-y-3">
      <Toast toast={toast} />
      {error && <ErrorBanner message={error} onRetry={retry} />}
      <div className="flex flex-wrap gap-2 bg-white rounded-xl border border-line p-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search type, user or booking…" aria-label="Search" className={`${inputCls} !w-auto min-w-[14rem]`} />
        <select value={sev} onChange={(e) => setSev(e.target.value)} aria-label="Severity" className={`${inputCls} !w-auto`}><option value="">All severities</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
        <select value={open} onChange={(e) => setOpen(e.target.value as typeof open)} aria-label="State" className={`${inputCls} !w-auto`}><option value="open">Needs review</option><option value="resolved">Reviewed</option><option value="all">All</option></select>
      </div>
      <div className="bg-white rounded-xl border border-line overflow-hidden">
        {rows === null && !error && <div className="py-12 text-center text-sm text-muted" role="status">Loading security events…</div>}
        {rows !== null && shown.length === 0 && <div className="py-12 text-center text-sm text-muted">{rows.length === 0 ? "No security events recorded." : "Nothing matches these filters."}</div>}
        <ul className="divide-y divide-line-soft">
          {shown.map((r) => (
            <li key={r.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded border uppercase ${SEV[r.severity]}`}>{r.severity}</span>
                  <span className="text-sm font-bold text-ink">{LABEL[r.type] ?? r.type.replace(/_/g, " ")}</span>
                  {r.resolved && <span className="text-xs font-semibold text-green-700">✓ reviewed</span>}
                </div>
                <div className="text-xs text-muted">{r.role} {partyRef(r.role, r.userId)} · {r.source === "server" ? "detected by the server" : "reported by the device"}{r.platform ? ` · ${r.platform}` : ""} · {formatDateTime12(toDate(r.at as never))}</div>
                {r.details && Object.keys(r.details).length > 0 && <div className="text-xs text-body">{Object.entries(r.details).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`).join(" · ")}</div>}
                {r.bookingId && onOpenBooking && <button onClick={() => onOpenBooking(r.bookingId!)} className="text-xs font-semibold text-brand hover:underline">Open booking</button>}
              </div>
              {canResolve && !r.resolved && <button onClick={() => resolve(r)} className={secondaryBtn}>Mark reviewed</button>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

const words = (v: string) => v.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").trim().toLowerCase();
const sentence = (v: string) => words(v).replace(/^./, (c) => c.toUpperCase());
const MONEY = /refund|charge|paid|payout|amount|fee|fare|penalty|balance|deposit/i;
const ID_KEY = /^(id|uid)$|Ids?$/;
// Who saved and when is already in the row.
const STAMP_KEY = /^updated(At|By|ByName)$/;

/** One stored value in plain words (money, times, yes/no). */
function plain(key: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") {
    if (v > 1e11) return formatShortDateTime12(v);
    return MONEY.test(key) ? `₹${v.toLocaleString("en-IN")}` : String(v);
  }
  if (typeof v === "string") return /^[a-z]+(_[a-z]+)+$/.test(v) ? sentence(v) : v;
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === "string" && /^[a-z_]+$/.test(x) ? sentence(x) : plain(key, x))).join(", ") : "—";
  const when = toDate(v as never);
  if (when) return formatShortDateTime12(when);
  return Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => `${sentence(k)}: ${plain(k, x)}`).join(", ") || "—";
}

/** A stored value broken down to its single settings, keyed by path. */
function leaves(v: unknown, path: string[] = [], out = new Map<string, { path: string[]; value: unknown }>()) {
  if (v && typeof v === "object" && !Array.isArray(v) && !toDate(v as never) && Object.keys(v).length) {
    for (const [k, x] of Object.entries(v)) leaves(x, [...path, k], out);
  } else if (path.length) out.set(path.join("."), { path, value: v });
  return out;
}

/** An entry field by field, status first. `changed` is false where before and after are the same. */
function changesOf(r: AuditRow) {
  const fields = (v: unknown) => (v == null ? {} : typeof v === "object" && !Array.isArray(v) ? v : { value: v });
  const before = leaves(fields(r.previous));
  const after = leaves(fields(r.next));
  const keys = Array.from(new Set([...after.keys(), ...before.keys()])).sort((a, b) => Number(b === "status") - Number(a === "status"));
  // An empty value that only stands for a whole group on the other side is not a change of its own.
  const emptyGroup = (k: string) => (before.get(k)?.value ?? after.get(k)?.value ?? null) === null && keys.some((other) => other.startsWith(`${k}.`));
  return keys.filter((k) => !emptyGroup(k)).map((key) => {
    const { path } = (after.get(key) ?? before.get(key))!;
    const name = path[path.length - 1]!;
    const old = before.get(key);
    const from = old && old.value !== "unknown" ? plain(name, old.value) : "";
    const to = after.has(key) ? plain(name, after.get(key)!.value) : "—";
    const changed = old ? from !== to : to !== "—";
    return { key, name, label: path.map(sentence).join(" · "), from: changed ? from : "", to, changed };
  });
}

function Fields({ list }: { list: ReturnType<typeof changesOf> }) {
  return (
    <dl className="adl-full">
      {list.map((c) => (
        <div key={c.key}>
          <dt>{c.label}</dt>
          <dd>{c.from && <>{c.from} → </>}{c.to}</dd>
        </div>
      ))}
    </dl>
  );
}

function Audit({ onOpenBooking }: { onOpenBooking?: (id: string) => void }) {
  const { rows, error, retry } = useFeed<AuditRow>("audit_logs", "at", 300);
  const [q, setQ] = useState("");
  const [entity, setEntity] = useState("");
  const [openId, setOpenId] = useState("");
  const entities = useMemo(() => Array.from(new Set((rows ?? []).map((r) => r.entity))).sort(), [rows]);
  const shown = useMemo(() => (rows ?? []).filter((r) => (!entity || r.entity === entity) && (!q.trim() || `${r.action} ${words(r.action)} ${r.performedByName ?? ""} ${r.entityId} ${r.bookingId ?? ""} ${r.reason ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))), [rows, q, entity]);
  const days = useMemo(() => {
    const list: { day: string; items: AuditRow[] }[] = [];
    for (const r of shown) {
      const day = formatDate(toDate(r.at as never)) || "Just now";
      if (list[list.length - 1]?.day !== day) list.push({ day, items: [] });
      list[list.length - 1]!.items.push(r);
    }
    return list;
  }, [shown]);
  return (
    <div className="adl">
      {error && <ErrorBanner message={error} onRetry={retry} />}
      <div className="adl-sheet">
        <div className="adl-bar">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search action, person, booking or reason…" aria-label="Search audit log" className={`${inputCls} adl-search`} />
          <select value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="Entity" className={`${inputCls} adl-select`}><option value="">All records</option>{entities.map((e) => <option key={e} value={e}>{sentence(e)}</option>)}</select>
        </div>
        {rows === null && !error && <div className="py-12 text-center text-sm text-muted" role="status">Loading audit log…</div>}
        {rows !== null && shown.length === 0 && <div className="py-12 text-center text-sm text-muted">{rows.length === 0 ? "No actions recorded yet." : "Nothing matches these filters."}</div>}
        {days.map((d) => (
          <section key={d.day} aria-label={d.day}>
            <h2 className="adl-day">{d.day}</h2>
            <ul>
              {d.items.map((r) => {
                const changes = changesOf(r);
                // The row shows only what changed; ids and unchanged values are in Details.
                const changed = changes.filter((c) => c.changed);
                const same = changes.filter((c) => !c.changed);
                const brief = changed.filter((c) => !ID_KEY.test(c.name) && !STAMP_KEY.test(c.name));
                const open = openId === r.id;
                const title = sentence(r.action);
                return (
                  <li key={r.id} className="adl-item">
                    <div className="adl-row">
                      <time className="adl-time">{formatTime12(toDate(r.at as never))}</time>
                      <div className="adl-what">
                        <b>{title}</b>
                        {!title.toLowerCase().startsWith(words(r.entity)) && <small>{sentence(r.entity)}</small>}
                      </div>
                      <div className="adl-who">
                        <span>{r.performedByName || r.performedBy.slice(0, 10)}</span>
                        <small>{sentence(r.role)}</small>
                      </div>
                      <div className="adl-detail">
                        {brief.length > 0 && (
                          <p className="adl-changes">
                            {brief.slice(0, 3).map((c) => (
                              <span key={c.key}><i>{c.label}</i> {c.from && <>{c.from} → </>}<em>{c.to}</em></span>
                            ))}
                            {brief.length > 3 && <span><i>+{brief.length - 3} more</i></span>}
                          </p>
                        )}
                        {brief.length === 0 && r.previous != null && r.next != null && <p className="adl-none">No values changed</p>}
                        {r.reason && <p className="adl-reason">{r.reason}</p>}
                      </div>
                      <div className="adl-actions">
                        {r.bookingId && onOpenBooking && <button onClick={() => onOpenBooking(r.bookingId!)} className="adl-link">Booking</button>}
                        {changes.length > 0 && <button onClick={() => setOpenId(open ? "" : r.id)} aria-expanded={open}>{open ? "Hide" : "Details"}</button>}
                      </div>
                    </div>
                    {open && (
                      <>
                        {changed.length > 0 && <Fields list={changed} />}
                        {same.length > 0 && (
                          <details className="adl-same">
                            <summary>Unchanged ({same.length})</summary>
                            <Fields list={same} />
                          </details>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
