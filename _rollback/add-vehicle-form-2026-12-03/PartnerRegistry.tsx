import { serviceLabel } from "../../domain/serviceNames";
import DateTime12Input from "../DateTime12Input";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { ActionError, callFunction } from "../../services/callables";
import { eligibleDrivers } from "../../services/vehicleService";
import DocumentScan from "../DocumentScan";
import { ref as storageRef, uploadBytes } from "firebase/storage";
import { storage, auth } from "../../services/firebase";
import type { Booking, Driver, Vehicle, Vendor } from "../../types";
import { useOfficeData } from "../../hooks/useOfficeData";
import { subscribeWallets, walletKey, type Wallet } from "../../services/earningsService";
import Statement from "../accounts/Statement";
import { subscribeStaffAccounts } from "../../services/staffService";
import {
  ACCOUNTS, APPROVALS, DURATIONS, HOLD_REASONS, accountOf, approvalOf, attachRegisteredVehicle, changeAccount, closeFullFinal, decideApproval, disputeOf, editPartnerProfile, isHold,
  ownVehicleState, pairNewVehicle, plateHolder, transferAttachment, type Account, type AccountAction, type Approval, type HistoryEntry, type PartnerKind, type Raw,
} from "../../domain/partners";
import { refDateTime, rupee, tripTypeOf } from "../../domain/officeStage";
import { bookingPickupDate, isoDateIST } from "../../utils/time";
import ReportingTime from "../booking/ReportingTime";
import { ErrorBanner, Modal, Toast, useToast } from "../Feedback";
import { Badge, Button, DataTable, EmptyState, Icon, InfoTip, PageHeader, Tabs, TableSkeleton, toneForStatus } from "../ui";
import { PEOPLE_FLEET_HELP } from "../../domain/helpContent";
import { StageBar } from "../ui/ListKit";
import type { TabItem } from "../ui/Tabs";
import QuickSwap from "./QuickSwap";
import { VehicleSheet as VehicleEditSheet } from "./EditReviewDetails";
import VehicleControls from "./VehicleControls";
import PartnerOfficeControls from "./PartnerOfficeControls";
import { VendorDriverDutiesButton, VendorDriverDutiesControl } from "./VendorDriverDuties";
import WalletAdjustments from "./WalletAdjustments";
import { InviteReviewDialog, inviteState, last10, useVendorInvites, type VendorInvite } from "./VendorAddedDrivers";
import { useAccess, useAccountControl } from "../AccessContext";
import { ExportDialog, Initials, SimplePager, useSelection, type ExportSpec } from "../ui/RecordKit";
import { DateField } from "../DateTimePicker";
import { DriverActivityProfile } from "../priority/DriverActivity";
import { VendorReliabilityPanel } from "../priority/VendorReliability";
import { NesamStarPanel } from "../priority/NesamStar";
import "../../styles/partnerProfile.css";
import "../../styles/partnerRegistry.css";

// ── Normalised record ─────────────────────────────────────────────────────

export interface PartnerRow {
  id: string;
  kind: PartnerKind;
  name: string;
  /** Permanent ID: DL number for drivers, registration for vehicles, vendor code. */
  code: string;
  phone: string;
  email: string;
  linked: string;
  linkedId: string;
  approval: Approval;
  account: Account;
  dispute: string;
  raw: Raw;
}

const s = (v: unknown) => (typeof v === "string" ? v : "");
/** Look only: "Unapproved" is waiting, not approved, so its chip is amber (the shared tone map reads "approved" inside the word as green). */
const approvalTone = (a: string) => (a === "Unapproved" ? ("amber" as const) : toneForStatus(a));

function rowOf(kind: PartnerKind, raw: Raw, vendors: Map<string, Vendor>): PartnerRow {
  const vendor = vendors.get(s(raw.vendorId));
  if (kind === "vendor") {
    const v = raw as unknown as Vendor & Raw;
    return { id: v.id, kind, name: v.companyName || v.name || "Nesam Partner", code: s(raw.vendorCode) || `NSM-VN-${v.id.slice(0, 6).toUpperCase()}`, phone: v.phone || "", email: v.email || "", linked: v.companyName || v.name || "", linkedId: v.id, approval: approvalOf(kind, raw), account: accountOf(kind, raw), dispute: disputeOf(raw), raw };
  }
  if (kind === "vehicle") {
    const v = raw as unknown as Vehicle & Raw;
    return { id: v.id, kind, name: v.vehicleNumber || v.number || "Vehicle", code: v.vehicleNumber || v.number || v.id, phone: "", email: "", linked: v.vendorName || vendor?.companyName || vendor?.name || s(raw.assignedDriverName) || "NESAM fleet", linkedId: v.vendorId || "", approval: approvalOf(kind, raw), account: accountOf(kind, raw), dispute: disputeOf(raw), raw };
  }
  const d = raw as unknown as Driver & Raw;
  return { id: d.id, kind, name: d.name || "Driver", code: d.licenseNumber || d.license || d.id.slice(0, 12), phone: d.phone || "", email: s(raw.email), linked: vendor?.companyName || vendor?.name || s(raw.vendor) || "", linkedId: d.vendorId || "", approval: approvalOf(kind, raw), account: accountOf(kind, raw), dispute: disputeOf(raw), raw };
}

const CONFIG: Record<PartnerKind, { title: string; plural: string; singular: string; add?: string; idLabel: string }> = {
  driver: { title: "Nesam Drivers", plural: "Nesam Drivers", singular: "Nesam Driver", add: "Add driver", idLabel: "Driver ID" },
  "vendor-driver": { title: "Fleet Drivers", plural: "Fleet Drivers", singular: "Fleet Driver", add: "Add driver", idLabel: "Driver ID" },
  vendor: { title: "Nesam Partners", plural: "Nesam Partners", singular: "Nesam Partner", idLabel: "Permanent ID" },
  vehicle: { title: "Vehicles", plural: "Vehicles", singular: "Vehicle", add: "Add vehicle", idLabel: "Vehicle ID" },
};

type ApprovalTab = Approval | "Suspended" | "All";
const PAGE = 10;

// ── Duties for a partner ──────────────────────────────────────────────────

function dutiesOf(row: PartnerRow, bookings: Booking[]): Booking[] {
  return bookings.filter((b) =>
    row.kind === "vendor" ? b.assignedVendorId === row.id
    : row.kind === "vehicle" ? b.assignedVehicleId === row.id
    : b.assignedDriverId === row.id,
  );
}

const ACTIVE = ["Approved", "Confirmed", "Assigned", "Ongoing"];

// ── Registry page ─────────────────────────────────────────────────────────

