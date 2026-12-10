import { BookingLink } from "../peek/BookingLink";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Booking } from "../../types";
import { subscribeLedger, type LedgerEntry } from "../../services/earningsService";
import { isVerifiedOpening, subscribeRegister, type RegisterEntry } from "../../services/accountsService";
import { useBookings } from "../../hooks/useOfficeData";
import { useCan } from "../AccessContext";
import { Button, DataTable } from "../ui";
import { exportRows } from "../../utils/exportData";
import { money as rupee } from "../../utils/displayFormat";
import { bookingPickupDate, isoDateIST } from "../../utils/time";
import { paymentOf } from "../../domain/bookingFlow";
import { AdjustmentForm, DepositForm, OpeningForm, SettlementForm, type AccountRef } from "./RegisterForms";
import { ErrorBanner } from "../Feedback";
import { MonthField } from "../DateTimePicker";
import { displayName } from "../../utils/displayFormat";
import InfoTip from "../ui/InfoTip";
import AccountSummary from "./AccountSummary";
import FullLedger from "./FullLedger";
import "../../styles/statementSheet.css";
import FindBox, { found } from "../ui/FindBox";

/** Where a line sits in the account summary's A–E working. */
export type StatementGroup = "opening" | "earnings" | "paid" | "adjustments" | "collections";
export interface StatementLine { date: string; entry: string; sub?: string; ref: string; source: string; debit: number; credit: number; bookingId?: string; group?: StatementGroup }

const ledgerGroup = (type: string): StatementGroup =>
  type === "trip_earning" || type === "toll_reimbursement" || type === "extra_charge" ? "earnings"
    : type === "payout" || type === "duty_refund" ? "paid"
    : type === "cash_collected" || type === "wallet_recharge" || type === "due_payment" || type === "due_payment_held" ? "collections"
    : "adjustments";

/** Every dated entry of an account. Positive balance = owed to NESAM. */
export function statementLines(account: AccountRef, ledger: LedgerEntry[], register: RegisterEntry[], bookings: Booking[]): { lines: StatementLine[]; deposit: number } {
  const lines: StatementLine[] = [];
  const mine = register.filter((r) => r.accountType === account.type && r.accountId === account.id);
  for (const r of mine) {
    if (r.kind === "opening") lines.push({ group: "opening", date: r.date, entry: "Opening balance", sub: "Recorded opening", ref: r.reference ?? "", source: "Office", debit: r.amount > 0 ? r.amount : 0, credit: r.amount < 0 ? -r.amount : 0 });
    if (r.kind === "adjustment") lines.push({ group: "adjustments", date: r.date, entry: "Account adjustment", sub: r.description, ref: r.reference ?? "", source: "Office", debit: r.direction === "Debit" ? r.amount : 0, credit: r.direction === "Credit" ? r.amount : 0 });
    if (r.kind === "settlement") lines.push({ group: r.direction === "Debit" ? "paid" : "collections", date: r.date, entry: r.description || "Settlement", sub: "Verified bank entry", ref: r.reference ?? "", source: "Bank", debit: r.direction === "Debit" ? r.amount : 0, credit: r.direction === "Credit" ? r.amount : 0 });
  }
  if (account.type === "vendor" || account.type === "driver") {
    for (const e of ledger) {
      if (e.actorType !== account.type || e.actorId !== account.id || e.status === "cancelled") continue;
      const label = e.type === "cash_collected" ? "Fare collected by driver" : e.type === "trip_earning" ? "Agreed trip payout" : e.type === "toll_reimbursement" ? "Toll reimbursement" : e.type === "payout" ? (e.status === "reserved" ? "Payout requested (not paid yet)" : "Payout paid") : e.type === "office_adjustment" ? "Office adjustment" : e.type === "extra_charge" ? "Approved extra charge" : e.type === "penalty_deduction" ? "Penalty deduction" : e.type === "wallet_recharge" ? "Wallet recharge" : e.type === "due_payment" ? "Dues paid" : e.type === "due_payment_held" ? "Payment held for review" : e.type === "duty_refund" ? "Duty payment refunded" : e.type.replace(/_/g, " ");
      const sub = e.type === "cash_collected" ? "Verified fare collection" : e.type === "trip_earning" ? "Verified closed bill" : e.type === "office_adjustment" && e.note ? e.note : e.status;
      lines.push({ group: ledgerGroup(e.type), date: e.createdAt ? isoDateIST(e.createdAt) : "", entry: label, sub, ref: e.bookingCode || e.payoutRequestId || "", source: "Ledger", debit: e.direction === "debit" ? e.netAmount : 0, credit: e.direction === "credit" ? e.netAmount : 0 });
    }
  } else {
    for (const b of bookings) {
      const owner = account.type === "business" ? (b as Booking & { businessAccountId?: string }).businessAccountId === account.id : b.customerId === account.id;
      if (!owner) continue;
      const day = isoDateIST(bookingPickupDate(b) ?? new Date());
      const pay = paymentOf(b);
      if (b.status === "Completed") lines.push({ date: day, entry: "Trip charge", sub: "Verified final bill", ref: b.bookingId || b.id, bookingId: b.id, source: "Booking", debit: pay.amountDue, credit: 0 });
      if (b.status === "Cancelled" && (b.cancellation?.charge ?? 0) > 0) lines.push({ date: day, entry: "Cancellation charge", ref: b.bookingId || b.id, bookingId: b.id, source: "Booking", debit: b.cancellation!.charge!, credit: 0 });
      if (pay.totalPaid > 0) lines.push({ date: day, entry: "Payment received", sub: Object.keys(pay.paidByMethod).join(", "), ref: b.bookingId || b.id, bookingId: b.id, source: "Receipts", debit: 0, credit: pay.totalPaid });
      if (pay.refunded > 0) lines.push({ date: day, entry: "Refund paid", ref: b.bookingId || b.id, bookingId: b.id, source: "Refunds", debit: pay.refunded, credit: 0 });
    }
  }
  lines.sort((a, b) => a.date.localeCompare(b.date));
  const deposit = mine.filter((r) => r.kind === "deposit" && r.status !== "Refunded").reduce((s, r) => s + r.amount, 0);
  return { lines, deposit };
}

