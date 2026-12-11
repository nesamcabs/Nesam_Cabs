import { Fragment, useMemo, useState } from "react";
import type { Booking } from "../types";
import { Toast, useToast } from "../components/Feedback";
import { Badge, Button, DataTable, EmptyState, PageHeader, TableSkeleton } from "../components/ui";
import { ListCaption, Pager, StageBar, usePaging } from "../components/ui/ListKit";
import MenuButton from "../components/ui/MenuButton";
import { AcceptedByCell, AssignmentCell, BookingExpand, BookingIdCell, DateCell, PayoutCell, RouteCell, SourceCell, TripTypeCell, VehicleCell } from "../components/booking/OfficeCells";
import { AssignOnBehalfDrawer } from "../components/booking/DutyDrawers";
import { AssignDriverModal } from "../components/booking/BookingActions";
import { AlertsDialog } from "../components/shell/AlertDialogs";
import { useOfficeData } from "../hooks/useOfficeData";
import { useNow } from "../hooks/useNow";
import { useOperationsSettings } from "../hooks/useOperationsSettings";
import { agreedPayoutOf, assignmentDeadline } from "../domain/officeStage";
import { bookingPickupDate, isoDateIST } from "../utils/time";
import LiveTrips from "./LiveTrips";
import { DateField } from "../components/DateTimePicker";
import type { IconName } from "../components/ui/Icon";
import "../styles/tripsLook.css";
import { bookingRef } from "../utils/recordCode";
import FindBox, { found, bookingWords } from "../components/ui/FindBox";

const TRIP_TABS = ["Unassigned", "Assigned", "On trip", "Completed", "Cancelled", "Deadline missed"] as const;
type TripTab = (typeof TRIP_TABS)[number];
/** Each status tile's picture; the empty list shows the same one. */
const TAB_ICONS: Record<TripTab, IconName> = {
  Assigned: "user-check", Unassigned: "user-round-x", "On trip": "car-front", Completed: "circle-check-big", Cancelled: "circle-x", "Deadline missed": "clock-alert",
};