export default function PartnerRegistry({ kind, onOpenBooking, onNavigate, aside, initialProfile, switcher, hideExport }: {
  kind: PartnerKind;
  /** Opens this record's profile straight away (a "Driver profile" / "Vehicle profile" link from another page). */
  initialProfile?: string;
  onOpenBooking: (id: string) => void;
  onNavigate?: (page: string, tab?: string) => void;
  /** Extra header actions (e.g. the detailed KYC review desk the app had before). */
  aside?: ReactNode;
  /** Fleet page: the Vehicles / Drivers tabs shown above the register. */
  switcher?: ReactNode;
  hideExport?: boolean;
}) {
  const cfg = CONFIG[kind];
  const data = useOfficeData();
  const { toast, show } = useToast(7000);
  const [tab, setTab] = useState<ApprovalTab>("All");
  const [q, setQ] = useState("");
  const [account, setAccount] = useState<"All" | Account>("All");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [profile, setProfile] = useState<string | null>(initialProfile ?? null);
  const [sheet, setSheet] = useState<{ kind: "review" | "add"; id?: string } | null>(null);
  const sel = useSelection();
  /** The tick-box column shows only while the user is selecting (for Export data). */
  const [selecting, setSelecting] = useState(false);
  // Drivers a vendor added from the vendor panel (driver_invites): listed here as records waiting for NESAM's approval.
  const invites = useVendorInvites(kind === "vendor-driver");
  const [inviteId, setInviteId] = useState<string | null>(null);
  const [quickSwap, setQuickSwap] = useState(false);
  const [linking, setLinking] = useState<string | null>(null);

  /** Makes (or pairs) the vehicle record of an approved owner-driver from what they registered. */
  const linkVehicle = async (r: PartnerRow) => {
    setLinking(r.id);
    // A pairing that points to a record that no longer exists is replaced.
    const raw = ownVehicleState(r.raw, data.vehicleById) === "record-missing" ? { ...r.raw, assignedVehicleId: "" } : r.raw;
    const note = await attachRegisteredVehicle(raw);
    setLinking(null);
    show(note ?? `${r.name} has no registration number on the application. Add the vehicle in Vehicles and pair this driver.`);
  };

  const rows = useMemo<PartnerRow[] | null>(() => {
    const src: Raw[] | null =
      kind === "vendor" ? (data.vendors as unknown as Raw[])
      : kind === "vehicle" ? (data.vehicles as unknown as Raw[])
      : (data.drivers as unknown as Raw[]).filter((d) => (kind === "vendor-driver" ? !!s(d.vendorId) : !s(d.vendorId)));
    if (data.bookings === null && !src.length) return null;
    const list = src.map((r) => rowOf(kind, r, data.vendorById));
    if (kind === "vendor-driver") {
      // A driver who has signed in already has a real record, so only the ones still waiting to sign in are added here.
      const signedUp = new Set((data.drivers as unknown as Raw[]).map((d) => last10(s(d.phone))));
      for (const i of invites) {
        if (signedUp.has(last10(i.phone || i.id))) continue;
        list.push({ id: `invite:${i.id}`, kind, name: i.name || "New driver", code: i.licenseNumber || i.id, phone: i.phone || i.id, email: "", linked: i.vendorName || data.vendorById.get(i.vendorId || "")?.companyName || "", linkedId: i.vendorId || "", approval: inviteState(i), account: "Active", dispute: "None", raw: { ...i, __invite: true } as unknown as Raw });
      }
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [kind, data.vendors, data.vehicles, data.drivers, data.vendorById, data.bookings, invites]);

  const all = rows ?? [];
  const inTab = (r: PartnerRow) => tab === "All" || (tab === "Suspended" ? r.account === "Suspended" : r.approval === tab);
  const counts = useMemo(() => {
    const c: Record<string, number> = { All: all.length, Suspended: all.filter((r) => r.account === "Suspended").length };
    for (const a of APPROVALS) c[a] = all.filter((r) => r.approval === a).length;
    return c;
  }, [all]);
  const filtered = all
    .filter(inTab)
    .filter((r) => account === "All" || r.account === account)
    .filter((r) => {
      const t = q.trim().toLowerCase();
      if (!t) return true;
      const d = t.replace(/\D/g, "");
      return [r.name, r.code, r.email, r.linked, r.id].some((v) => v.toLowerCase().includes(t)) || (d.length >= 4 && r.phone.replace(/\D/g, "").includes(d));
    });
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const cur = Math.min(page, pages);
  const shown = filtered.slice((cur - 1) * PAGE, cur * PAGE);
  const tabs: TabItem<ApprovalTab>[] = [
    { id: "Unapproved", label: `Unapproved ${cfg.plural}`, count: counts.Unapproved, icon: "hourglass", tone: "amber" },
    { id: "Changes requested", label: "Changes requested", count: counts["Changes requested"], icon: "file-pen-line", tone: "violet" },
    { id: "Approved", label: "Approved", count: counts.Approved, icon: "badge-check", tone: "green" },
    { id: "Rejected", label: "Rejected", count: counts.Rejected, icon: "circle-x", tone: "red" },
    { id: "Suspended", label: "Suspended", count: counts.Suspended, icon: "ban", tone: "orange" },
    { id: "Incomplete", label: "Incomplete", count: counts.Incomplete, icon: "file-clock", tone: "slate" },
    { id: "All", label: "All", count: counts.All, icon: "layers-2", tone: "blue" },
  ];

  const spec: ExportSpec<PartnerRow> = {
    scope: cfg.plural,
    headers: [cfg.idLabel, "Name", "Mobile", "Email", kind === "vendor" ? "City" : "Linked", "Approval", "Account", "Dispute"],
    row: (r) => [r.code, r.name, r.phone, r.email, kind === "vendor" ? s(r.raw.city) : r.linked, r.approval, r.account, r.dispute],
  };

  const fleetOf = (vendorId: string) => ({ vehicles: data.vehicles.filter((v) => v.vendorId === vendorId).length, drivers: data.drivers.filter((d) => d.vendorId === vendorId).length });
  const current = all.find((r) => r.id === profile) ?? null;
  const reviewing = all.find((r) => r.id === sheet?.id) ?? null;

  const head = (() => {
    switch (kind) {
      case "driver": return ["PARTNER / DL", "CONTACT", "OWN VEHICLE", "APPROVAL", "ACCOUNT / DISPUTE"];
      case "vendor-driver": return ["DRIVER / DL", "CONTACT", "LINKED VENDOR", "APPROVAL", "ACCOUNT / DISPUTE"];
      case "vendor": return ["VENDOR / ID", "CONTACT / CITY", "FLEET", "APPROVAL", "ACCOUNT / DISPUTE"];
      case "vehicle": return ["REGISTRATION / MODEL", "CATEGORY", "LINKED PARTNER", "DOCUMENTS", "APPROVAL", "ACCOUNT"];
    }
  })();

  const colWidths = kind === "vehicle" ? [180, 110, 240, 110, 105, 105, 170] : [220, 195, 175, 120, 140, 170];
  const filtering = !!q || account !== "All" || tab !== "All";

  const cells = (r: PartnerRow): ReactNode[] => {
    const statusCells = [
      <Badge key="a" tone={approvalTone(r.approval)}>{r.approval}</Badge>,
      <><Badge tone={toneForStatus(r.account === "Active" ? "Active" : r.account)}>{r.account}</Badge>{r.dispute !== "None" && <small>Dispute {r.dispute.toLowerCase()}</small>}</>,
    ];
    if (kind === "vehicle") {
      const v = r.raw as unknown as Vehicle;
      const exp = [v.insuranceExpiry, v.fitnessExpiry, v.permitExpiry].filter(Boolean).some((x) => Date.parse(x!) < Date.now());
      return [
        <div className="ds-person"><span className="prg-avatar" aria-hidden="true"><Icon name="car-front" size={17} /></span><div><strong>{r.name}</strong><small>{v.model || v.make || "Model not recorded"}</small></div></div>,
        // Shown as one spelling whatever was typed: "Suv" and "SUV" are the same category.
        <strong>{/^(suv|muv)$/i.test(v.category || "") ? v.category!.toUpperCase() : v.category || "—"}</strong>,
        <>{r.linked}</>,
        <Badge tone={exp ? "red" : r.approval === "Approved" ? "green" : "amber"}>{exp ? "Expired" : r.approval === "Approved" ? "Verified" : "Pending"}</Badge>,
        <Badge tone={approvalTone(r.approval)}>{r.approval}</Badge>,
        <><Badge tone={toneForStatus(r.account === "Active" ? "Active" : r.account)}>{r.account}</Badge>{r.raw.status === "Maintenance" && !isHold(r.account) && <small>Under repair</small>}</>,
      ];
    }
    const person = <div className="ds-person"><Initials name={r.name} /><div><strong>{r.name}</strong><small>{r.code}</small></div></div>;
    const contact = <><strong className="prg-phone"><Icon name="phone" size={12} />{r.phone || "Not provided"}</strong><small>{[r.email, kind === "vendor" ? s(r.raw.city) : ""].filter(Boolean).join(" · ")}</small></>;
    if (kind === "vendor") {
      const f = fleetOf(r.id);
      return [person, contact, <><strong>{f.vehicles} vehicles</strong><small>{f.drivers} drivers</small></>, ...statusCells];
    }
    if (kind === "driver") {
      const d = r.raw as unknown as Driver;
      const v = d.assignedVehicleId ? data.vehicleById.get(d.assignedVehicleId) : undefined;
      const plate = d.assignedVehicleNumber || d.vehicleNumber;
      // Until the vehicle records have loaded, a paired record cannot be told from a missing one.
      const found = ownVehicleState(r.raw, data.vehicleById);
      const state = !plate || (found === "record-missing" && data.vehicles.length === 0) ? null : found;
      // Shown on the row itself: linking is not possible while another partner has this number.
      const taken = state === "not-linked" || state === "record-missing" ? plateHolder(r.id, d.vehicleNumber || plate || "", data.vehicles) : null;
      const status = state === null ? null
        : taken ? (
          <>
            <Badge tone="red">Not linked · number is with another partner</Badge>
            <small className="w-full">With {taken.holder}</small>
            <Button size="sm" variant="primary" onClick={() => onNavigate?.("vehicles", `profile:${taken.vehicleId}`)}>Open that vehicle</Button>
          </>
        )
        : state === "approved" ? <Badge tone="green">Linked · approved</Badge>
        : state === "pending" || state === "rejected" ? (
          <>
            <Badge tone={state === "rejected" ? "red" : "amber"}>{state === "rejected" ? "Documents rejected" : "Documents pending"}</Badge>
            <Button size="sm" variant="ghost" onClick={() => onNavigate?.("verification")}>Open Verification</Button>
          </>
        ) : (
          <>
            <Badge tone="red">Not linked · no duties</Badge>
            {r.approval === "Approved" && <Button size="sm" variant="primary" loading={linking === r.id} disabled={!!linking} onClick={() => void linkVehicle(r)}>Link vehicle</Button>}
          </>
        );
      return [person, contact, <><strong>{plate || "Not attached"}</strong><small>{v?.model || d.vehicleType || ""}</small>{status && <div className="flex flex-wrap items-center gap-1 mt-1">{status}</div>}</>, ...statusCells];
    }
    return [person, contact, <span className={`prg-linked${r.linked ? "" : " prg-linked--none"}`}><Icon name="building-2" size={13} />{r.linked || "Not linked"}</span>, ...statusCells];
  };

  return (
    <div className={`ds-page-body prg${selecting ? "" : " prg--plain"}`} data-register={kind}>
      <Toast toast={toast} />
      {data.error && <ErrorBanner message={data.error} />}
      <PageHeader title={switcher ? "Fleet" : cfg.title} />
      {switcher}
      <StageBar label="Approval" className="prg-board" tabs={tabs} value={tab} onChange={(t) => { setTab(t); setPage(1); }} />
      {/* One desk: find a record on the left, act on the register on the right. */}
      <div className="prg-desk">
        <div className="ds-filterbar" role="search">
          <div className="ds-search" style={{ flex: "1 1 280px" }}>
            <Icon name="search" />
            <input type="search" className="ds-input" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder={kind === "vehicle" ? "Registration, model or partner" : kind === "vendor" ? "Nesam Partner name, mobile or ID" : "Name, mobile, DL number"} aria-label={`Search ${cfg.plural}`} />
          </div>
          <label className="ds-field"><span>Account status<InfoTip {...PEOPLE_FLEET_HELP.account} /></span>
            <select className="ds-select" value={account} onChange={(e) => { setAccount(e.target.value as typeof account); setPage(1); }}>{["All", ...ACCOUNTS].map((a) => <option key={a}>{a}</option>)}</select>
          </label>
        </div>
        <div className="prg-actions">{aside}{kind === "vendor-driver" && <VendorDriverDutiesButton onDone={show} />}{!hideExport && <Button icon="download" onClick={() => setExporting(true)}>Export data</Button>}{kind !== "vendor" && <><Button icon="arrow-left-right" onClick={() => setQuickSwap(true)}>{kind === "vehicle" ? "Swap vehicle" : "Swap driver"}</Button><InfoTip {...PEOPLE_FLEET_HELP.swap} /></>}{cfg.add && <Button variant="primary" icon="plus" onClick={() => setSheet({ kind: "add" })}>{cfg.add}</Button>}</div>
      </div>
      <div className="ds-toolbar-count">
        <strong>{filtered.length} {filtered.length === 1 ? "record" : "records"}{selecting ? ` · ${sel.ids.size} selected` : ""}</strong>
        <InfoTip {...PEOPLE_FLEET_HELP.stages} />
        {filtering && <Button variant="ghost" size="sm" icon="rotate-ccw" onClick={() => { setQ(""); setAccount("All"); setTab("All"); setPage(1); }}>Clear filters</Button>}
        {(selecting || filtered.length > 0) && <Button size="sm" className="prg-select" icon={selecting ? "x" : "list-checks"} aria-pressed={selecting} onClick={() => { if (selecting) sel.clear(); setSelecting(!selecting); }}>{selecting ? "Cancel" : "Select"}</Button>}
      </div>
      {rows === null ? <div className="ds-panel"><TableSkeleton rows={4} cols={head.length} /></div> : filtered.length === 0 ? <div className="ds-panel"><EmptyState /></div> : (
        <DataTable label={cfg.plural} minWidth={1060} fixed compact hasActions>
          <colgroup>{selecting && <col style={{ width: 44 }} />}{colWidths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
          <thead><tr>
            {selecting && <th className="ds-check-cell"><input type="checkbox" aria-label="Select visible records" checked={shown.length > 0 && shown.every((r) => sel.has(r.id))} onChange={(e) => sel.setAll(shown.map((r) => r.id), e.target.checked)} /></th>}
            {head.map((h) => <th key={h}>{h}</th>)}
            <th className="ds-actions">ACTIONS</th>
          </tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.id} className="ds-row-stripe" data-tone={isHold(r.account) ? "red" : r.approval === "Approved" ? undefined : "amber"}>
              {selecting && <td className="ds-check-cell"><input type="checkbox" aria-label={`Select ${r.name}`} checked={sel.has(r.id)} onChange={() => sel.toggle(r.id)} /></td>}
              {cells(r).map((c, i) => <td key={i}>{c}</td>)}
              {r.raw.__invite
                ? <td className="ds-actions"><div><Button size="sm" variant="primary" onClick={() => setInviteId(r.id.slice(7))}>Review</Button></div></td>
                : <td className="ds-actions"><div><Button size="sm" onClick={() => setProfile(r.id)}>View</Button><Button size="sm" variant="ghost" onClick={() => setSheet({ kind: "review", id: r.id })}>Review</Button></div></td>}
            </tr>
          ))}</tbody>
        </DataTable>
      )}
      {filtered.length > 0 && <SimplePager page={cur} pages={pages} from={(cur - 1) * PAGE + 1} to={Math.min(cur * PAGE, filtered.length)} total={filtered.length} onPage={setPage} />}

      {exporting && <ExportDialog spec={spec} all={all} filtered={filtered} selected={all.filter((r) => sel.has(r.id))} filters={{ tab, account, q }} onClose={() => setExporting(false)} />}
      {current && <PartnerProfile row={current} onClose={() => setProfile(null)} onOpenBooking={onOpenBooking} onNavigate={onNavigate} onReview={() => setSheet({ kind: "review", id: current.id })} onToast={show} />}
      {sheet?.kind === "review" && reviewing && <ReviewSheet row={reviewing} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); show(t); }} />}
      {inviteId && invites.some((i) => i.id === inviteId) ? <InviteReviewDialog invite={invites.find((i) => i.id === inviteId) as VendorInvite} onClose={() => setInviteId(null)} onDone={(t) => { setInviteId(null); show(t); }} /> : null}
      {quickSwap && kind !== "vendor" ? <QuickSwap kind={kind === "vehicle" ? "vehicle" : "vendor-driver"} onClose={() => setQuickSwap(false)} onDone={(t) => { setQuickSwap(false); show(t); }} /> : null}
      {sheet?.kind === "add" && <AddSheet kind={kind} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); show(t); }} />}
    </div>
  );
}

