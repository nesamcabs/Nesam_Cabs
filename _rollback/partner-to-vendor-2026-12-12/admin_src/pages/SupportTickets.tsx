import { BookingLink } from "../components/peek/BookingLink";
import { useState, useEffect } from "react";
import { callFunction } from "../services/callables";
import {
  subscribeToCollection,
  updateFirestoreDocument,
} from "../services/adminFirestoreService";
import { brandMetaOfTicket, isAiLeadTicket, parseTicketAiLead, ticketRef } from "../domain/supportLeads";
import { displayName } from "../utils/displayFormat";
import { shortCode } from "../utils/recordCode";
import { refDateTime } from "../domain/officeStage";
import { Modal } from "../components/Feedback";
import { Badge, Button, Icon } from "../components/ui";
import "../styles/supportDesk.css";
import RequestContact, { isPartnerAccount } from "../components/contact/RequestContact";
import { maskMobile } from "../utils/maskContact";

const SUPPORT_COLLECTION = "support_tickets";

const STATUSES = ["Open", "In Progress", "Resolved", "Closed"] as const;
const FILTERS = ["All", ...STATUSES] as const;

const statusOf = (t: any): string => t.status || "Open";
const toneOf = (status: string) => (status === "In Progress" ? "blue" : status === "Resolved" ? "green" : status === "Closed" ? "neutral" : "amber");
const createdLabel = (v: any) => {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v) : v.seconds ? new Date(v.seconds * 1000) : null;
  return d && !Number.isNaN(d.getTime()) ? refDateTime(d) : "—";
};

