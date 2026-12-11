// Booking lists read district to district. Rows without one yet are asked for from the server, together, once each; the
// server writes them on the bookings and the live list shows them.
import { useEffect } from "react";
import { callFunction } from "../services/callables";

const asked = new Set<string>();
let waiting: string[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

function send() {
  timer = undefined;
  const ids = waiting.splice(0, 30);
  if (waiting.length) timer = setTimeout(send, 300);
  // Without an answer the rows keep their place names.
  if (ids.length) void callFunction("fillBookingDistricts", { bookingIds: ids }).catch(() => undefined);
}

export function useBookingDistricts(b: { id: string; pickupDistrict?: string; dropDistrict?: string }) {
  const missing = !b.pickupDistrict || !b.dropDistrict;
  useEffect(() => {
    if (!missing || !b.id || asked.has(b.id)) return;
    asked.add(b.id);
    waiting.push(b.id);
    timer ??= setTimeout(send, 400);
  }, [b.id, missing]);
}