// ── Profile ───────────────────────────────────────────────────────────────

type PTab = "Overview" | "Vehicles" | "Fleet" | "Wallet" | "Duties" | "Activity & Ratings" | "Accounts" | "Documents" | "Controls" | "Status history" | "Transfers";

function tabsFor(kind: PartnerKind): PTab[] {
  if (kind === "vendor") return ["Overview", "Fleet", "Wallet", "Duties", "Accounts", "Documents", "Controls", "Status history"];
  if (kind === "vehicle") return ["Overview", "Documents", "Duties", "Controls", "Status history", "Transfers"];
  return ["Overview", "Vehicles", "Duties", "Activity & Ratings", "Accounts", "Documents", "Controls", "Status history", "Transfers"];
}

function ProfileHead({ row }: { row: PartnerRow }) {
  return (
    <div className="ds-profile-head">
      <Initials name={row.name} />
      <div><strong>{row.name}</strong><small>{CONFIG[row.kind].idLabel} · {row.code} · {CONFIG[row.kind].plural}</small></div>
      <Badge tone={toneForStatus(row.account)}>{row.account}</Badge>
    </div>
  );
}

function StatusStrip({ row }: { row: PartnerRow }) {
  const hist = ((row.raw.statusHistory as HistoryEntry[] | undefined) ?? []).slice(-1)[0];
  return (
    <div className="ds-panel ds-panel-pad mb-4 pfp-strip">
      <dl className="ds-facts" data-cols={3}>
        <div><dt>ACCOUNT STATUS</dt><dd>{row.account}</dd></div>
        <div><dt>DISPUTE STATUS</dt><dd>{row.dispute}</dd></div>
        <div><dt>NEW DUTY ACCESS</dt><dd>{isHold(row.account) ? "On hold" : "No account hold"}</dd></div>
      </dl>
      <div className="pfp-strip-note">
        <p className="text-[11px] text-faint">Final duty eligibility checks still apply.</p>
        <p className="text-[11px] text-muted">{hist ? `${hist.action} · ${hist.byName} · ${refDateTime(hist.at)}` : "No status change recorded"}</p>
      </div>
    </div>
  );
}

