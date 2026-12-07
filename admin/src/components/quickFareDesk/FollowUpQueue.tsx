import FuelText, { joinParts } from "../FuelText";
import { CalendarClock, CircleCheck, ClockAlert, Eye, LoaderCircle, MessageCircle, Phone, ShieldAlert } from "lucide-react";
import {
  DESK_BRANDS,
  QUEUE_FILTERS,
  clock12,
  ddmmyyyy,
  deskAddOnLabels,
  deskRequestedFuelLabel,
  formatINR,
  istDateOf,
  istTimeOf,
  reminderLabel,
  reminderPresetAt,
  scheduleLabel,
  spacedPhone,
  type DeskQueueRow,
  type QueueFilter,
} from "../../domain/quickFareDesk";
import type { NumberView } from "../../services/customerDirectoryService";
import { BrandLogo } from "../booking/BrandLogo";
import { displayName } from "../../utils/displayFormat";
import { BookingCode } from "../peek/BookingCode";

const pickupOf = (ms: number | null) => (ms ? `${ddmmyyyy(istDateOf(ms))}, ${clock12(istTimeOf(ms))}` : "");

function Badge({ row, nowMs }: { row: DeskQueueRow; nowMs: number }) {
  if (row.status === "due") {
    return (
      <span className="dk-fu__tag bg-red-50 text-red-700 border-red-200">
        <span className="w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse" aria-hidden="true" />Due now
      </span>
    );
  }
  if (row.status === "booked") return <span className="dk-fu__tag bg-emerald-50 text-emerald-700 border-emerald-200">Booked ✓</span>;
  if (row.status === "lost") return <span className="dk-fu__tag bg-slate-100 text-slate-600 border-slate-200">Lost</span>;
  return (
    <span className="dk-fu__tag bg-amber-50 text-amber-800 border-amber-200" title={reminderLabel(row, nowMs)}>
      <CalendarClock className="w-3 h-3" aria-hidden="true" />{row.followUpAtMs ? scheduleLabel(row.followUpAtMs) : "Upcoming"}
    </span>
  );
}

