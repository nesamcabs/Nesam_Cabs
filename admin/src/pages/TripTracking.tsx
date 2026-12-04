// Live tracking: every trip's steps (Reached → Photos → OTP → Start → End) with their times and figures, as the driver
// does them. A trip waiting to start can be chased from here (functions/src/driverReminder.ts).
import { BookingLink, DriverLink, VehicleLink } from "../components/peek/BookingLink";
import { useState } from "react";
import type { Booking } from "../types";
import { Toast, useToast } from "../components/Feedback";
import { Badge, Button, EmptyState, Icon, PageHeader, Tabs } from "../components/ui";
import { CallButton } from "../components/PhotoMismatchCase";
import { useCanDo } from "../components/AccessContext";
import { useOfficeData } from "../hooks/useOfficeData";
import { useNow } from "../hooks/useNow";
import { useOperationsSettings } from "../hooks/useOperationsSettings";
import { callFunction } from "../services/callables";
import { tripSubStatusOf } from "../domain/bookingFlow";
import { reportingMsOf } from "../domain/bookingRules";
import { displayName, money } from "../utils/displayFormat";
import { bookingPickupDate, formatDateTime12, isoDateIST, toDate } from "../utils/time";

type View = "waiting" | "reached" | "boarded" | "road" | "done";

const VIEWS: Array<{ id: View; label: string; empty: string }> = [
  { id: "waiting", label: "Not started", empty: "Trips with a driver, due within 12 hours, appear here." },
  { id: "road", label: "Trip started", empty: "Trips on the road appear here." },
  { id: "reached", label: "Reached", empty: "Trips where the driver is at the pickup appear here." },
  { id: "boarded", label: "Boarded", empty: "Trips with the boarding OTP entered, not yet started, appear here." },
  { id: "done", label: "Completed today", empty: "Trips that ended today appear here." },
];

/** The trip fields the server and the driver app write that the shared Booking type does not name. */
type Tracked = Booking & {
  driverLocation?: { lat?: number; lng?: number; updatedAt?: unknown };
  reachedPickupDistanceKm?: number;
  startOdometer?: number;
  pickupWait?: { minutes: number };
  closedByOffice?: { byName?: string };
  startReminder?: { at?: unknown; byName?: string; count?: number };
};

/** How far ahead an assigned trip appears in "Not started". */
const AHEAD_MS = 12 * 60 * 60 * 1000;

const at = (v: unknown) => (v ? formatDateTime12(toDate(v as never)) : "");

function viewOf(b: Tracked, nowMs: number): View | null {
  const endedToday = !!b.tripEndedAt && isoDateIST(toDate(b.tripEndedAt as never)!) === isoDateIST(new Date(nowMs));
  if (b.status === "Completed") return endedToday ? "done" : null;
  if (!["Assigned", "Confirmed", "Ongoing"].includes(b.status) || !b.assignedDriverId) return null;
  const sub = tripSubStatusOf(b);
  if (sub === "Trip Ended") return "done";
  if (sub === "Trip Started") return "road";
  if (b.boardingVerifiedAt) return "boarded";
  if (sub === "Reached Pickup") return "reached";
  const pickup = bookingPickupDate(b)?.getTime();
  return pickup === undefined || pickup - nowMs <= AHEAD_MS ? "waiting" : null;
}

/** One step of the trip: done (green tick) with when and what, or still to come. */
function Step({ title, done, when, detail }: { title: string; done: boolean; when?: string; detail?: string }) {
  return (
    <li className="grid content-start justify-items-center gap-1 text-center">
      <span className={`flex h-7 w-7 items-center justify-center rounded-full border ${done ? "border-[#15803d] bg-[#15803d] text-white" : "border-line-strong text-muted"}`}>
        <Icon name={done ? "check" : "clock"} size={14} />
      </span>
      <span className="text-[12px] font-bold text-ink">{title}</span>
      <span className="text-[11.5px] text-muted">{done ? when || "Done" : "Waiting"}</span>
      {detail ? <span className="text-[11.5px] font-semibold text-body">{detail}</span> : null}
    </li>
  );
}

