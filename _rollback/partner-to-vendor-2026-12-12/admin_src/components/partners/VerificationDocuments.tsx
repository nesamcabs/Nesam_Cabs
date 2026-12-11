import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { hasExpiry, isUploaded, markKey, rejectReasons, type DocMark, type VerifyDoc } from "../../domain/verificationDocs";
import { resolveStorageUrl } from "../../services/vendorReviewService";
import { daysUntil } from "../../services/vehicleService";
import { Badge, Button, Icon } from "../ui";
import { formatDate } from "../../utils/time";
import ViewerDetails, { type ViewerRecord } from "./ViewerDetails";

const isPdf = (d: VerifyDoc, url: string) => d.contentType === "application/pdf" || /\.pdf($|\?)/i.test(url);
const expired = (date?: string) => !!date && Date.parse(date) < Date.now();

/** The viewable address of a document: its stored URL, or the Storage path resolved through Storage rules. */
function useDocUrl(d: VerifyDoc) {
  const [state, setState] = useState<{ url: string; failed: boolean }>({ url: d.url ?? "", failed: false });
  useEffect(() => {
    let alive = true;
    setState({ url: d.url ?? "", failed: false });
    if (!d.url && d.path) {
      resolveStorageUrl(d.path).then(
        (url) => alive && setState({ url, failed: false }),
        () => alive && setState({ url: "", failed: true }),
      );
    }
    return () => {
      alive = false;
    };
  }, [d.url, d.path]);
  return state;
}

function Tile({ d, mark, why, again, onOpen }: { d: VerifyDoc; mark?: DocMark; why?: string; again?: string; onOpen: () => void }) {
  // Uploaded again and not yet looked at: it stands apart from the ones already decided.
  const fresh = !mark && again !== undefined;
  const { url, failed } = useDocUrl(d);
  const [broken, setBroken] = useState(false);
  const on = isUploaded(d);
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!on}
      aria-label={on ? `Open ${d.label}` : `${d.label} not uploaded`}
      data-mark={mark ?? (fresh ? "new" : undefined)}
      className={`flex flex-col text-left rounded-lg border overflow-hidden bg-white ${mark === "ok" ? "border-green-300" : mark === "bad" ? "border-red-400" : on ? "border-line hover:border-brand" : d.required ? "border-red-200 border-dashed" : "border-line border-dashed"}`}
    >
      <span className="flex h-24 w-full items-center justify-center overflow-hidden bg-surface-2 text-[11px] text-faint">
        {!on ? (
          <span className={d.required ? "text-brand font-semibold" : ""}>Not uploaded</span>
        ) : failed ? (
          <span className="text-brand">Could not load</span>
        ) : !url ? (
          "Loading…"
        ) : isPdf(d, url) || broken ? (
          <span className="flex flex-col items-center gap-1"><Icon name="file-text" size={22} />{isPdf(d, url) ? "PDF" : "File"}</span>
        ) : (
          <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setBroken(true)} />
        )}
      </span>
      <span className="block w-full px-2.5 py-2">
        <span className="block truncate text-[12px] font-semibold text-ink">{d.label}</span>
        {fresh ? <span className="vrf-new">↻ Re-uploaded</span> : (
          <span className={`block text-[10.5px] font-medium ${mark === "ok" ? "font-bold text-green-700" : mark === "bad" ? "font-bold text-brand" : "text-faint"}`}>{mark === "ok" ? "✓ Approved" : mark === "bad" ? "✕ Rejected" : on ? "Open and decide" : d.required ? "Required" : "Optional"}</span>
        )}
        {fresh && again && <span className="block text-[10px] leading-snug text-muted">Was: {again}</span>}
        {mark === "bad" && why && <span className="block text-[10px] leading-snug text-muted">{why}</span>}
        {d.expiry && <span className={`block text-[10.5px] ${expired(d.expiry) ? "font-bold text-brand" : "text-muted"}`}>{expired(d.expiry) ? "Expired" : "Valid till"} {formatDate(d.expiry) || d.expiry}</span>}
      </span>
    </button>
  );
}

/** The expiry date as it was entered, written the way papers print it, to compare with the one on screen. */
function EnteredExpiry({ date }: { date?: string }) {
  if (!date) return <p className="vrf-date" data-level="bad"><Icon name="circle-alert" size={16} /><strong>No expiry date entered</strong></p>;
  const days = daysUntil(date);
  const level = days === null || days <= 0 ? "bad" : days <= 30 ? "soon" : "ok";
  const left = days === null ? "Date not readable" : days < 0 ? "Expired" : days === 0 ? "Ends today" : `${days} day${days === 1 ? "" : "s"} left`;
  return (
    <p className="vrf-date" data-level={level}>
      <span>Entered expiry date</span>
      <strong>{days === null ? date : date.split("-").reverse().join("-")}</strong>
      <b>{left}</b>
      <small>Does it match the document?</small>
    </p>
  );
}

