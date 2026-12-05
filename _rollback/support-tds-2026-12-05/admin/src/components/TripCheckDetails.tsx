// The booking, driver and Nesam partner behind one trip photo check, so the office can read them without leaving the page.
// A Staff ID sees the customer's number only through the same logged reveal as on Booking details.
import { useState, type ReactNode } from "react";
import type { Booking, Driver, Vehicle, Vendor } from "../types";
import { useAccess } from "./AccessContext";
import ContactReveal from "./booking/ContactReveal";
import { Icon } from "./ui";
import { tripSubStatusOf } from "../domain/bookingFlow";
import { displayLabel, displayName, money } from "../utils/displayFormat";
import { formatDateTime12, toDate } from "../utils/time";

type Rows = [string, ReactNode][];

function Column({ title, rows, children }: { title: string; rows: Rows; children?: ReactNode }) {
  return (
    <div className="grid content-start gap-1.5 rounded-xl border border-line p-3">
      <strong className="text-[13px] text-ink">{title}</strong>
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-2 gap-y-1 text-[12.5px]">
        {rows.filter(([, v]) => v !== "" && v !== null && v !== undefined).map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd className="min-w-0 break-words font-semibold text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {children}
    </div>
  );
}

const dial = (phone?: string) => (phone ? <a className="ds-link" href={`tel:${phone}`}>{phone}</a> : "");

export default function TripCheckDetails({ booking, driver, vehicle, partner }: {
  booking?: Booking; driver?: Driver; vehicle?: Vehicle; partner?: Vendor;
}) {
  const protectedContact = useAccess().kind === "staff";
  const [open, setOpen] = useState(false);
  const b = booking;
  const at = b?.pickupAt || b?.scheduledAt;
  const fare = b ? (typeof b.fare === "number" ? money(b.fare) : b.fare || "") : "";
  const customerPhone = !b ? "" : protectedContact ? b.phoneMasked || "Protected" : dial(b.phone || b.customerPhone);
  const bookingRows: Rows = !b ? [] : [
    ["Customer", displayName(b.customerName || b.customer)],
    ["Mobile", customerPhone],
    ["Service", displayLabel(b.service || b.serviceType || b.tripType)],
    ["Pickup", b.pickupAddress || b.pickup],
    ["Drop", b.dropAddress || b.drop],
    ["Pickup time", at ? formatDateTime12(toDate(at)) : [b.date, b.time].filter(Boolean).join(" ")],
    ["Cab", displayLabel(b.vehicleCategory || b.vehicle)],
    ["Fare", fare],
    ["Payment", displayLabel(b.paymentMethod || b.payment)],
    ["Status", [displayLabel(b.status), tripSubStatusOf(b)].filter(Boolean).join(" · ")],
  ];

  const licence = driver?.licenseNumber || driver?.license || "";
  const car = [vehicle?.vehicleNumber, displayName([vehicle?.make, vehicle?.model].filter(Boolean).join(" ")), displayLabel(vehicle?.fuelType)].filter(Boolean).join(" · ");
  const driverRows: Rows = !driver ? [] : [
    ["Name", displayName(driver.name)],
    ["Mobile", dial(driver.phone)],
    ["Type", driver.vendorId ? "Fleet Driver" : "Nesam Driver"],
    ["Account", displayLabel(driver.status)],
    ["Licence", licence && driver.licenseExpiry ? `${licence} · till ${driver.licenseExpiry}` : licence],
    ["Rating", driver.ratingCount ? `${Number(driver.rating ?? 0).toFixed(1)} (${driver.ratingCount})` : ""],
    ["Vehicle", car],
  ];

  const partnerRows: Rows = !partner ? [] : [
    ["Company", displayName(partner.companyName || partner.name)],
    ["Owner", displayName(partner.owner)],
    ["Mobile", dial(partner.phone)],
    ["City", displayName(partner.city)],
    ["Account", displayLabel(partner.status)],
  ];

  // Closed to begin with, so the photos stay in view.
  return (
    <div className="grid gap-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-line px-3 py-2 text-[13px] font-semibold text-ink cursor-pointer">
        Booking, driver &amp; partner details<Icon name={open ? "chevron-up" : "chevron-down"} size={15} />
      </button>
      {open && <div className="grid gap-3 md:grid-cols-3">
      <Column title="Booking" rows={bookingRows}>
        {!b && <p className="text-[12px] text-muted">Booking details are not loaded.</p>}
        {b && protectedContact && <ContactReveal booking={b} />}
      </Column>
      <Column title="Driver" rows={driverRows}>
        {!driver && <p className="text-[12px] text-muted">Driver record not found.</p>}
      </Column>
      <Column title="Nesam Partner" rows={partnerRows}>
        {!partner && <p className="text-[12px] text-muted">{driver?.vendorId ? "Partner record not found." : "No partner: this is a Nesam Driver’s own duty."}</p>}
      </Column>
      </div>}
    </div>
  );
}
