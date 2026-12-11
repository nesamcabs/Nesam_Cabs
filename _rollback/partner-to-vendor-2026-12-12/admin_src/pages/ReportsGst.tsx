import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react";
import type { Invoice } from "../types";
import { subscribeToCollection, subscribeInvoices, subscribeSettings } from "../services/adminFirestoreService";
import { companyFromSettings } from "../services/invoiceService";
import { documentCounts, documentKind, gstTotals, isSalesDocument, placeSummary, signOf, supplyOf } from "../domain/gstLedger";
import { listCommissionInvoices, type CommissionInvoice } from "../services/commissionInvoiceService";
import { isValidGstin } from "../domain/gstin";
import { addRegisterEntry, subscribeRegister, today, type RegisterEntry } from "../services/accountsService";
import { useBookings, useDrivers, useVendors } from "../hooks/useOfficeData";
import { bookingPartnerCode } from "../utils/partnerCode";
import { useCan } from "../components/AccessContext";
import { Modal, Toast, useToast } from "../components/Feedback";
import { Badge, Button, DataTable, PageHeader } from "../components/ui";
import { StageBar } from "../components/ui/ListKit";
import { TaxPaymentForm } from "../components/accounts/RegisterForms";
import { exportRows, type Cell } from "../utils/exportData";
import { money as rupee } from "../utils/displayFormat";
import { paymentOf } from "../domain/bookingFlow";
import { bookingPickupDate, isoDateIST } from "../utils/time";
import ReportsAnalytics from "./ReportsAnalytics";
import { DateField } from "../components/DateTimePicker";
import { displayName } from "../utils/displayFormat";
import InfoTip from "../components/ui/InfoTip";
import "../styles/reports.css";

type Top = "GST Reports" | "GST Payment History" | "Income Tax Reports" | "Business analytics";
type Inner = "Sales register" | "State-wise" | "Commission invoices" | "Purchases & ITC" | "GSTR working" | "Filing record";
type ItTab = "Overview" | "Revenue" | "Expenses" | "Partner payouts" | "Tax payments" | "Documents & reconciliation";

/** "2026-27" for a date in Apr 2026 – Mar 2027. */
const fyOf = (iso: string) => { const y = Number(iso.slice(0, 4)); const m = Number(iso.slice(5, 7)); const s = m >= 4 ? y : y - 1; return `${s}-${String((s + 1) % 100).padStart(2, "0")}`; };
const monthsOf = (fy: string) => { const s = Number(fy.slice(0, 4)); return Array.from({ length: 12 }, (_, i) => { const m = ((i + 3) % 12) + 1; return `${m >= 4 ? s : s + 1}-${String(m).padStart(2, "0")}`; }); };
const QUARTERS = ["Q1 Apr–Jun", "Q2 Jul–Sep", "Q3 Oct–Dec", "Q4 Jan–Mar"] as const;
/** "Dec 2026" for "2026-12". Display only. */
const monthText = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleString("en-IN", { month: "short", year: "numeric" });

