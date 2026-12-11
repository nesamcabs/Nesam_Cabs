// Operations → Customer Leads: one page, ten views as tabs. The server decides what each Staff ID sees and may do.
import { useCallback, useEffect, useState } from "react";
import Button from "../components/ui/Button";
import PageHeader from "../components/ui/PageHeader";
import SearchSelect from "../components/ui/SearchSelect";
import { DateField } from "../components/DateTimePicker";
import { Notice } from "../components/FormKit";
import LeadPopup from "../components/leads/LeadPopup";
import LeadSettings from "../components/leads/LeadSettings";
import LeadAnalytics from "../components/leads/LeadAnalytics";
import { ago, dateTime, dayEnd, dayStart, routeText, rupees } from "../components/leads/leadFormat";
import { exportLeadReport, getLeadBoard, type LeadBoard, type LeadFilters, type LeadRow, type LeadView } from "../services/leadService";
import { ActionError } from "../services/callables";
import { BRAND_NAME } from "../domain/leadSettingsHelp";
import { exportRows } from "../utils/exportData";
import "../styles/customerLeads.css";

type Tab = LeadView | "analytics" | "settings";
const TABS: [Tab, string][] = [
  ["overview", "Leads Overview"], ["live", "Live Customer Activity"], ["fare", "Fare Enquiries"], ["incomplete", "Incomplete Bookings"],
  ["callbacks", "Callback Requests"], ["payments", "Payment Assistance"], ["followups", "Follow-ups"], ["converted", "Converted Leads"],
  ["analytics", "Analytics & Reports"], ["settings", "Lead Settings & Controls"],
];
const STAGES: [string, string][] = [
  ["searching", "Searching Ride"], ["fare_enquiry", "Fare Enquiry"], ["logged_in_not_booked", "Logged In — Not Booked"], ["vehicle_selected", "Vehicle Selected"],
  ["review", "Booking Review"], ["incomplete", "Booking Incomplete"], ["abandoned", "Abandoned Booking"],
];
const STATUSES = ["New", "Follow-up Pending", "Follow-up Scheduled", "Contacted", "Interested", "Not Interested", "Closed"];
const TRIPS = ["One Way", "Round Trip", "Local Rental", "Airport Taxi", "Multicity"];
const PAYMENT: Record<string, string> = { not_started: "Payment not started", pending: "Verification pending", failed: "Failed attempt" };

