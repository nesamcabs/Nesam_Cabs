import { useBookings } from "../../hooks/useOfficeData";
import { isRecordId, shortRef } from "../../utils/recordCode";
import type { Booking } from "../../types";

const cache = new WeakMap<Booking[], Map<string, string>>();
function codesOf(rows: Booking[]) {
  let m = cache.get(rows);
  if (!m) {
    m = new Map(rows.filter((b) => b.bookingId && !isRecordId(b.bookingId)).map((b) => [b.id, b.bookingId as string]));
    cache.set(rows, m);
  }
  return m;
}

/** Shows the Booking ID (NTT-…) for a value that may be only the booking's record id. */
export function BookingCode({ id }: { id?: string | null }) {
  if (!id) return <>—</>;
  return isRecordId(id) ? <Resolved id={id} /> : <>{id}</>;
}

/** Reads the shared booking list, so it is only mounted when there is a record id to look up. */
function Resolved({ id }: { id: string }) {
  const { rows, error } = useBookings();
  const code = rows ? codesOf(rows).get(id) : undefined;
  return <>{code || (rows || error ? shortRef(id) : "…")}</>;
}