/** Master Admin Reports & GST: GST working reports, verified tax payments and Income Tax preparation. */
export default function ReportsGst({ initialTab, onNavigate }: { initialTab?: string; onNavigate: (p: string, tab?: string) => void }) {
  // Agent shares by booking, for the partner payouts workbook.
  const [agentRows, setAgentRows] = useState<{ id: string; split?: { agent?: number } }[]>([]);
  useEffect(() => subscribeToCollection<{ id: string; split?: { agent?: number } }>("agent_bookings", setAgentRows, () => setAgentRows([])), []);
  const agentShareOf = new Map(agentRows.map((r) => [r.id, Number(r.split?.agent) || 0]));
  const [top, setTop] = useState<Top>(["GST Reports", "GST Payment History", "Income Tax Reports", "Business analytics"].includes(initialTab ?? "") ? (initialTab as Top) : "GST Reports");
  const [inner, setInner] = useState<Inner>("Sales register");
  const [it, setIt] = useState<ItTab>("Overview");
  const now = today();
  const [fy, setFy] = useState(fyOf(now));
  const [cycle, setCycle] = useState<"Monthly" | "Quarterly">("Monthly");
  const [month, setMonth] = useState(now.slice(0, 7));
  const [quarter, setQuarter] = useState<string>(QUARTERS[Math.floor(((Number(now.slice(5, 7)) + 8) % 12) / 3)]);
  const [period, setPeriod] = useState({ fy, cycle, month, quarter });
  const [form, setForm] = useState<"GSTR-1" | "GSTR-3B">("GSTR-3B");
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [register, setRegister] = useState<RegisterEntry[]>([]);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [sheet, setSheet] = useState<"tax" | "filing" | null>(null);
  const bookings = useBookings().rows ?? [];
  const vendorRows = useVendors().rows;
  const driverRows = useDrivers().rows;
  const vendorById = useMemo(() => new Map((vendorRows ?? []).map((v) => [v.id, v])), [vendorRows]);
  const driverById = useMemo(() => new Map((driverRows ?? []).map((d) => [d.id, d])), [driverRows]);
  const canFinance = useCan("finance");
  const { toast, show } = useToast(6000);
  useEffect(() => { const u = [subscribeInvoices(setInvoices, () => undefined), subscribeRegister(setRegister, () => undefined), subscribeSettings((s) => setSettings(s || {}))]; return () => u.forEach((x) => x()); }, []);
  const company = companyFromSettings(settings);
  const gstinOk = isValidGstin(company.gstin);
  const fys = Array.from({ length: 4 }, (_, i) => { const s = Number(fyOf(now).slice(0, 4)) - 2 + i; return `${s}-${String((s + 1) % 100).padStart(2, "0")}`; });

  // Months in the generated period.
  const periodMonths = useMemo(() => {
    const ms = monthsOf(period.fy);
    if (period.cycle === "Monthly") return [period.month];
    const q = QUARTERS.indexOf(period.quarter as (typeof QUARTERS)[number]);
    return ms.slice(q * 3, q * 3 + 3);
  }, [period]);
  const periodLabel = period.cycle === "Monthly" ? period.month : `${period.fy} ${period.quarter}`;
  const inPeriod = (iso: string) => periodMonths.some((m) => iso.startsWith(m));
  const sales = invoices.filter((i) => isSalesDocument(i) && inPeriod(i.invoiceDate || ""));
  const purchases = register.filter((r) => (r.kind === "expense" || r.kind === "supplier_bill") && inPeriod(r.date));
  const totals = gstTotals(sales);
  const eco = gstTotals(sales, (i) => i.eco95 === true);
  const b2b = gstTotals(sales, (i) => supplyOf(i) === "B2B");
  const b2c = gstTotals(sales, (i) => supplyOf(i) === "B2C");
  // Commission invoices dated in this period (server-only records, so they are fetched rather than subscribed).
  const [commission, setCommission] = useState<CommissionInvoice[]>([]);
  const [commissionError, setCommissionError] = useState("");
  const monthsKey = periodMonths.join(",");
  useEffect(() => {
    let on = true;
    setCommission([]); setCommissionError("");
    listCommissionInvoices(monthsKey.split(","), "issued")
      .then((r) => { if (on) setCommission(r.invoices.filter((i) => i.invoiceStatus === "Issued")); })
      .catch(() => { if (on) setCommissionError("Commission invoices could not be read, so they are not in these totals."); });
    return () => { on = false; };
  }, [monthsKey]);
  const commissionSum = (k: "taxableAmount" | "cgst" | "sgst" | "utgst" | "igst" | "totalTax" | "grandTotal") => Math.round(commission.reduce((s, i) => s + (Number(i[k]) || 0), 0) * 100) / 100;
  const commissionTax = commissionSum("totalTax");
  const signed = (i: Invoice, v: number | undefined) => signOf(i) * (Number(v) || 0);
  const itc = purchases.filter((r) => r.itcStatus === "Eligible").reduce((s, r) => s + (r.tax ?? 0), 0);
  const outputTax = totals.totalTax + commissionTax;
  // Tax under s.9(5) is paid in cash: input tax credit is not set off against it.
  const netPayable = Math.max(0, outputTax - eco.totalTax - itc) + Math.max(0, eco.totalTax);
  const gstPaid = register.filter((r) => r.kind === "tax" && r.taxType === "GST" && periodMonths.includes(r.period ?? ""));
  const discharged = gstPaid.filter((r) => r.purpose === "Liability discharged").reduce((s, r) => s + (r.liabilitySettled ?? r.amount), 0);
  const filings = register.filter((r) => r.kind === "filing" && r.period === periodLabel);
  const filed = (f: string) => filings.find((r) => r.description === f);

  const salesRows: Cell[][] = sales.map((i) => [i.invoiceNumber, documentKind(i), i.invoiceDate, i.customerSnapshot?.name ?? "", i.customerSnapshot?.gstin ?? "", supplyOf(i), i.placeOfSupply ?? "", i.eco95 ? "Yes" : "", signed(i, i.taxableAmount), signed(i, i.cgst), signed(i, i.sgst), signed(i, i.utgst), signed(i, i.igst), signed(i, i.grandTotal)]);
  const salesHeaders = ["Document", "Type", "Date", "Customer", "GSTIN", "Supply", "Place of supply", "9(5)", "Taxable", "CGST", "SGST", "UTGST", "IGST", "Total"];
  const purchaseRows: Cell[][] = purchases.map((r) => [r.reference ?? "", r.date, r.payee ?? "", r.gstin ?? "", r.taxable ?? r.amount, r.tax ?? 0, r.amount, r.itcStatus ?? "Unreviewed"]);
  const placeHeaders = ["Supply", "Place of supply", "Documents", "Taxable", "CGST", "SGST", "UTGST", "IGST", "Total GST"];
  const placeRows: Cell[][] = placeSummary(sales).map((r) => [r.supply, r.place, String(r.documents), r.taxable, r.cgst, r.sgst, r.utgst, r.igst, r.totalTax]);
  const commissionHeaders = ["Invoice", "Date", "Partner", "GSTIN", "Place of supply", "Taxable", "CGST", "SGST", "UTGST", "IGST", "Total"];
  const commissionRows: Cell[][] = commission.map((i) => [i.invoiceNumber, i.invoiceDate, i.partnerSnapshot.name, i.partnerSnapshot.gstin, i.placeOfSupply, i.taxableAmount, i.cgst, i.sgst, i.utgst, i.igst, i.grandTotal]);
  const workingRows: Cell[][] = [
    ["Outward taxable supplies (net of credit notes)", totals.taxable], ["Output CGST", totals.cgst], ["Output SGST", totals.sgst], ["Output UTGST", totals.utgst], ["Output IGST", totals.igst], ["Total output GST", totals.totalTax], ["Gross billed", totals.gross], ["Net of GST", totals.net],
    ...(totals.unsplitTax ? [["Tax with no recorded split (check these documents)", totals.unsplitTax] as Cell[]] : []),
    ["B2B taxable value", b2b.taxable], ["B2B GST", b2b.totalTax], ["B2C taxable value", b2c.taxable], ["B2C GST", b2c.totalTax],
    ["Of which s.9(5) rides: taxable value", eco.taxable], ["Of which s.9(5) rides: GST (paid in cash)", eco.totalTax],
    ["Commission to partners: taxable value", commissionSum("taxableAmount")], ["Commission to partners: GST", commissionTax],
    ["Eligible ITC (reviewed)", itc], ["Net tax payable", netPayable], ["Liability discharged (recorded)", discharged],
  ];
  const exportGst = (fmt: "xlsx" | "csv" | "print") => {
    if (inner === "Purchases & ITC") return exportRows(`Purchases ITC ${periodLabel}`, ["Document", "Date", "Supplier", "GSTIN", "Taxable", "Tax", "Total", "ITC review"], purchaseRows, fmt);
    if (inner === "State-wise") return exportRows(`State wise ${periodLabel}`, placeHeaders, placeRows, fmt);
    if (inner === "Commission invoices") return exportRows(`Commission invoices ${periodLabel}`, commissionHeaders, commissionRows, fmt);
    if (inner === "GSTR working") return exportRows(`${form} working ${periodLabel}`, ["Line", "Amount"], workingRows, fmt);
    exportRows(`Sales register ${periodLabel}`, salesHeaders, salesRows, fmt);
  };

  // Income Tax (financial year)
  const fyInvoices = invoices.filter((i) => isSalesDocument(i) && fyOf(i.invoiceDate || "1900-01-01") === period.fy);
  const fyExpenses = register.filter((r) => (r.kind === "expense" || r.kind === "supplier_bill") && fyOf(r.date) === period.fy);
  const fyPayouts = bookings.filter((b) => b.status === "Completed" && fyOf(isoDateIST(bookingPickupDate(b) ?? new Date())) === period.fy);
  const fyTax = register.filter((r) => r.kind === "tax" && fyOf(r.date) === period.fy);
  const docs = register.filter((r) => r.fileName && fyOf(r.date) === period.fy);
  const payoutOf = (b: (typeof bookings)[number]) => (typeof b.finance?.partnerPayout === "number" ? b.finance.partnerPayout : Number(b.vendorPayout || b.driverPayout) || 0);
  const itSpec: Record<Exclude<ItTab, "Overview" | "Documents & reconciliation">, { headers: string[]; rows: Cell[][] }> = {
    Revenue: { headers: ["Invoice", "Date", "Customer", "Taxable", "Tax", "Total"], rows: fyInvoices.map((i) => [i.invoiceNumber, i.invoiceDate, i.customerSnapshot?.name ?? "", signed(i, i.taxableAmount), signed(i, i.totalTax), signed(i, i.grandTotal)]) },
    Expenses: { headers: ["Date", "Payee", "Category", "Bill reference", "Taxable", "Tax recorded", "Total", "ITC review"], rows: fyExpenses.map((r) => [r.date, r.payee ?? "", r.category ?? "", r.reference ?? "", r.taxable ?? r.amount, r.tax ?? 0, r.amount, r.itcStatus ?? ""]) },
    "Partner payouts": { headers: ["Booking", "Bill date", "Partner ID", "Partner", "Agreed payout", "Agent share", "Driver collected", "NESAM advance"], rows: fyPayouts.map((b) => [b.bookingId || b.id, isoDateIST(bookingPickupDate(b) ?? new Date()), bookingPartnerCode(b, vendorById, driverById), b.assignedVendorName || b.assignedDriverName || "", payoutOf(b), agentShareOf.get(b.id) ?? 0, paymentOf(b).partnerCashHeld, paymentOf(b).advancePaid]) },
    "Tax payments": { headers: ["Tax / period", "Payment date", "Amount", "Liability settled", "Reference"], rows: fyTax.map((r) => [`${r.taxType} ${r.period}`, r.date, r.amount, r.liabilitySettled ?? 0, r.reference ?? ""]) },
  };
  const exportIt = (fmt: "xlsx" | "csv" | "print") => {
    const t = it === "Overview" || it === "Documents & reconciliation" ? "Revenue" : it;
    exportRows(`Income Tax ${t} FY ${period.fy}`, itSpec[t].headers, itSpec[t].rows, fmt);
  };
  const caPack = () => {
    for (const k of Object.keys(itSpec) as (keyof typeof itSpec)[]) exportRows(`CA pack ${k} FY ${period.fy}`, itSpec[k].headers, itSpec[k].rows, "xlsx");
    show("CA pack downloaded: revenue, expenses, partner payouts and tax payments workbooks.");
  };

  const exportBtns = (fn: (f: "xlsx" | "csv" | "print") => void) => <><Button size="sm" icon="sheet" onClick={() => fn("xlsx")}>Excel</Button><Button size="sm" icon="download" onClick={() => fn("csv")}>CSV</Button><Button size="sm" variant="ghost" icon="printer" onClick={() => fn("print")}>Print / save PDF</Button></>;
  const nothing = (text: string) => <p className="rpt-empty" role="status">{text}</p>;
  const table = (headers: string[], rows: Cell[][], numericFrom = 99, emptyText = "Nothing recorded for this year.") => rows.length === 0 ? nothing(emptyText) : (
    <DataTable label="Report" minWidth={Math.max(720, headers.length * 120)}>
      <thead><tr>{headers.map((h, i) => <th key={h} className={i >= numericFrom ? "ds-num" : undefined}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j >= numericFrom ? "ds-num" : undefined}>{typeof c === "number" ? rupee(c) : /^(Customer|Payee|Partner|Supplier)$/.test(headers[j] ?? "") ? displayName(String(c ?? "")) : c}</td>)}</tr>)}</tbody>
    </DataTable>
  );
  const sheetHead = (
    <div className="rpt-head">
      <h2>{company.name || "Company not configured"}</h2>
      {gstinOk ? <span>GSTIN {company.gstin}</span> : <span data-warn="true">{company.gstin ? "GSTIN setup pending" : "GSTIN not configured"}</span>}
      <InfoTip title="About these reports" how={<>Preparation reports · Filing and tax payment are completed externally. Uploaded receipts and acknowledgements record the outcome.</>} />
    </div>
  );
  const fyField = <label className="ds-field"><span>Financial year</span><select className="ds-select" value={fy} onChange={(e) => { setFy(e.target.value); setMonth(monthsOf(e.target.value)[0]); }}>{fys.map((f) => <option key={f}>{f}</option>)}</select></label>;
  const generate = <Button variant="primary" icon="filter" onClick={() => setPeriod({ fy, cycle, month, quarter })}>Generate report</Button>;
  const taxPaid = discharged >= netPayable && outputTax > 0;
  const counts = documentCounts(invoices, (i) => inPeriod(i.invoiceDate || ""));

  return (
    <div className="ds-page-body">
      <Toast toast={toast} />
      <PageHeader title="Reports & GST" />
      <StageBar label="Reports" tabs={(["GST Reports", "GST Payment History", "Income Tax Reports", "Business analytics"] as const).map((t) => ({ id: t, label: t }))} value={top} onChange={setTop} />
      {top === "Business analytics" && <ReportsAnalytics />}

      {top === "GST Reports" && (
        <section className="rpt-sheet" aria-label="GST reports">
          {sheetHead}
          <div className="rpt-bar">
            {fyField}
            <label className="ds-field"><span>Filing cycle</span><select className="ds-select" value={cycle} onChange={(e) => setCycle(e.target.value as typeof cycle)}><option>Monthly</option><option>Quarterly</option></select></label>
            {cycle === "Monthly"
              ? <label className="ds-field"><span>Month</span><select className="ds-select" value={month} onChange={(e) => setMonth(e.target.value)}>{monthsOf(fy).map((m) => <option key={m} value={m}>{monthText(m)}</option>)}</select></label>
              : <label className="ds-field"><span>Quarter</span><select className="ds-select" value={quarter} onChange={(e) => setQuarter(e.target.value)}>{QUARTERS.map((q) => <option key={q}>{q}</option>)}</select></label>}
            {generate}
          </div>
          <div className="rpt-status">
            {(["GSTR-1", "GSTR-3B"] as const).map((f) => <div key={f}><p>{f} <Badge tone={filed(f) ? "green" : "amber"}>{filed(f) ? "Filed" : "Pending"}</Badge></p><small>{filed(f) ? `ARN ${filed(f)!.reference} · ${filed(f)!.date}` : "Acknowledgement pending"}</small></div>)}
            <div><p>Tax payment <Badge tone={taxPaid ? "green" : "amber"}>{taxPaid ? "Paid" : "Review required"}</Badge></p><small>{discharged ? `${rupee(discharged)} liability discharged` : "Liability review required"}</small></div>
          </div>
          <div className="rpt-figures">
            {([["Taxable value", totals.taxable], ["CGST", totals.cgst], ["SGST", totals.sgst], ["UTGST", totals.utgst], ["IGST", totals.igst]] as const).map(([k, v]) => <div key={k}><span>{k}</span><b>{rupee(v)}</b></div>)}
          </div>
          <div className="rpt-tabs"><StageBar label="GST report" tabs={(["Sales register", "State-wise", "Commission invoices", "Purchases & ITC", "GSTR working", "Filing record"] as const).map((t) => ({ id: t, label: t }))} value={inner} onChange={setInner} /></div>
          <div className="rpt-tools">
            <div className="rpt-facts">
              <b>{period.cycle === "Monthly" ? monthText(period.month) : periodLabel}</b>
              {inner === "Sales register" && <>
                {counts.map((c) => <span key={c.label}><span>{c.label}</span> <b>{c.count}</b></span>)}
                <span><span>Total GST</span> <b>{rupee(totals.totalTax)}</b></span>
                <span><span>Net of GST</span> <b>{rupee(totals.net)}</b></span>
                <InfoTip title="Sales register" how={<>Advances on receipt vouchers are not included.</>} />
              </>}
              {inner === "GSTR working" && <>
                <label className="ds-field"><span>Return form</span><select className="ds-select" value={form} onChange={(e) => setForm(e.target.value as typeof form)}><option>GSTR-1</option><option>GSTR-3B</option></select></label>
                <InfoTip title="Current working copy" how={<>ITC counts only bills reviewed as Eligible in Accounts → Expenses &amp; bills.</>} />
              </>}
            </div>
            <div className="rpt-actions">
              {inner === "Filing record"
                ? canFinance && <Button size="sm" icon="upload" onClick={() => setSheet("filing")}>Record filing acknowledgement</Button>
                : exportBtns(exportGst)}
            </div>
          </div>
          {commissionError && (inner === "Commission invoices" || inner === "GSTR working") && <p className="rpt-empty" role="status">{commissionError}</p>}
          {inner === "Sales register" && table(salesHeaders, salesRows, 8, "No documents in this period.")}
          {inner === "State-wise" && table(placeHeaders, placeRows, 3, "No documents in this period.")}
          {inner === "Commission invoices" && table(commissionHeaders, commissionRows, 5, "No commission invoices dated in this period.")}
          {inner === "Purchases & ITC" && table(["Document", "Date", "Supplier", "GSTIN", "Taxable", "Tax", "Total", "ITC review"], purchaseRows.map((r) => [...r.slice(0, 7), String(r[7])]), 4, "No purchase bills in this period.")}
          {inner === "GSTR working" && <div className="rpt-working">{table(["Line", "Amount"], workingRows, 1)}</div>}
          {inner === "Filing record" && table(["Return", "Period", "Filed on", "ARN / acknowledgement", "Recorded by"], filings.map((r) => [r.description ?? "", r.period ?? "", r.date, r.reference ?? "", r.createdByName ?? ""]), 99, "No filing recorded for this period.")}
        </section>
      )}

      {top === "GST Payment History" && (
        <section className="rpt-sheet" aria-label="GST payment history">
          {sheetHead}
          <div className="rpt-bar">
            {fyField}
            {generate}
            {canFinance && <Button icon="plus" onClick={() => setSheet("tax")}>Record tax payment</Button>}
            <Button icon="wallet-cards" onClick={() => onNavigate("accounts", "Tax payments")}>Open accounts register</Button>
            <InfoTip title="Which rows are shown" how={<>Rows are included by selected tax period or payment date. The period column identifies what the payment relates to. Quarterly filers can still record monthly tax deposits.</>} />
          </div>
          {(() => {
            const rows = register.filter((r) => r.kind === "tax" && r.taxType === "GST" && (fyOf(r.date) === period.fy || monthsOf(period.fy).includes(r.period ?? ""))).sort((a, b) => b.date.localeCompare(a.date));
            return rows.length === 0 ? nothing("No GST payments recorded for this year.") : (
              <DataTable label="GST payment history" minWidth={760} hideTools>
                <thead><tr><th>TAX / PERIOD</th><th>PAYMENT DATE</th><th className="ds-num">AMOUNT</th><th className="ds-num">LIABILITY SETTLED</th><th>REFERENCE / STATUS</th></tr></thead>
                <tbody>{rows.map((r) => <tr key={r.id}><td><strong>{r.taxType}</strong><small>{r.period} · {r.purpose}</small></td><td>{r.date}</td><td className="ds-num">{rupee(r.amount)}</td><td className="ds-num">{rupee(r.liabilitySettled ?? 0)}</td><td>{r.reference}<div><Badge tone="green">{r.status || "Verified"}</Badge></div></td></tr>)}</tbody>
              </DataTable>
            );
          })()}
        </section>
      )}

      {top === "Income Tax Reports" && (
        <section className="rpt-sheet" aria-label="Income tax reports">
          {sheetHead}
          <div className="rpt-bar">
            {fyField}
            {generate}
            <Button variant="primary" icon="package" onClick={caPack}>Download CA pack</Button>
          </div>
          <div className="rpt-tabs"><StageBar label="Income tax" tabs={(["Overview", "Revenue", "Expenses", "Partner payouts", "Tax payments", "Documents & reconciliation"] as const).map((t) => ({ id: t, label: t }))} value={it} onChange={setIt} /></div>
          <div className="rpt-tools">
            <div className="rpt-facts"><b>FY {period.fy}</b></div>
            <div className="rpt-actions">{exportBtns(exportIt)}</div>
          </div>
          {it === "Overview" && (
            <>
              <div className="rpt-figures" style={{ "--rpt-cols": 4 } as CSSProperties}>
                <div><span>Issued invoice value · ex GST</span><b>{rupee(fyInvoices.reduce((s, i) => s + (i.taxableAmount || 0), 0))}</b><small>Before accountant revenue classification</small></div>
                <div><span>Recorded expenses · ex GST</span><b>{rupee(fyExpenses.reduce((s, r) => s + (r.taxable ?? r.amount), 0))}</b><small>Recorded bills only</small></div>
                <div><span>Partner payout working</span><b>{rupee(fyPayouts.reduce((s, b) => s + payoutOf(b), 0))}</b><small>Classification by accountant</small></div>
                <div><span>Supporting documents</span><b>{docs.length}</b><small>Financial year specific</small></div>
              </div>
              <h3 className="rpt-title">CA preparation checklist<InfoTip title="What is not calculated" how={<>Profit, taxable income, Trial Balance and Balance Sheet are not calculated from bookings alone. Full accounting entries / reconciled statements are required.</>} /></h3>
              <CaChecklist register={register} fy={period.fy} />
            </>
          )}
          {it !== "Overview" && it !== "Documents & reconciliation" && table(itSpec[it].headers, itSpec[it].rows, it === "Revenue" ? 3 : it === "Expenses" ? 4 : it === "Partner payouts" ? 4 : 2)}
          {it === "Documents & reconciliation" && (
            <>
              <h3 className="rpt-title">CA preparation checklist</h3>
              <CaChecklist register={register} fy={period.fy} />
              <h3 className="rpt-title rpt-split">Supporting documents</h3>
              {docs.length === 0 ? nothing("No documents uploaded for this year") : table(["Date", "Register", "Reference", "File"], docs.map((r) => [r.date, r.kind.replace(/_/g, " "), r.reference ?? "", r.fileName ?? ""]))}
            </>
          )}
        </section>
      )}

      {sheet === "tax" && <TaxPaymentForm onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); show(t); }} />}
      {sheet === "filing" && <FilingForm period={periodLabel} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); show(t); }} />}
    </div>
  );
}

