import { useEffect, useMemo, useState } from "react";
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";
import type { TravelService, VehicleCategory } from "../types";
import { subscribeServices, subscribeVehicleCategories } from "../services/adminFirestoreService";
import { DEFAULT_SERVICES, ServiceActionError, seedDefaultServices } from "../services/serviceMasterService";
import { auth, db } from "../services/firebase";
import { ErrorBanner, Toast, useToast } from "../components/Feedback";
import InfoTip from "../components/ui/InfoTip";
import { Icon, type IconName } from "../components/ui";
import { MORE_HELP } from "../domain/helpContent";
import { useCan, useCanDo } from "../components/AccessContext";

/**
 * The services customers can book, one row each — the same six as in Service & Fare Settings. Two switches per service: whether customers can
 * book it online (on every brand), and whether the office can book it. The booking server reads exactly these records on every quote and booking.
 * Which vehicles a service offers, and per-brand or per-place limits, are set in Service & Fare Settings → Booking rules.
 */
type Channel = "online" | "admin";
interface Row { key: string; label: string; hint: string; type: string; icon: IconName }
const ROWS: Row[] = [
  { key: "pickupDrop", icon: "map-pin", label: "Local", hint: "A trip from one place to another inside one city", type: "Local Pickup & Drop" },
  { key: "rental", icon: "clock", label: "Rental", hint: "A cab and driver by the hour inside a city", type: "Local Rental" },
  { key: "oneWay", icon: "arrow-right", label: "One Way", hint: "A cab from the pickup to the drop; pay only for the way", type: "One Way Taxi" },
  { key: "roundTrip", icon: "arrow-left-right", label: "Round Trip", hint: "Out and back: 5-hour, 8-hour, full-day, next-day and multi-day packages", type: "Outstation Cab" },
  { key: "multicity", icon: "route", label: "Multicity", hint: "One cab through several cities", type: "Multicity" },
  { key: "airport", icon: "plane", label: "Airport", hint: "Airport pickups and drops", type: "Airport Taxi" },
];
const FIELD: Record<Channel, "onlineBookingEnabled" | "adminBookingEnabled"> = { online: "onlineBookingEnabled", admin: "adminBookingEnabled" };

const recordOf = (services: TravelService[], type: string) => services.find((s) => s.serviceType === type);
/** On = a record exists, is Active and has the channel switched on. A service with no record yet is not managed here, and customers can still book it. */
const isOn = (s: TravelService | undefined, channel: Channel) => !s || (s.status === "Active" && (channel === "online" ? s.onlineBookingEnabled === true : s.adminBookingEnabled !== false));

function Switch({ on, disabled, label, onChange }: { on: boolean; disabled?: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
      style={{ background: on ? "var(--color-brand)" : "#cfd6df" }}>
      <span className="inline-block h-5 w-5 rounded-full bg-white shadow transition" style={{ transform: `translateX(${on ? 22 : 2}px)` }} />
    </button>
  );
}

/** `embedded`: shown at the top of Service & Fare Settings → Booking rules, which is the one place these switches are listed. */
export default function Services({ embedded = false }: { embedded?: boolean }) {
  const [services, setServices] = useState<TravelService[]>([]);
  const [categories, setCategories] = useState<VehicleCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const { toast, show } = useToast();
  const canEdit = useCan("system") && useCanDo("Settings", "edit");

  useEffect(() => {
    setLoading(true);
    setLoadError(null);
    const fail = (m: string) => { setLoadError(m); setLoading(false); };
    const a = subscribeServices((d) => { setServices(d); setLoading(false); }, fail);
    const b = subscribeVehicleCategories((d) => setCategories(d), fail);
    return () => { a(); b(); };
  }, [retry]);

  const activeCategories = useMemo(() => categories.filter((c) => c.status === "Active"), [categories]);
  const vehiclesOf = (s: TravelService | undefined) => {
    const ids = s?.allowedVehicleCategoryIds ?? [];
    if (!ids.length) return "All vehicles";
    const names = activeCategories.filter((c) => ids.includes(c.id)).map((c) => c.name);
    return names.length ? names.join(", ") : `${ids.length} vehicle${ids.length === 1 ? "" : "s"}`;
  };

  /** Switches one service on or off for customers and the office together. A service with no record yet gets the standard records first. */
  const toggle = async (row: Row, value: boolean) => {
    if (!canEdit || busy) return;
    setBusy(row.key);
    try {
      const uid = auth.currentUser?.uid || "";
      if (ROWS.some((r) => !recordOf(services, r.type))) await seedDefaultServices(services, uid);
      const idOf = (type: string) => recordOf(services, type)?.id ?? DEFAULT_SERVICES.find((d) => d.serviceType === type)!.id;
      await updateDoc(doc(db, "services", idOf(row.type)), { onlineBookingEnabled: value, adminBookingEnabled: value, ...(value ? { status: "Active" } : {}), updatedAt: serverTimestamp() });
      // The outstation record serves Round Trip only: One Way has its own record, so the two switches never move together.
      if (row.key === "oneWay" || row.key === "roundTrip") await updateDoc(doc(db, "services", idOf("Outstation Cab")), { "outstationOptions.roundTripAllowed": true, "outstationOptions.oneWayAllowed": false });
      show(value ? `${row.label} is on.` : `${row.label} is off — it shows as currently unavailable in all apps.`);
    } catch (e) {
      show(e instanceof ServiceActionError ? e.message : "That could not be saved. Please try again.", "error");
    } finally {
      setBusy(null);
    }
  };

  const notSetUp = ROWS.filter((r) => !recordOf(services, r.type)).length;

  return (
    <div id={embedded ? "rules-services" : undefined} className={embedded ? "space-y-3" : "p-4 md:p-6 space-y-4"}>
      <Toast toast={toast} />
      {loadError && <ErrorBanner message={loadError} onRetry={() => setRetry((n) => n + 1)} />}
      <div className="svc-head">
        {embedded ? <h2>Services on / off · all brands</h2> : <h1>Services</h1>}
        <InfoTip {...MORE_HELP.services} />
      </div>
      {notSetUp > 0 && !loading ? (
        <p className="text-[12px] text-muted">{notSetUp} service{notSetUp === 1 ? "" : "s"} below {notSetUp === 1 ? "has" : "have"} not been set up yet and {notSetUp === 1 ? "is" : "are"} open to customers. Use any switch to set {notSetUp === 1 ? "it" : "them"} up.</p>
      ) : null}

      {loading ? (
        <p className="text-[12px] text-muted" role="status">Loading services…</p>
      ) : (
        <ul className="svc-grid">
          {ROWS.map((row) => {
            const rec = recordOf(services, row.type);
            const on = isOn(rec, "online") && isOn(rec, "admin");
            return (
              <li key={row.key} className={`svc-tile ${on ? "" : "is-off"}`} title={row.hint}>
                <span className="svc-tile__ico" aria-hidden="true"><Icon name={row.icon} size={17} /></span>
                <span className="svc-tile__words">
                  <span className="svc-tile__name">{row.label}</span>
                  <span className="svc-tile__sub">{on ? (rec ? vehiclesOf(rec) : "All vehicles") : "Currently unavailable"}</span>
                </span>
                <Switch on={on} disabled={!canEdit || busy !== null} label={`${row.label} on or off`} onChange={(v) => void toggle(row, v)} />
              </li>
            );
          })}
        </ul>
      )}
      {!canEdit ? <p className="text-[12px] text-muted">Changing these switches needs Settings edit access.</p> : null}
    </div>
  );
}