function PartnerProfile({ row, onClose, onOpenBooking, onNavigate, onReview, onToast }: {
  row: PartnerRow; onClose: () => void; onOpenBooking: (id: string) => void; onNavigate?: (page: string, tab?: string) => void; onReview: () => void; onToast: (t: string) => void;
}) {
  const data = useOfficeData();
  const [tab, setTab] = useState<PTab>("Overview");
  const [sheet, setSheet] = useState<"account" | "edit" | "ff" | "panel" | "transfer" | null>(null);
  const [action, setAction] = useState<AccountAction>("Suspend ID");
  const duties = useMemo(() => dutiesOf(row, data.bookings ?? []), [row, data.bookings]);
  const cfg = CONFIG[row.kind];
  const d = row.raw as unknown as Driver & Vehicle & Vendor & Raw;
  const phone = row.phone;
  const control = (a: AccountAction) => { setAction(a); setSheet("account"); };
  const vehicleControls = row.kind === "vehicle" && (
    <VehicleControls raw={row.raw} number={row.code} held={isHold(row.account)} onReactivate={() => control("Reactivate ID")}
      onDone={onToast} onRemoved={(t) => { onClose(); onToast(t); }} />
  );

  const overview = (
    <>
      <StatusStrip row={row} />
      <dl className="ds-facts" data-cols={row.kind === "vehicle" ? 3 : 4}>
        {([
          [row.kind === "vehicle" ? "Vehicle ID · registration" : row.kind === "vendor" ? "Permanent ID" : "Driver ID · DL number", row.code],
          ["Role", cfg.plural],
          ["Registered mobile", phone || "Not provided"],
          ["Email", row.email || "Not supplied"],
          ["Status", row.account],
          ["Linked business", row.kind === "driver" ? `${row.name} · Nesam Driver` : row.linked || "—"],
          ...(row.kind === "vehicle" ? [["Make / model", [d.make, d.model].filter(Boolean).join(" · ") || "Not recorded"], ["Category", d.category || "—"], ["Roof carrier", (row.raw.roofCarrier as boolean) ? "Available" : "Not available"]] as const
            : row.kind === "vendor" ? [["City", d.city || "—"], ["GSTIN", d.gstin || d.gst || "Not supplied"]] as const
            : [["Driving licence", d.licenseNumber || d.license || "—"], ["Licence valid until", d.licenseExpiry || "—"]] as const),
        ] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {row.kind !== "vehicle" && !row.raw.__invite && <NesamStarPanel kind={row.kind === "vendor" ? "vendor" : "driver"} id={row.id} />}
      {row.kind === "vendor" && !row.raw.__invite && <VendorReliabilityPanel vendorId={row.id} />}
      {vehicleControls}
      <div className="pfp-actions">
      <div className="flex flex-wrap gap-2 mt-5">
        <Button icon="shield-x" onClick={() => control(isHold(row.account) ? "Reactivate ID" : "Suspend ID")}>{isHold(row.account) ? "Reactivate ID" : "Suspend ID"}</Button>
        <Button icon="flag" onClick={() => control(row.dispute === "Open" ? "Resolve dispute" : "Open dispute")}>{row.dispute === "Open" ? "Resolve dispute" : "Open dispute"}</Button>
        <Button variant="ghost" icon="settings-2" onClick={() => control("Mark inactive")}>More controls</Button>
        <Button variant="ghost" icon="pencil" onClick={() => setSheet("edit")}>Edit profile</Button>
        {row.kind !== "vehicle" && <Button variant="ghost" icon="file-check-2" onClick={() => setSheet("ff")}>Full &amp; Final</Button>}
      </div>
      {row.kind !== "vehicle" && (
        <div className="flex flex-wrap gap-2 mt-2">
          <Button variant="ghost" icon="file-text" onClick={() => setTab("Accounts")}>View account statement</Button>
          <Button variant="ghost" icon="route" onClick={() => setTab("Duties")}>View duties</Button>
          <Button variant="ghost" icon="eye" onClick={() => setSheet("panel")}>View partner panel</Button>
          {phone ? <a className="ds-btn ds-btn-ghost" href={`tel:${phone.replace(/[^\d+]/g, "")}`}><Icon name="phone" size={14} />Call {cfg.singular}</a> : null}
        </div>
      )}
      {row.kind !== "vehicle" && !row.raw.__invite && <PartnerOfficeControls kind={row.kind} raw={row.raw} name={row.name} onDone={onToast} />}
      </div>
      {row.kind === "vendor-driver" && !row.raw.__invite && <VendorDriverDutiesControl driverId={String(row.raw.id)} name={row.name} onDone={onToast} />}
      <p className="text-[11px] text-faint mt-2">Partner panel opens in read-only mode.</p>
      <div className="flex flex-wrap items-center gap-2 mt-4 pfp-approval">
        <span className="text-[12px] text-muted">Approval</span><Badge tone={approvalTone(row.approval)}>{row.approval}</Badge>
        <Button size="sm" onClick={onReview}>Review approval</Button>
        {row.kind !== "vehicle" && <Button size="sm" variant="ghost" onClick={() => setTab("Accounts")}>Monthly statement</Button>}
        {row.kind !== "vendor" && <Button size="sm" variant="ghost" onClick={() => setSheet("transfer")}>Transfer attachment</Button>}
      </div>
    </>
  );

  return (
    <Modal title={`${cfg.singular} profile`} onClose={onClose} wide>
      <div className="pfp">
      <ProfileHead row={row} />
      <Tabs<PTab> label={`${cfg.singular} profile`} value={tab} onChange={setTab} tabs={tabsFor(row.kind).map((t) => ({ id: t, label: t }))} />
      {tab === "Overview" && overview}
      {(tab === "Vehicles" || tab === "Fleet") && <FleetTab row={row} />}
      {tab === "Wallet" && <WalletTab row={row} />}
      {tab === "Duties" && <DutiesTab row={row} duties={duties} onOpenBooking={(id) => { onClose(); onOpenBooking(id); }} onPanel={() => setSheet("panel")} />}
      {tab === "Activity & Ratings" && !row.raw.__invite && <DriverActivityProfile driverId={row.id} />}
      {tab === "Accounts" && <StatementTab row={row} onNavigate={onNavigate} />}
      {tab === "Documents" && <DocumentsTab row={row} onOpen={() => { onClose(); onNavigate?.("verification"); }} />}
      {tab === "Controls" && (
        <>
          <StatusStrip row={row} />
          <div className="flex flex-wrap gap-2">
            <Button icon="shield-x" onClick={() => control(isHold(row.account) ? "Reactivate ID" : "Suspend ID")}>{isHold(row.account) ? "Reactivate ID" : "Suspend ID"}</Button>
            <Button icon="flag" onClick={() => control(row.dispute === "Open" ? "Resolve dispute" : "Open dispute")}>{row.dispute === "Open" ? "Resolve dispute" : "Open dispute"}</Button>
            <Button variant="ghost" icon="settings-2" onClick={() => control("Mark inactive")}>More controls</Button>
          </div>
          {vehicleControls}
          <p className="text-[11px] text-faint mt-4">View record · {refDateTime(new Date())} · {auth.currentUser?.displayName || auth.currentUser?.email} · {row.code}</p>
        </>
      )}
      {tab === "Status history" && <HistoryTab row={row} />}
      {tab === "Transfers" && <TransfersTab row={row} onNew={() => setSheet("transfer")} />}
      </div>

      {sheet === "account" && <AccountSheet row={row} initial={action} duties={duties.filter((b) => ACTIVE.includes(b.status))} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); onToast(t); }} />}
      {sheet === "edit" && row.kind === "vehicle" && <VehicleEditSheet raw={row.raw} name={row.name} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); onToast(t); }} />}
      {sheet === "edit" && row.kind !== "vehicle" && <EditSheet row={row} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); onToast(t); }} />}
      {sheet === "ff" && <FullFinalSheet row={row} duties={duties} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); onToast(t); }} />}
      {sheet === "panel" && <PartnerPanelSheet row={row} onClose={() => setSheet(null)} />}
      {sheet === "transfer" && row.kind !== "vendor" && <TransferSheet row={row} duties={duties.filter((b) => ACTIVE.includes(b.status))} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); onToast(t); }} />}
    </Modal>
  );
}

function FleetTab({ row }: { row: PartnerRow }) {
  const data = useOfficeData();
  const vehicles = row.kind === "vendor" ? data.vehicles.filter((v) => v.vendorId === row.id) : data.vehicles.filter((v) => v.assignedDriverId === row.id || v.id === (row.raw as unknown as Driver).assignedVehicleId);
  const drivers = row.kind === "vendor" ? data.drivers.filter((x) => x.vendorId === row.id) : [];
  return (
    <>
      <h3 className="text-[14px] font-bold text-ink mb-2">Linked vehicles</h3>
      {vehicles.length === 0 ? <EmptyState title="No vehicle linked" /> : (
        <DataTable label="Linked vehicles" minWidth={520} hideTools>
          <thead><tr><th>REGISTRATION / MODEL</th><th>CATEGORY</th><th>STATUS</th></tr></thead>
          <tbody>{vehicles.map((v) => <tr key={v.id}><td><strong>{v.vehicleNumber || v.number}</strong><small>{v.model || v.make}</small></td><td>{v.category}</td><td><Badge tone={toneForStatus(accountOf("vehicle", v as unknown as Raw))}>{accountOf("vehicle", v as unknown as Raw)}</Badge></td></tr>)}</tbody>
        </DataTable>
      )}
      {row.kind === "vendor" && (
        <>
          <h3 className="text-[14px] font-bold text-ink mt-5 mb-2">Linked drivers</h3>
          {drivers.length === 0 ? <EmptyState title="No driver linked" /> : (
            <DataTable label="Linked drivers" minWidth={520} hideTools>
              <thead><tr><th>DRIVER / DL</th><th>MOBILE</th><th>APPROVAL / ACCOUNT</th></tr></thead>
              <tbody>{drivers.map((x) => <tr key={x.id}><td><strong>{x.name}</strong><small>{x.licenseNumber}</small></td><td>{x.phone}</td><td><Badge tone={toneForStatus(approvalOf("vendor-driver", x as unknown as Raw))}>{approvalOf("vendor-driver", x as unknown as Raw)}</Badge> <Badge tone={toneForStatus(accountOf("vendor-driver", x as unknown as Raw))}>{accountOf("vendor-driver", x as unknown as Raw)}</Badge></td></tr>)}</tbody>
            </DataTable>
          )}
        </>
      )}
    </>
  );
}

function WalletTab({ row }: { row: PartnerRow }) {
  const [wallets, setWallets] = useState<Map<string, Wallet> | null>(null);
  useEffect(() => subscribeWallets(setWallets, () => setWallets(new Map())), []);
  const w = wallets?.get(walletKey(row.kind === "vendor" ? "vendor" : "driver", row.id));
  if (wallets === null) return <p className="text-[12px] text-muted">Loading wallet…</p>;
  return (
    <>
      {!w ? <EmptyState title="No wallet entries yet" hint="The wallet opens with the first verified trip earning or office adjustment." /> : (
        <dl className="ds-facts" data-cols={3}>
          {([["Available", w.available], ["Pending", w.pending], ["Reserved for payout", w.reserved], ["Paid out", w.paidOut], ["Cash collected", w.cashCollected], ["Trip earnings", w.tripEarnings]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{rupee(v)}</dd></div>)}
        </dl>
      )}
      {(row.kind === "driver" || row.kind === "vendor") && !row.raw.__invite && <WalletAdjustments role={row.kind} partnerId={row.id} name={row.name} />}
    </>
  );
}

function DutiesTab({ row, duties, onOpenBooking, onPanel }: { row: PartnerRow; duties: Booking[]; onOpenBooking: (id: string) => void; onPanel: () => void }) {
  const [f, setF] = useState<"Upcoming" | "On trip" | "Completed" | "Cancelled / Removed">("Upcoming");
  const [pendingOnly, setPendingOnly] = useState(false);
  const group = (b: Booking) => (b.status === "Ongoing" ? "On trip" : b.status === "Completed" ? "Completed" : ["Cancelled", "Rejected"].includes(b.status) ? "Cancelled / Removed" : "Upcoming");
  const counts = { Upcoming: 0, "On trip": 0, Completed: 0, "Cancelled / Removed": 0 } as Record<string, number>;
  duties.forEach((b) => counts[group(b)]++);
  const pending = duties.filter((b) => group(b) === "Upcoming" && !b.assignedDriverId).length;
  const list = duties.filter((b) => group(b) === f).filter((b) => !pendingOnly || !b.assignedDriverId).sort((a, z) => (bookingPickupDate(a)?.getTime() ?? 0) - (bookingPickupDate(z)?.getTime() ?? 0));
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div><strong className="text-[15px] text-ink">{row.kind === "vehicle" ? "Vehicle duties" : "Partner duties"}</strong><p className="text-[12px] text-muted">Upcoming {counts.Upcoming} · Assignment pending {pending} · On trip {counts["On trip"]}</p></div>
        {row.kind !== "vehicle" && <Button size="sm" icon="eye" onClick={onPanel}>View partner panel</Button>}
      </div>
      <div className="ds-chip-row">{(["Upcoming", "On trip", "Completed", "Cancelled / Removed"] as const).map((k) => <Button key={k} size="sm" variant={f === k ? "primary" : "secondary"} onClick={() => setF(k)}>{k} · {counts[k]}</Button>)}</div>
      <div className="flex items-center justify-between mb-2 text-[12px] text-muted"><span>{list.length} allocation{list.length === 1 ? "" : "s"} · Earliest pickup first</span><label className="ds-check"><input type="checkbox" checked={pendingOnly} onChange={(e) => setPendingOnly(e.target.checked)} />Assignment pending only</label></div>
      {list.length === 0 ? <p className="text-[13px] text-muted">No duties in this selection.</p> : (
        <DataTable label="Duties" minWidth={900} fixed hasActions>
          <thead><tr><th>PICKUP DATE / TIME · IST</th><th>ROUTE / DUTY</th><th>TRIP TYPE / CAR</th><th>ACCEPTED AT · IST</th><th>DRIVER + CAB</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>{list.map((b) => (
            <tr key={b.id}>
              <td>{refDateTime(bookingPickupDate(b))}<ReportingTime b={b} /><small>{b.bookingId || b.id}</small></td>
              <td><strong>{b.pickup} → {b.drop}</strong><small>{b.pricing?.includedKm ? `${b.pricing.includedKm} km included` : ""}</small></td>
              <td><strong>{serviceLabel(tripTypeOf(b))}</strong><small>{b.vehicleCategory || b.vehicle} · Payout {rupee(Number(b.vendorPayout || b.driverPayout) || null)}</small></td>
              <td>{refDateTime((b as Booking & { acceptedAt?: never }).acceptedAt) || "Not recorded"}</td>
              <td><strong>{b.assignedDriverName || "Driver pending"}</strong><small>{b.assignedVehicleNumber || "Cab pending"}</small></td>
              <td className="ds-actions"><div><Button size="sm" onClick={() => onOpenBooking(b.id)}>View duty</Button></div></td>
            </tr>
          ))}</tbody>
        </DataTable>
      )}
      <p className="text-[11px] text-faint mt-3">Removed allocations retain their original driver, cab and payout. View duty opens the current booking.</p>
    </>
  );
}

