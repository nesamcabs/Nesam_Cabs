// FIN-09: correcting a receipt after the trip is final, and the office's decision on a waiting correction.
// The server (functions/src/paymentCorrections.ts) decides everything; this only asks and shows.
import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../../services/firebase";
import type { Booking } from "../../types";
import { Modal } from "../Feedback";
import { Field, Notice, inputCls, primaryBtn, secondaryBtn } from "../FormKit";
import { DateField } from "../DateTimePicker";
import { ActionError } from "../../services/callables";
import { decidePaymentCorrection, requestPaymentCorrection, type CorrectionKind, type CorrectionRisk } from "../../services/bookingOpsService";
import { money } from "../../utils/displayFormat";
import { formatDateTime12, toDate } from "../../utils/time";
import type { PaymentRow } from "./BookingPanels";

const msg = (e: unknown, fallback: string) => (e instanceof ActionError ? e.message : fallback);

const KINDS: { kind: CorrectionKind; label: string; hint: string; partnerOnly?: boolean }[] = [
  { kind: "paid_to_company", label: "Customer paid NESAM directly", hint: "The customer paid the office (UPI, bank or cash), not the driver. The driver's cash is given back in their wallet.", partnerOnly: true },
  { kind: "recorded_in_error", label: "Recorded in error (not received)", hint: "Nobody received this money. The customer owes it again; the driver's cash is given back.", partnerOnly: true },
  { kind: "method_changed", label: "Paid another way", hint: "The driver or partner received it, but by another method (e.g. UPI, not cash).", partnerOnly: true },
  { kind: "amount_corrected", label: "Wrong amount", hint: "The amount recorded was wrong. The right amount is recorded in its place." },
  { kind: "duplicate_entry", label: "Duplicate entry", hint: "The same money was recorded twice. This copy is reversed." },
  { kind: "dispute", label: "Disputed: hold and check", hint: "The customer and the driver disagree. The receipt is flagged; nothing moves until you correct it." },
];

export function CorrectPaymentDialog({ booking, row, rows, onClose, onDone }: { booking: Booking; row: PaymentRow; rows: PaymentRow[]; onClose: () => void; onDone: (text: string) => void }) {
  const partnerHeld = row.collectorType === "driver" || row.collectorType === "vendor";
  const kinds = KINDS.filter((k) => partnerHeld || !k.partnerOnly);
  const [kind, setKind] = useState<CorrectionKind>(kinds[0].kind);
  const [method, setMethod] = useState(row.method === "Cash" ? "UPI" : "Cash");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState(String(row.amount));
  const [date, setDate] = useState("");
  const [twin, setTwin] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const twins = rows.filter((r) => r.id !== row.id && (r.status === undefined || r.status === "Success") && r.amount === row.amount);
  const needsMethod = kind === "paid_to_company" || kind === "method_changed";
  const hint = KINDS.find((k) => k.kind === kind)?.hint;

  const go = async () => {
    if (reason.trim().length < 10) return setError("Give a reason of at least 10 characters.");
    if (needsMethod && method !== "Cash" && reference.trim().length < 4) return setError(`Enter the ${method === "UPI" ? "UPI transaction" : "bank"} reference.`);
    if (kind === "duplicate_entry" && !twin) return setError("Choose the receipt this one duplicates.");
    const n = Number(amount);
    if ((kind === "amount_corrected" || kind === "paid_to_company") && !(n > 0)) return setError("Enter the amount received.");
    setBusy(true);
    setError(null);
    try {
      const out = await requestPaymentCorrection({
        bookingId: booking.id, paymentId: row.id, kind, reason: reason.trim(),
        ...(needsMethod ? { method, reference: reference.trim() } : {}),
        ...(kind === "amount_corrected" || kind === "paid_to_company" ? { amount: n } : {}),
        ...(kind === "paid_to_company" && date ? { paymentDate: date } : {}),
        ...(kind === "duplicate_entry" ? { duplicateOfId: twin } : {}),
      });
      onDone(out.status === "Applied" ? "Payment corrected. The original stays in the history." : `Sent for approval${out.risk?.highRisk ? `: a second person must approve (${out.risk.reasons.join("; ")})` : ""}.`);
    } catch (e) {
      setError(msg(e, "The correction was not saved."));
      setBusy(false);
    }
  };

  return (
    <Modal title="Correct payment" subtitle={`${money(row.amount)} · ${row.method} · ${booking.bookingId || booking.id}`} onClose={onClose} busy={busy} centered
      footer={<><button onClick={onClose} disabled={busy} className={secondaryBtn}>Cancel</button><button onClick={go} disabled={busy} className={primaryBtn}>{busy ? "Saving…" : "Save correction"}</button></>}>
      <div className="space-y-3">
        <Field label="What went wrong" required>
          <select value={kind} onChange={(e) => { setKind(e.target.value as CorrectionKind); setError(null); }} className={inputCls}>
            {kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
        </Field>
        {hint && <p className="text-xs text-muted">{hint}</p>}
        {needsMethod && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={kind === "paid_to_company" ? "How NESAM received it" : "Method really used"} required>
              <select value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}>
                {["UPI", "Bank Transfer", "Cash"].filter((m) => kind === "paid_to_company" || m !== row.method).map((m) => <option key={m}>{m}</option>)}
              </select>
            </Field>
            {method !== "Cash" && <Field label={method === "UPI" ? "UPI transaction ID" : "Bank reference"} required><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} className={inputCls} /></Field>}
          </div>
        )}
        {(kind === "amount_corrected" || kind === "paid_to_company") && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={kind === "amount_corrected" ? "Amount really received (₹)" : "Amount NESAM received (₹)"} required>
              <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" className={inputCls} />
            </Field>
            {kind === "paid_to_company" && <Field label="Date received"><DateField label="Date received" value={date} onChange={setDate} /></Field>}
          </div>
        )}
        {kind === "duplicate_entry" && (
          <Field label="Duplicate of" required>
            <select value={twin} onChange={(e) => setTwin(e.target.value)} className={inputCls}>
              <option value="">Choose the receipt to keep</option>
              {twins.map((r) => <option key={r.id} value={r.id}>{money(r.amount)} · {r.method} · {formatDateTime12(toDate(r.paymentDate as never)) || "—"}</option>)}
            </select>
          </Field>
        )}
        <Field label="Reason" required><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className={inputCls} placeholder="What happened, and how it was checked" /></Field>
        <p className="text-xs text-muted">The original receipt is kept and marked corrected. The driver or partner wallet changes only by a new correction entry. Issued GST invoices do not change.</p>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Modal>
  );
}

