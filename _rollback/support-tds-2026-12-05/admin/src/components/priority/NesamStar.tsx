import { useCallback, useEffect, useState } from "react";
import { Notice } from "../FormKit";
import { Button } from "../ui";
import { ActionError, callFunction } from "../../services/callables";

interface Measure { key: "customer" | "onTime" | "completion" | "activity"; weight: number; percent: number | null; good: number; total: number; average?: number | null }
interface Star { kind: "driver" | "vendor"; isNew: boolean; outcomes: number; needed: number; stars: number | null; level: "diamond" | "gold" | "silver" | "watch" | null; measures: Measure[]; extraMoney?: number }

const LEVEL = { diamond: "Diamond", gold: "Gold", silver: "Silver", watch: "Watch" } as const;
const msg = (e: unknown, f: string) => (e instanceof ActionError || e instanceof Error ? e.message || f : f);

const labelOf = (m: Measure, kind: Star["kind"]) =>
  m.key === "customer" ? "Customer rating" : m.key === "completion" ? "Completed without cancelling" : m.key === "activity" ? "Duties done" : kind === "driver" ? "On-time reporting" : "Driver assigned on time";
const valueOf = (m: Measure) =>
  m.percent === null ? "Not enough data" : m.key === "customer" ? `${(m.average ?? 0).toFixed(1)} ★` : m.key === "activity" ? `${m.good} of ${m.total}` : `${m.percent}%`;
const noteOf = (m: Measure) =>
  m.key === "customer" ? `${m.total} rating${m.total === 1 ? "" : "s"} in 90 days` : m.key === "activity" ? "in 30 days" : `${m.good} of ${m.total} record${m.total === 1 ? "" : "s"}`;

/** Partner profile → NESAM Star: the one rating out of 5 the partner also sees, with the four parts behind it. */
export function NesamStarPanel({ kind, id }: { kind: "driver" | "vendor"; id: string }) {
  const [data, setData] = useState<Star | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    setData(null);
    callFunction<unknown, Star>("getNesamStar", kind === "driver" ? { driverId: id } : { vendorId: id }, 90000)
      .then(setData)
      .catch((e) => setError(msg(e, "NESAM Star could not be loaded.")));
  }, [kind, id]);
  useEffect(load, [load]);

  return (
    <section className="grid gap-2 mt-5 pt-4 border-t border-line" aria-label="NESAM Star">
      <h3 className="text-[14px] font-bold text-ink">
        NESAM Star
        {data ? <span className="ml-2 text-[#d6152c]">★ {data.stars === null ? "New" : data.stars.toFixed(1)}{data.level ? ` · ${LEVEL[data.level]}` : ""}</span> : null}
      </h3>
      {error ? <><Notice tone="error">{error}</Notice><div><Button size="sm" icon="refresh-cw" onClick={load}>Try again</Button></div></>
        : !data ? <p className="text-[12px] text-muted">Loading NESAM Star…</p>
        : (
          <>
            <dl className="ds-facts" data-cols={2}>
              {data.measures.map((m) => (
                <div key={m.key}>
                  <dt>{labelOf(m, data.kind)} · {m.weight}%</dt>
                  <dd>{valueOf(m)}<small className="block text-muted">{noteOf(m)}</small></dd>
                </div>
              ))}
            </dl>
            {data.extraMoney ? <p className="text-[12px] font-bold text-[#d6152c]">Extra money complaints (90 days): {data.extraMoney}. See Driver ratings → Extra money.</p> : null}
            <p className="text-[11px] text-faint">
              {data.isNew ? `A star is shown after ${data.needed} duties (${data.outcomes} so far). ` : ""}
              Customer and NESAM cancellations, and cancellations inside the grace time, are not counted. It does not change who is offered a duty.
            </p>
          </>
        )}
    </section>
  );
}