function StatementTab({ row }: { row: PartnerRow; onNavigate?: (page: string, tab?: string) => void }) {
  return <Statement account={{ type: row.kind === "vendor" ? "vendor" : "driver", id: row.id, name: row.name }} code={row.code} />;
}

function DocumentsTab({ row, onOpen }: { row: PartnerRow; onOpen: () => void }) {
  const r = row.raw as unknown as Driver & Vehicle & Raw;
  const docs: [string, string | undefined][] = row.kind === "vehicle"
    ? [["Registration certificate", s(r.rcExpiry) || undefined], ["Insurance", r.insuranceExpiry], ["Fitness certificate", r.fitnessExpiry], ["Permit", r.permitExpiry]]
    : row.kind === "vendor" ? [["Owner ID", undefined], ["Business proof (optional)", undefined]]
    : [["Driving licence", r.licenseExpiry]];
  const dates = docs.map(([, d]) => d).filter(Boolean) as string[];
  const soonest = dates.sort()[0];
  return (
    <>
      <dl className="ds-facts mb-4" data-cols={3}>
        <div><dt>Verification</dt><dd>{row.approval === "Approved" ? "Verified" : row.approval}</dd></div>
        <div><dt>Current document validity</dt><dd>{soonest || "Not recorded"}</dd></div>
        {row.kind !== "vehicle" && <div><dt>Mobile consent</dt><dd>{row.phone ? "Verified" : "Pending"}</dd></div>}
      </dl>
      <DataTable label="Documents" minWidth={420} hideTools>
        <thead><tr><th>DOCUMENT</th><th>VALID UNTIL</th></tr></thead>
        <tbody>{docs.map(([k, v]) => <tr key={k}><td>{k}</td><td>{v ? <Badge tone={Date.parse(v) < Date.now() ? "red" : "green"}>{v}</Badge> : "Not recorded"}</td></tr>)}</tbody>
      </DataTable>
      <p className="text-[11px] text-faint mt-3">Uploaded document files and renewal approvals are managed in Verification.</p>
      <Button className="mt-2" icon="file-check-2" onClick={onOpen}>Open verification</Button>
    </>
  );
}

function HistoryTab({ row }: { row: PartnerRow }) {
  const hist = [...((row.raw.statusHistory as HistoryEntry[] | undefined) ?? []), ...((row.raw.approvalHistory as HistoryEntry[] | undefined) ?? [])].sort((a, b) => (b.at?.toMillis?.() ?? 0) - (a.at?.toMillis?.() ?? 0));
  return (
    <>
      <StatusStrip row={row} />
      <p className="text-[12px] text-muted mb-3">Every change is a separate record. Times are shown in IST, including seconds.</p>
      {hist.length === 0 ? <p className="text-[13px] text-muted">No status changes have been recorded for this ID.</p> : (
        <ul className="ds-activity">{hist.map((h, i) => (
          <li key={i}><strong>{h.action}{h.from && h.to ? ` · ${h.from} → ${h.to}` : ""}</strong><span>{[h.reason, h.remarks, h.until ? `until ${refDateTime(new Date(h.until))}` : ""].filter(Boolean).join(" · ")}</span><small>{h.byName} · {h.at?.toDate ? h.at.toDate().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : ""}</small></li>
        ))}</ul>
      )}
    </>
  );
}

function TransfersTab({ row, onNew }: { row: PartnerRow; onNew: () => void }) {
  const list = ((row.raw.transfers as { to: string; reason: string; reference: string; byName: string; at: { toDate?: () => Date } }[] | undefined) ?? []).slice().reverse();
  return (
    <>
      <div className="flex items-start justify-between gap-3 mb-3">
        <div><strong className="text-[15px] text-ink">Attachment transfers</strong><p className="text-[12px] text-muted">Driver ID = DL number · Vehicle ID = registration. Previous trips and accounts remain with their original partner.</p></div>
        <Button icon="arrow-left-right" onClick={onNew}>New transfer</Button>
      </div>
      <div className="ds-toolbar-count"><strong>{list.length} transfers</strong></div>
      {list.length === 0 ? <EmptyState /> : (
        <DataTable label="Transfers" minWidth={640} hideTools>
          <thead><tr><th>DATE / TIME · IST</th><th>DRIVER / VEHICLE</th><th>FROM → TO</th><th>CONSENT / STATUS</th></tr></thead>
          <tbody>{list.map((t, i) => <tr key={i}><td>{refDateTime(t.at?.toDate?.() ?? null)}</td><td>{row.name}<small>{row.code}</small></td><td>→ {t.to}<small>{t.reason}</small></td><td><Badge tone="green">Completed</Badge><small>{t.byName}{t.reference ? ` · ${t.reference}` : ""}</small></td></tr>)}</tbody>
        </DataTable>
      )}
    </>
  );
}

// ── Sheets ────────────────────────────────────────────────────────────────

function ErrorLine({ text }: { text: string | null }) {
  return text ? <div className="ds-error" role="alert" style={{ marginBottom: 12 }}><Icon name="circle-alert" />{text}</div> : null;
}

function ReviewSheet({ row, onClose, onDone }: { row: PartnerRow; onClose: () => void; onDone: (t: string) => void }) {
  const [decision, setDecision] = useState<Approval>(row.approval);
  const [reason, setReason] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const history = ((row.raw.approvalHistory as HistoryEntry[] | undefined) ?? []).slice().reverse();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (decision !== "Approved" && reason.trim().length < 5) return setError("Record the reason / requested corrections.");
    if (decision === row.approval && !reason.trim()) return setError("Choose a different decision or record a note.");
    if (!ok) return setError("Confirm you verified the profile, consent and required documents.");
    setBusy(true);
    try { const vehicleNote = await decideApproval(row.kind, row.raw, decision, reason.trim()); onDone(`${row.name}: approval ${decision.toLowerCase()}.${vehicleNote ? ` ${vehicleNote}` : ""}`); }
    catch { setError("The decision was not recorded. Check your permissions and try again."); setBusy(false); }
  };
  return (
    <Modal title="Review approval" onClose={onClose} busy={busy} footer={<Button variant="primary" type="submit" form="review-form" loading={busy}>Record decision</Button>}>
      <form id="review-form" onSubmit={save} className="grid gap-4" noValidate>
        <ProfileHead row={row} />
        <p className="ds-note">Approval decisions do not clear a suspension, dispute hold or F&amp;F closure.</p>
        <ErrorLine text={error} />
        <label className="ds-field"><span>Approval decision</span><select className="ds-select" value={decision} onChange={(e) => setDecision(e.target.value as Approval)}>{APPROVALS.map((a) => <option key={a}>{a}</option>)}</select></label>
        <label className="ds-field"><span>Reason / requested corrections</span><textarea className="ds-input" rows={3} maxLength={400} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <label className="ds-check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I verified the profile, consent and required documents.</label>
        <details className="ds-disclosure"><summary>Approval history · {history.length}</summary>
          {history.length === 0 ? <p className="text-[12px] text-muted">No earlier decision.</p> : <ul className="ds-activity">{history.map((h, i) => <li key={i}><strong>{h.to}</strong><span>{h.reason}</span><small>{h.byName} · {refDateTime(h.at)}</small></li>)}</ul>}
        </details>
      </form>
    </Modal>
  );
}

