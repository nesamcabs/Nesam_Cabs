import { BookingLink, DriverLink, VehicleLink } from "../peek/BookingLink";
import FuelText from "../FuelText";
import type { ReactNode } from "react";
import type { Booking, MarketplaceTrip } from "../../types";
import type { OfficeData } from "../../hooks/useOfficeData";
import {
  GROUP_TONE, agreedPayoutOf, bookingSourceLabel, displayTripType, fareOf, placeParts, refDate, refDateTime, refTime, remainingLabel, rupee,
  routeLabel, serviceFamilyOf, suggestedPayoutOf, tripTypeOf, type CustomerGroup,
} from "../../domain/officeStage";
import { bookingPickupDate, toDate } from "../../utils/time";
import { FUEL_NOT_SPECIFIED, differingVehicleFuel, requestedFuelOf } from "../../domain/fuel";
import { autoPublishNotice, samePayout } from "../../domain/publishing";
import { Badge, Button, Icon } from "../ui";
import { BookingSourceBadge } from "./BookingBadges";
import ReportingTime from "./ReportingTime";
import { displayName } from "../../utils/displayFormat";
import { bookingRef } from "../../utils/recordCode";
import { bookingPartnerCode } from "../../utils/partnerCode";

/** Reference booking table cells. Each returns the inner content of one <td>. */

export function DateCell({ b }: { b: Booking }) {
  const p = bookingPickupDate(b);
  return (
    <div className="ds-date-cell">
      <strong>{p ? refDate(p) : b.date}</strong>
      <span>{p ? refTime(p) : b.time}</span>
      <ReportingTime b={b} />
    </div>
  );
}

export function RouteCell({ b }: { b: Booking }) {
  const from = placeParts(b.pickup);
  const to = placeParts(b.drop);
  const areas = [from.area, to.area].filter(Boolean).join(" → ");
  const tour = (b.itinerary?.length ?? 0) > 2;
  return (
    <div className="ds-route-cell">
      <strong title={routeLabel(b)}>
        {tour ? routeLabel(b) : `${displayName(from.city) || displayName(b.pickup)} → ${displayName(to.city) || displayName(b.drop)}`}
      </strong>
      {tour && <small>{(b.itinerary?.length ?? 0) - 2} stop{(b.itinerary?.length ?? 0) - 2 === 1 ? "" : "s"} between pickup and drop</small>}
      {/* Secondary facts on one compact line; the rest is in Details and in search. */}
      <div className="ds-route-meta">
        <small title={bookingRef(b)} style={{ marginTop: 0 }}>
          <BookingLink id={b.id}>{b.bookingId || b.id}</BookingLink> <i>{bookingSourceLabel(b)}</i>{areas ? ` · ${areas}` : ""}
        </small>
        {/* Which customer website the booking came from (One Way Car Rentals / People Taxi). */}
        <BookingSourceBadge booking={b} size="sm" />
        <PriorityTag b={b} />
      </div>
      <AutoPublishHold b={b} />
    </div>
  );
}

/** Why Auto Publish left an approved booking in To publish ("Payout review required", …). */
export function AutoPublishHold({ b }: { b: Booking }) {
  const n = autoPublishNotice(b);
  return n ? <span className="ds-hold" data-tone={n.tone} title={n.detail}>{n.title}</span> : null;
}

/** The fuel the customer booked, as a small neutral label. */
/** A small picture for the fuel: a leaf for CNG (the clean fuel), a fuel pump for Diesel. */
function FuelIcon({ fuel }: { fuel: string }) {
  if (fuel === "CNG") return <svg className="ds-fuel__icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M20 4C11 4 5 8.5 5 14.5c0 1.4.4 2.6 1 3.5C7.2 19.2 8.6 20 10.5 20 16 20 20 14 20 4Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /><path d="M4 21c2-4 5-7 9-10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>;
  if (fuel === "Diesel") return <svg className="ds-fuel__icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M3 21h13M15 9h2.5a2 2 0 0 1 2 2v5.5a1.5 1.5 0 0 0 3 0V8l-3-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><path d="M7 8h5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>;
  return null;
}

