import SearchSelect from "../components/ui/SearchSelect";
import { BookingLink } from "../components/peek/BookingLink";
import { useEffect, useMemo, useState } from "react";
import { serviceLabel } from "../services/tariffService";
import { collection, deleteDoc, doc, onSnapshot, runTransaction, serverTimestamp, setDoc } from "firebase/firestore";
import type { Booking, Invoice } from "../types";
import { subscribeBookings, subscribeInvoices, subscribeSettings, subscribeToDocument } from "../services/adminFirestoreService";
import {
  InvoiceActionError,
  amountInWords,
  buildInvoiceLines,
  companyFromSettings,
  companyProblems,
  createInvoice,
  invoiceBlocker,
  issueCreditNote,
  livePaymentStatus,
  voidInvoice,
  type BillingDetails,
} from "../services/invoiceService";
import { downloadGstPdf, downloadGstZip, type Signature } from "../services/gstPdf";
import { ActionError, callFunction } from "../services/callables";
import { StageBar } from "../components/ui/ListKit";
import { auth, db } from "../services/firebase";
import { ConfirmDialog, ErrorBanner, Modal, Toast, useToast } from "../components/Feedback";
import { useCan, useCanDo } from "../components/AccessContext";
import { Badge, Button, DataTable, EmptyState, Icon, PageHeader } from "../components/ui";
import MenuButton from "../components/ui/MenuButton";
import { GST_STATES, stateOfGstin, gstStateLabel } from "../domain/gstStates";
import { isValidGstin } from "../domain/gstin";
import GstStateOptions from "../components/GstStateOptions";
import { MonthField } from "../components/DateTimePicker";
import { displayName } from "../utils/displayFormat";
import InfoTip from "../components/ui/InfoTip";
import InvoiceDesignDialog, { PdfPages } from "../components/InvoiceDesignDialog";
import "../styles/invoices.css";
import { DEFAULT_DESIGN, designedBuilder, loadArt, readDesign, TEMPLATE_NAMES, type InvoiceDesign } from "../services/invoiceDesign";
import { bookingRef } from "../utils/recordCode";

