import { money as rupee } from "../../utils/displayFormat";
import { describeEvent, type BookingEvent } from "../../domain/publishing";
import { formatDateTime12, toDate } from "../../utils/time";

const at = (v: unknown) => toDate(v as never)?.getTime() ?? 0;

/** Booking Details → Activity: every recorded step, newest first. Approvals and publications say manual or automatic. */
export default function BookingHistory({ events }: { events: BookingEvent[] | null }) {
  if (events === null) return <p className="text-sm text-muted">Loading…</p>;
  if (events.length === 0) return <p className="text-[13px] text-muted">No earlier office activity is supplied for this record. New actions appear here.</p>;
  return (
    <ul className="ds-activity">
      {[...events].sort((x, y) => at(y.at) - at(x.at)).map((e) => {
        const row = describeEvent(e, rupee);
        const when = toDate(e.at as never);
        return (
          <li key={e.id}>
            <strong>{row.title}</strong>
            <span>{row.detail}</span>
            <small>{when ? formatDateTime12(when) : ""}</small>
          </li>
        );
      })}
    </ul>
  );
}
