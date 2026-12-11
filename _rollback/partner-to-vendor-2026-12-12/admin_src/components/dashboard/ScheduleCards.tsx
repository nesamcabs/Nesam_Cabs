import { CarFront, CircleAlert, RotateCw } from "lucide-react";
import type { TripRow } from "../../domain/commandDesk";
import { useOfficeData } from "../../hooks/useOfficeData";
import { useOperationsSettings } from "../../hooks/useOperationsSettings";
import { addDaysISO, isoDateIST } from "../../utils/time";
import { Button } from "../ui";
import DashTable, { DashCard, DashEmpty } from "./DashTable";

interface ScheduleCardsProps {
  /** Open trips picking up today / tomorrow on the India calendar, soonest first (commandDesk.scheduleSplit). */
  today: TripRow[];
  tomorrow: TripRow[];
  /** The Dashboard's clock (ticks every 30 s), so the days roll over at midnight IST. */
  now: Date;
  /** Bookings not delivered yet. */
  loading: boolean;
  /** The bookings could not be read (nothing to show). */
  error: string | null;
  onRetry?: () => void;
  onManage: (bookingId: string) => void;
}

const DAY_FORMAT = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "2-digit", month: "short", year: "numeric" });
/** "Mon, 23 Nov 2026" for a YYYY-MM-DD India calendar date. */
function dayLabel(iso: string): string {
  const parts = DAY_FORMAT.formatToParts(new Date(Date.parse(`${iso}T12:00:00+05:30`)));
  const part = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")} ${part("year")}`;
}
const tripCount = (n: number) => `${n} ${n === 1 ? "trip" : "trips"}`;

/** Today's and Tomorrow's pickups, one under the other, in the same table as Bookings. */
export default function ScheduleCards({ today, tomorrow, now, loading, error, onRetry, onManage }: ScheduleCardsProps) {
  const todayIso = isoDateIST(now);
  const tomorrowIso = addDaysISO(todayIso, 1);
  return (
    <section aria-label="Today's and tomorrow's schedule" className="space-y-5">
      <ScheduleCard id="schedule-today" title="Today's schedule" date={dayLabel(todayIso)} rows={today} now={now} loading={loading} error={error} onRetry={onRetry} onManage={onManage}
        empty="No pickups scheduled for today." />
      <ScheduleCard id="schedule-tomorrow" title="Tomorrow's schedule" date={dayLabel(tomorrowIso)} rows={tomorrow} now={now} loading={loading} error={error} onRetry={onRetry} onManage={onManage}
        empty="No pickups scheduled for tomorrow." />
    </section>
  );
}

function ScheduleCard({ id, title, date, rows, now, loading, error, onRetry, onManage, empty }: {
  id: string;
  title: string;
  date: string;
  rows: TripRow[];
  now: Date;
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  onManage: (bookingId: string) => void;
  empty: string;
}) {
  const data = useOfficeData();
  const ops = useOperationsSettings();
  // The calendar leaf is cut from the same date text the head shows: "Fri, 04 Dec 2026".
  const [, day, month] = date.split(" ");
  const count = error ? "—" : loading ? "…" : String(rows.length);
  const unit = rows.length === 1 && !error && !loading ? "trip" : "trips";
  const countText = error ? "Trip count unavailable" : loading ? "Loading trips" : tripCount(rows.length);
  return (
    <DashCard id={id} leaf={{ top: month, big: day }} title={title} sub={date} busy={loading}
      side={<div className="dcl-num" title={countText}><b>{count}</b><span>{unit}</span></div>}>
      {error ? (
        <div role="alert" className="min-h-[108px] flex flex-col items-center justify-center gap-2 p-5 text-center">
          <CircleAlert className="w-5 h-5 text-amber-600" strokeWidth={1.85} aria-hidden="true" />
          <p className="text-xs font-bold text-slate-800">The schedule could not be loaded.</p>
          <p className="text-[11px] text-slate-500 max-w-[320px] break-words">{error}</p>
          {onRetry && <Button size="sm" onClick={onRetry}><RotateCw className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />Retry</Button>}
        </div>
      ) : loading ? (
        <ul className="divide-y divide-slate-100" aria-label={`${title}: loading`}>
          {[0, 1, 2].map((i) => (
            <li key={i} className="px-4 sm:px-5 py-3.5 flex gap-3 animate-pulse" aria-hidden="true">
              <span className="w-12 h-8 rounded-md bg-slate-100" />
              <span className="flex-1 space-y-2"><span className="block h-3 w-2/5 rounded bg-slate-100" /><span className="block h-3 w-4/5 rounded bg-slate-100" /></span>
            </li>
          ))}
        </ul>
      ) : rows.length === 0 ? (
        <DashEmpty icon={<CarFront size={24} strokeWidth={1.85} />} title={empty} />
      ) : (
        <DashTable label={`${title}, ${tripCount(rows.length)}`} cols={["booking", "source", "date", "route", "vehicle", "fuel", "type", "assignment", "fare", "status"]} rows={rows} data={data} now={now} warningHours={ops.warningHours}
          actions={(b) => <Button size="sm" variant="primary" onClick={() => onManage(b.id)} aria-label={`Manage booking ${b.bookingId || b.id}`}>Manage</Button>} />
      )}
    </DashCard>
  );
}
