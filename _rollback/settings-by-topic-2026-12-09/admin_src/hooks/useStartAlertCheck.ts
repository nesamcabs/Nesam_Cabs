// While the admin panel is open it asks the server to send any "Trip not started" alert that is due, so the alert reaches
// the header's notifications (and the driver) even between the server's scheduled runs. The server decides and sends each
// alert once (functions/src/startAlerts.ts); nothing is asked while no trip is late
// or due its reminder.
import { useEffect } from "react";
import type { Booking } from "../types";
import { preAlertDue, startAlertDue } from "../domain/bookingRules";
import { callFunction } from "../services/callables";
import { useNow } from "./useNow";
import { useOperationsSettings } from "./useOperationsSettings";

export function useStartAlertCheck(bookings: Booking[] | null): void {
  const now = useNow(60000);
  const rules = useOperationsSettings().rules;
  useEffect(() => {
    if (!bookings?.some((b) => startAlertDue(b as never, rules, now.getTime()) || preAlertDue(b as never, rules, now.getTime()))) return;
    // A failure (offline, or an older server) is tried again a minute later.
    callFunction("checkStartAlerts", {}).catch(() => undefined);
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
}
