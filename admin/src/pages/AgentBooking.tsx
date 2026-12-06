// Updates → Agent Booking: the switch and rules, 12-hour invite links, agents with their money, withdrawals and the
// bookings agents made.
import { Fragment, useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { getDownloadURL, ref } from "firebase/storage";
import { db, storage } from "../services/firebase";
import { describeDataError, subscribeToCollection, subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError, callFunction, newId } from "../services/callables";
import { useCan, useCanDo } from "../components/AccessContext";
import { Notice } from "../components/FormKit";
import { Lane, Tile } from "../components/RuleBoard";
import InfoTip from "../components/ui/InfoTip";
import { formatName } from "../domain/names";
import { formatDateTime12 } from "../utils/time";
import "../styles/ruleBoard.css";
import "../styles/updates.css";
import "../styles/agentBooking.css";

type AgentStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
type Action = "approve" | "reject" | "suspend" | "reactivate";
interface Stamp { toMillis: () => number }
interface Invite { id: string; note?: string; status?: string; expiresAt?: Stamp; createdAt?: Stamp }
interface Agent {
  id: string; code?: string; name?: string; business?: string; address?: string; phone?: string; email?: string; upi?: string;
  panNumber?: string; aadhaarFront?: string; aadhaarBack?: string; panPhoto?: string; selfie?: string;
  /** Applications made before the Aadhaar and PAN photos were asked separately. */
  idKind?: string; idPhoto?: string;
  status?: AgentStatus; reason?: string; createdAt?: Stamp;
  deposit?: { amount?: number; note?: string };
}
interface Wallet { id: string; available?: number; pending?: number; reserved?: number; earned?: number }
interface Payout { id: string; agentCode?: string; agentName?: string; amount?: number; upi?: string; tdsAmount?: number; payableAmount?: number; status?: string; reference?: string; createdAt?: Stamp }
interface AgentBookingRow {
  id: string; bookingCode?: string; agentCode?: string; agentName?: string; customerName?: string; fare?: number; payout?: number;
  mode?: "fixed" | "bid"; payment?: string; companyPercent?: number; split?: { company?: number; agent?: number }; createdAt?: Stamp;
}
interface Rules {
  on?: boolean; priceRule?: "fare" | "extra"; maxExtra?: number; companyPercent?: number; minPayoutPercent?: number;
  deposit?: number; cancelCharge?: number; fixed?: boolean; bid?: boolean; tdsPercent?: number;
}
type Saved = { agent?: Rules } | null | undefined;

const STATUS: Record<AgentStatus, string> = { PENDING: "Waiting", APPROVED: "Active", REJECTED: "Rejected", SUSPENDED: "Suspended" };
const ORDER: AgentStatus[] = ["PENDING", "APPROVED", "SUSPENDED", "REJECTED"];
const millis = (s?: Stamp) => s?.toMillis?.() ?? 0;
const rupees = (n?: number) => `₹${(n ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const errorText = (e: unknown) => (e instanceof ActionError ? e.message : describeDataError(e));
const timeLeft = (ms: number) => {
  const minutes = Math.max(0, Math.ceil(ms / 60000));
  return `${Math.floor(minutes / 60)} h ${minutes % 60} m left`;
};
const newest = <T extends { createdAt?: Stamp }>(rows: T[]) => [...rows].sort((a, b) => millis(b.createdAt) - millis(a.createdAt));

/** Opens one applicant photo in a new tab. The tab is opened first, so the browser does not block it. */
async function openPhoto(path: string, fail: (text: string) => void) {
  const tab = window.open("", "_blank");
  try {
    const url = await getDownloadURL(ref(storage, path));
    if (tab) tab.location.href = url;
    else window.location.assign(url);
  } catch (e) {
    tab?.close();
    fail(describeDataError(e));
  }
}

// ── Switch and rules ─────────────────────────────────────────────────────

interface Form { on: boolean; priceRule: "fare" | "extra"; maxExtra: string; companyPercent: string; minPayoutPercent: string; deposit: string; cancelCharge: string; fixed: boolean; bid: boolean; tdsPercent: string }

const formOf = (r: Rules): Form => ({
  on: r.on === true, priceRule: r.priceRule === "extra" ? "extra" : "fare", maxExtra: String(r.maxExtra ?? 0),
  companyPercent: r.companyPercent === undefined ? "" : String(r.companyPercent), minPayoutPercent: String(r.minPayoutPercent ?? 80),
  deposit: String(r.deposit ?? 0), cancelCharge: String(r.cancelCharge ?? 0), fixed: r.fixed !== false, bid: r.bid !== false, tdsPercent: String(r.tdsPercent ?? 0),
});

const wholeIn = (v: string, min: number, max: number) => /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max;

function problemOf(f: Form): string {
  if (!wholeIn(f.companyPercent, 0, 100)) return "Enter NESAM's percent of the margin (0 to 100).";
  if (!wholeIn(f.minPayoutPercent, 1, 100)) return "Lowest driver payout: 1 to 100 percent.";
  if (!wholeIn(f.deposit, 0, 1000000)) return "Security deposit: whole rupees, 0 for none.";
  if (!wholeIn(f.cancelCharge, 0, 100000)) return "Cancel charge: whole rupees, 0 for none.";
  if (f.priceRule === "extra" && !wholeIn(f.maxExtra, 1, 100000)) return "Enter the highest extra amount.";
  if (!f.fixed && !f.bid) return "Keep Fixed payout or Bidding on.";
  if (!(Number(f.tdsPercent) >= 0 && Number(f.tdsPercent) <= 30)) return "TDS: 0 to 30 percent.";
  return "";
}

function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className={`rb-switch ${checked ? "is-on" : ""}`}>
      <label>{label}<input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></label>
    </div>
  );
}

function RulesSheet({ saved, canEdit }: { saved: Saved; canEdit: boolean }) {
  const [form, setForm] = useState<Form>(() => formOf({}));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const incoming = JSON.stringify(saved?.agent ?? {});
  useEffect(() => {
    if (!dirty) setForm(formOf(JSON.parse(incoming) as Rules));
  }, [incoming, dirty]);
  const set = (part: Partial<Form>) => { setForm((f) => ({ ...f, ...part })); setDirty(true); setMsg(null); };
  const off = !canEdit || busy || saved === undefined;
  // Switching off never waits for the rest of the form to be filled.
  const problem = form.on ? problemOf(form) : "";
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const n = (v: string) => (wholeIn(v, 0, 1000000) ? Number(v) : 0);
      await setDoc(doc(db, "settings", "updates"), {
        agent: {
          on: form.on, priceRule: form.priceRule, maxExtra: n(form.maxExtra), minPayoutPercent: n(form.minPayoutPercent) || 80,
          deposit: n(form.deposit), cancelCharge: n(form.cancelCharge), fixed: form.fixed, bid: form.bid, tdsPercent: Number(form.tdsPercent) || 0,
          ...(wholeIn(form.companyPercent, 0, 100) ? { companyPercent: Number(form.companyPercent) } : {}),
        },
        updatedAt: serverTimestamp(),
      }, { merge: true });
      setDirty(false);
      setMsg({ ok: true, text: "Saved." });
    } catch (e) {
      setMsg({ ok: false, text: describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };
  const digits = (key: keyof Form) => (v: string) => set({ [key]: v.replace(/\D/g, "") } as Partial<Form>);

  return (
    <div className="rb-sheet up-sheet">
      <div className="rb-head">
        <h3>Agent Booking</h3>
        <InfoTip title="Agent Booking" what="Agents are a separate account that books trips for their own customers, with Agent Login in the Vendor app."
          how="Margin = the fare quoted to the customer minus the driver payout, both without GST. NESAM keeps its percent of the margin; the rest goes to the agent's wallet after a completed, paid trip. Charges added at the end of a trip are not shared. Switched off: no Agent Login, links, applications or new bookings." />
      </div>
      <Lane icon="route" title="Switch" fieldsClass="up-three">
        <Switch label="Agent Booking" checked={form.on} disabled={off} onChange={(on) => set({ on })} />
        <Switch label="Fixed payout" checked={form.fixed} disabled={off} onChange={(fixed) => set({ fixed })} />
        <Switch label="Bidding" checked={form.bid} disabled={off} onChange={(bid) => set({ bid })} />
      </Lane>
      <Lane icon="badge-indian-rupee" title="Money" fieldsClass="up-three">
        <Tile label="NESAM share of the margin" unit="%" info={null} value={form.companyPercent} disabled={off} inputMode="numeric" onChange={digits("companyPercent")} />
        <Tile label="Lowest driver payout" unit="% of fare" info={null} value={form.minPayoutPercent} disabled={off} inputMode="numeric" onChange={digits("minPayoutPercent")} />
        <Tile label="Cancel after driver assigned" unit="₹" info={null} value={form.cancelCharge} disabled={off} inputMode="numeric" onChange={digits("cancelCharge")} />
      </Lane>
      <Lane icon="files" title="Withdrawal" fieldsClass="up-three">
        <Tile label="TDS on agent withdrawal" unit="% · 0 for none" info={null} value={form.tdsPercent} disabled={off} onChange={(v) => set({ tdsPercent: v.replace(/[^\d.]/g, "") })} />
      </Lane>
      <Lane icon="wallet" title="Price and deposit" fieldsClass="up-three">
        <div className="rb-tile">
          <div className="rb-name"><span className="up-name">Customer price</span></div>
          <div className="rb-seg" role="radiogroup" aria-label="Customer price">
            {([["fare", "NESAM fare only"], ["extra", "Agent can add"]] as const).map(([key, text]) => (
              <button key={key} type="button" role="radio" aria-checked={form.priceRule === key} disabled={off} onClick={() => set({ priceRule: key })}>{text}</button>
            ))}
          </div>
        </div>
        <Tile label="Highest extra" unit="₹" info={null} value={form.maxExtra} disabled={off || form.priceRule !== "extra"} inputMode="numeric" onChange={digits("maxExtra")} />
        <Tile label="Security deposit" unit="₹" info={null} value={form.deposit} disabled={off} inputMode="numeric" onChange={digits("deposit")} />
      </Lane>
      {problem && dirty ? <p className="rb-error" role="alert">{problem}</p> : null}
      {msg ? <div className="rb-note"><Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice></div> : null}
      <div className="rb-foot up-foot">
        {canEdit ? <button type="button" disabled={!dirty || !!problem || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button> : <p>Changing these needs system access.</p>}
      </div>
    </div>
  );
}

// ── Agents ───────────────────────────────────────────────────────────────

type Ask = { kind: "reject" | "suspend" | "deposit" | "adjust" };
const ASK_LABEL = { reject: "Reject", suspend: "Suspend", deposit: "Save deposit", adjust: "Add / take" } as const;

function AgentRow({ agent, wallet, canEdit, canPay, onFail }: { agent: Agent; wallet?: Wallet; canEdit: boolean; canPay: boolean; onFail: (text: string) => void }) {
  const [asking, setAsking] = useState<Ask | null>(null);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const status = agent.status ?? "PENDING";
  const money = asking?.kind === "deposit" || asking?.kind === "adjust";
  const close = () => { setAsking(null); setReason(""); setAmount(""); };
  const run = async (name: string, data: Record<string, unknown>) => {
    setBusy(true); onFail("");
    try {
      await callFunction(name, { agentId: agent.id, ...data });
      close();
    } catch (e) {
      onFail(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const decide = (action: Action) => run("decideAgent", { action, reason });
  const submit = () => {
    if (!asking) return;
    if (asking.kind === "deposit") void run("setAgentDeposit", { amount: Number(amount), note: reason });
    else if (asking.kind === "adjust") void run("adjustAgentWallet", { amount: Number(amount), note: reason, requestId: newId("adj") });
    else void decide(asking.kind);
  };
  const papers: [string | undefined, string][] = [
    [agent.aadhaarFront, "Aadhaar front"], [agent.aadhaarBack, "Aadhaar back"], [agent.panPhoto, "PAN card"], [agent.selfie, "Selfie"],
    [agent.idPhoto, `${agent.idKind ?? "ID"} photo`],
  ];
  const ready = reason.trim().length >= 3 && (!money || /^-?\d+$/.test(amount));

  return (
    <li className="ag-agent">
      <div className="ag-who">
        <strong>{formatName(agent.name ?? "")}</strong>
        <span>{agent.code ? `${agent.code} · ` : ""}{agent.phone}{agent.email ? ` · ${agent.email}` : ""}</span>
      </div>
      <div className="ag-what">
        <span>{agent.business} · {agent.address}</span>
        <span>UPI {agent.upi}{agent.panNumber ? ` · PAN ${agent.panNumber}` : ""}</span>
        <span>
          {papers.filter(([path]) => path).map(([path, label], i) => (
            <Fragment key={label}>
              {i ? " · " : null}
              <button type="button" className="ag-link" onClick={() => void openPhoto(path!, onFail)}>{label}</button>
            </Fragment>
          ))}
        </span>
        {status === "APPROVED" || status === "SUSPENDED" ? (
          <span className="ag-money">Wallet {rupees(wallet?.available)} · Waiting {rupees(wallet?.pending)} · Earned {rupees(wallet?.earned)} · Deposit {rupees(agent.deposit?.amount)}</span>
        ) : null}
        {agent.reason ? <span className="ag-reason">Reason: {agent.reason}</span> : null}
      </div>
      <span className={`ag-status is-${status.toLowerCase()}`}>{STATUS[status]}</span>
      <div className="ag-actions">
        {canEdit && !asking && status === "PENDING" ? <>
          <button type="button" disabled={busy} onClick={() => void decide("approve")}>{busy ? "Working…" : "Approve"}</button>
          <button type="button" className="ag-second" disabled={busy} onClick={() => setAsking({ kind: "reject" })}>Reject</button>
        </> : null}
        {canPay && !asking && (status === "APPROVED" || status === "SUSPENDED") ? <>
          <button type="button" className="ag-second" onClick={() => { setAsking({ kind: "deposit" }); setAmount(String(agent.deposit?.amount ?? 0)); }}>Deposit</button>
          <button type="button" className="ag-second" onClick={() => setAsking({ kind: "adjust" })}>Wallet</button>
        </> : null}
        {canEdit && !asking && status === "APPROVED" ? <button type="button" className="ag-second" onClick={() => setAsking({ kind: "suspend" })}>Suspend</button> : null}
        {canEdit && !asking && status === "SUSPENDED" ? <button type="button" disabled={busy} onClick={() => void decide("reactivate")}>Reactivate</button> : null}
      </div>
      {asking ? (
        <div className="ag-ask">
          {money ? <input value={amount} className="ag-amount" inputMode="numeric" aria-label="Amount in rupees"
            placeholder={asking.kind === "deposit" ? "Deposit held ₹" : "+500 or -200"} onChange={(e) => setAmount(e.target.value.replace(/[^\d-]/g, ""))} /> : null}
          <input value={reason} autoFocus maxLength={200} aria-label={money ? "Reference or note" : "Reason"}
            placeholder={money ? "Reference / note" : "Reason (the agent sees this)"} onChange={(e) => setReason(e.target.value)} />
          <button type="button" disabled={busy || !ready} onClick={submit}>{busy ? "Working…" : ASK_LABEL[asking.kind]}</button>
          <button type="button" className="ag-second" disabled={busy} onClick={close}>Back</button>
        </div>
      ) : null}
    </li>
  );
}

function PayoutRow({ payout, canPay, onFail }: { payout: Payout; canPay: boolean; onFail: (text: string) => void }) {
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const decide = async (action: "paid" | "reject") => {
    setBusy(true); onFail("");
    try {
      await callFunction("decideAgentPayout", { requestId: payout.id, action, reference });
    } catch (e) {
      onFail(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="ag-invite">
      <span>{payout.agentCode} · {formatName(payout.agentName ?? "")} · UPI {payout.upi}{payout.tdsAmount ? ` · TDS ${rupees(payout.tdsAmount)}, transfer ${rupees(payout.payableAmount)}` : ""}{payout.status !== "Pending" ? ` · ${payout.reference}` : ""}</span>
      <strong>{rupees(payout.amount)}</strong>
      {payout.status !== "Pending" ? <span className={`ag-status ${payout.status === "Paid" ? "is-approved" : ""}`}>{payout.status}</span> : canPay ? <>
        <input value={reference} maxLength={120} aria-label="Transfer reference or reason" placeholder="UPI reference / reason" onChange={(e) => setReference(e.target.value)} />
        <button type="button" disabled={busy || reference.trim().length < 3} onClick={() => void decide("paid")}>Mark paid</button>
        <button type="button" className="ag-second" disabled={busy || reference.trim().length < 3} onClick={() => void decide("reject")}>Reject</button>
      </> : <span className="ag-status">Waiting</span>}
    </li>
  );
}

function BookingRow({ row, onOpen }: { row: AgentBookingRow; onOpen: (id: string) => void }) {
  const [status, setStatus] = useState("");
  useEffect(() => subscribeToDocument<{ status?: string }>(`bookings/${row.id}`, (b) => setStatus(b?.status ?? ""), () => setStatus("")), [row.id]);
  return (
    <li className="ag-invite">
      <span>
        <button type="button" className="ag-link" onClick={() => onOpen(row.id)}>{row.bookingCode}</button>
        {" · "}{row.agentCode} · {formatName(row.customerName ?? "")} · {row.payment} · {row.mode === "bid" ? "Bidding" : "Fixed"} {rupees(row.payout)}
        {" · "}{formatDateTime12(millis(row.createdAt) || Date.now())}
      </span>
      <strong>{rupees(row.fare)}</strong>
      <span className="ag-money">{row.split ? `NESAM ${rupees(row.split.company)} · Agent ${rupees(row.split.agent)}` : `NESAM ${row.companyPercent}% of margin`}</span>
      {status ? <span className="ag-status">{status}</span> : null}
    </li>
  );
}

export default function AgentBooking({ onOpenBooking }: { onOpenBooking: (id: string) => void }) {
  const canEdit = useCan("system") && useCanDo("Settings", "edit");
  const canPay = useCan("finance") && useCanDo("Accounts", "approve") && canEdit;
  const [saved, setSaved] = useState<Saved>(undefined);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [bookings, setBookings] = useState<AgentBookingRow[]>([]);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [note, setNote] = useState("");
  const [fresh, setFresh] = useState<{ id: string; link: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => subscribeToDocument<{ agent?: Rules }>("settings/updates", setSaved, setError), []);
  useEffect(() => subscribeToCollection<Invite>("agent_invites", setInvites, setError), []);
  useEffect(() => subscribeToCollection<Agent>("agents", setAgents, setError), []);
  useEffect(() => subscribeToCollection<Wallet>("agent_wallets", setWallets, setError), []);
  useEffect(() => subscribeToCollection<Payout>("agent_payouts", setPayouts, setError), []);
  useEffect(() => subscribeToCollection<AgentBookingRow>("agent_bookings", setBookings, setError), []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const on = saved?.agent?.on === true;
  const generate = async () => {
    setCreating(true); setError(""); setCopied(false);
    try {
      const r = await callFunction<{ note: string }, { token: string; link: string; invitationId: string }>("createAgentInvite", { note: note.trim() });
      setFresh({ id: r.invitationId, link: r.link, token: r.token });
      setNote("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setCreating(false);
    }
  };
  const cancel = async (id: string) => {
    setError("");
    try {
      await callFunction("revokeAgentInvite", { invitationId: id });
      if (fresh?.id === id) setFresh(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setError("Copy did not work. Select the link and copy it.");
    }
  };

  const open = newest(invites.filter((i) => i.status === "Issued" && millis(i.expiresAt) > now));
  const listed = [...agents].sort((a, b) => ORDER.indexOf(a.status ?? "PENDING") - ORDER.indexOf(b.status ?? "PENDING") || millis(b.createdAt) - millis(a.createdAt));
  const withdrawals = newest(payouts).sort((a, b) => Number(b.status === "Pending") - Number(a.status === "Pending")).slice(0, 30);
  const recent = newest(bookings).slice(0, 30);
  const shared = fresh ? fresh.link || fresh.token : "";

  return (
    <div className="up-page">
      {error ? <Notice tone="error">{error}</Notice> : null}
      <RulesSheet saved={saved} canEdit={canEdit} />

      <div className="rb-sheet up-sheet">
        <div className="rb-head">
          <h3>Invite link</h3>
          <InfoTip title="Invite link" what="One link registers one agent and works for 12 hours." how="The agent opens it, signs in with the mobile number and sends the details. Approval can be done later. The link is shown only once, so copy it now; if it is lost, cancel it and make a new one." />
        </div>
        <div className="ag-body">
          {canEdit ? (
            <div className="ag-make">
              <input value={note} maxLength={60} aria-label="Who is this link for" placeholder="Who is it for? (optional)" onChange={(e) => setNote(e.target.value)} />
              <button type="button" disabled={!on || creating} onClick={() => void generate()}>{creating ? "Working…" : "Generate link"}</button>
            </div>
          ) : null}
          {fresh ? (
            <div className="ag-fresh">
              <code>{shared}</code>
              <div>
                <button type="button" onClick={() => void copy(shared)}>{copied ? "Copied" : "Copy"}</button>
                {fresh.link ? <a href={`https://wa.me/?text=${encodeURIComponent(`NESAM Agent registration (valid for 12 hours): ${fresh.link}`)}`} target="_blank" rel="noreferrer">WhatsApp</a> : null}
                <button type="button" className="ag-second" onClick={() => void cancel(fresh.id)}>Cancel</button>
              </div>
              {!fresh.link ? <span className="ag-reason">The Vendor portal address is not set on the server, so only the code is shown.</span> : null}
            </div>
          ) : null}
          {open.length ? (
            <ul className="ag-list">
              {open.map((i) => (
                <li key={i.id} className="ag-invite">
                  <span>{i.note || "Unnamed link"} · made {formatDateTime12(millis(i.createdAt) || now)}</span>
                  <strong>{timeLeft(millis(i.expiresAt) - now)}</strong>
                  {canEdit ? <button type="button" className="ag-second" onClick={() => void cancel(i.id)}>Cancel link</button> : null}
                </li>
              ))}
            </ul>
          ) : <p className="ag-empty">No link is waiting.</p>}
        </div>
      </div>

      <div className="rb-sheet up-sheet">
        <div className="rb-head">
          <h3>Applications and agents</h3>
          <InfoTip title="Agent money" what="Deposit records the security deposit you received. Wallet adds or takes money by hand." how="Collect the deposit by UPI or cash and record the total held here. Use a plus amount to add to the wallet and a minus amount to take from it. Both need finance access." />
        </div>
        <div className="ag-body">
          {listed.length ? <ul className="ag-list">{listed.map((a) => <AgentRow key={a.id} agent={a} wallet={wallets.find((w) => w.id === a.id)} canEdit={canEdit} canPay={canPay} onFail={setError} />)}</ul> : <p className="ag-empty">No applications yet.</p>}
        </div>
      </div>

      <div className="rb-sheet up-sheet">
        <div className="rb-head"><h3>Agent withdrawals</h3></div>
        <div className="ag-body">
          {withdrawals.length ? <ul className="ag-list">{withdrawals.map((p) => <PayoutRow key={p.id} payout={p} canPay={canPay} onFail={setError} />)}</ul> : <p className="ag-empty">No requests.</p>}
        </div>
      </div>

      <div className="rb-sheet up-sheet">
        <div className="rb-head">
          <h3>Agent bookings</h3>
          <InfoTip title="Agent bookings" what="The latest 30 bookings made by agents." how="They are normal bookings: open one to see the duty, choose or change a bid, reassign or cancel it." />
        </div>
        <div className="ag-body">
          {recent.length ? <ul className="ag-list">{recent.map((r) => <BookingRow key={r.id} row={r} onOpen={onOpenBooking} />)}</ul> : <p className="ag-empty">No agent bookings yet.</p>}
        </div>
      </div>
    </div>
  );
}
