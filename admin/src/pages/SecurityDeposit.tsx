import "../styles/securityDeposit.css";
import { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, serverTimestamp, setDoc, type Timestamp } from "firebase/firestore";
import { db, auth } from "../services/firebase";
import { callFunction } from "../services/callables";
import { describeDataError, subscribeDrivers, subscribeVendors } from "../services/adminFirestoreService";
import { useAccess, useCan, useCanDo } from "../components/AccessContext";
import { ErrorBanner, Modal, Toast, useToast } from "../components/Feedback";
import { Field, Notice, inputCls, primaryBtn, secondaryBtn } from "../components/FormKit";
import InfoTip from "../components/ui/InfoTip";
import PowerSwitch from "../components/PowerSwitch";
import { MORE_HELP } from "../domain/helpContent";
import { formatDateTime12 } from "../utils/time";
import type { Driver, Vendor } from "../types";
import { money } from "../utils/displayFormat";
import { displayName } from "../utils/displayFormat";

// Security deposit desk. Two things live here:
//   1. The policy: whether a refundable security deposit is mandatory and how much, for vendors and for owner drivers
//      (settings/security_deposit). The vendor and driver apps show it on the Wallet with what is still to pay; an owner driver
//      pays that amount in one payment and cannot type another one.
//   2. What each partner has paid (partner_deposits, written by setSecurityDeposit and by the online top-up in the Partner app).
// Recording or correcting a partner's deposit goes through setSecurityDeposit (functions/src/partnerOps.ts); the policy is a
// settings document, writable by finance.
//   3. "Paid first" (the same document): those who paid get a new duty at once, the others after the minutes set here.
//   4. For one partner: an amount of their own (setDepositRequirement) and, by the Master, moving money they put in the
//      working wallet into the deposit (moveWalletToDeposit). Both in functions/src/depositOffice.ts.

const DEPOSIT_STATUSES = ["Not paid", "Active", "Refund requested", "Refunded", "Adjusted"] as const;
const MAX_AMOUNT = 1000000;

interface Deposit { id: string; partyType: string; partyId: string; amount: number; status: string; reference: string; updatedAt: Date | null; requiredAmount?: number }
interface Policy { vendorRequired: boolean; vendorAmount: number; driverRequired: boolean; driverAmount: number; agentRequired: boolean; agentAmount: number; message: string; updatedAt: Date | null; priorityOn: boolean; priorityMinutes: number }
const DEFAULT_WAIT = 5;
const MAX_WAIT = 120;
// An agent's deposit is held on the agent's own record (agents/{id}.deposit, written by setAgentDeposit), not in partner_deposits.
interface AgentRec { id: string; name: string; status: string; paid: number; reference: string; updatedAt: Date | null }

const dateOf = (v: unknown): Date | null => (v && typeof (v as Timestamp).toDate === "function" ? (v as Timestamp).toDate() : null);
const s = (v: unknown) => (typeof v === "string" ? v : "");
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const rupee = (v: number) => money(v);
const APPROVED = ["Approved", "APPROVED", "Active"];

const PILL = {
  ok: "bg-ok-bg border-ok-line text-ok",
  warn: "bg-warn-bg border-warn-line text-warn",
  bad: "bg-red-50 border-red-200 text-red-700",
  neutral: "bg-neutral-bg border-line text-muted",
} as const;

interface Row { key: string; deposit: Deposit | null; partyType: "vendor" | "driver" | "agent"; partyId: string; name: string; paid: number; required: number; due: number; state: "Complete" | "Partly paid" | "Not paid" | "Refund requested" | "Refunded" | "Adjusted" | "Not required" }