function formatCurrency(n: number): string {
  return "₹" + (n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const actionError = (e: unknown) =>
  e instanceof InvoiceActionError ? e.message : "Something went wrong. Please try again.";

const invoiceTime = (inv: Invoice) => new Date(inv.invoiceDate || 0).getTime() || 0;

const SERVICES = ["Local Pickup & Drop", "Local Rental", "One Way", "Round Trip", "Multicity", "Airport"] as const;
interface TaxPolicyEntry {
  services: Record<string, { classification: "Passenger transportation" | "Vehicle rental"; sac: string }>;
  approved: boolean;
  reference: string;
  approvedByName?: string;
}
export interface TaxPolicy extends TaxPolicyEntry {
  stateOverrides?: Record<string, TaxPolicyEntry>;
}
const DEFAULT_POLICY: TaxPolicy = {
  services: Object.fromEntries(SERVICES.map((s) => [s, { classification: s === "Local Rental" ? "Vehicle rental" : "Passenger transportation", sac: s === "Local Rental" ? "996601" : "996412" }])),
  approved: false,
  reference: "",
};
const policyEntry = (entry: TaxPolicyEntry): TaxPolicyEntry => ({ services: { ...DEFAULT_POLICY.services, ...entry.services }, approved: entry.approved === true, reference: entry.reference || "", approvedByName: entry.approvedByName || "" });
const effectiveTaxPolicy = (policy: TaxPolicy, state: string) => policyEntry(policy.stateOverrides?.[state] ?? policy);

interface Draft extends BillingDetails {
  id: string;
  bookingId: string;
  documentType: string;
  recipientState: string;
  boardingState: string;
  createdBy: string;
  updatedAt?: unknown;
}

/** A server-held reason why a bill has not been issued (gst_review). */
interface Held { id: string; bookingId: string; bookingDocumentId: string; customer: string; status: string; amount: number; reason: string }
type View = "invoices" | "receipts" | "held";
interface Generated { checked: number; invoices: number; receipts: number; review: number; failed: number; done: boolean; phase: string; after: string }

/** Payment words used in the reference list. */
const paymentWord = (p: string) => (p === "Paid" ? "Paid" : p === "Partially Paid" ? "Part paid" : "Due");

export default function Invoices() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [policy, setPolicy] = useState<TaxPolicy>(DEFAULT_POLICY);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [docStatus, setDocStatus] = useState("All");
  const [payStatus, setPayStatus] = useState("All");
  const [search, setSearch] = useState("");
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [create, setCreate] = useState<Draft | "new" | null>(null);
  const [showPolicy, setShowPolicy] = useState(false);
  const [voidTarget, setVoidTarget] = useState<Invoice | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voiding, setVoiding] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);
  const [creditTarget, setCreditTarget] = useState<Invoice | null>(null);
  const [view, setView] = useState<View>("invoices");
  const [month, setMonth] = useState("");
  const [receipts, setReceipts] = useState<Invoice[]>([]);
  const [held, setHeld] = useState<Held[]>([]);
  const [signature, setSignature] = useState<Signature | null>(null);
  const [showSignature, setShowSignature] = useState(false);
  const [design, setDesign] = useState<InvoiceDesign>(DEFAULT_DESIGN);
  const [showDesign, setShowDesign] = useState(false);
  const [serverError, setServerError] = useState(false);
  const [working, setWorking] = useState<{ job: "zip" | "generate"; note: string } | null>(null);
  const canFinance = useCan("finance");
  const { toast, show } = useToast(9000);

  useEffect(() => {
    const denied = () => setServerError(true);
    setServerError(false);
    const unsubs = [
      onSnapshot(collection(db, "gst_receipts"), (s) => setReceipts(s.docs.map((d) => ({ ...(d.data() as Invoice), id: d.id }))), denied),
      onSnapshot(collection(db, "gst_review"), (s) => setHeld(s.docs.map((d) => ({ ...(d.data() as Held), id: d.id }))), denied),
      onSnapshot(doc(db, "settings", "invoice_design"), (s) => setDesign(readDesign(s.data())), () => setDesign(DEFAULT_DESIGN)),
      onSnapshot(doc(db, "gst_private", "signature"), (s) => setSignature(s.exists() ? (s.data() as Signature) : null), () => setSignature(null)),
    ];
    return () => unsubs.forEach((u) => u());
  }, [retryKey]);

  useEffect(() => {
    setLoading(true);
    setLoadError(null);
    const fail = (m: string) => { setLoadError(m); setLoading(false); };
    const unsubs = [
      subscribeInvoices((data) => { setInvoices(data); setLoading(false); }, fail),
      subscribeBookings(setBookings, fail),
      subscribeSettings((data) => setSettings(data || {})),
      subscribeToDocument<TaxPolicy>("settings/tax_policy", (p) => setPolicy(p ? { ...DEFAULT_POLICY, ...p, services: { ...DEFAULT_POLICY.services, ...(p.services ?? {}) } } : DEFAULT_POLICY), () => undefined),
      onSnapshot(collection(db, "invoice_drafts"), (s) => setDrafts(s.docs.map((d) => ({ ...(d.data() as Omit<Draft, "id">), id: d.id }))), () => setDrafts([])),
    ];
    return () => unsubs.forEach((u) => u());
  }, [retryKey]);

  const company = useMemo(() => companyFromSettings(settings), [settings]);
  const missingCompany = companyProblems(company);
  const paymentByInvoice = useMemo(() => {
    const byId = new Map(bookings.map((b) => [b.id, b]));
    const byCode = new Map(bookings.map((b) => [b.bookingId || b.id, b]));
    return new Map(invoices.map((inv) => [inv.id, livePaymentStatus(inv, byId.get(inv.bookingDocumentId || "") ?? byId.get(inv.bookingId) ?? byCode.get(inv.bookingId))]));
  }, [invoices, bookings]);
  const paymentOf = (inv: Invoice) => paymentByInvoice.get(inv.id) ?? inv.paymentStatus;

  type Row = { key: string; number: string; date: string; billTo: string; booking: string; document: "Draft" | "Issued" | "Voided"; payment: string; total: number; balance: number; inv?: Invoice; draft?: Draft };
  const rows = useMemo<Row[]>(() => {
    const q = search.trim().toLowerCase();
    const issued: Row[] = invoices.map((inv) => {
      const pay = paymentOf(inv);
      return { key: inv.id, number: inv.invoiceNumber, date: inv.invoiceDate, billTo: inv.customerSnapshot?.name || "—", booking: inv.bookingId, document: inv.invoiceStatus === "Cancelled" ? "Voided" : "Issued", payment: paymentWord(pay), total: inv.grandTotal, balance: pay === "Paid" ? 0 : inv.balanceAmount ?? inv.grandTotal, inv };
    });
    const draftRows: Row[] = drafts.map((d) => {
      const b = bookings.find((x) => x.id === d.bookingId);
      const lines = b ? buildInvoiceLines(b) : null;
      return { key: d.id, number: "Draft", date: "", billTo: d.name || b?.customer || "—", booking: b?.bookingId || d.bookingId, document: "Draft", payment: b && (b.payment === "Paid" || b.paymentStatus === "Paid") ? "Paid" : "Due", total: lines?.grandTotal ?? 0, balance: lines?.grandTotal ?? 0, draft: d };
    });
    return [...draftRows, ...issued]
      .filter((r) => !month || r.date.startsWith(month))
      .filter((r) => docStatus === "All" || r.document === docStatus)
      .filter((r) => payStatus === "All" || r.payment === payStatus)
      .filter((r) => !q || [r.number, r.booking, r.billTo].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => (a.document === "Draft" ? -1 : b.document === "Draft" ? 1 : (invoiceTime(b.inv!) - invoiceTime(a.inv!)) || b.number.localeCompare(a.number)));
  }, [invoices, drafts, bookings, docStatus, payStatus, search, month, paymentByInvoice]); // eslint-disable-line react-hooks/exhaustive-deps

  const receiptRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return receipts
      .filter((r) => !month || r.invoiceDate.startsWith(month))
      .filter((r) => !q || [r.invoiceNumber, r.bookingId, r.customerSnapshot?.name ?? "", r.documentType ?? ""].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceNumber.localeCompare(a.invoiceNumber));
  }, [receipts, search, month]);
  /** An issued invoice with the payment position as it stands today. */
  const asOfNow = (inv: Invoice): Invoice => (paymentOf(inv) === "Paid" ? { ...inv, paidAmount: inv.grandTotal, balanceAmount: 0 } : inv);
  // "Download all" takes exactly what the list shows (month, search and status filters), issued documents only.
  const downloadable = view === "receipts" ? receiptRows.filter((r) => r.invoiceStatus === "Issued") : rows.filter((r) => r.document === "Issued").map((r) => asOfNow(r.inv!));
  // The NESAM CABS logos go only on Nesam bookings; People Taxi and One Way bills carry the company name alone.
  const nesamBooking = (inv: Invoice) => {
    const b = bookings.find((x) => x.id === (inv.bookingDocumentId || inv.bookingId) || x.bookingId === inv.bookingId) as { brand?: string } | undefined;
    return !b?.brand || b.brand === "nesam";
  };
  const builder = async () => designedBuilder(design, await loadArt(), nesamBooking);
  const pdf = async (inv: Invoice) => {
    try { downloadGstPdf(inv, signature, await builder()); } catch { show("The PDF could not be created.", "error"); }
  };
  const downloadAll = async () => {
    if (working || !downloadable.length) return;
    setWorking({ job: "zip", note: `Preparing 0 of ${downloadable.length}…` });
    try {
      await downloadGstZip(`GST-${view === "receipts" ? "receipts" : "invoices"}-${month || "all"}`, downloadable, signature, (n) => setWorking({ job: "zip", note: `Preparing ${n} of ${downloadable.length}…` }), await builder());
      show(`${downloadable.length} PDF${downloadable.length === 1 ? "" : "s"} and a register (CSV) downloaded.`);
    } catch {
      show("The download could not be prepared. Try one month at a time.", "error");
    } finally {
      setWorking(null);
    }
  };
  const generate = async () => {
    if (working) return;
    if (!window.confirm("Generate every missing GST bill and receipt, including trips older than 30 days? They are dated today and cannot be deleted, only voided.")) return;
    const total = { checked: 0, invoices: 0, receipts: 0, review: 0, failed: 0 };
    let cursor = { phase: "bookings", after: "" };
    setWorking({ job: "generate", note: "Checking trips…" });
    try {
      for (let round = 0; round < 500; round++) {
        const r = await callFunction<typeof cursor, Generated>("generateGstDocuments", cursor);
        for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k];
        setWorking({ job: "generate", note: `Checked ${total.checked} · ${total.invoices} bills · ${total.receipts} receipts.` });
        if (r.done) break;
        cursor = { phase: r.phase, after: r.after };
      }
      show(`${total.invoices} bills and ${total.receipts} receipts issued from ${total.checked} records.${total.review ? ` ${total.review} need attention.` : ""}${total.failed ? ` ${total.failed} failed; run it again.` : ""}`, total.failed ? "error" : "success");
      if (total.review) setView("held");
    } catch (e) {
      show(`${e instanceof ActionError ? e.message : "Bills could not be generated."}${total.invoices ? ` ${total.invoices} bills were issued before it stopped.` : ""}`, "error");
    } finally {
      setWorking(null);
    }
  };

  const confirmVoid = async () => {
    if (!voidTarget || voiding) return;
    setVoiding(true);
    setVoidError(null);
    try {
      await voidInvoice(voidTarget, voidReason);
      show(`Invoice ${voidTarget.invoiceNumber} voided. The trip can be invoiced again.`);
      setVoidTarget(null);
    } catch (e) {
      setVoidError(actionError(e));
    } finally {
      setVoiding(false);
    }
  };

  return (
    <div className="ds-page-body">
      <style>{`
        @media print {
          body * { visibility: hidden; }
          #printable-invoice, #printable-invoice * { visibility: visible; }
          #printable-invoice { position: absolute; left: 0; top: 0; width: 100%; max-height: none !important; overflow: visible !important; background: white; color: black; padding: 20px; }
          .no-print { display: none !important; }
        }
      `}</style>
      <Toast toast={toast} />
      {loadError && <ErrorBanner message={loadError} onRetry={() => setRetryKey((k) => k + 1)} />}
      <PageHeader title="Invoices" />
      <div className="ivc-sheet">
      {missingCompany.length > 0 && <p className="ivc-line"><Icon name="circle-alert" />Invoices cannot be issued until Settings → Company has {missingCompany.join(", ")}.</p>}
      {serverError && <p className="ivc-line"><Icon name="circle-alert" />Receipts and the attention list could not be read. Deploy the latest Firestore rules, then reload.</p>}
      {working && <p className="ivc-line" role="status">{working.note} Keep this page open.</p>}
      <div className="ivc-head">
        <StageBar label="GST documents" tabs={[{ id: "invoices" as View, label: `Invoices (${invoices.length})` }, { id: "receipts" as View, label: `Receipts & vouchers (${receipts.length})` }, { id: "held" as View, label: `Needs attention (${held.length})` }]} value={view} onChange={setView} />
        <div className="ivc-actions">
          {canFinance && <><Button size="sm" variant="primary" icon="plus" onClick={() => setCreate("new")}>Create invoice</Button><Button size="sm" icon="file-check-2" onClick={() => setShowDesign(true)}>Invoice design</Button></>}
          <MenuButton label="More invoice actions" items={[
            ...(view !== "held" ? [{ label: `Download all (${downloadable.length})`, icon: "download" as const, disabled: !!working || !downloadable.length, onSelect: () => void downloadAll() }] : []),
            ...(canFinance ? [
              { label: "Generate pending bills", icon: "rotate-ccw" as const, disabled: !!working, onSelect: () => void generate() },
              { label: "Tax automation", icon: "settings-2" as const, onSelect: () => setShowPolicy(true) },
              { label: "Signature", icon: "file-check-2" as const, onSelect: () => setShowSignature(true) },
            ] : []),
          ]} />
        </div>
      </div>
      {view !== "held" && <div className="ivc-filters">
        <div className="ds-search"><Icon name="search" /><input className="ds-input" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Invoice, booking or customer" aria-label="Search invoices" /></div>
        <div className="ivc-pick"><MonthField label="Month" value={month} onChange={setMonth} /></div>
        {view === "invoices" && <>
          <div className="ivc-pick"><select className="ds-select" aria-label="Document status" value={docStatus} onChange={(e) => setDocStatus(e.target.value)}>{["All", "Draft", "Issued", "Voided"].map((x) => <option key={x} value={x}>{x === "All" ? "All documents" : x}</option>)}</select></div>
          <div className="ivc-pick"><select className="ds-select" aria-label="Payment status" value={payStatus} onChange={(e) => setPayStatus(e.target.value)}>{["All", "Paid", "Part paid", "Due"].map((x) => <option key={x} value={x}>{x === "All" ? "All payments" : x}</option>)}</select></div>
        </>}
      </div>}
      {view === "receipts" && (receiptRows.length === 0 ? <div><EmptyState title="No receipts in this view" hint="A receipt is issued for each recorded payment and completed refund." /></div> : (
        <DataTable label="Receipts and vouchers" minWidth={900} hasActions>
          <thead><tr><th>NUMBER / DATE</th><th>RECEIVED FROM / BOOKING</th><th>TYPE</th><th className="ds-num">AMOUNT / GST</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>{receiptRows.map((r) => (
            <tr key={r.id} className={r.invoiceStatus === "Cancelled" ? "opacity-60" : undefined}>
              <td><strong>{r.invoiceNumber}</strong><small>{r.invoiceDate}</small></td>
              <td><strong>{displayName(r.customerSnapshot?.name)}</strong><small><BookingLink id={r.bookingId} /></small></td>
              <td><Badge tone={r.invoiceStatus === "Cancelled" ? "neutral" : r.documentType === "Refund voucher" ? "amber" : "blue"}>{r.invoiceStatus === "Cancelled" ? "Voided" : r.documentType}</Badge></td>
              <td className="ds-num"><strong>{formatCurrency(r.grandTotal)}</strong><small>GST {formatCurrency(r.totalTax)}</small></td>
              <td className="ds-actions"><div><Button size="sm" icon="download" onClick={() => void pdf(r)}>Download PDF</Button></div></td>
            </tr>
          ))}</tbody>
        </DataTable>
      ))}
      {view === "held" && (held.length === 0 ? <div><EmptyState title="Nothing needs attention" hint="Every trip and payment that could be billed has its document." /></div> : (
        <DataTable label="Bills needing attention" minWidth={900}>
          <thead><tr><th>BOOKING</th><th>CUSTOMER</th><th className="ds-num">AMOUNT</th><th>WHY NO DOCUMENT YET</th></tr></thead>
          <tbody>{held.map((h) => <tr key={h.id}><td><strong><BookingLink id={h.bookingId} /></strong><small>{h.status}</small></td><td>{displayName(h.customer) || "—"}</td><td className="ds-num">{formatCurrency(h.amount)}</td><td>{h.reason}</td></tr>)}</tbody>
        </DataTable>
      ))}
      {view === "invoices" && (loading ? <p className="ivc-loading">Loading invoices…</p> : rows.length === 0 ? (
        <div><EmptyState title="No invoices in this view" hint="Create an invoice from a completed trip or change the filters." /></div>
      ) : (
        <DataTable label="Invoices" minWidth={1030} fixed hasActions>
          <colgroup><col style={{ width: 180 }} /><col style={{ width: 200 }} /><col style={{ width: 110 }} /><col style={{ width: 110 }} /><col style={{ width: 150 }} /><col style={{ width: 280 }} /></colgroup>
          <thead><tr><th>INVOICE / DATE</th><th>BILL TO / BOOKING</th><th>DOCUMENT</th><th>PAYMENT</th><th className="ds-num">TOTAL / BALANCE</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.key} className={r.document === "Voided" ? "opacity-60" : undefined}>
              <td><strong>{r.number}</strong><small>{r.date || "Not issued"}</small></td>
              <td><strong>{displayName(r.billTo)}</strong><small>{r.booking}</small></td>
              <td><Badge tone={r.document === "Issued" ? "blue" : r.document === "Draft" ? "amber" : "neutral"}>{r.document}</Badge>{r.inv?.documentType && r.inv.documentType !== "Tax invoice" && <small>{r.inv.documentType}</small>}</td>
              <td><Badge tone={r.payment === "Paid" ? "green" : r.payment === "Part paid" ? "amber" : "red"}>{r.payment}</Badge></td>
              <td className="ds-num"><strong>{formatCurrency(r.total)}</strong><small>Balance {formatCurrency(r.balance)}</small></td>
              <td className="ds-actions"><div>
                {r.inv && <><Button size="sm" icon="download" onClick={() => void pdf(asOfNow(r.inv!))}>Download PDF</Button><Button size="sm" onClick={() => setSelectedInvoice(r.inv!)}>View</Button></>}
                {r.draft && canFinance && <Button size="sm" variant="primary" onClick={() => setCreate(r.draft!)}>Continue draft</Button>}
                {r.inv && r.document === "Issued" && canFinance && <MenuButton iconOnly label={`More for ${r.number}`} items={[
                  ...(["Tax invoice", "Debit note"].includes(r.inv.documentType || "Tax invoice") ? [{ label: "Issue credit note", icon: "files" as const, onSelect: () => setCreditTarget(r.inv!) }] : []),
                  { label: "Void invoice", icon: "ban" as const, danger: true, onSelect: () => { setVoidReason(""); setVoidError(null); setVoidTarget(r.inv!); } },
                ]} />}
                {r.draft && canFinance && <MenuButton iconOnly label="More for draft" items={[{ label: "Discard draft", icon: "trash-2", danger: true, onSelect: () => deleteDoc(doc(db, "invoice_drafts", r.draft!.id)).then(() => show("Draft discarded.")) }]} />}
              </div></td>
            </tr>
          ))}</tbody>
        </DataTable>
      ))}

      </div>

      {showSignature && <SignatureDialog saved={signature} onClose={() => setShowSignature(false)} onSaved={() => { setShowSignature(false); show("Signature saved. It prints on every PDF downloaded from now on."); }} />}
      {showDesign && <InvoiceDesignDialog saved={design} company={company} signature={signature} onClose={() => setShowDesign(false)} onSaved={() => { setShowDesign(false); show("Invoice design saved. Downloaded bills use it from now on."); }} />}
      {create && (
        <CreateInvoiceModal
          bookings={bookings}
          invoices={invoices}
          draft={create === "new" ? null : create}
          companyReady={missingCompany.length === 0}
          company={company}
          policy={policy}
          onClose={() => setCreate(null)}
          onDone={(text) => { setCreate(null); show(text); }}
        />
      )}
      {showPolicy && <TaxPolicyDialog policy={policy} onClose={() => setShowPolicy(false)} onSaved={() => { setShowPolicy(false); show("Approved tax policy saved."); }} />}
      {creditTarget && <CreditNoteDialog invoice={creditTarget} onClose={() => setCreditTarget(null)} onDone={(text) => { setCreditTarget(null); show(text); }} />}
      {voidTarget && (
        <ConfirmDialog
          title={`Void invoice ${voidTarget.invoiceNumber}?`}
          message={
            <div className="space-y-2">
              <p>Voided invoices are kept for tax records and cannot be reissued under the same number. The trip can then be invoiced again. If the invoice has already been reported in a GST return, issue a credit note instead.</p>
              <label className="ds-field"><span>Reason *</span><textarea rows={2} value={voidReason} onChange={(e) => setVoidReason(e.target.value)} maxLength={300} className="ds-input" /></label>
            </div>
          }
          confirmLabel="Void Invoice"
          danger
          busy={voiding}
          error={voidError}
          onConfirm={confirmVoid}
          onCancel={() => setVoidTarget(null)}
        />
      )}
      {selectedInvoice && design.template === "standard" && <InvoicePreview invoice={selectedInvoice} payment={paymentOf(selectedInvoice)} onDownload={() => void pdf(asOfNow(selectedInvoice))} onClose={() => setSelectedInvoice(null)} />}
      {selectedInvoice && design.template !== "standard" && (
        <Modal title={`${selectedInvoice.documentType || "Tax invoice"} ${selectedInvoice.invoiceNumber}`} subtitle={TEMPLATE_NAMES[design.template]} size="xl" onClose={() => setSelectedInvoice(null)} footer={<Button variant="primary" icon="download" onClick={() => void pdf(asOfNow(selectedInvoice))}>Download PDF</Button>}>
          <PdfPages stamp={JSON.stringify([selectedInvoice.id, paymentOf(selectedInvoice), design, signature?.name])} make={async () => (await builder())(asOfNow(selectedInvoice), signature).output("arraybuffer")} />
        </Modal>
      )}
    </div>
  );
}

