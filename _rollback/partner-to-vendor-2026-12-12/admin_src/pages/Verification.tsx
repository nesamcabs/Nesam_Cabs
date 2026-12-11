import FuelText from "../components/FuelText";
import { useEffect, useMemo, useState } from "react";
import { doc, updateDoc } from "firebase/firestore";
import type { Driver, Vehicle, Vendor } from "../types";
import { useOfficeData } from "../hooks/useOfficeData";
import { approvalOf, decideApproval, rejectDriverDocuments, type DocVerdict, type PartnerKind, type Raw, type Reupload } from "../domain/partners";
import { docName, isUploaded, markKey, partnerDocuments, readiness, reviewMemory, slotOf, type DocMark } from "../domain/verificationDocs";
import VerificationDocuments from "../components/partners/VerificationDocuments";
import EditReviewDetails from "../components/partners/EditReviewDetails";
import { db } from "../services/firebase";
import { formatName } from "../domain/names";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { getVendorKyc } from "../services/vendorReviewService";
import { Modal, Toast, useToast } from "../components/Feedback";
import { Badge, Button, EmptyState, Icon, InfoTip, PageHeader, toneForStatus, type IconName } from "../components/ui";
import { PEOPLE_FLEET_HELP } from "../domain/helpContent";
import { formatDate } from "../utils/time";
import { daysUntil } from "../services/vehicleService";
import "../styles/verificationReview.css";
import { displayLabel, displayName } from "../utils/displayFormat";

/** "2026-12-24" inside a line reads as "24 Dec 2026". */
const niceDates = (text: string) => text.replace(/\d{4}-\d{2}-\d{2}/g, (d) => formatDate(d) || d);

export interface Item {
  kind: PartnerKind;
  id: string;
  name: string;
  code: string;
  status: string;
  invitedBy: string;
  expiring: string[];
  raw: Raw;
}

type Filter = "all" | "driver" | "vendor" | "vehicle";
const FILTERS: [Filter, string][] = [["all", "All"], ["driver", "Drivers"], ["vendor", "Nesam Partners"], ["vehicle", "Vehicles"]];
const KIND_LABEL: Record<PartnerKind, string> = { driver: "Nesam Driver", "vendor-driver": "Fleet Driver", vendor: "Nesam Partner", vehicle: "Vehicle" };
const matches = (f: Filter, k: PartnerKind) => f === "all" || k === f || (f === "driver" && k === "vendor-driver");

