import { useState, type ReactNode } from "react";
import type { Booking, Driver, Vehicle } from "../../types";
import { useOfficeData } from "../../hooks/useOfficeData";
import { accountOf, approvalOf, type Raw } from "../../domain/partners";
import { isIsoDate, regKey, todayIso, mapVehicle, vehicleDocuments, type ComplianceState } from "../../services/vehicleService";
import { officeStatusLabel, refDate, refDateTime } from "../../domain/officeStage";
import { bookingPickupDate } from "../../utils/time";
import { displayName } from "../../utils/displayFormat";
import { copyText } from "../../utils/clipboard";
import { Modal } from "../Feedback";
import FuelText from "../FuelText";
import { Badge, Button, toneForStatus } from "../ui";
import type { BadgeTone } from "../ui/Badge";
import { BookingLink, DriverLink, VehicleLink } from "./BookingLink";
import { Phone, Section, useEscape } from "./peekParts";

/** Side panels for a driver and for a car. Read only: changes stay on the full profile. */

const OPEN = ["Approved", "Confirmed", "Assigned", "Ongoing"];
const approvalTone = (a: string): BadgeTone => (a === "Unapproved" ? "amber" : toneForStatus(a));
const day = (iso: string) => (isIsoDate(iso) ? refDate(new Date(`${iso}T00:00:00`)) : iso);

