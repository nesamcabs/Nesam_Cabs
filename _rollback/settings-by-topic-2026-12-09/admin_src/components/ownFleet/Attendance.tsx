import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../../services/firebase";
import { MonthField } from "../DateTimePicker";
import { MARKS, MARK_LABEL, MARK_LETTER, daysOfMonth, type Entry, type Mark } from "../../domain/ownFleet";
import { displayName } from "../../utils/displayFormat";
import { isoDateIST, toDate } from "../../utils/time";
import { Said, Shell, useDo } from "./bits";
import { doneDay, today, type OwnFleet } from "./useOwnFleet";

/** Tap order of a day: nothing, Present, Absent, Leave, nothing again. */
const NEXT: (Mark | null)[] = [null, ...MARKS];
const nextMark = (m: Mark | null): Mark | null => NEXT[(NEXT.indexOf(m) + 1) % NEXT.length];

/** Updates → Own Attendance: a month grid of the own drivers. A red dot shows a day the driver worked (a trip or a duty); the office marks the day. */
export default function Attendance({ fleet }: { fleet: OwnFleet }) {
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [shiftDays, setShiftDays] = useState<Map<string, Set<string>>>(new Map());
  const { busy, msg, run } = useDo();
  const days = useMemo(() => daysOfMonth(month), [month]);

  // Local duties started by the own drivers. Only staff with the payout right may read them; without it the grid shows trips only.
  useEffect(() => {
    if (!fleet.vendorId) return undefined;
    return onSnapshot(query(collection(db, "local_shifts"), where("vendorId", "==", fleet.vendorId)), (snap) => {
      const m = new Map<string, Set<string>>();
      for (const d of snap.docs) {
        const s = d.data();
        const at = toDate(s.startedAt);
        if (!at || typeof s.driverId !== "string") continue;
        (m.get(s.driverId) ?? m.set(s.driverId, new Set()).get(s.driverId)!).add(isoDateIST(at));
      }
      setShiftDays(m);
    }, () => setShiftDays(new Map()));
  }, [fleet.vendorId]);

  const worked = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const add = (id: string, day: string) => { if (day) (m.get(id) ?? m.set(id, new Set()).get(id)!).add(day); };
    for (const b of fleet.trips) if (b.assignedDriverId) add(b.assignedDriverId, doneDay(b));
    for (const [id, set] of shiftDays) for (const day of set) add(id, day);
    return m;
  }, [fleet.trips, shiftDays]);

  const marks = useMemo(() => {
    const m = new Map<string, Entry>();
    for (const e of fleet.live) if (e.kind === "attendance" && e.driverId && e.month === month) m.set(`${e.driverId}|${e.date}`, e);
    return m;
  }, [fleet.live, month]);

  const mark = (driverId: string, date: string) => {
    const old = marks.get(`${driverId}|${date}`);
    const to = nextMark(old?.mark ?? null);
    void run(async () => {
      if (old) await fleet.voidEntry(old.id);
      if (to) await fleet.addEntry({ kind: "attendance", driverId, date, month, amount: 0, mark: to, note: MARK_LABEL[to] });
    }, to ? `${MARK_LABEL[to]} saved.` : "Mark removed.");
  };

  return (
    <Shell fleet={fleet} title="Own Attendance"
      toolbar={<label>Month <MonthField label="Month" clearable={false} value={month} onChange={setMonth} /></label>}
      info={{
        what: "A month of days for each own driver: Present, Absent (unpaid) or Leave (paid).",
        how: "Tap a day to go Present → Absent → Leave → clear. A red dot shows the driver finished a trip or started a duty that day, as a hint. Absent days are the only days Own Payroll cuts from the salary.",
        caution: "Duty days need the payout right to be read; without it only trips give the red dot.",
      }}>
      <Said msg={msg} />
      {fleet.ownDrivers.length ? (
        <div className="of-grid">
          <table>
            <thead>
              <tr>
                <th className="of-who">Driver</th>
                {days.map((d) => <th key={d}>{Number(d.slice(8))}</th>)}
                <th className="of-total">P / A / L</th>
                <th className="of-total">Worked</th>
              </tr>
            </thead>
            <tbody>
              {fleet.ownDrivers.map((drv) => {
                const set = worked.get(drv.id);
                const count = (m: Mark) => days.filter((d) => marks.get(`${drv.id}|${d}`)?.mark === m).length;
                return (
                  <tr key={drv.id}>
                    <td className="of-who">{displayName(drv.name) || "No name"}</td>
                    {days.map((d) => {
                      const m = marks.get(`${drv.id}|${d}`)?.mark;
                      return (
                        <td key={d}>
                          <button type="button" className="of-cell" data-mark={m} data-worked={set?.has(d) ? "true" : undefined} disabled={!fleet.canEdit || busy}
                            aria-label={`${displayName(drv.name)} ${d}: ${m ? MARK_LABEL[m] : "not marked"}`} onClick={() => mark(drv.id, d)}>
                            {m ? MARK_LETTER[m] : "·"}
                          </button>
                        </td>
                      );
                    })}
                    <td className="of-total">{count("present")} / {count("absent")} / {count("leave")}</td>
                    <td className="of-total">{days.filter((d) => set?.has(d)).length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="up-empty">No own driver yet. Choose the account on the NESAM Own Fleet page.</p>}
      <div className="of-legend"><span><b>P</b> Present</span><span><b>A</b> Absent, no pay</span><span><b>L</b> Leave, paid</span><span>● red dot: a trip or duty that day</span></div>
    </Shell>
  );
}
