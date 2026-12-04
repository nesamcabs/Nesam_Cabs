import type { ReactNode } from "react";
import type { Booking } from "../../types";
import { ATTENTION_LABEL, FAILURE_LABEL, LATE_ARRIVAL_LABEL, attentionOf, claimCutoffMs, commitmentOf, graceMinutesFor, millisOf, type BookingRules, type FailureKind } from "../../domain/bookingRules";
import { refDateTime, rupee } from "../../domain/officeStage";
import { tripTypesText } from "../../domain/publishing";
import { reportingText } from "./ReportingTime";
import InfoTip from "../ui/InfoTip";

type Doc = Record<string, any>;
const at = (v: unknown) => { const ms = millisOf(v); return ms === null ? "" : refDateTime(new Date(ms)); };
const SOURCE: Record<string, string> = { accepted: "Accepted by the partner", bid: "Won by bid", office: "Assigned by the office (no automatic penalty)" };

/**
 * Booking Details → Booking rules & outcome: the claim cutoff, any Needs Attention reason, the partner commitment with the terms
 * frozen when it was made, the last partner failure, the penalty applied (amount and liable party) and how the booking closed.
 * Read only; every value is the one the server stored.
 */
export default function BookingRulesPanel({ booking, rules, nowMs }: { booking: Booking; rules: BookingRules; nowMs: number }) {
  const b = booking as Booking & Doc;
  const cutoff = claimCutoffMs(b, rules);
  const attention = attentionOf(b, rules, nowMs);
  const c = commitmentOf(b);
  const failure = b.lastFailure as Doc | undefined;
  const penalty = b.penaltyApplied as Doc | undefined;
  const cancel = b.cancellation as Doc | undefined;
  const rows: [string, ReactNode][] = [
    ["Reporting time", reportingText(booking, rules) || "No valid pickup time"],
    ["Claim cutoff", cutoff === null ? "No valid pickup time" : `${refDateTime(new Date(cutoff))}${b.claimCutoffAt ? " · fixed when published" : ` · pickup + ${graceMinutesFor(rules, b)} min`}`],
    ["Needs attention", attention ? ATTENTION_LABEL[attention] : "No"],
  ];
  if (c) {
    const t = c.terms;
    rows.push(
      ["Partner commitment", `${c.partyName || c.partyId} (${c.party}) · ${SOURCE[c.source] ?? c.source} · ${at((b.partnerCommitment as Doc).at) || refDateTime(new Date(c.atMs))}`],
      ["Terms when committed", [
        ...(c.party === "vendor" ? [`Assignment missed: ${t.assignmentMissedPenalty > 0 ? rupee(t.assignmentMissedPenalty) : "no penalty"}`] : []),
        `No-show: ${t.noShowPenalty > 0 ? rupee(t.noShowPenalty) : "no penalty"}`,
        `Cancellation charges ${t.cancellationCharges ? "on" : "off"}`,
        t.lateArrival ? `Late arrival: ${rupee(Number(t.lateArrival.amount))} after the reporting time (${tripTypesText(t.lateArrival.tripTypes)})` : "Late arrival: no penalty",
        c.party === "driver" ? `Driver no-show wait ${t.driverNoShowWaitMinutes ? `${t.driverNoShowWaitMinutes} min` : "not configured"}` : `Deadline ${t.vendorDeadlineConfigured ? "configured" : "not configured"}`,
      ].join(" · ")],
    );
    if (b.assignBy) rows.push(["Assign driver & cab by", at(b.assignBy)]);
  }
  if (failure) {
    rows.push(["Last partner failure", `${String(failure.label || FAILURE_LABEL[failure.kind as FailureKind] || failure.kind)} · ${failure.partyName || failure.partyId} (${failure.party}) · ${at(failure.at)}`]);
    rows.push(["Failure detail", `${String(failure.detail || "")}${failure.outcome ? ` → ${failure.outcome === "republished" ? "republished" : failure.outcome === "cancelled" ? "closed after the cutoff" : "sent for reassignment"}` : ""}${failure.byName ? ` · by ${failure.byName}` : ""}`]);
  }
  if (penalty) rows.push(["Penalty applied", `${rupee(Number(penalty.amount))} · liable: ${penalty.partyName || penalty.partyId} (${penalty.party}) · ${penalty.failure === "late_arrival" ? LATE_ARRIVAL_LABEL : FAILURE_LABEL[penalty.failure as FailureKind] ?? penalty.failure} · ${at(penalty.at)}`]);
  const from = (km: unknown) => (typeof km === "number" ? `${km} km from the pickup` : "location not received");
  if (b.reachedPickupAt && !b.reachedPickupOverride) rows.push(["Reached pickup", `${at(b.reachedPickupAt)} · ${from(b.reachedPickupDistanceKm)}`]);
  const missing = b.driverMissingReport as Doc | undefined;
  if (missing) rows.push(["Customer's report", `Driver is not here · ${at(missing.at)}${missing.stage === "Reached Pickup" ? " · driver had marked Reached pickup" : ""}`]);
  const noShow = b.customerNoShow as Doc | undefined;
  if (noShow) rows.push(["Customer not here", `Closed by the driver · ${at(noShow.at)} · ${from(noShow.location?.distanceKm)} · ${noShow.calledCustomer ? "called the customer" : "no call recorded"} · ${Number(noShow.charge) > 0 ? `charge ${rupee(Number(noShow.charge))}` : "no charge"}`]);
  if (cancel && (b.status === "Cancelled" || b.status === "Rejected")) {
    rows.push(["Outcome", `${String(cancel.outcome || (b.status === "Rejected" ? "Rejected" : "Cancelled"))} · by ${cancel.cancelledBy?.name || cancel.cancelledBy?.type || "—"} · ${at(cancel.at || b.cancelledAt)}`]);
    if (cancel.reason) rows.push(["Outcome reason", String(cancel.reason)]);
  }
  return (
    <section className="ds-panel ds-panel-pad">
      <div className="bkx-head flex mb-3">
        <h2 className="text-[17px] font-bold text-ink" style={{ fontFamily: "var(--font-display)" }}>Booking rules &amp; outcome<InfoTip title="Booking rules & outcome" how={<>From Service &amp; Fare Settings → Rules &amp; penalties · times in IST</>} /></h2>
      </div>
      <dl className="ds-facts" data-cols={2}>
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v === "" || v === null || v === undefined ? "—" : v}</dd></div>)}
      </dl>
    </section>
  );
}
