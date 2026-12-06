import { useMemo, useState } from "react";
import { Lane } from "../RuleBoard";
import SearchSelect from "../ui/SearchSelect";
import { DataTable } from "../ui";
import { daysLeft } from "../../domain/ownFleet";
import { displayName } from "../../utils/displayFormat";
import { Said, Shell, Slot, useDo } from "./bits";
import { doneDay, today, type OwnFleet } from "./useOwnFleet";

const dmy = (iso?: string) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("-") : "—");

/** A paper's expiry date, with a word when it has run out or is near. */
function Paper({ expiry }: { expiry?: string }) {
  const left = daysLeft(expiry, today());
  if (left === null) return <span>—</span>;
  return <span className={left < 0 ? "of-bad" : left <= 30 ? "of-bad" : ""}>{dmy(expiry)}<small>{left < 0 ? "Expired" : left <= 30 ? `${left} days left` : ""}</small></span>;
}

/** Updates → NESAM Own Fleet: choose the company's own vendor account and see its drivers and vehicles in one place. */
export default function Roster({ fleet }: { fleet: OwnFleet }) {
  const { busy, msg, run } = useDo();
  const [pick, setPick] = useState<string | null>(null);
  const chosen = pick ?? fleet.vendorId;
  const month = today().slice(0, 7);
  const tripsBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of fleet.trips) if (doneDay(b).startsWith(month) && b.assignedDriverId) m.set(b.assignedDriverId, (m.get(b.assignedDriverId) ?? 0) + 1);
    return m;
  }, [fleet.trips, month]);
  const papersDue = useMemo(() => {
    const t = today();
    const near = (d?: string) => { const n = daysLeft(d, t); return n !== null && n <= 30; };
    return fleet.ownDrivers.filter((d) => near(d.licenseExpiry)).length
      + fleet.ownVehicles.reduce((s, v) => s + [v.insuranceExpiry, v.fitnessExpiry, v.permitExpiry].filter(near).length, 0);
  }, [fleet.ownDrivers, fleet.ownVehicles]);
  const online = fleet.ownDrivers.filter((d) => d.presenceStatus && d.presenceStatus !== "Offline").length;
  const nameOfVendor = (id: string) => { const v = fleet.vendors.find((x) => x.id === id); return v ? displayName(v.companyName || v.name || v.owner) : id; };
  const save = () => run(async () => { await fleet.choose(chosen); setPick(null); }, "Saved. The other Own Fleet pages now use this account.");

  return (
    <Shell fleet={fleet} needsAccount={false} title="NESAM Own Fleet"
      info={{
        what: "Keeps the company's own drivers and vehicles together, so they can be paid, marked present, and checked for cash and cost.",
        how: "Add a NESAM Partner account for the company (Partners → Vendors) and put its drivers and vehicles under it as Fleet Drivers. Choose that account here; the other four Own Fleet pages then use it.",
        caution: "Only one account is the NESAM Own account. Choosing another moves every Own Fleet page to that account; entries already saved stay in the record.",
      }}>
      <Lane icon="building-2" title="Own account" fieldsClass="up-two">
        <Slot label="NESAM Own account">
          <SearchSelect value={chosen} disabled={busy || (!fleet.canEdit && !!fleet.vendorId)} onChange={(e) => setPick(e.target.value)} aria-label="NESAM Own account">
            <option value="">Choose the company&apos;s account</option>
            {fleet.vendors.map((v) => <option key={v.id} value={v.id}>{nameOfVendor(v.id)}{v.phone ? ` · ${v.phone}` : ""}</option>)}
          </SearchSelect>
        </Slot>
        <div className="rb-foot up-foot">
          <button type="button" onClick={() => void save()} disabled={busy || !chosen || chosen === fleet.vendorId}>{busy ? "Saving…" : "Use this account"}</button>
        </div>
      </Lane>
      <Said msg={msg} />
      {fleet.vendorId ? (
        <>
          <div className="of-stats">
            <div className="of-stat"><b>{fleet.ownDrivers.length}</b><span>Own drivers</span></div>
            <div className="of-stat"><b>{online}</b><span>Online now</span></div>
            <div className="of-stat"><b>{fleet.ownVehicles.length}</b><span>Vehicles</span></div>
            <div className="of-stat"><b>{[...tripsBy.values()].reduce((s, n) => s + n, 0)}</b><span>Trips this month</span></div>
            <div className={`of-stat ${papersDue ? "is-warn" : ""}`}><b>{papersDue}</b><span>Papers due in 30 days</span></div>
          </div>
          <h4 className="of-title">Drivers</h4>
          {fleet.ownDrivers.length ? (
            <DataTable label="Own drivers" minWidth={760} hideTools>
              <thead><tr><th>NAME</th><th>MOBILE</th><th>VEHICLE</th><th>ACCOUNT</th><th>DUTY</th><th>LICENCE</th><th className="ds-num">TRIPS THIS MONTH</th></tr></thead>
              <tbody>
                {fleet.ownDrivers.map((d) => (
                  <tr key={d.id}>
                    <td>{displayName(d.name) || "No name"}</td>
                    <td>{d.phone || "—"}</td>
                    <td>{d.assignedVehicleNumber || d.vehicleNumber || "—"}</td>
                    <td>{d.fleetStatus === "Suspended" || d.status === "Suspended" ? <span className="of-bad">Suspended</span> : d.status || "—"}</td>
                    <td>{d.presenceStatus || "Offline"}</td>
                    <td><Paper expiry={d.licenseExpiry} /></td>
                    <td className="ds-num">{tripsBy.get(d.id) ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          ) : <p className="up-empty">No driver is under this account yet. Add Fleet Drivers to it from Partners.</p>}
          <h4 className="of-title">Vehicles</h4>
          {fleet.ownVehicles.length ? (
            <DataTable label="Own vehicles" minWidth={760} hideTools>
              <thead><tr><th>NUMBER</th><th>VEHICLE</th><th>DRIVER</th><th>STATUS</th><th>INSURANCE</th><th>FITNESS</th><th>PERMIT</th></tr></thead>
              <tbody>
                {fleet.ownVehicles.map((v) => (
                  <tr key={v.id}>
                    <td>{v.vehicleNumber || v.number || "—"}</td>
                    <td>{[v.make, v.model].filter(Boolean).join(" ") || v.category || v.name || "—"}</td>
                    <td>{displayName(v.assignedDriverName || v.driver) || "—"}</td>
                    <td>{v.status || "—"}</td>
                    <td><Paper expiry={v.insuranceExpiry} /></td>
                    <td><Paper expiry={v.fitnessExpiry} /></td>
                    <td><Paper expiry={v.permitExpiry} /></td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          ) : <p className="up-empty">No vehicle is under this account yet.</p>}
        </>
      ) : null}
    </Shell>
  );
}
