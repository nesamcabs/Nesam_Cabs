import { useMemo, useState } from "react";
import { Lane } from "../RuleBoard";
import { MonthField } from "../DateTimePicker";
import { DataTable } from "../ui";
import { ENTRY_MAX, PAY_MODES, PAY_MODE_LABEL, payslip, type EntryKind, type PayMode } from "../../domain/ownFleet";
import { displayName } from "../../utils/displayFormat";
import { formatDate } from "../../utils/time";
import { DateSlot, NumSlot, Said, SelectSlot, Shell, TextSlot, amountOf, rupees, useDo } from "./bits";
import { doneDay, today, type OwnFleet } from "./useOwnFleet";

const MONEY_KINDS: [EntryKind, string][] = [["bonus", "Bonus / incentive"], ["advance", "Advance given"], ["deduction", "Deduction (penalty, damage…)"], ["salary_paid", "Salary paid"]];
const KIND_NAME: Record<string, string> = Object.fromEntries(MONEY_KINDS);

/** Updates → Own Payroll: each own driver's pay set-up and a month's payslip from trips, marks, bonuses, advances and deductions. */
export default function Payroll({ fleet }: { fleet: OwnFleet }) {
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [open, setOpen] = useState("");
  const rows = useMemo(() => fleet.ownDrivers.map((d) => {
    const trips = fleet.trips.filter((b) => b.assignedDriverId === d.id && doneDay(b).startsWith(month)).length;
    const mine = fleet.entries.filter((e) => e.driverId === d.id && e.month === month);
    return { d, setup: fleet.payOf(d.id), slip: payslip(fleet.payOf(d.id), trips, mine), mine };
  }), [fleet, month]);
  const sum = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + pick(r), 0);
  const picked = rows.find((r) => r.d.id === open);

  return (
    <Shell fleet={fleet} title="Own Payroll"
      toolbar={<label>Month <MonthField label="Month" clearable={false} value={month} onChange={setMonth} /></label>}
      info={{
        what: "Works out each own driver's pay for a month: salary and/or per-trip pay, less unpaid days, plus bonuses, less advances and deductions.",
        how: "Set each driver's pay once. Trips come from finished trips. Unpaid days come only from days marked Absent on the Own Attendance page (one day = one thirtieth of the salary). Add bonus, advance, deduction and salary-paid lines under the driver.",
        caution: "This is a record for the office; it does not move money or change any wallet. A wrong line cannot be deleted: cancel it, and it stays visible as cancelled.",
      }}>
      <div className="of-stats">
        <div className="of-stat"><b>{rupees(sum((r) => r.slip.gross))}</b><span>Earned this month</span></div>
        <div className="of-stat"><b>{rupees(sum((r) => r.slip.advance + r.slip.deduction))}</b><span>Advances + deductions</span></div>
        <div className="of-stat"><b>{rupees(sum((r) => r.slip.net))}</b><span>Net pay</span></div>
        <div className="of-stat"><b>{rupees(sum((r) => r.slip.paid))}</b><span>Paid</span></div>
        <div className={`of-stat ${sum((r) => r.slip.due) > 0 ? "is-warn" : ""}`}><b>{rupees(sum((r) => r.slip.due))}</b><span>Still to pay</span></div>
      </div>
      {rows.length ? (
        <DataTable label="Own driver payroll" minWidth={900} hideTools>
          <thead><tr><th>DRIVER</th><th>PAY</th><th className="ds-num">TRIPS</th><th className="ds-num">SALARY</th><th className="ds-num">TRIP PAY</th><th className="ds-num">BONUS</th><th className="ds-num">UNPAID DAYS</th><th className="ds-num">ADVANCE + DEDUCTION</th><th className="ds-num">NET</th><th className="ds-num">PAID</th><th className="ds-num">DUE</th><th /></tr></thead>
          <tbody>
            {rows.map(({ d, setup, slip }) => (
              <tr key={d.id} className={open === d.id ? "of-picked" : ""}>
                <td>{displayName(d.name) || "No name"}</td>
                <td>{setup.monthly || setup.perTrip ? PAY_MODE_LABEL[setup.mode] : <span className="of-bad">Not set</span>}</td>
                <td className="ds-num">{slip.trips}</td>
                <td className="ds-num">{rupees(slip.fixed - slip.absentCut)}</td>
                <td className="ds-num">{rupees(slip.tripPay)}</td>
                <td className="ds-num">{rupees(slip.bonus)}</td>
                <td className="ds-num">{slip.absentDays}</td>
                <td className="ds-num">{rupees(slip.advance + slip.deduction)}</td>
                <td className="ds-num"><b>{rupees(slip.net)}</b></td>
                <td className="ds-num">{rupees(slip.paid)}</td>
                <td className={`ds-num ${slip.due > 0 ? "of-bad" : "of-good"}`}>{rupees(slip.due)}</td>
                <td><button type="button" className="of-link" onClick={() => setOpen(open === d.id ? "" : d.id)}>{open === d.id ? "Close" : "Open"}</button></td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : <p className="up-empty">No own driver yet. Choose the account on the NESAM Own Fleet page.</p>}
      {picked ? <DriverPay key={`${picked.d.id}-${month}`} fleet={fleet} driverId={picked.d.id} name={displayName(picked.d.name)} month={month} /> : null}
    </Shell>
  );
}

function DriverPay({ fleet, driverId, name, month }: { fleet: OwnFleet; driverId: string; name: string; month: string }) {
  const setup = fleet.payOf(driverId);
  const [mode, setMode] = useState<PayMode>(setup.mode);
  const [monthly, setMonthly] = useState(String(setup.monthly || ""));
  const [perTrip, setPerTrip] = useState(String(setup.perTrip || ""));
  const [kind, setKind] = useState<EntryKind>("bonus");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(() => (today().startsWith(month) ? today() : `${month}-01`));
  const [note, setNote] = useState("");
  const pay = useDo();
  const add = useDo();
  const mine = fleet.entries.filter((e) => e.driverId === driverId && e.month === month && e.kind in KIND_NAME).sort((a, b) => b.date.localeCompare(a.date));
  const needsMonthly = mode !== "per_trip";
  const needsTrip = mode !== "fixed";
  const salary = amountOf(monthly, true);
  const trip = amountOf(perTrip, true);
  const setProblem = (needsMonthly && (salary === null || salary < 1)) ? "Enter the monthly salary."
    : (needsTrip && (trip === null || trip < 1)) ? "Enter the pay for each trip." : "";
  const sum = amountOf(amount);
  const addProblem = sum === null ? `Enter a whole amount from ₹1 to ₹${ENTRY_MAX.toLocaleString("en-IN")}.` : note.trim().length < 3 ? "Write a short note (at least 3 letters)." : "";

  return (
    <div className="of-open">
      <h4 className="of-title">{name} · pay set-up</h4>
      <Lane icon="badge-indian-rupee" title="How this driver is paid" fieldsClass="up-three">
        <SelectSlot label="Pay type" value={mode} disabled={!fleet.canEdit || pay.busy} onChange={(v) => setMode(v as PayMode)}>
          {PAY_MODES.map((m) => <option key={m} value={m}>{PAY_MODE_LABEL[m]}</option>)}
        </SelectSlot>
        <NumSlot label="Monthly salary · ₹" value={needsMonthly ? monthly : ""} disabled={!fleet.canEdit || pay.busy || !needsMonthly} onChange={setMonthly} />
        <NumSlot label="Each trip · ₹" value={needsTrip ? perTrip : ""} disabled={!fleet.canEdit || pay.busy || !needsTrip} onChange={setPerTrip} />
      </Lane>
      {setProblem ? <p className="rb-error" role="alert">{setProblem}</p> : null}
      <Said msg={pay.msg} />
      <div className="rb-foot up-foot">
        <button type="button" disabled={!fleet.canEdit || pay.busy || !!setProblem}
          onClick={() => void pay.run(() => fleet.savePay(driverId, { mode, monthly: needsMonthly ? salary ?? 0 : 0, perTrip: needsTrip ? trip ?? 0 : 0 }), "Pay set-up saved.")}>
          {pay.busy ? "Saving…" : "Save pay set-up"}
        </button>
      </div>

      <h4 className="of-title">{name} · add a line for {month}</h4>
      <Lane icon="receipt-indian-rupee" title="New line" fieldsClass="up-three">
        <SelectSlot label="What" value={kind} disabled={!fleet.canEdit || add.busy} onChange={(v) => setKind(v as EntryKind)}>
          {MONEY_KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </SelectSlot>
        <NumSlot label="Amount · ₹" value={amount} disabled={!fleet.canEdit || add.busy} onChange={setAmount} />
        <DateSlot label="Date" value={date} disabled={!fleet.canEdit || add.busy} onChange={setDate} />
        <TextSlot label="Note" value={note} disabled={!fleet.canEdit || add.busy} onChange={setNote} placeholder="e.g. Diwali bonus" />
      </Lane>
      {addProblem && (amount || note) ? <p className="rb-error" role="alert">{addProblem}</p> : null}
      <Said msg={add.msg} />
      <div className="rb-foot up-foot">
        <button type="button" disabled={!fleet.canEdit || add.busy || !!addProblem}
          onClick={() => void add.run(async () => {
            await fleet.addEntry({ kind, driverId, amount: sum as number, date, month, note: note.trim() });
            setAmount(""); setNote("");
          }, "Line added.")}>
          {add.busy ? "Saving…" : "Add line"}
        </button>
      </div>

      {mine.length ? (
        <DataTable label={`${name} lines`} minWidth={600} hideTools>
          <thead><tr><th>DATE</th><th>WHAT</th><th className="ds-num">AMOUNT</th><th>NOTE</th><th>BY</th><th /></tr></thead>
          <tbody>
            {mine.map((e) => (
              <tr key={e.id} style={e.voided ? { opacity: 0.5, textDecoration: "line-through" } : undefined}>
                <td>{formatDate(`${e.date}T00:00:00+05:30`)}</td>
                <td>{KIND_NAME[e.kind] ?? e.kind}</td>
                <td className="ds-num">{rupees(e.amount)}</td>
                <td>{e.note || "—"}</td>
                <td>{e.byName || "—"}</td>
                <td>{e.voided ? "Cancelled" : <button type="button" className="of-link" disabled={!fleet.canEdit} onClick={() => void add.run(() => fleet.voidEntry(e.id), "Line cancelled.")}>Cancel line</button>}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : <p className="up-empty">No line yet for this month.</p>}
    </div>
  );
}
