import { BookingLink } from "../components/peek/BookingLink";
import { useEffect, useMemo, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query, type Timestamp } from "firebase/firestore";
import { getDownloadURL, ref as storageRef } from "firebase/storage";
import { db, storage } from "../services/firebase";
import { callFunction } from "../services/callables";
import { subscribeVendors } from "../services/adminFirestoreService";
import { useAccess, useCan } from "../components/AccessContext";
import { partnerRequestsQuery } from "../services/partnerRequestsQuery";
import DriverTripRequests from "../components/priority/DriverTripRequests";
import { ErrorBanner, Modal, Toast, useToast } from "../components/Feedback";
import { Field, Notice, inputCls, primaryBtn, secondaryBtn } from "../components/FormKit";
import { formatDateTime12 } from "../utils/time";
import type { Vendor } from "../types";
import { money } from "../utils/displayFormat";
import { displayName } from "../utils/displayFormat";
import InfoTip from "../components/ui/InfoTip";
import FindBox, { found } from "../components/ui/FindBox";

// Office desk for requests that partners (owner-drivers and vendors) send from the Driver and Partner apps:
// duty cancellation (with the charge quoted when the request was submitted), bank-detail changes and document
// renewals, plus partner payments (working-wallet recharges and dues). Security deposits have their own page (Security Deposit).
// Every decision goes through decidePartnerRequest (functions/src/partnerOps.ts).

type RequestType = "cancellation" | "bank_change" | "document_renewal";
type RequestStatus = "Pending" | "Approved" | "Declined";

interface PartnerRequest {
  id: string;
  type: RequestType;
  status: RequestStatus;
  partyType: "driver" | "vendor";
  partyId: string;
  partyName: string;
  bookingId: string;
  bookingCode: string;
  route: string;
  pickupAt: Date | null;
  acceptedAt: Date | null;
  requestedAt: Date | null;
  reasonLabel: string;
  details: string;
  quotedPenalty: number;
  ruleLabel: string;
  finalPenalty: number | null;
  adminReason: string;
  decidedByName: string;
  decidedAt: Date | null;
  accountHolder: string;
  accountLast4: string;
  ifsc: string;
  bankName: string;
  branchName: string;
  upiId: string;
  note: string;
  entityType: string;
  entityName: string;
  documentLabel: string;
  expiry: string;
  previousExpiry: string;
  filePath: string;
  fileName: string;
}

interface Recharge { id: string; kind: "recharge" | "dues"; partyType: string; partyName: string; amount: number; status: string; paymentId: string; createdAt: Date | null; applied: number; held: number; review: boolean }

const dateOf = (v: unknown): Date | null => (v && typeof (v as Timestamp).toDate === "function" ? (v as Timestamp).toDate() : null);
const s = (v: unknown) => (typeof v === "string" ? v : "");
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const rupee = (v: number) => money(v);

function toRequest(id: string, d: Record<string, unknown>): PartnerRequest {
  return {
    id, type: (s(d.type) || "cancellation") as RequestType, status: (s(d.status) || "Pending") as RequestStatus,
    partyType: d.partyType === "vendor" ? "vendor" : "driver", partyId: s(d.partyId), partyName: s(d.partyName),
    bookingId: s(d.bookingId), bookingCode: s(d.bookingCode), route: s(d.route), pickupAt: dateOf(d.pickupAt), acceptedAt: dateOf(d.acceptedAt),
    requestedAt: dateOf(d.requestedAt) ?? dateOf(d.createdAt), reasonLabel: s(d.reasonLabel), details: s(d.details), quotedPenalty: n(d.quotedPenalty),
    ruleLabel: s(d.ruleLabel), finalPenalty: typeof d.finalPenalty === "number" ? d.finalPenalty : null, adminReason: s(d.adminReason),
    decidedByName: s(d.decidedByName), decidedAt: dateOf(d.decidedAt), accountHolder: s(d.accountHolder), accountLast4: s(d.accountLast4), ifsc: s(d.ifsc), bankName: s(d.bankName), branchName: s(d.branchName), upiId: s(d.upiId), note: s(d.note),
    entityType: s(d.entityType), entityName: s(d.entityName), documentLabel: s(d.documentLabel), expiry: s(d.expiry), previousExpiry: s(d.previousExpiry),
    filePath: s(d.filePath), fileName: s(d.fileName),
  };
}

