import { useEffect, useMemo, useRef, useState } from "react";
import { arrayUnion, collection, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { callFunction, ActionError } from "../services/callables";
import { useBookings } from "../hooks/useOfficeData";
import { useAccess, useCan, useCanDo } from "../components/AccessContext";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { accessFromAdminDoc, canAccessPage } from "../config/permissions";
import { fillTemplate, inboxSettingsOf, type InboxSettings } from "../domain/inboxSettings";
import { Toast, useToast } from "../components/Feedback";
import { Button, Icon, PageHeader } from "../components/ui";
import { brandMetaOfTicket, isAiLeadTicket, parseTicketAiLead, telHref, ticketRef, AI_REASON_LABELS, type ParsedAiLead, type SupportBrandMeta } from "../domain/supportLeads";
import { refDateTime } from "../domain/officeStage";
import { displayName } from "../utils/displayFormat";
import { shortCode } from "../utils/recordCode";
import type { Booking } from "../types";
import "../styles/inbox.css";
import { ViewReasonDialog } from "../components/contact/LockedContact";
import { useShownContact } from "../components/contact/viewStore";
import { revealRequestContact } from "../services/customerDirectoryService";
import { maskEmail, maskMobile } from "../utils/maskContact";

/**
 * Operations → Inbox. One place for every customer message the office has to answer.
 * Phase 1 reads the customer requests that already exist (app, website forms, AI chat callbacks = support_tickets).
 * WhatsApp and Email are shown as "not connected yet": they need the Meta / mail accounts before they can switch on.
 * Three looks over the same data: Chat + Trip journey (main), Board, Focus.
 */

type View = "chat" | "board" | "focus";
type Stage = "new" | "progress" | "done";
type Chan = "app" | "website" | "ai";
/** Who wrote: a customer, a driver (NESAM Driver / Fleet Driver) or a partner (vendor). Only account-deletion requests say; the rest are customers. */
type From = "customer" | "driver" | "partner";
type Tab = "todo" | "mine" | "done" | "all";
type Via = "email" | "whatsapp" | "note";
interface ThreadEntry { kind: "reply" | "note" | "event"; via: Via; text: string; byName: string; byUid: string; atMs: number }

interface Conv {
  id: string; ref: string; name: string; phone: string; email: string; brand: SupportBrandMeta;
  chan: Chan; from: From; status: string; stage: Stage; at: number; text: string; category: string; bookingId: string; customerId: string;
  ai: ParsedAiLead | null; thread: ThreadEntry[]; resolution: string; handledBy: string; handledByName: string; resolvedAt: number; assignedTo: string; assignedToName: string;
}

const CHANNELS: ReadonlyArray<{ id: Chan | "all"; label: string }> = [
  { id: "all", label: "All" }, { id: "app", label: "App" }, { id: "website", label: "Website" }, { id: "ai", label: "AI chat" },
];
const CHAN_LABEL: Record<Chan, string> = { app: "APP", website: "WEBSITE", ai: "AI CHAT" };
const FROM_LABEL: Record<From, string> = { customer: "Customer", driver: "Driver", partner: "Partner" };
const TABS: ReadonlyArray<{ id: Tab; label: string }> = [{ id: "todo", label: "To do" }, { id: "mine", label: "Mine" }, { id: "done", label: "Done" }, { id: "all", label: "All" }];
const VIEWS: ReadonlyArray<{ id: View; label: string; icon: "message-square" | "layout-grid" | "sparkles" }> = [
  { id: "chat", label: "Chat", icon: "message-square" }, { id: "board", label: "Board", icon: "layout-grid" }, { id: "focus", label: "Focus", icon: "sparkles" },
];

const s = (v: unknown) => (typeof v === "string" ? v : "");
const ms = (v: unknown) => (v && typeof v === "object" && "seconds" in (v as object) ? (v as { seconds: number }).seconds * 1000 : typeof v === "string" ? Date.parse(v) || 0 : 0);
const who = () => auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff";
const initials = (n: string) => (n.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("") || "?").toUpperCase();

function ago(t: number, now: number): string {
  if (!t) return "";
  const m = Math.max(0, Math.round((now - t) / 60000));
  if (m < 1) return "now";
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.round(m / 60)} hr`;
  return refDateTime(new Date(t)).split(" · ")[0] ?? "";
}

/** "Reply due in 8 min" / "Overdue 12 min" for work that has not been started; null once somebody is on it. */
function slaOf(c: Conv, now: number, sla: InboxSettings["sla"]): { text: string; late: boolean } | null {
  if (!sla.on || c.stage !== "new" || !c.at) return null;
  const left = sla.minutes - Math.round((now - c.at) / 60000);
  return left >= 0 ? { text: `Reply due in ${left} min`, late: false } : { text: `Overdue ${-left} min`, late: true };
}

/** A customer's number and email stay locked; a driver or partner writing in sees theirs as before. */
const lockedPhone = (c: Conv) => (c.from === "customer" ? maskMobile(c.phone) : c.phone);
const lockedEmail = (c: Conv) => (c.from === "customer" ? maskEmail(c.email) : c.email);
const titleOf = (c: Conv) => (c.name ? displayName(c.name) : lockedPhone(c) || lockedEmail(c) || "Visitor");

function chanOf(t: Record<string, unknown>): Chan {
  if (isAiLeadTicket(t)) return "ai";
  return s(t.source).includes("website") ? "website" : "app";
}

function fromOf(t: Record<string, unknown>): From {
  const r = s(t.accountRole);
  return r === "driver" ? "driver" : r === "vendor" ? "partner" : "customer";
}

function toConv(t: Record<string, unknown>): Conv {
  const status = s(t.status) || "Open";
  const ai = isAiLeadTicket(t) ? parseTicketAiLead(t) : null;
  const thread = (Array.isArray(t.inboxThread) ? (t.inboxThread as ThreadEntry[]) : []).filter((e) => e && typeof e.text === "string");
  return {
    id: s(t.id), ref: ticketRef(t), name: s(t.customerName), phone: s(t.customerPhone), email: s(t.customerEmail), brand: brandMetaOfTicket(t),
    chan: chanOf(t), from: fromOf(t), status, stage: status === "Open" ? "new" : status === "In Progress" ? "progress" : "done", at: ms(t.createdAt),
    text: s(t.description) || s(t.message) || ai?.question || "Office assistance requested.", category: s(t.category), bookingId: s(t.bookingId), customerId: s(t.customerId),
    ai, thread, resolution: s(t.resolution), handledBy: s(t.handledBy), handledByName: s(t.handledByName), resolvedAt: ms(t.resolvedAt), assignedTo: s(t.assignedTo), assignedToName: s(t.assignedToName),
  };
}

/** A short two-note chime for a new message (no sound file needed). The browser allows it after the first click on the page. */
function chime() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    [660, 880].forEach((hz, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = hz; o.connect(g); g.connect(ctx.destination);
      const at = ctx.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.2, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
      o.start(at); o.stop(at + 0.18);
    });
    setTimeout(() => void ctx.close(), 700);
  } catch { /* no sound available */ }
}

const waHref = (phone: string, text: string) => {
  const d = phone.replace(/\D/g, "");
  const n = d.length === 10 ? `91${d}` : d;
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : "";
};

/** The five trip steps of a booking, so the office sees where the customer's trip stands while reading the chat. */
type StepState = "done" | "now" | "todo" | "bad";
function journeyOf(b: Booking): { label: string; sub: string; state: StepState }[] {
  const st = b.status;
  if (st === "Cancelled") return [{ label: "Booked", sub: `${b.date} ${b.time}`.trim(), state: "done" }, { label: "Cancelled", sub: "This booking was cancelled", state: "bad" }];
  const assigned = Boolean(b.assignedDriverId) || ["Assigned", "Ongoing", "Trip Started", "Completed"].includes(st);
  const running = ["Ongoing", "Trip Started", "Completed"].includes(st);
  const done = [true, st !== "Pending", assigned, running, st === "Completed"];
  const first = done.indexOf(false);
  const subs = [
    `${b.date} ${b.time}`.trim(),
    st === "Pending" ? "Waiting for the office" : "Approved by the office",
    b.assignedDriverName ? `${b.assignedDriverName}${b.assignedVehicleNumber ? ` · ${b.assignedVehicleNumber}` : ""}` : "No driver yet",
    [b.pickup, b.drop].filter(Boolean).join(" → "),
    b.fare ? `₹ ${b.fare}` : "",
  ];
  return ["Booked", "Approved", "Driver assigned", "Trip running", "Trip end & invoice"].map((label, i) => ({ label, sub: subs[i] ?? "", state: done[i] ? "done" : i === first ? "now" : "todo" }));
}

export default function Inbox({ onOpenBooking, onNavigate }: { onOpenBooking: (id: string) => void; onNavigate: (page: string) => void }) {
  const canOps = useCan("operations");
  const canEdit = useCanDo("Support", "edit");
  const bookings = useBookings(canOps);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [loaded, setLoaded] = useState(false);
  const access = useAccess();
  const [saved, setSaved] = useState<Record<string, unknown> | null | undefined>(undefined);
  const cfg = useMemo(() => inboxSettingsOf(saved), [saved]);
  const [view, setView] = useState<View>("chat");
  const [staff, setStaff] = useState<{ uid: string; name: string }[]>([]);
  const [chan, setChan] = useState<Chan | "all">("all");
  const [tab, setTab] = useState<Tab>("todo");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState<From | "all">("all");
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [bulkNote, setBulkNote] = useState("Resolved by the office.");
  const [sel, setSel] = useState("");
  const [skipped, setSkipped] = useState<string[]>([]);
  const [now, setNow] = useState(Date.now());
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { toast, show } = useToast(5000);
  const me = auth.currentUser?.uid ?? "";

  useEffect(() => onSnapshot(collection(db, "support_tickets"), (snap) => { setRows(snap.docs.map((d) => ({ ...d.data(), id: d.id }))); setLoaded(true); }, () => { setRows([]); setLoaded(true); }), []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  useEffect(() => subscribeToDocument<Record<string, unknown>>("settings/updates", setSaved), []);
  // The office decides which view opens first, and which views exist.
  const started = useRef(false);
  useEffect(() => { if (saved !== undefined && !started.current) { started.current = true; setView(cfg.views.start); } }, [saved, cfg.views.start]);
  useEffect(() => { if ((view === "board" && !cfg.views.board) || (view === "focus" && !cfg.views.focus)) setView("chat"); }, [view, cfg.views]);
  // Staff who can be given a message: active admins who can open the Inbox.
  useEffect(() => onSnapshot(collection(db, "admins"), (snap) => setStaff(
    snap.docs.map((d) => ({ uid: d.id, data: d.data() as Record<string, unknown> }))
      .filter((x) => x.data.status === "active" && canAccessPage(accessFromAdminDoc(x.data), "inbox"))
      .map((x) => ({ uid: x.uid, name: s(x.data.name) || s(x.data.email).split("@")[0] || "Staff" }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  ), () => setStaff([])), []);

  const all = useMemo(() => rows.map(toConv).sort((a, b) => b.at - a.at), [rows]);
  const q = search.trim().toLowerCase();
  const visible = useMemo(() => all.filter((c) => {
    if (chan !== "all" && c.chan !== chan) return false;
    if (from !== "all" && c.from !== from) return false;
    if (q && !`${c.name} ${c.phone} ${c.email} ${c.ref} ${c.text} ${c.bookingId}`.toLowerCase().includes(q)) return false;
    return true;
  }), [all, chan, from, q]);
  const inTab = (c: Conv, t: Tab) => t === "all" || (t === "todo" ? c.stage !== "done" : t === "done" ? c.stage === "done" : (c.assignedTo ? c.assignedTo === me : c.handledBy === me) && c.stage !== "done");
  const list = visible.filter((c) => inTab(c, tab));
  const counts = { new: all.filter((c) => c.stage === "new").length, progress: all.filter((c) => c.stage === "progress").length, late: all.filter((c) => slaOf(c, now, cfg.sla)?.late).length };
  // New-message alerts: only for messages that arrive while this page is open (the first load is not "new").
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!loaded) return;
    if (!seen.current) { seen.current = new Set(all.map((c) => c.id)); return; }
    const fresh = all.filter((c) => !seen.current!.has(c.id));
    fresh.forEach((c) => seen.current!.add(c.id));
    const arrived = fresh.filter((c) => c.stage === "new");
    if (!arrived.length) return;
    if (cfg.alert.sound) chime();
    if (cfg.alert.popup) show(arrived.length === 1 ? `New message · ${titleOf(arrived[0]!)}` : `${arrived.length} new messages`);
  }, [all, loaded, cfg.alert.sound, cfg.alert.popup, show]);
  useEffect(() => {
    if (!cfg.alert.tabCount) return;
    const before = document.title;
    if (counts.new > 0) document.title = `(${counts.new}) ${before}`;
    return () => { document.title = before; };
  }, [cfg.alert.tabCount, counts.new]);
  const chanCount = (id: Chan | "all") => all.filter((c) => c.stage !== "done" && (id === "all" || c.chan === id)).length;

  const current = all.find((c) => c.id === sel) ?? list[0] ?? null;
  const open = (id: string) => { setSel(id); setDraft(""); setErr(null); };
  const pick = (id: string) => { open(id); setView("chat"); };

  const booking = useMemo(() => {
    if (!current?.bookingId) return undefined;
    const code = current.bookingId.toUpperCase();
    return (bookings.rows ?? []).find((b) => b.id === current.bookingId || (b.bookingId ?? "").toUpperCase() === code);
  }, [current, bookings.rows]);

  const act = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true); setErr(null);
    try { await fn(); show(ok); } catch (e) { setErr(e instanceof ActionError ? e.message : "That did not save. Check your access and try again."); } finally { setBusy(false); }
  };
  const log = (c: Conv, via: Via, text: string) =>
    updateDoc(doc(db, "support_tickets", c.id), { inboxThread: arrayUnion({ kind: via === "note" ? "note" : "reply", via, text, byName: who(), byUid: me, atMs: Date.now() } satisfies ThreadEntry), updatedAt: serverTimestamp() });
  const claim = (c: Conv) => (cfg.assign.autoSelf && !c.assignedTo && me ? updateDoc(doc(db, "support_tickets", c.id), { assignedTo: me, assignedToName: who() }) : Promise.resolve());
  const setStatus = async (c: Conv, status: "In Progress" | "Resolved" | "Closed", note: string, notifyCustomer: boolean) => {
    await callFunction("updateSupportRequest", { ticketId: c.id, status, note, notifyCustomer });
    await claim(c).catch(() => undefined);
  };
  const canGive = (c: Conv) => canEdit && cfg.assign.allow && (!c.assignedTo || c.assignedTo === me || cfg.assign.takeOver || access.isSuper);
  const assign = (c: Conv, uid: string) => act(async () => {
    const p = staff.find((x) => x.uid === uid);
    await updateDoc(doc(db, "support_tickets", c.id), {
      assignedTo: p?.uid ?? "", assignedToName: p?.name ?? "", updatedAt: serverTimestamp(),
      inboxThread: arrayUnion({ kind: "event", via: "note", text: p ? `Given to ${p.name}` : "Taken back to the team", byName: who(), byUid: me, atMs: Date.now() } satisfies ThreadEntry),
    });
  }, uid ? "Message given." : "Message is open to the team again.");
  const suggest = (c: Conv): string => {
    const t = cfg.templates.find((x) => x.on);
    return t ? fillTemplate(t.text, { name: c.name, booking: c.bookingId ? shortCode(c.bookingId) : "", brand: c.brand.label }) : "";
  };

  const note = (c: Conv) => act(async () => { await log(c, "note", draft.trim()); setDraft(""); }, "Note saved. The customer cannot see it.");
  const email = (c: Conv, next?: () => void) => act(async () => {
    await setStatus(c, "In Progress", draft.trim(), true); await log(c, "email", draft.trim()); setDraft(""); next?.();
  }, "Email sent to the customer.");
  const whatsapp = (c: Conv, next?: () => void) => {
    const number = numberFor(c);
    if (!number) { setViewing(c); return; }
    return act(async () => {
      const href = waHref(number, draft.trim());
      if (!href) throw new ActionError("This customer has no phone number.");
      window.open(href, "_blank", "noopener");
      if (c.stage === "new") await setStatus(c, "In Progress", "", false);
      await log(c, "whatsapp", draft.trim()); setDraft(""); next?.();
    }, "WhatsApp opened with your message. Press Send there.");
  };
  const call = (c: Conv) => {
    const number = numberFor(c);
    if (!number) { setViewing(c); return; }
    window.location.href = telHref(number);
  };
  const start = (c: Conv) => act(async () => { await setStatus(c, "In Progress", "", false); }, "Marked in progress.");
  const resolve = (c: Conv, next?: () => void) => act(async () => {
    if (draft.trim().length < 3) throw new ActionError("Write the resolution first.");
    await setStatus(c, "Resolved", draft.trim(), Boolean(c.email)); setDraft(""); next?.();
  }, "Resolved.");

  // Bulk: the ones ticked in the list. Customers are never emailed from here; open a message to write to the customer.
  const chosen = list.filter((c) => picked.includes(c.id));
  const stopPicking = () => { setPicking(false); setPicked([]); };
  const bulkGive = (uid: string) => {
    const p = staff.find((x) => x.uid === uid);
    const rows = chosen.filter(canGive);
    if (!rows.length) { setErr("You cannot give these messages."); return; }
    return act(async () => {
      await Promise.all(rows.map((c) => updateDoc(doc(db, "support_tickets", c.id), {
        assignedTo: p?.uid ?? "", assignedToName: p?.name ?? "", updatedAt: serverTimestamp(),
        inboxThread: arrayUnion({ kind: "event", via: "note", text: p ? `Given to ${p.name}` : "Taken back to the team", byName: who(), byUid: me, atMs: Date.now() } satisfies ThreadEntry),
      })));
      setPicked([]);
    }, p ? `${rows.length} given to ${p.name}.` : `${rows.length} open to the team again.`);
  };
  const bulkStart = () => {
    const rows = chosen.filter((c) => c.stage === "new");
    if (!rows.length) { setErr("None of the ticked messages is new."); return; }
    return act(async () => { await Promise.all(rows.map((c) => setStatus(c, "In Progress", "", false))); setPicked([]); }, `${rows.length} marked in progress.`);
  };
  const bulkResolve = () => {
    const rows = chosen.filter((c) => c.stage !== "done");
    if (!rows.length) { setErr("The ticked messages are already closed."); return; }
    if (bulkNote.trim().length < 3) { setErr("Write the resolution note first."); return; }
    return act(async () => { await Promise.all(rows.map((c) => setStatus(c, "Resolved", bulkNote.trim(), false))); setPicked([]); }, `${rows.length} resolved. Customers were not emailed.`);
  };

  // Focus: the oldest unanswered first; skipped ones go to the back of the line.
  const queue = useMemo(() => {
    const open = all.filter((c) => c.stage !== "done" && (chan === "all" || c.chan === chan) && (from === "all" || c.from === from));
    const key = (c: Conv) => (skipped.includes(c.id) ? 1 : 0) * 1e15 + (c.stage === "new" ? 0 : 5e14) + c.at;
    return open.sort((a, b) => key(a) - key(b));
  }, [all, chan, from, skipped]);
  const focus = queue[0] ?? null;
  const nextFocus = () => setDraft("");

  // The customer contact opened with View, for the message being read and the one in focus.
  const [viewing, setViewing] = useState<Conv | null>(null);
  const shownCurrent = useShownContact(`ticket:${current?.id ?? ""}`);
  const shownFocus = useShownContact(`ticket:${focus?.id ?? ""}`);
  const shownOf = (c: Conv) => (c.id === current?.id ? shownCurrent : c.id === focus?.id ? shownFocus : undefined);
  /** The number to dial, or "" while a customer's number is still locked. */
  const numberFor = (c: Conv) => (c.from === "customer" ? shownOf(c)?.phone ?? "" : c.phone);

  const Composer = ({ c, after, big }: { c: Conv; after?: () => void; big?: boolean }) => {
    const done = c.stage === "done";
    const lock = !canEdit ? "You do not have the Support edit right." : undefined;
    return (
      <div className={`ib-reply${big ? " ib-reply--big" : ""}`}>
        {err && <div className="ib-err" role="alert"><Icon name="circle-alert" size={14} />{err}</div>}
        {!done && cfg.templates.some((x) => x.on) && (
          <div className="ib-quick">
            {cfg.templates.filter((x) => x.on).map((x) => <button key={x.id} type="button" onClick={() => setDraft(fillTemplate(x.text, { name: c.name, booking: c.bookingId ? shortCode(c.bookingId) : "", brand: c.brand.label }))}>{x.label}</button>)}
          </div>
        )}
        <textarea className="ib-box" rows={big ? 4 : 2} placeholder={done ? "This request is closed. You can still add an internal note." : "Type your reply or note…"} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <div className="ib-send">
          {!done && c.stage === "new" && <Button size="sm" onClick={() => start(c)} disabled={busy || !canEdit} disabledReason={lock}>Start work</Button>}
          {cfg.buttons.note && <Button size="sm" onClick={() => note(c)} disabled={busy || draft.trim().length < 2 || !canEdit} disabledReason={lock}>Internal note</Button>}
          <span className="ib-gap" />
          {!done && <>
            {cfg.buttons.call && <Button size="sm" icon="phone" onClick={() => call(c)} disabled={!c.phone} disabledReason={!c.phone ? "No phone number" : undefined}>Call</Button>}
            {cfg.buttons.whatsapp && <Button size="sm" onClick={() => whatsapp(c, after)} disabled={busy || draft.trim().length < 2 || !c.phone || !canEdit} disabledReason={lock ?? (!c.phone ? "No phone number" : undefined)} className="ib-wa">WhatsApp</Button>}
            {cfg.buttons.email && <Button size="sm" icon="mail" onClick={() => email(c, after)} disabled={busy || draft.trim().length < 2 || !c.email || !canEdit} disabledReason={lock ?? (!c.email ? "No email address on this request" : undefined)}>Email</Button>}
            <Button size="sm" variant="primary" icon="check" onClick={() => resolve(c, after)} loading={busy} disabled={!canEdit} disabledReason={lock}>{big ? "Resolve & next" : "Resolve"}</Button>
          </>}
        </div>
      </div>
    );
  };

  const Row = ({ c }: { c: Conv }) => {
    const sla = slaOf(c, now, cfg.sla);
    return (
      <button key={c.id} type="button" className="ib-row" aria-current={current?.id === c.id} onClick={() => open(c.id)}>
        <span className={`ib-av ib-av--${c.chan}`}>{initials(c.name || "Visitor")}<em>{c.chan === "ai" ? "AI" : c.chan === "website" ? "W" : "A"}</em></span>
        <span className="ib-rt">
          <span className="ib-rt1"><b>{titleOf(c)}</b><small>{ago(c.at, now)}</small></span>
          <span className="ib-rt2">{c.text}</span>
          <span className="ib-rt3">{sla ? <span className={sla.late ? "ib-late" : "ib-due"}>● {sla.text}</span> : <span className="ib-pill">{c.stage === "progress" ? `In progress${c.assignedToName || c.handledByName ? ` · ${c.assignedToName || c.handledByName}` : ""}` : c.stage === "done" ? c.status : c.category}</span>}</span>
        </span>
      </button>
    );
  };

  const Thread = ({ c }: { c: Conv }) => (
    <div className="ib-msgs">
      <span className="ib-day">{c.at ? refDateTime(new Date(c.at)) : "Request"}</span>
      {c.ai && c.ai.messages.length > 0
        ? c.ai.messages.map((m, i) => <div key={i} className={`ib-m ${m.role === "user" ? "" : "ib-m--bot"}`}>{m.content}<small>{m.role === "user" ? "Customer" : "AI assistant"}</small></div>)
        : <div className="ib-m">{c.text}<small>{CHAN_LABEL[c.chan].toLowerCase()} · {c.category || "Request"}</small></div>}
      {c.ai?.reason && <div className="ib-sys">{AI_REASON_LABELS[c.ai.reason] || c.ai.reason}</div>}
      {c.bookingId && <div className="ib-sys">Booking <b>{shortCode(c.bookingId)}</b>{booking ? ` · ${booking.pickup} → ${booking.drop}` : ""}</div>}
      {c.thread.sort((a, b) => a.atMs - b.atMs).map((e, i) => e.kind === "event" ? <div key={i} className="ib-sys">{e.text} · {e.byName}</div> : (
        <div key={i} className={e.kind === "note" ? "ib-m ib-m--note" : "ib-m ib-m--me"}>{e.text}<small>{e.kind === "note" ? "Internal note · not visible to the customer" : `Sent by ${e.via === "email" ? "email" : "WhatsApp"}`} · {e.byName} · {ago(e.atMs, now)}</small></div>
      ))}
      {c.stage === "progress" && <div className="ib-sys">In progress{c.handledByName ? ` · ${c.handledByName}` : ""}</div>}
      {c.stage === "done" && <div className="ib-m ib-m--me">{c.resolution || "Closed without a note."}<small>{c.status}{c.handledByName ? ` · ${c.handledByName}` : ""}{c.resolvedAt ? ` · ${refDateTime(new Date(c.resolvedAt))}` : ""}</small></div>}
    </div>
  );

  const Journey = ({ c }: { c: Conv }) => {
    const steps = booking ? journeyOf(booking) : [];
    const here = steps.findIndex((x) => x.state === "now");
    const mark = c.stage === "done" ? -1 : here >= 0 ? here : steps.length - 1;
    const earlier = all.filter((o) => o.id !== c.id && ((c.customerId && o.customerId === c.customerId) || (c.phone && o.phone === c.phone))).slice(0, 4);
    const mine = booking ? (bookings.rows ?? []).filter((b) => c.customerId && b.customerId === c.customerId).length : 0;
    return (
      <aside className="ib-info">
        <h3>Customer</h3>
        <div className="ib-kv"><span>Name</span><b>{c.name ? displayName(c.name) : "—"}</b></div>
        {c.from !== "customer" && <div className="ib-kv"><span>Type</span><b>{FROM_LABEL[c.from]}</b></div>}
        <div className="ib-kv"><span>Phone</span><b>{shownOf(c)?.phone || lockedPhone(c) || "—"}</b></div>
        <div className="ib-kv"><span>Email</span><b>{shownOf(c)?.email || lockedEmail(c) || "—"}</b></div>
        {c.from === "customer" && (c.phone || c.email) && !shownOf(c) && <Button size="sm" icon="eye" onClick={() => setViewing(c)}>View number &amp; email</Button>}
        <div className="ib-kv"><span>Website</span><b>{c.brand.label}</b></div>
        {mine > 0 && <div className="ib-kv"><span>Bookings</span><b>{mine}</b></div>}
        {booking ? (
          <>
            <h3>Trip journey · {shortCode(c.bookingId)}</h3>
            <div className="ib-steps">
              {steps.map((st, i) => (
                <div key={st.label} className={`ib-step ib-step--${st.state}`}>
                  <i>{st.state === "done" ? "✓" : st.state === "bad" ? "×" : st.state === "now" ? "●" : ""}</i>
                  <div><b>{st.label}</b><small>{st.sub}</small>{i === mark && <span className="ib-here">Customer wrote here</span>}</div>
                </div>
              ))}
            </div>
            <div className="ib-acts">
              <Button size="sm" onClick={() => onOpenBooking(booking.id)}>Open booking</Button>
              <Button size="sm" onClick={() => onNavigate("trip-tracking")}>Live tracking</Button>
            </div>
          </>
        ) : (
          <>
            <h3>Trip journey</h3>
            <p className="ib-none">{c.bookingId ? `Booking ${shortCode(c.bookingId)} was not found.` : "No booking is linked to this message."}</p>
          </>
        )}
        {earlier.length > 0 && (
          <>
            <h3>Earlier requests</h3>
            {earlier.map((o) => <button key={o.id} type="button" className="ib-earlier" onClick={() => open(o.id)}><b>{o.ref}</b><small>{o.status} · {o.text.slice(0, 38)}</small></button>)}
          </>
        )}
      </aside>
    );
  };

  const SOON: ReadonlyArray<[string, string]> = [
    ["WhatsApp", "Needs the WhatsApp Business account."], ["Email", "Needs the support mailbox."],
    ["Facebook", "Needs the Facebook Page."], ["Instagram", "Needs the Instagram account."], ["Google reviews", "Needs the Google Business Profile."],
  ];
  const Soon = () => <>
    {SOON.map(([label, why]) => <button key={label} type="button" className="ib-chip ib-chip--soon" title={`${why} Not connected yet. Open Connections.`} onClick={() => onNavigate("connections")}>{label} · soon</button>)}
  </>;

  const stages: { id: Stage; label: string; items: Conv[] }[] = [
    { id: "new", label: "New", items: visible.filter((c) => c.stage === "new") },
    { id: "progress", label: "In progress", items: visible.filter((c) => c.stage === "progress") },
    { id: "done", label: "Done", items: visible.filter((c) => c.stage === "done" && (!c.resolvedAt || now - c.resolvedAt <= cfg.focus.doneDays * 86400000)).sort((a, b) => b.resolvedAt - a.resolvedAt).slice(0, 40) },
  ];

  return (
    <div className="ds-page-body ib">
      <Toast toast={toast} />
      {viewing && <ViewReasonDialog id={`ticket:${viewing.id}`} who={titleOf(viewing)} onClose={() => setViewing(null)} reveal={(category, note) => revealRequestContact("ticket", viewing.id, category, note)} />}
      <PageHeader title="Inbox" />
      <section className="ib-sheet" aria-label="Inbox">
        <div className="ib-head">
          <span className="ib-tag">INBOX</span>
          <span className="ib-rule" aria-hidden="true" />
          <div className="ib-live" aria-label="Right now">
            <span><b>{counts.new}</b> new</span>
            <span><b>{counts.progress}</b> in progress</span>
            <span className={counts.late ? "ib-live--late" : ""}><b>{counts.late}</b> overdue</span>
          </div>
          <div className="ib-views" role="group" aria-label="View">
            {VIEWS.filter((v) => v.id === "chat" || (v.id === "board" ? cfg.views.board : cfg.views.focus)).map((v) => <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => setView(v.id)}><Icon name={v.icon} size={14} />{v.label}</button>)}
          </div>
        </div>
        <div className="ib-top">
          <div className="ib-chans" role="group" aria-label="Channel">
            {CHANNELS.map((c) => <button key={c.id} type="button" className="ib-chip" aria-pressed={chan === c.id} onClick={() => setChan(c.id)}>{c.label}<em>{chanCount(c.id)}</em></button>)}
            {Soon()}
          </div>
          <select className="ib-from" value={from} onChange={(e) => setFrom(e.target.value as From | "all")} aria-label="Who wrote">
            <option value="all">Everyone</option><option value="customer">Customers</option><option value="driver">Drivers</option><option value="partner">Partners</option>
          </select>
          <input className="ib-search" placeholder="Search name, phone, booking ID…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
        </div>

        {view === "chat" && (
          <div className="ib-chat">
            <div className="ib-list">
              <div className="ib-tabs" role="group" aria-label="Status">
                {TABS.map((t) => <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.label}<b>{visible.filter((c) => inTab(c, t.id)).length}</b></button>)}
                {canEdit && <button type="button" className="ib-selbtn" aria-pressed={picking} onClick={() => (picking ? stopPicking() : setPicking(true))}>{picking ? "Cancel" : "Select"}</button>}
              </div>
              {picking && (
                <div className="ib-bulk">
                  <label className="ib-all"><input type="checkbox" checked={list.length > 0 && chosen.length === list.length} onChange={(e) => setPicked(e.target.checked ? list.map((c) => c.id) : [])} />All {list.length}</label>
                  <b>{chosen.length} selected</b>
                  <div className="ib-bulkrow">
                    {cfg.assign.allow && (
                      <select value="" disabled={busy || !chosen.length} onChange={(e) => { void bulkGive(e.target.value === "__team" ? "" : e.target.value); }} aria-label="Give the selected messages to">
                        <option value="">Give to…</option>
                        <option value="__team">Whole team</option>
                        {staff.map((p) => <option key={p.uid} value={p.uid}>{p.uid === me ? `${p.name} (me)` : p.name}</option>)}
                      </select>
                    )}
                    <Button size="sm" onClick={() => void bulkStart()} disabled={busy || !chosen.length}>In progress</Button>
                  </div>
                  <div className="ib-bulkrow">
                    <input value={bulkNote} maxLength={300} onChange={(e) => setBulkNote(e.target.value)} aria-label="Resolution note for the selected messages" />
                    <Button size="sm" variant="primary" icon="check" onClick={() => void bulkResolve()} loading={busy} disabled={!chosen.length}>Resolve</Button>
                  </div>
                  <small>Customers are not emailed from here.</small>
                  {err && <div className="ib-err" role="alert"><Icon name="circle-alert" size={14} />{err}</div>}
                </div>
              )}
              {list.length ? list.map((c) => (
                <div key={c.id} className={`ib-rowwrap${picking ? " is-pick" : ""}`}>
                  {picking && <input type="checkbox" className="ib-tick" checked={picked.includes(c.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, c.id] : p.filter((x) => x !== c.id)))} aria-label={`Select ${titleOf(c)}`} />}
                  {Row({ c })}
                </div>
              )) : <p className="ib-empty"><Icon name="inbox" size={20} />Nothing here</p>}
            </div>
            {current ? (
              <>
                <div className="ib-conv">
                  <div className="ib-chd">
                    <span className={`ib-av ib-av--${current.chan}`}>{initials(current.name || "Visitor")}</span>
                    <div><b>{titleOf(current)}</b><small>{FROM_LABEL[current.from]} · {CHAN_LABEL[current.chan].toLowerCase()} · {current.brand.label} · {current.ref}</small></div>
                    <span className="ib-gap" />
                    {cfg.assign.allow && (
                      <label className="ib-assign"><span>Given to</span>
                        <select value={current.assignedTo} disabled={busy || !canGive(current)} onChange={(e) => void assign(current, e.target.value)} aria-label="Give this message to">
                          <option value="">Whole team</option>
                          {staff.map((p) => <option key={p.uid} value={p.uid}>{p.uid === me ? `${p.name} (me)` : p.name}</option>)}
                          {current.assignedTo && !staff.some((p) => p.uid === current.assignedTo) && <option value={current.assignedTo}>{current.assignedToName || "Staff"}</option>}
                        </select>
                      </label>
                    )}
                    <span className={`ib-state ib-state--${current.stage}`}>{current.status}</span>
                  </div>
                  {Thread({ c: current })}
                  {Composer({ c: current })}
                </div>
                {Journey({ c: current })}
              </>
            ) : <div className="ib-blank"><Icon name="inbox" size={28} />Pick a message on the left</div>}
          </div>
        )}

        {view === "board" && (
          <div className="ib-board">
            {stages.map((l) => (
              <div key={l.id} className="ib-lane">
                <h4>{l.label}<span>{l.items.length}</span></h4>
                {l.items.map((c) => {
                  const sla = slaOf(c, now, cfg.sla);
                  return (
                    <button key={c.id} type="button" className={`ib-tk ib-tk--${c.chan}${l.id === "done" ? " ib-tk--done" : ""}`} onClick={() => pick(c.id)}>
                      <span className="ib-stub">{CHAN_LABEL[c.chan]}</span>
                      <span className="ib-tkin">
                        <b>{titleOf(c)}</b>
                        <span>{c.text}</span>
                        <span className="ib-tkft">{sla ? <span className={sla.late ? "ib-late" : "ib-due"}>● {sla.text}</span> : <span className="ib-pill">{c.category || c.status}</span>}<small>{c.assignedToName || c.handledByName || ago(c.at, now)}</small></span>
                      </span>
                    </button>
                  );
                })}
                {!l.items.length && <p className="ib-empty">Empty</p>}
              </div>
            ))}
          </div>
        )}

        {view === "focus" && (
          <div className="ib-focus">
            {focus ? (
              <>
                <div className="ib-stack"><div className="ib-big">
                  <div className="ib-fhd">
                    <span className="ib-fav">{initials(focus.name || "Visitor")}</span>
                    <div><h2>{titleOf(focus)}</h2><small>{CHAN_LABEL[focus.chan].toLowerCase()} · {shownOf(focus)?.phone || lockedPhone(focus) || lockedEmail(focus) || "no contact"} · {focus.ref}{focus.bookingId ? ` · ${shortCode(focus.bookingId)}` : ""}</small></div>
                    {(() => { const sla = slaOf(focus, now, cfg.sla); return sla ? <span className="ib-sla">{sla.text}</span> : <span className="ib-sla">{focus.status}</span>; })()}
                  </div>
                  <div className="ib-fbd">
                    <small>Customer wrote · {focus.at ? refDateTime(new Date(focus.at)) : ""}</small>
                    <p className="ib-ask">“{focus.text}”</p>
                    {focus.ai && focus.ai.reply && <small>AI replied: {focus.ai.reply}</small>}
                    {focus.thread.map((e, i) => <div key={i} className={e.kind === "note" ? "ib-m ib-m--note" : "ib-m ib-m--me"}>{e.text}<small>{e.byName} · {ago(e.atMs, now)}</small></div>)}
                    {cfg.focus.suggest && suggest(focus) && <div className="ib-sug"><b>Suggested reply</b>{suggest(focus)}<Button size="sm" onClick={() => setDraft(suggest(focus))}>Use this</Button></div>}
                  </div>
                  <div className="ib-ffoot">
                    <Button size="sm" onClick={() => { setSkipped((p) => [...p, focus.id]); nextFocus(); }}>Skip →</Button>
                    <Button size="sm" onClick={() => pick(focus.id)}>Open in Chat</Button>
                  </div>
                  {Composer({ c: focus, after: nextFocus, big: true })}
                </div></div>
                <div className="ib-side">
                  <div className="ib-box2"><h3>Right now</h3><div className="ib-stats"><div><b>{counts.new}</b><small>New</small></div><div><b>{counts.progress}</b><small>In progress</small></div><div className={counts.late ? "ib-statlate" : ""}><b>{counts.late}</b><small>Overdue</small></div></div></div>
                  <div className="ib-box2"><h3>Next in line</h3>
                    {queue.slice(1, 5).map((c, i) => <div key={c.id} className="ib-q"><span className="ib-n">{i + 1}</span><div><b>{titleOf(c)}</b><small>{c.text.slice(0, 44)}</small></div></div>)}
                    {queue.length < 2 && <p className="ib-none">Nobody else is waiting.</p>}
                  </div>
                </div>
              </>
            ) : <div className="ib-blank"><Icon name="circle-check" size={30} />All caught up. No open messages.</div>}
          </div>
        )}
      </section>
    </div>
  );
}
