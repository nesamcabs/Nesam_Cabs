import { useEffect, useMemo, useState } from "react";
import { arrayRemove, arrayUnion, doc, updateDoc } from "firebase/firestore";
import { db } from "../services/firebase";
import { COLLECTIONS, describeDataError, subscribeDrivers, subscribeToCollection } from "../services/adminFirestoreService";
import { incentiveBlocksOf, incentiveOf, thisWeekIST, type IncentiveRule } from "../domain/updates";
import { displayName } from "../utils/displayFormat";
import { toDate } from "../utils/time";
import type { Booking, Driver } from "../types";
import SearchSelect from "./ui/SearchSelect";
import "../styles/incentiveBoard.css";

/** Independent Nesam Drivers only: fleet drivers have no wallet of their own, so they never get the incentive. */
function useOwnerDrivers(): Driver[] {
  const [all, setAll] = useState<Driver[]>([]);
  useEffect(() => subscribeDrivers(setAll), []);
  return useMemo(() => all.filter((d) => !d.vendorId).sort((a, b) => (a.name || "").localeCompare(b.name || "")), [all]);
}

const label = (d: Driver | undefined, id: string) => (d ? `${displayName(d.name) || "Driver"}${d.phone ? ` · ${d.phone}` : ""}` : `Driver ${id.slice(0, 6)}`);

/** "Only chosen drivers": the list of drivers who can get the incentive. Changes are saved with the Save button below. */
export function ChosenDrivers({ rule, disabled, onChange }: { rule: IncentiveRule; disabled: boolean; onChange: (ids: string[]) => void }) {
  const drivers = useOwnerDrivers();
  const byId = useMemo(() => new Map(drivers.map((d) => [d.id, d])), [drivers]);
  const left = drivers.filter((d) => !rule.driverIds.includes(d.id));
  return (
    <div className="ib-chosen">
      <SearchSelect value="" disabled={disabled} aria-label="Add a driver" onChange={(e) => { if (e.target.value) onChange([...rule.driverIds, e.target.value]); }}>
        <option value="">{rule.driverIds.length ? "Add another driver…" : "Choose a driver…"}</option>
        {left.map((d) => <option key={d.id} value={d.id}>{label(d, d.id)}</option>)}
      </SearchSelect>
      {rule.driverIds.length === 0 ? <p className="ib-empty">No driver chosen yet, so nobody gets the incentive.</p> : (
        <ul className="ib-chips">
          {rule.driverIds.map((id) => (
            <li key={id}>
              <span>{label(byId.get(id), id)}</span>
              <button type="button" disabled={disabled} aria-label={`Remove ${label(byId.get(id), id)}`} onClick={() => onChange(rule.driverIds.filter((x) => x !== id))}>×</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * This week so far: each driver's finished trips against the target, with a Block button while the week is still running.
 * A block is saved at once (not with the rule's Save) and holds for this week only; the payout check skips that driver.
 */
export function WeekBoard({ saved, canEdit }: { saved: unknown; canEdit: boolean }) {
  const rule = incentiveOf(saved);
  const week = thisWeekIST(Date.now());
  const drivers = useOwnerDrivers();
  const [trips, setTrips] = useState<Booking[] | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => subscribeToCollection<Booking>(COLLECTIONS.BOOKINGS, setTrips, setError), []);

  const blocked = incentiveBlocksOf(saved, week.key);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    const ids = new Set(drivers.map((d) => d.id));
    for (const b of trips ?? []) {
      if (b.status !== "Completed" || !b.assignedDriverId || !ids.has(b.assignedDriverId)) continue;
      const at = toDate(b.completedAt ?? b.tripEndedAt)?.getTime();
      if (at === undefined || at < week.startMs || at >= week.endMs) continue;
      m.set(b.assignedDriverId, (m.get(b.assignedDriverId) ?? 0) + 1);
    }
    return m;
  }, [trips, drivers, week.startMs, week.endMs]);

  const rows = useMemo(() => {
    const ids = new Set<string>(rule.who === "selected" ? rule.driverIds : [...counts.keys()]);
    for (const id of blocked) ids.add(id);
    const byId = new Map(drivers.map((d) => [d.id, d]));
    return [...ids].map((id) => ({ id, d: byId.get(id), n: counts.get(id) ?? 0 })).sort((a, b) => b.n - a.n || label(a.d, a.id).localeCompare(label(b.d, b.id)));
  }, [rule.who, rule.driverIds, counts, blocked, drivers]);

  const setBlock = async (id: string, on: boolean) => {
    setBusy(id); setError("");
    try {
      await updateDoc(doc(db, "settings", "updates"), { [`incentiveBlocks.${week.key}`]: on ? arrayUnion(id) : arrayRemove(id) });
      setAsking("");
    } catch (e) { setError(describeDataError(e)); } finally { setBusy(""); }
  };

  const endsOn = new Date(week.endMs - 1 + 19800000).toISOString().slice(0, 10).split("-").reverse().join("-");
  return (
    <div className="ib-week">
      <p className="ib-note">
        Week of {week.key.split("-").reverse().join("-")} to {endsOn} · target {rule.trips} trips · ₹{rule.bonus.toLocaleString("en-IN")} each.
        {rule.on ? " A blocked driver is skipped when the week is paid. The rest of the account is not touched." : " The incentive is switched off now."}
      </p>
      {error ? <p className="rb-error" role="alert">{error}</p> : null}
      {trips === null ? <p className="ib-empty">Loading trips…</p> : rows.length === 0 ? <p className="ib-empty">No driver has finished a trip this week yet.</p> : (
        <ul className="ib-rows">
          {rows.map(({ id, d, n }) => {
            const isBlocked = blocked.includes(id);
            const reached = n >= rule.trips;
            return (
              <li key={id} className={isBlocked ? "is-blocked" : reached ? "is-reached" : ""}>
                <span className="ib-name">{label(d, id)}</span>
                <span className="ib-bar" aria-hidden><i style={{ width: `${Math.min(100, Math.round((n / Math.max(1, rule.trips)) * 100))}%` }} /></span>
                <span className="ib-count">{n} / {rule.trips}</span>
                <span className="ib-state">{isBlocked ? "Blocked this week" : reached ? "Will get the incentive" : "Not there yet"}</span>
                {canEdit ? (
                  isBlocked ? <button type="button" disabled={busy === id} onClick={() => void setBlock(id, false)}>Allow again</button>
                  : asking === id ? (
                    <span className="ib-ask">
                      <button type="button" className="is-danger" disabled={busy === id} onClick={() => void setBlock(id, true)}>{busy === id ? "Blocking…" : "Yes, block"}</button>
                      <button type="button" onClick={() => setAsking("")}>Cancel</button>
                    </span>
                  ) : <button type="button" onClick={() => setAsking(id)}>Block</button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