interface CorrectionDoc {
  id: string;
  paymentId: string;
  kind: CorrectionKind;
  kindLabel?: string;
  reason: string;
  status: "Requested" | "Applied" | "Rejected";
  original?: { amount: number; method: string };
  next?: { amount: number; method: string; reference?: string } | null;
  risk?: CorrectionRisk;
  needsSecondPerson?: boolean;
  requestedBy?: string;
  requestedByName?: string;
  requestedAt?: unknown;
  decidedByName?: string;
  decisionNote?: string;
}

/** The booking's corrections, newest first; finance staff with the approval right decide waiting ones. */
export function CorrectionsList({ booking, myUid, canApprove, onDone }: { booking: Booking; myUid: string; canApprove: boolean; onDone: (text: string) => void }) {
  const [items, setItems] = useState<CorrectionDoc[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => onSnapshot(query(collection(db, "payment_corrections"), where("bookingId", "==", booking.id)),
    (s) => setItems(s.docs.map((d) => ({ ...(d.data() as Omit<CorrectionDoc, "id">), id: d.id }))), () => setItems([])), [booking.id]);
  const sorted = useMemo(() => [...items].sort((a, b) => (toDate(b.requestedAt as never)?.getTime() ?? 0) - (toDate(a.requestedAt as never)?.getTime() ?? 0)), [items]);
  if (!sorted.length) return null;
  const decide = async (c: CorrectionDoc, decision: "approve" | "reject") => {
    if (decision === "reject" && note.trim().length < 5) return setError("Write why it is rejected in the note.");
    setBusy(c.id);
    setError(null);
    try {
      await decidePaymentCorrection(c.id, decision, note.trim());
      setNote("");
      onDone(decision === "approve" ? "Correction approved and applied." : "Correction rejected.");
    } catch (e) {
      setError(msg(e, "Not saved."));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold text-muted uppercase">Payment corrections</h4>
      <ul className="divide-y divide-line border border-line rounded-lg">
        {sorted.map((c) => {
          const own = c.requestedBy === myUid;
          const blocked = !!c.needsSecondPerson && own;
          return (
            <li key={c.id} className="p-3 text-sm space-y-1">
              <div className="flex justify-between gap-2">
                <span className="font-semibold text-ink">{c.kindLabel || c.kind}{c.original ? ` · ${money(c.original.amount)} ${c.original.method}` : ""}{c.next ? ` → ${money(c.next.amount)} ${c.next.method}` : ""}</span>
                <span className={`text-xs font-semibold ${c.status === "Applied" ? "text-green-700" : c.status === "Rejected" ? "text-muted" : "text-brand"}`}>{c.status === "Requested" ? "Waiting for approval" : c.status}</span>
              </div>
              <div className="text-xs text-muted">{c.reason} · asked by {c.requestedByName || "—"} {formatDateTime12(toDate(c.requestedAt as never)) || ""}</div>
              {c.risk?.highRisk && <div className="text-xs text-brand">Needs a second person: {c.risk.reasons.join("; ")}</div>}
              {c.decidedByName && <div className="text-xs text-muted">{c.status} by {c.decidedByName}{c.decisionNote ? ` · ${c.decisionNote}` : ""}</div>}
              {c.status === "Requested" && canApprove && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {blocked ? <span className="text-xs text-muted">You asked for this one: another person approves it.</span>
                    : <button onClick={() => decide(c, "approve")} disabled={busy === c.id} className={primaryBtn}>{busy === c.id ? "Saving…" : "Approve"}</button>}
                  <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Note (needed to reject)" className={`${inputCls} max-w-xs`} />
                  <button onClick={() => decide(c, "reject")} disabled={busy === c.id} className={secondaryBtn}>Reject</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