/** Reference Trips: partner, driver and vehicle tracked independently, by assignment state. */
export default function Trips({ onOpenBooking, initialTab }: { onOpenBooking: (id: string) => void; initialTab?: string }) {
  const [tab, setTab] = useState<TripTab>((TRIP_TABS as readonly string[]).includes(initialTab ?? "") ? (initialTab as TripTab) : "Unassigned");
  const [date, setDate] = useState<"All" | "Today" | "Tomorrow" | "Date range">("All");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [find, setFind] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ kind: "assign" | "driver"; b: Booking } | { kind: "reminders" } | null>(null);
  const data = useOfficeData();
  const now = useNow(30000);
  const ops = useOperationsSettings();
  const { toast, show } = useToast(8000);
  const all = data.bookings ?? [];

  const tabOf = (b: Booking): TripTab | null => {
    if (b.status === "Completed") return "Completed";
    if (b.status === "Ongoing") return "On trip";
    // A cancelled booking is a trip only once a partner or driver had been given it.
    if (b.status === "Cancelled") return b.assignedVendorId || b.assignedDriverId ? "Cancelled" : null;
    if (!["Approved", "Confirmed", "Assigned"].includes(b.status)) return null;
    if (b.assignedDriverId) return "Assigned";
    if (!b.assignedVendorId) return null; // still with the office: Bookings → To publish / Published
    const d = assignmentDeadline(b, ops.warningHours);
    return d && d.getTime() < now.getTime() ? "Deadline missed" : "Unassigned";
  };

  const counts = useMemo(() => {
    const c = Object.fromEntries(TRIP_TABS.map((t) => [t, 0])) as Record<TripTab, number>;
    for (const b of all) {
      if (!found(find, ...bookingWords(b))) continue;
      const t = tabOf(b);
      if (t) c[t]++;
    }
    return c;
  }, [all, find, now, ops.warningHours]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const today = isoDateIST(now);
    const tomorrow = isoDateIST(new Date(now.getTime() + 86400000));
    const t = (b: Booking) => bookingPickupDate(b)?.getTime() ?? 0;
    return all
      .filter((b) => tabOf(b) === tab && found(find, ...bookingWords(b)))
      .filter((b) => {
        const p = bookingPickupDate(b);
        const day = p ? isoDateIST(p) : "";
        if (date === "Today") return day === today;
        if (date === "Tomorrow") return day === tomorrow;
        if (date === "Date range") return (!from || day >= from) && (!to || day <= to);
        return true;
      })
      .sort((a, b) => (tab === "Completed" || tab === "Cancelled" ? t(b) - t(a) : t(a) - t(b)));
  }, [all, tab, date, from, to, find, now, ops.warningHours]); // eslint-disable-line react-hooks/exhaustive-deps

  const paging = usePaging(rows, [tab, date, from, to, find]);
  const done = (text: string) => { setSheet(null); show(text); };

  const actions = (b: Booking) => (
    <div>
      <Button size="sm" variant="ghost" icon={expanded === b.id ? "chevron-up" : "chevron-down"} aria-expanded={expanded === b.id} onClick={() => setExpanded(expanded === b.id ? null : b.id)}>Details</Button>
      <Button size="sm" onClick={() => onOpenBooking(b.id)} title="Open full booking">Open ↗</Button>
      {(tab === "Unassigned" || tab === "Deadline missed") && <Button size="sm" variant="primary" onClick={() => setSheet({ kind: "assign", b })}>Assign</Button>}
      {tab === "Assigned" && b.assignedVendorId && <Button size="sm" onClick={() => setSheet({ kind: "assign", b })}>Manage</Button>}
      {tab === "Assigned" && <MenuButton iconOnly label={`More actions for ${bookingRef(b)}`} items={[{ label: "Change / remove driver", icon: "user-round-cog", onSelect: () => setSheet({ kind: "driver", b }) }]} />}
    </div>
  );

  return (
    <div className="ds-page-body trx">
      <Toast toast={toast} />
      <PageHeader title="Trips" />
      <StageBar className="trx-board" label="Trip status" tabs={TRIP_TABS.map((t) => ({ id: t, label: t, count: counts[t], icon: TAB_ICONS[t] }))} value={tab} onChange={(t) => { setTab(t); setExpanded(null); }} />
      <div className="ds-filterbar trx-bar">
        <FindBox value={find} onChange={setFind} placeholder="Booking ID, customer or driver" />
        <div className="trx-dates" role="group" aria-label="Pickup date">
          <span aria-hidden="true">Pickup date</span>
          {(["All", "Today", "Tomorrow", "Date range"] as const).map((x) => <button key={x} type="button" aria-pressed={date === x} onClick={() => setDate(x)}>{x}</button>)}
        </div>
        {date === "Date range" && (
          <div className="trx-range">
            <label className="ds-field"><span>From</span><DateField label="From" value={from} onChange={setFrom} /></label>
            <label className="ds-field"><span>To</span><DateField label="To" value={to} onChange={setTo} /></label>
          </div>
        )}
        <ListCaption count={rows.length} noun="trips" loading={data.bookings === null}>
          <Button variant="ghost" size="sm" icon="alarm-clock" onClick={() => setSheet({ kind: "reminders" })}>Assignment reminders</Button>
        </ListCaption>
      </div>
      {data.bookings === null ? <div className="ds-panel"><TableSkeleton rows={4} cols={6} /></div> : rows.length === 0 ? (
        <div className="ds-panel trx-empty">
          <EmptyState icon={TAB_ICONS[tab]} title={find ? "Nothing matches your search" : "No bookings in this view"} hint={find ? "If another tab above shows a count, the trip is there." : "Check your filters or return when a new booking arrives."} action={date !== "All" ? <Button size="sm" onClick={() => setDate("All")}>Clear filters</Button> : undefined} />
        </div>
      ) : (
        <DataTable label="Trips table; scroll horizontally for more columns" minWidth={1270} fixed hasActions>
          <colgroup><col style={{ width: 104 }} /><col style={{ width: 104 }} /><col style={{ width: 100 }} /><col style={{ width: 170 }} /><col style={{ width: 92 }} /><col style={{ width: 96 }} /><col style={{ width: 108 }} /><col style={{ width: 144 }} /><col style={{ width: 124 }} /><col style={{ width: 228 }} /></colgroup>
          <thead><tr><th>BOOKING ID</th><th>SOURCE</th><th>PICKUP</th><th>ROUTE</th><th>TRIP TYPE</th><th>VEHICLE</th><th className="ds-num">PAYOUT</th><th>ACCEPTED BY</th><th>ASSIGNMENT</th><th className="ds-actions">ACTIONS</th></tr></thead>
          <tbody>
            {paging.slice.map((b) => (
              <Fragment key={b.id}>
                <tr className="ds-row-stripe" data-tone={tab === "Deadline missed" ? "red" : tab === "Unassigned" ? "amber" : tab === "On trip" ? "blue" : tab === "Assigned" ? "green" : undefined}>
                  <td><BookingIdCell b={b} /></td><td><SourceCell b={b} /></td><td><DateCell b={b} /></td><td><RouteCell b={b} split /></td><td><TripTypeCell b={b} /></td><td><VehicleCell b={b} data={data} /></td>
                  <td><PayoutCell b={b} stage="Accepted" /></td><td><AcceptedByCell b={b} data={data} /></td>
                  <td>{tab === "On trip" ? <Badge tone="blue">On trip</Badge> : tab === "Completed" ? <Badge tone="green">Completed</Badge> : tab === "Cancelled" ? <Badge tone="red">Cancelled</Badge> : <AssignmentCell b={b} data={data} deadlineHours={ops.warningHours} now={now} />}</td>
                  <td className="ds-actions">{actions(b)}</td>
                </tr>
                {expanded === b.id && <tr className="ds-expand-row"><td colSpan={10}><BookingExpand b={b} data={data} onOpen={() => onOpenBooking(b.id)} /></td></tr>}
              </Fragment>
            ))}
          </tbody>
        </DataTable>
      )}
      {rows.length > 0 && <Pager paging={paging} tabTotal={counts[tab]} />}

      {tab === "On trip" && (
        <section className="mt-6">
          <h2 className="ds-step-title">Live trip monitor</h2>
          <LiveTrips onOpenBooking={onOpenBooking} />
        </section>
      )}

      {sheet?.kind === "assign" && <AssignOnBehalfDrawer booking={sheet.b} data={data} agreedPayout={agreedPayoutOf(sheet.b) || null} onClose={() => setSheet(null)} onDone={done} />}
      {sheet?.kind === "driver" && <AssignDriverModal booking={sheet.b} drivers={data.drivers} vehicles={data.vehicles} vendors={data.vendors} onClose={() => setSheet(null)} onDone={done} />}
      {sheet?.kind === "reminders" && <AlertsDialog onClose={() => setSheet(null)} onOpenBooking={onOpenBooking} />}
    </div>
  );
}