export default function TripTracking({ onOpenBooking }: { onOpenBooking: (id: string) => void }) {
  const data = useOfficeData();
  const rules = useOperationsSettings().rules;
  const nowMs = useNow(30000).getTime();
  const mayEdit = useCanDo("Bookings", "edit");
  const [view, setView] = useState<View>("waiting");
  const [busy, setBusy] = useState("");
  const { toast, show } = useToast(6000);

  const all = (data.bookings ?? []) as Tracked[];
  const lateBy = (b: Tracked) => {
    if (tripSubStatusOf(b) !== "Not Started") return 0;
    const due = reportingMsOf(b as never, rules);
    return due === null ? 0 : Math.max(0, Math.floor((nowMs - due) / 60000));
  };
  const timeOf = (b: Tracked) => bookingPickupDate(b)?.getTime() ?? 0;
  const count = (v: View) => all.filter((b) => viewOf(b, nowMs) === v).length;
  const beforeStart = view === "waiting" || view === "reached" || view === "boarded";
  const shown = all.filter((b) => viewOf(b, nowMs) === view).sort((a, b) => (view === "done" ? timeOf(b) - timeOf(a) : timeOf(a) - timeOf(b)));

  const remind = async (b: Tracked) => {
    setBusy(b.id);
    try {
      await callFunction("remindDriverToStart", { bookingId: b.id });
      show("The driver is asked to start the trip.");
    } catch (e) {
      show(e instanceof Error ? e.message : "The reminder was not sent.", "error");
    }
    setBusy("");
  };

  return (
    <div className="ds-page-body">
      <Toast toast={toast} />
      <PageHeader title="Live Tracking" />
      <Tabs<View>
        label="Trips by stage"
        tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, count: count(v.id) }))}
        value={view}
        onChange={setView}
      />
      {data.bookings === null ? <p className="text-sm text-muted" role="status">Loading trips…</p>
        : !shown.length ? <EmptyState icon="route" title="No trips here" hint={VIEWS.find((v) => v.id === view)?.empty} />
          : (
            <div className="grid gap-4">
              {shown.map((b) => {
                const driver = data.driverById.get(b.assignedDriverId ?? "") as unknown as Record<string, unknown> | undefined;
                const partner = b.assignedVendorId ? (data.vendorById.get(b.assignedVendorId) as unknown as Record<string, unknown> | undefined) : undefined;
                const sub = tripSubStatusOf(b);
                const started = sub === "Trip Started" || sub === "Trip Ended";
                const late = view === "waiting" ? lateBy(b) : 0;
                const photos = b.vehicleVerification?.status;
                const spot = b.driverLocation;
                const total = b.finalFare?.totalKm ?? b.totalKm;
                return (
                  <section key={b.id} className="ds-panel ds-panel-pad grid gap-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <BookingLink id={b.id} className="ds-link font-bold">{b.bookingId || b.id}</BookingLink>
                      <span className="text-[13px] font-semibold text-ink"><DriverLink id={b.assignedDriverId}>{displayName(String(driver?.name ?? b.assignedDriverName ?? "Driver"))}</DriverLink></span>
                      <span className="text-[13px] font-bold text-ink"><VehicleLink id={b.assignedVehicleId || b.assignedVehicleNumber}>{b.assignedVehicleNumber}</VehicleLink></span>
                      <span className="text-[12px] text-muted">Pickup {at(b.pickupAt || b.scheduledAt) || `${b.date} ${b.time}`}</span>
                      {late > 0 && <Badge tone="red">Late {late >= 60 ? `${Math.floor(late / 60)} h ${late % 60} min` : `${late} min`}</Badge>}
                      <span className="text-[12px] text-muted">{displayName(b.pickup)} → {displayName(b.drop)}</span>
                    </div>
                    <ol className="grid grid-cols-5 gap-2" aria-label="Trip steps">
                      <Step title="Reached" done={sub !== "Not Started"} when={at(b.reachedPickupAt)}
                        detail={b.reachedPickupOverride ? "Marked by office" : typeof b.reachedPickupDistanceKm === "number" ? `${b.reachedPickupDistanceKm} km from pickup` : ""} />
                      <Step title="Photos" done={photos === "Submitted"} when={at(b.vehicleVerification?.submittedAt)} detail={photos === "Rejected" ? "Retake asked" : ""} />
                      <Step title="Boarding OTP" done={!!b.boardingVerifiedAt || started} when={at(b.boardingVerifiedAt)} />
                      <Step title="Trip start" done={started} when={at(b.tripStartedAt)}
                        detail={[b.startOdometer ? `${b.startOdometer.toLocaleString("en-IN")} km` : "", b.pickupWait?.minutes ? `Waited ${b.pickupWait.minutes} min` : ""].filter(Boolean).join(" · ")} />
                      <Step title="Trip end" done={sub === "Trip Ended" || b.status === "Completed"} when={at(b.tripEndedAt)}
                        detail={b.status === "Completed" ? [total ? `${total} km` : "", typeof b.fare === "number" ? money(b.fare) : "", b.closedByOffice ? "Closed by office" : ""].filter(Boolean).join(" · ") : ""} />
                    </ol>
                    <div className="flex flex-wrap items-center justify-center gap-2 border-t border-line pt-3">
                      {view !== "done" && <CallButton role="driver" person={driver} />}
                      {view !== "done" && b.assignedVendorId && <CallButton role="partner" person={partner} />}
                      {beforeStart && mayEdit && <Button variant="primary" icon="bell" loading={busy === b.id} disabled={!!busy} onClick={() => void remind(b)}>Ask driver to start</Button>}
                      <Button icon="file-text" onClick={() => onOpenBooking(b.id)}>OTP / Reached / Close</Button>
                      {spot?.lat !== undefined && spot.lng !== undefined && view !== "done" && (
                        <a className="ds-link inline-flex items-center gap-1 text-[12px] font-semibold" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${spot.lat},${spot.lng}`}>
                          <Icon name="map-pin" size={13} />Last location {at(spot.updatedAt)}
                        </a>
                      )}
                      {beforeStart && b.startReminder?.count ? <span className="text-[12px] text-muted">Reminded {b.startReminder.count}× · last {at(b.startReminder.at)}</span> : null}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
    </div>
  );
}
