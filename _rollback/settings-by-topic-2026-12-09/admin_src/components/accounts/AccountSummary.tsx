import { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot } from "firebase/firestore";
import type { Booking } from "../../types";
import type { AccountRef } from "./RegisterForms";
import type { StatementGroup, StatementLine } from "./Statement";
import { db } from "../../services/firebase";
import { subscribeWallets, walletKey, type LedgerEntry, type PayoutRequest, type Wallet } from "../../services/earningsService";
import { subscribePayoutRequests } from "../../services/adminFirestoreService";
import { useBookings } from "../../hooks/useOfficeData";
import { Button } from "../ui";
import InfoTip from "../ui/InfoTip";
import { exportRows } from "../../utils/exportData";
import { money as rupee } from "../../utils/displayFormat";
import { isoDateIST } from "../../utils/time";

/** Partner's side of an account: plus is money for the partner, minus is money for NESAM. */
const net = (lines: StatementLine[]) => Math.round(lines.reduce((s, l) => s + l.credit - l.debit, 0) * 100) / 100;
const signed = (n: number) => (n < 0 ? `− ${rupee(-n)}` : rupee(n));
const standing = (n: number) => (n > 0 ? "NESAM owes the partner" : n < 0 ? "Partner owes NESAM" : "Settled");
const longDate = (d: Date) => d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

/** The lines of one group, added up by entry name. */
function parts(lines: StatementLine[], sign: 1 | -1) {
  const by = new Map<string, { count: number; total: number }>();
  for (const l of lines) {
    const name = l.entry.charAt(0).toUpperCase() + l.entry.slice(1);
    const row = by.get(name) ?? { count: 0, total: 0 };
    by.set(name, { count: row.count + 1, total: row.total + sign * (l.credit - l.debit) });
  }
  return [...by].map(([name, v]) => ({ name, ...v }));
}