function AccountSheet({ row, initial, duties, onClose, onDone }: { row: PartnerRow; initial: AccountAction; duties: Booking[]; onClose: () => void; onDone: (t: string) => void }) {
  const [action, setAction] = useState<AccountAction>(initial);
  const [reason, setReason] = useState("");
  const [remarks, setRemarks] = useState("");
  const [days, setDays] = useState(1);
  const [custom, setCustom] = useState("");
  const [handler, setHandler] = useState(auth.currentUser?.displayName || auth.currentUser?.email || "Current acting staff");
  const [staff, setStaff] = useState<string[]>([]);
  const [holdDuties, setHoldDuties] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => subscribeStaffAccounts((l) => setStaff(l.filter((a) => a.status === "active").map((a) => a.name || a.email)), () => undefined), []);
  const all: AccountAction[] = isHold(row.account) || row.dispute === "Open"
    ? ["Reactivate ID", ...(row.dispute === "Open" ? ["Resolve dispute" as const] : []), "Suspend ID", "Mark inactive", "Permanent block"]
    : ["Suspend ID", "Mark inactive", "Permanent block", "Open dispute"];
  // Same limits as the database rules: each action needs this account type's control; permanent
  // block / unblock and reopening a closed ID are Master-only.
  const isMaster = useAccess().isSuper;
  const control = useAccountControl(row.kind === "vendor" ? "Vendors" : row.kind === "vehicle" ? "Vehicles" : row.kind === "vendor-driver" ? "Vendor Drivers" : "Driver Partners");
  const masterOnlyState = row.account === "Permanent block" || row.account === "Closed";
  const allowed = (a: AccountAction) =>
    isMaster || (!masterOnlyState && (
      a === "Suspend ID" ? control("suspend")
      : a === "Mark inactive" ? control("inactive")
      : a === "Open dispute" || a === "Resolve dispute" ? control("dispute")
      : a === "Reactivate ID" ? control("reactivate") || (row.account === "Dispute hold" && control("dispute"))
      : false));
  const actions = all.filter(allowed);
  const until = action === "Suspend ID" ? (days ? new Date(Date.now() + days * 86400000) : custom ? new Date(custom) : null) : null;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!actions.includes(action)) return setError("Your access does not include this account action. Ask the Master account.");
    if (!reason) return setError("Select a reason.");
    if (action === "Suspend ID" && !until) return setError("Select a suspension duration.");
    setBusy(true);
    try { await changeAccount(row.kind, row.raw, action, { reason, remarks: remarks.trim(), until, handler, holdDuties }); onDone(`${row.name}: ${action.toLowerCase()} recorded.`); }
    catch { setError("The account status was not changed. Check your permissions and try again."); setBusy(false); }
  };
  return (
    <Modal title="Account status" onClose={onClose} busy={busy} footNote="Permanent ID · history retained" footer={<Button variant={["Reactivate ID", "Resolve dispute"].includes(action) ? "primary" : "danger"} type="submit" form="acct-form" loading={busy}>{action}</Button>}>
      <form id="acct-form" onSubmit={save} className="grid gap-4" noValidate>
        <ProfileHead row={row} />
        <ErrorLine text={error} />
        <label className="ds-field"><span>Action</span><select className="ds-select" value={action} onChange={(e) => setAction(e.target.value as AccountAction)}>{actions.map((a) => <option key={a}>{a}</option>)}</select></label>
        <label className="ds-field"><span>{action === "Open dispute" ? "Dispute type / reason" : "Issue / reason"}</span><select className="ds-select" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Select reason</option>{HOLD_REASONS.map((r) => <option key={r}>{r}</option>)}</select></label>
        {action === "Suspend ID" && (
          <div className="ds-field"><span>Duration</span>
            <div className="ds-seg" style={{ "--ds-seg": 4 } as React.CSSProperties}>{DURATIONS.map(([l, d]) => <button type="button" key={l} aria-pressed={days === d} onClick={() => setDays(d)}>{l}</button>)}</div>
            {days === 0 && <DateTime12Input value={custom} onChange={setCustom} />}
            {until && <span className="text-[11px] text-muted mt-1">Review after {refDateTime(until)} · Manual reactivation required.</span>}
          </div>
        )}
        <label className="ds-field"><span>Remarks · optional</span><input className="ds-input" maxLength={300} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
        {action === "Open dispute" && (
          <>
            <label className="ds-field"><span>Handling staff</span><select className="ds-select" value={handler} onChange={(e) => setHandler(e.target.value)}><option>{auth.currentUser?.displayName || auth.currentUser?.email || "Current acting staff"}</option>{staff.map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className="ds-check"><input type="checkbox" checked={holdDuties} onChange={(e) => setHoldDuties(e.target.checked)} />Hold new duty access while this dispute is open.</label>
          </>
        )}
        <div className="ds-note"><strong>Related records &amp; evidence</strong><br />Affected bookings: {duties.length}{duties.length ? ` · ${duties.map((b) => b.bookingId || b.id).slice(0, 4).join(", ")}` : ""}</div>
      </form>
    </Modal>
  );
}

function EditSheet({ row, onClose, onDone }: { row: PartnerRow; onClose: () => void; onDone: (t: string) => void }) {
  const r = row.raw as unknown as Vehicle & Raw;
  const [f, setF] = useState(row.kind === "vehicle" ? { model: r.model ?? "", make: r.make ?? "", category: r.category ?? "" } : row.kind === "vendor" ? { companyName: row.name, email: row.email, city: s(row.raw.city) } : { name: row.name, email: row.email, phone: row.phone });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const labels: Record<string, string> = { name: "Name", email: "Email", phone: "Registered mobile", companyName: "Nesam Partner name", city: "City", model: "Model", make: "Make", category: "Category" };
  return (
    <Modal title={`Edit ${CONFIG[row.kind].plural}`} onClose={onClose} busy={busy} footNote="Permanent ID retained" footer={<Button variant="primary" loading={busy} onClick={async () => {
      if (Object.values(f).some((v, i) => i === 0 && String(v).trim().length < 2)) return setError("Enter the name.");
      setBusy(true);
      try { await editPartnerProfile(row.kind, row.id, Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v).trim()])), note.trim()); onDone("Profile saved."); }
      catch { setError("The profile was not saved."); setBusy(false); }
    }}>Save profile</Button>}>
      <div className="grid gap-4">
        <ProfileHead row={row} />
        <ErrorLine text={error} />
        {Object.entries(f).map(([k, v]) => <label key={k} className="ds-field"><span>{labels[k] ?? k}</span><input className="ds-input" value={String(v)} onChange={(e) => setF({ ...f, [k]: e.target.value } as typeof f)} /></label>)}
        <label className="ds-field"><span>Office note · optional</span><input className="ds-input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

function FullFinalSheet({ row, duties, onClose, onDone }: { row: PartnerRow; duties: Booking[]; onClose: () => void; onDone: (t: string) => void }) {
  const active = duties.filter((b) => ACTIVE.includes(b.status));
  const unclosed = duties.filter((b) => b.status === "Completed" && !(b as Booking & { finance?: unknown }).finance);
  const [balance, setBalance] = useState("");
  const [deposit, setDeposit] = useState("");
  const [ref, setRef] = useState("");
  const [reason, setReason] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (active.length) return setError("Complete / reallocate duties, close bills and resolve pending assessments / payouts first.");
    if (balance.trim() === "" || !Number.isFinite(Number(balance))) return setError("Enter the verified working balance, including zero.");
    if (ref.trim().length < 3 || reason.trim().length < 5) return setError("Record the settlement reference and the closure reason.");
    if (!ok) return setError("Confirm the reconciliation before closing the ID.");
    setBusy(true);
    try { await closeFullFinal(row.kind, row.raw, { balance: Number(balance), deposit: Number(deposit) || 0, reference: ref.trim(), reason: reason.trim(), name: row.name }); onDone(`${row.name}: Full & Final settled and ID closed.`); }
    catch { setError("The closure was not recorded."); setBusy(false); }
  };
  return (
    <Modal title="Full & Final closure" onClose={onClose} busy={busy} footNote="Recorded settlement · no bank transfer is initiated" footer={<Button variant="danger" type="submit" form="ff-form" loading={busy}>Settle &amp; close ID</Button>}>
      <form id="ff-form" onSubmit={save} className="grid gap-4" noValidate>
        <ProfileHead row={row} />
        <ErrorLine text={error} />
        <div className="ds-note"><strong>Closure checks</strong><br />{active.length} active duties · {unclosed.length} unclosed bills · 0 pending assessments</div>
        {unclosed.length > 0 && <div><strong className="text-[12px] text-ink">Completed bills need verification</strong><ul className="text-[12px] text-body mt-1">{unclosed.map((b) => <li key={b.id}>{b.bookingId || b.id} · {b.pickup} → {b.drop}</li>)}</ul></div>}
        <label className="ds-field"><span>Verified working balance · ₹</span><input className="ds-input" type="number" value={balance} onChange={(e) => setBalance(e.target.value)} /></label>
        <label className="ds-field"><span>Refundable security deposit · ₹</span><input className="ds-input" type="number" min={0} value={deposit} onChange={(e) => setDeposit(e.target.value)} /></label>
        <p className="text-[11px] text-faint">Positive working balance: pay account holder. Negative balance: collect outstanding. Security deposit refund is recorded separately.</p>
        <label className="ds-field"><span>Settlement / bank payment reference</span><input className="ds-input" value={ref} onChange={(e) => setRef(e.target.value)} /></label>
        <label className="ds-field"><span>Closure reason</span><input className="ds-input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <label className="ds-check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I reconciled all duties, collections, wallet entries and the deposit. Settlement is completed.</label>
        <p className="text-[11px] text-faint">F&amp;F closure preserves every statement. Reopening this ID requires the Master account.</p>
      </form>
    </Modal>
  );
}