function CreateInvoiceModal({ bookings, invoices, draft, companyReady, company, policy, onClose, onDone }: {
  bookings: Booking[];
  invoices: Invoice[];
  draft: Draft | null;
  companyReady: boolean;
  company: ReturnType<typeof companyFromSettings>;
  policy: TaxPolicy;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const [bookingId, setBookingId] = useState(draft?.bookingId ?? "");
  const [docType, setDocType] = useState<"Tax invoice" | "Pro forma">(draft?.documentType === "Pro forma" ? "Pro forma" : "Tax invoice");
  const [billing, setBilling] = useState<BillingDetails>({ name: draft?.name ?? "", gstin: draft?.gstin ?? "", address: draft?.address ?? "", email: draft?.email ?? "" });
  const [place, setPlace] = useState(draft?.boardingState ?? "");
  const [placeReason, setPlaceReason] = useState("");
  const [gstinConfirmed, setGstinConfirmed] = useState(false);
  const [withoutGstin, setWithoutGstin] = useState(false);
  const [busy, setBusy] = useState<"draft" | "issue" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const eligible = useMemo(() => bookings.filter((b) => !invoiceBlocker(b, invoices)).sort((a, b) => String(b.bookingId || b.id).localeCompare(String(a.bookingId || a.id))), [bookings, invoices]);
  const booking = eligible.find((b) => b.id === bookingId) || bookings.find((b) => b.id === bookingId) || null;
  const lines = booking ? buildInvoiceLines(booking) : null;
  const serviceName = (booking?.service || "").trim().toLowerCase();
  const svc = SERVICES.find(service => service.toLowerCase() === serviceName)
    ?? (serviceName === "airport taxi" ? "Airport" : serviceName === "one way drop" ? "One Way" : undefined)
    // As the server does: an unrecognised service name is classified by the booking's trip type.
    ?? SERVICES.find((service) => service === (booking?.tripType === "Airport Taxi" ? "Airport" : booking?.tripType));
  const supplierState = stateOfGstin(company.gstin) ?? "";
  const effectivePolicy = effectiveTaxPolicy(policy, supplierState);
  const rule = svc ? effectivePolicy.services[svc] : undefined;
  // What the fare was priced with. The server builds the document from exactly these figures.
  const booked = (booking?.fareBreakdown as { gst?: number; gstDetails?: { boardingState?: string; placeOfSupply?: string; recipientState?: string; split?: string; supplierGstin?: string } } | undefined);
  const g = booked?.gstDetails;
  const needsPlace = !!booking && !g?.placeOfSupply && !g?.boardingState;
  const enteredGstin = billing.gstin.trim();
  const problems = [
    !effectivePolicy.approved && "Approve the applicable state / common service classification and SAC in Tax automation.",
    booking && typeof booked?.gst !== "number" && "This booking has no saved GST amount: confirm its fare with an office override first.",
    enteredGstin && !isValidGstin(enteredGstin) && "The customer GSTIN is not valid.",
    enteredGstin && isValidGstin(enteredGstin) && !gstinConfirmed && "Confirm that the entered GSTIN was verified.",
    booking && docType === "Tax invoice" && booking.status !== "Completed" && "Issue is enabled only after the final trip bill is ready.",
  ].filter(Boolean) as string[];

  const saveDraft = async () => {
    if (!booking) return setError("Choose the completed booking.");
    setBusy("draft");
    try {
      await setDoc(doc(db, "invoice_drafts", draft?.id ?? `draft-${booking.id}`), { bookingId: booking.id, documentType: docType, ...billing, recipientState: "", boardingState: place, createdBy: auth.currentUser?.uid ?? "", updatedAt: serverTimestamp() });
      onDone("Invoice draft saved.");
    } catch {
      setError("The draft was not saved.");
      setBusy(null);
    }
  };
  const issue = async () => {
    if (!booking) return setError("Choose the completed booking.");
    if (problems.length) return setError(problems[0]);
    if (place && needsPlace && placeReason.trim().length < 5) return setError("Say how the place of supply was checked.");
    setBusy("issue");
    setError(null);
    try {
      const r = await createInvoice({
        booking, billing, documentType: docType,
        ...(enteredGstin ? { gstinConfirmed } : {}), ...(withoutGstin ? { billWithoutGstin: true } : {}),
        ...(needsPlace && place ? { confirmedPlaceOfSupply: place, confirmationReason: placeReason.trim() } : {}),
      });
      if (draft) await deleteDoc(doc(db, "invoice_drafts", draft.id)).catch(() => undefined);
      onDone(`${r.documentType} ${r.invoiceNumber} issued.`);
    } catch (e) {
      setError(actionError(e));
      setBusy(null);
    }
  };

  return (
    <Modal title="Create invoice" onClose={onClose} busy={!!busy} size="lg" footNote="Amounts come from the booking's saved fare. The server numbers and records the document." footer={<><Button onClick={saveDraft} loading={busy === "draft"} disabled={!!busy}>Save draft</Button><Button variant="primary" onClick={issue} loading={busy === "issue"} disabled={!!busy || !companyReady}>Issue {docType === "Pro forma" ? "pro forma" : "invoice"}</Button></>}>
      <div className="ds-form-grid">
        {error && <div className="ds-error" role="alert" data-span="2"><Icon name="circle-alert" />{error}</div>}
        <label className="ds-field" data-span="2"><span>Completed booking</span>
          <select className="ds-select" value={bookingId} onChange={(e) => { setBookingId(e.target.value); setPlace(""); }}>
            <option value="">{eligible.length ? "Choose a completed trip without an invoice" : "No completed trips are waiting for an invoice"}</option>
            {eligible.map((b) => <option key={b.id} value={b.id}>{bookingRef(b)} · {displayName(b.pickup)} → {displayName(b.drop)}</option>)}
          </select>
        </label>
        <label className="ds-field"><span>Document type</span><select className="ds-select" value={docType} onChange={(e) => setDocType(e.target.value as "Tax invoice" | "Pro forma")}><option value="Tax invoice">Tax invoice (bill of supply if exempt)</option><option value="Pro forma">Pro forma (not a tax document)</option></select></label>
        <label className="ds-field"><span>Bill to · Customer / company</span><input className="ds-input" value={billing.name} placeholder={booking?.customer} onChange={(e) => setBilling({ ...billing, name: e.target.value })} /></label>
        <label className="ds-field"><span>Customer GSTIN · only to change the saved one</span><input className="ds-input" maxLength={15} value={billing.gstin} onChange={(e) => { setBilling({ ...billing, gstin: e.target.value.toUpperCase() }); setGstinConfirmed(false); }} /></label>
        <label className="ds-field"><span>Billing email</span><input className="ds-input" value={billing.email} onChange={(e) => setBilling({ ...billing, email: e.target.value })} /></label>
        <label className="ds-field" data-span="2"><span>Billing address</span><input className="ds-input" value={billing.address} onChange={(e) => setBilling({ ...billing, address: e.target.value })} /></label>
        {enteredGstin && <label className="ds-check" data-span="2"><input type="checkbox" checked={gstinConfirmed} onChange={(e) => setGstinConfirmed(e.target.checked)} />I verified this GSTIN (for example on the GST portal's search)</label>}
        {!enteredGstin && <label className="ds-check" data-span="2"><input type="checkbox" checked={withoutGstin} onChange={(e) => setWithoutGstin(e.target.checked)} />If the saved GSTIN is not verified, bill as an unregistered customer</label>}
        {needsPlace && <>
          <label className="ds-field"><span>Place of supply · the booking saved none</span><SearchSelect className="ds-select" value={place} onChange={(e) => setPlace(e.target.value)}><option value="">Let the server check (master location / Google)</option><GstStateOptions /></SearchSelect></label>
          <label className="ds-field"><span>How was it checked?{place ? " *" : ""}</span><input className="ds-input" value={placeReason} maxLength={300} onChange={(e) => setPlaceReason(e.target.value)} /></label>
        </>}
        <section className="ds-panel ds-panel-pad" data-span="2">
          <div className="flex items-center justify-between mb-2"><strong className="text-[13px] text-ink">Saved on the booking</strong><Badge tone={problems.length ? "amber" : "green"}>{problems.length ? "Review required" : "Ready"}</Badge></div>
          <dl className="ds-facts" data-cols={3}>
            <div><dt>Classification / SAC</dt><dd>{rule?.classification ?? "—"} · {effectivePolicy.approved ? rule?.sac : "Pending approval"}</dd></div>
            <div><dt>Supplier GSTIN</dt><dd>{g?.supplierGstin || company.gstin || "Not configured"}</dd></div>
            <div><dt>Place of supply</dt><dd>{g?.placeOfSupply ? gstStateLabel(g.placeOfSupply) : g?.boardingState ? gstStateLabel(g.boardingState) : "To be determined"}</dd></div>
            <div><dt>Tax split</dt><dd>{g?.split ?? "To be determined"}</dd></div>
            <div><dt>Taxable value / GST</dt><dd>{lines ? `${formatCurrency(lines.taxableAmount)} / ${formatCurrency(lines.totalTax)}` : "—"}</dd></div>
            <div><dt>Policy reference</dt><dd>{effectivePolicy.reference || "No review reference"}</dd></div>
          </dl>
          {problems.length > 0 && <ul className="text-[11px] text-warn mt-3 list-disc ml-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        </section>
        {booking && lines && <p className="text-[11px] text-muted" data-span="2">Invoice total {formatCurrency(lines.grandTotal)} · {amountInWords(lines.grandTotal)}</p>}
      </div>
    </Modal>
  );
}

function CreditNoteDialog({ invoice, onClose, onDone }: { invoice: Invoice; onClose: () => void; onDone: (text: string) => void }) {
  const [full, setFull] = useState(true);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const issue = async () => {
    if (busy) return;
    if (!full && !(Number(amount) > 0)) return setError("Enter the amount to credit.");
    setBusy(true);
    setError(null);
    try {
      const r = await issueCreditNote(invoice, { full, ...(full ? {} : { amount: Number(amount) }), reason });
      onDone(`Credit note ${r.invoiceNumber} issued against ${invoice.invoiceNumber}.`);
    } catch (e) {
      setError(actionError(e));
      setBusy(false);
    }
  };
  return (
    <Modal title={`Credit note · ${invoice.invoiceNumber}`} onClose={onClose} busy={busy} footer={<Button variant="primary" onClick={issue} loading={busy} disabled={busy}>Issue credit note</Button>}>
      <div className="space-y-3">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <p className="text-[12px] text-muted">Invoice total {formatCurrency(invoice.grandTotal)} · GST {formatCurrency(invoice.totalTax)}. A credit note reduces the supply and its tax; the original invoice is not changed. Confirm the time limit for reporting it with the accountant.</p>
        <label className="ds-check"><input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />Credit the whole invoice</label>
        {!full && <label className="ds-field"><span>Amount to credit, including GST (₹)</span><input className="ds-input" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>}
        <label className="ds-field"><span>Reason *</span><textarea className="ds-input" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

export function TaxPolicyDialog({ policy, onClose, onSaved }: { policy: TaxPolicy; onClose: () => void; onSaved: () => void }) {
  const holdsFinance = useCan("finance");
  const holdsSystem = useCan("system");
  const accountsRights = [useCanDo("Accounts", "create"), useCanDo("Accounts", "edit"), useCanDo("Accounts", "approve")];
  const invoiceRights = [useCanDo("Invoices", "create"), useCanDo("Invoices", "edit"), useCanDo("Invoices", "approve")];
  const editsSettings = useCanDo("Settings", "edit");
  const canFinance = holdsFinance && [...accountsRights, ...invoiceRights].some(Boolean);
  const canSystem = holdsSystem && editsSettings;
  const [scope, setScope] = useState("");
  const [p, setP] = useState<TaxPolicyEntry>(() => policyEntry(policy));
  const [baseline, setBaseline] = useState(() => JSON.stringify(policyEntry(policy)));
  const [savedSignature, setSavedSignature] = useState(() => JSON.stringify(policyEntry(policy)));
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedEntry = scope ? policy.stateOverrides?.[scope] : policy;
  const dirty = JSON.stringify(p) !== baseline;
  const changeScope = (next: string) => {
    if (busy || (dirty && !window.confirm("Discard unsaved changes before switching tax-policy state?"))) return;
    const entry = next ? policy.stateOverrides?.[next] : policy;
    const draft = entry ? policyEntry(entry) : { ...policyEntry(policy), approved: false, reference: "", approvedByName: "" };
    setScope(next); setP(draft); setBaseline(JSON.stringify(draft)); setSavedSignature(JSON.stringify(entry ? policyEntry(entry) : null)); setOk(false); setError(null);
  };
  const edit = (next: TaxPolicyEntry) => { setP(next); setOk(false); setError(null); };
  const save = async () => {
      if (busy || (!canFinance && !canSystem)) return;
    if (p.reference.trim().length < 3) return setError("Record the accountant / tax-policy review reference.");
    if (!ok) return setError("Confirm the accountant approved the classifications and SAC codes.");
    if (SERVICES.some(service => !/^\d{6,8}$/.test(p.services[service]?.sac || ""))) return setError("Enter a 6–8 digit SAC code for every service.");
    setBusy(true);
    setError(null);
    try {
      await runTransaction(db, async tx => {
        const ref = doc(db, "settings", "tax_policy");
        const snap = await tx.get(ref);
        const current = snap.exists() ? snap.data() as TaxPolicy : DEFAULT_POLICY;
        const currentEntry = scope ? current.stateOverrides?.[scope] : current;
        if (JSON.stringify(currentEntry ? policyEntry(currentEntry) : null) !== savedSignature) throw new Error("This policy was updated by another user. Close and reopen the editor before saving.");
        const saved = { ...p, reference: p.reference.trim(), approved: true, approvedByName: auth.currentUser?.displayName || auth.currentUser?.email || "", updatedAt: serverTimestamp() };
        tx.set(ref, scope ? { stateOverrides: { [scope]: saved }, updatedAt: serverTimestamp() } : saved, { merge: true });
      });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "The policy was not saved."); setBusy(false); }
  };
  return (
      <Modal title="Tax automation · Approved policy" onClose={onClose} busy={busy} size="lg" footer={<Button variant="primary" loading={busy} disabledReason={canFinance || canSystem ? undefined : "Saving tax policy needs finance or system access."} onClick={save}>Save approved policy</Button>}>
      <div className="inf-line inf-line--note mb-3"><span>How this works</span><InfoTip title="Tax automation" how={<>Classify passenger transportation and vehicle rental separately. The engine uses the approved classification, supplier location, recipient GST status and boarding / return locations.</>} /></div>
      <label className="ds-field mb-3"><span>Policy scope · Supplier registration state</span><SearchSelect className="ds-select" value={scope} disabled={busy} onChange={e => changeScope(e.target.value)}><option value="">Common default · All states without an override</option><GstStateOptions suffix={(code) => (policy.stateOverrides?.[code] ? " · Configured" : "")} /></SearchSelect></label>
      <p className="text-[12px] text-muted mb-3">{scope ? `Editing ${GST_STATES.find(([code]) => code === scope)?.[1]}. ${savedEntry ? "This state's saved policy is loaded." : "Common classifications are copied as a starting point; this state needs its own approval before saving."}` : "Editing the shared fallback. Existing state overrides remain unchanged."} New invoices select this policy using the supplier GSTIN state. Issued invoices keep their saved details.</p>
      {error && <div className="ds-error" role="alert">{error}</div>}
      <DataTable label="Service classification" minWidth={600} hideTools>
        <thead><tr><th>SERVICE</th><th>CLASSIFICATION</th><th>APPROVED SAC</th><th>REVIEW</th></tr></thead>
        <tbody>{SERVICES.map((s) => {
          const r = p.services[s];
          return (
            <tr key={s}>
              <td>{serviceLabel(s)}</td>
              <td><select className="ds-select" disabled={busy} value={r.classification} onChange={(e) => edit({ ...p, services: { ...p.services, [s]: { ...r, classification: e.target.value as TaxPolicy["services"][string]["classification"] } } })}><option>Passenger transportation</option><option>Vehicle rental</option></select></td>
              <td><input className="ds-input" disabled={busy} style={{ width: 110 }} value={r.sac} onChange={(e) => edit({ ...p, services: { ...p.services, [s]: { ...r, sac: e.target.value.replace(/\D/g, "").slice(0, 8) } } })} /></td>
              <td><Badge tone={p.approved && !dirty ? "green" : "amber"}>{p.approved && !dirty ? "Approved" : "Pending"}</Badge></td>
            </tr>
          );
        })}</tbody>
      </DataTable>
      <label className="ds-field mt-4"><span>Accountant / tax-policy review reference</span><input className="ds-input" disabled={busy} value={p.reference} onChange={(e) => edit({ ...p, reference: e.target.value })} /></label>
      <label className="ds-check mt-3"><input type="checkbox" disabled={busy} checked={ok} onChange={(e) => setOk(e.target.checked)} />Accountant approved the selected scope's service classifications and SAC codes</label>
      <div className="inf-line inf-line--note mt-3"><span>How this works</span><InfoTip title="Tax automation" how={<>Passenger transport: IGST Act 12(9). Rental: approved classification and applicable general place-of-supply rule. Return transportation is evaluated as a separate journey. GST rates continue to come from the saved trip tax configuration.</>} /></div>
    </Modal>
  );
}

/** Signatory name and signature image printed on every downloaded bill (CGST Rule 46(q)). */
function SignatureDialog({ saved, onClose, onSaved }: { saved: Signature | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(saved?.name ?? "");
  const [image, setImage] = useState(saved?.image ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 200_000) return setError("Choose a PNG or JPG image under 200 KB.");
    const reader = new FileReader();
    reader.onload = () => { setImage(String(reader.result)); setError(null); };
    reader.readAsDataURL(file);
  };
  const save = async () => {
    setBusy(true);
    try {
      await setDoc(doc(db, "gst_private", "signature"), { name: name.trim().slice(0, 80), image, updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid ?? "" });
      onSaved();
    } catch {
      setError("The signature was not saved. Deploy the latest Firestore rules and check your finance access.");
      setBusy(false);
    }
  };
  return (
    <Modal title="Authorised signatory" onClose={onClose} busy={busy} footer={<Button variant="primary" loading={busy} onClick={() => void save()}>Save signature</Button>}>
      <div className="grid gap-4">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <label className="ds-field"><span>Signatory name</span><input className="ds-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="ds-field"><span>Signature image · PNG or JPG</span><input type="file" accept="image/png,image/jpeg" onChange={(e) => pick(e.target.files?.[0])} /></label>
        {image && <div className="flex items-center gap-3"><img src={image} alt="Saved signature" style={{ maxHeight: 70, maxWidth: 220 }} /><Button size="sm" onClick={() => setImage("")}>Remove image</Button></div>}
      </div>
    </Modal>
  );
}

function InvoicePreview({ invoice: inv, payment, onDownload, onClose }: { invoice: Invoice; payment: string; onDownload: () => void; onClose: () => void }) {
  const ratePct = ((inv.gstRate > 1 ? inv.gstRate / 100 : Number(inv.gstRate) || 0) * 100) / 2;
  const tolls = (inv.items || []).filter((i) => !i.sacCode).reduce((s, i) => s + (i.amount || 0), 0);
  const paid = payment === "Paid";
  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl max-w-3xl w-full shadow-2xl overflow-hidden my-6" role="dialog" aria-modal="true" aria-label={`Invoice ${inv.invoiceNumber}`}>
        <div className="no-print px-6 py-4 border-b border-line flex items-center justify-between bg-surface-2">
          <span className="text-[14px] font-bold text-ink">{inv.documentType || "Tax invoice"} {inv.invoiceNumber}</span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="primary" icon="download" onClick={onDownload}>Download PDF</Button>
            <button onClick={() => window.print()} className="px-3 py-1.5 bg-gray-900 text-white rounded-lg text-[12px] font-semibold hover:bg-gray-800 cursor-pointer">
              Print
            </button>
            <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 font-bold text-sm">✕</button>
          </div>
        </div>

        <div id="printable-invoice" className="p-8 space-y-6 text-ink bg-white max-h-[75vh] overflow-y-auto relative">
          {inv.invoiceStatus === "Cancelled" && (
            <div className="border-2 border-red-500 text-red-600 font-black text-center py-2 rounded-lg tracking-widest">
              VOID{(inv as Invoice & { voidReason?: string }).voidReason ? ` — ${(inv as Invoice & { voidReason?: string }).voidReason}` : ""}
            </div>
          )}
          <div className="flex justify-between gap-6 border-b pb-6">
            <div>
              <div className="text-[20px] font-black text-brand tracking-wide uppercase">{inv.companySnapshot?.name}</div>
              <div className="text-[11px] text-gray-600 max-w-sm mt-1 whitespace-pre-line">{inv.companySnapshot?.address}</div>
              <div className="text-[11px] text-gray-600 mt-1">
                {[inv.companySnapshot?.phone && `Phone: ${inv.companySnapshot.phone}`, inv.companySnapshot?.email && `Email: ${inv.companySnapshot.email}`].filter(Boolean).join(" • ")}
              </div>
              <div className="text-[11px] font-bold text-gray-900 mt-1">GSTIN: {inv.companySnapshot?.gstin}</div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[18px] font-black text-gray-900 tracking-wider">{(inv.documentType || "Tax invoice").toUpperCase()}</div>
              <div className="text-[13px] font-mono font-bold text-brand mt-2">{inv.invoiceNumber}</div>
              <div className="text-[11px] text-gray-600 mt-0.5">Date: {inv.invoiceDate}</div>
              <div className="text-[11px] text-gray-600">Booking: {inv.bookingId}</div>
              {inv.placeOfSupply && <div className="text-[11px] text-gray-600">Place of supply: {inv.placeOfSupply} · Reverse charge: {(inv as Invoice & { reverseCharge?: string }).reverseCharge || "No"}</div>}
              {inv.originalInvoiceNumber && <div className="text-[11px] text-gray-600">Against: {inv.originalInvoiceNumber}</div>}
              <div className="mt-2">
                <span className={`inline-flex px-2 py-0.5 rounded text-[10px] font-bold border ${paid ? "bg-green-100 text-green-800 border-green-200" : "bg-amber-100 text-amber-800 border-amber-200"}`}>
                  {paid ? "PAID" : "PAYMENT PENDING"}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6 bg-gray-50 p-4 rounded-xl border border-gray-200 text-xs">
            <div>
              <span className="text-[10px] font-bold uppercase text-gray-500 tracking-wider block mb-1">Billed To</span>
              <div className="text-sm font-bold text-gray-900">{inv.customerSnapshot?.name}</div>
              {inv.customerSnapshot?.gstin && <div className="text-gray-700 font-semibold">GSTIN: {inv.customerSnapshot.gstin}</div>}
              {inv.customerSnapshot?.phone && <div className="text-gray-600">Phone: {inv.customerSnapshot.phone}</div>}
              {inv.customerSnapshot?.email && <div className="text-gray-600">Email: {inv.customerSnapshot.email}</div>}
              {inv.customerSnapshot?.address && <div className="text-gray-600">Address: {inv.customerSnapshot.address}</div>}
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-gray-500 tracking-wider block mb-1">Trip Details</span>
              <div className="text-gray-900 font-semibold">{inv.tripSnapshot?.service || "Passenger transport"}{inv.tripSnapshot?.vehicle ? ` (${inv.tripSnapshot.vehicle})` : ""}</div>
              <div className="text-gray-600">Route: {inv.tripSnapshot?.pickup} → {inv.tripSnapshot?.drop}</div>
              <div className="text-gray-600">Travel: {inv.tripSnapshot?.travelDate} {inv.tripSnapshot?.travelTime}</div>
              {inv.tripSnapshot?.vehicleNumber && <div className="text-gray-600">Vehicle: {inv.tripSnapshot.vehicleNumber}</div>}
              {inv.tripSnapshot?.driverName && <div className="text-gray-600">Driver: {inv.tripSnapshot.driverName}</div>}
              {Number(inv.tripSnapshot?.distanceKm) > 0 && <div className="text-gray-600">Distance: {inv.tripSnapshot?.distanceKm} km</div>}
            </div>
          </div>

          <div className="border rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-gray-100 border-b text-gray-700 font-bold uppercase text-[10px]">
                  <th className="px-4 py-2.5 text-left">#</th>
                  <th className="px-4 py-2.5 text-left">Description</th>
                  <th className="px-4 py-2.5 text-center">SAC</th>
                  <th className="px-4 py-2.5 text-right">Amount (₹)</th>
                </tr>
              </thead>
              <tbody>
                {(inv.items || []).map((item, idx) => (
                  <tr key={idx} className="border-b last:border-0">
                    <td className="px-4 py-2.5 text-gray-500">{idx + 1}</td>
                    <td className="px-4 py-2.5 font-medium text-gray-900">{item.description}</td>
                    <td className="px-4 py-2.5 text-center font-mono text-gray-600">{item.sacCode || "—"}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-gray-900">{formatCurrency(item.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-2 gap-6 text-xs pt-2">
            <div>
              <span className="text-[10px] font-bold uppercase text-gray-500 tracking-wider block mb-1">Amount in Words</span>
              <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 font-semibold text-gray-900 italic">{amountInWords(inv.grandTotal)}</div>
              {inv.terms && <p className="mt-4 text-[10px] text-gray-500">{inv.terms}</p>}
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between text-gray-600"><span>Subtotal:</span><span className="font-semibold text-gray-900">{formatCurrency(inv.subtotal)}</span></div>
              {inv.discount > 0 && <div className="flex justify-between text-gray-600"><span>Discount:</span><span className="font-semibold text-emerald-600">- {formatCurrency(inv.discount)}</span></div>}
              <div className="flex justify-between text-gray-600"><span>Taxable value:</span><span className="font-semibold text-gray-900">{formatCurrency(inv.taxableAmount)}</span></div>
              {inv.taxSplit === 'IGST' || (inv.igst ?? 0) > 0 ? <div className="flex justify-between text-gray-600"><span>IGST ({Math.round(inv.gstRate * 10000) / 100}%):</span><span className="font-semibold text-gray-900">{formatCurrency(inv.igst ?? 0)}</span></div> : <>
                <div className="flex justify-between text-gray-600"><span>CGST ({ratePct}%):</span><span className="font-semibold text-gray-900">{formatCurrency(inv.cgst)}</span></div>
                <div className="flex justify-between text-gray-600"><span>{inv.taxSplit === 'CGST + UTGST' || (inv.utgst ?? 0) > 0 ? 'UTGST' : 'SGST'} ({ratePct}%):</span><span className="font-semibold text-gray-900">{formatCurrency(inv.taxSplit === 'CGST + UTGST' || (inv.utgst ?? 0) > 0 ? inv.utgst! : inv.sgst)}</span></div>
              </>}
              {tolls > 0 && <div className="flex justify-between text-gray-600"><span>Tolls / non-taxable:</span><span className="font-semibold text-gray-900">{formatCurrency(tolls)}</span></div>}
              <div className="flex justify-between text-gray-900 font-bold border-t pt-2 text-sm"><span>Grand Total:</span><span className="text-brand">{formatCurrency(inv.grandTotal)}</span></div>
              <div className="flex justify-between text-gray-600 pt-1"><span>Paid:</span><span className="font-semibold">{formatCurrency(paid ? inv.grandTotal : 0)}</span></div>
              <div className="flex justify-between text-gray-600"><span>Balance due:</span><span className="font-semibold">{formatCurrency(paid ? 0 : inv.grandTotal)}</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
