import { createContext, useContext, type MouseEvent, type ReactNode } from "react";
import "../../styles/recordPeek.css";
import { isRecordId } from "../../utils/recordCode";
import { BookingCode } from "./BookingCode";

export type PeekKind = "booking" | "driver" | "vehicle";

/**
 * Opens the side panel (RecordPeek.tsx). `can` says which kinds this sign-in may open; anything it may
 * not open stays plain text.
 */
export const PeekContext = createContext<{ can: Record<PeekKind, boolean>; open: (kind: PeekKind, ref: string) => void } | null>(null);

type LinkProps = { id?: string | null; children?: ReactNode; className?: string };

function PeekLink({ kind, title, id, children, className }: LinkProps & { kind: PeekKind; title: string }) {
  const peek = useContext(PeekContext);
  const label = children ?? id;
  if (!peek?.can[kind] || !id) return className ? <span className={className}>{label}</span> : <>{label}</>;
  const click = (e: MouseEvent) => {
    // The row or card around the link may have a click of its own.
    e.preventDefault();
    e.stopPropagation();
    peek.open(kind, id);
  };
  return (
    <button type="button" className={`rpk-link${className ? ` ${className}` : ""}`} onClick={click} title={title}>
      {label}
    </button>
  );
}

/** A clickable Booking ID. `id` is the booking's record id or its Booking ID (NTT-…); both are found. */
export const BookingLink = (p: LinkProps) => {
  // A record id is never shown: it is turned into the Booking ID first.
  const label = p.children ?? p.id;
  return <PeekLink kind="booking" title="View booking details" {...p}>{typeof label === "string" && isRecordId(label) ? <BookingCode id={label} /> : label}</PeekLink>;
};
/** A clickable driver name. `id` is the driver's record id. */
export const DriverLink = (p: LinkProps) => <PeekLink kind="driver" title="View driver details" {...p} />;
/** A clickable car number. `id` is the vehicle's record id or its registration number. */
export const VehicleLink = (p: LinkProps) => <PeekLink kind="vehicle" title="View car details" {...p} />;
