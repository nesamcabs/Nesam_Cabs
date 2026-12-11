import { BookingLink } from "../components/peek/BookingLink";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { collection, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { subscribeSettings } from "../services/adminFirestoreService";
import { callFunction, ActionError } from "../services/callables";
import { useBookings } from "../hooks/useOfficeData";
import { useCan } from "../components/AccessContext";
import { Modal, Toast, useToast } from "../components/Feedback";
import { Badge, Button, Icon, InfoTip, PageHeader } from "../components/ui";
import { refDateTime } from "../domain/officeStage";
import {
  AI_REASON_LABELS,
  brandMetaOfTicket,
  isAiLeadTicket,
  parseTicketAiLead,
  ticketRef,
  type CustomerBrandId,
  type ParsedAiLead,
  type SupportBrandMeta,
} from "../domain/supportLeads";
import SupportTickets from "./SupportTickets";
import "../styles/supportDesk.css";
import { displayName } from "../utils/displayFormat";
import { shortCode } from "../utils/recordCode";
import RequestContact from "../components/contact/RequestContact";
import FindBox, { found } from "../components/ui/FindBox";

type Kind = "customer" | "ai_lead" | "sos" | "partner";
type StatusFilter = "Open" | "Resolved" | "All";
type SourceFilter = "all" | "ai_lead" | CustomerBrandId;

const sourceOf = (k: Kind) => (k === "sos" ? "sos" : k === "partner" ? "partner" : "ticket");

interface Request {
  id: string;
  kind: Kind;
  ref: string;
  trip: string;
  type: string;
  reason: string;
  status: string;
  open: boolean;
  at: number;
  brand?: SupportBrandMeta;
  ai?: ParsedAiLead | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  raw: Record<string, unknown>;
}

const s = (v: unknown) => (typeof v === "string" ? v : "");
const ms = (v: unknown) => (v && typeof v === "object" && "seconds" in (v as object) ? (v as { seconds: number }).seconds * 1000 : typeof v === "string" ? Date.parse(v) || 0 : 0);
const FILTERS: readonly StatusFilter[] = ["Open", "Resolved", "All"];
const SOURCE_FILTERS: ReadonlyArray<{ id: SourceFilter; label: string }> = [
  { id: "all", label: "All channels" },
  { id: "ai_lead", label: "AI leads" },
  { id: "people_taxi", label: "People Taxi" },
  { id: "onewaycarrentals", label: "One Way Car Rentals" },
  { id: "nesam", label: "NESAM Cabs" },
];
const who = () => auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff";

function useCollection(name: string, enabled: boolean) {
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  useEffect(() => (enabled ? onSnapshot(collection(db, name), (snap) => setRows(snap.docs.map((d) => ({ ...d.data(), id: d.id }))), () => setRows([])) : undefined), [name, enabled]);
  return rows;
}

const matchesSource = (q: Request, filter: SourceFilter): boolean => {
  if (filter === "all") return true;
  if (filter === "ai_lead") return q.kind === "ai_lead";
  return q.brand?.id === filter;
};

/** Master Admin "Help & support": customer requests, AI chat callback leads, rider SOS and partner requests in one office queue. */
export default function Support({ onOpenBooking, onNavigate }: { onOpenBooking: (id: string) => void; onNavigate: (page: string) => void }) {
  const canOps = useCan("operations");
  const canPeople = useCan("people");
  const tickets = useCollection("support_tickets", true);
  const sos = useCollection("sos_alerts", true);
  const links = useCollection("partner_links", canPeople);
  const bookings = useBookings(canOps);
  const [phone, setPhone] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("Open");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [open, setOpen] = useState<Request | null>(null);
  const [desk, setDesk] = useState(false);
  const [find, setFind] = useState("");
  const { toast, show } = useToast(6000);
  useEffect(() => subscribeSettings((d) => setPhone(s(d?.phone))), []);

  const rows = useMemo<Request[]>(() => {
    const out: Request[] = [];
    for (const t of tickets) {
      const st = s(t.status) || "Open";
      const aiLead = isAiLeadTicket(t);
      const brand = brandMetaOfTicket(t);
      const parsedAi = aiLead ? parseTicketAiLead(t) : null;
      const customerName = s(t.customerName);
      const customerPhone = s(t.customerPhone);
      const customerEmail = s(t.customerEmail);
      out.push({
        id: s(t.id),
        kind: aiLead ? "ai_lead" : "customer",
        ref: ticketRef(t),
        trip: s(t.bookingId),
        type: aiLead ? (customerName ? `${displayName(customerName)} · AI Chat Lead` : "AI Chat Lead") : (s(t.category) || "Customer assistance"),
        reason: s(t.description) || s(t.message) || parsedAi?.question || s(t.resolution) || "Office assistance requested.",
        status: st,
        open: st === "Open" || st === "In Progress",
        at: ms(t.createdAt),
        brand,
        ai: parsedAi,
        customerName,
        customerPhone,
        customerEmail,
        raw: t,
      });
    }
    for (const a of sos) {
      const st = s(a.status) || "Open";
      out.push({
        id: s(a.id),
        kind: "sos",
        ref: `SOS-${s(a.id).slice(0, 6).toUpperCase()}`,
        trip: s(a.bookingCode) || s(a.tripId) || s(a.bookingId),
        type: "Emergency SOS",
        reason: s(a.message) || s(a.resolution) || "Rider pressed SOS during the trip. Call the rider and the driver now.",
        status: st,
        open: st !== "Resolved" && st !== "Dismissed",
        at: ms(a.createdAt) || ms(a.timestamp),
        customerName: s(a.customerName),
        customerPhone: s(a.customerPhone),
        customerEmail: s(a.customerEmail),
        raw: a,
      });
    }
    for (const l of links) {
      if (!l.officeHelp && s(l.status) !== "Office review") continue;
      const st = s(l.status);
      out.push({
        id: s(l.id),
        kind: "partner",
        ref: `NSM-PL-${s(l.id).slice(0, 6).toUpperCase()}`,
        trip: s(l.subjectLabel),
        type: `Partner request · ${l.kind === "vehicle" ? "Vehicle transfer" : "Driver link"}`,
        reason: s(l.blockedReason) || s(l.rejectedReason) || "The partner asked the office for help.",
        status: st === "Office review" ? "Pending" : st,
        open: st === "Office review" || st === "Awaiting OTP",
        at: ms(l.updatedAt) || ms(l.createdAt),
        customerName: s(l.customerName),
        customerPhone: s(l.customerPhone),
        customerEmail: s(l.customerEmail),
        raw: l,
      });
    }
    return out.sort((a, b) => b.at - a.at);
  }, [tickets, sos, links]);

  const matched = useMemo(() => rows.filter((r) => found(find, r.ref, r.trip, shortCode(r.trip), r.customerName, r.type, r.reason)), [rows, find]);
  const bySource = useMemo(() => matched.filter((r) => matchesSource(r, sourceFilter)), [matched, sourceFilter]);
  const shown = bySource.filter((r) => filter === "All" || (filter === "Open" ? r.open : !r.open));
  const bookingIdOf = (code: string) => (bookings.rows ?? []).find((b) => b.id === code || (b.bookingId ?? "").toUpperCase() === code.toUpperCase())?.id;

  if (desk) return <SupportTickets onBack={() => setDesk(false)} />;

  return (
    <div className="ds-page-body">
      <Toast toast={toast} />
      <PageHeader title="Help & support" />
      {/* One white sheet: the office helpdesk, the status tabs, the channels, then the requests. */}
      <section className="sup-sheet" aria-label="Help desk and requests">
        <div className="sup-head">
          <div className="sup-head__who">
            <span className="sup-head__badge" aria-hidden="true"><Icon name="headset" size={17} /></span>
            <strong>24/7 office helpdesk</strong>
            <span className="sup-head__phone">{phone ? (phone.startsWith("+") ? phone : `+91 ${phone}`) : "Add the office phone in Settings › Company"}</span>
            <InfoTip title="Help & support" what="AI chat leads from People Taxi, One Way Car Rentals and NESAM Cabs, plus customer and partner help requests, will appear here." />
          </div>
          <div className="sup-head__actions">
            {phone ? <a className="ds-btn ds-btn-primary ds-btn-sm" href={`tel:${phone.startsWith("+") ? phone : `+91${phone}`}`}><Icon name="phone" size={14} />Call office</a> : <Button size="sm" icon="phone" disabled disabledReason="Add the office phone in Settings">Call office</Button>}
            <Button size="sm" icon="list-checks" onClick={() => setDesk(true)}>Ticket desk</Button>
          </div>
        </div>

        <div className="sup-tabs" role="group" aria-label="Request status">
          {FILTERS.map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              <span>{f}</span>
              <b>{bySource.filter((r) => f === "All" || (f === "Open" ? r.open : !r.open)).length}</b>
            </button>
          ))}
        </div>

        <div className="sup-channels" role="group" aria-label="Channel">
          {SOURCE_FILTERS.map((sf) => {
            const count = matched.filter((r) => matchesSource(r, sf.id) && (filter === "All" || (filter === "Open" ? r.open : !r.open))).length;
            return (
              <button key={sf.id} type="button" className={`sup-channel sup-channel--${sf.id}`} aria-pressed={sourceFilter === sf.id} onClick={() => setSourceFilter(sf.id)}>
                {sf.id === "ai_lead" ? <Icon name="sparkles" size={13} /> : <span className="sup-channel__dot" aria-hidden="true" />}
                <span>{sf.label}</span>
                {sf.id !== "all" && <em>{count}</em>}
              </button>
            );
          })}
        </div>

        <div className="find-row"><FindBox value={find} onChange={setFind} placeholder="Booking ID, reference or customer" /></div>

        {shown.length ? (
          <div className="sup-scroll">
            <table className="sup-table">
              <thead>
                <tr><th>Request</th><th>Customer</th><th>Reference</th><th>Status</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {shown.map((q) => {
                  const bid = q.kind !== "partner" && q.trip ? (s(q.raw.bookingId) && bookingIdOf(s(q.raw.bookingId))) || bookingIdOf(q.trip) : undefined;
                  return (
                    <tr key={`${q.kind}-${q.id}`} className={q.kind === "sos" && q.open ? "sup-row--sos" : undefined}>
                      <td className="sup-request">
                        <strong>{q.type}</strong>
                        <p>{q.reason}</p>
                        {q.kind === "ai_lead" && q.ai && (
                          <>
                            {q.ai.question && q.ai.question !== q.reason && <small><span>Asked AI:</span> “{q.ai.question}”</small>}
                            {q.ai.tripLabel && <small><span>Trip context:</span> {q.ai.tripLabel}</small>}
                            {q.ai.reason && <small>{AI_REASON_LABELS[q.ai.reason] || q.ai.reason}</small>}
                          </>
                        )}
                        {(q.brand || q.kind === "ai_lead") && (
                          <div className="sup-tags">
                            {q.brand && <Badge tone={q.brand.tone}>{q.brand.label}</Badge>}
                            {q.kind === "ai_lead" && <Badge tone="blue"><Icon name="sparkles" size={11} />AI lead</Badge>}
                          </div>
                        )}
                      </td>
                      <td>
                        {q.customerName && <strong className="sup-one">{displayName(q.customerName)}</strong>}
                        <RequestContact source={sourceOf(q.kind)} id={q.id} name={displayName(q.customerName)} phone={q.customerPhone} email={q.customerEmail} accountRole={q.raw.accountRole} />
                        {!q.customerName && !q.customerPhone && !q.customerEmail && <span className="sup-muted">—</span>}
                      </td>
                      <td>
                        <strong className="sup-one">{q.ref}</strong>
                        {q.trip && <small className="sup-one"><BookingLink id={bid}>{shortCode(q.trip)}</BookingLink></small>}
                        {q.at ? <small className="sup-one">{refDateTime(new Date(q.at))}</small> : null}
                      </td>
                      <td><Badge tone={q.kind === "sos" && q.open ? "red" : q.status === "In Progress" ? "blue" : q.open ? "amber" : "green"}>{q.status}</Badge></td>
                      <td>
                        <div className="sup-actions">
                          {q.open && <Button size="sm" variant="primary" onClick={() => setOpen(q)}>Open request</Button>}
                          {q.kind === "partner"
                            ? <Button size="sm" onClick={() => onNavigate("partner-links")}>View partner link</Button>
                            : bid && <Button size="sm" onClick={() => onOpenBooking(bid)}>View booking</Button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="sup-empty" role="status">
            <Icon name="inbox" size={22} />
            <strong>{!find && (filter === "Open" || !rows.length) ? "No open requests" : "No matching records"}</strong>
          </div>
        )}
      </section>
      {open && <AssistanceSheet q={open} onClose={() => setOpen(null)} onDone={(t) => { setOpen(null); show(t); }} />}
    </div>
  );
}

function AssistanceSheet({ q, onClose, onDone }: { q: Request; onClose: () => void; onDone: (t: string) => void }) {
  const [decision, setDecision] = useState<"Approved" | "Rejected">("Approved");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isTicket = q.kind === "customer" || q.kind === "ai_lead";

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (note.trim().length < 3) return setError("Write the office resolution.");
    setBusy(true);
    setError(null);
    try {
      const by = { resolvedBy: auth.currentUser?.uid ?? "", resolvedByName: who(), resolvedAt: serverTimestamp(), updatedAt: serverTimestamp() };
      if (q.kind === "partner") {
        await callFunction("decidePartnerLink", { linkId: q.id, decision: decision === "Rejected" ? "reject" : "approve", reason: note.trim() });
      } else if (q.kind === "sos") {
        await updateDoc(doc(db, "sos_alerts", q.id), { status: "Resolved", resolution: note.trim(), ...by });
      } else {
        await callFunction("updateSupportRequest", { ticketId: q.id, status: "Resolved", note: note.trim() });
      }
      onDone("Resolution saved.");
    } catch (err) {
      setError(err instanceof ActionError ? err.message : "The resolution was not saved. Check your access.");
      setBusy(false);
    }
  };
  const progress = async () => {
    setBusy(true);
    try {
      await callFunction("updateSupportRequest", { ticketId: q.id, status: "In Progress", note: "" });
      onDone("Request marked in progress.");
    } catch {
      setError("The status was not changed.");
      setBusy(false);
    }
  };
  return (
    <Modal
      title={q.kind === "ai_lead" ? "AI Lead & Callback" : "Office assistance"}
      onClose={onClose}
      busy={busy}
      centered
      footer={
        <>
          {isTicket && q.status === "Open" && <Button onClick={progress} disabled={busy}>Mark in progress</Button>}
          <Button variant="primary" type="submit" form="support-form" loading={busy}>Save resolution</Button>
        </>
      }
    >
      <form id="support-form" onSubmit={save} className="sup-pop" noValidate>
        <div className="sup-tags">
          {q.brand && <Badge tone={q.brand.tone}>{q.brand.label}</Badge>}
          {q.kind === "ai_lead" && <Badge tone="blue"><Icon name="sparkles" size={11} />AI lead</Badge>}
          <span className="sup-muted">{q.ref}{q.trip ? ` · ${shortCode(q.trip)}` : ""}</span>
        </div>

        {(q.customerName || q.customerPhone || q.customerEmail) && (
          <div className="sup-pop__who">
            <div>
              {q.customerName && <strong>{displayName(q.customerName)}</strong>}
              <RequestContact source={sourceOf(q.kind)} id={q.id} name={displayName(q.customerName)} phone={q.customerPhone} email={q.customerEmail} accountRole={q.raw.accountRole} />
            </div>
          </div>
        )}

        <div className="sup-pop__note">
          <span>Customer note</span>
          <p>{q.reason}</p>
        </div>

        {q.ai && (
          <div className="sup-pop__ai">
            {q.ai.question && <p><strong>Asked AI:</strong> {q.ai.question}</p>}
            {q.ai.reply && <p><strong>AI reply:</strong> {q.ai.reply}</p>}
            {q.ai.tripLabel && <p><strong>Trip context:</strong> {q.ai.tripLabel}</p>}
            {q.ai.messages.length > 0 && (
              <>
                <p><strong>Recent conversation</strong></p>
                <div className="sup-pop__chat">
                  {q.ai.messages.map((m, idx) => (
                    <p key={idx}><strong>{m.role === "user" ? "Customer:" : "AI:"}</strong> {m.content}</p>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        {q.kind === "partner" && <label className="ds-field"><span>Decision</span><select className="ds-select" value={decision} onChange={(e) => setDecision(e.target.value as typeof decision)}><option value="Approved">Approve request</option><option value="Rejected">Reject request</option></select></label>}
        <label className="ds-field"><span>Office resolution</span><input className="ds-input" maxLength={400} placeholder="Notes after calling the customer…" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </form>
    </Modal>
  );
}