/** Why this document is rejected: one tap on a ready reason. Typing is only for something not listed. */
function RejectReasons({ d, onPick, onCancel }: { d: VerifyDoc; onPick: (why: string) => void; onCancel: () => void }) {
  const [other, setOther] = useState<string | null>(null);
  return (
    <div className="vrf-why" role="group" aria-label={`Reason for rejecting ${d.label}`}>
      <strong>Why reject {d.label}?</strong>
      <div>
        {rejectReasons(d).map((why) => <button key={why} type="button" onClick={() => onPick(why)}>{why}</button>)}
        <button type="button" aria-pressed={other !== null} onClick={() => setOther((o) => (o === null ? "" : null))}>Other reason</button>
        <button type="button" className="vrf-why-cancel" onClick={onCancel}>Cancel</button>
      </div>
      {other !== null && (
        <form onSubmit={(e) => { e.preventDefault(); if (other.trim().length >= 5) onPick(other.trim()); }}>
          <input className="ds-input" autoFocus aria-label="Other reason" placeholder="Type the reason (at least 5 characters)" maxLength={150} value={other} onChange={(e) => setOther(e.target.value)} />
          <Button variant="danger" type="submit" disabled={other.trim().length < 5}>Reject</Button>
        </form>
      )}
    </div>
  );
}

/**
 * Full-size view of one document. Opening it decides nothing: the reviewer presses Approve or Reject, and only
 * after the file has actually loaded here.
 */
function Viewer({ docs, index, marks, reasons, again, record, onIndex, onMark, onClose }: { docs: VerifyDoc[]; index: number; marks: Marks; reasons: Reasons; again: Reasons; record: ViewerRecord; onIndex: (i: number) => void; onMark: OnMark; onClose: () => void }) {
  const d = docs[index];
  // While details are being typed, the keys and buttons that would leave this document are held back.
  const [editing, setEditing] = useState(false);
  const id = markKey(d);
  const mark = marks[id];
  // Held as the document's key, so the reason list closes by itself when another document is shown.
  const [choosing, setChoosing] = useState("");
  const picking = choosing === id;
  const { url, failed } = useDocUrl(d);
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState("");
  const ready = loaded === id && !broken && !failed;
  useEffect(() => setBroken(false), [d.key]);
  const step = useCallback((by: number) => onIndex((index + by + docs.length) % docs.length), [index, docs.length, onIndex]);

  /** Records the decision and moves to the next document still waiting; pressing the same choice again takes it back. */
  const decide = (choice: DocMark, why?: string) => {
    if (mark === choice) return onMark(id, null);
    onMark(id, choice, why);
    setChoosing("");
    const waiting = docs.map((_, i) => (index + 1 + i) % docs.length).find((i) => i !== index && !marks[markKey(docs[i])]);
    if (waiting === undefined) onClose();
    else onIndex(waiting);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing) {
        if (e.key === "Escape") setEditing(false);
      } else if (picking && e.key === "Escape") setChoosing("");
      else if (e.key === "Escape") onClose();
      else if (e.target instanceof HTMLInputElement) return;
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, step, editing, picking]);

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={d.label} className="vrf-viewer fixed inset-0 flex flex-col" style={{ zIndex: 200 }}>
      <div className="vrf-viewer-head flex items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-[14px]">{d.label}</strong>
          <span className="text-[11px]">{d.group} · {index + 1} of {docs.length}</span>
        </div>
        {mark && <b className="vrf-viewer-state" data-mark={mark}>{mark === "ok" ? "✓ Approved" : "✕ Rejected"}</b>}
        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="text-[12px] font-semibold underline">Open in new tab</a>}
        <Button iconOnly icon="x" aria-label="Close document" onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        {failed || broken ? (
          <p className="text-[13px]">This file could not be shown here. {url ? "Use “Open in new tab”." : "Check your permissions and try again."}</p>
        ) : !url ? (
          <p className="text-[13px]">Loading…</p>
        ) : isPdf(d, url) ? (
          <iframe key={d.key} title={d.label} src={url} onLoad={() => setLoaded(id)} className="h-full w-full max-w-4xl rounded bg-white" />
        ) : (
          <img key={d.key} src={url} alt={d.label} onLoad={() => setLoaded(id)} onError={() => setBroken(true)} className="vrf-viewer-image max-h-full max-w-full object-contain" />
        )}
      </div>
      {hasExpiry(d) && <EnteredExpiry date={d.expiry} />}
      <ViewerDetails key={id} {...record} doc={d} editing={editing} onEditing={(on) => { setChoosing(""); setEditing(on); }} />
      {picking && !editing && <RejectReasons key={id} d={d} onPick={(why) => decide("bad", why)} onCancel={() => setChoosing("")} />}
      {!mark && again[id] !== undefined && !picking && <p className="vrf-again-note">↻ Uploaded again{again[id] ? ` · was rejected: ${again[id]}` : " · approve it again"}</p>}
      {mark === "bad" && reasons[id] && <p className="vrf-why-picked"><Icon name="circle-alert" size={14} />Reason: {reasons[id]}</p>}
      <div className="vrf-viewer-foot flex flex-wrap items-center justify-center gap-2 px-4 py-3">
        <button type="button" className="vrf-nav" disabled={editing || docs.length < 2} onClick={() => step(-1)}><Icon name="chevron-left" size={16} />Previous</button>
        <button type="button" className="vrf-decide vrf-decide--bad" aria-pressed={mark === "bad"} aria-expanded={mark === "bad" ? undefined : picking} disabled={editing || !ready} onClick={() => (mark === "bad" ? decide("bad") : setChoosing(picking ? "" : id))}><Icon name="x" size={15} />{mark === "bad" ? "Rejected" : "Reject"}</button>
        <button type="button" className="vrf-decide vrf-decide--ok" aria-pressed={mark === "ok"} disabled={editing || !ready} onClick={() => decide("ok")}><Icon name="circle-check" size={15} />{mark === "ok" ? "Approved" : "Approve"}</button>
        <button type="button" className="vrf-nav" disabled={editing || docs.length < 2} onClick={() => step(1)}>Next<Icon name="chevron-right" size={16} /></button>
      </div>
    </div>,
    document.body,
  );
}

