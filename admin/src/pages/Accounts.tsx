import { BookingLink } from "../components/peek/BookingLink";
import { useEffect, useMemo, useState } from "react";
import type { Booking, PaymentTransaction } from "../types";
import { subscribeToCollection, subscribePayments, subscribePayoutRequests } from "../services/adminFirestoreService";
import { subscribeLedger, subscribeWallets, walletKey, type LedgerEntry, type PayoutRequest, type Wallet } from "../services/earningsService";
import { markRegister, nextClosingRef, addRegisterEntry, subscribeRegister, today, type RegisterEntry } from "../services/accountsService";
import { subscribeBusinessAccounts, type BusinessAccount } from "../services/businessService";
import { useBookings, useCustomers, useOfficeData } from "../hooks/useOfficeData";
import { useCan } from "../components/AccessContext";
import { ErrorBanner, Modal, Toast, useToast } from "../components/Feedback";
import { Badge, Button, DataTable, EmptyState, Icon, PageHeader, toneForStatus } from "../components/ui";
import { StageBar } from "../components/ui/ListKit";
import { resolveAdminDestination } from "../config/adminNavigation";
import { RefundModal } from "../components/booking/BookingActions";
import Statement from "../components/accounts/Statement";
import AccountPicker from "../components/accounts/AccountPicker";
import type { IconName } from "../components/ui/Icon";
import { BankEntryForm, ExpenseForm, RefundRequestForm, SupplierBillForm, TaxPaymentForm, type AccountRef } from "../components/accounts/RegisterForms";
import { paymentOf } from "../domain/bookingFlow";
import { refDateTime } from "../domain/officeStage";
import { exportRows } from "../utils/exportData";
import { bookingPickupDate, isoDateIST, toDate } from "../utils/time";
import { DateField } from "../components/DateTimePicker";
import "../styles/accountsBar.css";
import "../styles/refunds.css";
import "../styles/reconciliation.css";
import { money as rupee } from "../utils/displayFormat";
import { displayName } from "../utils/displayFormat";
import InfoTip from "../components/ui/InfoTip";
import { bookingPartnerCode } from "../utils/partnerCode";
import { customerRef } from "../utils/recordCode";
import FindBox, { found, useBookingWords, bookingWords } from "../components/ui/FindBox";

const TABS = ["Overview", "Collections", "Partner payouts", "Wallet & deposit", "Expenses & bills", "Bank & cash", "Tax payments", "Statements", "Reconciliation", "Refunds", "Daily closing"] as const;
type Tab = (typeof TABS)[number];
type Sheet = "expense" | "bill" | "bank" | "recon" | "tax" | "refund" | "closing" | null;

const dayOf = (v: unknown) => { const d = toDate(v as never); return d ? isoDateIST(d) : ""; };
const inRange = (day: string, from: string, to: string) => !!day && (!from || day >= from) && (!to || day <= to);

