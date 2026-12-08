import { DriverLink, VehicleLink } from "../peek/BookingLink";
import { useEffect, useState } from "react";
import { Badge, DataTable } from "../ui";
import { subscribeToCollection, subscribeToDocument } from "../../services/adminFirestoreService";
import { DISPATCH_STATE_LABEL, reliabilityRateText, tickPriorityDispatch, type RankRow } from "../../services/priorityService";
import { refDateTime } from "../../domain/officeStage";
import { toDate } from "../../utils/time";
import { displayName } from "../../utils/displayFormat";

interface Dispatch {
  cycle: number; state: string; service: string; publishedAt?: unknown; publishedByName?: string; firstStageSeconds: number; firstStageEndsAt?: unknown;
  openedToAllAt?: unknown; openReason?: string; settingsVersion: number; ranking: RankRow[]; groupIds: string[]; openIds: string[]; declinedIds: string[];
  eligibleCount: number; excludedCount: number; acceptedByName?: string; acceptedAt?: unknown; acceptedStage?: number; requireOnline?: boolean;
  manual?: { byName?: string; reason?: string; driverName?: string; vendorName?: string };
}
interface Event { id: string; type: string; at?: unknown; cycle: number; driverName?: string; actorName?: string; reason?: string; offered?: number; names?: string[]; stage?: number; source?: string }

const EVENT_LABEL: Record<string, string> = {
  published: "Published to the first group", declined: "Declined", timeout: "No answer in time", opened_to_all: "Opened to all eligible partners", offered_more: "Offered to newly eligible partners",
  accepted: "Accepted", manual_assigned: "Assigned by the office", cancelled: "Booking cancelled / rejected", unassigned: "Unassigned · acceptance cutoff passed", closed: "Offer closed", duplicate_publish: "Publish repeated (ignored)",
};
const OPEN_REASON: Record<string, string> = { timeout: "first stage time ended", all_declined: "every first-group partner declined", empty_group: "the first group was empty", refresh: "" };
const ms = (v: unknown) => toDate(v as never)?.getTime() ?? null;

