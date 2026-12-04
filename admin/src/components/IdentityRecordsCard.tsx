import { useState } from "react";
import { ActionError, callFunction } from "../services/callables";
import { Modal } from "./Feedback";
import { Button } from "./ui";
import InfoTip from "./ui/InfoTip";

interface RecordRef { collection: "drivers" | "vehicles" | "driver_invites"; id: string; label: string }
interface Problem { type: string; kind: "licence" | "plate"; ending: string; records: RecordRef[] }
interface Report {
  dryRun: boolean; drivers: number; vehicles: number; invites: number; driversWithoutLicence: number;
  alreadyProtected: number; toProtect: number; written: number; remaining: number; problemCount: number; problems: Problem[];
}

const PROBLEM: Record<string, string> = {
  duplicate: "The same number is on more than one record",
  "cab-of-another": "A driver's own cab number is on another partner's vehicle",
  "two-numbers": "One record shows two different numbers",
  unreadable: "The number cannot be read. Check it on the record",
  "invited-twice": "Two invitations carry the same licence",
  "invited-registered": "An invitation carries a licence that is already registered",
  "held-by-another": "The number is already held by a different record",
  "record-gone": "The record was removed. Its number is still closed",
};
const WHERE: Record<RecordRef["collection"], string> = { drivers: "Driver", vehicles: "Vehicle", driver_invites: "Invitation" };

const card = "rounded-xl border border-line bg-white";
const heading = "px-4 py-3 border-b border-line text-[14px] font-bold";

/** Master only: protects the licence and vehicle numbers of records made before one-number-one-ID was enforced. */
export default function IdentityRecordsCard() {
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState<"check" | "protect" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (dryRun: boolean) => {
    setBusy(dryRun ? "check" : "protect");
    setError(null);
    try {
      setReport(await callFunction<{ dryRun: boolean }, Report>("backfillIdentityClaims", { dryRun }, 300000));
      setConfirming(false);
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "The check could not be completed.");
      setConfirming(false);
    } finally {
      setBusy(null);
    }
  };
  const left = report ? report.remaining : 0;

  return (
    <section className={card} aria-label="Existing driver and vehicle numbers">
      <h2 className={heading}>Existing driver and vehicle numbers <span className="font-medium text-muted text-[12px]">· Master only</span><InfoTip title="Existing driver and vehicle numbers" how={<>Records made before one-number-one-ID was enforced have to be protected once. <b>Check</b> only reads and lists problems.
          <b> Protect</b> saves protection entries; it changes no driver, vehicle or invitation.</>} /></h2>
      <div className="grid gap-3 px-4 py-3">
        {error ? <p className="text-[12px] font-semibold text-brand" role="alert">{error}</p> : null}
        {report ? (
          <div className="grid gap-2" role="status">
            <p className="text-[12.5px] font-semibold">
              {report.drivers} drivers · {report.vehicles} vehicles · {report.invites} invitations checked
            </p>
            <p className="text-[12.5px]">
              {report.dryRun
                ? `${report.toProtect} to protect · ${report.alreadyProtected} already protected`
                : `${report.written} protected now · ${report.alreadyProtected} were already protected${report.remaining ? ` · ${report.remaining} left: run Protect again` : ""}`}
              {report.driversWithoutLicence ? ` · ${report.driversWithoutLicence} drivers have no licence number` : ""}
            </p>
            {report.problemCount ? (
              <>
                <p className="text-[12.5px] font-semibold text-brand">
                  {report.problemCount} to look at{report.problemCount > report.problems.length ? ` (first ${report.problems.length} shown)` : ""}. Correct the records, then check again.
                </p>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {report.problems.map((p, i) => (
                    <li key={i} className="px-3 py-2">
                      <p className="text-[12.5px] font-semibold">{p.kind === "licence" ? "Licence" : "Vehicle"} ending {p.ending} · {PROBLEM[p.type] ?? p.type}</p>
                      <p className="text-[11.5px] text-muted break-all">{p.records.map((r) => `${WHERE[r.collection]}: ${r.label} (${r.id})`).join(" · ")}</p>
                    </li>
                  ))}
                </ul>
              </>
            ) : <p className="text-[12.5px] text-green-700 font-semibold">No problems found.</p>}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" icon="search" loading={busy === "check"} disabled={!!busy} onClick={() => void run(true)}>Check records</Button>
          {left > 0 ? <Button variant="primary" disabled={!!busy} onClick={() => setConfirming(true)}>Protect {left} numbers</Button> : null}
        </div>
      </div>
      {confirming ? (
        <Modal centered title="Protect existing numbers" onClose={() => setConfirming(false)} busy={busy === "protect"}
          footer={<Button variant="primary" loading={busy === "protect"} onClick={() => void run(false)}>Protect</Button>}>
          <p className="text-[12.5px]">
            Protection entries are saved for {left} numbers. No driver, vehicle or invitation is changed. A number found on two records is
            closed to new registrations and cannot be approved until you correct the records and run this again.
          </p>
        </Modal>
      ) : null}
    </section>
  );
}