/** Master Admin Accounts: collections, payouts, wallets, expenses and verified payment records. */
export default function Accounts({ onNavigate, initialTab }: { onNavigate: (p: string, tab?: string) => void; initialTab?: string }) {
  const [first, ...rest] = (resolveAdminDestination("accounts", initialTab).tab ?? "").split(":");
  const [tab, setTab] = useState<Tab>((TABS as readonly string[]).includes(first) ? (first as Tab) : "Overview");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [find, setFind] = useState("");
  const words = useBookingWords();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [register, setRegister] = useState<RegisterEntry[]>([]);
  const [payments, setPayments] = useState<PaymentTransaction[]>([]);
  const [payouts, setPayouts] = useState<PayoutRequest[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [wallets, setWallets] = useState<Map<string, Wallet>>(new Map());
  const [business, setBusiness] = useState<BusinessAccount[]>([]);
  const [error, setError] = useState<string | null>(null);
  // What agents earn on their bookings (Updates → Agent Booking) is owed out of the same fares.
  const [agentRows, setAgentRows] = useState<{ id: string; split?: { agent?: number } }[]>([]);
  useEffect(() => subscribeToCollection<{ id: string; split?: { agent?: number } }>("agent_bookings", setAgentRows, () => setAgentRows([])), []);
  const [refunding, setRefunding] = useState<Booking | null>(null);
  const bookings = useBookings().rows ?? [];
  const customers = useCustomers().rows ?? [];
  const data = useOfficeData();
  const canFinance = useCan("finance");
  const { toast, show } = useToast(7000);

  useEffect(() => {
    const u = [
      subscribeRegister(setRegister, setError), subscribePayments(setPayments, () => setPayments([])), subscribePayoutRequests(setPayouts as never, () => setPayouts([])),
      subscribeLedger(setLedger, () => setLedger([])), subscribeWallets(setWallets, () => setWallets(new Map())), subscribeBusinessAccounts(setBusiness, () => undefined),
    ];
    return () => u.forEach((x) => x());
  }, []);

  const done = (t: string) => { setSheet(null); show(t); };
  const by = (k: RegisterEntry["kind"]) => register.filter((r) => r.kind === k && inRange(r.date, from, to)).sort((a, b) => b.date.localeCompare(a.date));
  const receipts = payments.filter((p) => String(p.status).toLowerCase() === "success" && inRange(dayOf((p as PaymentTransaction & { createdAt?: unknown }).createdAt ?? p.date), from, to));
  const closedBills = bookings.filter((b) => b.status === "Completed" && inRange(dayOf(bookingPickupDate(b)), from, to));
  const payoutOf = (b: Booking) => (typeof b.finance?.partnerPayout === "number" ? b.finance.partnerPayout : Number(b.vendorPayout || b.driverPayout) || 0);
  const closedIds = new Set(closedBills.map((b) => b.id));
  const agentShares = agentRows.reduce((s, r) => s + (closedIds.has(r.id) ? Number(r.split?.agent) || 0 : 0), 0);
  const kpi = {
    collections: receipts.reduce((s, p) => s + (Number(String(p.amount).replace(/[^\d.]/g, "")) || 0), 0),
    payouts: closedBills.reduce((s, b) => s + payoutOf(b), 0) + agentShares,
    expenses: [...by("expense"), ...by("supplier_bill")].reduce((s, r) => s + r.amount, 0),
    tax: by("tax").reduce((s, r) => s + r.amount, 0),
  };
  // The search box narrows the list on screen only; the totals and the export stay whole.
  const partnerOf = (b: Booking) => displayName(b.assignedVendorName) || displayName(b.assignedDriverName);
  const shownReceipts = receipts.filter((p) => {
    const x = p as PaymentTransaction & { reference?: string };
    return found(find, p.id, p.id.slice(-10), p.amount, p.method, x.reference, p.gateway, ...words(p.bookingId));
  });
  const shownBills = closedBills.filter((b) => found(find, ...bookingWords(b), bookingPartnerCode(b, data.vendorById, data.driverById), partnerOf(b), payoutOf(b)));
  const searched = (k: RegisterEntry["kind"]) => by(k).filter((r) => found(find, r.reference, r.payee, r.accountName, r.account, r.category, r.description, r.amount, r.taxType, r.period, r.fileName, r.bookingCode));
  const noMatch = <EmptyState title="Nothing matches your search" hint="Check the Booking ID or name, or clear the search box." />;
  const exportRegister = () => exportRows("Accounts register", ["Date", "Register", "Payee / account", "Reference", "Amount", "Status", "Recorded by"], register.map((r) => [r.date, r.kind.replace(/_/g, " "), r.payee || r.accountName || r.account || "", r.reference || "", r.amount, r.status || r.itcStatus || r.matchStatus || "", r.createdByName || ""]), "xlsx");

  return (
    <div className="ds-page-body">
      <Toast toast={toast} />
      {error && <ErrorBanner message={error} />}
      <PageHeader title="Accounts" />
      <StageBar label="Accounts" className="acc-bar" tabs={TABS.map((t) => ({ id: t, label: t }))} value={tab} onChange={(t) => { setTab(t); setFind(""); }}
        aside={<Button size="sm" icon="download" onClick={exportRegister}>Export register</Button>} />

      {["Overview", "Collections", "Partner payouts", "Expenses & bills", "Bank & cash", "Tax payments"].includes(tab) && (
        <div className="ds-filterbar">
          <label className="ds-field"><span>From</span><DateField label="From" value={from} onChange={setFrom} /></label>
          <label className="ds-field"><span>To</span><DateField label="To" value={to} onChange={setTo} /></label>
          <Button variant="ghost" icon="rotate-ccw" onClick={() => { setFrom(""); setTo(""); }}>Clear dates</Button>
          {tab !== "Overview" && (
            <div className="ds-field find-field"><span>Search</span>
              <FindBox value={find} onChange={setFind} placeholder={tab === "Collections" ? "Booking ID, receipt or name" : tab === "Partner payouts" ? "Booking ID or partner" : "Payee, reference or amount"} />
            </div>
          )}
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" icon="file-text" className="text-brand" onClick={() => onNavigate("full-final", "Bill review")}>Bill review</Button>
            <Button variant="ghost" icon="shield-alert" className="text-brand" onClick={() => onNavigate("penalties")}>Penalties</Button>
            <Button variant="ghost" icon="copy" onClick={() => onNavigate("full-final")}>F&amp;F records</Button>
          </div>
        </div>
      )}

      {tab === "Overview" && (
        <section className="ds-panel ds-panel-pad">
          <div className="ds-kpi-grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
            {([["NESAM collections", kpi.collections, "Recorded receipts"], ["Partner payout working", kpi.payouts, agentShares ? `Closed bills · includes agent shares ${rupee(agentShares)}` : "Verified closed trip bills"], ["Expenses & purchases", kpi.expenses, "Recorded bills · ITC unreviewed"], ["Tax payments", kpi.tax, "Verified references"]] as const).map(([l, v, n]) => (
              <div key={l} className="ds-kpi"><span className="ds-kpi-label">{l}</span><span className="ds-kpi-value">{rupee(v)}</span><span className="ds-kpi-note">{n}</span></div>
            ))}
          </div>
          {canFinance && (
            <div className="flex flex-wrap gap-2 mb-4">
              <Button icon="receipt-text" onClick={() => setSheet("expense")}>Record expense</Button>
              <Button icon="landmark" onClick={() => setSheet("bank")}>Bank / cash entry</Button>
              <Button icon="badge-indian-rupee" onClick={() => setSheet("tax")}>Record tax payment</Button>
              <Button icon="chart-no-axes-combined" onClick={() => onNavigate("reports", "GST Reports")}>Open GST reports</Button>
            </div>
          )}
          <h2 className="text-[17px] font-bold text-ink mb-3" style={{ fontFamily: "var(--font-display)" }}>Recent recorded tax payments</h2>
          <TaxTable rows={by("tax").slice(0, 5)} />
        </section>
      )}

      {tab === "Collections" && (
        <section className="ds-panel ds-panel-pad">
          <h2 className="text-[17px] font-bold text-ink">Customer collections<InfoTip title="Customer collections" how={<>Office / online receipts recorded against bookings. Driver collections appear in verified trip bill working.</>} /></h2>
          {receipts.length === 0 ? <EmptyState /> : shownReceipts.length === 0 ? noMatch : (
            <DataTable label="Customer collections" minWidth={760} hideTools>
              <thead><tr><th>Date</th><th>Receipt</th><th>Booking</th><th className="ds-num">Amount</th><th>Method</th><th>Reference</th></tr></thead>
              <tbody>{shownReceipts.map((p) => {
                const x = p as PaymentTransaction & { createdAt?: unknown; reference?: string; collectorName?: string };
                return <tr key={p.id}><td>{dayOf(x.createdAt ?? p.date)}</td><td>{p.id.slice(-10)}</td><td><BookingLink id={p.bookingId} /></td><td className="ds-num">{rupee(Number(String(p.amount).replace(/[^\d.]/g, "")) || 0)}</td><td>{p.method}</td><td>{x.reference || p.gateway || "—"}</td></tr>;
              })}</tbody>
            </DataTable>
          )}
        </section>
      )}

      {tab === "Partner payouts" && (
        <section className="ds-panel ds-panel-pad">
          <div className="inf-line inf-line--note mb-3"><span>How this works</span><InfoTip title="About partner payouts" how={<>Agreed payouts below are working liabilities from verified closed bills. Bank settlement entries stay separate.</>} /></div>
          {closedBills.length === 0 ? <EmptyState /> : shownBills.length === 0 ? noMatch : (
            <DataTable label="Partner payouts" minWidth={860}>
              <thead><tr><th>Booking</th><th>Bill date</th><th>Partner ID</th><th>Partner</th><th className="ds-num">Agreed payout</th><th className="ds-num">Driver collected</th><th className="ds-num">NESAM advance</th></tr></thead>
              <tbody>{shownBills.map((b) => {
                const pay = paymentOf(b);
                return <tr key={b.id}><td><BookingLink id={b.id}>{b.bookingId || b.id}</BookingLink></td><td>{dayOf(bookingPickupDate(b))}</td><td>{bookingPartnerCode(b, data.vendorById, data.driverById) || "—"}</td><td>{displayName(b.assignedVendorName) || displayName(b.assignedDriverName) || "—"}</td><td className="ds-num">{payoutOf(b)}</td><td className="ds-num">{pay.partnerCashHeld}</td><td className="ds-num">{pay.advancePaid}</td></tr>;
              })}</tbody>
            </DataTable>
          )}
          <h3 className="text-[14px] font-bold text-ink mt-5 mb-2">Recorded bank settlements</h3>
          {(() => {
            const paid = payouts.filter((p) => /paid/i.test(String(p.status)) && found(find, p.vendorName, p.driverName, p.utr, p.amount));
            const recorded = register.filter((r) => r.kind === "settlement" && found(find, r.accountName, r.reference, r.description, r.amount));
            if (!paid.length && !recorded.length) return find ? noMatch : <EmptyState />;
            return (
              <DataTable label="Recorded bank settlements" minWidth={700} hideTools>
                <thead><tr><th>Date</th><th>Partner</th><th className="ds-num">Amount</th><th>Reference</th><th>Source</th></tr></thead>
                <tbody>
                  {paid.map((p) => <tr key={p.id}><td>{p.processedAt?.slice(0, 10) || dayOf(p.createdAt)}</td><td>{displayName(p.vendorName) || displayName(p.driverName)}</td><td className="ds-num">{rupee(Number(p.amount))}</td><td>{p.utr || "—"}</td><td>Payout request</td></tr>)}
                  {recorded.map((r) => <tr key={r.id}><td>{r.date}</td><td>{displayName(r.accountName)}</td><td className="ds-num">{rupee(r.amount)}</td><td>{r.reference}</td><td>{r.description}</td></tr>)}
                </tbody>
              </DataTable>
            );
          })()}
        </section>
      )}

      {tab === "Wallet & deposit" && <WalletDeposit wallets={wallets} ledger={ledger} register={register} vendors={data.vendors.map((v) => ({ id: v.id, name: v.companyName || v.name }))} />}

      {tab === "Expenses & bills" && (
        <section className="ds-panel ds-panel-pad">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div><h2 className="text-[17px] font-bold text-ink">Expenses &amp; supplier bills<InfoTip title="Expenses & supplier bills" how={<>Record each bill once. GST eligibility is reviewed separately.</>} /></h2></div>
            {canFinance && <div className="flex gap-2"><Button icon="plus" onClick={() => setSheet("expense")}>Add expense</Button><Button icon="plus" onClick={() => setSheet("bill")}>Add supplier bill</Button></div>}
          </div>
          {(() => {
            const rows = [...searched("expense"), ...searched("supplier_bill")].sort((a, b) => b.date.localeCompare(a.date));
            if (!rows.length) return find ? noMatch : <EmptyState />;
            return (
              <DataTable label="Expenses and bills" minWidth={1040}>
                <thead><tr><th>Date</th><th>Payee</th><th>Category</th><th>Bill reference</th><th className="ds-num">Taxable</th><th className="ds-num">Tax recorded</th><th className="ds-num">Total</th><th>ITC review</th><th>Source</th></tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={r.id}><td>{r.date}</td><td>{displayName(r.payee)}</td><td>{r.category}</td><td>{r.reference}</td><td className="ds-num">{rupee(r.taxable ?? r.amount)}</td><td className="ds-num">{rupee(r.tax ?? 0)}</td><td className="ds-num">{rupee(r.amount)}</td>
                    <td>{canFinance ? <select className="ds-select" style={{ minHeight: 30 }} value={r.itcStatus ?? "Unreviewed"} onChange={(e) => markRegister(r.id, { itcStatus: e.target.value as RegisterEntry["itcStatus"] }).then(() => show("ITC review saved."))}><option>Unreviewed</option><option>Eligible</option><option>Ineligible</option></select> : r.itcStatus}</td>
                    <td>{r.kind === "expense" ? "Expense" : "Supplier bill"}{r.fileName && <small>{r.fileName}</small>}</td></tr>
                ))}</tbody>
              </DataTable>
            );
          })()}
        </section>
      )}

      {tab === "Bank & cash" && (
        <section className="ds-panel ds-panel-pad">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div><h2 className="text-[17px] font-bold text-ink">Bank &amp; cash entries<InfoTip title="Bank & cash entries" how={<>Record account movements and attach year-end reconciliation separately.</>} /></h2></div>
            {canFinance && <Button icon="plus" onClick={() => setSheet("bank")}>Add entry</Button>}
          </div>
          {searched("bank").length === 0 ? (find ? noMatch : <EmptyState />) : (
            <DataTable label="Bank and cash" minWidth={760} hideTools>
              <thead><tr><th>Date</th><th>Account</th><th>Direction</th><th className="ds-num">Amount</th><th>Description</th><th>Reference</th></tr></thead>
              <tbody>{searched("bank").map((r) => <tr key={r.id}><td>{r.date}</td><td>{r.account}</td><td><Badge tone={r.direction === "Money in" ? "green" : "amber"}>{r.direction}</Badge></td><td className="ds-num">{rupee(r.amount)}</td><td>{r.description}</td><td>{r.reference}</td></tr>)}</tbody>
            </DataTable>
          )}
        </section>
      )}

      {tab === "Tax payments" && (
        <section className="ds-panel ds-panel-pad">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
            <div><h2 className="text-[17px] font-bold text-ink">Tax payment register<InfoTip title="Tax payment register" how={<><p>One payment record is shared with GST and Income Tax reports.</p><p>Cash ledger deposit and liability discharged are tracked separately. A deposit alone does not mark a GST return as paid.</p></>} /></h2></div>
            {canFinance && <Button icon="plus" onClick={() => setSheet("tax")}>Record tax payment</Button>}
          </div>
          {find && !searched("tax").length ? noMatch : <TaxTable rows={searched("tax")} />}
        </section>
      )}

      {tab === "Statements" && <StatementPicker initial={rest.join(":")} customers={customers.map((c) => ({ type: "customer" as const, id: c.id, name: c.name, code: c.customerCode || customerRef(c.id), phone: c.phone }))} business={business.map((b) => ({ type: "business" as const, id: b.id, name: b.name, code: b.code, phone: b.phone }))} vendors={data.vendors.map((v) => ({ type: "vendor" as const, id: v.id, name: v.companyName || v.name, code: `NSM-VN-${v.id.slice(0, 6).toUpperCase()}`, phone: v.phone }))} drivers={data.drivers.map((d) => ({ type: "driver" as const, id: d.id, name: d.name, code: d.licenseNumber || d.id.slice(0, 10), fleet: !!d.vendorId, phone: d.phone }))} />}

      {tab === "Reconciliation" && <Reconciliation entries={register.filter((r) => r.kind === "recon")} payments={payments} canFinance={canFinance} onNew={() => setSheet("recon")} onToast={show} />}

      {tab === "Refunds" && <Refunds bookings={bookings} requests={register.filter((r) => r.kind === "refund_request")} canFinance={canFinance} onNew={() => setSheet("refund")} onProcess={setRefunding} onToast={show} />}

      {tab === "Daily closing" && <DailyClosing bookings={bookings} payments={payments} closings={register.filter((r) => r.kind === "closing")} canFinance={canFinance} onToast={show} />}


      {sheet === "expense" && <ExpenseForm onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "bill" && <SupplierBillForm onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "bank" && <BankEntryForm onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "recon" && <BankEntryForm recon onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "tax" && <TaxPaymentForm onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "refund" && <RefundRequestForm bookings={bookings.filter((b) => paymentOf(b).totalPaid > 0)} onClose={() => setSheet(null)} onDone={done} />}
      {refunding && <RefundModal booking={refunding} onClose={() => setRefunding(null)} onDone={(t) => { setRefunding(null); show(t); }} />}
    </div>
  );
}

