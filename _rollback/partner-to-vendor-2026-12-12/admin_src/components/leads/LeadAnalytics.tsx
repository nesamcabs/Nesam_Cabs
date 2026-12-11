// Funnel and recovery figures for the chosen dates, brand and trip type, with the counting rules behind their ⓘ.
import { useEffect, useState } from "react";
import InfoTip from "../ui/InfoTip";
import { Notice } from "../FormKit";
import { getLeadAnalytics, type LeadAnalytics as Report, type LeadFilters } from "../../services/leadService";
import { ActionError } from "../../services/callables";
import { BRAND_NAME } from "../../domain/leadSettingsHelp";
import { rupees } from "./leadFormat";

const STEPS: [string, string][] = [
  ["visit", "Visitors"], ["location", "Location searches"], ["fareSearch", "Fare searches"], ["login", "Login completed"],
  ["fareShown", "Fare viewed"], ["vehicle", "Vehicle selected"], ["review", "Booking review"], ["booking", "Booking completed"],
];

export default function LeadAnalytics({ filters, refresh }: { filters: LeadFilters; refresh: number }) {
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const key = JSON.stringify(filters);
  useEffect(() => {
    let live = true;
    setError("");
    getLeadAnalytics(JSON.parse(key) as LeadFilters)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof ActionError ? e.message : "The figures could not be loaded."));
    return () => { live = false; };
  }, [key, refresh]);

  if (error) return <div className="cl-pad"><Notice tone="error">{error}</Notice></div>;
  if (!data) return <p className="cl-empty">Loading…</p>;
  const top = Math.max(1, ...STEPS.map(([k]) => data.funnel[k] ?? 0));
  const figure = (label: string, v: string | number, rule: string) => (
    <div className="cl-metric" key={label}><span>{label}<InfoTip title={label} how={rule} /></span><b>{v}</b></div>
  );
  const table = (title: string, groups: Record<string, Record<string, number>>, name: (k: string) => string) => (
    <section className="cl-section">
      <h3>{title}</h3>
      <div className="cl-scroll">
        <table className="cl-table">
          <thead><tr><th>{title === "By website" ? "Website" : "Trip type"}</th>{STEPS.map(([k, label]) => <th key={k}>{label}</th>)}</tr></thead>
          <tbody>
            {Object.entries(groups).map(([g, counts]) => <tr key={g}><td>{name(g)}</td>{STEPS.map(([k]) => <td key={k}>{counts[k] ?? 0}</td>)}</tr>)}
            {!Object.keys(groups).length ? <tr><td colSpan={STEPS.length + 1} className="cl-empty">No activity in these dates.</td></tr> : null}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <>
      <section className="cl-section">
        <h3>Booking funnel<InfoTip title="Booking funnel" how="Each website visit counts once at each step, on the day the visit began. A visitor is a visit, not a person. With a trip type chosen, counts start where the trip type was known." /></h3>
        {STEPS.map(([k, label], i) => {
          const v = data.funnel[k] ?? 0;
          const before = i ? data.funnel[STEPS[i - 1]![0]] ?? 0 : 0;
          return (
            <div className="cl-funnel" key={k}>
              <span>{label}</span>
              <span className="cl-track"><span style={{ width: `${(v / top) * 100}%` }} /></span>
              <span>{v}{i && before > v ? ` · ${Math.round((1 - v / before) * 100)}% drop` : ""}</span>
            </div>
          );
        })}
      </section>
      <div className="cl-metrics">
        {figure("Conversion rate", `${data.conversionRate}%`, "Visits that ended in a booking ÷ all visits.")}
        {figure("Abandoned leads", data.abandoned, "Leads that reached vehicle or review and then stayed quiet for the abandoned timeout.")}
        {figure("Recovered bookings", data.recoveredCount, "Booked after staff contacted an abandoned or callback lead, inside the recovery window. One booking credits one lead.")}
        {figure("Returned without staff", data.selfReturned, "Abandoned leads that booked with no staff contact. Not counted as recovered.")}
        {figure("Recovery rate", `${data.recoveryRate}%`, "Recovered abandoned leads ÷ abandoned leads.")}
        {figure("Callback requests", data.callbacks, "Leads in these dates that asked to be called.")}
        {figure("Callback conversion", `${data.callbackConversion}%`, "Callback leads that booked ÷ callback leads.")}
        {figure("Recovered revenue", rupees(data.recoveredRevenue), "Fare of recovered bookings whose trip is Completed. Nothing else is counted.")}
        {figure("Potential value", rupees(data.potentialRevenue), "Last quoted fare of leads still open. An estimate, not revenue.")}
      </div>
      {table("By website", data.byBrand, (k) => BRAND_NAME[k] ?? k)}
      {table("By trip type", data.byTrip, (k) => (k === "unknown" ? "Not chosen yet" : k.replace(/([a-z])([A-Z])/g, "$1 $2")))}
      <section className="cl-section">
        <h3>Staff follow-up</h3>
        <div className="cl-scroll">
          <table className="cl-table">
            <thead><tr><th>Staff</th><th>Assigned</th><th>Contacted</th><th>Booked</th><th>Overdue</th></tr></thead>
            <tbody>
              {data.staff.map((s) => <tr key={s.name}><td data-no-translate>{s.name}</td><td>{s.assigned}</td><td>{s.contacted}</td><td>{s.converted}</td><td>{s.overdue}</td></tr>)}
              {!data.staff.length ? <tr><td colSpan={5} className="cl-empty">No assigned leads in these dates.</td></tr> : null}
            </tbody>
          </table>
        </div>
        {data.capped ? <p className="cl-note">Lead figures cover the newest 2,000 leads of these dates.</p> : null}
      </section>
    </>
  );
}