const word = (n: number, partner: boolean) => (n > 0 ? (partner ? "Receivable from partner" : "Receivable") : n < 0 ? (partner ? "Payable to partner" : "Payable") : "Settled");

const shortDate = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—");

/**
 * Monthly statement with opening / closing, exports and the recording actions.
 * With `picker` (Accounts > Statements) it is laid out as one sheet; without it (partner popup, F&F) as a plain block.
 */
export default function Statement({ account, code, picker, summary = false }: { account: AccountRef; code: string; picker?: ReactNode; summary?: boolean }) {
  const [view, setView] = useState<"summary" | "monthly" | "ledger">("summary");
  const showSummary = summary && view === "summary";
  const fullLedger = summary && view === "ledger" && (account.type === "vendor" || account.type === "driver");
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [register, setRegister] = useState<RegisterEntry[]>([]);
  const [registerLoaded, setRegisterLoaded] = useState(false);
  const [ledgerLoaded, setLedgerLoaded] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [month, setMonth] = useState(isoDateIST(new Date()).slice(0, 7));
  const [sheet, setSheet] = useState<"opening" | "adjustment" | "settlement" | "deposit" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const partner = account.type === "vendor" || account.type === "driver";
  const bookingState = useBookings(!partner);
  const bookings = bookingState.rows ?? [];
  const canFinance = useCan("finance");
  useEffect(() => {
    setRegisterLoaded(false); setLedgerLoaded(false); setRegisterError(null); setLedgerError(null);
    const a = partner ? subscribeLedger(rows => { setLedger(rows); setLedgerLoaded(true); setLedgerError(null); }, message => { setLedgerError(message); setLedgerLoaded(true); }) : () => {};
    const b = subscribeRegister(rows => { setRegister(rows); setRegisterLoaded(true); setRegisterError(null); }, message => { setRegisterError(message); setRegisterLoaded(true); });
    return () => { a(); b(); };
  }, [partner]);
  useEffect(() => { setSheet(null); setMsg(null); }, [account.type, account.id]);
  const { lines, deposit } = useMemo(() => statementLines(account, ledger, register, bookings), [account, ledger, register, bookings]);
  const before = lines.filter((l) => l.date < `${month}-01`);
  const opening = before.reduce((s, l) => s + l.debit - l.credit, 0);
  const rows = lines.filter((l) => l.date.startsWith(month));
  const debits = rows.reduce((s, l) => s + l.debit, 0);
  const credits = rows.reduce((s, l) => s + l.credit, 0);
  const closing = opening + debits - credits;
  const openings = register.filter(r => r.kind === 'opening' && r.accountType === account.type && r.accountId === account.id);
  const recordedOpening = openings.length === 1 ? openings[0] : undefined;
  const futureOpening = !!recordedOpening && recordedOpening.date.slice(0, 7) > month;
  const hasOpening = !!recordedOpening && isVerifiedOpening(recordedOpening) && !futureOpening;
  const openingProblem = openings.length > 1 ? 'Multiple opening entries were found. Finance must reconcile them before final settlement; recording another opening would duplicate the balance.'
    : futureOpening ? `The recorded opening starts on ${recordedOpening!.date}, after this statement month. Select that month or a later month to review its verified opening.`
    : recordedOpening ? 'The opening balance is recorded, but its verification is incomplete. Review the existing entry against the reconciliation reference.'
    : 'No opening balance has been recorded for this account. Enter the reconciled opening amount and date; enter 0 only if you have verified that no opening amount is owed.';
  let run = opening;
  const shown = rows.map((l) => ({ ...l, bal: (run += l.debit - l.credit) }));
  const listed = shown.filter((l) => found(find, l.ref, l.bookingId, l.entry, l.sub, l.debit || "", l.credit || ""));
  const findRow = rows.length > 0 && <div className="find-row"><FindBox value={find} onChange={setFind} placeholder="Booking ID, reference or amount" /></div>;
  const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const exp = (fmt: "xlsx" | "print") => exportRows(`${account.name} statement ${month}`, ["Date", "Entry", "Reference", "Source", "Debit", "Credit", "Running balance"], [
    [`${month}-01`, "Opening balance", "", "", "", "", opening], ...shown.map((l) => [l.date, l.entry, l.ref, l.source, l.debit || "", l.credit || "", l.bal]), [`${month}-${last}`, "Closing balance", "", "", debits, credits, closing],
  ], fmt);
  const loadError = registerError || (partner ? ledgerError : bookingState.error);
  const ready = !loadError && registerLoaded && (partner ? ledgerLoaded : bookingState.rows !== null);
  const failed = loadError ? <ErrorBanner message={`The statement could not be loaded: ${loadError}. Opening verification cannot be determined.`} onRetry={() => window.location.reload()} /> : null;
  const waiting = <p role="status" className="stm-wait">Loading statement and opening verification…</p>;
  const exportButtons = <><Button icon="printer" onClick={() => exp("print")}>Save as PDF</Button><Button icon="sheet" onClick={() => exp("xlsx")}>Export Excel</Button></>;
  const openingButton = !hasOpening && <Button size="sm" icon="flag" disabledReason={openings.length > 1 ? "Reconcile the duplicate opening entries first." : futureOpening ? "Select the opening month or a later month." : undefined} onClick={() => setSheet("opening")}>{recordedOpening ? "Verify recorded opening" : "Record opening balance"}</Button>;
  const adjustmentButton = <Button size="sm" icon="pencil" onClick={() => setSheet("adjustment")}>{partner ? "Account adjustment" : "Adjustment"}</Button>;
  const settlementButton = partner && <Button size="sm" icon="landmark" onClick={() => setSheet("settlement")}>Record settlement</Button>;
  const message = msg && <p className="ds-notice" role="status"><span>{msg}</span><button type="button" className="ds-link" onClick={() => setMsg(null)}>Dismiss</button></p>;
  const openingHint = `This statement shows recorded entries only until opening verification is complete. ${canFinance ? "Use the opening action to record or verify it." : "Ask a finance-authorized staff member to record or verify it."}`;
  const openingTitle = openings.length > 1 ? "Multiple opening entries" : futureOpening ? "Opening starts in a later month" : recordedOpening ? "Opening balance not verified" : "Opening balance not recorded";
  const verifiedLine = hasOpening && <>Opening verified by {recordedOpening!.verifiedByName} · Reference {recordedOpening!.reference} · Effective {recordedOpening!.date}</>;
  const depositTip = <InfoTip title="Security deposit" how={<>Separate from the working statement · Refund only at Full &amp; Final settlement</>} />;
  const forms = (
    <>
      {sheet === "opening" && <OpeningForm key={`${account.type}:${account.id}:${recordedOpening?.id ?? 'new'}`} account={account} existing={recordedOpening} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); setMsg(t); }} />}
      {sheet === "adjustment" && <AdjustmentForm account={account} existing={register} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); setMsg(t); }} />}
      {sheet === "settlement" && <SettlementForm account={account} outstanding={closing} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); setMsg(t); }} />}
      {sheet === "deposit" && <DepositForm account={account} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); setMsg(t); }} />}
    </>
  );

  if (picker) {
    // Positive balance (owed to NESAM) is the normal case, so only the other direction is spelt out in the table.
    const balance = (n: number) => <>{rupee(Math.abs(n))}{n < 0 && <small>{partner ? "Payable to partner" : "Payable"}</small>}</>;
    const figure = (label: string, value: number, side?: boolean) => (
      <div><dt>{label}</dt><dd>{rupee(Math.abs(value))}</dd>{side && <small>{word(value, partner)}</small>}</div>
    );
    return (
      <>
        <div className="stm-bar">
          {picker}
          {summary && (
            <div className="stm-views" role="group" aria-label="View">
              <button type="button" aria-pressed={view === "summary"} onClick={() => setView("summary")}>Account summary</button>
              <button type="button" aria-pressed={view === "monthly"} onClick={() => setView("monthly")}>Monthly entries</button>
              <button type="button" aria-pressed={view === "ledger"} onClick={() => setView("ledger")}>Full ledger</button>
            </div>
          )}
          {!showSummary && !fullLedger && <label className="ds-field stm-month"><span>Month</span><MonthField label="Month" clearable={false} value={month} onChange={setMonth} /></label>}
          {ready && !showSummary && !fullLedger && <div className="stm-exports">{exportButtons}</div>}
        </div>
        {fullLedger ? <FullLedger key={`${account.type}:${account.id}`} role={account.type as "vendor" | "driver"} partnerId={account.id} /> : failed ?? (!ready ? waiting : (
          <>
            {!showSummary && <dl className="stm-figures">
              {figure("Opening balance", opening, true)}
              {figure(partner ? "Debits" : "Charges / debits", debits)}
              {figure(partner ? "Credits" : "Receipts / credits", credits)}
              {figure("Closing balance", closing, true)}
            </dl>}
            {message}
            <div className="stm-status">
              {hasOpening
                ? <span className="stm-state stm-state--ok">{verifiedLine}</span>
                : <span className="stm-state" role="status">{openingTitle}<InfoTip title={openingTitle} how={<><p>{openingProblem}</p><p>{openingHint}</p></>} /></span>}
              {partner && !showSummary && <span className="stm-deposit">Security deposit <b>{deposit ? rupee(deposit) : "Not recorded"}</b>{depositTip}</span>}
              {canFinance && <span className="stm-actions">{openingButton}{adjustmentButton}{settlementButton}{partner && <Button size="sm" variant="ghost" onClick={() => setSheet("deposit")}>Record deposit</Button>}</span>}
            </div>
            {!showSummary && findRow}
            {showSummary ? <AccountSummary account={account} lines={lines} ledger={ledger} registerDeposit={deposit} /> : <DataTable label="Statement" minWidth={760} hideTools>
              <thead><tr><th>DATE</th><th>ENTRY</th><th>{partner ? "TRIP / REFERENCE" : "REFERENCE"}</th>{!partner && <th>SOURCE</th>}<th className="ds-num">DEBIT</th><th className="ds-num">CREDIT</th><th className="ds-num">BALANCE</th></tr></thead>
              <tbody>
                <tr className="stm-edge"><td>{shortDate(`${month}-01`)}</td><td><strong>Opening balance</strong></td><td>—</td>{!partner && <td />}<td className="ds-num">—</td><td className="ds-num">—</td><td className="ds-num">{balance(opening)}</td></tr>
                {listed.map((l, i) => <tr key={i}><td>{shortDate(l.date)}</td><td><strong>{l.entry}</strong>{l.sub && <small>{l.sub}</small>}</td><td>{l.bookingId ? <BookingLink id={l.bookingId}>{l.ref}</BookingLink> : l.ref || "—"}</td>{!partner && <td>{l.source}</td>}<td className="ds-num">{l.debit ? rupee(l.debit) : "—"}</td><td className="ds-num">{l.credit ? rupee(l.credit) : "—"}</td><td className="ds-num">{balance(l.bal)}</td></tr>)}
                <tr className="stm-edge"><td>{shortDate(`${month}-${last}`)}</td><td><strong>Closing balance</strong></td><td>—</td>{!partner && <td />}<td className="ds-num">{rupee(debits)}</td><td className="ds-num">{rupee(credits)}</td><td className="ds-num">{balance(closing)}</td></tr>
              </tbody>
            </DataTable>}
          </>
        ))}
        {forms}
      </>
    );
  }

  if (failed) return failed;
  if (!ready) return waiting;
  return (
    <>
      {partner && <span className="ds-eyebrow">PARTNER ACCOUNT</span>}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div><strong className="text-[15px] text-ink">{partner ? "Monthly statement" : "Full account statement"}</strong><p className="text-[12px] text-muted">{displayName(account.name)} · {code} · {month}</p></div>
        <div className="flex gap-2">{exportButtons}</div>
      </div>
      <div className="flex flex-wrap items-end gap-4 mb-3">
        <label className="ds-field"><span>Month</span><MonthField label="Month" clearable={false} value={month} onChange={setMonth} /></label>
        <span className="text-[11px] text-muted">{partner ? "Debit: partner owes NESAM · Credit: NESAM owes partner" : "Debit increases the amount owed to NESAM; credit reduces it. Deposit stays separate."}</span>
      </div>
      <dl className="ds-facts mb-3" data-cols={4}>
        <div><dt>OPENING BALANCE</dt><dd>{rupee(Math.abs(opening))} · {word(opening, partner)}</dd></div>
        <div><dt>{partner ? "DEBITS" : "Charges / debits"}</dt><dd>{rupee(debits)}</dd></div>
        <div><dt>{partner ? "CREDITS" : "Receipts / credits"}</dt><dd>{rupee(credits)}</dd></div>
        <div><dt>CLOSING BALANCE</dt><dd>{rupee(Math.abs(closing))} · {word(closing, partner)}</dd></div>
      </dl>
      {canFinance && (
        <div className="flex flex-wrap gap-2 mb-3">
          {openingButton}
          {adjustmentButton}
          {settlementButton}
        </div>
      )}
      {message}
      {!hasOpening && <div className="ds-note mb-3" role="status"><p>{openingProblem}</p><p className="text-[11px] text-muted mt-1">{openingHint}</p></div>}
      {hasOpening && <p className="text-[11px] text-muted mb-2">{verifiedLine}</p>}
      {partner && (
        <div className="ds-note mb-3 flex flex-wrap items-center gap-3">
          <span><strong>Security deposit</strong>{depositTip} {deposit ? rupee(deposit) : "Not recorded"} · {deposit ? "Active" : "Verification pending"}</span>
          {canFinance && <Button size="sm" variant="ghost" onClick={() => setSheet("deposit")}>Record deposit</Button>}
        </div>
      )}
      {findRow}
      <DataTable label="Statement" minWidth={820} hideTools>
        <thead><tr><th>DATE</th><th>ENTRY</th><th>{partner ? "TRIP / REFERENCE" : "REFERENCE"}</th>{!partner && <th>SOURCE</th>}<th className="ds-num">DEBIT</th><th className="ds-num">CREDIT</th><th className="ds-num">RUNNING BALANCE</th></tr></thead>
        <tbody>
          <tr><td>{month}-01</td><td><strong>Opening balance</strong></td><td>—</td>{!partner && <td />}<td className="ds-num">—</td><td className="ds-num">—</td><td className="ds-num">{rupee(Math.abs(opening))} · {word(opening, partner)}</td></tr>
          {listed.map((l, i) => <tr key={i}><td>{l.date}</td><td><strong>{l.entry}</strong>{l.sub && <small>{l.sub}</small>}</td><td>{l.bookingId ? <BookingLink id={l.bookingId}>{l.ref}</BookingLink> : l.ref || "—"}</td>{!partner && <td>{l.source}</td>}<td className="ds-num">{l.debit ? rupee(l.debit) : "—"}</td><td className="ds-num">{l.credit ? rupee(l.credit) : "—"}</td><td className="ds-num">{rupee(Math.abs(l.bal))} · {word(l.bal, partner)}</td></tr>)}
          <tr><td>{month}-{last}</td><td><strong>Closing balance</strong></td><td>—</td>{!partner && <td />}<td className="ds-num">{rupee(debits)}</td><td className="ds-num">{rupee(credits)}</td><td className="ds-num">{rupee(Math.abs(closing))} · {word(closing, partner)}</td></tr>
        </tbody>
      </DataTable>
      <div className="inf-line inf-line--note mt-3"><span>How this works</span><InfoTip title="About this statement" how={<>Amounts use verified ledger entries and the selected month. Bank settlements, reversals and charges retain their original partner / trip reference. PDF opens the desktop print dialog; select Save as PDF.</>} /></div>
      {forms}
    </>
  );
}