export function FuelTag({ b }: { b: Booking }) {
  const fuel = requestedFuelOf(b);
  return (
    <span className="ds-fuel" data-fuel={fuel === FUEL_NOT_SPECIFIED ? undefined : fuel.toLowerCase()} data-unknown={fuel === FUEL_NOT_SPECIFIED ? "true" : undefined} title="Fuel the customer booked">
      <span className="ds-fuel__dot" aria-hidden="true"><FuelIcon fuel={fuel} /></span>
      <span className="ds-fuel__name">{fuel}</span>
    </span>
  );
}

/** Driver priority state of a booking that is (or was) dispatched to priority drivers; "Unassigned" when the cutoff passed. */
function PriorityTag({ b }: { b: Booking }) {
  const p = (b as Booking & { priorityDispatch?: { state?: string; groupSize?: number } }).priorityDispatch;
  if (!p?.state || !["first_stage", "open_to_all", "unassigned"].includes(p.state)) return null;
  const label = p.state === "first_stage" ? `Driver priority · first ${p.groupSize ?? ""}` : p.state === "open_to_all" ? "Driver priority · open to all" : "Unassigned";
  return <Badge tone={p.state === "unassigned" ? "red" : "amber"} className="mt-1">{label}</Badge>;
}

export function TripTypeCell({ b }: { b: Booking }) {
  return (
    <>
      <strong>{displayTripType(tripTypeOf(b))}</strong>
      <small>{serviceFamilyOf(b)}</small>
    </>
  );
}

export function VehicleCell({ b, data, showFuel = true }: { b: Booking; data: OfficeData; /** false where the fuel has a column of its own. */ showFuel?: boolean }) {
  const v = b.assignedVehicleId ? data.vehicleById.get(b.assignedVehicleId) : undefined;
  return (
    <>
      <strong>{b.vehicleCategory || b.vehicle}</strong>
      {showFuel && <div><FuelTag b={b} /></div>}
      {v?.model && <small>{v.model}</small>}
    </>
  );
}

export function CustomerCell({ b, group }: { b: Booking; group: CustomerGroup }) {
  const name = b.customer || b.customerName;
  return (
    <>
      <strong className="ds-cell-clip">{name || "Not supplied"}</strong>
      {/* The mobile number is in Details, and search still finds the booking by it. */}
      <div className="mt-1"><Badge tone={GROUP_TONE[group]}>{group}</Badge></div>
    </>
  );
}

export function FareCell({ b }: { b: Booking }) {
  return (
    <div className="ds-money-cell">
      <strong>{rupee(fareOf(b))}</strong>
      <small>Agreed estimate</small>
    </div>
  );
}

/** Partner payout: suggested before publishing, the live offer while published, then the agreed amount. */
export function PayoutCell({ b, market, stage }: { b: Booking; market?: MarketplaceTrip; stage: string }) {
  const agreed = agreedPayoutOf(b);
  if (agreed) {
    return (
      <div className="ds-money-cell">
        <strong>{rupee(agreed)}</strong>
        <small>Agreed payout</small>
      </div>
    );
  }
  if (stage === "Published" && market) {
    const offer = Number(market.offeredPayout) || 0;
    const bidding = market.mode === "bid_review" || Boolean(market.escalation?.enabled);
    const max = market.ceiling ?? (market.escalation?.ceilingPaise ? market.escalation.ceilingPaise / 100 : undefined);
    const tariff = suggestedPayoutOf(b);
    // When the office published a different amount from the tariff's, both are named.
    const differs = tariff !== null && offer > 0 && !samePayout(offer, tariff);
    return (
      <div className="ds-money-cell">
        <strong>{rupee(offer)}</strong>
        <small>{differs ? "Publish payout" : bidding ? "Bidding" : "Fixed payout"}</small>
        {differs && <small>Suggested payout {rupee(tariff)}</small>}
        {bidding && <small>{differs ? "Bidding" : ""}{differs && max ? " · " : ""}{max ? `Max ${rupee(max)}` : ""}</small>}
        {market.escalation?.enabled && <small className="text-warn">+ 5% hourly</small>}
      </div>
    );
  }
  const s = suggestedPayoutOf(b);
  return (
    <div className="ds-money-cell">
      <strong>{rupee(s)}</strong>
      <small>{s === null ? "Set at publication" : "Suggested payout"}</small>
    </div>
  );
}