/** Decisions by markKey: the file that was seen. */
export type Marks = Readonly<Record<string, DocMark>>;
/** The reason chosen for each rejected document, by markKey. */
export type Reasons = Readonly<Record<string, string>>;
type OnMark = (key: string, mark: DocMark | null, why?: string) => void;

/** All of a partner's documents, grouped, with a full-screen viewer. */
export default function VerificationDocuments({ docs, marks, reasons, again, record, onMark }: { docs: VerifyDoc[]; marks: Marks; reasons: Reasons; again: Reasons; record: ViewerRecord; onMark: OnMark }) {
  const [open, setOpen] = useState<string | null>(null);
  const viewable = docs.filter(isUploaded);
  const index = viewable.findIndex((d) => d.key === open);
  const groups = Array.from(new Set(docs.map((d) => d.group)));
  const close = useCallback(() => setOpen(null), []);
  const move = useCallback((i: number) => setOpen(viewable[i]?.key ?? null), [viewable]);
  const approved = viewable.filter((d) => marks[markKey(d)] === "ok").length;
  const fresh = viewable.filter((d) => !marks[markKey(d)] && again[markKey(d)] !== undefined);
  // Opens on a re-uploaded file first, then on any file still waiting.
  const first = () => fresh[0] ?? viewable.find((d) => !marks[markKey(d)]) ?? viewable[0];

  return (
    <>
      <div className="flex items-center justify-between gap-3 mt-5 mb-2">
        <h3 className="text-[14px] font-bold text-ink">Documents</h3>
        <div className="flex items-center gap-2">
          <Badge tone={viewable.length && approved === viewable.length ? "green" : "amber"}>{approved} / {viewable.length} approved</Badge>
          <Button size="sm" icon="eye" disabled={!viewable.length} onClick={() => setOpen(first().key)}>View documents</Button>
        </div>
      </div>
      {fresh.length > 0 && (
        <button type="button" className="vrf-again" onClick={() => setOpen(fresh[0].key)}>
          <strong>↻ {fresh.length} re-uploaded: {fresh.map((d) => d.label).join(", ")}</strong>
          <span>{approved ? `${approved} already approved, no need to check again. ` : ""}Tap to check {fresh.length === 1 ? "it" : "them"}.</span>
        </button>
      )}
      {!docs.length && <p className="ds-note">No documents uploaded yet.</p>}
      {groups.map((g) => (
        <section key={g} className="vrf-group mt-3">
          <h4 className="mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-muted">{g}</h4>
          <div className="vrf-tiles">
            {docs.filter((d) => d.group === g).map((d) => (
              <Tile key={d.key} d={d} mark={marks[markKey(d)]} why={reasons[markKey(d)]} again={again[markKey(d)]} onOpen={() => setOpen(d.key)} />
            ))}
          </div>
        </section>
      ))}
      {index >= 0 && <Viewer docs={viewable} index={index} marks={marks} reasons={reasons} again={again} record={record} onIndex={move} onMark={onMark} onClose={close} />}
    </>
  );
}
