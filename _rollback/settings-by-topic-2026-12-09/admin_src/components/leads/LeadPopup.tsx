// One lead in a centred popup: what the customer did, consent, history, and the staff actions this Staff ID may take.
import { useCallback, useEffect, useState } from "react";
import { Modal } from "../Feedback";
import Button from "../ui/Button";
import SearchSelect from "../ui/SearchSelect";
import { DateField, TimeField } from "../DateTimePicker";
import { Notice } from "../FormKit";
import { contactLead, getLeadDetail, updateLead, type LeadDetail } from "../../services/leadService";
import { ActionError } from "../../services/callables";
import { BRAND_NAME } from "../../domain/leadSettingsHelp";
import { EVENT_TEXT, ago, dateTime, routeText, rupees } from "./leadFormat";

const errText = (e: unknown) => (e instanceof ActionError ? e.message : "That did not work. Check the connection and try again.");
type Form = "" | "note" | "schedule" | "close" | "dnc" | "undnc";

export default function LeadPopup({ leadId, onClose, onChanged, onCreateBooking }: {
  leadId: string;
  onClose: () => void;
  onChanged: () => void;
  onCreateBooking?: () => void;
}) {
  const [data, setData] = useState<LeadDetail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Form>("");
  const [note, setNote] = useState("");
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [number, setNumber] = useState<{ phone: string; channel: "call" | "whatsapp" } | null>(null);

  const load = useCallback(() => getLeadDetail(leadId).then(setData).catch((e) => setError(errText(e))), [leadId]);
  useEffect(() => { void load(); }, [load]);

  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
      setForm("");
      setNote("");
      await load();
      onChanged();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const contact = (channel: "call" | "whatsapp") =>
    run(async () => {
      const { phone } = await contactLead(leadId, channel);
      setNumber({ phone, channel });
    });

  const submit = () => {
    if (form === "note") return run(() => updateLead({ leadId, action: "note", note }));
    if (form === "close") return run(() => updateLead({ leadId, action: "close", note }));
    if (form === "dnc" || form === "undnc") return run(() => updateLead({ leadId, action: "dnc", note, on: form === "dnc" }));
    if (form === "schedule") return run(() => updateLead({ leadId, action: "schedule", note, atMs: Date.parse(`${day}T${time}:00+05:30`) }));
    return undefined;
  };

  const l = data?.lead;
  const rights = data?.rights;
  const now = Date.now();
  const canContact = !!rights?.send && !!rights.revealContact;

  return (
    <Modal title={l ? `${l.name} · ${l.code}` : "Lead"} subtitle={l ? `${l.stageLabel} · ${l.workStatus}` : undefined} onClose={onClose} busy={busy} wide>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {!data || !l || !rights ? (
        <p className="cl-empty">{error ? "" : "Loading…"}</p>
      ) : (
        <>
          {l.dnc ? <Notice tone="warn">Do Not Contact. No call or WhatsApp is allowed.</Notice> : null}
          <div className="cl-two">
            <dl className="cl-facts">
              <div><dt>Customer ID</dt><dd>{l.customerCode || "Visitor"}</dd></div>
              <div><dt>Mobile</dt><dd data-no-translate>{l.phoneMasked || "—"}</dd></div>
              <div><dt>Source</dt><dd>{BRAND_NAME[l.brand] ?? l.brand} · Website</dd></div>
              <div><dt>Trip</dt><dd>{[l.tripType, l.vehicle].filter(Boolean).join(" · ") || "—"}</dd></div>
              <div><dt>Route</dt><dd data-no-translate>{routeText(l)}</dd></div>
              <div><dt>Pickup time</dt><dd>{l.pickupAt ? dateTime(Date.parse(l.pickupAt)) : "—"}</dd></div>
              <div><dt>Quoted fare</dt><dd>{rupees(l.fare)}</dd></div>
              <div><dt>Callback consent</dt><dd>{l.consent ? `Given · ${dateTime(l.consentAtMs)}` : "Not given"}</dd></div>
              <div><dt>Promotional consent</dt><dd>Not asked</dd></div>
              <div><dt>Contact attempts</dt><dd>{l.attempts}</dd></div>
              <div><dt>Assigned to</dt><dd data-no-translate>{l.assigneeName || "—"}</dd></div>
              <div><dt>Next follow-up</dt><dd>{dateTime(l.nextFollowUpMs)}</dd></div>
              <div><dt>Booking</dt><dd data-no-translate>{l.bookingCode || "Not booked"}</dd></div>
              {l.callbackNote ? <div><dt>Customer’s note</dt><dd data-no-translate>{l.callbackNote}</dd></div> : null}
              {l.closedReason ? <div><dt>Closed because</dt><dd data-no-translate>{l.closedReason}</dd></div> : null}
            </dl>
            <div className="cl-col">
              {rights.viewActivity ? (
                <section>
                  <h4>Booking activity</h4>
                  {data.events.length ? (
                    <ul className="cl-line">{data.events.slice(-14).map((e, i) => <li key={i}><span>{EVENT_TEXT[e.t] ?? e.t}</span><time>{dateTime(e.at)}</time></li>)}</ul>
                  ) : <p className="cl-empty">Last activity {ago(l.lastActivityMs, now).toLowerCase()}.</p>}
                </section>
              ) : null}
              <section>
                <h4>Follow-up history</h4>
                <ul className="cl-line">
                  {data.activities.map((a) => <li key={a.id}><span data-no-translate>{a.text}{a.byName ? ` — ${a.byName}` : ""}</span><time>{dateTime(a.atMs)}</time></li>)}
                </ul>
              </section>
              {data.bookings.length ? (
                <section>
                  <h4>Earlier bookings</h4>
                  <ul className="cl-line">{data.bookings.map((b) => <li key={b.id}><span data-no-translate>{b.code} · {routeText(b)}</span><time>{b.awaitingPayment ? "Payment not verified" : b.status}</time></li>)}</ul>
                </section>
              ) : null}
            </div>
          </div>

          {number ? (
            <Notice tone="info">
              <span data-no-translate>{number.phone}</span>{" "}
              {number.channel === "call"
                ? <a className="cl-link" href={`tel:${number.phone}`}>Call now</a>
                : <a className="cl-link" href={`https://wa.me/${number.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">Open WhatsApp</a>}
              {" "}Logged under your name.
            </Notice>
          ) : null}

          <div className="cl-actions">
            {canContact ? (
              <>
                <Button variant="primary" icon="phone" disabled={busy || !!data.contact.call} onClick={() => void contact("call")}>Call Customer</Button>
                <Button disabled={busy || !!data.contact.whatsapp} onClick={() => void contact("whatsapp")}>Send WhatsApp</Button>
              </>
            ) : null}
            {rights.edit ? (
              <>
                {l.open && !l.dnc ? <Button onClick={() => setForm("schedule")}>Schedule Follow-up</Button> : null}
                <Button onClick={() => setForm("note")}>Add Note</Button>
                {l.open ? (
                  <>
                    <Button disabled={busy} onClick={() => void run(() => updateLead({ leadId, action: "status", status: "Contacted" }))}>Mark Contacted</Button>
                    <Button disabled={busy} onClick={() => void run(() => updateLead({ leadId, action: "status", status: "Interested" }))}>Mark Interested</Button>
                    <Button disabled={busy} onClick={() => void run(() => updateLead({ leadId, action: "status", status: "Not Interested" }))}>Mark Not Interested</Button>
                    <Button onClick={() => setForm("close")}>Close Lead</Button>
                  </>
                ) : null}
                {!l.dnc ? <Button onClick={() => setForm("dnc")}>Do Not Contact</Button> : rights.master ? <Button onClick={() => setForm("undnc")}>Remove Do Not Contact</Button> : null}
              </>
            ) : null}
            {rights.createBooking && onCreateBooking && l.open ? <Button icon="calendar-check-2" onClick={onCreateBooking}>Create Booking</Button> : null}
          </div>
          {canContact && data.contact.call ? <p className="cl-why">{data.contact.call}</p> : null}

          {rights.assign && l.open ? (
            <label className="cl-assign">
              <span>Assign staff</span>
              <SearchSelect value={l.assigneeId} disabled={busy} onChange={(e) => { const staffUid = e.target.value; void run(() => updateLead({ leadId, action: "assign", staffUid })); }}>
                <option value="">Not assigned</option>
                {data.staff.map((s) => <option key={s.uid} value={s.uid}>{s.name}</option>)}
              </SearchSelect>
            </label>
          ) : null}

          {form ? (
            <div className="cl-form">
              {form === "schedule" ? (
                <div className="cl-when">
                  <DateField label="Follow-up date" value={day} onChange={setDay} />
                  <TimeField label="Follow-up time" value={time} onChange={setTime} />
                </div>
              ) : null}
              <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
                placeholder={form === "schedule" ? "Note (optional)" : form === "note" ? "Note" : "Reason"} aria-label="Note or reason" />
              <div className="cl-formfoot">
                <Button variant="ghost" onClick={() => setForm("")}>Cancel</Button>
                <Button variant="primary" disabled={busy || (form === "schedule" ? !day || !time : note.trim().length < 3)} onClick={() => void submit()}>Save</Button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </Modal>
  );
}