function TaxTable({ rows }: { rows: RegisterEntry[] }) {
  if (!rows.length) return <EmptyState />;
  return (
    <DataTable label="Tax payments" minWidth={820} hideTools>
      <thead><tr><th>TAX / PERIOD</th><th>PAYMENT DATE</th><th className="ds-num">AMOUNT</th><th className="ds-num">LIABILITY SETTLED</th><th>REFERENCE / STATUS</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td><strong>{r.taxType}</strong><small>{r.period} · {r.purpose}</small></td><td>{r.date}</td><td className="ds-num">{rupee(r.amount)}</td><td className="ds-num">{rupee(r.liabilitySettled ?? 0)}</td><td>{r.reference}<div><Badge tone="green">{r.status || "Verified"}</Badge></div></td></tr>)}</tbody>
    </DataTable>
  );
}

type Acc = AccountRef & { code: string; fleet?: boolean; phone?: string };

/** Statements: one tab for each kind of account, as on the Fleet page. A fleet driver has no account of their own. */
function StatementPicker({ initial, customers, business, vendors, drivers }: { initial: string; customers: Acc[]; business: Acc[]; vendors: Acc[]; drivers: Acc[] }) {
  const kinds: { type: Acc["type"]; label: string; icon: IconName; accounts: Acc[] }[] = [
    { type: "customer", label: "Customers", icon: "users-round", accounts: customers },
    { type: "vendor", label: "Nesam Partners", icon: "building-2", accounts: vendors },
    { type: "driver", label: "Nesam Drivers", icon: "user-round-check", accounts: drivers.filter((d) => !d.fleet) },
    ...(business.length ? [{ type: "business" as const, label: "Business accounts", icon: "briefcase" as const, accounts: business }] : []),
  ];
  const [type, setType] = useState<Acc["type"]>(() => kinds.find((k) => initial.startsWith(`${k.type}:`))?.type ?? (initial.startsWith("business:") ? "business" : "customer"));
  // Each tab remembers the account last opened in it.
  const [picked, setPicked] = useState<Record<string, string>>(() => (initial ? { [initial.split(":")[0]!]: initial } : {}));
  useEffect(() => {
    if (!initial) return;
    const t = initial.split(":")[0] as Acc["type"];
    setType(t);
    setPicked((p) => ({ ...p, [t]: initial }));
  }, [initial]);
  const kind = kinds.find((k) => k.type === type) ?? kinds[0]!;
  const keyOf = (a: Acc) => `${a.type}:${a.id}`;
  const acc = kind.accounts.find((a) => keyOf(a) === picked[kind.type]) ?? kind.accounts[0];
  const picker = (
    <div className="ds-field stm-account"><span>Account</span>
      <AccountPicker value={acc ? keyOf(acc) : ""} onChange={(key) => setPicked((p) => ({ ...p, [kind.type]: key }))} groups={[{ label: kind.label, accounts: kind.accounts }]} />
    </div>
  );
  return (
    <>
      <div className="stm-kinds" role="tablist" aria-label="Account type">
        {kinds.map((k) => (
          <button key={k.type} type="button" role="tab" aria-selected={k.type === kind.type} onClick={() => setType(k.type)}>
            <i aria-hidden="true"><Icon name={k.icon} size={17} /></i><span>{k.label}</span><b>{k.accounts.length}</b>
          </button>
        ))}
      </div>
      <section className="ds-panel stm-sheet">
        <header className="stm-head">
          <h2>Full account statement</h2>
          <InfoTip title="Full account statement" how={<><p>Debit increases the amount owed to NESAM; credit reduces it. Deposit stays separate. A balance is receivable unless it is marked Payable.</p><p>Amounts use verified ledger entries and the selected month. Bank settlements, reversals and charges retain their original partner / trip reference. PDF opens the desktop print dialog; select Save as PDF.</p></>} />
        </header>
        {acc ? <Statement account={acc} code={acc.code} picker={picker} summary={acc.type === "vendor" || acc.type === "driver"} /> : <><div className="stm-bar">{picker}</div><EmptyState /></>}
      </section>
    </>
  );
}