const CHECKLIST = ["Trial Balance", "Profit & Loss", "Balance Sheet", "Bank reconciliation", "AIS / tax credits", "TDS reconciliation"] as const;

function CaChecklist({ register, fy }: { register: RegisterEntry[]; fy: string }) {
  const closings = register.filter((r) => r.kind === "closing" && fyOf(r.date) === fy && r.status === "Verified").length;
  const recon = register.filter((r) => r.kind === "recon" && fyOf(r.date) === fy);
  const status = (d: (typeof CHECKLIST)[number]) => {
    if (d === "Bank reconciliation") return recon.length ? `${recon.filter((r) => r.matchStatus === "Matched").length} / ${recon.length} entries matched` : "Required from accounts";
    if (d === "TDS reconciliation") return register.some((r) => r.kind === "tax" && r.taxType === "TDS" && fyOf(r.date) === fy) ? "TDS payments recorded" : "Required from accounts";
    return closings && d === "Trial Balance" ? `${closings} verified daily closings · statements required` : "Required from accounts";
  };
  return (
    <ul className="rpt-check" aria-label="CA preparation checklist">
      {CHECKLIST.map((d) => <li key={d}><span>{d}</span><Badge tone={/Required/.test(status(d)) ? "amber" : "green"}>{status(d)}</Badge></li>)}
    </ul>
  );
}