const soon = (d?: string) => !!d && Date.parse(d) < Date.now() + 30 * 86400000;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Account approvals and document renewals waiting for the office. */
export default function Verification({ onBack }: { onBack?: () => void }) {
  const data = useOfficeData();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const { toast, show } = useToast(6000);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const vName = (id?: string) => (id ? data.vendorById.get(id)?.companyName || data.vendorById.get(id)?.name || "Nesam Partner" : "Self registration");
    for (const d of data.drivers as unknown as (Driver & Raw)[]) {
      const kind: PartnerKind = d.vendorId ? "vendor-driver" : "driver";
      const a = approvalOf(kind, d);
      const expiring = soon(d.licenseExpiry) ? [`Driving licence ${d.licenseExpiry}`] : [];
      if (a === "Approved" && d.docStatus !== "Pending" && !expiring.length) continue;
      const status = a !== "Approved" ? a : d.docStatus === "Pending" ? "Documents updated" : "Renewal";
      out.push({ kind, id: d.id, name: d.name || "Name not recorded", code: [d.licenseNumber, d.phone].filter(Boolean).join(" · ") || d.id.slice(0, 12), status, invitedBy: vName(d.vendorId), expiring, raw: d });
    }
    for (const v of data.vehicles as unknown as (Vehicle & Raw)[]) {
      const a = approvalOf("vehicle", v);
      const expiring = [["Insurance", v.insuranceExpiry], ["Fitness", v.fitnessExpiry], ["Permit", v.permitExpiry]].filter(([, x]) => soon(x)).map(([k, x]) => `${k} ${x}`);
      if (a === "Approved" && !expiring.length) continue;
      out.push({ kind: "vehicle", id: v.id, name: v.vehicleNumber || str(v.number) || "Vehicle", code: [v.make, v.model].filter(Boolean).join(" · ") || v.category || "", status: a === "Approved" ? "Renewal" : a, invitedBy: vName(v.vendorId), expiring, raw: v });
    }
    for (const v of data.vendors as unknown as (Vendor & Raw)[]) {
      const a = approvalOf("vendor", v);
      if (a === "Approved") continue;
      const business = str(bag(v.business).businessName);
      out.push({ kind: "vendor", id: v.id, name: business || v.companyName || v.name || "Nesam Partner", code: [`NSM-VN-${v.id.slice(0, 6).toUpperCase()}`, v.phone].filter(Boolean).join(" · "), status: a, invitedBy: "Self registration", expiring: [], raw: v });
    }
    // New applications first; renewals of working accounts after them.
    return out.sort((x, y) => Number(x.status === "Renewal") - Number(y.status === "Renewal") || x.name.localeCompare(y.name));
  }, [data.drivers, data.vehicles, data.vendors, data.vendorById]);

  const rows = items.filter((it) => matches(filter, it.kind));
  // Bound to live data, so a re-upload by the partner appears while the review is open.
  const open = items.find((it) => `${it.kind}-${it.id}` === openKey) ?? null;

  return (
    <div className="ds-page-body">
      <Toast toast={toast} />
      <PageHeader title="Verification" />
      <section className="vq">
        {onBack && <Button size="sm" icon="arrow-left" className="vq-back" onClick={onBack}>Back</Button>}
        <div className="vq-sheet">
          <header className="vq-top">
            <h2>Account approvals<InfoTip {...PEOPLE_FLEET_HELP.approvals} /></h2>
            <div className="vq-filters" role="group" aria-label="Filter by type">
              {FILTERS.map(([id, label]) => (
                <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                  {label}<b>{items.filter((it) => matches(id, it.kind)).length}</b>
                </button>
              ))}
            </div>
          </header>
          {rows.length === 0 ? <div className="vq-none"><EmptyState title="Nothing waiting for verification" hint="New applications and document renewals appear here." /></div> : (
            <>
              <div className="vq-cols" aria-hidden="true"><span>Applicant</span><span>Papers running out</span><span>Documents</span><span>Status</span><span>Action</span></div>
              <ul className="vq-list">
                {rows.map((it) => <QueueRow key={`${it.kind}-${it.id}`} it={it} onReview={() => setOpenKey(`${it.kind}-${it.id}`)} />)}
              </ul>
            </>
          )}
        </div>
      </section>
      {open && <ReviewApplication key={`${open.kind}-${open.id}`} it={open} onEdited={(t) => show(t)} onClose={() => setOpenKey(null)} onDone={(t) => { setOpenKey(null); show(t); }} />}
    </div>
  );
}

const KIND_ICON: Record<PartnerKind, IconName> = { driver: "user-round", "vendor-driver": "user-round", vendor: "building-2", vehicle: "car-front" };

/** "Insurance 2026-12-04" → a small tag: which paper, how many days are left, and the date. */
function ExpiryTag({ text }: { text: string }) {
  const found = /^(.*) (\d{4}-\d{2}-\d{2})$/.exec(text);
  const days = found ? daysUntil(found[2]) : null;
  if (!found || days === null) return <li className="vq-paper" data-level="soon"><strong>{niceDates(text)}</strong></li>;
  const level = days <= 7 ? "urgent" : "soon";
  return (
    <li className="vq-paper" data-level={level} data-slot={found[1] === "Fitness" ? 2 : found[1] === "Permit" ? 3 : 1}>
      <strong>{found[1]}</strong>
      <span>{days < 0 ? "Expired" : days === 0 ? "Ends today" : days === 1 ? "1 day left" : `${days} days left`}</span>
      <small>{formatDate(found[2])}</small>
    </li>
  );
}

