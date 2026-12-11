import { useCallback, useMemo } from "react";
import Icon from "./Icon";
import { useBookings } from "../../hooks/useOfficeData";
import { bookingRef } from "../../utils/recordCode";
import type { Booking } from "../../types";
import "../../styles/findBox.css";

const flat = (v: unknown) => String(v ?? "").toLowerCase().replace(/[\s\-,₹]+/g, "");

/** True when what was typed is inside any of the values. Capitals, spaces and hyphens do not matter: "500008" and "nsm 500008" both find NSM-500008. */
export function found(query: string, ...values: unknown[]) {
  const q = flat(query);
  return !q || values.some((v) => flat(v).includes(q));
}

/** What a booking can be searched by: its Booking ID, customer, driver, partner, car and places. */
export const bookingWords = (b: Booking): unknown[] => [b.id, b.bookingId, bookingRef(b), b.customerName, b.assignedDriverName, b.assignedVendorName, b.assignedVehicleNumber, b.pickup, b.drop];

/** The same, for a row that only holds the booking's record id or its Booking ID. */
export function useBookingWords() {
  const { rows } = useBookings();
  const index = useMemo(() => {
    const m = new Map<string, Booking>();
    for (const b of rows ?? []) {
      m.set(b.id, b);
      if (b.bookingId) m.set(b.bookingId, b);
    }
    return m;
  }, [rows]);
  return useCallback((ref?: string | null): unknown[] => {
    const b = ref ? index.get(ref) : undefined;
    return b ? bookingWords(b) : [ref];
  }, [index]);
}

/** The search box used above a list. */
export default function FindBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="ds-search find-box">
      <Icon name="search" />
      <input className="ds-input" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </div>
  );
}