export default function SupportTickets({ onBack }: { onBack: () => void }) {
  const [tickets, setTickets] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<(typeof FILTERS)[number]>("All");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeToCollection<any>(SUPPORT_COLLECTION, setTickets, setError);
    return () => unsub();
  }, []);

  const updateStatus = async (id: string, status: string) => {
    setError(null);
    try {
      await callFunction("updateSupportRequest", { ticketId: id, status, note: "" });
    } catch {
      const ok = await updateFirestoreDocument(SUPPORT_COLLECTION, id, {
        status, updatedAt: new Date().toISOString(),
      });
      if (!ok) { setError("Ticket status was not saved. Check your access and connection, then try again."); return; }
    }
    setTickets((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, status, updatedAt: new Date().toISOString() } : item,
      ),
    );
    setSelected((prev: any) => (prev?.id === id ? { ...prev, status } : prev));
  };

  const filtered = tickets.filter((t) => {
    const ai = isAiLeadTicket(t) ? parseTicketAiLead(t) : null;
    const brand = brandMetaOfTicket(t);
    const q = search.toLowerCase();
    const matchSearch =
      search === "" ||
      (t.id && t.id.toLowerCase().includes(q)) ||
      ticketRef(t).toLowerCase().includes(q) ||
      (t.customerName && t.customerName.toLowerCase().includes(q)) ||
      (t.customerPhone && t.customerPhone.toLowerCase().includes(q)) ||
      brand.label.toLowerCase().includes(q) ||
      (ai?.question && ai.question.toLowerCase().includes(q)) ||
      (t.description && t.description.toLowerCase().includes(q)) ||
      (t.message && t.message.toLowerCase().includes(q));
    const matchStatus = statusFilter === "All" || statusOf(t) === statusFilter;
    return matchSearch && matchStatus;
  });

  const ai = selected ? parseTicketAiLead(selected) : null;

  return (
    <div className="ds-page-body">
      {error && !selected && <div role="alert" className="ds-error">{error}</div>}
      <section className="sup-sheet" aria-label="Support tickets">
        <div className="sup-head sup-head--desk">
          <Button size="sm" icon="arrow-left" onClick={onBack}>Back to Help &amp; support</Button>
          <h2>Support tickets</h2>
          <input className="sup-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tickets…" aria-label="Search tickets…" />
        </div>

        <div className="sup-tabs" role="group" aria-label="Request status">
          {FILTERS.map((f) => (
            <button key={f} type="button" aria-pressed={statusFilter === f} onClick={() => setStatusFilter(f)}>
              <span>{f}</span>
              <b>{f === "All" ? tickets.length : tickets.filter((t) => statusOf(t) === f).length}</b>
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="sup-empty" role="status">
            <Icon name="inbox" size={22} />
            <strong>{search || statusFilter !== "All" ? "No tickets match your filters." : "No support tickets on record."}</strong>
          </div>
        ) : (
          <div className="sup-scroll">
            <table className="sup-table">
              <thead>
                <tr><th>Ticket</th><th>Customer</th><th>Category</th><th>Description</th><th>Status</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {filtered.map((t) => {
                  const status = statusOf(t);
                  const brand = brandMetaOfTicket(t);
                  return (
                    <tr key={t.id} className="sup-row--click" onClick={() => setSelected(t)}>
                      <td>
                        <button type="button" className="sup-ref" onClick={(e) => { e.stopPropagation(); setSelected(t); }}>{ticketRef(t)}</button>
                        <small className="sup-one">{createdLabel(t.createdAt)}</small>
                      </td>
                      <td>
                        <strong className="sup-one">{displayName(t.customerName) || "Customer"}</strong>
                        {t.customerPhone && <small className="sup-one">{isPartnerAccount(t.accountRole) ? t.customerPhone : maskMobile(t.customerPhone)}</small>}
                      </td>
                      <td>
                        <strong>{t.category || "General"}</strong>
                        <div className="sup-tags">
                          <Badge tone={brand.tone}>{brand.label}</Badge>
                          {isAiLeadTicket(t) && <Badge tone="blue"><Icon name="sparkles" size={11} />AI lead</Badge>}
                        </div>
                      </td>
                      <td className="sup-request"><p>{t.description || t.message || "—"}</p></td>
                      <td><Badge tone={toneOf(status)}>{status}</Badge></td>
                      <td>
                        {status !== "Resolved" && status !== "Closed" ? (
                          <div className="sup-actions">
                            <Button size="sm" onClick={(e) => { e.stopPropagation(); updateStatus(t.id, status === "Open" ? "In Progress" : "Resolved"); }}>
                              {status === "Open" ? "Start" : "Resolve"}
                            </Button>
                          </div>
                        ) : <span className="sup-muted">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selected && (
        <Modal title={ticketRef(selected)} onClose={() => setSelected(null)} centered>
          <div className="sup-pop">
            <div className="sup-tags">
              <Badge tone={brandMetaOfTicket(selected).tone}>{brandMetaOfTicket(selected).label}</Badge>
              {isAiLeadTicket(selected) && <Badge tone="blue"><Icon name="sparkles" size={11} />AI lead</Badge>}
              <span className="sup-muted">{createdLabel(selected.createdAt)}</span>
            </div>

            <div className="sup-pop__who">
              <div>
                <strong>{displayName(selected.customerName) || "Customer"}</strong>
                <RequestContact source="ticket" id={selected.id} name={displayName(selected.customerName)} phone={selected.customerPhone || ""} email={selected.customerEmail} accountRole={selected.accountRole} />
              </div>
            </div>

            {(selected.category || selected.bookingId) && (
              <dl className="sup-pop__facts">
                {selected.category && <div><dt>Category</dt><dd>{selected.category}</dd></div>}
                {selected.bookingId && <div><dt>Booking ID</dt><dd><BookingLink id={selected.bookingId}>{shortCode(selected.bookingId)}</BookingLink></dd></div>}
              </dl>
            )}

            <div className="sup-pop__note">
              <span>Issue</span>
              <p>{selected.description || selected.message || "—"}</p>
            </div>

            {ai && (ai.question || ai.reply || ai.tripLabel) && (
              <div className="sup-pop__ai">
                {ai.question && <p><strong>Asked AI:</strong> {ai.question}</p>}
                {ai.reply && <p><strong>AI reply:</strong> {ai.reply}</p>}
                {ai.tripLabel && <p><strong>Trip context:</strong> {ai.tripLabel}</p>}
              </div>
            )}

            <div className="sup-pop__note">
              <span>Update status</span>
              <div className="sup-seg" role="group" aria-label="Update status">
                {STATUSES.map((s) => (
                  <button key={s} type="button" aria-pressed={statusOf(selected) === s} onClick={() => updateStatus(selected.id, s)}>{s}</button>
                ))}
              </div>
            </div>
            {error && <div role="alert" className="ds-error">{error}</div>}
          </div>
        </Modal>
      )}
    </div>
  );
}
