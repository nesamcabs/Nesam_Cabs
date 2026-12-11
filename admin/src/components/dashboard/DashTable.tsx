import { Fragment, type ReactNode } from "react";
import type { OfficeData } from "../../hooks/useOfficeData";
import { DataTable } from "../ui";
import { StatusBadge } from "../booking/BookingBadges";
import { AcceptedByCell, AssignmentCell, BookingIdCell, DateCell, FareCell, FuelTag, PayoutCell, RouteCell, SourceCell, TripTypeCell, VehicleCell } from "../booking/OfficeCells";
import type { Booking } from "../../types";
import { displayName, money as rupee } from "../../utils/displayFormat";
import { fareOf, refDateTime } from "../../domain/officeStage";

/**
 * The table every Dashboard card uses. Same columns and cells as the Bookings table (Booking ID and Source
 * in their own plain columns), so a booking reads the same on both pages.
 */
export type DashCol = "booking" | "source" | "date" | "route" | "vehicle" | "fuel" | "type" | "customer" | "fare" | "payout" | "accepted" | "assignment" | "status" | "acceptedAt" | "amount";

const COL: Record<DashCol, { label: string; w: number }> = {
  booking: { label: "BOOKING ID", w: 104 },
  source: { label: "SOURCE", w: 104 },
  date: { label: "PICKUP", w: 100 },
  route: { label: "ROUTE", w: 170 },
  vehicle: { label: "VEHICLE", w: 96 },
  fuel: { label: "FUEL", w: 64 },
  type: { label: "TRIP TYPE", w: 96 },
  customer: { label: "CUSTOMER", w: 124 },
  fare: { label: "CUSTOMER FARE", w: 120 },
  payout: { label: "PAYOUT", w: 108 },
  accepted: { label: "ACCEPTED BY", w: 144 },
  assignment: { label: "ASSIGNMENT", w: 124 },
  status: { label: "STATUS", w: 112 },
  acceptedAt: { label: "ACCEPTED AT", w: 128 },
  amount: { label: "AMOUNT", w: 104 },
};
const ACTIONS_W = 170;

export default function DashTable({ label, cols, rows, data, now, warningHours, actions, tone, custom, labels, widths, hideTools }: {
  label: string;
  cols: DashCol[];
  rows: { b: Booking }[];
  data: OfficeData;
  now: Date;
  warningHours: number;
  /** The row's buttons (the ⋯ menu is not needed here: the page has one action per row). Left out: no Actions column. */
  actions?: (b: Booking) => ReactNode;
  /** A column's own cell, where the usual one does not fit (the customer's Payments list, say). */
  custom?: Partial<Record<DashCol, (b: Booking) => ReactNode>>;
  /** A column's own heading. */
  labels?: Partial<Record<DashCol, string>>;
  /** A column's own width in px, where the usual one is too wide for the place (a popup, say). */
  widths?: Partial<Record<DashCol, number>>;
  hideTools?: boolean;
  tone?: (b: Booking) => "green" | "amber" | "red" | "blue" | undefined;
}) {
  const w = (c: DashCol) => widths?.[c] ?? COL[c].w;
  const cell = (col: DashCol, r: { b: Booking }) => {
    const b = r.b;
    if (custom?.[col]) return custom[col]!(b);
    switch (col) {
      case "booking": return <BookingIdCell b={b} />;
      case "source": return <SourceCell b={b} />;
      case "date": return <DateCell b={b} />;
      case "route": return <RouteCell b={b} split />;
      case "vehicle": return <VehicleCell b={b} data={data} showFuel={false} />;
      case "fuel": return <FuelTag b={b} />;
      case "type": return <TripTypeCell b={b} />;
      case "customer": return <strong className="ds-cell-clip">{displayName(b.customer) || displayName(b.customerName) || "Not supplied"}</strong>;
      case "fare": return <FareCell b={b} />;
      case "payout": return <PayoutCell b={b} market={data.marketById.get(b.id)} stage="Accepted" />;
      case "accepted": return <AcceptedByCell b={b} data={data} />;
      case "assignment": return <AssignmentCell b={b} data={data} deadlineHours={warningHours} now={now} />;
      case "status": return <StatusBadge status={b.status} />;
      case "acceptedAt": return <>{refDateTime((b as Booking & { acceptedAt?: never }).acceptedAt) || "Not recorded"}</>;
      case "amount": return <strong>{rupee(fareOf(b))}</strong>;
    }
  };
  return (
    <div className="ds-bookings-table">
      <DataTable label={label} minWidth={cols.reduce((s, c) => s + w(c), 0) + (actions ? ACTIONS_W : 0)} fixed hasActions={Boolean(actions)} hideTools={hideTools}>
        <colgroup>
          {cols.map((c) => <col key={c} style={{ width: w(c) }} />)}
          {actions && <col style={{ width: ACTIONS_W }} />}
        </colgroup>
        <thead>
          <tr>
            {cols.map((c) => <th key={c} scope="col" className={c === "fare" || c === "payout" || c === "amount" ? "ds-num" : undefined}>{labels?.[c] ?? COL[c].label}</th>)}
            {actions && <th scope="col" className="ds-actions">ACTIONS</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Fragment key={r.b.id}>
              <tr className="ds-row-stripe" data-tone={tone?.(r.b)}>
                {cols.map((c) => <td key={c}>{cell(c, r)}</td>)}
                {actions && <td className="ds-actions" style={{ width: ACTIONS_W, minWidth: ACTIONS_W }}><div>{actions(r.b)}</div></td>}
              </tr>
            </Fragment>
          ))}
        </tbody>
      </DataTable>
    </div>
  );
}

/** One Dashboard card: the calendar-leaf head (unchanged) over a full-width body. */
export function DashCard({ id, leaf, title, sub, side, busy, children }: {
  id: string;
  /** The red leaf: a month over a day number, or "Waiting" over a count. */
  leaf: { top: string; big: string; count?: boolean };
  title: string;
  sub: string;
  /** The right-hand side of the head: a button, or the trip count. */
  side: ReactNode;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <article aria-labelledby={`${id}-title`} aria-busy={busy || undefined} className="dsh-card dsh-queue bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden flex flex-col min-w-0">
      <header className="dcl-head">
        <div className={`dcl-leaf${leaf.count ? " dcl-leaf--count" : ""}`} aria-hidden="true">
          <span>{leaf.top}</span>
          <b>{leaf.big}</b>
        </div>
        <div className="dcl-title">
          <h2 id={`${id}-title`}>{title}</h2>
          <p>{sub}</p>
        </div>
        {side}
      </header>
      <div className="flex-1">{children}</div>
    </article>
  );
}

/** The empty state a card shows when it has no rows. */
export function DashEmpty({ icon, title, sub, status }: { icon: ReactNode; title: string; sub?: string; status?: boolean }) {
  return (
    <div className="dcl-empty" role={status ? "status" : undefined}>
      <span className="dcl-empty__icon" aria-hidden="true">{icon}</span>
      <p className="dcl-empty__title">{title}</p>
      {sub && <p className="dcl-empty__sub">{sub}</p>}
    </div>
  );
}