/** Booking Details → Partner & assignment: who was in the first group with what score, and every step of the dispatch. */
export default function DispatchHistory({ bookingId }: { bookingId: string }) {
  const [d, setD] = useState<Dispatch | null | undefined>(undefined);
  const [events, setEvents] = useState<Event[]>([]);
  const [now, setNow] = useState(Date.now());
  useEffect(() => subscribeToDocument<Dispatch>(`priority_dispatch/${bookingId}`, (x) => setD(x), () => setD(null)), [bookingId]);
  useEffect(() => subscribeToCollection<Event>(`priority_dispatch/${bookingId}/events`, setEvents, () => setEvents([])), [bookingId]);
  const ends = d ? ms(d.firstStageEndsAt) : null;
  const live = d?.state === "first_stage" && ends !== null;
  useEffect(() => {
    if (!live) return undefined;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [live]);
  // The open panel's own countdown asks the server to open the first stage when it is over (the server checks its clock).
  useEffect(() => {
    if (!live || ends === null) return undefined;
    const t = window.setTimeout(() => void tickPriorityDispatch(bookingId).catch(() => undefined), Math.max(0, ends - Date.now()) + 1500);
    return () => window.clearTimeout(t);
  }, [live, ends, bookingId]);

  if (d === undefined) return <p className="text-[12px] text-muted">Loading dispatch history…</p>;
  if (d === null) return <p className="text-[13px] text-muted">This booking was not dispatched by priority.</p>;
  const left = live && ends !== null ? Math.max(0, Math.ceil((ends - now) / 1000)) : 0;
  const nameOf = (id: string) => d.ranking.find((r) => r.driverId === id)?.name ?? id;
  const group = d.groupIds.map((id) => d.ranking.find((r) => r.driverId === id)).filter((r): r is RankRow => !!r);
  const tone = d.state === "assigned" ? "green" : d.state === "unassigned" || d.state === "cancelled" ? "red" : "amber";
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={tone}>{DISPATCH_STATE_LABEL[d.state] ?? d.state}</Badge>
        {live && <Badge tone="amber">{left > 0 ? `${left}s left for the first group` : "First stage over · opening…"}</Badge>}
        <span className="text-[12px] text-muted">Cycle {d.cycle} · settings v{d.settingsVersion} · {d.eligibleCount} eligible · {d.excludedCount} not eligible{d.requireOnline ? " · drivers must be online" : ""}</span>
      </div>
      <dl className="ds-facts" data-cols={3}>
        <div><dt>Published</dt><dd>{refDateTime(d.publishedAt as never) || "—"}{d.publishedByName ? ` · ${d.publishedByName}` : ""}</dd></div>
        <div><dt>First stage ends</dt><dd>{refDateTime(d.firstStageEndsAt as never) || "—"} · {d.firstStageSeconds}s</dd></div>
        <div><dt>Opened to all</dt><dd>{d.openedToAllAt ? `${refDateTime(d.openedToAllAt as never)}${d.openReason && OPEN_REASON[d.openReason] ? ` · ${OPEN_REASON[d.openReason]}` : ""}` : "Not yet"}</dd></div>
        <div><dt>Accepted by</dt><dd>{d.acceptedByName ? `${d.acceptedByName} · ${refDateTime(d.acceptedAt as never)} · stage ${d.acceptedStage ?? "—"}` : "—"}</dd></div>
        <div><dt>Declined</dt><dd>{d.declinedIds.length ? d.declinedIds.map(nameOf).join(", ") : "None"}</dd></div>
        <div><dt>Second stage offers</dt><dd>{d.openIds.length}</dd></div>
        {d.manual && <div><dt>Office assignment</dt><dd>{[d.manual.driverName || d.manual.vendorName, d.manual.byName, d.manual.reason].filter(Boolean).join(" · ")}</dd></div>}
      </dl>
      <div>
        <h3 className="text-[13px] font-bold text-ink mb-2">First group · scores when published</h3>
        {group.length === 0 ? <p className="text-[12px] text-muted">The first group was empty, so the duty opened to every eligible partner at once.</p> : (
          <DataTable label="First group" minWidth={640} hideTools>
            <thead><tr><th>#</th><th>PARTNER</th><th>TRIPS</th><th>HOURS</th><th>RATING</th><th className="ds-num">SCORE</th></tr></thead>
            <tbody>{group.map((r) => (r.kind === "vendor" ? (
              <tr key={r.driverId}><td>{r.rank}</td><td><strong>{displayName(r.name)}</strong><small>Nesam Partner</small></td><td colSpan={3}>Duty completion {reliabilityRateText(r.reliability?.completion.rate ?? null)} ({r.reliability?.completion.total ?? 0} records) · On-time assignment {reliabilityRateText(r.reliability?.onTime.rate ?? null)} ({r.reliability?.onTime.total ?? 0} records)</td><td className="ds-num"><strong>{r.display}</strong></td></tr>
            ) : (
              <tr key={r.driverId}><td>{r.rank}</td><td><strong><DriverLink id={r.driverId}>{displayName(r.name)}</DriverLink></strong><small><VehicleLink id={r.vehicleNumber} />{r.vendorId ? " · fleet driver" : " · Nesam driver"}</small></td><td>{r.trips} · {r.tripPoints.toFixed(2)}</td><td>{r.hours.toFixed(1)}h · {r.hourPoints.toFixed(2)}</td><td>{r.ratingAverage === null ? "No ratings yet" : `${r.ratingAverage.toFixed(2)}★ × ${r.ratingCount}`} · {r.ratingPoints.toFixed(2)}</td><td className="ds-num"><strong>{r.display}</strong></td></tr>
            )))}</tbody>
          </DataTable>
        )}
      </div>
      <div>
        <h3 className="text-[13px] font-bold text-ink mb-2">Dispatch history</h3>
        <ul className="ds-activity">
          {[...events].sort((a, b) => (ms(b.at) ?? 0) - (ms(a.at) ?? 0)).map((e) => (
            <li key={e.id}>
              <strong>{EVENT_LABEL[e.type] ?? e.type}{e.driverName ? ` · ${displayName(e.driverName)}` : ""}</strong>
              <span>{[e.names?.length ? e.names.join(", ") : "", e.offered !== undefined ? `${e.offered} partner${e.offered === 1 ? "" : "s"} offered` : "", e.stage ? `stage ${e.stage}` : "", e.reason ?? "", e.actorName ?? ""].filter(Boolean).join(" · ")}</span>
              <small>Cycle {e.cycle} · {refDateTime(e.at as never)}</small>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