/** The whole account as on today: bookings, the A–F working, what is still open and the deposit. */
export default function AccountSummary({ account, lines, ledger, registerDeposit }: { account: AccountRef; lines: StatementLine[]; ledger: LedgerEntry[]; registerDeposit: number }) {
  const bookingState = useBookings();
  const [wallet, setWallet] = useState<Wallet | undefined>();
  const [payouts, setPayouts] = useState<PayoutRequest[] | null>(null);
  const [deposit, setDeposit] = useState<{ amount: number; status: string } | null>(null);
  const key = walletKey(account.type === "vendor" ? "vendor" : "driver", account.id);

  useEffect(() => subscribeWallets((all) => setWallet(all.get(key)), () => setWallet(undefined)), [key]);
  useEffect(() => subscribePayoutRequests((rows) => setPayouts(rows as PayoutRequest[]), () => setPayouts(null)), []);
  useEffect(() => {
    setDeposit(null);
    return onSnapshot(doc(collection(db, "partner_deposits"), key), (s) => {
      const d = s.data();
      setDeposit(d ? { amount: Number(d.amount) || 0, status: String(d.status || "Not paid") } : null);
    }, () => setDeposit(null));
  }, [key]);

  const today = isoDateIST(new Date());
  const upto = useMemo(() => lines.filter((l) => l.date <= today), [lines, today]);
  const of = (g: StatementGroup) => upto.filter((l) => l.group === g);
  const a = net(of("opening"));
  const b = net(of("earnings"));
  const c = -net(of("paid")) || 0;
  const d = net(of("adjustments"));
  const e = net(of("collections"));
  const closing = net(upto);

  const mine = useMemo(() => ledger.filter((x) => x.actorType === account.type && x.actorId === account.id && x.status !== "cancelled"), [ledger, account.type, account.id]);
  const sum = (rows: LedgerEntry[]) => rows.reduce((s, x) => s + x.netAmount, 0);
  const lastRecharge = mine.filter((x) => x.type === "wallet_recharge" && x.createdAt).sort((x, y) => y.createdAt!.getTime() - x.createdAt!.getTime())[0];
  const waitingCustomer = sum(mine.filter((x) => x.direction === "credit" && x.status === "pending"));
  const requested = sum(mine.filter((x) => x.type === "payout" && x.status === "reserved"));
  const held = sum(mine.filter((x) => x.status === "held"));
  const idKey = account.type === "vendor" ? "vendorId" : "driverId";
  const tds = payouts?.filter((p) => p[idKey] === account.id && p.status === "Paid").reduce((s, p) => s + (Number(p.tdsAmount) || 0), 0);

  // A trip counts for the account it settles to: the bill's partner, or (not billed yet) the assigned one.
  const counts = useMemo(() => {
    const zero = () => ({ all: 0, retail: 0, corporate: 0 });
    const total = zero(), billed = zero(), unbilled = zero();
    for (const bk of bookingState.rows ?? []) {
      if (bk.status !== "Completed") continue;
      const f = bk.finance;
      const isBilled = !!f && f.partnerType === account.type && f.partnerId === account.id;
      const waiting = !f && (account.type === "vendor" ? bk.assignedVendorId === account.id : bk.assignedDriverId === account.id && !bk.assignedVendorId);
      if (!isBilled && !waiting) continue;
      const side = (bk as Booking & { businessAccountId?: string }).businessAccountId ? "corporate" : "retail";
      for (const row of [total, isBilled ? billed : unbilled]) { row.all += 1; row[side] += 1; }
    }
    return { total, billed, unbilled };
  }, [bookingState.rows, account.type, account.id]);
  const loadingTrips = bookingState.rows === null;
  const count = (n: number) => (loadingTrips ? "…" : n.toLocaleString("en-IN"));

  const depositText = deposit && deposit.amount > 0 && deposit.status !== "Refunded" ? `${rupee(deposit.amount)} · ${deposit.status}` : registerDeposit ? rupee(registerDeposit) : "Not recorded";
  const working: { letter: string; label: string; value: number; how: string; rows?: ReturnType<typeof parts> }[] = [
    { letter: "A", label: "Opening balance", value: a, how: "The opening amount recorded by the office. Plus is owed to the partner; minus is owed to NESAM." },
    { letter: "B", label: "Total earnings", value: b, how: "Trip payouts, toll reimbursements and approved extra charges, including those waiting for the customer's payment.", rows: parts(of("earnings"), 1) },
    { letter: "C", label: "Paid to the partner", value: c, how: "Payouts and bank settlements to the partner. A payout already requested is counted here too.", rows: parts(of("paid"), -1) },
    { letter: "D", label: "Adjustments and penalties", value: d, how: "Office adjustments and penalty deductions.", rows: parts(of("adjustments"), 1) },
    { letter: "E", label: "Cash, recharges and dues", value: e, how: "Fares the partner collected in cash (minus), wallet recharges and dues paid to NESAM (plus).", rows: parts(of("collections"), 1) },
  ];
  const open: [string, string][] = [
    ["Earnings waiting for customer payment", rupee(waitingCustomer)],
    ["Payout requested, not paid yet", rupee(requested)],
    ["Completed trips not billed yet", count(counts.unbilled.all)],
    ["Payment held for finance review", rupee(held)],
    ["TDS taken from paid payouts", tds === undefined ? "—" : rupee(tds)],
    ["Wallet balance available now", wallet ? signed(wallet.available) : rupee(0)],
    ["Refundable security deposit", depositText],
  ];

  const exp = (fmt: "xlsx" | "print") => exportRows(`${account.name} account summary ${today}`, ["Item", "Detail", "Amount"], [
    ["Total bookings", `Retail ${counts.total.retail} · Corporate ${counts.total.corporate}`, counts.total.all],
    ["Billed", `Retail ${counts.billed.retail} · Corporate ${counts.billed.corporate}`, counts.billed.all],
    ["Not billed", `Retail ${counts.unbilled.retail} · Corporate ${counts.unbilled.corporate}`, counts.unbilled.all],
    ...working.flatMap((w) => [[`(${w.letter}) ${w.label}`, "", w.value], ...(w.rows ?? []).map((r) => ["", `${r.name} (${r.count})`, r.total])]),
    ["(F) Closing balance (A + B − C + D + E)", standing(closing), closing],
    ...open.map(([label, value]) => [label, "", value]),
  ], fmt);

  return (
    <div className="sum">
      <div className="sum-hero" data-side={closing < 0 ? "due" : "ok"}>
        <span>Balance as on today</span>
        <strong>{signed(closing)}</strong>
        <em>{standing(closing)}</em>
        <small>{lastRecharge ? <>Last wallet recharge: {rupee(lastRecharge.netAmount)} on {longDate(lastRecharge.createdAt!)}</> : "No wallet recharge yet"}</small>
        <div className="sum-exports"><Button size="sm" icon="printer" onClick={() => exp("print")}>Save as PDF</Button><Button size="sm" icon="sheet" onClick={() => exp("xlsx")}>Export Excel</Button></div>
      </div>

      <table className="sum-table sum-trips" aria-label="Booking summary">
        <thead><tr><th>Bookings</th><th>All</th><th>Retail</th><th>Corporate</th></tr></thead>
        <tbody>
          {([["Total bookings", counts.total], ["Billed", counts.billed], ["Not billed", counts.unbilled]] as const).map(([label, row]) => (
            <tr key={label}><th scope="row">{label}</th><td>{count(row.all)}</td><td>{count(row.retail)}</td><td>{count(row.corporate)}</td></tr>
          ))}
        </tbody>
      </table>

      <div className="sum-rows">
        {working.map((w) => {
          const head = <><b>{w.letter}</b><span>{w.label}</span><InfoTip title={w.label} how={<>{w.how}</>} /><strong>{signed(w.value)}</strong></>;
          return w.rows ? (
            <details key={`${account.id}:${w.letter}`}>
              <summary className="sum-row">{head}</summary>
              <dl>
                {w.rows.length === 0 && <div><dt>No entries yet</dt></div>}
                {w.rows.map((r) => <div key={r.name}><dt>{r.name} <small>× {r.count}</small></dt><dd>{signed(r.total)}</dd></div>)}
              </dl>
            </details>
          ) : <div key={w.letter} className="sum-row">{head}</div>;
        })}
        <div className="sum-row sum-row--total"><b>F</b><span>Closing balance <small>A + B − C + D + E</small></span><strong>{signed(closing)}</strong></div>
      </div>

      <h3 className="sum-title">Pending and deposit</h3>
      <dl className="sum-open">
        {open.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
    </div>
  );
}
