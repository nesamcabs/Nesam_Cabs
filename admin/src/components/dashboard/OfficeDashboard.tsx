import { Fragment, useMemo, useState } from "react";
import type { Booking } from "../../types";
import { approveBooking } from "../../services/bookingOpsService";
import { ActionError } from "../../services/callables";
import { useOfficeData } from "../../hooks/useOfficeData";
import { useNow } from "../../hooks/useNow";
import { useOperationsSettings } from "../../hooks/useOperationsSettings";
import { ackReminders, bookingAlerts } from "../../domain/officeAlerts";
import { agreedPayoutOf, bookingTabOf, customerGroups } from "../../domain/officeStage";
import { nextDeadlineMs } from "../../domain/bookingRules";
import { latestFollowups } from "../../services/officeOpsService";
import { Toast, useToast } from "../Feedback";
import { Button, DataTable, EmptyState, Icon, PageHeader } from "../ui";
import { Section } from "../ui/ListKit";
import { AcceptedByCell, AssignmentCell, BookingExpand, BookingIdCell, CustomerCell, DateCell, FareCell, PayoutCell, RouteCell, SourceCell, TripTypeCell, VehicleCell } from "../booking/OfficeCells";
import { AssignOnBehalfDrawer } from "../booking/DutyDrawers";
import { AckRemindersDialog, AlertsDialog, AlertsTable, useOfficeFollowups } from "../shell/AlertDialogs";
import { bookingPickupDate } from "../../utils/time";
import { useAccess, useCanDo, useDuty } from "../AccessContext";
import { canAccessPage } from "../../config/permissions";
import { approvalOutcome } from "../../domain/publishing";

/**
 * The Master Admin dashboard: urgent assignment issues, driver acknowledgements, the booking queues, new bookings to approve and the assignment priority list.
 */
