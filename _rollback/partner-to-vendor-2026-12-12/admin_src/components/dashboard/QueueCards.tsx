import { Button, Icon } from "../ui";
import type { TripRow } from "../../domain/commandDesk";
import { useOfficeData } from "../../hooks/useOfficeData";
import DashTable, { DashCard, DashEmpty } from "./DashTable";

/**
 * The two work queues, one under the other: New bookings to approve and Assignment priority.
 * Same table as Bookings; the buttons are the ones the Dashboard always had.
 */
export default function QueueCards({ newRows, assignRows, newCount, assignCount, listNotice, approvingId, now, warningHours, onApprove, onViewAll, onOpenQueue, onSelect }: {
  newRows: TripRow[];
  assignRows: TripRow[];
  /** Counts as shown ("…" while loading), not the length of the rows. */
  newCount: string | number;
  assignCount: string | number;
  listNotice: string | null;
  approvingId: string | null;
  now: Date;
  warningHours: number;
  onApprove: (bookingId: string) => void;
  onViewAll: () => void;
  onOpenQueue: () => void;
  onSelect: (bookingId: string) => void;
}) {
  const data = useOfficeData();
  return (
    <section aria-label="New bookings and assignment priority" className="space-y-5">
      <DashCard id="queue-new" leaf={{ top: "Waiting", big: String(newCount), count: true }} title="New bookings" sub="Review & approve"
        side={<button type="button" className="dcl-btn" onClick={onViewAll}>View all</button>}>
        {newRows.length === 0 ? (
          <DashEmpty status={Boolean(listNotice)} icon={<Icon name="inbox" size={24} />} title={listNotice ?? "No new bookings awaiting review"} sub={listNotice ? undefined : "New bookings appear here immediately for office review."} />
        ) : (
          <DashTable label="New bookings" cols={["booking", "source", "date", "route", "vehicle", "fuel", "type", "customer", "fare"]} rows={newRows.slice(0, 5)} data={data} now={now} warningHours={warningHours}
            actions={(b) => (
              <>
                <Button size="sm" variant="primary" loading={approvingId === b.id} onClick={() => onApprove(b.id)}>Approve duty</Button>
                <Button size="sm" onClick={() => onSelect(b.id)}>View</Button>
              </>
            )} />
        )}
      </DashCard>

      <DashCard id="queue-assign" leaf={{ top: "Waiting", big: String(assignCount), count: true }} title="Assignment priority" sub="Own cab / Nesam Partner"
        side={<button type="button" className="dcl-btn" onClick={onOpenQueue}>Open queue</button>}>
        {assignRows.length === 0 ? (
          <DashEmpty status={Boolean(listNotice)} icon={<Icon name="user-round-check" size={24} />} title={listNotice ?? "All accepted duties are allocated"} sub={listNotice ? undefined : "Duties needing cab & driver assignment appear here."} />
        ) : (
          <DashTable label="Assignment priority" cols={["booking", "source", "date", "route", "vehicle", "fuel", "type", "payout", "accepted", "assignment"]} rows={assignRows.slice(0, 5)} data={data} now={now} warningHours={warningHours}
            actions={(b) => <Button size="sm" variant="primary" onClick={() => onSelect(b.id)}>Assign driver / cab</Button>} />
        )}
      </DashCard>
    </section>
  );
}
