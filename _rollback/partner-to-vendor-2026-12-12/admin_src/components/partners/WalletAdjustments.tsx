import { useEffect, useRef, useState } from "react";
import { collection, onSnapshot, query, where, type Timestamp } from "firebase/firestore";
import { db } from "../../services/firebase";
import { ActionError, callFunction, newId } from "../../services/callables";
import { money as rupee } from "../../utils/displayFormat";
import { formatDateTime12 } from "../../utils/time";
import { useAccess, useCan } from "../AccessContext";
import { Modal, Toast, useToast } from "../Feedback";
import { Badge, Button, Icon } from "../ui";

const MAX = 100000;

interface Adjustment { id: string; direction: "credit" | "debit"; amount: number; note: string; by: string; at: Date | null; reverses: string }

interface Input { role: "driver" | "vendor"; partnerId: string; reason: string; requestId?: string; direction?: "credit" | "debit"; amount?: number; reversesEntryId?: string }
const adjust = (i: Input) => callFunction<Input, { ok: boolean; duplicate: boolean }>("officeWalletAdjustment", i);

/**
 * Manual credits and debits on a partner's wallet, entered by the Master account. An entry is never edited or deleted;
 * a wrong one is reversed by an opposite entry.
 */
export default function WalletAdjustments({ role, partnerId, name }: { role: "driver" | "vendor"; partnerId: string; name: string }) {
  const isMaster = useAccess().isSuper;
  const finance = useCan("finance");
  const [rows, setRows] = useState<Adjustment[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [sheet, setSheet] = useState<{ reverse?: Adjustment } | null>(null);
  const { toast, show } = useToast(7000);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "wallet_ledger"), where("walletId", "==", `${role}_${partnerId}`), where("type", "==", "office_adjustment")),
        (snap) => setRows(snap.docs.map((d) => {
          const e = d.data();
          return { id: d.id, direction: e.direction === "debit" ? "debit" as const : "credit" as const, amount: Number(e.netAmount) || 0, note: String(e.note || ""), by: String(e.createdByName || ""), at: (e.createdAt as Timestamp | undefined)?.toDate?.() ?? null, reverses: String(e.reversesEntryId || "") };
        }).sort((a, b) => (b.at?.getTime() ?? Date.now()) - (a.at?.getTime() ?? Date.now()))),
        () => { setRows([]); setFailed(true); },
      ),
    [role, partnerId],
  );

  if (!isMaster && !finance) return null;
  const reversed = new Set((rows ?? []).map((r) => r.reverses).filter(Boolean));
  return (
    <div className="mt-5 pt-4 border-t border-line">
      <Toast toast={toast} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><strong className="text-[14px] text-ink">Office adjustments</strong><p className="text-[12px] text-muted">{isMaster ? "Manual credit or debit. Entries are never deleted; reverse a wrong one." : "Only the Master account can add or reverse an adjustment."}</p></div>
        {isMaster && <Button icon="pencil" onClick={() => setSheet({})}>Adjust wallet</Button>}
      </div>
      {failed && <p className="text-[12px] text-muted mt-2">Earlier adjustments could not be loaded.</p>}
      {rows !== null && !failed && rows.length === 0 && <p className="text-[12px] text-muted mt-2">No office adjustment yet.</p>}
      <ul className="grid gap-2 mt-3">
        {(rows ?? []).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-2 text-[13px]">
            <div className="min-w-0">
              <strong className="text-ink">{r.direction === "credit" ? "+" : "−"} {rupee(r.amount)}</strong>{" "}
              {r.reverses ? <Badge tone="neutral">Reversal</Badge> : reversed.has(r.id) ? <Badge tone="amber">Reversed</Badge> : null}
              <div className="text-[12px] text-muted">{r.note}</div>
              <div className="text-[11px] text-faint">{r.by}{r.at ? ` · ${formatDateTime12(r.at)}` : ""}</div>
            </div>
            {isMaster && !r.reverses && !reversed.has(r.id) && <Button size="sm" variant="ghost" onClick={() => setSheet({ reverse: r })}>Reverse</Button>}
          </li>
        ))}
      </ul>
      {sheet && <AdjustDialog role={role} partnerId={partnerId} name={name} reverse={sheet.reverse} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); show(t); }} />}
    </div>
  );
}

function AdjustDialog({ role, partnerId, name, reverse, onClose, onDone }: { role: "driver" | "vendor"; partnerId: string; name: string; reverse?: Adjustment; onClose: () => void; onDone: (t: string) => void }) {
  const [direction, setDirection] = useState<"" | "credit" | "debit">("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id per dialog: pressing again after a lost reply cannot post the amount twice.
  const requestId = useRef(newId("adj"));
  const value = Number(amount);
  const shownDirection = reverse ? (reverse.direction === "credit" ? "debit" : "credit") : direction;
  const shownAmount = reverse ? reverse.amount : value;
  const edit = (fn: () => void) => { fn(); setConfirming(false); setError(null); };

  const next = async () => {
    if (!reverse && !direction) return setError("Choose credit or debit.");
    if (!reverse && !(value >= 1 && value <= MAX && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6)) return setError(`Enter an amount from ₹1 to ${rupee(MAX)}.`);
    if (reason.trim().length < 10) return setError("Give the reason (at least 10 characters). The partner sees it.");
    if (!confirming) { setError(null); return setConfirming(true); }
    setBusy(true);
    try {
      await adjust(reverse
        ? { role, partnerId, reason: reason.trim(), reversesEntryId: reverse.id }
        : { role, partnerId, reason: reason.trim(), requestId: requestId.current, direction: direction as "credit" | "debit", amount: value });
      onDone(`${name}: ${rupee(shownAmount)} ${shownDirection} recorded.`);
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "The wallet was not changed.");
      setBusy(false);
    }
  };

  return (
    <Modal title={reverse ? "Reverse adjustment" : "Adjust wallet"} subtitle={name} onClose={onClose} busy={busy}
      footer={<Button variant={shownDirection === "debit" ? "danger" : "primary"} loading={busy} onClick={next}>{confirming ? `Confirm ${rupee(shownAmount)} ${shownDirection}` : "Review"}</Button>}>
      <div className="grid gap-3">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        {!reverse && (
          <>
            <label className="ds-field"><span>Type</span><select className="ds-select" value={direction} onChange={(e) => edit(() => setDirection(e.target.value as "" | "credit" | "debit"))}><option value="">Choose</option><option value="credit">Credit · NESAM adds money to the partner</option><option value="debit">Debit · NESAM deducts money from the partner</option></select></label>
            <label className="ds-field"><span>Amount ₹ · up to {rupee(MAX)}</span><input className="ds-input" type="number" inputMode="decimal" min="1" max={MAX} value={amount} onChange={(e) => edit(() => setAmount(e.target.value))} /></label>
          </>
        )}
        {reverse && <div className="ds-note">This adds a {shownDirection} of <strong>{rupee(shownAmount)}</strong> to cancel the {reverse.direction} entered earlier. Both stay in the history.</div>}
        <label className="ds-field"><span>Reason · the partner sees it</span><input className="ds-input" value={reason} maxLength={300} onChange={(e) => edit(() => setReason(e.target.value))} /></label>
        {confirming && <div className="ds-note"><strong>Check before confirming:</strong> {rupee(shownAmount)} {shownDirection} on {name}'s wallet. It cannot be edited or deleted.</div>}
      </div>
    </Modal>
  );
}