function partnerOf(b: Booking, data: OfficeData) {
  if (b.assignedVendorId) {
    const v = data.vendorById.get(b.assignedVendorId);
    return { name: b.assignedVendorName || v?.companyName || v?.name || "Nesam Partner", role: "Nesam Partner", id: b.assignedVendorId, phone: v?.phone || "" };
  }
  if (b.assignedDriverId) {
    const d = data.driverById.get(b.assignedDriverId);
    if (d && !d.vendorId) return { name: b.assignedDriverName || d.name, role: "Nesam Driver", id: d.id, phone: b.driverPhone || d.phone || "" };
  }
  return null;
}

export function AcceptedByCell({ b, data }: { b: Booking; data: OfficeData }) {
  const p = partnerOf(b, data);
  if (!p) return <><strong>Not accepted</strong><small>Partner allocation pending</small></>;
  const at = toDate((b as { acceptedAt?: never }).acceptedAt) ?? toDate((b as { assignedVendorAt?: never }).assignedVendorAt);
  return (
    <>
      <strong>{p.role === "Nesam Driver" ? <DriverLink id={p.id}>{displayName(p.name)}</DriverLink> : displayName(p.name)}</strong>
      <div className="my-1"><Badge tone="blue">{p.role}</Badge></div>
      <small>{p.phone || "Not provided"}</small>
      <small>{at ? refDateTime(at) : "Acceptance time not recorded"}</small>
    </>
  );
}

export function AssignmentCell({ b, data, deadlineHours, now }: { b: Booking; data: OfficeData; deadlineHours: number; now: Date }) {
  if (b.assignedDriverId) {
    const v = b.assignedVehicleId ? data.vehicleById.get(b.assignedVehicleId) : undefined;
    return (
      <>
        <Badge tone="green">Assigned</Badge>
        <small><DriverLink id={b.assignedDriverId}>{displayName(b.assignedDriverName) || displayName(b.driver)}</DriverLink></small>
        <small><VehicleLink id={b.assignedVehicleId || b.assignedVehicleNumber}>{b.assignedVehicleNumber || v?.vehicleNumber || ""}</VehicleLink></small>
      </>
    );
  }
  const p = bookingPickupDate(b);
  const deadline = p ? new Date(p.getTime() - deadlineHours * 3600000) : null;
  const overdue = deadline ? deadline.getTime() < now.getTime() : false;
  return (
    <>
      <Badge tone={overdue ? "red" : "amber"}>{overdue ? "Deadline missed" : "Assignment pending"}</Badge>
      {deadline && <small>{refDate(deadline)} · {refTime(deadline)}</small>}
      {deadline && <small>{remainingLabel(deadline, now)}</small>}
    </>
  );
}

const tel = (n: string) => `tel:${n.replace(/[^\d+]/g, "")}`;
const wa = (n: string) => `https://wa.me/${(n.replace(/\D/g, "").length === 10 ? "91" : "") + n.replace(/\D/g, "")}`;