export default function SecurityDeposit() {
  // Changing needs finance access and an Accounts right that changes records; viewing Accounts is not enough.
  const holdsFinance = useCan("finance");
  const accountsRights = [useCanDo("Accounts", "create"), useCanDo("Accounts", "edit"), useCanDo("Accounts", "approve")];
  const canFinance = holdsFinance && accountsRights.some(Boolean);
  const { toast, show } = useToast(6000);
  const [policy, setPolicy] = useState<Policy | null | undefined>(undefined);
  const [deposits, setDeposits] = useState<Deposit[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const isMaster = useAccess().isSuper;
  const [moveFor, setMoveFor] = useState<Row | null>(null);
  const [gate, setGate] = useState<{ driver: boolean; vendor: boolean }>({ driver: false, vendor: false });
  const [priorityOn, setPriorityOn] = useState(false);
  const [priorityMinutes, setPriorityMinutes] = useState(String(DEFAULT_WAIT));
  const [agents, setAgents] = useState<AgentRec[]>([]);
  const [loadError, setLoadError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "due" | "complete" | "refund">("all");
  const [depositFor, setDepositFor] = useState<Partial<Deposit> | null>(null);

  // Form for the policy
  const [required, setRequired] = useState(false);
  const [amount, setAmount] = useState("");
  const [driverRequired, setDriverRequired] = useState(false);
  const [driverAmount, setDriverAmount] = useState("");
  const [agentRequired, setAgentRequired] = useState(false);
  const [agentAmount, setAgentAmount] = useState("");
  const [message, setMessage] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    setLoadError("");
    const fail = () => setLoadError("The security deposit data could not be loaded. Check your access and connection.");
    const unsubs = [
      onSnapshot(doc(db, "settings", "security_deposit"), (snap) => {
        const d = snap.data();
        setPolicy(d ? { vendorRequired: d.vendorRequired === true, vendorAmount: n(d.vendorAmount), driverRequired: d.driverRequired === true, driverAmount: n(d.driverAmount), agentRequired: d.agentRequired === true, agentAmount: n(d.agentAmount), message: s(d.message), updatedAt: dateOf(d.updatedAt), priorityOn: d.priorityOn === true, priorityMinutes: n(d.priorityMinutes) || DEFAULT_WAIT } : null);
      }, () => { fail(); setPolicy(null); }),
      onSnapshot(collection(db, "partner_deposits"), (snap) => setDeposits(snap.docs.map((d) => {
        const x = d.data();
        return { id: d.id, partyType: s(x.partyType), partyId: s(x.partyId), amount: n(x.amount), status: s(x.status) || "Not paid", reference: s(x.reference), updatedAt: dateOf(x.updatedAt), requiredAmount: n(x.requiredAmount) };
      })), fail),
      subscribeVendors(setVendors, fail),
      subscribeDrivers(setDrivers, fail),
      // Updates → Deposit Rule stops an unpaid partner altogether, which "Paid first" does not.
      onSnapshot(doc(db, "settings", "updates"), (snap) => setGate({ driver: snap.data()?.depositGate?.driver === true, vendor: snap.data()?.depositGate?.vendor === true }), () => setGate({ driver: false, vendor: false })),
      // Agents are readable by the system role only; a finance-only office simply sees no agent rows.
      onSnapshot(collection(db, "agents"), (snap) => setAgents(snap.docs.map((d) => {
        const x = d.data();
        const dep = (x.deposit ?? {}) as Record<string, unknown>;
        return { id: d.id, name: s(x.business) || s(x.name) || d.id, status: s(x.status), paid: n(dep.amount), reference: s(dep.note), updatedAt: dateOf(dep.at) };
      })), () => setAgents([])),
    ];
    return () => unsubs.forEach((u) => u());
  }, [retryKey]);

  // Fill the form from the stored policy until the office starts editing.
  useEffect(() => {
    if (policy === undefined || dirty) return;
    setRequired(policy?.vendorRequired ?? false);
    setAmount(policy ? String(policy.vendorAmount) : "");
    setDriverRequired(policy?.driverRequired ?? false);
    setDriverAmount(policy?.driverAmount ? String(policy.driverAmount) : "");
    setAgentRequired(policy?.agentRequired ?? false);
    setAgentAmount(policy?.agentAmount ? String(policy.agentAmount) : "");
    setMessage(policy?.message ?? "");
    setPriorityOn(policy?.priorityOn ?? false);
    setPriorityMinutes(String(policy?.priorityMinutes ?? DEFAULT_WAIT));
  }, [policy, dirty]);

  const requiredAmount = policy?.vendorRequired ? policy.vendorAmount : 0;
  const requiredDriverAmount = policy?.driverRequired ? policy.driverAmount : 0;
  const requiredAgentAmount = policy?.agentRequired ? policy.agentAmount : 0;

  const rows = useMemo<Row[]>(() => {
    const byId = new Map(deposits.map((d) => [d.id, d]));
    const out: Row[] = [];
    for (const v of vendors.filter((x) => APPROVED.includes(x.status))) {
      const d = byId.get(`vendor_${v.id}`) ?? null;
      byId.delete(`vendor_${v.id}`);
      out.push(rowOf("vendor", v.id, v.companyName || v.name || v.id, d, requiredAmount));
    }
    for (const x of drivers.filter((d) => APPROVED.includes(d.status) && !d.vendorId)) {
      const d = byId.get(`driver_${x.id}`) ?? null;
      byId.delete(`driver_${x.id}`);
      out.push(rowOf("driver", x.id, x.name || x.id, d, requiredDriverAmount));
    }
    // Drivers no longer in the approved list appear while they have a deposit record, as do vendors no longer in the approved list (nothing is required of those).
    for (const d of byId.values()) {
      const vendor = d.partyType === "vendor" ? vendors.find((v) => v.id === d.partyId) : undefined;
      out.push(rowOf(d.partyType === "vendor" ? "vendor" : "driver", d.partyId, d.partyType === "vendor" ? vendor?.companyName || d.partyId : d.partyId, d, d.partyType === "vendor" ? 0 : requiredDriverAmount));
    }
    for (const a of agents.filter((x) => APPROVED.includes(x.status))) {
      const held: Deposit | null = a.paid > 0 || a.reference ? { id: `agent_${a.id}`, partyType: "agent", partyId: a.id, amount: a.paid, status: a.paid > 0 ? "Active" : "Not paid", reference: a.reference, updatedAt: a.updatedAt } : null;
      out.push(rowOf("agent", a.id, a.name, held, requiredAgentAmount));
    }
    return out;
  }, [deposits, vendors, drivers, agents, requiredAmount, requiredDriverAmount, requiredAgentAmount]);

  const shown = rows.filter((r) => {
    const q = search.trim().toLowerCase();
    if (q && !`${r.name} ${r.partyId}`.toLowerCase().includes(q)) return false;
    if (filter === "due") return r.due > 0 && r.state !== "Refund requested" && r.state !== "Refunded" && r.state !== "Adjusted";
    if (filter === "complete") return r.state === "Complete";
    if (filter === "refund") return r.state === "Refund requested";
    return true;
  });
  const vendorRows = rows.filter((r) => r.partyType === "vendor");
  const completeCount = vendorRows.filter((r) => r.state === "Complete").length;
  const dueCount = vendorRows.filter((r) => r.due > 0 && ["Not paid", "Partly paid"].includes(r.state)).length;
  const held = deposits.filter((d) => d.status === "Active").reduce((sum, d) => sum + d.amount, 0);

  const value = Number(amount);
  const problem = required && (!amount || !Number.isSafeInteger(value) || value < 1 || value > MAX_AMOUNT) ? `Enter the required deposit in whole rupees (up to ${rupee(MAX_AMOUNT)}).` : null;
  const driverValue = Number(driverAmount);
  const driverProblem = driverRequired && (!driverAmount || !Number.isSafeInteger(driverValue) || driverValue < 1 || driverValue > MAX_AMOUNT) ? `Enter the Nesam driver recharge in whole rupees (up to ${rupee(MAX_AMOUNT)}).` : null;
  const agentValue = Number(agentAmount);
  const agentProblem = agentRequired && (!agentAmount || !Number.isSafeInteger(agentValue) || agentValue < 1 || agentValue > MAX_AMOUNT) ? `Enter the agent deposit in whole rupees (up to ${rupee(MAX_AMOUNT)}).` : null;
  const stored = policy ? { required: policy.vendorRequired, amount: policy.vendorAmount, driverRequired: policy.driverRequired, driverAmount: policy.driverAmount, agentRequired: policy.agentRequired, agentAmount: policy.agentAmount, message: policy.message } : { required: false, amount: 0, driverRequired: false, driverAmount: 0, agentRequired: false, agentAmount: 0, message: "" };
  const wait = Number(priorityMinutes);
  const waitProblem = priorityOn && (!Number.isSafeInteger(wait) || wait < 1 || wait > MAX_WAIT) ? `Enter the wait from 1 to ${MAX_WAIT} minutes.` : null;
  const priorityChanged = priorityOn !== (policy?.priorityOn ?? false) || (priorityOn && wait !== (policy?.priorityMinutes ?? DEFAULT_WAIT));
  const changed = dirty && (priorityChanged || required !== stored.required || (required && value !== stored.amount) || driverRequired !== stored.driverRequired || (driverRequired && driverValue !== stored.driverAmount) || agentRequired !== stored.agentRequired || (agentRequired && agentValue !== stored.agentAmount) || message.trim() !== stored.message);

  const savePolicy = async () => {
    if (problem || driverProblem || agentProblem || waitProblem || busy || !canFinance) return;
    setBusy(true); setFormError("");
    try {
      await setDoc(doc(db, "settings", "security_deposit"), {
        vendorRequired: required,
        vendorAmount: required ? value : (policy?.vendorAmount ?? 0),
        driverRequired,
        driverAmount: driverRequired ? driverValue : (policy?.driverAmount ?? 0),
        agentRequired,
        agentAmount: agentRequired ? agentValue : (policy?.agentAmount ?? 0),
        message: message.trim().slice(0, 240),
        priorityOn,
        priorityMinutes: priorityOn ? wait : (policy?.priorityMinutes ?? DEFAULT_WAIT),
        updatedAt: serverTimestamp(),
        updatedBy: auth.currentUser?.uid ?? "",
      }, { merge: true });
      setDirty(false);
      show(`Saved. Nesam Partners: ${required ? rupee(value) : "not mandatory"} · Nesam Drivers: ${driverRequired ? rupee(driverValue) : "not set"} · Agents: ${agentRequired ? rupee(agentValue) : "not mandatory"}.`);
    } catch (e) {
      setFormError(describeDataError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-5">
      <Toast toast={toast} />
      {loadError && <ErrorBanner message={loadError} onRetry={() => setRetryKey((k) => k + 1)} />}
      <h1 className="text-xl font-bold text-ink">Security deposit</h1>

      <section id="secdep">
        <dl className="sd-band">
          {[
            { label: "Required per Nesam partner", value: policy === undefined ? "—" : policy?.vendorRequired ? rupee(policy.vendorAmount) : "Not set", tone: policy?.vendorRequired ? "" : "!text-muted" },
            { label: "Nesam Partners complete", value: `${completeCount} / ${vendorRows.length}`, tone: "!text-ok" },
            { label: "Nesam Partners with deposit due", value: dueCount, tone: dueCount ? "!text-amber-700" : "" },
            { label: "Deposits held", value: rupee(held), tone: "" },
          ].map((c) => (
            <div key={c.label}>
              <dt>{c.label}</dt>
              <dd className={c.tone}>{c.value}</dd>
            </div>
          ))}
        </dl>

        <div className="sd-head">
          <h2>Deposit policy</h2>
          <InfoTip {...MORE_HELP.deposit} />
        </div>
        {!canFinance && <div className="sd-notice"><Notice tone="info">You can view the policy. Changing it needs finance permission.</Notice></div>}

        <fieldset disabled={!canFinance || busy || policy === undefined}>
          <div className="sd-parties">
            <div className="sd-party">
              <div className="sd-party__top">
                <h3>Nesam Partner</h3>
                <PowerSwitch checked={required} label="Security deposit is mandatory" onChange={(on) => { setRequired(on); setDirty(true); setFormError(""); }} />
              </div>
              <div className="sd-amount">
                <span aria-hidden="true">₹</span>
                <input inputMode="numeric" aria-label="Required deposit (₹)" value={amount} disabled={!required} placeholder="e.g. 25000"
                  onChange={(e) => { setAmount(e.target.value.replace(/\D/g, "").slice(0, 7)); setDirty(true); setFormError(""); }} />
              </div>
              <p>{required ? "Mandatory deposit. Paid in full or in parts." : "Off. No deposit is asked."}</p>
            </div>
            <div className="sd-party">
              <div className="sd-party__top">
                <h3>Nesam Driver</h3>
                <PowerSwitch checked={driverRequired} label="Nesam Driver recharge" onChange={(on) => { setDriverRequired(on); setDirty(true); setFormError(""); }} />
              </div>
              <div className="sd-amount">
                <span aria-hidden="true">₹</span>
                <input inputMode="numeric" aria-label="Nesam Driver amount (₹)" value={driverAmount} disabled={!driverRequired} placeholder="e.g. 2000"
                  onChange={(e) => { setDriverAmount(e.target.value.replace(/\D/g, "").slice(0, 7)); setDirty(true); setFormError(""); }} />
              </div>
              <p>{driverRequired ? "Fixed recharge. Paid once, in one payment." : "Off. Drivers cannot recharge."}</p>
            </div>
            <div className="sd-party">
              <div className="sd-party__top">
                <h3>Agent</h3>
                <PowerSwitch checked={agentRequired} label="Agent security deposit is mandatory" onChange={(on) => { setAgentRequired(on); setDirty(true); setFormError(""); }} />
              </div>
              <div className="sd-amount">
                <span aria-hidden="true">₹</span>
                <input inputMode="numeric" aria-label="Agent deposit (₹)" value={agentAmount} disabled={!agentRequired} placeholder="e.g. 5000"
                  onChange={(e) => { setAgentAmount(e.target.value.replace(/\D/g, "").slice(0, 7)); setDirty(true); setFormError(""); }} />
              </div>
              <p>{agentRequired ? "Mandatory deposit. Recorded by the office." : "Off. No deposit is asked."}</p>
            </div>
          </div>

          <div className="sd-first">
            <h3>Paid first</h3>
            <PowerSwitch checked={priorityOn} label="Those who paid get a new duty first" onChange={(on) => { setPriorityOn(on); setDirty(true); setFormError(""); }} />
            <label>
              Others get it after
              <input inputMode="numeric" aria-label="Wait in minutes" value={priorityMinutes} disabled={!priorityOn}
                onChange={(e) => { setPriorityMinutes(e.target.value.replace(/\D/g, "").slice(0, 3)); setDirty(true); setFormError(""); }} />
              minutes
            </label>
          </div>
          {priorityOn && (gate.driver || gate.vendor) && (
            <div className="sd-notice !mb-3"><Notice tone="error">Updates → Deposit Rule is on for {gate.driver && gate.vendor ? "drivers and partners" : gate.driver ? "drivers" : "partners"}: unpaid ones cannot take any duty. Switch it off there to let them take duties after the wait.</Notice></div>
          )}

          <label className="sd-note">
            <span>Note shown to Nesam partners (optional)</span>
            <textarea className={inputCls} rows={2} maxLength={240} value={message} placeholder="Why it is needed or how to pay" onChange={(e) => { setMessage(e.target.value); setDirty(true); }} />
            <small>{message.length} / 240</small>
          </label>
        </fieldset>
        {((problem || driverProblem || agentProblem || waitProblem) && dirty) && <div className="sd-notice !mb-3"><Notice tone="error">{problem || driverProblem || agentProblem || waitProblem}</Notice></div>}
        {formError && <div className="sd-notice !mb-3"><Notice tone="error">{formError}</Notice></div>}

        <div className="sd-foot">
          <span>{policy?.updatedAt ? `Last saved ${formatDateTime12(policy.updatedAt)}` : policy === null ? "No policy saved yet." : ""}</span>
          {dirty && <button className={secondaryBtn} disabled={busy} onClick={() => { setDirty(false); setFormError(""); }}>Reset</button>}
          <button className={primaryBtn} disabled={!canFinance || !changed || !!problem || !!driverProblem || !!agentProblem || !!waitProblem || busy} onClick={savePolicy}>{busy ? "Saving…" : "Save policy"}</button>
        </div>
      </section>

      <div id="secdep-list">
        <div className="sd-bar">
          <h2>Partner deposits</h2>
          <input className={`${inputCls} !w-56`} placeholder="Search partner or driver" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search deposits" />
          <select className={`${inputCls} !w-44`} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Filter deposits">
            <option value="all">All partners</option>
            <option value="due">Deposit due</option>
            <option value="complete">Complete</option>
            <option value="refund">Refund requested</option>
          </select>
          {canFinance && <button className={primaryBtn} onClick={() => setDepositFor({ partyType: "vendor", partyId: "", amount: 0, status: "Active", reference: "" })}>Record a deposit</button>}
        </div>
        {shown.length === 0 ? <div className="py-12 text-center text-sm text-muted">No partners match.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted bg-surface-2">
                <tr><th className="px-4 py-2.5">Partner</th><th className="px-4 py-2.5">Required</th><th className="px-4 py-2.5">Paid</th><th className="px-4 py-2.5">Due</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Reference</th><th className="px-4 py-2.5">Updated</th><th className="px-4 py-2.5" /></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((r) => (
                  <tr key={r.key} className="hover:bg-surface-2">
                    <td className="px-4 py-3"><div className="font-semibold text-ink">{displayName(r.name)}</div><div className="text-xs text-muted">{r.partyType === "vendor" ? "Nesam Partner" : r.partyType === "agent" ? "Agent" : "Nesam Driver"}</div></td>
                    <td className="px-4 py-3 text-body">{r.required ? rupee(r.required) : "—"}{r.deposit?.requiredAmount ? <div className="text-xs font-semibold text-brand">Own amount</div> : null}</td>
                    <td className="px-4 py-3 font-semibold">{rupee(r.paid)}</td>
                    <td className={`px-4 py-3 ${r.due > 0 ? "font-semibold text-amber-700" : "text-muted"}`}>{r.due > 0 ? rupee(r.due) : "—"}</td>
                    <td className="px-4 py-3"><span className={`inline-block px-2 py-0.5 rounded-md border text-xs font-semibold ${pillOf(r.state)}`}>{r.state}</span></td>
                    <td className="px-4 py-3 text-muted">{r.deposit?.reference || "—"}</td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">{formatDateTime12(r.deposit?.updatedAt ?? null) || "—"}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {isMaster && r.partyType !== "agent" && ["Not paid", "Active"].includes(r.deposit?.status ?? "Not paid") && <button className={`${secondaryBtn} mr-2`} onClick={() => setMoveFor(r)}>From wallet</button>}
                      {canFinance && <button className={secondaryBtn} onClick={() => setDepositFor(r.deposit ?? { partyType: r.partyType, partyId: r.partyId, amount: 0, status: "Active", reference: "" })}>{r.deposit ? "Update" : "Record"}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {depositFor && <DepositSheet initial={depositFor} vendors={vendors} drivers={drivers} agents={agents} onClose={() => setDepositFor(null)} onDone={(m) => { show(m); setDepositFor(null); }} />}
      {moveFor && <MoveSheet row={moveFor} onClose={() => setMoveFor(null)} onDone={(m) => { show(m); setMoveFor(null); }} />}
    </div>
  );
}

function rowOf(partyType: "vendor" | "driver" | "agent", partyId: string, name: string, deposit: Deposit | null, requiredAmount: number): Row {
  const paid = deposit && ["Active", "Refund requested"].includes(deposit.status) ? deposit.amount : 0;
  const required = deposit?.requiredAmount || requiredAmount;
  const status = deposit?.status ?? "Not paid";
  let state: Row["state"];
  if (status === "Refund requested" || status === "Refunded" || status === "Adjusted") state = status;
  else if (!required) state = paid > 0 ? "Complete" : "Not required";
  else state = paid >= required ? "Complete" : paid > 0 ? "Partly paid" : "Not paid";
  return { key: `${partyType}_${partyId}`, deposit, partyType, partyId, name, paid, required, due: Math.max(0, required - paid), state };
}

function pillOf(state: Row["state"]): string {
  if (state === "Complete") return PILL.ok;
  if (state === "Partly paid" || state === "Refund requested") return PILL.warn;
  if (state === "Not paid") return PILL.bad;
  return PILL.neutral;
}

function MoveSheet({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: (m: string) => void }) {
  const [balance, setBalance] = useState<number | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // One id for this popup, so a second press cannot move the money twice.
  const [requestId] = useState(() => `dm_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
  useEffect(() => onSnapshot(doc(db, "wallets", `${row.partyType}_${row.partyId}`),
    (snap) => setBalance(n(snap.data()?.available)),
    () => setError("The wallet could not be read.")), [row.partyType, row.partyId]);
  const free = Math.max(0, Math.floor(balance ?? 0));
  const suggested = Math.min(free, row.due || free);
  const value = Number(amount || suggested);

  const move = async () => {
    setError("");
    if (!Number.isSafeInteger(value) || value < 1 || value > free) { setError(`Enter an amount from ₹1 to ${rupee(free)}.`); return; }
    setBusy(true);
    try {
      await callFunction("moveWalletToDeposit", { partyType: row.partyType, partyId: row.partyId, amount: value, requestId });
      onDone(`${rupee(value)} moved from the wallet to the security deposit.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Move wallet money to deposit" onClose={onClose} busy={busy} centered
      footer={<div className="flex gap-2 justify-end"><button className={secondaryBtn} onClick={onClose} disabled={busy}>Cancel</button><button className={primaryBtn} onClick={move} disabled={busy || balance === null || free < 1}>{busy ? "Moving…" : "Move to deposit"}</button></div>}>
      <div className="space-y-3">
        <div className="font-semibold text-ink">{displayName(row.name)}</div>
        <dl className="grid grid-cols-3 gap-2 text-center">
          {[["Wallet balance", balance === null ? "—" : rupee(balance)], ["Deposit held", rupee(row.paid)], ["Deposit due", rupee(row.due)]].map(([label, text]) => (
            <div key={label} className="rounded-lg border border-line py-2"><dd className="font-bold text-ink">{text}</dd><dt className="text-xs text-muted">{label}</dt></div>
          ))}
        </dl>
        <Field label="Amount to move (₹)" required><input className={inputCls} inputMode="numeric" value={amount} placeholder={String(suggested)} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} /></Field>
        {balance !== null && free < 1 && <Notice tone="info">There is no money in this wallet to move.</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Modal>
  );
}

function DepositSheet({ initial, vendors, drivers, agents, onClose, onDone }: { initial: Partial<Deposit>; vendors: Vendor[]; drivers: Driver[]; agents: AgentRec[]; onClose: () => void; onDone: (m: string) => void }) {
  const [own, setOwn] = useState(initial.requiredAmount ? String(initial.requiredAmount) : "");
  const [partyType, setPartyType] = useState<"vendor" | "driver" | "agent">(initial.partyType === "driver" ? "driver" : initial.partyType === "agent" ? "agent" : "vendor");
  const [partyId, setPartyId] = useState(initial.partyId || "");
  const [amount, setAmount] = useState(String(initial.amount ?? ""));
  const [status, setStatus] = useState(initial.status && initial.status !== "Not paid" ? initial.status : "Active");
  const [reference, setReference] = useState(initial.reference || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editing = !!initial.partyId;

  const save = async () => {
    setError("");
    const value = Number(amount);
    if (!partyId) { setError("Choose the partner."); return; }
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_AMOUNT) { setError("Enter the deposit in whole rupees."); return; }
    setBusy(true);
    try {
      // An agent's deposit has its own server action (it needs a reference of at least 3 characters).
      if (partyType === "agent") {
        if (reference.trim().length < 3) { setError("Enter the receipt / reference."); setBusy(false); return; }
        await callFunction("setAgentDeposit", { agentId: partyId, amount: value, note: reference.trim() });
      } else {
        // The deposit record is written only when something in it changed, so setting an own amount alone adds no history.
        const untouched = value === (initial.amount ?? 0) && status === (initial.status && initial.status !== "Not paid" ? initial.status : "Active") && reference.trim() === (initial.reference ?? "");
        const ownChanged = Number(own || 0) !== (initial.requiredAmount ?? 0);
        if (ownChanged) await callFunction("setDepositRequirement", { partyType, partyId, requiredAmount: Number(own || 0) });
        if (!(untouched && ownChanged)) await callFunction("setSecurityDeposit", { partyType, partyId, amount: value, status, reference: reference.trim() });
      }
      onDone("Security deposit saved.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={editing ? "Update security deposit" : "Record a security deposit"} onClose={onClose} busy={busy} centered
      footer={<div className="flex gap-2 justify-end"><button className={secondaryBtn} onClick={onClose} disabled={busy}>Cancel</button><button className={primaryBtn} onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button></div>}>
      <div className="space-y-3">
        {!editing && (
          <Field label="Partner type">
            <select className={inputCls} value={partyType} onChange={(e) => { setPartyType(e.target.value as "vendor" | "driver" | "agent"); setPartyId(""); }}>
              <option value="vendor">Nesam Partner</option>
              <option value="driver">Nesam Driver</option>
              <option value="agent">Agent</option>
            </select>
          </Field>
        )}
        {!editing && partyType === "vendor" ? (
          <Field label="Nesam Partner" required>
            <select className={inputCls} value={partyId} onChange={(e) => setPartyId(e.target.value)}>
              <option value="">Select a Nesam partner</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{displayName(v.companyName) || displayName(v.name) || v.id}</option>)}
            </select>
          </Field>
        ) : !editing && partyType === "agent" ? (
          <Field label="Agent" required>
            <select className={inputCls} value={partyId} onChange={(e) => setPartyId(e.target.value)}>
              <option value="">Select an agent</option>
              {agents.filter((a) => APPROVED.includes(a.status)).map((a) => <option key={a.id} value={a.id}>{displayName(a.name) || a.id}</option>)}
            </select>
          </Field>
        ) : !editing ? (
          <Field label="Nesam Driver" required>
            <select className={inputCls} value={partyId} onChange={(e) => setPartyId(e.target.value)}>
              <option value="">Select a Nesam driver</option>
              {drivers.filter((d) => APPROVED.includes(d.status) && !d.vendorId).map((d) => <option key={d.id} value={d.id}>{displayName(d.name) || d.id}</option>)}
            </select>
          </Field>
        ) : null}
        <Field label="Amount held (₹)" required hint="The total deposit held for this partner, not the amount being added."><input className={inputCls} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} /></Field>
        {partyType !== "agent" && (
          <Field label="Status">
            <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)}>{DEPOSIT_STATUSES.map((x) => <option key={x}>{x}</option>)}</select>
          </Field>
        )}
        {partyType !== "agent" && (
          <Field label="Own required amount (₹)" hint="Only for this one. Leave empty to use the common amount.">
            <input className={inputCls} inputMode="numeric" value={own} onChange={(e) => setOwn(e.target.value.replace(/\D/g, "").slice(0, 7))} />
          </Field>
        )}
        <Field label="Receipt / reference"><input className={inputCls} value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} /></Field>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Modal>
  );
}