export default function CustomerLeads({ onOpenBooking, onNavigate }: { onOpenBooking: (bookingId: string) => void; onNavigate: (page: string, tab?: string) => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [filters, setFilters] = useState<LeadFilters>({});
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [board, setBoard] = useState<LeadBoard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  const query: LeadFilters = { ...filters, from: dayStart(from), to: dayEnd(to) };
  const key = JSON.stringify(query);
  const isList = tab !== "analytics" && tab !== "settings";

  const load = useCallback(async (view: LeadView, q: string) => {
    setLoading(true);
    try {
      setBoard(await getLeadBoard(view, JSON.parse(q) as LeadFilters));
      setError("");
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "The leads could not be loaded. Check the connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isList) void load(tab as LeadView, key);
  }, [tab, key, refresh, isList, load]);

  // Only the live view refreshes by itself, once a minute and only while this window is in front.
  useEffect(() => {
    if (tab !== "live") return undefined;
    const id = window.setInterval(() => document.visibilityState === "visible" && setRefresh((n) => n + 1), 60000);
    return () => window.clearInterval(id);
  }, [tab]);

  const data = board && board.view === tab ? board : null;
  const now = data?.now ?? Date.now();
  const rights = board?.rights;

  const pick = (name: keyof LeadFilters, label: string, options: [string, string][]) => (
    <label className="cl-filter">
      <span>{label}</span>
      <SearchSelect value={(filters[name] as string) ?? ""} onChange={(e) => setFilters({ ...filters, [name]: e.target.value || undefined })}>
        <option value="">All</option>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </SearchSelect>
    </label>
  );

  const exportNow = async () => {
    try {
      const { rows } = await exportLeadReport(query);
      exportRows("customer-leads",
        ["Lead", "Name", "Mobile", "Website", "Trip type", "Pickup", "Drop", "Quoted fare", "Stage", "Status", "Staff", "Booking"],
        rows.map((r) => [r.code, r.name, r.phoneMasked, BRAND_NAME[r.brand] ?? r.brand, r.tripType, r.pickup, r.drop, r.fare ?? "", r.stageLabel, r.workStatus, r.assigneeName, r.bookingCode]), "xlsx");
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "The report was not downloaded.");
    }
  };

  const view = (id: string) => <Button size="sm" onClick={() => setOpen(id)}>View</Button>;

  const leadTable = (rows: LeadRow[], converted = false) => (
    <div className="cl-scroll">
      <table className="cl-table">
        <thead>
          <tr>
            <th>Customer / Visitor</th><th>Mobile</th><th>Source</th><th>Trip type</th><th>Route</th><th>Est. fare</th>
            <th>{converted ? "Booking" : "Stage"}</th><th>{converted ? "Booked" : "Last activity"}</th><th>{converted ? "How" : "Follow-up"}</th><th>Staff</th><th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td data-no-translate>{r.name}<small>{r.code}</small></td>
              <td data-no-translate>{r.phoneMasked || "—"}{r.dnc ? <small className="cl-warn">Do Not Contact</small> : null}</td>
              <td>{BRAND_NAME[r.brand] ?? r.brand}<small>Website</small></td>
              <td>{r.tripType || "—"}</td>
              <td data-no-translate>{routeText(r)}</td>
              <td>{rupees(r.fare)}</td>
              <td>
                {converted
                  ? <button type="button" className="cl-link" onClick={() => onOpenBooking(r.bookingId)}>{r.bookingCode}</button>
                  : <span className="cl-tag">{r.stageLabel}</span>}
                {!converted && r.assistance ? <small>Asked for a call</small> : null}
              </td>
              <td>{converted ? dateTime(r.convertedMs) : <>{r.active ? <i className="cl-dot" aria-label="Active" /> : null}{ago(r.lastActivityMs, now)}</>}</td>
              <td>
                {converted
                  ? r.recoveredBy === "staff" ? "Recovered by staff" : r.recoveredBy === "self" ? "Returned without staff" : "Direct"
                  : <>{r.workStatus}{r.nextFollowUpMs ? <small className={r.overdue ? "cl-warn" : ""}>{r.overdue ? "Overdue · " : ""}{dateTime(r.nextFollowUpMs)}</small> : null}</>}
              </td>
              <td data-no-translate>{r.assigneeName || "—"}</td>
              <td>{view(r.id)}</td>
            </tr>
          ))}
          {!rows.length ? <tr><td colSpan={11} className="cl-empty">Nothing here for these filters.</td></tr> : null}
        </tbody>
      </table>
      {data?.more ? <p className="cl-note">Showing the newest 300. Narrow the dates to see older ones.</p> : null}
    </div>
  );

  const metrics = data?.metrics;
  const metric = (label: string, v: string | number) => <div className="cl-metric" key={label}><span>{label}</span><b>{v}</b></div>;

  return (
    <div className="cl">
      <PageHeader title="Customer Leads" />
      <div className="cl-sheet">
        <div className="cl-tabs" role="tablist" aria-label="Customer Leads views">
          {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}
        </div>

        {board && !board.enabled && tab !== "settings" ? (
          <div className="cl-pad"><Notice tone="info">Customer Leads is switched off, so no new activity is recorded. Turn it on in Lead Settings &amp; Controls.</Notice></div>
        ) : null}
        {error ? <div className="cl-pad"><Notice tone="error">{error}</Notice></div> : null}

        {tab !== "settings" ? (
          <div className="cl-filters">
            {tab !== "live" ? (
              <>
                <DateField label="From date" value={from} onChange={setFrom} />
                <DateField label="To date" value={to} onChange={setTo} />
              </>
            ) : null}
            {pick("brand", "Source", Object.entries(BRAND_NAME))}
            {tab !== "payments" ? pick("trip", "Trip type", TRIPS.map((t) => [t, t])) : null}
            {isList && tab !== "payments" ? pick("customer", "Customer", [["signed", "Signed in"], ["guest", "Visitor"]]) : null}
            {isList && tab !== "live" && tab !== "payments" ? (
              <>
                {pick("stage", "Booking stage", STAGES)}
                {pick("workStatus", "Follow-up status", STATUSES.map((t) => [t, t]))}
                {pick("assigneeId", "Assigned staff", [["none", "Not assigned"], ...(board?.staff ?? []).map((s) => [s.uid, s.name] as [string, string])])}
                {pick("consent", "Contact consent", [["yes", "Callback consent given"], ["no", "No consent"]])}
              </>
            ) : null}
            <Button icon="refresh-cw" disabled={loading} onClick={() => setRefresh((n) => n + 1)}>{loading ? "Loading…" : "Refresh"}</Button>
            {rights?.export && tab === "analytics" ? <Button icon="download" onClick={() => void exportNow()}>Export leads</Button> : null}
          </div>
        ) : null}

        {tab === "settings" ? <LeadSettings /> : null}
        {tab === "analytics" ? <LeadAnalytics filters={query} refresh={refresh} /> : null}
        {isList && !data && !error ? <p className="cl-empty">Loading…</p> : null}

        {tab === "overview" && data && metrics ? (
          <>
            <div className="cl-metrics">
              {metric("Active visitors", metrics.active)}
              {metric("Guest visitors", metrics.guests)}
              {metric("Logged-in customers", metrics.signedIn)}
              {metric("Fare enquiries", metrics.fareEnquiries)}
              {metric("Incomplete bookings", metrics.incomplete)}
              {metric("Abandoned bookings", metrics.abandoned)}
              {metric("Callback requests", metrics.callbacks)}
              {metric("Pending follow-ups", metrics.followups)}
              {metric("Converted", metrics.converted)}
              {metric("Conversion rate", `${metrics.conversionRate}%`)}
            </div>
            <p className="cl-note">Visitor, fare and booking counts are from {metrics.statsFrom} to {metrics.statsTo}. Lead counts are the open leads now.</p>
            {leadTable(data.rows ?? [])}
          </>
        ) : null}

        {(tab === "fare" || tab === "incomplete") && data ? leadTable(data.rows ?? []) : null}
        {tab === "converted" && data ? leadTable(data.rows ?? [], true) : null}

        {tab === "live" && data ? (
          <div className="cl-scroll">
            <p className="cl-note">Active in the last {data.activeMinutes} minutes. Refreshes every minute.</p>
            <table className="cl-table">
              <thead><tr><th>Visitor</th><th>Source</th><th>Trip type</th><th>Route</th><th>Stage</th><th>Last activity</th><th /></tr></thead>
              <tbody>
                {(data.sessions ?? []).map((s) => (
                  <tr key={s.id}>
                    <td data-no-translate>{s.code}<small>{s.signedIn ? "Signed in" : "Guest"}</small></td>
                    <td>{BRAND_NAME[s.brand] ?? s.brand}</td>
                    <td>{s.tripType || "—"}</td>
                    <td data-no-translate>{routeText(s)}</td>
                    <td><span className="cl-tag">{s.stageLabel}</span>{s.searchingLong ? <small className="cl-warn">Searching too long</small> : null}</td>
                    <td><i className="cl-dot" aria-label="Active" />{ago(s.lastActivityMs, now)}</td>
                    <td>{s.leadId ? view(s.leadId) : null}</td>
                  </tr>
                ))}
                {!data.sessions?.length ? <tr><td colSpan={7} className="cl-empty">No one is on the websites right now.</td></tr> : null}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === "callbacks" && data ? (
          <>
            {leadTable(data.rows ?? [])}
            {data.aiTickets?.length ? (
              <section className="cl-section">
                <h3>AI chat requests (kept in Support)</h3>
                <div className="cl-scroll">
                  <table className="cl-table">
                    <thead><tr><th>Name</th><th>Mobile</th><th>Source</th><th>Question</th><th>Received</th><th /></tr></thead>
                    <tbody>
                      {data.aiTickets.map((t) => (
                        <tr key={t.id}>
                          <td data-no-translate>{t.name}</td><td data-no-translate>{t.phoneMasked || "—"}</td><td>{BRAND_NAME[t.brand] ?? t.brand}</td>
                          <td data-no-translate>{t.question}</td><td>{dateTime(t.atMs)}</td>
                          <td><Button size="sm" onClick={() => onNavigate("support")}>Open in Support</Button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}
          </>
        ) : null}

        {tab === "payments" && data ? (
          <div className="cl-scroll">
            <p className="cl-note">Check the payment in the booking before speaking about it. Do not ask a customer to pay again while verification is pending.</p>
            <table className="cl-table">
              <thead><tr><th>Booking</th><th>Customer</th><th>Mobile</th><th>Source</th><th>Route</th><th>Booking fare</th><th>Payment state</th><th>Since</th></tr></thead>
              <tbody>
                {(data.payments ?? []).map((p) => (
                  <tr key={p.bookingId}>
                    <td><button type="button" className="cl-link" onClick={() => onOpenBooking(p.bookingId)}>{p.bookingCode}</button></td>
                    <td data-no-translate>{p.name}</td><td data-no-translate>{p.phoneMasked || "—"}</td><td>{BRAND_NAME[p.brand] ?? p.brand}</td>
                    <td data-no-translate>{routeText(p)}</td><td>{rupees(p.amount)}</td><td><span className="cl-tag">{PAYMENT[p.state]}</span></td><td>{ago(p.sinceMs, now)}</td>
                  </tr>
                ))}
                {!data.payments?.length ? <tr><td colSpan={8} className="cl-empty">No booking is waiting for its online payment.</td></tr> : null}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === "followups" && data ? (
          <>
            {leadTable(data.rows ?? [])}
            {data.enquiries?.length ? (
              <section className="cl-section">
                <h3>Quick Fare follow-ups (kept on the desk)</h3>
                <div className="cl-scroll">
                  <table className="cl-table">
                    <thead><tr><th>Enquiry</th><th>Name</th><th>Route</th><th>Due</th><th>Status</th><th /></tr></thead>
                    <tbody>
                      {data.enquiries.map((e) => (
                        <tr key={e.id}>
                          <td data-no-translate>{e.id}</td><td data-no-translate>{e.name || "—"}</td><td data-no-translate>{routeText(e)}</td>
                          <td className={e.dueMs < now ? "cl-warn" : ""}>{dateTime(e.dueMs)}</td><td>{e.status}</td>
                          <td><Button size="sm" onClick={() => onNavigate("quick-fare")}>Open Quick Fare</Button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}
          </>
        ) : null}
      </div>

      {open ? <LeadPopup leadId={open} onClose={() => setOpen(null)} onChanged={() => setRefresh((n) => n + 1)} onCreateBooking={() => onNavigate("quick-fare")} /> : null}
    </div>
  );
}
