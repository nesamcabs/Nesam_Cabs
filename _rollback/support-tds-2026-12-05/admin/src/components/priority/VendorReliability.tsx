import { useCallback, useEffect, useState } from "react";
import { Notice } from "../FormKit";
import { Button } from "../ui";
import { ActionError } from "../../services/callables";
import { getVendorReliability, reliabilityRateText, reliabilityScoreText, type VendorReliabilityResult } from "../../services/priorityService";
import InfoTip from "../ui/InfoTip";

const msg = (e: unknown, f: string) => (e instanceof ActionError || e instanceof Error ? e.message || f : f);

/** Vendors → Vendor profile → Vendor Reliability: the score, both rates and the records behind each. */
export function VendorReliabilityPanel({ vendorId }: { vendorId: string }) {
  const [data, setData] = useState<VendorReliabilityResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    setData(null);
    getVendorReliability(vendorId).then(setData).catch((e) => setError(msg(e, "Nesam Partner reliability could not be loaded.")));
  }, [vendorId]);
  useEffect(load, [load]);

  return (
    <section className="grid gap-2 mt-5 pt-4 border-t border-line" aria-label="Nesam Partner Reliability">
      <h3 className="text-[14px] font-bold text-ink">Nesam Partner reliability <span className="text-[12px] font-normal text-muted">· last {data?.windowDays ?? 30} days</span></h3>
      {error ? <><Notice tone="error">{error}</Notice><div><Button size="sm" icon="refresh-cw" onClick={load}>Try again</Button></div></>
        : !data ? <p className="text-[12px] text-muted">Loading reliability…</p>
        : (
          <>
            <dl className="ds-facts" data-cols={3}>
              <div><dt>Reliability score</dt><dd>{reliabilityScoreText(data.score)}</dd></div>
              <div><dt>Duty completion · 60%</dt><dd>{reliabilityRateText(data.completion.rate)}<small className="block text-muted">{data.completion.good} completed of {data.completion.total} record{data.completion.total === 1 ? "" : "s"}</small></dd></div>
              <div><dt>On-time driver assignment · 40%</dt><dd>{reliabilityRateText(data.onTime.rate)}<small className="block text-muted">{data.onTime.good} on time of {data.onTime.total} record{data.onTime.total === 1 ? "" : "s"}</small></dd></div>
            </dl>
            <div className="inf-line inf-line--note"><span>How this works</span><InfoTip title="How the rates are counted" how={<>Each rate needs {data.minRecords ?? 5} record{(data.minRecords ?? 5) === 1 ? "" : "s"}. Cancellations by the customer or NESAM are not counted. On-time assignment counts only duties the Nesam partner had to give a driver itself. Priority Dispatch ranking starts a rate without enough records at {data.startScore ?? 75} / 100 (ranking value now: {data.rankingScore.toFixed(2)}).</>} /></div>
          </>
        )}
    </section>
  );
}