function WalletDeposit({ wallets, ledger, register, vendors }: { wallets: Map<string, Wallet>; ledger: LedgerEntry[]; register: RegisterEntry[]; vendors: { id: string; name: string }[] }) {
  const [id, setId] = useState("");
  const [find, setFind] = useState("");
  const words = useBookingWords();
  const v = vendors.find((x) => x.id === id) ?? vendors[0];
  if (!v) return <div className="ds-panel"><EmptyState /></div>;
  const w = wallets.get(walletKey("vendor", v.id));
  const dep = register.filter((r) => r.kind === "deposit" && r.accountType === "vendor" && r.accountId === v.id).reduce((s, r) => s + r.amount, 0);
  const tx = [
    ...ledger.filter((e) => e.actorType === "vendor" && e.actorId === v.id).map((e) => ({ at: e.createdAt, label: e.type === "trip_earning" ? "Trip payout credit" : e.type.replace(/_/g, " "), ref: e.bookingCode || e.payoutRequestId, amt: e.direction === "credit" ? e.netAmount : -e.netAmount })),
    ...register.filter((r) => ["settlement", "adjustment", "opening"].includes(r.kind) && r.accountType === "vendor" && r.accountId === v.id).map((r) => ({ at: new Date(r.date), label: r.kind === "opening" ? "Opening working wallet" : r.description || r.kind, ref: r.reference ?? "", amt: r.kind === "opening" ? -r.amount : r.direction === "Credit" ? r.amount : -r.amount })),
  ].sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
  const shownTx = tx.filter((t) => found(find, t.label, Math.abs(t.amt), ...words(t.ref)));
  return (
    <section className="ds-panel ds-panel-pad">
      <label className="ds-field mb-4" style={{ maxWidth: 400 }}><span>Nesam Partner</span><select className="ds-select" value={v.id} onChange={(e) => setId(e.target.value)}>{vendors.map((x) => <option key={x.id} value={x.id}>{displayName(x.name)} · NSM-VN-{x.id.slice(0, 6).toUpperCase()}</option>)}</select></label>
      <div className="ds-kpi-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
        <div className="ds-kpi"><span className="ds-kpi-label">Working wallet</span><span className="ds-kpi-value">{rupee(w ? w.available + w.pending : 0)}</span><span className="ds-kpi-note">Separate operating balance</span></div>
        <div className="ds-kpi"><span className="ds-kpi-label">Security deposit</span><span className="ds-kpi-value">{rupee(dep)}</span><span className="ds-kpi-note">{dep ? "Active · Refund at F&F only" : "Not recorded"}</span></div>
      </div>
      {tx.length > 0 && <div className="find-row"><FindBox value={find} onChange={setFind} placeholder="Booking ID, reference or amount" /></div>}
      {tx.length === 0 ? <EmptyState /> : shownTx.length === 0 ? <EmptyState title="Nothing matches your search" /> : (
        <DataTable label="Wallet transactions" minWidth={640} hideTools>
          <thead><tr><th>Date · IST</th><th>Transaction</th><th>Duty / reference</th><th className="ds-num">Debit / credit</th></tr></thead>
          <tbody>{shownTx.map((t, i) => <tr key={i}><td>{refDateTime(t.at)}</td><td>{t.label}</td><td>{t.ref || "—"}</td><td className="ds-num" style={{ color: t.amt >= 0 ? "var(--color-ok)" : "var(--color-bad)" }}>{t.amt >= 0 ? "+" : "−"}{rupee(Math.abs(t.amt))}</td></tr>)}</tbody>
        </DataTable>
      )}
    </section>
  );
}