/** One application or renewal waiting for the office. */
function QueueRow({ it, onReview }: { it: Item; onReview: () => void }) {
  const docs = partnerDocuments(it.kind, it.raw);
  const count = docs.filter(isUploaded).length;
  const again = Object.keys(reviewMemory(it.raw.approvalHistory, docs).again).length;
  return (
    <li className="vq-row">
      <div className="vq-id">
        <span className="vq-icon" aria-hidden="true"><Icon name={KIND_ICON[it.kind]} size={18} /></span>
        <div className="vq-who">
          <strong>{displayName(it.name)}</strong>
          <small>{[KIND_LABEL[it.kind], it.kind === "vehicle" ? it.code.split(" · ").map(displayLabel).join(" · ") : it.code].filter(Boolean).join(" · ")}</small>
          {again > 0 && <p className="vq-again"><Icon name="refresh-cw" size={12} />{again} re-uploaded · check only {again === 1 ? "this" : "these"}</p>}
        </div>
      </div>
      {it.status === "Rejected"
        ? <p className="vq-clear"><Icon name="circle-x" size={15} />Application rejected</p>
        : it.expiring.length > 0
          ? <ul className="vq-papers" aria-label="Papers running out">{it.expiring.map((x) => <ExpiryTag key={x} text={x} />)}</ul>
          : count === 0
            ? <p className="vq-clear"><Icon name="file-text" size={15} />Documents not uploaded yet</p>
            : <p className="vq-clear"><Icon name="shield-check" size={15} />No paper expiring in 30 days</p>}
      <span className={count ? "vq-count" : "vq-count vq-count--none"}><Icon name="file-text" size={14} />{count ? `${count} document${count === 1 ? "" : "s"}` : "No documents"}</span>
      <span className="vq-status"><Badge tone={toneForStatus(it.status === "Renewal" ? "expiring" : it.status === "Documents updated" || it.status === "Unapproved" || it.status === "Changes requested" ? "pending" : it.status)}>{it.status}</Badge></span>
      <Button size="sm" icon="eye" className="vq-open" onClick={onReview}>Review</Button>
    </li>
  );
}

type Action = "approve" | "changes" | "reject";

type Choices = Record<string, { mark: DocMark | null; why: string }>;
function readChoices(key: string): Choices {
  try {
    return (JSON.parse(sessionStorage.getItem(key) ?? "null") as Choices | null) ?? {};
  } catch {
    return {};
  }
}
function writeChoices(key: string, choices: Choices) {
  try {
    if (Object.keys(choices).length) sessionStorage.setItem(key, JSON.stringify(choices));
    else sessionStorage.removeItem(key);
  } catch {
    // Storage off: the choices last while the popup is open.
  }
}

