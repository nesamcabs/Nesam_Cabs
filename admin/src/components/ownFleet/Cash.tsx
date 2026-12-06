import { useMemo, useState } from "react";
import { Lane } from "../RuleBoard";
import { MonthField } from "../DateTimePicker";
import { DataTable } from "../ui";
import { cashBalance } from "../../domain/ownFleet";
import { displayName } from "../../utils/displayFormat";
import { formatDate } from "../../utils/time";
import { DateSlot, NumSlot, Said, SelectSlot, Shell, TextSlot, amountOf, rupees, useDo } from "./bits";
import { doneDay, today, type OwnFleet } from "./useOwnFleet";

/** Updates → Cash Handover: the cash each own driver took on trips, what they handed to the office, and what is still with them. */
export default function Cash({ fleet }: { fleet: OwnFleet }) {
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [driverId, setDriverId] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const { busy, msg, run } = useDo();

  const rows = useMemo(() => fleet.ownDrivers.map((d) => {
    let all = 0, inMonth = 0;
    for (const b of fleet.trips) {
      if (b.assignedDriverId !== d.id) continue;
      const cash = Math.max(0, Number(b.paymentSummary?.partnerCashHeld) || 0);
      all += cash;
      if (doneDay(b).startsWith(month)) inMonth += cash;
    }
    const handovers = fleet.live.filter((e) => e.kind === "handover" && e.driverId === d.id);
    const handedAll = handovers.reduce((s, e) => s + e.amount, 0);
    const handedMonth = handovers.filter((e) => e.date.startsWith(month)).reduce((s, e) => s + e.amount, 0);
    return { d, inMonth, handedMonth, balance: cashBalance(all, handedAll) };
  }), [fleet.ownDrivers, fleet.trips, fleet.live, month]);

  const list = fleet.entries.filter((e) => e.kind === "handover" && e.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date));
  const nameOf = (id?: string) => displayName(fleet.ownDrivers.find((d) => d.id === id)?.name) || "—";
  const sum = amountOf(amount);
  const problem = !driverId ? "Choose the driver." : sum === null ? "Enter a whole amount in rupees." : "";

  return (
    <Shell fleet={fleet} title="Cash Handover"
      toolbar={<label>Month <MonthField label="Month" clearable={false} value={month} onChange={setMonth} /></label>}
      info={{
        what: "Shows the cash each own driver collected from customers on finished trips, what they handed over to the office, and what is still with them.",
        how: "Cash collected comes from the finished trips. When a driver gives cash to the office, add a handover line here. “Still with driver” is everything collected so far, in all months, less everything handed over.",
        caution: "Only trips whose customer paid the driver in cash are counted. This is a record for the office; it does not change any wallet.",
      }}>
      <div className="of-stats">
        <div className="of-stat"><b>{rupees(rows.reduce((s, r) => s + r.inMonth, 0))}</b><span>Collected this month</span></div>
        <div className="of-stat"><b>{rupees(rows.reduce((s, r) => s + r.handedMonth, 0))}</b><span>Handed over this month</span></div>
        <div className={`of-stat ${rows.some((r) => r.balance > 0) ? "is-warn" : ""}`}><b>{rupees(rows.reduce((s, r) => s + r.balance, 0))}</b><span>Still with drivers</span></div>
      </div>
      {rows.length ? (
        <DataTable label="Cash held by own drivers" minWidth={640} hideTools>
          <thead><tr><th>DRIVER</th><th className="ds-num">COLLECTED</th><th className="ds-num">HANDED OVER</th><th className="ds-num">STILL WITH DRIVER</th></tr></thead>
          <tbody>
            {rows.map(({ d, inMonth, handedMonth, balance }) => (
              <tr key={d.id}>
                <td>{displayName(d.name) || "No name"}</td>
                <td className="ds-num">{rupees(inMonth)}</td>
                <td className="ds-num">{rupees(handedMonth)}</td>
                <td className={`ds-num ${balance > 0 ? "of-bad" : "of-good"}`}>{rupees(balance)}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : <p className="up-empty">No own driver yet. Choose the account on the NESAM Own Fleet page.</p>}

      <h4 className="of-title">Cash received from a driver</h4>
      <Lane icon="wallet" title="New handover" fieldsClass="up-three">
        <SelectSlot label="Driver" value={driverId} disabled={!fleet.canEdit || busy} onChange={setDriverId}>
          <option value="">Choose the driver</option>
          {fleet.ownDrivers.map((d) => <option key={d.id} value={d.id}>{displayName(d.name) || d.phone}</option>)}
        </SelectSlot>
        <NumSlot label="Amount · ₹" value={amount} disabled={!fleet.canEdit || busy} onChange={setAmount} />
        <DateSlot label="Handed over on" value={date} disabled={!fleet.canEdit || busy} onChange={setDate} />
        <TextSlot label="Note (optional)" value={note} disabled={!fleet.canEdit || busy} onChange={setNote} placeholder="e.g. Given to accounts" />
      </Lane>
      {problem && (amount || driverId) ? <p className="rb-error" role="alert">{problem}</p> : null}
      <Said msg={msg} />
      <div className="rb-foot up-foot">
        <button type="button" disabled={!fleet.canEdit || busy || !!problem}
          onClick={() => void run(async () => {
            await fleet.addEntry({ kind: "handover", driverId, amount: sum as number, date, note: note.trim() || "Cash handed over" });
            setAmount(""); setNote("");
          }, "Handover saved.")}>{busy ? "Saving…" : "Save handover"}</button>
      </div>

      {list.length ? (
        <DataTable label="Handovers this month" minWidth={560} hideTools>
          <thead><tr><th>DATE</th><th>DRIVER</th><th className="ds-num">AMOUNT</th><th>NOTE</th><th>BY</th><th /></tr></thead>
          <tbody>
            {list.map((e) => (
              <tr key={e.id} style={e.voided ? { opacity: 0.5, textDecoration: "line-through" } : undefined}>
                <td>{formatDate(`${e.date}T00:00:00+05:30`)}</td>
                <td>{nameOf(e.driverId)}</td>
                <td className="ds-num">{rupees(e.amount)}</td>
                <td>{e.note || "—"}</td>
                <td>{e.byName || "—"}</td>
                <td>{e.voided ? "Cancelled" : <button type="button" className="of-link" disabled={!fleet.canEdit || busy} onClick={() => void run(() => fleet.voidEntry(e.id), "Handover cancelled.")}>Cancel</button>}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : <p className="up-empty">No handover this month.</p>}
    </Shell>
  );
}
