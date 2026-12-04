import { useEffect, useState, type ReactNode } from "react";
import { DriverLink, PeekContext, VehicleLink, type PeekKind } from "./BookingLink";
import { DriverPeek, VehiclePeek } from "./PartnerPeek";
import { Phone, Section, useEscape } from "./peekParts";
import type { Booking } from "../../types";
import { useOfficeData } from "../../hooks/useOfficeData";
import { subscribeBookingById } from "../../services/bookingSubscription";
import { paymentOf, tripSubStatusOf } from "../../domain/bookingFlow";
import { fareOf, officeStatusLabel, refDateTime, rupee, serviceFamilyOf, tripTypeOf } from "../../domain/officeStage";
import { officeCancelReason } from "../../domain/cancellation";
import { serviceLabel } from "../../domain/serviceNames";
import { bookingPickupDate } from "../../utils/time";
import { displayName } from "../../utils/displayFormat";
import { copyText } from "../../utils/clipboard";
import { useAccess } from "../AccessContext";
import { BookingSourceBadge } from "../booking/BookingBadges";
import ContactReveal from "../booking/ContactReveal";
import ReportingTime from "../booking/ReportingTime";
import { FuelTag } from "../booking/OfficeCells";
import { Modal, PagePopups } from "../Feedback";
import { Badge, Button, Icon, toneForStatus } from "../ui";
import { shortCode } from "../../utils/recordCode";

/**
 * Click a Booking ID, driver or car number anywhere in the admin → its details open in a side panel, over
 * the page the admin is on (list, filters, scroll and any open popup stay as they are). A link inside the
 * panel opens the next record on top, and Back returns. The clickable words are in BookingLink.tsx.
 */
export function RecordPeekProvider({ can, onFull, children }: {
  /** May this sign-in open that page? */
  can: (page: string) => boolean;
  /** Opens the full page of a record; false when the admin has to stay where they are. */
  onFull: (page: string, id: string) => boolean;
  children: ReactNode;
}) {
  const [stack, setStack] = useState<{ kind: PeekKind; ref: string }[]>([]);
  const allowed: Record<PeekKind, boolean> = { booking: can("booking-detail"), driver: can("drivers") || can("vendor-drivers"), vehicle: can("vehicles") };
  const open = (kind: PeekKind, ref: string) => setStack((list) => {
    const last = list[list.length - 1];
    return last && last.kind === kind && last.ref === ref ? list : [...list, { kind, ref }];
  });
  const top = stack[stack.length - 1];
  const close = () => setStack([]);
  const back = stack.length > 1 ? () => setStack((list) => list.slice(0, -1)) : undefined;
  const full = (page: string, id: string) => { if (onFull(page, id)) close(); };
  const shared = top ? { refText: top.ref, onClose: close, onBack: back } : null;
  // A new panel for each step, so it starts clean.
  const panelKey = top ? `${stack.length}:${top.kind}:${top.ref}` : "";
  return (
    <PeekContext.Provider value={{ can: allowed, open }}>
      {children}
      {shared && allowed[top.kind] && (
        <PagePopups value="record-peek">
          {top.kind === "booking" ? <BookingPeek key={panelKey} {...shared} onFull={(id) => full("booking-detail", id)} />
            : top.kind === "driver" ? <DriverPeek key={panelKey} {...shared} can={can} onFull={full} />
            : <VehiclePeek key={panelKey} {...shared} onFull={full} />}
        </PagePopups>
      )}
    </PeekContext.Provider>
  );
}

function BookingPeek({ refText, onClose, onBack, onFull }: { refText: string; onClose: () => void; onBack?: () => void; onFull: (id: string) => void }) {
  const data = useOfficeData();
  const staff = useAccess().kind === "staff";
  const [booking, setBooking] = useState<Booking | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Some registers keep the Booking ID, others the record id: wait for the list, then use the record id.
  const listed = data.bookings?.find((b) => b.id === refText || b.bookingId === refText);
  const id = listed?.id ?? (data.bookings || data.error ? refText : null);

  useEffect(() => {
    if (!id) return;
    setBooking(undefined);
    setError(null);
    return subscribeBookingById(id, setBooking, setError);
  }, [id]);

  useEscape(onBack ?? onClose);

  const code = shortCode(booking?.bookingId || listed?.bookingId || refText);
  const copy = () => void copyText(code).then(setCopied);

  return (
    <Modal
      title={code}
      eyebrow="Booking"
      onClose={onClose}
      footer={booking || onBack ? (
        <>
          {onBack && <Button variant="ghost" icon="arrow-left" onClick={onBack}>Back</Button>}
          {booking && <Button icon="copy" onClick={copy}>{copied ? "Copied" : "Copy ID"}</Button>}
          {booking && <Button variant="primary" icon="arrow-up-right" onClick={() => onFull(booking.id)}>Full details</Button>}
        </>
      ) : undefined}
    >
      {error ? (
        <p className="ds-error" role="alert"><Icon name="circle-alert" />{error}</p>
      ) : booking === undefined ? (
        <p className="text-sm text-muted" role="status">Loading booking…</p>
      ) : booking === null ? (
        <p className="text-sm text-muted" role="status">The booking “{shortCode(refText)}” does not exist or was removed.</p>
      ) : (
        <PeekBody booking={booking} data={data} staff={staff} />
      )}
    </Modal>
  );
}