/** "Details" expansion under a booking row: partner & acceptance · driver / cab · customer / passenger. */
export function BookingExpand({ b, data, onOpen }: { b: Booking; data: OfficeData; onOpen: () => void }) {
  const p = partnerOf(b, data);
  const d = b.assignedDriverId ? data.driverById.get(b.assignedDriverId) : undefined;
  const v = b.assignedVehicleId ? data.vehicleById.get(b.assignedVehicleId) : undefined;
  const at = toDate((b as { acceptedAt?: never }).acceptedAt) ?? toDate((b as { assignedVendorAt?: never }).assignedVendorAt);
  const otherFuel = differingVehicleFuel(b, v);
  const phone = b.phone || b.customerPhone || "";
  const whats = b.customerWhatsapp?.e164 || phone;
  const pickup = bookingPickupDate(b);
  const row = (k: string, val: ReactNode) => (
    <>
      <dt>{k}</dt>
      <dd>{val}</dd>
    </>
  );
  return (
    <>
      <div className="ds-expand">
        <section>
          <h3>Partner &amp; acceptance</h3>
          <dl>
            {row("Partner", p?.name ?? "Not accepted")}
            {row("Role / ID", p ? `${p.role} · ${bookingPartnerCode(b, data.vendorById, data.driverById)}` : "Not allocated")}
            {row("Mobile", p?.phone || "Contact not available")}
            {row("Accepted", p ? (at ? refDateTime(at) : "Acceptance time not recorded") : "Not accepted")}
          </dl>
          {p?.phone ? (
            <a className="ds-btn ds-btn-secondary ds-btn-sm" href={tel(p.phone)}>Call partner</a>
          ) : (
            <Button size="sm" disabled>Call partner</Button>
          )}
        </section>
        <section>
          <h3>Driver / cab</h3>
          <dl>
            {row("Driver", b.assignedDriverName || b.driver ? <DriverLink id={b.assignedDriverId}>{b.assignedDriverName || b.driver}</DriverLink> : "Not assigned")}
            {row("Driving licence", d?.licenseNumber || d?.license || "Not assigned")}
            {row("Mobile", b.driverPhone || d?.phone || "Contact not available")}
            {row("Car", b.assignedVehicleNumber ? <><VehicleLink id={b.assignedVehicleId || b.assignedVehicleNumber}>{b.assignedVehicleNumber}</VehicleLink>{v?.model ? ` · ${v.model}` : ""}</> : "Not assigned")}
            {row("Requested fuel", <FuelText value={requestedFuelOf(b)} />)}
            {otherFuel ? row("Assigned vehicle fuel", <FuelText value={otherFuel} />) : null}
            {row("Assignment", <Badge tone={b.assignedDriverId ? "green" : "amber"}>{b.assignedDriverId ? "Assigned" : "Assignment pending"}</Badge>)}
          </dl>
        </section>
        <section>
          <h3>Customer / passenger</h3>
          <dl>
            {row("Customer", b.customer || b.customerName || "Not supplied")}
            {row("Mobile", phone || "Not supplied")}
            {row("WhatsApp", whats || "Not supplied")}
            {row("Passenger", "Same as customer")}
          </dl>
          <div className="flex flex-wrap gap-2">
            {phone ? <a className="ds-btn ds-btn-secondary ds-btn-sm" href={tel(phone)}><Icon name="phone" size={14} />Call customer</a> : <Button size="sm" icon="phone" disabled>Call customer</Button>}
            {whats ? <a className="ds-btn ds-btn-ghost ds-btn-sm" href={wa(whats)} target="_blank" rel="noreferrer"><Icon name="eye" size={14} />WhatsApp detail</a> : null}
          </div>
        </section>
      </div>
      <div className="ds-expand-foot">
        <span>Pickup {pickup ? refDateTime(pickup) : `${b.date} · ${b.time}`} · <BookingLink id={b.id}>{b.bookingId || b.id}</BookingLink> · Source: {bookingSourceLabel(b)}<ReportingTime b={b} /></span>
        <Button size="sm" variant="ghost" onClick={onOpen}>Open booking ↗</Button>
      </div>
    </>
  );
}