function PartnerPanelSheet({ row, onClose }: { row: PartnerRow; onClose: () => void }) {
  const data = useOfficeData();
  const [tab, setTab] = useState<"Available duties" | "Bids" | "Bookings">("Available duties");
  const open = [...data.marketById.values()].filter((m) => ["Open", "Bidding"].includes(m.status));
  const mine = dutiesOf(row, data.bookings ?? []);
  return (
    <Modal title="Partner panel · read only" onClose={onClose} wide>
      <ProfileHead row={row} />
      <p className="ds-note mb-3"><strong>Read-only partner panel</strong> · Office inspection · duty feed, bids and bookings · no partner actions</p>
      <Tabs label="Partner panel" value={tab} onChange={setTab} tabs={(["Available duties", "Bids", "Bookings"] as const).map((t) => ({ id: t, label: t }))} />
      {tab === "Available duties" && (open.length === 0 ? <EmptyState /> : (
        <DataTable label="Available duties" minWidth={760} hideTools>
          <thead><tr><th>PICKUP DATE / TIME</th><th>DUTY / ROUTE</th><th>TRIP TYPE / CAR</th><th className="ds-num">CURRENT PAYOUT</th><th>DUTY MODE</th></tr></thead>
          <tbody>{open.map((m) => {
            const b = data.bookings?.find((x) => x.id === m.id);
            return <tr key={m.id}><td>{refDateTime(b ? bookingPickupDate(b) : null)}{b && <ReportingTime b={b} />}</td><td><strong>{b ? `${b.pickup} → ${b.drop}` : m.bookingId}</strong><small>{m.bookingId}</small></td><td>{b ? tripTypeOf(b) : ""}<small>{m.vehicleCategory}</small></td><td className="ds-num">{rupee(Number(m.offeredPayout))}</td><td>{m.mode === "bid_review" ? "Bidding" : "Fixed payout"}{m.ceiling ? <small>Maximum {rupee(m.ceiling)}</small> : null}</td></tr>;
          })}</tbody>
        </DataTable>
      ))}
      {tab === "Bids" && <EmptyState title="Bids are listed on each published duty" hint="Open Bookings → Published → Manage to see bids from this partner." />}
      {tab === "Bookings" && (mine.length === 0 ? <EmptyState /> : <ul className="ds-activity">{mine.map((b) => <li key={b.id}><strong>{b.bookingId || b.id} · {b.pickup} → {b.drop}</strong><span>{b.status}</span><small>{refDateTime(bookingPickupDate(b))}</small><ReportingTime b={b} /></li>)}</ul>)}
      <p className="text-[11px] text-faint mt-3">Customer contact follows Master / eye-access rules.</p>
    </Modal>
  );
}

