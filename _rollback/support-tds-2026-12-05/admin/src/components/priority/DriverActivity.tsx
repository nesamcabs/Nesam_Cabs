import { BookingLink } from "../peek/BookingLink";
import { useCallback, useEffect, useState } from "react";
import { useCan, useCanDo } from "../AccessContext";
import { Modal } from "../Feedback";
import { Notice, inputCls } from "../FormKit";
import { Badge, Button, DataTable, EmptyState } from "../ui";
import { ActionError } from "../../services/callables";
import { getDriverActivity, hoursText, setReviewExclusion, type DriverActivityResult, type DriverActivityRow, type DriverReview } from "../../services/priorityService";
import { refDateTime } from "../../domain/officeStage";
import { displayName } from "../../utils/displayFormat";
import InfoTip from "../ui/InfoTip";
import { BookingCode } from "../peek/BookingCode";

const msg = (e: unknown, f: string) => (e instanceof ActionError || e instanceof Error ? e.message || f : f);
const rating = (r: DriverActivityRow) => (r.actualRating === null ? "No ratings yet" : `${r.actualRating.toFixed(2)}★`);

/** Drivers → Activity & Ratings: every approved driver's hours (kept apart), trips, actual rating and priority score. */
export function DriverActivityBoard({ onOpen }: { onOpen?: (driverId: string) => void }) {
  const [data, setData] = useState<DriverActivityResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const load = useCallback(() => { setError(null); getDriverActivity().then(setData).catch((e) => setError(msg(e, "Driver activity could not be loaded."))); }, []);
  useEffect(load, [load]);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <p className="text-[12px] text-muted">Loading driver activity…</p>;
  const rows = data.rows.filter((r) => !q.trim() || `${r.name} ${r.phone} ${r.vendorName}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => b.score.score - a.score.score);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <input className={inputCls} style={{ maxWidth: 300 }} placeholder="Search name, mobile or Nesam partner" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button size="sm" icon="refresh-cw" onClick={load}>Refresh</Button>
        <span className="text-[12px] text-muted">Hours: last {data.lookbackDays.hours} days · trips: last {data.lookbackDays.trips} days · score reviews: last {data.lookbackDays.rating} days · settings v{data.settingsVersion}</span>
      </div>
      {rows.length === 0 ? <EmptyState /> : (
        <DataTable label="Driver activity and ratings" minWidth={1080} hideTools hasActions>
          <thead><tr><th>DRIVER</th><th>LOGIN</th><th>ONLINE</th><th>ACTIVE DUTY</th><th>TRIP</th><th>COMPLETED TRIPS</th><th>ACTUAL RATING</th><th>REVIEWS</th><th className="ds-num">PRIORITY SCORE</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.driverId}>
              <td><strong>{displayName(r.name)}</strong><small>{r.phone}{r.vendorId ? ` · ${displayName(r.vendorName) || "Fleet Driver"}` : " · Nesam driver"}</small></td>
              <td>{hoursText(r.hours.week.login)}</td>
              <td>{hoursText(r.hours.week.online)}</td>
              <td>{hoursText(r.hours.week.active)}<small>{hoursText(r.hours.week.eligible)} counted</small></td>
              <td>{hoursText(r.hours.week.trip)}</td>
              <td>{r.completedTrips}</td>
              <td>{rating(r)}</td>
              <td>{r.reviewCount}</td>
              <td className="ds-num"><strong>{r.score.display}</strong><small>{r.score.tripPoints.toFixed(1)} + {r.score.hourPoints.toFixed(1)} + {r.score.ratingPoints.toFixed(1)}</small></td>
              <td className="ds-actions"><div>{onOpen && <Button size="sm" onClick={() => onOpen(r.driverId)}>Profile</Button>}</div></td>
            </tr>
          ))}</tbody>
        </DataTable>
      )}
      <div className="inf-line inf-line--note"><span>How this works</span><InfoTip title="How duty hours are counted" how={<>Active Duty Hours count only verified heartbeat time while online, not on a trip and (on local duty) not on a break. Offline, trip and stale-session time is never counted; two phones signed in at once count once.</>} /></div>
    </div>
  );
}

/** Driver profile → Activity & Ratings: the same figures for one driver, and every review with trip, date and feedback. */
export function DriverActivityProfile({ driverId }: { driverId: string }) {
  const [data, setData] = useState<DriverActivityResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exclude, setExclude] = useState<DriverReview | null>(null);
  const load = useCallback(() => { setError(null); getDriverActivity(driverId).then(setData).catch((e) => setError(msg(e, "Driver activity could not be loaded."))); }, [driverId]);
  useEffect(load, [load]);
  const canExclude = useCan("engagement") && useCanDo("Support", "edit");
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <p className="text-[12px] text-muted">Loading activity and ratings…</p>;
  const r = data.rows[0];
  if (!r) return <EmptyState />;
  const facts: [string, string][] = [
    [`Login hours · ${data.lookbackDays.hours} d`, hoursText(r.hours.week.login)], [`Online hours · ${data.lookbackDays.hours} d`, hoursText(r.hours.week.online)],
    [`Active Duty Hours · ${data.lookbackDays.hours} d`, `${hoursText(r.hours.week.active)} (${hoursText(r.hours.week.eligible)} counted, ${data.dailyCapHours} h/day cap)`],
    [`Trip hours · ${data.lookbackDays.hours} d`, hoursText(r.hours.week.trip)], ["Active Duty Hours · 30 d", hoursText(r.hours.month.active)],
    [`Completed trips · ${data.lookbackDays.trips} d`, String(r.completedTrips)], ["Actual star rating", rating(r)], ["Review count", String(r.reviewCount)],
    ["Priority score", `${r.score.display} / 100`], ["Last priority offer", r.lastOfferedAtMs ? refDateTime(new Date(r.lastOfferedAtMs)) : "Never"],
    ["Last heartbeat", r.lastBeatMs ? refDateTime(new Date(r.lastBeatMs)) : "Never (older app)"],
  ];
  return (
    <div className="grid gap-4">
      <dl className="ds-facts" data-cols={3}>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <p className="text-[12px] text-muted">Score: trips {r.score.tripPoints.toFixed(3)} + hours {r.score.hourPoints.toFixed(3)} + rating {r.score.ratingPoints.toFixed(3)} ({r.scoreRatings} review{r.scoreRatings === 1 ? "" : "s"} counted, adjusted {r.score.ratingAdjusted.toFixed(3)} — not the actual rating).</p>
      <h3 className="text-[14px] font-bold text-ink">Ratings</h3>
      {data.ratings.length === 0 ? <p className="text-[13px] text-muted">No ratings yet.</p> : (
        <DataTable label="Ratings" minWidth={820} hideTools hasActions>
          <thead><tr><th>TRIP ID</th><th>RATING</th><th>DATE · IST</th><th>FEEDBACK</th><th>SCORE</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>{data.ratings.map((x) => (
            <tr key={x.id}>
              <td><strong><BookingLink id={x.bookingId}>{x.tripCode || x.bookingId || x.id}</BookingLink></strong><small>{displayName(x.customerName)}</small></td>
              <td>{"★".repeat(x.stars)}<small>{x.stars} / 5</small></td>
              <td>{x.createdAtMs ? refDateTime(new Date(x.createdAtMs)) : "—"}</td>
              <td>{[x.reason, x.feedback, x.tags.join(", ")].filter(Boolean).join(" — ") || "—"}</td>
              <td>{x.excludedFromScore ? <><Badge tone="amber">Left out</Badge><small>{x.exclusion?.reason} · {displayName(x.exclusion?.byName)}</small></> : <Badge tone="green">Counted</Badge>}</td>
              <td className="ds-actions"><div>{canExclude && <Button size="sm" variant="ghost" onClick={() => setExclude(x)}>{x.excludedFromScore ? "Count again" : "Leave out of score"}</Button>}</div></td>
            </tr>
          ))}</tbody>
        </DataTable>
      )}
      {exclude && <ExclusionDialog review={exclude} onClose={() => setExclude(null)} onDone={() => { setExclude(null); load(); }} />}
    </div>
  );
}

function ExclusionDialog({ review, onClose, onDone }: { review: DriverReview; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const excluding = !review.excludedFromScore;
  const go = async () => {
    if (reason.trim().length < 5) return setError("Write the reason (at least 5 characters). It is kept with the review and in the audit log.");
    setBusy(true);
    try { await setReviewExclusion(review.id, excluding, reason.trim()); onDone(); } catch (e) { setError(msg(e, "The review was not changed.")); setBusy(false); }
  };
  return (
    <Modal title={excluding ? "Leave review out of the priority score" : "Count review in the priority score"} onClose={onClose} busy={busy}
      footer={<Button variant="primary" loading={busy} onClick={go}>{excluding ? "Leave out" : "Count again"}</Button>}>
      <div className="grid gap-3">
        {error && <Notice tone="error">{error}</Notice>}
        <p className="text-[13px]"><BookingCode id={review.tripCode || review.bookingId} /> · {review.stars}★. The driver's actual rating shown to the office does not change; only the priority score does.</p>
        <label className="ds-field"><span>Reason</span><input className={inputCls} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      </div>
    </Modal>
  );
}