function Reconciliation({ entries, payments, canFinance, onNew, onToast }: { entries: RegisterEntry[]; payments: PaymentTransaction[]; canFinance: boolean; onNew: () => void; onToast: (t: string) => void }) {
  const [status, setStatus] = useState("All");
  const [matching, setMatching] = useState<RegisterEntry | null>(null);
  const [ref, setRef] = useState("");
  const [find, setFind] = useState("");
  const rows = entries.filter((e) => (status === "All" || (e.matchStatus ?? "Unmatched") === status) && found(find, e.reference, e.account, e.description, e.amount, e.date, e.matchedRef)).sort((a, b) => b.date.localeCompare(a.date));
  const match = async () => {
    if (!matching) return;
    const p = payments.find((x) => x.id === ref || x.bookingId === ref || (x as PaymentTransaction & { reference?: string }).reference === ref);
    const amt = p ? Number(String(p.amount).replace(/[^\d.]/g, "")) || 0 : 0;
    const ms: RegisterEntry["matchStatus"] = !p ? "Unmatched" : Math.abs(amt - matching.amount) < 0.01 && matching.direction === "Money in" ? "Matched" : "Amount mismatch";
    if (!p) return onToast("No receipt, settlement or refund has that reference.");
    await markRegister(matching.id, { matchStatus: ms, matchedRef: ref });
    setMatching(null);
    onToast(ms === "Matched" ? "Entry matched." : "Amount or direction does not agree · marked as mismatch.");
  };
  return (
    <section className="ds-panel recon-sheet">
      <div className="recon-head">
        <h2>Payment reconciliation<InfoTip title="Payment reconciliation" how={<><p>Compare recorded bank / gateway movements with customer receipts, settlements and refunds.</p><p>Matching records does not transfer money. Amount and direction must both agree.</p></>} /></h2>
        <div className="recon-tabs" role="group" aria-label="Status">
          {["All", "Unmatched", "Matched", "Amount mismatch"].map((s) => {
            const n = entries.filter((e) => s === "All" || (e.matchStatus ?? "Unmatched") === s).length;
            return <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}>{s}{n > 0 && <b>{n}</b>}</button>;
          })}
        </div>
        {canFinance && <Button icon="plus" onClick={onNew}>Record bank / gateway entry</Button>}
      </div>
      {entries.length > 0 && <div className="find-row"><FindBox value={find} onChange={setFind} placeholder="Reference, account or amount" /></div>}
      {rows.length === 0 ? <EmptyState title={find ? "Nothing matches your search" : entries.length ? `No ${status.toLowerCase()} entries` : "No entries recorded yet"} hint={entries.length ? "Choose another status above." : "Bank and gateway entries you record will appear here."} /> : (
        <DataTable label="Reconciliation" minWidth={760} hasActions hideTools>
          <thead><tr><th>DATE / ACCOUNT</th><th>REFERENCE</th><th className="ds-num">AMOUNT / DIRECTION</th><th>STATUS</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td><strong>{r.date}</strong><small>{r.account}</small></td><td>{r.reference}<small>{r.description}</small></td><td className="ds-num"><strong>{rupee(r.amount)}</strong><small>{r.direction}</small></td><td><Badge tone={r.matchStatus === "Matched" ? "green" : r.matchStatus === "Amount mismatch" ? "red" : "amber"}>{r.matchStatus ?? "Unmatched"}</Badge>{r.matchedRef && <small>{r.matchedRef}</small>}</td><td className="ds-actions"><div>{canFinance && r.matchStatus !== "Matched" && <Button size="sm" onClick={() => { setMatching(r); setRef(""); }}>Match</Button>}</div></td></tr>)}</tbody>
        </DataTable>
      )}
      {matching && (
        <Modal title="Match bank / gateway entry" onClose={() => setMatching(null)} footer={<Button variant="primary" onClick={match}>Match entry</Button>}>
          <p className="ds-note mb-3">{matching.date} · {matching.account} · {rupee(matching.amount)} · {matching.direction}</p>
          <label className="ds-field"><span>Receipt / booking / payment reference</span><input className="ds-input" value={ref} onChange={(e) => setRef(e.target.value)} /></label>
        </Modal>
      )}
    </section>
  );
}