function TransferSheet({ row, duties, onClose, onDone }: { row: PartnerRow; duties: Booking[]; onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const vendors = data.vendors.filter((v) => /approved|active/i.test(String(v.status)) && v.id !== row.linkedId);
  const [to, setTo] = useState("");
  const [consent, setConsent] = useState(false);
  const [reason, setReason] = useState("");
  const [ref, setRef] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (duties.length) return setError(`${duties.length} assigned / running duties block this transfer. Complete the trip or resolve the allocation before continuing.`);
    if (!to) return setError("Choose the destination Nesam partner.");
    if (row.kind !== "vehicle" && !consent) return setError("Record the driver's consent to the change.");
    if (reason.trim().length < 5) return setError("Record the reason for transfer.");
    if (!ok) return setError("Confirm you verified the driver / vehicle and destination Nesam partner.");
    setBusy(true);
    const v = to === "__own" ? null : vendors.find((x) => x.id === to)!;
    try { await transferAttachment(row.kind as "driver" | "vendor-driver" | "vehicle", row.id, v ? { id: v.id, name: v.companyName || v.name } : null, reason.trim(), ref.trim()); onDone(`${row.name} transferred.`); }
    catch { setError("The transfer was not recorded."); setBusy(false); }
  };
  return (
    <Modal title="Verified manual transfer" onClose={onClose} busy={busy} footer={<Button variant="primary" type="submit" form="transfer-form" loading={busy}>Confirm transfer</Button>}>
      <form id="transfer-form" onSubmit={save} className="grid gap-4" noValidate>
        <div><strong className="text-[14px] text-ink">Move an existing driver or vehicle to another Nesam partner</strong><p className="text-[12px] text-muted">Select → Verify → Confirm. Permanent IDs and earlier trip / account history continue.</p></div>
        <ErrorLine text={error} />
        <div className="ds-sheet-card" style={{ marginBottom: 0 }}><span>Driver / vehicle</span><strong>{row.name}</strong><small>{row.code}{row.phone ? ` · +91 ${row.phone.replace(/^\+?91/, "")}` : ""} · {row.account}</small></div>
        <dl className="ds-facts" data-cols={1}><div><dt>FROM VENDOR · AUTOMATIC</dt><dd>{row.linked || `${row.name} · Nesam Driver`}</dd></div></dl>
        <label className="ds-field"><span>To Nesam partner</span><select className="ds-select" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose Nesam partner</option>{row.linkedId && row.kind !== "vehicle" && <option value="__own">Nesam Driver (own vehicle)</option>}{vendors.map((v) => <option key={v.id} value={v.id}>{v.companyName || v.name}</option>)}</select><span className="text-[11px] text-faint">Approved + Active Nesam partners only · Current Nesam partner excluded</span></label>
        {duties.length > 0 && <div className="ds-error"><Icon name="triangle-alert" />{duties.length} assigned / running duties block this transfer.</div>}
        {row.kind !== "vehicle" && <label className="ds-check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />Driver consents to changing {row.kind === "driver" ? "Nesam Driver to Fleet Driver" : "the linked Nesam partner"}</label>}
        <label className="ds-field"><span>Reason for transfer</span><input className="ds-input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <label className="ds-field"><span>Verification / call reference · Optional</span><input className="ds-input" value={ref} onChange={(e) => setRef(e.target.value)} /></label>
        <label className="ds-check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I have verified the selected driver / vehicle and destination Nesam partner</label>
      </form>
    </Modal>
  );
}

/** Admin-assisted registration: Driver ID = DL number, Vehicle ID = registration. */
function AddSheet({ kind, onClose, onDone }: { kind: PartnerKind; onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const isVehicle = kind === "vehicle";
  const [f, setF] = useState({ code: "", name: "", phone: "", role: kind === "vendor-driver" ? "Fleet Driver" : "Nesam Driver", vendorId: "", driverId: "", shownNumber: "", shownName: "", validUntil: "", licenceClass: "", make: "", model: "", category: "", reference: "", note: "" });
  const [checks, setChecks] = useState([false, false, false]);
  const [approve, setApprove] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  // Drivers a new vehicle can be paired with: approved, of the chosen owner, and without a vehicle record already.
  const pairable = isVehicle && (f.role === "Nesam Driver" || f.vendorId)
    ? eligibleDrivers(f.role === "Fleet Driver" ? f.vendorId : "", data.drivers).filter((d) => !d.assignedVehicleId || !data.vehicleById.has(d.assignedVehicleId))
    : [];
  const checkLabels = isVehicle
    ? ["Registration certificate checked against the vehicle", "Insurance, fitness and permit validity checked", "Current official record / uploaded documents checked by office"]
    : ["Driver identity and registered mobile consent checked", "Selfie checked against the DL identity", "Current official record / uploaded documents checked by office"];
  // A paper that has already run out never counts as checked, and cannot be approved (the server refuses it too).
  const expired = !!f.validUntil && f.validUntil < isoDateIST(new Date());
  const expiredText = expired ? `${isVehicle ? "The insurance" : "This driving licence"} expired on ${f.validUntil.split("-").reverse().join("-")}. It cannot be approved. Untick approval to save the record on hold, or enter the renewed validity.` : "";
  const pending = checks.filter((c) => !c).length + (f.shownNumber ? 0 : 1) + (f.validUntil && !expired ? 0 : 1) + (f.reference ? 0 : 1) + (approve ? 0 : 1);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (approve && expired) return setError(expiredText);
    const code = f.code.trim().toUpperCase();
    if (code.length < 6) return setError(isVehicle ? "Enter the registration number." : "Enter the DL number (Driver ID).");
    if (!isVehicle && (f.name.trim().length < 2 || !/^[6-9]\d{9}$/.test(f.phone.replace(/\D/g, "").slice(-10)))) return setError("Enter the driver name and a valid 10-digit registered mobile.");
    if (f.role === "Fleet Driver" && !f.vendorId) return setError(isVehicle ? "Choose the Nesam partner this vehicle belongs to." : "Choose the Nesam partner this driver works for.");
    if (f.shownNumber && f.shownNumber.trim().toUpperCase() !== code) return setError(`The number shown on the ${isVehicle ? "RC" : "DL"} does not match. Keep the record on Hold.`);
    const dup = isVehicle ? data.vehicles.some((v) => (v.vehicleNumber || v.number || "").toUpperCase() === code) : data.drivers.some((d) => (d.licenseNumber || "").toUpperCase() === code);
    if (dup) return setError(`${isVehicle ? "This registration" : "This DL number"} already has a permanent ID.`);
    const allOk = !pending;
    setBusy(true);
    try {
      const approvalStatus = approve && allOk ? "Approved" : f.shownNumber && f.validUntil ? "Unapproved" : "Incomplete";
      // The server makes the Driver ID / Car ID: one licence and one registration number have one each. It also records
      // who added it and when.
      const entry = { reason: f.reference, remarks: f.note };
      let id: string;
      let pairNote = "";
      if (isVehicle) {
        const r = await callFunction<unknown, { vehicleId: string }>("registerVehicle", { entry, vehicle: { source: "admin", vehicleNumber: code, number: code, make: f.make.trim(), model: f.model.trim(), category: f.category, vendorId: f.vendorId, vendorName: data.vendorById.get(f.vendorId)?.companyName || "", status: "Active", docStatus: approvalStatus === "Approved" ? "Approved" : "Pending", approvalStatus, accountStatus: "Active", insuranceExpiry: f.validUntil } });
        id = r.vehicleId;
        const driver = pairable.find((d) => d.id === f.driverId);
        if (driver) {
          // The vehicle is already registered: a pairing that fails is reported, not thrown.
          pairNote = await pairNewVehicle(id, code, { id: driver.id, name: driver.name })
            .then(() => ` Paired with ${driver.name}.`)
            .catch(() => ` It was not paired with ${driver.name}: pair them in the Fleet desk.`);
        }
      } else {
        const r = await callFunction<unknown, { driverId: string }>("officeCreateDriver", { entry, name: f.name.trim(), phone: f.phone.replace(/\D/g, "").slice(-10), licenseNumber: code, licenseExpiry: f.validUntil, licenceClass: f.licenceClass, vendorId: f.role === "Fleet Driver" ? f.vendorId : "", status: approvalStatus === "Approved" ? "Approved" : "Pending", approvalStatus });
        id = r.driverId;
      }
      for (const file of files) {
        const path = isVehicle ? `fleet/${id}/${Date.now()}-${file.name}` : `drivers/${id}/kyc/${Date.now()}-${file.name}`;
        await uploadBytes(storageRef(storage, path), file).catch(() => undefined);
      }
      onDone(`${isVehicle ? code : `${f.name.trim()} (${f.role})`} registered · ${approvalStatus}.${pairNote}`);
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "The record was not created. Check your permissions and try again.");
      setBusy(false);
    }
  };
  return (
    <Modal title={isVehicle ? "Add vehicle" : `Add ${kind === "vendor-driver" ? "Fleet Driver" : "Nesam Driver"}`} onClose={onClose} busy={busy} size="lg" footNote="Permanent ID · Audited office entry" footer={<Button variant="primary" type="submit" form="add-form" loading={busy}>Verify</Button>}>
      <form id="add-form" onSubmit={save} className="grid gap-4" noValidate>
        <div><span className="ds-eyebrow">ADMIN ASSISTED REGISTRATION</span><strong className="block text-[14px] text-ink">{isVehicle ? "Vehicle ID = registration" : "Driver ID = DL number"}</strong></div>
        <ErrorLine text={error} />
        <section className="ds-panel ds-panel-pad">
          <strong className="text-[13px] text-ink">Upload evidence</strong>
          <p className="text-[11px] text-muted mb-2">{files.length} / 2 uploaded · JPG / PNG / PDF · Up to 3 MB</p>
          <input type="file" multiple accept="image/jpeg,image/png,application/pdf" onChange={(e) => {
            const list = Array.from(e.target.files ?? []).filter((x) => x.size <= 3 * 1024 * 1024).slice(0, 4);
            setFiles(list);
          }} />
          <p className="text-[11px] text-faint mt-2">{isVehicle ? "01 RC digital record · 02 Insurance" : "01 DL digital record · 02 Selfie"}. Unknown fields stay Check required.</p>
        </section>
        {/* Scanning only fills the boxes below for the person to check; the "number shown on" cross-check stays typed by hand. */}
        {isVehicle ? (
          <div className="grid gap-2">
            <DocumentScan type="rc" title="Scan the RC to fill the details" current={{ vehicleNumber: f.code, make: f.make, model: f.model }}
              onUse={(v) => setF((x) => ({ ...x, code: v.vehicleNumber?.toUpperCase() ?? x.code, make: v.make ?? x.make, model: v.model ?? x.model }))} />
            <DocumentScan type="insurance" title="Scan the insurance for its valid-until date" vehicleNumber={f.code} current={{ expiryDate: f.validUntil }}
              onUse={(v) => setF((x) => ({ ...x, validUntil: v.expiryDate ?? x.validUntil }))} />
          </div>
        ) : (
          <DocumentScan type="licence" title="Scan the driving licence to fill the details" current={{ licenceNumber: f.code, name: f.name, expiryDate: f.validUntil, licenceClass: f.licenceClass }}
            onUse={(v) => setF((x) => ({ ...x, code: v.licenceNumber?.toUpperCase() ?? x.code, name: v.name ?? x.name, validUntil: v.expiryDate ?? x.validUntil, licenceClass: v.licenceClass ?? x.licenceClass }))} />
        )}
        <h3 className="ds-step-title"><span className="ds-step-num">01</span>{isVehicle ? "Vehicle details" : "Driver details"}</h3>
        <div className="ds-form-grid">
          <label className="ds-field"><span>{isVehicle ? "Registration number · Vehicle ID" : "DL number · Driver ID"}</span><input className="ds-input" value={f.code} onChange={(e) => set({ code: e.target.value.toUpperCase() })} /></label>
          {isVehicle ? (
            <>
              <label className="ds-field"><span>Make</span><input className="ds-input" value={f.make} onChange={(e) => set({ make: e.target.value })} /></label>
              <label className="ds-field"><span>Model</span><input className="ds-input" value={f.model} onChange={(e) => set({ model: e.target.value })} /></label>
              <label className="ds-field"><span>Category</span><select className="ds-select" value={f.category} onChange={(e) => set({ category: e.target.value })}><option value="">Choose category</option>{Array.from(new Set(data.vehicles.map((v) => v.category).filter(Boolean))).concat(["Sedan", "SUV", "Innova", "Innova Crysta", "Auto", "Bike"]).filter((v, i, a) => a.indexOf(v) === i).map((c) => <option key={c}>{c}</option>)}</select></label>
              <div className="ds-field" data-span="2"><span>Vehicle for</span><div className="ds-seg">{(["Nesam Driver", "Fleet Driver"] as const).map((r) => <button key={r} type="button" aria-pressed={f.role === r} onClick={() => set({ role: r, vendorId: "", driverId: "" })}>{r}</button>)}</div></div>
              {f.role === "Fleet Driver" && <label className="ds-field" data-span="2"><span>Nesam Partner</span><select className="ds-select" value={f.vendorId} onChange={(e) => set({ vendorId: e.target.value, driverId: "" })}><option value="">Choose Nesam partner</option>{data.vendors.map((v) => <option key={v.id} value={v.id}>{v.companyName || v.name}</option>)}</select></label>}
              <label className="ds-field" data-span="2"><span>{f.role} · optional</span><select className="ds-select" value={f.driverId} onChange={(e) => set({ driverId: e.target.value })} disabled={f.role === "Fleet Driver" && !f.vendorId}><option value="">{f.role === "Nesam Driver" ? "No driver yet / NESAM own vehicle" : "No driver yet"}</option>{pairable.map((d) => <option key={d.id} value={d.id}>{[d.name, d.phone].filter(Boolean).join(" · ")}</option>)}</select><span className="text-[11px] text-faint">Approved drivers without a vehicle.</span></label>
            </>
          ) : (
            <>
              <label className="ds-field"><span>Driver name</span><input className="ds-input" value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
              <label className="ds-field"><span>Registered mobile</span><input className="ds-input" inputMode="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></label>
              <div className="ds-field"><span>Account role</span><div className="ds-seg">{(["Nesam Driver", "Fleet Driver"] as const).map((r) => <button key={r} type="button" aria-pressed={f.role === r} onClick={() => set({ role: r })}>{r}</button>)}</div></div>
              {f.role === "Fleet Driver" && <label className="ds-field" data-span="2"><span>Nesam Partner</span><select className="ds-select" value={f.vendorId} onChange={(e) => set({ vendorId: e.target.value })}><option value="">Choose Nesam partner</option>{data.vendors.map((v) => <option key={v.id} value={v.id}>{v.companyName || v.name}</option>)}</select></label>}
              {f.role === "Nesam Driver" && <p className="text-[11px] text-faint" data-span="2">Nesam Driver is self-driven. After approving the driver, add the own vehicle from Fleet → Vehicles.</p>}
            </>
          )}
        </div>
        <h3 className="ds-step-title"><span className="ds-step-num">02</span>Identity &amp; validity review</h3>
        <div className="ds-form-grid">
          <label className="ds-field"><span>{isVehicle ? "Number shown on RC" : "Number shown on DL"}</span><input className="ds-input" value={f.shownNumber} onChange={(e) => set({ shownNumber: e.target.value.toUpperCase() })} /></label>
          {!isVehicle && <label className="ds-field"><span>Name shown on DL</span><input className="ds-input" value={f.shownName} onChange={(e) => set({ shownName: e.target.value })} /></label>}
          <label className="ds-field"><span>{isVehicle ? "Insurance valid until" : "DL valid until"}</span><DateField label={isVehicle ? "Insurance valid until" : "DL valid until"} value={f.validUntil} onChange={(validUntil) => set({ validUntil })} /></label>
          {expired && <p className="text-[12px] font-semibold text-brand" data-span="2" role="alert">{expiredText}</p>}
          {!isVehicle && <label className="ds-field"><span>Licence class / reference</span><input className="ds-input" value={f.licenceClass} onChange={(e) => set({ licenceClass: e.target.value })} /></label>}
          {checkLabels.map((l, i) => <label key={l} className="ds-check" data-span="2"><input type="checkbox" checked={checks[i]} onChange={(e) => setChecks(checks.map((c, j) => (j === i ? e.target.checked : c)))} />{l}</label>)}
          <label className="ds-field"><span>Verification / call reference</span><input className="ds-input" value={f.reference} onChange={(e) => set({ reference: e.target.value })} /></label>
          <label className="ds-field"><span>Office note · optional</span><input className="ds-input" value={f.note} onChange={(e) => set({ note: e.target.value })} /></label>
          <label className="ds-check" data-span="2"><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} />Approve after all verification checks pass</label>
        </div>
        <p className="text-[11px] text-faint">Missing / expired / mismatched details remain Pending or Hold. All documents must remain valid through the assigned trip.</p>
        <Badge tone={pending ? "amber" : "green"}>{pending ? `${pending} checks pending` : "All checks passed"}</Badge>
      </form>
    </Modal>
  );
}
