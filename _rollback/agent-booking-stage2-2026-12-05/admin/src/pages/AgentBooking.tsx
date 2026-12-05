// Updates → Agent Booking: the On/Off switch, 12-hour invite links, and the agent applications.
import { useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { getDownloadURL, ref } from "firebase/storage";
import { db, storage } from "../services/firebase";
import { describeDataError, subscribeToCollection, subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError, callFunction } from "../services/callables";
import { useCan, useCanDo } from "../components/AccessContext";
import { Notice } from "../components/FormKit";
import InfoTip from "../components/ui/InfoTip";
import { formatName } from "../domain/names";
import { formatDateTime12 } from "../utils/time";
import "../styles/ruleBoard.css";
import "../styles/updates.css";
import "../styles/agentBooking.css";

type AgentStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
type Action = "approve" | "reject" | "suspend" | "reactivate";
interface Stamp { toMillis: () => number }
interface Invite { id: string; note?: string; status?: string; expiresAt?: Stamp; createdAt?: Stamp }
interface Agent {
  id: string; code?: string; name?: string; business?: string; address?: string; phone?: string; upi?: string;
  idKind?: string; idPhoto?: string; selfie?: string; status?: AgentStatus; reason?: string; createdAt?: Stamp;
}

const STATUS: Record<AgentStatus, string> = { PENDING: "Waiting", APPROVED: "Active", REJECTED: "Rejected", SUSPENDED: "Suspended" };
const ORDER: AgentStatus[] = ["PENDING", "APPROVED", "SUSPENDED", "REJECTED"];
const millis = (s?: Stamp) => s?.toMillis?.() ?? 0;
const errorText = (e: unknown) => (e instanceof ActionError ? e.message : describeDataError(e));
const timeLeft = (ms: number) => {
  const minutes = Math.max(0, Math.ceil(ms / 60000));
  return `${Math.floor(minutes / 60)} h ${minutes % 60} m left`;
};

/** Opens one applicant photo in a new tab. The tab is opened first, so the browser does not block it. */
async function openPhoto(path: string, fail: (text: string) => void) {
  const tab = window.open("", "_blank");
  try {
    const url = await getDownloadURL(ref(storage, path));
    if (tab) tab.location.href = url;
    else window.location.assign(url);
  } catch (e) {
    tab?.close();
    fail(describeDataError(e));
  }
}

function AgentRow({ agent, canEdit, onFail }: { agent: Agent; canEdit: boolean; onFail: (text: string) => void }) {
  const [asking, setAsking] = useState<Action | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const status = agent.status ?? "PENDING";
  const decide = async (action: Action) => {
    setBusy(true); onFail("");
    try {
      await callFunction("decideAgent", { agentId: agent.id, action, reason });
      setAsking(null); setReason("");
    } catch (e) {
      onFail(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const photo = (path: string | undefined, label: string) => path
    ? <button type="button" className="ag-link" onClick={() => void openPhoto(path, onFail)}>{label}</button>
    : null;

  return (
    <li className="ag-agent">
      <div className="ag-who">
        <strong>{formatName(agent.name ?? "")}</strong>
        <span>{agent.code ? `${agent.code} · ` : ""}{agent.phone}</span>
      </div>
      <div className="ag-what">
        <span>{agent.business} · {agent.address}</span>
        <span>UPI {agent.upi} · {photo(agent.idPhoto, `${agent.idKind} photo`)} · {photo(agent.selfie, "Selfie")}</span>
        {agent.reason ? <span className="ag-reason">Reason: {agent.reason}</span> : null}
      </div>
      <span className={`ag-status is-${status.toLowerCase()}`}>{STATUS[status]}</span>
      <div className="ag-actions">
        {canEdit && !asking && status === "PENDING" ? <>
          <button type="button" disabled={busy} onClick={() => void decide("approve")}>{busy ? "Working…" : "Approve"}</button>
          <button type="button" className="ag-second" disabled={busy} onClick={() => setAsking("reject")}>Reject</button>
        </> : null}
        {canEdit && !asking && status === "APPROVED" ? <button type="button" className="ag-second" onClick={() => setAsking("suspend")}>Suspend</button> : null}
        {canEdit && !asking && status === "SUSPENDED" ? <button type="button" disabled={busy} onClick={() => void decide("reactivate")}>Reactivate</button> : null}
      </div>
      {asking ? (
        <div className="ag-ask">
          <input value={reason} autoFocus maxLength={200} aria-label="Reason" placeholder="Reason (the agent sees this)" onChange={(e) => setReason(e.target.value)} />
          <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void decide(asking)}>{busy ? "Working…" : asking === "reject" ? "Reject" : "Suspend"}</button>
          <button type="button" className="ag-second" disabled={busy} onClick={() => { setAsking(null); setReason(""); }}>Back</button>
        </div>
      ) : null}
    </li>
  );
}

export default function AgentBooking() {
  const canEdit = useCan("system") && useCanDo("Settings", "edit");
  const [saved, setSaved] = useState<{ agent?: { on?: boolean } } | null | undefined>(undefined);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [error, setError] = useState("");
  const [switching, setSwitching] = useState(false);
  const [creating, setCreating] = useState(false);
  const [note, setNote] = useState("");
  const [fresh, setFresh] = useState<{ id: string; link: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => subscribeToDocument<{ agent?: { on?: boolean } }>("settings/updates", setSaved, setError), []);
  useEffect(() => subscribeToCollection<Invite>("agent_invites", setInvites, setError), []);
  useEffect(() => subscribeToCollection<Agent>("agents", setAgents, setError), []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const on = saved?.agent?.on === true;
  const toggle = async (next: boolean) => {
    setSwitching(true); setError("");
    try {
      await setDoc(doc(db, "settings", "updates"), { agent: { on: next }, updatedAt: serverTimestamp() }, { merge: true });
    } catch (e) {
      setError(describeDataError(e));
    } finally {
      setSwitching(false);
    }
  };
  const generate = async () => {
    setCreating(true); setError(""); setCopied(false);
    try {
      const r = await callFunction<{ note: string }, { token: string; link: string; invitationId: string }>("createAgentInvite", { note: note.trim() });
      setFresh({ id: r.invitationId, link: r.link, token: r.token });
      setNote("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setCreating(false);
    }
  };
  const cancel = async (id: string) => {
    setError("");
    try {
      await callFunction("revokeAgentInvite", { invitationId: id });
      if (fresh?.id === id) setFresh(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setError("Copy did not work. Select the link and copy it.");
    }
  };

  const open = invites.filter((i) => i.status === "Issued" && millis(i.expiresAt) > now).sort((a, b) => millis(b.createdAt) - millis(a.createdAt));
  const listed = [...agents].sort((a, b) => ORDER.indexOf(a.status ?? "PENDING") - ORDER.indexOf(b.status ?? "PENDING") || millis(b.createdAt) - millis(a.createdAt));
  const shared = fresh ? fresh.link || fresh.token : "";

  return (
    <div className="up-page">
      {error ? <Notice tone="error">{error}</Notice> : null}

      <div className="rb-sheet up-sheet">
        <div className="rb-head">
          <h3>Agent Booking</h3>
          <InfoTip title="Agent Booking" what="Agents are a separate account. They sign in with Agent Login in the Vendor app." how="Switched off: no Agent Login, no new links and no new applications. Booking, wallet and security deposit for agents are not built yet." />
        </div>
        <div className="ag-body">
          <div className={`rb-switch ${on ? "is-on" : ""}`}>
            <label>Agent Booking {on ? "is on" : "is off"}
              <input type="checkbox" role="switch" checked={on} disabled={!canEdit || switching || saved === undefined} onChange={(e) => void toggle(e.target.checked)} />
            </label>
          </div>
        </div>
      </div>

      <div className="rb-sheet up-sheet">
        <div className="rb-head">
          <h3>Invite link</h3>
          <InfoTip title="Invite link" what="One link registers one agent and works for 12 hours." how="The agent opens it, signs in with the mobile number and sends the details. Approval can be done later. The link is shown only once, so copy it now; if it is lost, cancel it and make a new one." />
        </div>
        <div className="ag-body">
          {canEdit ? (
            <div className="ag-make">
              <input value={note} maxLength={60} aria-label="Who is this link for" placeholder="Who is it for? (optional)" onChange={(e) => setNote(e.target.value)} />
              <button type="button" disabled={!on || creating} onClick={() => void generate()}>{creating ? "Working…" : "Generate link"}</button>
            </div>
          ) : null}
          {fresh ? (
            <div className="ag-fresh">
              <code>{shared}</code>
              <div>
                <button type="button" onClick={() => void copy(shared)}>{copied ? "Copied" : "Copy"}</button>
                {fresh.link ? <a href={`https://wa.me/?text=${encodeURIComponent(`NESAM Agent registration (valid for 12 hours): ${fresh.link}`)}`} target="_blank" rel="noreferrer">WhatsApp</a> : null}
              </div>
              {!fresh.link ? <span className="ag-reason">The Vendor portal address is not set on the server, so only the code is shown.</span> : null}
            </div>
          ) : null}
          {open.length ? (
            <ul className="ag-list">
              {open.map((i) => (
                <li key={i.id} className="ag-invite">
                  <span>{i.note || "Unnamed link"} · made {formatDateTime12(millis(i.createdAt) || now)}</span>
                  <strong>{timeLeft(millis(i.expiresAt) - now)}</strong>
                  {canEdit ? <button type="button" className="ag-second" onClick={() => void cancel(i.id)}>Cancel link</button> : null}
                </li>
              ))}
            </ul>
          ) : <p className="ag-empty">No link is waiting.</p>}
        </div>
      </div>

      <div className="rb-sheet up-sheet">
        <div className="rb-head"><h3>Applications and agents</h3></div>
        <div className="ag-body">
          {listed.length ? <ul className="ag-list">{listed.map((a) => <AgentRow key={a.id} agent={a} canEdit={canEdit} onFail={setError} />)}</ul> : <p className="ag-empty">No applications yet.</p>}
        </div>
      </div>
    </div>
  );
}
