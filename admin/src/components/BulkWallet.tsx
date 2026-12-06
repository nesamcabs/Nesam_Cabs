import { useEffect, useMemo, useState } from "react";
import { subscribeDrivers, subscribeVendors } from "../services/adminFirestoreService";
import { ActionError, callFunction, newId } from "../services/callables";
import type { Driver, Vendor } from "../types";
import { useAccess } from "./AccessContext";
import { Notice } from "./FormKit";
import { Lane } from "./RuleBoard";
import InfoTip from "./ui/InfoTip";
import "../styles/ruleBoard.css";
import "../styles/updates.css";

const MAX = 100;
const MAX_RUPEES = 100000;

interface Person { key: string; role: "driver" | "vendor"; id: string; name: string; phone: string }
interface Result { saved: number; failed: { role: string; partnerId: string; why: string }[] }

/** Updates → Bulk Wallet: the same credit or debit for many partners at once. Master account only. */
export default function BulkWallet() {
  const master = useAccess().isSuper;
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [find, setFind] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [direction, setDirection] = useState<"credit" | "debit">("credit");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [requestId, setRequestId] = useState(() => newId("bulk"));

  useEffect(() => subscribeDrivers(setDrivers), []);
  useEffect(() => subscribeVendors(setVendors), []);

  // Fleet drivers have no wallet: the vendor's wallet is the one to adjust.
  const people = useMemo<Person[]>(() => [
    ...vendors.map((v) => ({ key: `vendor_${v.id}`, role: "vendor" as const, id: v.id, name: v.companyName || v.name || v.owner, phone: v.phone })),
    ...drivers.filter((d) => !d.vendorId).map((d) => ({ key: `driver_${d.id}`, role: "driver" as const, id: d.id, name: d.name, phone: d.phone })),
  ].sort((a, b) => a.name.localeCompare(b.name)), [drivers, vendors]);
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    return q ? people.filter((p) => p.name.toLowerCase().includes(q) || p.phone.includes(q)) : people;
  }, [people, find]);

  const rupees = Number(amount);
  const problem = !picked.size ? "Tick at least one partner."
    : picked.size > MAX ? `Tick at most ${MAX} partners at a time.`
    : !Number.isInteger(rupees) || rupees < 1 || rupees > MAX_RUPEES ? `Enter a whole amount from ₹1 to ₹${MAX_RUPEES.toLocaleString("en-IN")}.`
    : reason.trim().length < 10 ? "Write the reason (at least 10 characters). Each partner sees it."
    : word.trim().toUpperCase() !== "BULK" ? "Type BULK to confirm." : "";

  const toggle = (key: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(key); else n.delete(key); return n; });
  const send = async () => {
    if (problem || busy) return;
    setBusy(true); setMsg(null);
    try {
      const chosen = people.filter((p) => picked.has(p.key)).map((p) => ({ role: p.role, partnerId: p.id }));
      const out = await callFunction<unknown, Result>("officeBulkWalletAdjustment", { requestId, direction, amount: rupees, reason, partners: chosen });
      setResult(out);
      setMsg({ ok: out.failed.length === 0, text: `${out.saved} saved${out.failed.length ? `, ${out.failed.length} not saved` : ""}.` });
      setPicked(new Set()); setWord(""); setAmount(""); setReason(""); setRequestId(newId("bulk"));
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ActionError ? e.message : "Not saved. Check your permissions and try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="up-page">
      <div className="rb-sheet up-sheet">
        <div className="rb-head"><h3>Bulk wallet</h3>
          <InfoTip title="Bulk wallet" what="Puts the same credit (bonus) or debit (penalty) in the wallets of many partners at once." how="Each partner gets their own NESAM office adjustment with your reason and is told. Each one can be reversed alone, from that partner's Wallet tab. A partner that cannot be saved does not stop the others." caution="Master account only. This moves real money; check the names and the amount before you confirm. Fleet drivers have no wallet, so adjust their vendor." />
        </div>
        {!master ? <div className="rb-note"><Notice tone="error">Only the Master account can use this page.</Notice></div> : null}
        <Lane icon="wallet" title="Amount" fieldsClass="up-three">
          <div className="rb-tile"><div className="rb-name"><label htmlFor="bw-dir">What to do</label></div>
            <div className="rb-box up-text"><select id="bw-dir" value={direction} disabled={!master || busy} onChange={(e) => setDirection(e.target.value as "credit" | "debit")}><option value="credit">Credit (add money)</option><option value="debit">Debit (take money)</option></select></div></div>
          <div className="rb-tile"><div className="rb-name"><label htmlFor="bw-amt">Each partner · ₹</label></div>
            <div className="rb-box up-text"><input id="bw-amt" inputMode="numeric" value={amount} disabled={!master || busy} onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 6))} /></div></div>
          <div className="rb-tile"><div className="rb-name"><label htmlFor="bw-why">Reason (partners see it)</label></div>
            <div className="rb-box up-text"><input id="bw-why" value={reason} maxLength={300} disabled={!master || busy} onChange={(e) => setReason(e.target.value)} /></div></div>
        </Lane>
        <Lane icon="users" title={`Partners · ${picked.size} ticked`} fieldsClass="up-one">
          <div className="rb-tile"><div className="rb-name"><label htmlFor="bw-find">Find by name or mobile</label></div>
            <div className="rb-box up-text"><input id="bw-find" value={find} onChange={(e) => setFind(e.target.value)} /></div></div>
          <div className="rb-note" style={{ maxHeight: 280, overflow: "auto" }}>
            {shown.map((p) => (
              <label key={p.key} style={{ display: "flex", gap: 10, padding: "4px 0" }}>
                <input type="checkbox" checked={picked.has(p.key)} disabled={!master || busy} onChange={(e) => toggle(p.key, e.target.checked)} />
                <span>{p.name || "No name"} · {p.role === "vendor" ? "Nesam Partner" : "Nesam Driver"}{p.phone ? ` · ${p.phone}` : ""}</span>
              </label>
            ))}
            {!shown.length ? <p>No partner found.</p> : null}
          </div>
          <div className="rb-foot up-foot">
            <button type="button" disabled={!master || busy} onClick={() => setPicked(new Set(shown.slice(0, MAX).map((p) => p.key)))}>Tick the first {Math.min(MAX, shown.length)} shown</button>
            <button type="button" disabled={!picked.size || busy} onClick={() => setPicked(new Set())}>Clear</button>
          </div>
        </Lane>
        {problem && (picked.size > 0 || amount || reason) ? <p className="rb-error" role="alert">{problem}</p> : null}
        {msg ? <div className="rb-note"><Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice></div> : null}
        {result?.failed.length ? <div className="rb-note"><ul>{result.failed.map((f) => <li key={`${f.role}_${f.partnerId}`}>{people.find((p) => p.key === `${f.role}_${f.partnerId}`)?.name ?? f.partnerId}: {f.why}</li>)}</ul></div> : null}
        <div className="rb-foot up-foot">
          <label>Type BULK to confirm <input value={word} disabled={!master || busy} onChange={(e) => setWord(e.target.value)} style={{ width: 90 }} /></label>
          <button type="button" onClick={() => void send()} disabled={!master || !!problem || busy}>{busy ? "Saving…" : direction === "credit" ? `Credit ${picked.size} partners` : `Debit ${picked.size} partners`}</button>
        </div>
      </div>
    </div>
  );
}
