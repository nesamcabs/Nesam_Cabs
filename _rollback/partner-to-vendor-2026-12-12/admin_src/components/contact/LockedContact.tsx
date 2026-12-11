// A customer's number and email, locked. View asks why, the server records who looked, and only then do they show.
import { useState, type ReactNode } from "react";
import { Modal } from "../Feedback";
import { Button, Icon } from "../ui";
import { ActionError } from "../../services/callables";
import { NOTE_MIN, REVEAL_CATEGORIES } from "../../services/customerDirectoryService";
import { maskEmail, maskMobile } from "../../utils/maskContact";
import { showContact, useShownContact, type ShownContact } from "./viewStore";
import "../../styles/lockedContact.css";

export type Reveal = (category: string, note: string) => Promise<ShownContact>;

const failure = (e: unknown) => (e instanceof ActionError ? e.message : "The number could not be shown. It stays locked.");
const dial = (v: string) => `tel:${v.replace(/[^\d+]/g, "")}`;
const whatsAppLink = (v: string) => {
  const d = v.replace(/\D/g, "");
  return `https://wa.me/${d.length === 10 ? "91" : ""}${d}`;
};

/** The popup that asks why. Nothing is shown unless the server accepts the reason and records it. */
export function ViewReasonDialog({ id, who, reveal, onClose }: { id: string; who: string; reveal: Reveal; onClose: () => void }) {
  const [category, setCategory] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (busy) return;
    if (!category) return setError("Choose a reason.");
    if (note.trim().length < NOTE_MIN) return setError(`Write a note of at least ${NOTE_MIN} characters.`);
    setBusy(true);
    setError(null);
    try {
      showContact(id, await reveal(category, note.trim()));
      onClose();
    } catch (e) {
      setError(failure(e));
      setBusy(false);
    }
  };
  return (
    <Modal title="Why are you viewing this?" subtitle={who} onClose={onClose} busy={busy} centered
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" icon="eye" loading={busy} onClick={() => void submit()}>Save reason &amp; view</Button></>}>
      <div className="lc-ask">
        {error && <div role="alert" className="ds-error">{error}</div>}
        <label className="ds-field"><span>Reason</span>
          <select className="ds-select" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Choose a reason</option>
            {REVEAL_CATEGORIES.map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>
        <label className="ds-field"><span>Note (at least {NOTE_MIN} characters)</span>
          <input className="ds-input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submit(); } }} placeholder="e.g. Calling to confirm the pickup point" />
        </label>
        <p className="lc-foot">Your name, the time and this reason are recorded.</p>
      </div>
    </Modal>
  );
}

export default function LockedContact({ id, who, phone, email, reveal, instant = false, copy = true, children }: {
  /** Unique for the record, e.g. "booking:abc". */
  id: string;
  who: string;
  /** Saved values, raw or already masked; only the masked form is ever drawn. */
  phone?: string;
  email?: string;
  reveal: Reveal;
  /** An SOS: one press, no questions (the server still records it). */
  instant?: boolean;
  copy?: boolean;
  children?: ReactNode;
}) {
  const shown = useShownContact(id);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const view = async () => {
    if (!instant) return setAsking(true);
    setBusy(true);
    setError(null);
    try {
      showContact(id, await reveal("", ""));
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  };

  const number = shown ? shown.phone : maskMobile(phone);
  const mail = shown ? shown.email ?? "" : maskEmail(email);
  const whats = shown?.whatsapp && shown.whatsapp.replace(/\D/g, "").slice(-10) !== shown.phone.replace(/\D/g, "").slice(-10) ? shown.whatsapp : "";

  return (
    // Table rows open on click; pressing anything here must not also open the row.
    <div className="lc" data-open={shown ? "true" : undefined} onClick={(e) => e.stopPropagation()}>
      <div className="lc-lines" data-no-translate>
        <span><Icon name="phone" size={13} />{number || "Number locked"}</span>
        {whats && <span><Icon name="phone" size={13} />WhatsApp {whats}</span>}
        {mail && <span><Icon name="mail" size={13} />{mail}</span>}
        {shown?.passengerPhone && <span><Icon name="user-round" size={13} />Passenger {shown.passengerPhone}</span>}
      </div>
      <div className="lc-acts">
        {!shown ? (
          <Button size="sm" icon="eye" loading={busy} onClick={() => void view()}>View</Button>
        ) : (
          <>
            {shown.phone && <a className="ds-btn ds-btn-secondary ds-btn-sm" href={dial(shown.phone)}><Icon name="phone" size={14} />Call</a>}
            {shown.phone && <a className="ds-btn ds-btn-ghost ds-btn-sm" href={whatsAppLink(shown.whatsapp || shown.phone)} target="_blank" rel="noreferrer">WhatsApp</a>}
            {copy && shown.phone && <Button size="sm" variant="ghost" icon="copy" onClick={() => void navigator.clipboard?.writeText(shown.phone)}>Copy</Button>}
          </>
        )}
        {children}
      </div>
      {error && <p role="alert" className="lc-error">{error}</p>}
      {asking && <ViewReasonDialog id={id} who={who} reveal={reveal} onClose={() => setAsking(false)} />}
    </div>
  );
}