function Refunds({ bookings, requests, canFinance, onNew, onProcess, onToast }: { bookings: Booking[]; requests: RegisterEntry[]; canFinance: boolean; onNew: () => void; onProcess: (b: Booking) => void; onToast: (t: string) => void }) {
  const [status, setStatus] = useState("All");
  const [find, setFind] = useState("");
  const label = (s: string) => (s === "Pending" ? "Pending approval" : s === "Completed" ? "Refunded" : s === "Not Applicable" ? "No refund" : s);
  const all = [
    ...bookings.filter((b) => b.refund).map((b) => ({ key: b.id, ref: b.bookingId || b.id, note: "Booking refund", amount: b.refund!.amount, status: label(b.refund!.status), by: b.refund!.processedByName || "", reference: b.refund!.reference || "", booking: b, request: null as RegisterEntry | null })),
    ...requests.map((r) => ({ key: r.id, ref: r.bookingCode || "—", note: r.description || "", amount: r.amount, status: r.status || "Pending approval", by: r.createdByName || "", reference: r.verifiedByName ? `Approved by ${r.verifiedByName}` : "", booking: bookings.find((b) => b.id === r.bookingId) ?? null, request: r })),
  ];
  // Bookings with nothing to pay back stay out of "All"; the "No refund" choice still lists them.
  const rows = all.filter((r) => (status === "All" ? r.status !== "No refund" : r.status === status) && found(find, r.ref, r.note, r.by, r.reference, r.amount, ...(r.booking ? bookingWords(r.booking) : [])));
  const actionsFor = (r: (typeof all)[number]) => {
    if (!canFinance) return null;
    if (r.request && r.status === "Pending approval") return <><Button size="sm" variant="primary" onClick={() => markRegister(r.request!.id, { status: "Approved" }).then(() => onToast("Refund approved. Process it from the booking's payments."))}>Approve</Button><Button size="sm" onClick={() => markRegister(r.request!.id, { status: "Rejected" }).then(() => onToast("Refund rejected."))}>Reject</Button></>;
    if (r.request && r.status === "Approved") return <Button size="sm" onClick={() => markRegister(r.request!.id, { status: "Refunded" }).then(() => onToast("Refund marked as paid."))}>Mark refunded</Button>;
    if (!r.request && r.booking && ["Pending approval", "Processing", "Failed"].includes(r.status)) return <Button size="sm" onClick={() => onProcess(r.booking!)}>Update</Button>;
    return null;
  };
  const shown = rows.map((r) => ({ ...r, actions: actionsFor(r) }));
  const hasActions = shown.some((r) => r.actions);
  return (
    <section className="rfd-sheet">
      <div className="rfd-head">
        <h2>Customer refunds<InfoTip title="Customer refunds" how={<><p>Approval, payment processing and bank confirmation stay separate.</p><p>Bookings with nothing to pay back are listed only under "No refund".</p></>} /></h2>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>{["All", "Pending approval", "Approved", "Processing", "Refunded", "Failed", "Rejected", "No refund"].map((s) => <option key={s} value={s}>{s === "All" ? "All statuses" : s}</option>)}</select>
        {canFinance && <Button icon="plus" onClick={onNew}>New refund</Button>}
      </div>
      {all.length > 0 && <div className="find-row"><FindBox value={find} onChange={setFind} placeholder="Booking ID or customer" /></div>}
      {shown.length === 0 ? <EmptyState title={find ? "Nothing matches your search" : undefined} /> : (
        <div className="rfd-scroll">
          <table className="rfd-table" aria-label="Refunds">
            <thead><tr><th>Booking</th><th>Amount</th><th>Status</th><th>Handled by</th>{hasActions && <th>Action</th>}</tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.key}>
                <td><strong>{r.booking ? <BookingLink id={r.booking.id}>{r.ref}</BookingLink> : r.ref}</strong><small>{r.note}</small></td>
                <td><strong>{rupee(r.amount)}</strong></td>
                <td><Badge tone={r.status === "No refund" ? "neutral" : toneForStatus(r.status)}>{r.status}</Badge></td>
                <td>{r.by || "—"}{r.reference && <small>{r.reference}</small>}</td>
                {hasActions && <td><div className="rfd-actions">{r.actions}</div></td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function DailyClosing({ bookings, payments, closings, canFinance, onToast }: { bookings: Booking[]; payments: PaymentTransaction[]; closings: RegisterEntry[]; canFinance: boolean; onToast: (t: string) => void }) {
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<RegisterEntry | null>(null);
  const snapshot = useMemo(() => {
    const day = (b: Booking) => dayOf(bookingPickupDate(b));
    const onDay = bookings.filter((b) => day(b) === date);
    const pays = payments.filter((p) => String(p.status).toLowerCase() === "success" && dayOf((p as PaymentTransaction & { createdAt?: unknown }).createdAt ?? p.date) === date);
    const amt = (p: PaymentTransaction) => Number(String(p.amount).replace(/[^\d.]/g, "")) || 0;
    return [
      { register: "Bookings", value: String(onDay.length), basis: "Pickup date" },
      { register: "Confirmed / active", value: String(onDay.filter((b) => ["Approved", "Confirmed", "Assigned", "Ongoing"].includes(b.status)).length), basis: "Pickup date" },
      { register: "Cancelled", value: String(onDay.filter((b) => b.status === "Cancelled").length), basis: "Pickup date" },
      { register: "Completed", value: String(onDay.filter((b) => b.status === "Completed").length), basis: "Pickup date" },
      { register: "Office cash", value: rupee(pays.filter((p) => p.method === "Cash").reduce((s, p) => s + amt(p), 0)), basis: "Receipt date" },
      { register: "Online / bank receipts", value: rupee(pays.filter((p) => p.method !== "Cash").reduce((s, p) => s + amt(p), 0)), basis: "Receipt date" },
      { register: "Pending customer collection", value: rupee(onDay.filter((b) => b.status === "Completed").reduce((s, b) => s + paymentOf(b).balanceDue, 0)), basis: "Verified trip bills only" },
      { register: "Refunds paid", value: rupee(bookings.filter((b) => b.refund?.status === "Completed" && dayOf(b.refund.processedAt) === date).reduce((s, b) => s + b.refund!.amount, 0)), basis: "Verified refund date" },
      { register: "Pending refunds", value: String(bookings.filter((b) => b.refund && ["Pending", "Processing"].includes(b.refund.status)).length), basis: "Outstanding at preparation time" },
    ];
  }, [bookings, payments, date]);
  const prepare = async () => {
    setBusy(true);
    try {
      const ref = await nextClosingRef();
      await addRegisterEntry({ kind: "closing", date, amount: 0, reference: ref, snapshot, status: "Pending verification" });
      onToast(`Daily closing ${ref} prepared.`);
    } catch { onToast("The closing was not prepared.", ); } finally { setBusy(false); }
  };
  const rows = [...closings].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <section className="ds-panel ds-panel-pad">
      <p className="text-[12px] text-muted mb-2">Verified registers and daily office controls.</p>
      <div className="inf-line inf-line--note mb-3"><span>How this works</span><InfoTip title="About daily closing" how={<>Prepared snapshots stay unchanged after verification. Prepare a supplementary snapshot for later entries.</>} /></div>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <label className="ds-field"><span>Date</span><DateField label="Date" value={date} onChange={setDate} /></label>
        {canFinance && <Button variant="primary" icon="clipboard-check" loading={busy} onClick={prepare}>Prepare closing</Button>}
      </div>
      {rows.length === 0 ? <EmptyState /> : (
        <DataTable label="Daily closings" minWidth={760} hasActions hideTools>
          <thead><tr><th>DATE / REFERENCE</th><th>PREPARED BY</th><th>VERIFIED BY</th><th>STATUS</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td><strong>{r.date}</strong><small>{r.reference}</small></td><td>{r.createdByName}<small>{refDateTime(r.createdAt)}</small></td><td>{r.status === "Verified" ? r.verifiedByName : "Pending verification"}</td><td><Badge tone={r.status === "Verified" ? "green" : "amber"}>{r.status}</Badge></td><td className="ds-actions"><div><Button size="sm" onClick={() => setView(r)}>View</Button></div></td></tr>)}</tbody>
        </DataTable>
      )}
      {view && (
        <Modal title={`Daily closing · ${view.date}`} onClose={() => setView(null)} size="lg" footer={<>
          <Button icon="sheet" onClick={() => exportRows(`Daily closing ${view.date}`, ["Register", "Count / amount", "Basis"], (view.snapshot ?? []).map((x) => [x.register, x.value, x.basis]), "xlsx")}>Excel</Button>
          <Button icon="download" onClick={() => exportRows(`Daily closing ${view.date}`, ["Register", "Count / amount", "Basis"], (view.snapshot ?? []).map((x) => [x.register, x.value, x.basis]), "csv")}>CSV</Button>
          <Button icon="printer" onClick={() => exportRows(`Daily closing ${view.date}`, ["Register", "Count / amount", "Basis"], (view.snapshot ?? []).map((x) => [x.register, x.value, x.basis]), "print")}>Print / PDF</Button>
          {canFinance && view.status !== "Verified" && <Button variant="primary" onClick={() => markRegister(view.id, { status: "Verified" }).then(() => { setView(null); onToast("Closing verified."); })}>Verify closing</Button>}
        </>}>
          <dl className="ds-facts mb-4" data-cols={3}>
            <div><dt>Reference</dt><dd>{view.reference}</dd></div>
            <div><dt>Prepared by</dt><dd>{view.createdByName} · {refDateTime(view.createdAt)}</dd></div>
            <div><dt>Verified by</dt><dd>{view.status === "Verified" ? view.verifiedByName : "Pending verification"}</dd></div>
          </dl>
          <DataTable label="Closing snapshot" minWidth={520} hideTools>
            <thead><tr><th>Register</th><th>Count / amount</th><th>Basis</th></tr></thead>
            <tbody>{(view.snapshot ?? []).map((x) => <tr key={x.register}><td>{x.register}</td><td>{x.value}</td><td>{x.basis}</td></tr>)}</tbody>
          </DataTable>
        </Modal>
      )}
    </section>
  );
}