export function ReviewApplication({ it, onClose, onDone, onEdited }: { it: Item; onClose: () => void; onDone: (t: string) => void; onEdited: (t: string) => void }) {
  const driver = it.kind === "driver" || it.kind === "vendor-driver";
  const vendor = it.kind === "vendor";
  const [busy, setBusy] = useState<Action | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // What the reviewer pressed in this review. Kept for the browser tab, so closing the popup half way loses nothing.
  const draftKey = `nesam.verify.${it.kind}.${it.id}`;
  const [choices, setChoices] = useState<Choices>(() => readChoices(draftKey));
  useEffect(() => writeChoices(draftKey, choices), [draftKey, choices]);
  const mark = (key: string, choice: DocMark | null, why?: string) => {
    setChoices((c) => ({ ...c, [key]: { mark: choice, why: why ?? "" } }));
    setError(null);
  };
  const [name, setName] = useState(str(it.raw.name));
  // Aadhaar / PAN (drivers) and the full owner ID number (vendors) are kept in restricted records.
  const [privateData, setPrivateData] = useState<Record<string, unknown>>({});
  const [privateError, setPrivateError] = useState(false);
  const [vendorId, setVendorId] = useState("");
  const [vendorPan, setVendorPan] = useState("");

  useEffect(() => {
    if (!driver) return;
    return subscribeToDocument<Record<string, unknown>>(`driver_private/${it.id}`, (d) => setPrivateData(d ?? {}), () => setPrivateError(true));
  }, [driver, it.id]);
  useEffect(() => {
    if (!vendor) return;
    let alive = true;
    getVendorKyc(it.id).then((k) => { if (alive) { setVendorId(k?.identityNumber ?? ""); setVendorPan(k?.panNumber ?? ""); } }, () => alive && setPrivateError(true));
    return () => { alive = false; };
  }, [vendor, it.id]);

  const raw = it.raw;
  const docs = partnerDocuments(it.kind, raw, privateData);
  // The reviewer's decision on each file: earlier ones that still stand, then what is pressed now. Opening decides nothing.
  const memory = reviewMemory(raw.approvalHistory, docs);
  const marks: Record<string, DocMark> = { ...memory.marks };
  const reasons: Record<string, string> = { ...memory.reasons };
  for (const [key, c] of Object.entries(choices)) {
    delete marks[key];
    delete reasons[key];
    if (c.mark) marks[key] = c.mark;
    if (c.mark === "bad") reasons[key] = c.why;
  }
  const business = bag(raw.business);
  const bank = bag(raw.payoutSummary);
  // Bank details are added by the partner after approval, so they do not hold it back.
  const vendorDocsRecord = bag(raw.documents);
  const approval = approvalOf(it.kind, raw);
  const approved = approval === "Approved";
  const needsName = driver && !str(raw.name);

  const missingDetails = vendor && !str(business.businessName) ? ["business details"] : [];
  const keysMarked = (choice: DocMark) => new Set(docs.filter((d) => marks[markKey(d)] === choice).map((d) => d.key));
  const wrong = keysMarked("bad");
  const ready = readiness(docs, keysMarked("ok"), missingDetails, wrong);
  const blocker = ready.blocker || (needsName && name.trim().length < 3 ? "Enter the driver’s name as printed on the licence." : "");
  // Rejecting also means the reviewer looked: every uploaded document must have a decision.
  const undecided = ready.uploaded - ready.checked - wrong.size;

  // The reasons picked on the rejected documents make the partner's message; the note only adds to it.
  const badDocs = docs.filter((d) => marks[markKey(d)] === "bad");
  const rejected = badDocs.map((d) => `${docName(d)}: ${reasons[markKey(d)]}`);
  const reupload: Reupload = {
    docs: badDocs.map(docName),
    sections: vendor ? Array.from(new Set(badDocs.map((d) => (d.group === "Owner & business" ? "documents" as const : "fleet" as const)))) : undefined,
  };

  const verdicts: DocVerdict[] = docs.filter((d) => marks[markKey(d)]).map((d) => ({
    url: d.url || d.path || "", ok: marks[markKey(d)] === "ok", why: reasons[markKey(d)] ?? "", expiry: d.expiry ?? "", slot: slotOf(d),
  }));

  const decide = async (action: Action) => {
    // One line per document: the partner apps show them as a list.
    const lines = action === "approve" ? [] : rejected;
    const extra = note.trim();
    const reason = [...lines, extra && lines.length ? `Office note: ${extra}` : extra].filter(Boolean).join("\n");
    if (action !== "approve" && reason.length < 5) return setError("Reject a document and choose its reason, or write a note (at least 5 characters).");
    setError(null);
    setBusy(action);
    try {
      // Approving an owner-driver also adds their registered vehicle: the office is told what happened to it.
      let vehicleNote: string | null = null;
      if (action === "approve") {
        if (needsName) await updateDoc(doc(db, "drivers", it.id), { name: formatName(name) });
        vehicleNote = await decideApproval(it.kind, needsName ? { ...raw, name: formatName(name) } : raw, "Approved", reason, undefined, verdicts);
      } else if (driver && approved) {
        await rejectDriverDocuments(it.kind as "driver" | "vendor-driver", raw, reason, reupload, verdicts);
      } else {
        await decideApproval(it.kind, raw, action === "reject" ? "Rejected" : "Changes requested", reason, reupload, verdicts);
      }
      // Saved on the record now.
      writeChoices(draftKey, {});
      onDone(`${needsName ? name.trim() || it.name : it.name}: ${action === "approve" ? "approved" : action === "reject" ? "rejected" : "changes requested"}.${vehicleNote ? ` ${vehicleNote}` : ""}`);
    } catch {
      setError("The decision was not recorded. Check your permissions and try again.");
      setBusy(null);
    }
  };

  const idProof = bag(vendorDocsRecord.identityProof);
  const businessProof = bag(vendorDocsRecord.businessRegistration);
  const identity = { ...bag(raw.identity), ...bag(privateData.identity) };
  const vehicleInfo = bag(raw.vehicleInfo);
  const facts: [string, string][] = driver
    ? [
        ["Mobile", str(raw.phone)],
        ["Invited by", it.invitedBy],
        ["Licence no.", str(raw.licenseNumber) || str(bag(raw.licenseInfo).number)],
        ["Licence valid till", str(raw.licenseExpiry) || str(bag(raw.licenseInfo).expiryDate)],
        ["Vehicle", str(vehicleInfo.vehicleNumber) || str(raw.assignedVehicleNumber)],
        // An owner driver's own cab, as they typed it on the application.
        ...(str(vehicleInfo.vehicleNumber) ? [["Cab", [str(vehicleInfo.make), str(vehicleInfo.model)].filter(Boolean).join(" ")], ["Fuel type", str(vehicleInfo.fuelType)], ["Seats", String(Number(vehicleInfo.capacity) || "")]] as [string, string][] : []),
        ["Aadhaar no.", str(identity.aadhaarNumber)],
        ["PAN no.", str(identity.panNumber)],
      ]
    : vendor
      ? [
          ["Owner", str(business.vendorName) || str(raw.contactPerson)],
          ["Mobile", str(raw.phone)],
          ["Operating city", str(business.operatingCity)],
          [`Owner ID${str(idProof.type) ? ` (${str(idProof.type)})` : ""}`, vendorId || str(idProof.maskedNumber)],
          ...(str(idProof.panMaskedNumber) ? [["PAN no.", vendorPan || str(idProof.panMaskedNumber)]] as [string, string][] : []),
          ["Business proof", str(businessProof.number) ? `${str(businessProof.type)} · ${str(businessProof.number)}` : "Not provided (optional)"],
          ["Bank account", str(bank.bankLast4) ? `••••${str(bank.bankLast4)} · ${str(bank.ifsc)}` : ""],
        ]
      : [
          ["Make / model", [str(raw.make), str(raw.model)].filter(Boolean).join(" ")],
          ["Category", str(raw.category)],
          ["Fuel type", str(raw.fuelType) || str(raw.fuel)],
          ["Seats", String(Number(raw.seatingCapacity ?? raw.seats) || "")],
          ["Year", str(raw.year)],
          ["Owner", it.invitedBy === "Self registration" ? "NESAM fleet" : it.invitedBy],
          ["RC number", str(raw.rcNumber)],
        ];
  // Identity numbers show only when the partner gave them.
  const shown = facts.filter(([k, v]) => v || !/^(Aadhaar|PAN|RC number|Vehicle$|Operating)/.test(k));

  return (
    <Modal
      title="Review application"
      onClose={onClose}
      busy={!!busy}
      size="lg"
      footNote={blocker || "All documents approved."}
      footer={
        <>
          <Button variant="danger" loading={busy === "reject"} disabled={!!busy || undecided > 0} onClick={() => decide("reject")}>{driver && approved ? "Reject documents" : "Reject"}</Button>
          {!(driver && approved) && <Button loading={busy === "changes"} disabled={!!busy} onClick={() => decide("changes")}>Request changes</Button>}
          <Button variant="primary" icon="circle-check" loading={busy === "approve"} disabled={!!busy || !!blocker} onClick={() => decide("approve")}>{driver && approved ? "Approve documents" : "Approve"}</Button>
        </>
      }
    >
      <div className="ds-profile-head vrf-head">
        <span className="ds-initials">{it.name.slice(0, 2).toUpperCase()}</span>
        <div><strong>{displayName(it.name)}</strong><small>{KIND_LABEL[it.kind]} · {it.code}</small></div>
        <Badge tone={approved ? "green" : approval === "Rejected" ? "red" : "amber"}>{approval}</Badge>
      </div>
      {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
      <dl className="ds-facts vrf-facts">
        {shown.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{k === "Fuel type" ? <FuelText value={v} empty="Not recorded" /> : niceDates(v) || "Not recorded"}</dd></div>)}
      </dl>
      <EditReviewDetails kind={it.kind} raw={raw} name={it.name} onSaved={onEdited} />
      {needsName && (
        <label className="ds-field mt-3"><span>Driver name, as printed on the licence</span><input className="ds-input" value={name} onChange={(e) => setName(e.target.value)} /></label>
      )}
      {it.expiring.length > 0 && <p className="vrf-renew mt-3"><Icon name="circle-alert" size={15} />Renewal due: {niceDates(it.expiring.join(" · "))}</p>}
      {privateError && <p className="ds-note mt-3">Restricted identity details are not available to your login.</p>}

      <VerificationDocuments docs={docs} marks={marks} reasons={reasons} again={memory.again} onMark={mark}
        record={{ kind: it.kind, raw, name: it.name, facts: shown.filter(([k]) => k !== "Owner" && k !== "Invited by").map(([k, v]) => [k, niceDates(v)]) }} />

      {rejected.length > 0 && (
        <section className="vrf-sent mt-5">
          <h4>The partner will be told</h4>
          <ul>{rejected.map((line) => <li key={line}>{line}</li>)}</ul>
        </section>
      )}
      <label className="ds-field vrf-note mt-5"><span>{rejected.length ? "Extra office note (optional)" : "Office note (needed only when no document is rejected)"}</span><textarea className="ds-input" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
    </Modal>
  );
}