const TYPE_LABEL: Record<RequestType, string> = { cancellation: "Duty cancellation", bank_change: "Bank change", document_renewal: "Document renewal" };
const PILL: Record<RequestStatus, string> = {
  Pending: "bg-warn-bg border-warn-line text-warn",
  Approved: "bg-ok-bg border-ok-line text-ok",
  Declined: "bg-neutral-bg border-line text-muted",
};

type Tab = "pending" | "cancellation" | "bank_change" | "document_renewal" | "recharges";

export default function PartnerRequests({ onOpenBooking }: { onOpenBooking?: (id: string) => void }) {
  const [requests, setRequests] = useState<PartnerRequest[]>([]);
  const [recharges, setRecharges] = useState<Recharge[]>([]);
  const [duePayments, setDuePayments] = useState<Recharge[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [tab, setTab] = useState<Tab>("pending");
  const [find, setFind] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const { toast, show } = useToast(6000);
  const canFinance = useCan("finance");
  const access = useAccess();

  useEffect(() => {
    setLoadError("");
    const fail = () => setLoadError("Partner requests could not be loaded. Check your access and connection.");
    const unsubs = [
      onSnapshot(partnerRequestsQuery(access), (snap) => {
        // Newest first (a staff member without the bank-details right reads an unordered query).
        setRequests(snap.docs.map((d) => toRequest(d.id, d.data())).sort((a, b) => (b.requestedAt?.getTime() ?? 0) - (a.requestedAt?.getTime() ?? 0)));
        setLoading(false);
      }, () => { fail(); setLoading(false); }),
      subscribeVendors(setVendors),
    ];
    if (canFinance) {
      unsubs.push(onSnapshot(query(collection(db, "wallet_recharges"), orderBy("createdAt", "desc"), limit(200)), (snap) => setRecharges(snap.docs.map((d) => {
        const x = d.data();
        return { id: d.id, kind: "recharge" as const, partyType: s(x.partyType), partyName: s(x.partyName), amount: n(x.amount), status: s(x.status), paymentId: s(x.paymentId), createdAt: dateOf(x.createdAt), applied: 0, held: 0, review: false };
      })), () => undefined));
      unsubs.push(onSnapshot(query(collection(db, "due_payments"), orderBy("createdAt", "desc"), limit(200)), (snap) => setDuePayments(snap.docs.map((d) => {
        const x = d.data();
        const paymentIds = [s(x.paymentId), ...(Array.isArray(x.unmatchedPaymentIds) ? x.unmatchedPaymentIds.map(s) : [])].filter(Boolean);
        return {
          id: d.id, kind: "dues" as const, partyType: s(x.partyType), partyName: s(x.partyName),
          amount: n(x.totalCapturedPaise ?? x.capturedPaise) / 100, status: s(x.status),
          paymentId: [...new Set(paymentIds)].join(", "), createdAt: dateOf(x.createdAt),
          applied: n(x.totalAppliedPaise ?? x.appliedPaise) / 100,
          held: n(x.totalHeldPaise ?? x.heldPaise) / 100, review: x.reconciliation === "review",
        };
      })), () => undefined));
    }
    return () => unsubs.forEach((u) => u());
  }, [retryKey, canFinance, access]);

  const payments = useMemo(
    () => [...recharges, ...duePayments].sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0)),
    [recharges, duePayments],
  );
  const vendorName = (id: string) => vendors.find((v) => v.id === id)?.companyName || id;
  const pending = requests.filter((r) => r.status === "Pending");
  const list = (tab === "pending" ? pending : requests.filter((r) => r.type === tab))
    .filter((r) => found(find, r.bookingCode, r.bookingId, r.partyName, r.entityName, r.documentLabel, r.accountHolder, r.reasonLabel, TYPE_LABEL[r.type]));
  const shownPayments = payments.filter((r) => found(find, r.partyName, r.paymentId, r.id, r.amount));
  const current = requests.find((r) => r.id === selected) || null;

  const tabs: [Tab, string, number?][] = [
    ["pending", "Needs decision", pending.length],
    ["cancellation", "Cancellations"],
    ["bank_change", "Bank changes"],
    ["document_renewal", "Document renewals"],
    ...(canFinance ? ([["recharges", "Payments", duePayments.filter((r) => r.review).length]] as [Tab, string, number?][]) : []),
  ];

  return (
    <div className="p-4 md:p-6 space-y-5">
      <Toast toast={toast} />
      {loadError && <ErrorBanner message={loadError} onRetry={() => setRetryKey((k) => k + 1)} />}
      <div>
        <h1 className="text-xl font-bold text-ink">Partner requests<InfoTip title="Partner requests" how={<>Duty cancellations, bank changes and document renewals sent from the Driver and Partner apps. A duty stays with the partner until you approve its cancellation;
          the charge shown is the one quoted when the request was submitted — you can apply or waive it.</>} /></h1>
      </div>

      <DriverTripRequests vendorName={vendorName} onOpenBooking={onOpenBooking} onDone={(t) => show(t)} />

      <div className="tidy-kpis grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: "Needs decision", value: pending.length, tone: pending.length ? "text-amber-700" : "" },
          { label: "Cancellation requests", value: pending.filter((r) => r.type === "cancellation").length, tone: "" },
          { label: "Bank & document requests", value: pending.filter((r) => r.type !== "cancellation").length, tone: "" },
          { label: "All requests", value: requests.length, tone: "" },
        ].map((c) => (
          <div key={c.label} className="bg-white rounded-xl border border-line shadow-sm p-4">
            <div className={`text-2xl font-bold ${c.tone || "text-ink"}`}>{loading ? "—" : c.value}</div>
            <div className="text-sm text-muted mt-0.5">{c.label}</div>
          </div>
        ))}
      </div>

      <div role="tablist" className="tidy-tabrow flex flex-wrap gap-2">
        {tabs.map(([id, label, count]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold border ${tab === id ? "bg-brand text-white border-brand" : "bg-white text-body border-line-strong hover:bg-gray-50"}`}>
            {label}{count ? <span className="ml-2 text-xs bg-white/20 rounded-full px-1.5 py-0.5">{count}</span> : null}
          </button>
        ))}
      </div>

      <div className="find-row"><FindBox value={find} onChange={setFind} placeholder={tab === "recharges" ? "Partner, payment ID or amount" : "Booking ID or partner"} /></div>

      {tab !== "recharges" && (
        <div className="bg-white rounded-xl border border-line shadow-sm overflow-hidden">
          {loading && <div className="py-12 text-center text-sm text-muted" role="status">Loading requests…</div>}
          {!loading && list.length === 0 && <div className="py-12 text-center text-sm text-muted">{find ? "Nothing matches your search." : tab === "pending" ? "Nothing is waiting for the office." : "No requests yet."}</div>}
          {!loading && list.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted bg-surface-2">
                  <tr><th className="px-4 py-2.5">Request</th><th className="px-4 py-2.5">Partner</th><th className="px-4 py-2.5">Details</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Asked</th><th className="px-4 py-2.5" /></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {list.map((r) => (
                    <tr key={r.id} className="hover:bg-surface-2">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-ink">{TYPE_LABEL[r.type]}</div>
                        <div className="text-xs text-muted">{r.type === "cancellation" ? <BookingLink id={r.bookingId}>{r.bookingCode}</BookingLink> : r.type === "document_renewal" ? `${r.documentLabel} · ${displayName(r.entityName)}` : `Account ending ${r.accountLast4}`}</div>
                      </td>
                      <td className="px-4 py-3 text-body">{displayName(r.partyName) || r.partyId}<div className="text-xs text-muted">{r.partyType === "vendor" ? "Nesam Partner" : "Nesam Driver"}</div></td>
                      <td className="px-4 py-3 text-body max-w-[22rem]">
                        {r.type === "cancellation" ? <>{r.reasonLabel} · potential charge {rupee(r.quotedPenalty)}<div className="text-xs text-muted">{r.ruleLabel}</div></>
                          : r.type === "document_renewal" ? <>New expiry {r.expiry}{r.previousExpiry ? <span className="text-muted"> (was {r.previousExpiry.slice(0, 10)})</span> : null}</>
                          : <>{displayName(r.accountHolder)} · {r.ifsc}</>}
                      </td>
                      <td className="px-4 py-3"><span className={`inline-block px-2 py-0.5 rounded-md border text-xs font-semibold ${PILL[r.status]}`}>{r.status}</span></td>
                      <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">{formatDateTime12(r.requestedAt) || "—"}</td>
                      <td className="px-4 py-3 text-right"><button className={secondaryBtn} onClick={() => setSelected(r.id)}>{r.status === "Pending" ? "Review" : "View"}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "recharges" && (
        <div className="bg-white rounded-xl border border-line shadow-sm overflow-hidden">
          {shownPayments.length === 0 ? <div className="py-12 text-center text-sm text-muted">{find ? "Nothing matches your search." : "No partner payments yet."}</div> : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted bg-surface-2"><tr><th className="px-4 py-2.5">Partner</th><th className="px-4 py-2.5">Amount</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Payment</th><th className="px-4 py-2.5">Started</th></tr></thead>
              <tbody className="divide-y divide-line">
                {shownPayments.map((r) => (
                  <tr key={r.kind + r.id}>
                    <td className="px-4 py-3">{displayName(r.partyName)}<div className="text-xs text-muted">{r.partyType} · {r.kind === "dues" ? "Outstanding dues" : "Wallet recharge"}</div></td>
                    <td className="px-4 py-3 font-semibold">{rupee(r.amount)}</td>
                    <td className="px-4 py-3">{r.kind === "dues" && r.status !== "created" ? rupee(r.applied) : "—"}</td>
                    <td className={`px-4 py-3 ${r.held > 0 ? "font-semibold text-amber-700" : ""}`}>{r.held > 0 ? rupee(r.held) : "—"}</td>
                    <td className="px-4 py-3">
                      {r.kind === "dues"
                        ? r.status === "applied" ? r.review ? "Dues cleared · extra payment needs review" : "Dues cleared"
                          : r.status === "partly_applied" ? "Partly applied · needs finance review"
                          : r.status === "held" ? "Nothing applied · needs finance review"
                          : r.status === "failed" ? "Payment failed" : r.status === "superseded" ? "Superseded · not offered for payment" : "Awaiting payment"
                        : r.status === "credited" ? "Credited to wallet" : r.status === "failed" ? "Payment failed" : "Awaiting payment"}
                      {r.review ? <div className="text-xs text-amber-700">Held money is not withdrawable. Resolution (refund or release) is not enabled: the policy is not approved yet.</div> : null}
                    </td>
                    <td className="px-4 py-3 text-muted">{r.paymentId || r.id}</td>
                    <td className="px-4 py-3 text-xs text-muted">{formatDateTime12(r.createdAt) || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {current && <RequestSheet request={current} onClose={() => setSelected(null)} onOpenBooking={onOpenBooking} onDone={(m) => { show(m); setSelected(null); }} onError={(m) => show(m, "error")} />}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex justify-between gap-4 py-2 border-b border-line text-sm"><span className="text-muted">{label}</span><span className="text-ink font-medium text-right">{children}</span></div>;
}

function RequestSheet({ request: r, onClose, onDone, onError, onOpenBooking }: { request: PartnerRequest; onClose: () => void; onDone: (m: string) => void; onError: (m: string) => void; onOpenBooking?: (id: string) => void }) {
  const [reason, setReason] = useState("");
  const [penalty, setPenalty] = useState<"apply" | "waive">(r.quotedPenalty > 0 ? "apply" : "waive");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fileUrl, setFileUrl] = useState("");
  const pending = r.status === "Pending";

  useEffect(() => {
    if (!r.filePath) return;
    getDownloadURL(storageRef(storage, r.filePath)).then(setFileUrl).catch(() => setFileUrl(""));
  }, [r.filePath]);

  const decide = async (decision: "approve" | "decline") => {
    setError("");
    if (reason.trim().length < 5) { setError("Give a short reason (at least 5 characters). The partner sees it."); return; }
    setBusy(true);
    try {
      await callFunction("decidePartnerRequest", { requestId: r.id, decision, reason: reason.trim(), ...(r.type === "cancellation" && decision === "approve" ? { penalty } : {}) });
      onDone(decision === "approve" ? (r.type === "cancellation" ? `Duty released from ${r.partyName}. Assign it again from the booking.` : "Request approved.") : "Request declined.");
    } catch (e) {
      const m = (e as Error).message;
      setError(m);
      onError(m);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={TYPE_LABEL[r.type]} subtitle={`${r.partyName} · ${r.partyType === "vendor" ? "Nesam Partner" : "Nesam Driver"}`} onClose={onClose} busy={busy} size="lg"
      footer={pending ? (
        <div className="flex flex-wrap gap-2 justify-end">
          <button className={secondaryBtn} disabled={busy} onClick={() => decide("decline")}>Decline</button>
          <button className={primaryBtn} disabled={busy} onClick={() => decide("approve")}>{busy ? "Saving…" : r.type === "cancellation" ? "Approve cancellation" : "Approve"}</button>
        </div>
      ) : undefined}>
      <div className="space-y-4">
        {r.type === "cancellation" && (
          <>
            <div>
              <Row label="Booking"><BookingLink id={r.bookingId}>{r.bookingCode}</BookingLink></Row>
              <Row label="Route">{r.route}</Row>
              <Row label="Pickup">{formatDateTime12(r.pickupAt) || "—"}</Row>
              <Row label="Accepted">{formatDateTime12(r.acceptedAt) || "—"}</Row>
              <Row label="Requested">{formatDateTime12(r.requestedAt) || "—"}</Row>
              <Row label="Reason">{r.reasonLabel}</Row>
              <Row label="Quoted charge">{rupee(r.quotedPenalty)} <span className="text-muted font-normal">· {r.ruleLabel}</span></Row>
            </div>
            <div className="text-sm"><div className="text-muted mb-1">What happened</div><p className="text-ink whitespace-pre-wrap">{r.details}</p></div>
            {pending && (
              <>
                <Notice tone="info">Approving releases the duty back to “approved, awaiting fulfilment”. It is not re-published — assign or publish it again from the booking.</Notice>
                {r.quotedPenalty > 0 && (
                  <fieldset className="space-y-2">
                    <legend className="text-[12px] font-medium text-muted mb-1">Cancellation charge</legend>
                    <label className="flex items-center gap-2 text-sm"><input type="radio" name="penalty" checked={penalty === "apply"} onChange={() => setPenalty("apply")} /> Apply {rupee(r.quotedPenalty)} — debited from the partner wallet</label>
                    <label className="flex items-center gap-2 text-sm"><input type="radio" name="penalty" checked={penalty === "waive"} onChange={() => setPenalty("waive")} /> Waive — valid reason accepted</label>
                  </fieldset>
                )}
              </>
            )}
          </>
        )}
        {r.type === "bank_change" && (
          <div>
            <Row label="Account holder">{displayName(r.accountHolder)}</Row>
            <Row label="New account ending">•••• {r.accountLast4}</Row>
            <Row label="IFSC">{r.ifsc}</Row>
            {r.bankName ? <Row label="Bank">{r.bankName}</Row> : null}
            {r.branchName ? <Row label="Branch">{r.branchName}</Row> : null}
            {r.upiId ? <Row label="UPI ID">{r.upiId}</Row> : null}
            {r.note && <Row label="Note">{r.note}</Row>}
            {pending && <div className="mt-3"><Notice tone="warn">Verify the new account against a cancelled cheque or bank statement before approving.</Notice></div>}
          </div>
        )}
        {r.type === "document_renewal" && (
          <div>
            <Row label={r.entityType === "vehicle" ? "Vehicle" : "Driver"}>{displayName(r.entityName)}</Row>
            <Row label="Document">{r.documentLabel}</Row>
            <Row label="Current expiry">{r.previousExpiry ? r.previousExpiry.slice(0, 10) : "—"}</Row>
            <Row label="New expiry">{r.expiry}</Row>
            <Row label="Renewed document">{fileUrl ? <a className="text-brand font-semibold" href={fileUrl} target="_blank" rel="noopener noreferrer">{r.fileName || "Open file"}</a> : "Loading…"}</Row>
          </div>
        )}
        {!pending && (
          <div>
            <Row label="Decision">{r.status}{r.decidedByName ? ` · ${r.decidedByName}` : ""}</Row>
            <Row label="Decided">{formatDateTime12(r.decidedAt) || "—"}</Row>
            {r.type === "cancellation" && r.status === "Approved" && <Row label="Charge">{rupee(r.finalPenalty ?? 0)}</Row>}
            <Row label="Office reason">{r.adminReason || "—"}</Row>
          </div>
        )}
        {pending && (
          <Field label="Reason (shown to the partner)" required error={error || null}>
            <textarea className={inputCls} rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: Breakdown confirmed with photos; charge waived." />
          </Field>
        )}
      </div>
    </Modal>
  );
}