/** The duties still to be done, soonest first, and how many were completed. */
function Duties({ list }: { list: Booking[] }) {
  const data = useOfficeData();
  const open = list.filter((b) => OPEN.includes(b.status))
    .sort((a, b) => (bookingPickupDate(a)?.getTime() ?? 0) - (bookingPickupDate(b)?.getTime() ?? 0));
  const done = list.filter((b) => b.status === "Completed").length;
  return (
    <Section title="Duties" rows={[["Completed", String(done)], ["Open now", String(open.length)]]}>
      {open.length > 0 && (
        <ul className="rpk-list">
          {open.slice(0, 6).map((b) => {
            const when = bookingPickupDate(b);
            return (
              <li key={b.id}>
                <span><BookingLink id={b.id}>{b.bookingId || b.id}</BookingLink><small>{when ? refDateTime(when) : `${b.date} · ${b.time}`}</small></span>
                <Badge tone={toneForStatus(b.status)}>{officeStatusLabel(b, data.marketById.get(b.id))}</Badge>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function Shell({ eyebrow, title, copyLabel, onClose, onBack, onFull, children }: {
  eyebrow: string; title: string; copyLabel?: string; onClose: () => void; onBack?: () => void; onFull?: () => void; children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  useEscape(onBack ?? onClose);
  return (
    <Modal
      title={title}
      eyebrow={eyebrow}
      onClose={onClose}
      footer={onBack || onFull ? (
        <>
          {onBack && <Button variant="ghost" icon="arrow-left" onClick={onBack}>Back</Button>}
          {onFull && copyLabel && <Button icon="copy" onClick={() => void copyText(title).then(setCopied)}>{copied ? "Copied" : copyLabel}</Button>}
          {onFull && <Button variant="primary" icon="arrow-up-right" onClick={onFull}>Full profile</Button>}
        </>
      ) : undefined}
    >
      {children}
    </Modal>
  );
}

const Note = ({ text }: { text: string }) => <p className="text-sm text-muted" role="status">{text}</p>;

export function DriverPeek({ refText, onClose, onBack, can, onFull }: {
  refText: string; onClose: () => void; onBack?: () => void; can: (page: string) => boolean; onFull: (page: string, id: string) => void;
}) {
  const data = useOfficeData();
  const d = data.driverById.get(refText);
  const page = d?.vendorId ? "vendor-drivers" : "drivers";
  const mayOpen = !!d && can(page);
  const role = d ? (d.vendorId ? "Fleet Driver" : "Nesam Driver") : "Driver";
  return (
    <Shell eyebrow={role} title={mayOpen ? displayName(d.name) || "Driver" : "Driver"} onClose={onClose} onBack={onBack}
      onFull={mayOpen ? () => onFull(page, d.id) : undefined}>
      {!d ? <Note text={data.drivers.length ? "This driver record was not found." : "Loading driver…"} />
        : !mayOpen ? <Note text={`Your Staff ID does not include ${role} records.`} />
        : <DriverBody d={d} />}
    </Shell>
  );
}

function DriverBody({ d }: { d: Driver }) {
  const data = useOfficeData();
  const raw = d as unknown as Raw;
  const approval = approvalOf("driver", raw);
  const account = accountOf("driver", raw);
  const vendor = d.vendorId ? data.vendorById.get(d.vendorId) : undefined;
  const car = d.assignedVehicleId ? data.vehicleById.get(d.assignedVehicleId) : undefined;
  const plate = car?.vehicleNumber || car?.number || d.assignedVehicleNumber || d.vehicleNumber || "";
  const until = d.licenseExpiry || "";
  const expired = isIsoDate(until) && until <= todayIso();
  const ratings = Number(d.ratingCount) || 0;
  return (
    <div className="rpk">
      <div className="rpk-tags">
        <Badge tone={approvalTone(approval)}>{approval}</Badge>
        <Badge tone={toneForStatus(account)}>{account}</Badge>
        {d.presenceStatus && <Badge tone={d.presenceStatus === "Online" ? "green" : "neutral"}>{d.presenceStatus}</Badge>}
      </div>
      <Section title="Driver" rows={[
        ["Mobile", d.phone ? <Phone key="m" number={d.phone} /> : "Not provided"],
        ["Licence", d.licenseNumber || d.license],
        ["Valid until", until ? <span key="u">{day(until)} {expired && <Badge tone="red">Expired</Badge>}</span> : ""],
        ["Rating", ratings && d.rating ? `${Number(d.rating).toFixed(1)}★ · ${ratings} rating${ratings === 1 ? "" : "s"}` : "No ratings yet"],
        ...(d.vendorId ? [["Nesam Partner", displayName(vendor?.companyName || vendor?.name)] as const] : []),
      ]} />
      <Section title="Car" rows={[
        ["Car number", plate ? <VehicleLink key="p" id={car?.id || plate}>{plate}</VehicleLink> : "Not linked"],
        ...(car ? [["Model", [car.make, car.model].filter(Boolean).join(" ")] as const, ["Category", car.category] as const] : []),
        ...(!car && plate ? [["Record", "No vehicle record linked to this driver"] as const] : []),
      ]} />
      <Duties list={(data.bookings ?? []).filter((b) => b.assignedDriverId === d.id)} />
    </div>
  );
}

const DOC_TONE: Record<ComplianceState, BadgeTone> = { Valid: "green", Expiring: "amber", Expired: "red", Missing: "red" };

export function VehiclePeek({ refText, onClose, onBack, onFull }: {
  refText: string; onClose: () => void; onBack?: () => void; onFull: (page: string, id: string) => void;
}) {
  const data = useOfficeData();
  // Some registers keep only the registration number.
  const key = regKey(refText);
  const v = data.vehicleById.get(refText) ?? data.vehicles.find((x) => regKey(x.vehicleNumber || x.number) === key);
  const number = v ? v.vehicleNumber || v.number || "Vehicle" : refText;
  return (
    <Shell eyebrow="Car" title={number} copyLabel="Copy number" onClose={onClose} onBack={onBack} onFull={v ? () => onFull("vehicles", v.id) : undefined}>
      {v ? <VehicleBody v={v} /> : <Note text={data.vehicles.length ? `No vehicle record has the number ${refText}.` : "Loading car…"} />}
    </Shell>
  );
}

function VehicleBody({ v }: { v: Vehicle }) {
  const data = useOfficeData();
  const raw = v as unknown as Raw;
  const approval = approvalOf("vehicle", raw);
  const account = accountOf("vehicle", raw);
  const fleet = mapVehicle(v);
  const vendor = fleet.vendorId ? data.vendorById.get(fleet.vendorId) : undefined;
  const driver = fleet.assignedDriverId ? data.driverById.get(fleet.assignedDriverId) : undefined;
  const driverName = displayName(driver?.name || fleet.assignedDriverName);
  const papers = vehicleDocuments(fleet).filter((x) => x.required || x.url || x.expiry);
  return (
    <div className="rpk">
      <div className="rpk-tags">
        <Badge tone={approvalTone(approval)}>{approval}</Badge>
        <Badge tone={toneForStatus(account)}>{account}</Badge>
        {fleet.status === "Maintenance" && <Badge tone="amber">Under repair</Badge>}
      </div>
      <Section title="Car" rows={[
        ["Category", fleet.category],
        ["Model", [fleet.make, fleet.model, fleet.year].filter(Boolean).join(" · ")],
        ["Fuel", <FuelText key="f" value={fleet.fuelType} empty="Not recorded" />],
        ["Seats", fleet.seatingCapacity ? String(fleet.seatingCapacity) : ""],
      ]} />
      <Section title="Owner & driver" rows={[
        ["Owner", fleet.vendorId ? displayName(fleet.vendorName || vendor?.companyName || vendor?.name) || "Nesam Partner" : "NESAM fleet"],
        ["Driver", driverName ? <DriverLink key="d" id={fleet.assignedDriverId}>{driverName}</DriverLink> : "Not linked"],
        ...(driver?.phone ? [["Mobile", <Phone key="m" number={driver.phone} />] as const] : []),
      ]} />
      <Section title="Documents" rows={papers.map((x) => [
        x.short === "Ins" ? "Insurance" : x.short,
        <span key={x.key}><Badge tone={DOC_TONE[x.state]}>{x.state}</Badge>{x.expiry ? ` · till ${day(x.expiry)}` : ""}</span>,
      ] as const)} />
      <Duties list={(data.bookings ?? []).filter((b) => b.assignedVehicleId === v.id)} />
    </div>
  );
}