export default function OfficeDashboard({ onNavigate, onSelectBooking }: {
  onNavigate: (page: string, tab?: string) => void;
  onSelectBooking: (id: string) => void;
  onQuickFare?: () => void;
}) {
  const data = useOfficeData();
  const now = useNow(30000);
  const ops = useOperationsSettings();
  const { own, followups } = useOfficeFollowups();
  const { toast, show } = useToast(8000);
  const [sheet, setSheet] = useState<"alerts" | "ack" | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [assign, setAssign] = useState<Booking | null>(null);
  const [approving, setApproving] = useState<string | null>(null);
  const all = data.bookings ?? [];
  // Until the bookings arrive, counts read "…" (or "—" after a load error) and lists say so, never a fake 0 or "none".
  const loadingBookings = data.bookings === null;
  const pendingText = data.error ? "—" : "…";
  const listNotice = !loadingBookings ? null : data.error ? "Bookings could not be loaded." : "Loading bookings…";
  const listHint = data.error ? "Check your connection, then reopen the Dashboard." : "Live bookings appear here as soon as they load.";
  // The same dashboard serves every booking / dispatch desk; actions show only when this admin holds them.
  const access = useAccess();
  const canOpen = (page: string) => canAccessPage(access, page);
  const approveDuty = useDuty("approve");
  const approveModule = useCanDo("Bookings", "approve");
  const canApprove = approveDuty && approveModule;
  const canAssign = useDuty("assign");

  const alerts = useMemo(() => bookingAlerts(all, data.marketById, now, ops.warningHours), [all, data.marketById, now, ops.warningHours]);
  const urgent = alerts.filter((a) => a.urgent && !own.has(a.b.id));
  const acks = useMemo(() => ackReminders(all, latestFollowups(followups, "driver_ack"), now), [all, followups, now]);
  const groups = useMemo(() => customerGroups(all), [all]);
  // The same tab rule as Bookings (Needs attention included), so the cards and the Bookings tab counts agree.
  const ctx = { rules: ops.rules, nowMs: now.getTime() };
  const stage = (b: Booking) => bookingTabOf(b, data.marketById.get(b.id), ctx);
  const byPickup = (a: Booking, z: Booking) => (bookingPickupDate(a)?.getTime() ?? 0) - (bookingPickupDate(z)?.getTime() ?? 0);
  const byDeadline = (a: Booking, z: Booking) => nextDeadlineMs(a, ops.rules) - nextDeadlineMs(z, ops.rules);
  const newBookings = all.filter((b) => stage(b) === "New bookings").sort(byDeadline);
  const toPublish = all.filter((b) => stage(b) === "To publish");
  const published = all.filter((b) => stage(b) === "Published");
  const pendingAssign = all.filter((b) => stage(b) === "Accepted" && !b.assignedDriverId);
  const attention = all.filter((b) => stage(b) === "Needs attention");
  const onTrip = all.filter((b) => stage(b) === "Ongoing");
  const late = (b: Booking) => {
    const p = bookingPickupDate(b);
    return p ? p.getTime() - ops.warningHours * 3600000 < now.getTime() : false;
  };
  const priority = [...pendingAssign].sort((a, z) => Number(late(z)) - Number(late(a)) || byDeadline(a, z) || byPickup(a, z));

  const approve = async (b: Booking) => {
    setApproving(b.id);
    try {
      show(approvalOutcome(await approveBooking(b.id, "")).text);
    } catch (e) {
      show(e instanceof ActionError ? e.message : "The booking was not approved.", "error");
    } finally {
      setApproving(null);
    }
  };

  const queues: { label: string; count: number; icon: Parameters<typeof Icon>[0]["name"]; go: () => void }[] = [
    { label: "New bookings", count: newBookings.length, icon: "calendar-check-2", go: () => onNavigate("bookings", "New bookings") },
    { label: "To publish", count: toPublish.length, icon: "send", go: () => onNavigate("bookings", "To publish") },
    { label: "Published", count: published.length, icon: "radio-tower", go: () => onNavigate("bookings", "Published") },
    { label: "Assignment pending", count: pendingAssign.length, icon: "user-round", go: () => onNavigate("trips", "Unassigned") },
    { label: "Needs attention", count: attention.length, icon: "triangle-alert", go: () => onNavigate("bookings", "Needs attention") },
    { label: "On trip", count: onTrip.length, icon: "route", go: () => onNavigate("trips", "On trip") },
  ];
  const gstMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(now);

  const details = (b: Booking) => (
    <Button size="sm" variant="ghost" icon={expanded === b.id ? "chevron-up" : "chevron-down"} aria-expanded={expanded === b.id} onClick={() => setExpanded(expanded === b.id ? null : b.id)}>Details</Button>
  );

  return (
    <>
      <Toast toast={toast} />

      {/* Driver acknowledgement reminders */}
      {acks.length > 0 && (
        <div className="ds-ack-strip" role="status">
          <Icon name="bell-ring" />
          <strong>{acks.length} driver acknowledgement{acks.length === 1 ? "" : "s"} pending</strong>
          <span>{acks.filter((a) => a.needsFollowUp).length} need follow-up</span>
          <Button variant="ghost" size="sm" icon="arrow-right" onClick={() => setSheet("ack")}>Review reminders</Button>
        </div>
      )}

      <PageHeader title="Dashboard" />

      <div className="ds-queue-grid">
        {queues.map((q) => (
          <button key={q.label} type="button" className="ds-queue" onClick={q.go}>
            <span><Icon name={q.icon} />{q.label}</span>
            <strong>{loadingBookings ? pendingText : q.count}</strong>
            <Icon name="arrow-up-right" />
          </button>
        ))}
      </div>

      <Section title="New bookings" actions={<Button variant="ghost" icon="arrow-right" onClick={() => onNavigate("bookings", "New bookings")}>View all</Button>} flush>
        {newBookings.length === 0 ? <EmptyState title={listNotice ?? "No new bookings"} hint={listNotice ? listHint : "New bookings appear here for office review."} /> : (
          <DataTable label="New bookings" minWidth={1300} fixed hasActions>
            <colgroup><col style={{ width: 104 }} /><col style={{ width: 104 }} /><col style={{ width: 110 }} /><col style={{ width: 190 }} /><col style={{ width: 100 }} /><col style={{ width: 96 }} /><col style={{ width: 150 }} /><col style={{ width: 126 }} /><col style={{ width: 220 }} /></colgroup>
            <thead><tr><th>BOOKING ID</th><th>SOURCE</th><th>PICKUP</th><th>ROUTE</th><th>TRIP TYPE</th><th>VEHICLE</th><th>CUSTOMER</th><th className="ds-num">CUSTOMER FARE</th><th className="ds-actions">ACTIONS</th></tr></thead>
            <tbody>
              {newBookings.slice(0, 5).map((b) => (
                <Fragment key={b.id}>
                  <tr className="ds-row-stripe" data-tone={groups.get(b.id) === "New" ? "green" : "amber"}>
                    <td><BookingIdCell b={b} /></td><td><SourceCell b={b} /></td><td><DateCell b={b} /></td><td><RouteCell b={b} split /></td><td><TripTypeCell b={b} /></td><td><VehicleCell b={b} data={data} /></td>
                    <td><CustomerCell b={b} group={groups.get(b.id) ?? "Unclassified"} /></td><td><FareCell b={b} /></td>
                    <td className="ds-actions"><div>{details(b)}<Button size="sm" onClick={() => onSelectBooking(b.id)}>Open ↗</Button>{canApprove && <Button size="sm" variant="primary" loading={approving === b.id} onClick={() => approve(b)}>Approve</Button>}</div></td>
                  </tr>
                  {expanded === b.id && <tr className="ds-expand-row"><td colSpan={9}><BookingExpand b={b} data={data} onOpen={() => onSelectBooking(b.id)} /></td></tr>}
                </Fragment>
              ))}
            </tbody>
          </DataTable>
        )}
      </Section>

      <Section title="Assignment priority" actions={<Button icon="alarm-clock" onClick={() => setSheet("alerts")}>Open reminders</Button>} flush>
        {priority.length === 0 ? <EmptyState title={listNotice ?? "No assignment pending"} hint={listNotice ? listHint : "Accepted duties waiting for a driver and cab appear here."} /> : (
          <DataTable label="Assignment priority" minWidth={1420} fixed hasActions>
            <colgroup><col style={{ width: 104 }} /><col style={{ width: 104 }} /><col style={{ width: 110 }} /><col style={{ width: 200 }} /><col style={{ width: 100 }} /><col style={{ width: 96 }} /><col style={{ width: 126 }} /><col style={{ width: 180 }} /><col style={{ width: 170 }} /><col style={{ width: 200 }} /></colgroup>
            <thead><tr><th>BOOKING ID</th><th>SOURCE</th><th>PICKUP</th><th>ROUTE</th><th>TRIP TYPE</th><th>VEHICLE</th><th className="ds-num">PAYOUT</th><th>ACCEPTED BY</th><th>ASSIGNMENT</th><th className="ds-actions">ACTIONS</th></tr></thead>
            <tbody>
              {priority.slice(0, 8).map((b) => (
                <Fragment key={b.id}>
                  <tr className="ds-row-stripe" data-tone={late(b) ? "red" : "blue"}>
                    <td><BookingIdCell b={b} /></td><td><SourceCell b={b} /></td><td><DateCell b={b} /></td><td><RouteCell b={b} split /></td><td><TripTypeCell b={b} /></td><td><VehicleCell b={b} data={data} /></td>
                    <td><PayoutCell b={b} stage="Accepted" /></td><td><AcceptedByCell b={b} data={data} /></td>
                    <td><AssignmentCell b={b} data={data} deadlineHours={ops.warningHours} now={now} /></td>
                    <td className="ds-actions"><div>{details(b)}<Button size="sm" onClick={() => onSelectBooking(b.id)}>Open ↗</Button>{canAssign && <Button size="sm" variant="primary" onClick={() => setAssign(b)}>Assign</Button>}</div></td>
                  </tr>
                  {expanded === b.id && <tr className="ds-expand-row"><td colSpan={10}><BookingExpand b={b} data={data} onOpen={() => onSelectBooking(b.id)} /></td></tr>}
                </Fragment>
              ))}
            </tbody>
          </DataTable>
        )}
      </Section>

      <div className="ds-chip-row">
        {canOpen("pricing") && <Button icon="sliders-horizontal" onClick={() => onNavigate("pricing")}>Fare Settings</Button>}
        {canOpen("security") && <Button icon="history" onClick={() => onNavigate("security")}>Security &amp; Audit</Button>}
        {canOpen("full-final") && <Button icon="copy" onClick={() => onNavigate("full-final")}>F&amp;F records</Button>}
      </div>

      {canOpen("reports") && (
        <div className="ds-panel ds-gst-strip">
          <Icon name="files" />
          <strong>GST · {gstMonth}</strong>
          <span>Review invoices, liability &amp; payment records</span>
          <Button icon="arrow-up-right" onClick={() => onNavigate("reports", "GST Reports")}>Review report</Button>
        </div>
      )}

      {sheet === "alerts" && <AlertsDialog onClose={() => setSheet(null)} onOpenBooking={onSelectBooking} />}
      {sheet === "ack" && <AckRemindersDialog onClose={() => setSheet(null)} onOpenBooking={onSelectBooking} />}
      {assign && <AssignOnBehalfDrawer booking={assign} data={data} agreedPayout={agreedPayoutOf(assign) || null} onClose={() => setAssign(null)} onDone={(t) => { setAssign(null); show(t); }} />}
      {data.bookings === null && <span className="sr-only" role="status">Loading bookings…</span>}
    </>
  );
}
