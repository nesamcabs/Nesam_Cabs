import { useMemo, useState } from "react";
import { Lane } from "../RuleBoard";
import { MonthField } from "../DateTimePicker";
import { DataTable } from "../ui";
import { EXPENSE_CATEGORIES, rupeesOf, vehicleCost, type ExpenseCategory } from "../../domain/ownFleet";
import { formatDate } from "../../utils/time";
import { DateSlot, NumSlot, Said, SelectSlot, Shell, TextSlot, amountOf, rupees, useDo } from "./bits";
import { doneDay, today, type OwnFleet } from "./useOwnFleet";

const numberOf = (v: { vehicleNumber?: string; number?: string }) => v.vehicleNumber || v.number || "No number";

/** Updates → Vehicle Cost: what each own vehicle's finished trips billed in a month against what the office spent on it. */
export default function VehicleCost({ fleet }: { fleet: OwnFleet }) {
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [vehicleId, setVehicleId] = useState("");
  const [category, setCategory] = useState<ExpenseCategory>("Fuel");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const { busy, msg, run } = useDo();

  const rows = useMemo(() => fleet.ownVehicles.map((v) => {
    const mine = fleet.trips.filter((b) => b.assignedVehicleId === v.id && doneDay(b).startsWith(month));
    // The customer bill: the server's fare total when it has one, else the fare shown on the booking.
    const billed = mine.reduce((s, b) => s + (b.finance?.fareTotal ?? rupeesOf(b.fare)), 0);
    return { v, trips: mine.length, cost: vehicleCost(billed, fleet.entries.filter((e) => e.vehicleId === v.id && e.date.startsWith(month))) };
  }), [fleet.ownVehicles, fleet.trips, fleet.entries, month]);

  const list = fleet.entries.filter((e) => e.kind === "expense" && e.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date));
  const nameOf = (id?: string) => { const v = fleet.ownVehicles.find((x) => x.id === id); return v ? numberOf(v) : "—"; };
  const sum = amountOf(amount);
  const problem = !vehicleId ? "Choose the vehicle." : sum === null ? "Enter a whole amount in rupees." : "";
  const total = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + pick(r), 0);

  return (
    <Shell fleet={fleet} title="Vehicle Cost"
      toolbar={<label>Month <MonthField label="Month" clearable={false} value={month} onChange={setMonth} /></label>}
      info={{
        what: "For each own vehicle: what its finished trips billed customers in the month, the fuel, service, EMI and other costs the office entered, and what is left.",
        how: "Trips come from finished bookings that used the vehicle. Add each cost as a line with its type. “Left” is billed less spent.",
        caution: "Billed is the customer's bill including GST, and driver salary is not in the costs; so “Left” is a rough view, not a profit statement. A wrong line is cancelled, not deleted.",
      }}>
      <div className="of-stats">
        <div className="of-stat"><b>{rupees(total((r) => r.cost.billed))}</b><span>Billed to customers</span></div>
        <div className="of-stat"><b>{rupees(total((r) => r.cost.spent))}</b><span>Spent on vehicles</span></div>
        <div className={`of-stat ${total((r) => r.cost.profit) < 0 ? "is-warn" : ""}`}><b>{rupees(total((r) => r.cost.profit))}</b><span>Left</span></div>
      </div>
      {rows.length ? (
        <DataTable label="Own vehicle cost" minWidth={780} hideTools>
          <thead><tr><th>VEHICLE</th><th className="ds-num">TRIPS</th><th className="ds-num">BILLED</th>{EXPENSE_CATEGORIES.map((c) => <th key={c} className="ds-num">{c.toUpperCase()}</th>)}<th className="ds-num">SPENT</th><th className="ds-num">LEFT</th></tr></thead>
          <tbody>
            {rows.map(({ v, trips, cost }) => (
              <tr key={v.id}>
                <td>{numberOf(v)}<small>{[v.make, v.model].filter(Boolean).join(" ")}</small></td>
                <td className="ds-num">{trips}</td>
                <td className="ds-num">{rupees(cost.billed)}</td>
                {EXPENSE_CATEGORIES.map((c) => <td key={c} className="ds-num">{cost.byCategory[c] ? rupees(cost.byCategory[c]!) : "—"}</td>)}
                <td className="ds-num">{rupees(cost.spent)}</td>
                <td className={`ds-num ${cost.profit < 0 ? "of-bad" : "of-good"}`}><b>{rupees(cost.profit)}</b></td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : <p className="up-empty">No own vehicle yet. Add vehicles under the NESAM Own account.</p>}

      <h4 className="of-title">Add a cost</h4>
      <Lane icon="receipt-indian-rupee" title="New cost" fieldsClass="up-three">
        <SelectSlot label="Vehicle" value={vehicleId} disabled={!fleet.canEdit || busy} onChange={setVehicleId}>
          <option value="">Choose the vehicle</option>
          {fleet.ownVehicles.map((v) => <option key={v.id} value={v.id}>{numberOf(v)}</option>)}
        </SelectSlot>
        <SelectSlot label="Type" value={category} disabled={!fleet.canEdit || busy} onChange={(c) => setCategory(c as ExpenseCategory)}>
          {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </SelectSlot>
        <NumSlot label="Amount · ₹" value={amount} disabled={!fleet.canEdit || busy} onChange={setAmount} />
        <DateSlot label="Date" value={date} disabled={!fleet.canEdit || busy} onChange={setDate} />
        <TextSlot label="Note (optional)" value={note} disabled={!fleet.canEdit || busy} onChange={setNote} placeholder="e.g. Oil change" />
      </Lane>
      {problem && (amount || vehicleId) ? <p className="rb-error" role="alert">{problem}</p> : null}
      <Said msg={msg} />
      <div className="rb-foot up-foot">
        <button type="button" disabled={!fleet.canEdit || busy || !!problem}
          onClick={() => void run(async () => {
            await fleet.addEntry({ kind: "expense", vehicleId, category, amount: sum as number, date, note: note.trim() || category });
            setAmount(""); setNote("");
          }, "Cost saved.")}>{busy ? "Saving…" : "Save cost"}</button>
      </div>

      {list.length ? (
        <DataTable label="Costs this month" minWidth={600} hideTools>
          <thead><tr><th>DATE</th><th>VEHICLE</th><th>TYPE</th><th className="ds-num">AMOUNT</th><th>NOTE</th><th>BY</th><th /></tr></thead>
          <tbody>
            {list.map((e) => (
              <tr key={e.id} style={e.voided ? { opacity: 0.5, textDecoration: "line-through" } : undefined}>
                <td>{formatDate(`${e.date}T00:00:00+05:30`)}</td>
                <td>{nameOf(e.vehicleId)}</td>
                <td>{e.category || "Other"}</td>
                <td className="ds-num">{rupees(e.amount)}</td>
                <td>{e.note || "—"}</td>
                <td>{e.byName || "—"}</td>
                <td>{e.voided ? "Cancelled" : <button type="button" className="of-link" disabled={!fleet.canEdit || busy} onClick={() => void run(() => fleet.voidEntry(e.id), "Cost cancelled.")}>Cancel</button>}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : <p className="up-empty">No cost entered this month.</p>}
    </Shell>
  );
}