function FilingForm({ period, onClose, onDone }: { period: string; onClose: () => void; onDone: (t: string) => void }) {
  const [form, setForm] = useState("GSTR-1");
  const [date, setDate] = useState(today());
  const [arn, setArn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (arn.trim().length < 6) return setError("Enter the ARN / acknowledgement number.");
    setBusy(true);
    try { await addRegisterEntry({ kind: "filing", date, amount: 0, period, description: form, reference: arn.trim(), status: "Filed" }, file); onDone(`${form} acknowledgement recorded.`); }
    catch (err) { setError(err instanceof Error ? err.message : "The filing record was not saved."); setBusy(false); }
  };
  return (
    <Modal title="Record filing acknowledgement" onClose={onClose} busy={busy} footNote="Filing is completed on the GST portal" footer={<Button variant="primary" type="submit" form="filing-form" loading={busy}>Save filing record</Button>}>
      <form id="filing-form" onSubmit={save} className="grid gap-4" noValidate>
        {error && <div className="ds-error" role="alert">{error}</div>}
        <p className="ds-note">Period {period}</p>
        <label className="ds-field"><span>Return form</span><select className="ds-select" value={form} onChange={(e) => setForm(e.target.value)}><option>GSTR-1</option><option>GSTR-3B</option></select></label>
        <label className="ds-field"><span>Filed on</span><DateField label="Filed on" value={date} onChange={setDate} /></label>
        <label className="ds-field"><span>ARN / acknowledgement number</span><input className="ds-input" value={arn} onChange={(e) => setArn(e.target.value.toUpperCase())} /></label>
        <label className="ds-field"><span>Upload acknowledgement · optional</span><input type="file" accept=".pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      </form>
    </Modal>
  );
}