function PeekBody({ booking: b, data, staff }: { booking: Booking; data: ReturnType<typeof useOfficeData>; staff: boolean }) {
  const market = data.marketById.get(b.id);
  const driver = b.assignedDriverId ? data.driverById.get(b.assignedDriverId) : undefined;
  const vendor = b.assignedVendorId ? data.vendorById.get(b.assignedVendorId) : undefined;
  const vehicle = b.assignedVehicleId ? data.vehicleById.get(b.assignedVehicleId) : undefined;
  const pickup = bookingPickupDate(b);
  const pay = paymentOf(b);
  const sub = tripSubStatusOf(b);
  const status = officeStatusLabel(b, market);
  const phone = b.phone || b.customerPhone || "";
  const driverName = b.assignedDriverName || b.driver || driver?.name || "";
  const driverPhone = b.driverPhone || driver?.phone || "";
  const vendorName = b.assignedVendorName || vendor?.companyName || vendor?.name || "";
  const car = b.assignedVehicleNumber || vehicle?.vehicleNumber || "";
  const stops = b.itinerary && b.itinerary.length > 2 ? b.itinerary.slice(1, -1) : [];
  const cancelled = b.status === "Cancelled" || b.status === "Rejected";

  return (
    <div className="rpk">
      <div className="rpk-tags">
        <Badge tone={toneForStatus(b.status)}>{status}</Badge>
        {sub !== "Not Started" && !cancelled && b.status !== "Completed" && <Badge tone="blue">{sub}</Badge>}
        <BookingSourceBadge booking={b} size="sm" />
      </div>

      <div className="rpk-route">
        <p><i aria-hidden="true" />{displayName(b.pickup) || "Pickup not set"}</p>
        {stops.map((s, i) => <p key={i} data-stop="true"><i aria-hidden="true" />{displayName(s.name)}</p>)}
        <p data-end="true"><i aria-hidden="true" />{displayName(b.drop) || "Drop not set"}</p>
      </div>

      {cancelled && <p className="ds-error rpk-reason"><Icon name="circle-alert" />{officeCancelReason(b) || `Booking ${b.status.toLowerCase()}`}</p>}

      <Section title="Trip" rows={[
        ["Pickup", <span key="p">{pickup ? refDateTime(pickup) : `${b.date} · ${b.time}`}<ReportingTime b={b} /></span>],
        ["Service", `${serviceFamilyOf(b)} · ${serviceLabel(tripTypeOf(b))}`],
        ["Vehicle", <span key="v">{b.vehicleCategory || b.vehicle || "—"} <FuelTag b={b} /></span>],
      ]} />

      <Section title="Money" rows={[
        ["Fare", rupee(fareOf(b))],
        ["Payment", pay.status],
        ["Paid", rupee(pay.totalPaid)],
        ["Balance", rupee(pay.balanceDue)],
      ]} />

      <Section title="Customer" rows={[
        ["Name", displayName(b.customer || b.customerName)],
        ["Mobile", staff ? null : phone ? <Phone key="c" number={phone} /> : "Not supplied"],
      ].filter((r) => r[1] !== null) as [string, ReactNode][]}>
        {staff && <ContactReveal booking={b} />}
      </Section>

      <Section title="Driver & vehicle" rows={b.assignedDriverId || driverName || vendorName ? [
        ["Driver", driverName ? <DriverLink key="dl" id={b.assignedDriverId}>{displayName(driverName)}</DriverLink> : "Not assigned"],
        ["Mobile", driverPhone ? <Phone key="d" number={driverPhone} /> : "—"],
        ["Car number", car ? <span key="cn"><VehicleLink id={b.assignedVehicleId || car}>{car}</VehicleLink>{vehicle?.model ? ` · ${vehicle.model}` : ""}</span> : "Not assigned"],
        ["Nesam Partner", displayName(vendorName) || "—"],
      ] : [["Driver", "Not assigned yet"]]} />
    </div>
  );
}