export function FollowUpQueue({ rows, counts, filter, onFilter, nowMs, loading, error, revealed, canReveal, canBook, busy, onReveal, onSnooze, onLost, onBook }: {
  rows: DeskQueueRow[];
  /** Real rows per filter (buildQueue); Due Now shows its count while something is due. */
  counts: Record<QueueFilter, number>;
  filter: QueueFilter;
  onFilter: (f: QueueFilter) => void;
  nowMs: number;
  loading: boolean;
  error: string | null;
  /** Numbers the server released after a logged reason, by enquiry id (hidden again when the reveal ends). */
  revealed: Record<string, string>;
  canReveal: boolean;
  canBook: boolean;
  /** Enquiries with a save in flight. */
  busy: ReadonlySet<string>;
  onReveal: (r: DeskQueueRow) => void;
  onSnooze: (r: DeskQueueRow, minutes?: number) => void;
  onLost: (r: DeskQueueRow) => void;
  onBook: (r: DeskQueueRow) => void;
}) {
  const shown = filter === "all" ? rows : rows.filter((r) => r.status === filter);
  return (
    <section id="followUpQueueSection" className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden scroll-mt-4" aria-labelledby="qfQueueTitle">
      <div className="dk-fu-head">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0" aria-hidden="true"><ClockAlert className="w-4 h-4" /></div>
          <h2 id="qfQueueTitle" className="text-sm font-bold text-slate-900" title="Callers who asked for a fare: call back when the alert is due, then book">Follow-up queue &amp; alerts</h2>
        </div>
        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl flex-wrap" role="group" aria-label="Filter follow-ups">
          {QUEUE_FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => onFilter(f.id)}
              className={`px-3 py-1 rounded-lg text-xs ${filter === f.id ? "font-semibold bg-white text-slate-900 shadow-xs" : "font-medium text-slate-600 hover:text-slate-900"}`}>
              {f.label}
              {f.id === "due" && counts.due > 0 && <span className="ml-1.5 px-1.5 py-px rounded-full bg-[#d6162a] text-white text-[10px] font-bold">{counts.due}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="divide-y divide-slate-100" role="list" aria-label="Follow-ups" aria-busy={loading || undefined}>
        {error && <div role="alert" className="px-5 py-3 text-xs font-medium text-red-700 bg-red-50">Follow-ups could not be loaded: {error}</div>}
        {loading && !rows.length ? (
          <div className="p-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2" role="status"><LoaderCircle className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />Loading follow-ups…</div>
        ) : shown.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">No follow-ups in this filter.</div>
        ) : shown.map((r) => {
          const phone = revealed[r.id];
          const open = r.status === "due" || r.status === "upcoming";
          const working = busy.has(r.id);
          const pickup = pickupOf(r.pickupAtMs);
          const brand = DESK_BRANDS[r.brand].name;
          // Only what was actually chosen: an unasked fuel adds no tag.
          const extras = [
            r.manual ? "Draft quote" : "",
            r.fromDesk && !r.manual && deskRequestedFuelLabel(r.fuel) !== "Not specified" ? <FuelText value={deskRequestedFuelLabel(r.fuel)} /> : "",
            ...(r.fromDesk && !r.manual ? deskAddOnLabels(r.addOns) : []),
          ].filter(Boolean);
          return (
            // The same four columns on every row: caller, trip, fare, state.
            <div key={r.id} role="listitem" className="dk-fu hover:bg-slate-50/70 transition-colors">
              <div className="min-w-0">
                <p className="dk-fu__line">
                  <span className="cursor-default" role="img" aria-label={brand} title={brand}><BrandLogo brand={brand} size={16} /></span>
                  <span className="dk-fu__main">{displayName(r.name) || "Enquiry Caller"}</span>
                </p>
                <p className="dk-fu__line dk-fu__sub">
                  {phone ? (
                    <a href={`tel:${phone}`} className="font-semibold text-emerald-700 hover:underline">{spacedPhone(phone)}</a>
                  ) : <span>{r.masked || "No number"}</span>}
                  {!phone && r.masked && (
                    <button type="button" disabled={!canReveal} onClick={() => onReveal(r)} aria-label={`View number of ${r.name || "caller"}`}
                      title={canReveal ? "View number (a reason is required)" : "Your Staff ID does not include viewing full customer numbers"}
                      className="dk-fu__eye">
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </p>
              </div>

              <div className="min-w-0">
                <p className="dk-fu__main">{r.route}</p>
                {pickup && <p className="dk-fu__sub">{displayName(pickup)}</p>}
                {r.note && <p className="dk-fu__sub italic truncate" title={r.note}>“{r.note}”</p>}
              </div>

              <div className="min-w-0">
                {r.fare !== null && <p className="dk-fu__main">{formatINR(r.fare)}</p>}
                {(r.vehicle || r.fare !== null) && <p className="dk-fu__sub">{r.vehicle || "Vehicle"}</p>}
                {extras.length > 0 && <p className="dk-fu__sub">{joinParts(extras, " • ")}</p>}
              </div>

              <div className="dk-fu__end">
                <Badge row={r} nowMs={nowMs} />
                {open ? (
                  <div className="dk-fu__buttons">
                    <button type="button" disabled={working} onClick={() => onLost(r)} className="dk-fu__btn">Lost</button>
                    {phone ? (
                      <>
                        <a href={`tel:${phone}`} className="dk-fu__ic dk-fu__ic--call" aria-label={`Call ${r.name || "caller"}`} title="Call"><Phone className="w-3.5 h-3.5" aria-hidden="true" /></a>
                        <a href={`https://wa.me/${phone.replace(/D/g, "")}`} target="_blank" rel="noreferrer" className="dk-fu__ic dk-fu__ic--wa" aria-label={`WhatsApp ${r.name || "caller"}`} title="WhatsApp"><MessageCircle className="w-3.5 h-3.5" aria-hidden="true" /></a>
                      </>
                    ) : (
                      <>
                        <button type="button" disabled={!canReveal} onClick={() => onReveal(r)} className="dk-fu__ic dk-fu__ic--call" aria-label={`Call ${r.name || "caller"}: view the number first`}
                          title={canReveal ? "Call (the number is shown first, with a reason)" : "Your Staff ID does not include viewing full customer numbers"}><Phone className="w-3.5 h-3.5" aria-hidden="true" /></button>
                        <button type="button" disabled={!canReveal} onClick={() => onReveal(r)} className="dk-fu__ic dk-fu__ic--wa" aria-label={`WhatsApp ${r.name || "caller"}: view the number first`}
                          title={canReveal ? "WhatsApp (the number is shown first, with a reason)" : "Your Staff ID does not include viewing full customer numbers"}><MessageCircle className="w-3.5 h-3.5" aria-hidden="true" /></button>
                      </>
                    )}
                    <button type="button" disabled={working} onClick={() => onSnooze(r)} className="dk-fu__btn">Snooze +15m</button>
                    <button type="button" disabled={working} onClick={() => onSnooze(r, 60)} className="dk-fu__btn">+1h</button>
                    <button type="button" disabled={working} onClick={() => onSnooze(r, Math.max(1, Math.ceil((reminderPresetAt("tmrw9", nowMs) - nowMs) / 60000)))} className="dk-fu__btn">Tomorrow 9 AM</button>
                    {canBook && (
                      <button type="button" disabled={working} onClick={() => onBook(r)} className="dk-fu__btn dk-fu__btn--book">
                        <CircleCheck className="w-3.5 h-3.5" aria-hidden="true" /><span>Fare OK • Book</span>
                      </button>
                    )}
                  </div>
                ) : r.status === "booked" ? (
                  r.bookingId && <p className="dk-fu__sub"><BookingCode id={r.bookingId} /></p>
                ) : (
                  <p className="dk-fu__sub">{r.lostReason || "Closed"}</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const viewTime = (ms: number, nowMs: number) => {
  if (!ms) return "—";
  const t = clock12(istTimeOf(ms));
  return istDateOf(ms) === istDateOf(nowMs) ? t : `${ddmmyyyy(istDateOf(ms))}, ${t}`;
};

/** The server's number-view ledger (customer_number_views), limited to desk enquiries. Nothing here is local. */
export function NumberViewLog({ rows, scope, loading, error, nowMs, onRetry }: {
  rows: NumberView[];
  scope: "all" | "own" | null;
  loading: boolean;
  error: string | null;
  nowMs: number;
  onRetry: () => void;
}) {
  return (
    <section className="bg-white rounded-2xl border border-amber-200/90 shadow-xs overflow-hidden" aria-labelledby="qfViewLogTitle">
      <div className="px-5 py-3 bg-amber-50/60 border-b border-amber-200/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
          <h2 id="qfViewLogTitle" className="text-xs font-bold text-amber-950">Caller number view log (mandatory reason required)</h2>
        </div>
        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-900" title="A number is released only after the server has saved the view and its reason">100% Audited</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/70 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <th scope="col" className="py-2 px-5">Staff account</th>
              <th scope="col" className="py-2 px-4">Caller</th>
              <th scope="col" className="py-2 px-4">Mandatory reason given</th>
              <th scope="col" className="py-2 px-5 text-right">Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="py-2 px-5 font-semibold text-slate-900">{r.viewedBy}{r.viewedByRole ? <span className="font-medium text-slate-400"> ({r.viewedByRole})</span> : null}</td>
                <td className="py-2 px-4 font-medium text-[#d6162a]">{displayName(r.customer) || "Enquiry Caller"} ({r.customerCode})</td>
                <td className="py-2 px-4 text-slate-700">{r.reason}</td>
                <td className="py-2 px-5 text-right text-[11px] font-semibold text-slate-500 whitespace-nowrap">{viewTime(r.atMs, nowMs)}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={4} className="py-3 px-5 text-[11px] text-slate-400">
                  {loading ? "Loading the view log…" : error ? (
                    <span className="text-red-700">The view log could not be loaded: {error} <button type="button" onClick={onRetry} className="underline font-semibold">Retry</button></span>
                  ) : "No caller numbers viewed yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {scope === "own" && <p className="px-5 py-2 border-t border-slate-100 text-[10px] text-slate-400">Showing the numbers you viewed. The Master account sees every staff member's views.</p>}
    </section>
  );
}
