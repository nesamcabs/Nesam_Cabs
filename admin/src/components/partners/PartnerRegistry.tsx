import { BookingLink, DriverLink, VehicleLink } from "../peek/BookingLink";
import FuelText from "../FuelText";
import { serviceLabel } from "../../domain/serviceNames";
import { vehicleFuelOf } from "../../domain/fuel";
import DateTime12Input from "../DateTime12Input";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import AddDriverSheet from "./AddDriverSheet";
import AddVehicleSheet from "./AddVehicleSheet";
import AddTemporaryVehicleSheet from "./AddTemporaryVehicleSheet";
import { auth } from "../../services/firebase";
import type { Booking, Driver, Vehicle, Vendor } from "../../types";
import { useOfficeData } from "../../hooks/useOfficeData";
import { subscribeWallets, walletKey, type Wallet } from "../../services/earningsService";
import Statement from "../accounts/Statement";
import { subscribeStaffAccounts } from "../../services/staffService";
import {
  ACCOUNTS, APPROVALS, DURATIONS, accountOf, approvalOf, attachRegisteredVehicle, changeAccount, closeFullFinal, convertDriverAccount, decideApproval, disputeOf, editPartnerProfile, isHold,
  ownVehicleState, plateHolder, transferAttachment, type Account, type AccountAction, type Approval, type HistoryEntry, type PartnerKind, type Raw,
} from "../../domain/partners";
import { OTHER_REASON, accountReasons } from "../../domain/accountReasons";
import { refDateTime, tripTypeOf } from "../../domain/officeStage";
import { bookingPickupDate, formatDate, formatTime12, isoDateIST } from "../../utils/time";
import { vehicleFormOf } from "../../domain/vehicleDetails";
import ReportingTime from "../booking/ReportingTime";
import { ErrorBanner, Modal, Toast, useToast } from "../Feedback";
import { Badge, Button, DataTable, EmptyState, Icon, InfoTip, PageHeader, Tabs, TableSkeleton, toneForStatus } from "../ui";
import { PEOPLE_FLEET_HELP } from "../../domain/helpContent";
import { StageBar } from "../ui/ListKit";
import type { TabItem } from "../ui/Tabs";
import QuickSwap from "./QuickSwap";
import VehicleEditForm from "./VehicleEditForm";
import VehicleDocumentTable from "./VehicleDocumentTable";
import { approvalBlockers, availabilityOf, mapVehicle, vehicleDocuments, type Availability } from "../../services/vehicleService";
import VehicleControls from "./VehicleControls";
import PartnerOfficeControls from "./PartnerOfficeControls";
import DeleteDriverId from "./DeleteDriverId";
import LoginDevices from "./LoginDevices";
import { VendorDriverDutiesButton, VendorDriverDutiesControl } from "./VendorDriverDuties";
import { VendorCardControl } from "../VendorCardSwitches";
import WalletAdjustments from "./WalletAdjustments";
import { InviteReviewDialog, inviteState, last10, useVendorInvites, type VendorInvite } from "./VendorAddedDrivers";
import { useAccess, useAccountControl } from "../AccessContext";
import { ExportDialog, Initials, SimplePager, useSelection, type ExportSpec } from "../ui/RecordKit";
import { DriverActivityProfile } from "../priority/DriverActivity";
import { VendorReliabilityPanel } from "../priority/VendorReliability";
import { NesamStarPanel } from "../priority/NesamStar";
import "../../styles/partnerProfile.css";
import "../../styles/reviewApproval.css";
import "../../styles/partnerRegistry.css";
import { money as rupee } from "../../utils/displayFormat";
import { displayName } from "../../utils/displayFormat";
import { bookingRef, shortCode } from "../../utils/recordCode";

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

const DUTY_STATES: Availability[] = ["Available", "On Trip", "Awaiting Approval", "Documents Rejected", "Maintenance", "Inactive"];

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
  const [sheet, setSheet] = useState<{ kind: "review" | "add" | "addTemp"; id?: string } | null>(null);
  const sel = useSelection();
  /** The tick-box column shows only while the user is selecting (for Export data). */
  const [selecting, setSelecting] = useState(false);
  // Drivers a vendor added from the vendor panel (driver_invites): listed here as records waiting for NESAM's approval.
  const invites = useVendorInvites(kind === "vendor-driver");
  const [inviteId, setInviteId] = useState<string | null>(null);
  const [quickSwap, setQuickSwap] = useState(false);
  const [linking, setLinking] = useState<string | null>(null);
  // Vehicle list only.
  const [duty, setDuty] = useState<"All" | Availability>("All");
  const [owner, setOwner] = useState("All");
  const [category, setCategory] = useState("All");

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
  const dutyOf = (r: PartnerRow) => availabilityOf(mapVehicle(r.raw as unknown as Vehicle), data.bookings ?? []);
  // Shown as one spelling whatever was typed: "Suv" and "SUV" are the same category.
  const categoryOf = (r: PartnerRow) => { const c = s(r.raw.category); return /^(suv|muv)$/i.test(c) ? c.toUpperCase() : c; };
  const owners = kind === "vehicle" ? Array.from(new Map(all.filter((r) => r.linkedId).map((r) => [r.linkedId, r.linked])).entries()).sort((a, b) => a[1].localeCompare(b[1])) : [];
  const categories = kind === "vehicle" ? Array.from(new Set(all.map(categoryOf).filter(Boolean))).sort() : [];
  const filtered = all
    .filter(inTab)
    .filter((r) => account === "All" || r.account === account)
    .filter((r) => {
      if (kind !== "vehicle") return true;
      if (duty !== "All" && dutyOf(r) !== duty) return false;
      if (owner !== "All" && (owner === "NESAM" ? !!r.linkedId : r.linkedId !== owner)) return false;
      return category === "All" || categoryOf(r) === category;
    })
    .filter((r) => {
      const t = q.trim().toLowerCase();
      if (!t) return true;
      const d = t.replace(/\D/g, "");
      return [r.name, r.code, r.email, r.linked, r.id, s(r.raw.assignedDriverName), kind === "vehicle" ? s(r.raw.rcNumber) : ""].some((v) => v.toLowerCase().includes(t)) || (d.length >= 4 && r.phone.replace(/\D/g, "").includes(d));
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
      case "vehicle": return ["REGISTRATION / MODEL", "CATEGORY", "FUEL", "LINKED PARTNER", "DOCUMENTS", "APPROVAL", "ACCOUNT"];
    }
  })();

  const colWidths = kind === "vehicle" ? [175, 105, 80, 165, 170, 110, 90, 165] : [220, 195, 175, 120, 140, 170];
  const filtering = !!q || account !== "All" || tab !== "All" || duty !== "All" || owner !== "All" || category !== "All";

  const cells = (r: PartnerRow): ReactNode[] => {
    const statusCells = [
      <Badge key="a" tone={approvalTone(r.approval)}>{r.approval}</Badge>,
      <><Badge tone={toneForStatus(r.account === "Active" ? "Active" : r.account)}>{r.account}</Badge>{r.dispute !== "None" && <small>Dispute {r.dispute.toLowerCase()}</small>}</>,
    ];
    if (kind === "vehicle") {
      const v = r.raw as unknown as Vehicle;
      // Only the papers that need attention are named; FC is "if applicable", so a missing one is not a problem.
      const docs = vehicleDocuments(mapVehicle(v)).filter((d) => d.state !== "Valid" && (d.required || d.state !== "Missing"));
      const problems = (["Expired", "Expiring", "Missing"] as const).map((state) => [state, docs.filter((d) => d.state === state).map((d) => d.short)] as const).filter(([, list]) => list.length > 0);
      return [
        <div className="ds-person"><span className="prg-avatar" aria-hidden="true"><Icon name="car-front" size={17} /></span><div><strong>{displayName(r.name)}</strong><small>{displayName(v.model || v.make) || "Model not recorded"}</small>{v.temporary === true && <small className="text-amber-700">Temporary ID · till {String(v.tempValidUntil || "").split("-").reverse().join("-") || "—"}</small>}</div></div>,
        <strong>{categoryOf(r) || "—"}</strong>,
        <strong><FuelText value={vehicleFuelOf(v)} /></strong>,
        <>{displayName(r.linked)}</>,
        problems.length === 0 ? <Badge tone="green">All valid</Badge>
          : <div className="prg-docs">{problems.map(([state, list]) => <span key={state} data-state={state}><b>{state}</b><em>{list.map((n) => <i key={n}>{n}</i>)}</em></span>)}</div>,
        <Badge tone={approvalTone(r.approval)}>{r.approval}</Badge>,
        <><Badge tone={toneForStatus(r.account === "Active" ? "Active" : r.account)}>{r.account}</Badge>{r.raw.status === "Maintenance" && !isHold(r.account) && <small>Under repair</small>}{dutyOf(r) === "On Trip" && <small>On trip</small>}</>,
      ];
    }
    const person = <div className="ds-person"><Initials name={r.name} /><div><strong>{displayName(r.name)}</strong><small>{r.code}</small></div></div>;
    const contact = <><strong className="prg-phone"><Icon name="phone" size={12} />{r.phone || "Not provided"}</strong><small>{[r.email, kind === "vendor" ? displayName(s(r.raw.city)) : ""].filter(Boolean).join(" · ")}</small></>;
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
            <Button size="sm" variant="ghost" onClick={() => onNavigate?.("verification")}>Open verification</Button>
          </>
        ) : (
          <>
            <Badge tone="red">Not linked · no duties</Badge>
            {r.approval === "Approved" && <Button size="sm" variant="primary" icon="link" loading={linking === r.id} disabled={!!linking} onClick={() => void linkVehicle(r)}>Link vehicle</Button>}
          </>
        );
      return [person, contact, <><strong>{plate || "Not attached"}</strong><small>{displayName(v?.model || d.vehicleType)}</small>{status && <div className={`prg-own prg-own--${taken ? "stack" : state === "approved" ? "plain" : "joined"}`} data-tone={state === "pending" ? "amber" : "red"}>{status}</div>}</>, ...statusCells];
    }
    return [person, contact, <span className={`prg-linked${r.linked ? "" : " prg-linked--none"}`}><Icon name="building-2" size={13} />{displayName(r.linked) || "Not linked"}</span>, ...statusCells];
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
          {kind === "vehicle" && (
            <>
              <label className="ds-field"><span>Duty status</span>
                <select className="ds-select" value={duty} onChange={(e) => { setDuty(e.target.value as typeof duty); setPage(1); }}>{["All", ...DUTY_STATES].map((a) => <option key={a}>{a}</option>)}</select>
              </label>
              <label className="ds-field"><span>Owner</span>
                <select className="ds-select" value={owner} onChange={(e) => { setOwner(e.target.value); setPage(1); }}>
                  <option value="All">All</option><option value="NESAM">NESAM-owned</option>
                  {owners.map(([id, name]) => <option key={id} value={id}>{displayName(name)}</option>)}
                </select>
              </label>
              <label className="ds-field"><span>Category</span>
                <select className="ds-select" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>{["All", ...categories].map((a) => <option key={a}>{a}</option>)}</select>
              </label>
            </>
          )}
        </div>
        <div className="prg-actions">{aside}{kind === "vendor-driver" && <VendorDriverDutiesButton onDone={show} />}{!hideExport && <Button icon="download" onClick={() => setExporting(true)}>Export data</Button>}{kind !== "vendor" && <><Button icon="arrow-left-right" onClick={() => setQuickSwap(true)}>{kind === "vehicle" ? "Swap vehicle" : "Swap driver"}</Button><InfoTip {...PEOPLE_FLEET_HELP.swap} /></>}{kind === "vehicle" && <Button icon="clock" onClick={() => setSheet({ kind: "addTemp" })}>Add temporary vehicle</Button>}{cfg.add && <Button variant="primary" icon="plus" onClick={() => setSheet({ kind: "add" })}>{cfg.add}</Button>}</div>
      </div>
      <div className="ds-toolbar-count">
        <strong>{filtered.length} {filtered.length === 1 ? "record" : "records"}{selecting ? ` · ${sel.ids.size} selected` : ""}</strong>
        <InfoTip {...PEOPLE_FLEET_HELP.stages} />
        {filtering && <Button variant="ghost" size="sm" icon="rotate-ccw" onClick={() => { setQ(""); setAccount("All"); setTab("All"); setDuty("All"); setOwner("All"); setCategory("All"); setPage(1); }}>Clear filters</Button>}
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
      {sheet?.kind === "addTemp" && kind === "vehicle" && <AddTemporaryVehicleSheet onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); show(t); }} />}
      {sheet?.kind === "add" && (kind === "vehicle"
        ? <AddVehicleSheet onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); show(t); }} />
        : <AddDriverSheet role={kind === "vendor-driver" ? "Fleet Driver" : "Nesam Driver"} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); show(t); }} />)}
    </div>
  );
}

// ── Profile ───────────────────────────────────────────────────────────────

type PTab = "Overview" | "Vehicles" | "Fleet" | "Wallet" | "Duties" | "Activity & Ratings" | "Accounts" | "Documents" | "Controls" | "Status history" | "History" | "Transfers";

function tabsFor(kind: PartnerKind): PTab[] {
  if (kind === "vendor") return ["Overview", "Fleet", "Wallet", "Duties", "Accounts", "Documents", "Controls", "Status history"];
  // A vehicle's controls and transfer button sit on Overview, and its transfers are lines in History: no tabs of their own.
  if (kind === "vehicle") return ["Overview", "Documents", "Duties", "History"];
  return ["Overview", "Vehicles", "Duties", "Activity & Ratings", "Accounts", "Documents", "Controls", "Status history", "Transfers"];
}

function ProfileHead({ row }: { row: PartnerRow }) {
  return (
    <div className="ds-profile-head">
      <Initials name={row.name} />
      <div><strong>{displayName(row.name)}</strong>{row.kind !== "vehicle" && <small>{CONFIG[row.kind].idLabel} · {row.code} · {CONFIG[row.kind].plural}</small>}</div>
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
        <p className="text-[11px] text-muted">{hist ? `${hist.action} · ${displayName(hist.byName)} · ${refDateTime(hist.at)}` : "No status change recorded"}</p>
      </div>
    </div>
  );
}

function PartnerProfile({ row, onClose, onOpenBooking, onNavigate, onReview, onToast }: {
  row: PartnerRow; onClose: () => void; onOpenBooking: (id: string) => void; onNavigate?: (page: string, tab?: string) => void; onReview: () => void; onToast: (t: string) => void;
}) {
  const data = useOfficeData();
  const [tab, setTab] = useState<PTab>("Overview");
  const [sheet, setSheet] = useState<"account" | "edit" | "ff" | "panel" | "transfer" | "convert" | null>(null);
  const [action, setAction] = useState<AccountAction>("Suspend ID");
  const duties = useMemo(() => dutiesOf(row, data.bookings ?? []), [row, data.bookings]);
  const cfg = CONFIG[row.kind];
  const d = row.raw as unknown as Driver & Vehicle & Vendor & Raw;
  const phone = row.phone;
  const control = (a: AccountAction) => { setAction(a); setSheet("account"); };
  // A deleted ID has no sign-in left: reactivating it would only leave a record nobody can use.
  const accountButtons = row.raw.deletedAt ? <span className="text-[12px] text-muted">This ID was deleted{row.raw.deletedByName ? ` by ${displayName(String(row.raw.deletedByName))}` : ""}. Its records are kept.</span> : (
    <>
      <Button icon="shield-x" onClick={() => control(isHold(row.account) ? "Reactivate ID" : "Suspend ID")}>{isHold(row.account) ? "Reactivate ID" : "Suspend ID"}</Button>
      <Button icon="flag" onClick={() => control(row.dispute === "Open" ? "Resolve dispute" : "Open dispute")}>{row.dispute === "Open" ? "Resolve dispute" : "Open dispute"}</Button>
      <Button variant="ghost" icon="settings-2" onClick={() => control("Mark inactive")}>More controls</Button>
    </>
  );
  const approvalLine = (
    <div className="flex flex-wrap items-center gap-2 mt-4 pfp-approval">
      <span className="text-[12px] text-muted">Approval</span><Badge tone={approvalTone(row.approval)}>{row.approval}</Badge>
      <Button size="sm" onClick={onReview}>Review approval</Button>
      {row.kind !== "vehicle" && <Button size="sm" variant="ghost" onClick={() => setTab("Accounts")}>Monthly statement</Button>}
      {row.kind !== "vendor" && row.kind !== "vehicle" && <Button size="sm" variant="ghost" onClick={() => setSheet("transfer")}>Transfer attachment</Button>}
    </div>
  );

  // Each value once: the number and account status are in the head, so only what is not shown there appears here.
  const vehicle = row.kind === "vehicle" ? vehicleFormOf(row.raw) : null;
  const vehicleOverview = vehicle && (
    <>
      {(isHold(row.account) || row.dispute === "Open") && (
        <div className="ds-note mb-3">Account: {row.account}{row.dispute === "Open" ? " · Dispute open" : ""}{isHold(row.account) ? " · No new duties" : ""}</div>
      )}
      <dl className="ds-facts" data-cols={3}>
        {([
          ["Owner", displayName(row.linked) || "—"],
          ["Assigned driver", <DriverLink key="d" id={s(row.raw.assignedDriverId)}>{displayName(s(row.raw.assignedDriverName) || data.drivers.find((x) => x.id === s(row.raw.assignedDriverId))?.name) || "Unassigned"}</DriverLink>],
          ["Make / model", [vehicle.make, vehicle.model].filter(Boolean).map((x) => displayName(x)).join(" ") || "Not recorded"],
          ["Category", vehicle.category || "—"],
          ["Fuel type", <FuelText key="f" value={vehicleFuelOf(row.raw as { fuelType?: string; fuel?: string })} empty="Not recorded" />],
          ["Seats", vehicle.seatingCapacity || "—"],
          ["Year", vehicle.year || "—"],
          ["RC number", vehicle.rcNumber || "Not recorded"],
          ["Roof carrier", (row.raw.roofCarrier as boolean) ? "Available" : "Not available"],
        ] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <VehicleControls raw={row.raw} number={row.code} held={isHold(row.account)} onEdit={() => setSheet("edit")}
        onDone={onToast} onRemoved={(t) => { onClose(); onToast(t); }}>
        {accountButtons}
        <Button icon="arrow-left-right" onClick={() => setSheet("transfer")}>Transfer attachment</Button>
      </VehicleControls>
      {approvalLine}
    </>
  );

  const overview = vehicleOverview || (
    <>
      <StatusStrip row={row} />
      <dl className="ds-facts" data-cols={4}>
        {([
          [row.kind === "vendor" ? "Permanent ID" : "Driver ID · DL number", row.code],
          ["Role", cfg.plural],
          ["Registered mobile", phone || "Not provided"],
          ["Email", row.email || "Not supplied"],
          ["Status", row.account],
          ["Linked business", row.kind === "driver" ? `${row.name} · Nesam Driver` : row.linked || "—"],
          ...(row.kind === "vendor" ? [["City", d.city || "—"], ["GSTIN", d.gstin || d.gst || "Not supplied"]] as const
            : [["Driving licence", d.licenseNumber || d.license || "—"], ["Licence valid until", d.licenseExpiry || "—"]] as const),
        ] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {row.kind !== "vehicle" && !row.raw.__invite && <NesamStarPanel kind={row.kind === "vendor" ? "vendor" : "driver"} id={row.id} />}
      {row.kind === "vendor" && !row.raw.__invite && <VendorReliabilityPanel vendorId={row.id} />}
      <div className="pfp-actions">
      <div className="flex flex-wrap gap-2 mt-5">
        {accountButtons}
        <Button variant="ghost" icon="pencil" onClick={() => setSheet("edit")}>Edit profile</Button>
        {(row.kind === "driver" || row.kind === "vendor-driver") && !row.raw.__invite && <Button icon="arrow-left-right" onClick={() => setSheet("convert")}>{row.kind === "driver" ? "Convert to Fleet Driver" : "Convert to Nesam Driver"}</Button>}
        {row.kind !== "vehicle" && <Button variant="ghost" icon="file-check-2" onClick={() => setSheet("ff")}>Full &amp; Final</Button>}
        {row.kind !== "vehicle" && !row.raw.__invite && <LoginDevices role={row.kind === "vendor" ? "vendor" : "driver"} accountId={String(row.raw.id)} name={row.name} code={row.code} />}
        {(row.kind === "driver" || row.kind === "vendor-driver") && !row.raw.__invite && <DeleteDriverId driverId={String(row.raw.id)} name={row.name} code={row.code} onDeleted={(t) => { onClose(); onToast(t); }} />}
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
      {(row.kind === "vendor-driver" || row.kind === "driver") && !row.raw.__invite && <VendorDriverDutiesControl driverId={String(row.raw.id)} name={row.name} fleet={row.kind === "vendor-driver"} onDone={onToast} />}
      {row.kind === "vendor" && !row.raw.__invite && <VendorCardControl vendorId={String(row.raw.id)} onDone={onToast} />}
      <p className="text-[11px] text-faint mt-2">Partner panel opens in read-only mode.</p>
      {approvalLine}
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
          <div className="flex flex-wrap gap-2">{accountButtons}</div>
          <p className="text-[11px] text-faint mt-4">View record · {refDateTime(new Date())} · {auth.currentUser?.displayName || auth.currentUser?.email} · {row.code}</p>
        </>
      )}
      {(tab === "Status history" || tab === "History") && <HistoryTab row={row} />}
      {tab === "Transfers" && <TransfersTab row={row} onNew={() => setSheet("transfer")} />}
      </div>

      {sheet === "account" && <AccountSheet row={row} initial={action} duties={duties.filter((b) => ACTIVE.includes(b.status))} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); onToast(t); }} />}
      {sheet === "edit" && row.kind === "vehicle" && <VehicleEditForm raw={row.raw} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); onToast(t); }} />}
      {sheet === "edit" && row.kind !== "vehicle" && <EditSheet row={row} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); onToast(t); }} />}
      {sheet === "ff" && <FullFinalSheet row={row} duties={duties} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); onToast(t); }} />}
      {sheet === "panel" && <PartnerPanelSheet row={row} onClose={() => setSheet(null)} />}
      {sheet === "convert" && (row.kind === "driver" || row.kind === "vendor-driver") && <ConvertSheet row={row} onClose={() => setSheet(null)} onDone={(t) => { setSheet(null); onClose(); onToast(t); }} />}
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
          <tbody>{vehicles.map((v) => <tr key={v.id}><td><strong><VehicleLink id={v.id}>{v.vehicleNumber || v.number}</VehicleLink></strong><small>{displayName(v.model || v.make)}</small></td><td>{v.category}</td><td><Badge tone={toneForStatus(accountOf("vehicle", v as unknown as Raw))}>{accountOf("vehicle", v as unknown as Raw)}</Badge></td></tr>)}</tbody>
        </DataTable>
      )}
      {row.kind === "vendor" && (
        <>
          <h3 className="text-[14px] font-bold text-ink mt-5 mb-2">Linked drivers</h3>
          {drivers.length === 0 ? <EmptyState title="No driver linked" /> : (
            <DataTable label="Linked drivers" minWidth={520} hideTools>
              <thead><tr><th>DRIVER / DL</th><th>MOBILE</th><th>APPROVAL / ACCOUNT</th></tr></thead>
              <tbody>{drivers.map((x) => <tr key={x.id}><td><strong>{displayName(x.name)}</strong><small>{x.licenseNumber}</small></td><td>{x.phone}</td><td><Badge tone={toneForStatus(approvalOf("vendor-driver", x as unknown as Raw))}>{approvalOf("vendor-driver", x as unknown as Raw)}</Badge> <Badge tone={toneForStatus(accountOf("vendor-driver", x as unknown as Raw))}>{accountOf("vendor-driver", x as unknown as Raw)}</Badge></td></tr>)}</tbody>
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
  const list = duties.filter((b) => group(b) === f).filter((b) => !pendingOnly || f !== "Upcoming" || !b.assignedDriverId).sort((a, z) => (bookingPickupDate(a)?.getTime() ?? 0) - (bookingPickupDate(z)?.getTime() ?? 0));
  return (
    <>
      {row.kind !== "vehicle" && (
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div><strong className="text-[15px] text-ink">Partner duties</strong><p className="text-[12px] text-muted">Upcoming {counts.Upcoming} · Assignment pending {pending} · On trip {counts["On trip"]}</p></div>
          <Button size="sm" icon="eye" onClick={onPanel}>View partner panel</Button>
        </div>
      )}
      <div className="ds-chip-row">{(["Upcoming", "On trip", "Completed", "Cancelled / Removed"] as const).map((k) => <Button key={k} size="sm" variant={f === k ? "primary" : "secondary"} onClick={() => setF(k)}>{k} · {counts[k]}</Button>)}</div>
      {(row.kind !== "vehicle" || (f === "Upcoming" && pending > 0)) && (
        <div className="flex items-center justify-between mb-2 text-[12px] text-muted">{row.kind !== "vehicle" && <span>{list.length} allocation{list.length === 1 ? "" : "s"} · Earliest pickup first</span>}<label className="ds-check"><input type="checkbox" checked={pendingOnly} onChange={(e) => setPendingOnly(e.target.checked)} />Assignment pending only</label></div>
      )}
      {list.length === 0 ? <p className="text-[13px] text-muted">No duties in this selection.</p> : (
        <DataTable label="Duties" minWidth={900} fixed hasActions>
          <thead><tr><th>PICKUP DATE / TIME · IST</th><th>ROUTE / DUTY</th><th>TRIP TYPE / CAR</th><th>ACCEPTED AT · IST</th><th>DRIVER + CAB</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>{list.map((b) => (
            <tr key={b.id}>
              <td>{refDateTime(bookingPickupDate(b))}<ReportingTime b={b} /><small><BookingLink id={b.id}>{b.bookingId || b.id}</BookingLink></small></td>
              <td><strong>{displayName(b.pickup)} → {displayName(b.drop)}</strong><small>{b.pricing?.includedKm ? `${b.pricing.includedKm} km included` : ""}</small></td>
              <td><strong>{serviceLabel(tripTypeOf(b))}</strong><small>{b.vehicleCategory || b.vehicle} · Payout {rupee(Number(b.vendorPayout || b.driverPayout) || null)}</small></td>
              <td>{refDateTime((b as Booking & { acceptedAt?: never }).acceptedAt) || "Not recorded"}</td>
              <td><strong><DriverLink id={b.assignedDriverId}>{displayName(b.assignedDriverName) || "Driver pending"}</DriverLink></strong><small>{b.assignedVehicleNumber ? <VehicleLink id={b.assignedVehicleId || b.assignedVehicleNumber}>{b.assignedVehicleNumber}</VehicleLink> : "Cab pending"}</small></td>
              <td className="ds-actions"><div><Button size="sm" onClick={() => onOpenBooking(b.id)}>View duty</Button></div></td>
            </tr>
          ))}</tbody>
        </DataTable>
      )}
      {row.kind !== "vehicle" && <p className="text-[11px] text-faint mt-3">Removed allocations retain their original driver, cab and payout. View duty opens the current booking.</p>}
    </>
  );
}

function StatementTab({ row }: { row: PartnerRow; onNavigate?: (page: string, tab?: string) => void }) {
  return <Statement account={{ type: row.kind === "vendor" ? "vendor" : "driver", id: row.id, name: row.name }} code={row.code} />;
}

function DocumentsTab({ row, onOpen }: { row: PartnerRow; onOpen: () => void }) {
  const r = row.raw as unknown as Driver & Raw;
  if (row.kind === "vehicle") {
    return (
      <>
        {row.approval === "Rejected" && s(row.raw.rejectionReason) && <div className="ds-note mb-3">Rejection reason: {s(row.raw.rejectionReason)}</div>}
        <VehicleDocumentTable raw={row.raw} />
        <Button className="mt-3" icon="file-check-2" onClick={onOpen}>Open verification</Button>
      </>
    );
  }
  const docs: [string, string | undefined][] = row.kind === "vendor" ? [["Owner ID", undefined], ["Business proof (optional)", undefined]]
    : [["Driving licence", r.licenseExpiry]];
  const dates = docs.map(([, d]) => d).filter(Boolean) as string[];
  const soonest = dates.sort()[0];
  return (
    <>
      <dl className="ds-facts mb-4" data-cols={3}>
        <div><dt>Verification</dt><dd>{row.approval === "Approved" ? "Verified" : row.approval}</dd></div>
        <div><dt>Current document validity</dt><dd>{soonest || "Not recorded"}</dd></div>
        <div><dt>Mobile consent</dt><dd>{row.phone ? "Verified" : "Pending"}</dd></div>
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
  const vehicle = row.kind === "vehicle";
  const when = (h: HistoryEntry) => (h.at?.toDate ? h.at.toDate().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "");
  const groups: { h: HistoryEntry; note: string; key: string; times: HistoryEntry[] }[] = [];
  for (const h of hist) {
    const note = [h.reason, h.remarks, h.until ? `until ${refDateTime(new Date(h.until))}` : ""].filter(Boolean).join(" · ");
    const key = [h.action, h.from, h.to, h.byName, h.at?.toDate ? isoDateIST(h.at.toDate()) : ""].join("|");
    const last = groups[groups.length - 1];
    if (vehicle && !note && last && !last.note && last.key === key) last.times.push(h);
    else groups.push({ h, note, key, times: [h] });
  }
  return (
    <>
      {!vehicle && <StatusStrip row={row} />}
      {!vehicle && <p className="text-[12px] text-muted mb-3">Every change is a separate record. Times are shown in IST, including seconds.</p>}
      {hist.length === 0 ? <p className="text-[13px] text-muted">No status changes have been recorded for this ID.</p> : (
        <ul className="ds-activity">{groups.map(({ h, note, times }, i) => (
          <li key={i}><strong>{h.action}{h.from && h.to ? ` · ${h.from} → ${h.to}` : ""}{times.length > 1 ? ` · ${times.length} times` : ""}</strong><span>{times.length > 1 ? times.map((t) => (t.at?.toDate ? formatTime12(t.at.toDate()) : "")).filter(Boolean).join(", ") : note}</span><small>{displayName(h.byName)} · {times.length > 1 ? (h.at?.toDate ? formatDate(h.at.toDate()) : "") : when(h)}</small></li>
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
        <div><strong className="text-[15px] text-ink">Attachment transfers<InfoTip title="Attachment transfers" how={<>Driver ID = DL number · Vehicle ID = registration. Previous trips and accounts remain with their original partner.</>} /></strong></div>
        <Button icon="arrow-left-right" onClick={onNew}>New transfer</Button>
      </div>
      <div className="ds-toolbar-count"><strong>{list.length} transfers</strong></div>
      {list.length === 0 ? <EmptyState /> : (
        <DataTable label="Transfers" minWidth={640} hideTools>
          <thead><tr><th>DATE / TIME · IST</th><th>DRIVER / VEHICLE</th><th>FROM → TO</th><th>CONSENT / STATUS</th></tr></thead>
          <tbody>{list.map((t, i) => <tr key={i}><td>{refDateTime(t.at?.toDate?.() ?? null)}</td><td>{displayName(row.name)}<small>{row.code}</small></td><td>→ {t.to}<small>{t.reason}</small></td><td><Badge tone="green">Completed</Badge><small>{displayName(t.byName)}{t.reference ? ` · ${t.reference}` : ""}</small></td></tr>)}</tbody>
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
    if (row.kind === "vehicle" && decision === "Approved") {
      const blockers = approvalBlockers(mapVehicle(row.raw as unknown as Vehicle));
      if (blockers.length) return setError(`Cannot approve yet — ${blockers.join("; ")}.`);
    }
    setBusy(true);
    try { const vehicleNote = await decideApproval(row.kind, row.raw, decision, reason.trim()); onDone(`${row.name}: approval ${decision.toLowerCase()}.${vehicleNote ? ` ${vehicleNote}` : ""}`); }
    catch { setError("The decision was not recorded. Check your permissions and try again."); setBusy(false); }
  };
  return (
    <Modal title="Review approval" onClose={onClose} busy={busy} centered footer={<Button variant="primary" type="submit" form="review-form" loading={busy}>Record decision</Button>}>
      <form id="review-form" onSubmit={save} className="rvx" noValidate>
        <ProfileHead row={row} />
        <ErrorLine text={error} />
        <fieldset className="rvx-choices">
          <legend>Approval decision<InfoTip title="Approval decision" what="Approval decisions do not clear a suspension, dispute hold or F&F closure." /></legend>
          <div>
            {APPROVALS.map((a) => (
              <label key={a}>
                <input type="radio" name="approval-decision" checked={decision === a} onChange={() => { setDecision(a); setError(null); }} />
                {a}{a === row.approval && <small>Now</small>}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="ds-field"><span>Reason / requested corrections{decision === "Approved" && row.approval !== "Approved" ? " · optional" : ""}</span><textarea className="ds-input" rows={2} maxLength={400} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <label className="ds-check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I verified the profile, consent and required documents.</label>
        {history.length > 0 && (
          <details className="ds-disclosure"><summary>Approval history · {history.length}</summary>
            <ul className="ds-activity">{history.map((h, i) => <li key={i}><strong>{h.to}</strong><span>{h.reason}</span><small>{displayName(h.byName)} · {refDateTime(h.at)}</small></li>)}</ul>
          </details>
        )}
      </form>
    </Modal>
  );
}

const ACCOUNT_REASON_LABEL: Record<AccountAction, string> = {
  "Suspend ID": "Suspension reason", "Reactivate ID": "Activation reason", "Mark inactive": "Inactive reason",
  "Permanent block": "Block reason", "Open dispute": "Dispute reason", "Resolve dispute": "How it was resolved",
};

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
    const other = reason === OTHER_REASON;
    if (other && remarks.trim().length < 5) return setError("Write the reason (at least 5 characters).");
    if (action === "Suspend ID" && !until) return setError("Select a suspension duration.");
    setBusy(true);
    // The partner is shown the reason, so "Other" is replaced by what the office wrote.
    try { await changeAccount(row.kind, row.raw, action, { reason: other ? remarks.trim() : reason, remarks: other ? "" : remarks.trim(), until, handler, holdDuties }); onDone(`${row.name}: ${action.toLowerCase()} recorded.`); }
    catch { setError("The account status was not changed. Check your permissions and try again."); setBusy(false); }
  };
  return (
    <Modal title="Account status" onClose={onClose} busy={busy} footNote="Permanent ID · history retained" footer={<Button variant={["Reactivate ID", "Resolve dispute"].includes(action) ? "primary" : "danger"} type="submit" form="acct-form" loading={busy}>{action}</Button>}>
      <form id="acct-form" onSubmit={save} className="grid gap-4" noValidate>
        <ProfileHead row={row} />
        <ErrorLine text={error} />
        <label className="ds-field"><span>Action</span><select className="ds-select" value={action} onChange={(e) => { setAction(e.target.value as AccountAction); setReason(""); setError(null); }}>{actions.map((a) => <option key={a}>{a}</option>)}</select></label>
        <label className="ds-field"><span>{ACCOUNT_REASON_LABEL[action]}</span><select className="ds-select" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Select reason</option>{accountReasons(row.kind, action).map((r) => <option key={r}>{r}</option>)}</select></label>
        {action === "Suspend ID" && (
          <div className="ds-field"><span>Duration</span>
            <div className="ds-seg" style={{ "--ds-seg": 4 } as React.CSSProperties}>{DURATIONS.map(([l, d]) => <button type="button" key={l} aria-pressed={days === d} onClick={() => setDays(d)}>{l}</button>)}</div>
            {days === 0 && <DateTime12Input value={custom} onChange={setCustom} />}
            {until && <span className="text-[11px] text-muted mt-1">Review after {refDateTime(until)} · Manual reactivation required.</span>}
          </div>
        )}
        <label className="ds-field"><span>{reason === OTHER_REASON ? "Write the reason · the partner sees it" : "Remarks · optional"}</span><input className="ds-input" maxLength={300} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
        {action === "Open dispute" && (
          <>
            <label className="ds-field"><span>Handling staff</span><select className="ds-select" value={handler} onChange={(e) => setHandler(e.target.value)}><option>{auth.currentUser?.displayName || auth.currentUser?.email || "Current acting staff"}</option>{staff.map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className="ds-check"><input type="checkbox" checked={holdDuties} onChange={(e) => setHoldDuties(e.target.checked)} />Hold new duty access while this dispute is open.</label>
          </>
        )}
        <div className="ds-note"><strong>Related records &amp; evidence</strong><br />Affected bookings: {duties.length}{duties.length ? ` · ${duties.map(bookingRef).slice(0, 4).join(", ")}` : ""}</div>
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
        {unclosed.length > 0 && <div><strong className="text-[12px] text-ink">Completed bills need verification</strong><ul className="text-[12px] text-body mt-1">{unclosed.map((b) => <li key={b.id}><BookingLink id={b.id}>{b.bookingId || b.id}</BookingLink> · {displayName(b.pickup)} → {displayName(b.drop)}</li>)}</ul></div>}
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
            return <tr key={m.id}><td>{refDateTime(b ? bookingPickupDate(b) : null)}{b && <ReportingTime b={b} />}</td><td><strong>{b ? `${displayName(b.pickup)} → ${displayName(b.drop)}` : shortCode(m.bookingId)}</strong><small><BookingLink id={m.id}>{m.bookingId}</BookingLink></small></td><td>{b ? tripTypeOf(b) : ""}<small>{m.vehicleCategory}</small></td><td className="ds-num">{rupee(Number(m.offeredPayout))}</td><td>{m.mode === "bid_review" ? "Bidding" : "Fixed payout"}{m.ceiling ? <small>Maximum {rupee(m.ceiling)}</small> : null}</td></tr>;
          })}</tbody>
        </DataTable>
      ))}
      {tab === "Bids" && <EmptyState title="Bids are listed on each published duty" hint="Open Bookings → Published → Manage to see bids from this partner." />}
      {tab === "Bookings" && (mine.length === 0 ? <EmptyState /> : <ul className="ds-activity">{mine.map((b) => <li key={b.id}><strong><BookingLink id={b.id}>{b.bookingId || b.id}</BookingLink> · {displayName(b.pickup)} → {displayName(b.drop)}</strong><span>{b.status}</span><small>{refDateTime(bookingPickupDate(b))}</small><ReportingTime b={b} /></li>)}</ul>)}
      <p className="text-[11px] text-faint mt-3">Customer contact follows Master / eye-access rules.</p>
    </Modal>
  );
}

/** Nesam Driver ↔ Fleet Driver, by the office only. Refused while a duty, penalty or wallet balance is still open. */
function ConvertSheet({ row, onClose, onDone }: { row: PartnerRow; onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const toFleet = row.kind === "driver";
  const vendors = data.vendors.filter((v) => /approved|active/i.test(String(v.status)));
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const v = toFleet ? vendors.find((x) => x.id === to) : null;
    if (toFleet && !v) return setError("Choose the Nesam partner whose Fleet Driver this will be.");
    if (reason.trim().length < 5) return setError("Record the reason (at least 5 characters).");
    if (!ok) return setError("Confirm the driver has agreed to this change.");
    setBusy(true);
    setError(null);
    try {
      await convertDriverAccount(row.id, v ? { id: v.id, name: v.companyName || v.name } : null, reason.trim());
      onDone(`${displayName(row.name)} is now a ${toFleet ? "Fleet Driver" : "Nesam Driver"}.`);
    } catch (err) { setError(err instanceof Error && err.message ? err.message : "The change was not saved."); setBusy(false); }
  };
  return (
    <Modal title={toFleet ? "Convert to Fleet Driver" : "Convert to Nesam Driver"} onClose={onClose} busy={busy} footer={<Button variant="primary" type="submit" form="convert-form" loading={busy}>Convert</Button>}>
      <form id="convert-form" onSubmit={save} className="grid gap-4" noValidate>
        <ErrorLine text={error} />
        <div className="ds-sheet-card" style={{ marginBottom: 0 }}><span>Driver</span><strong>{displayName(row.name)}</strong><small>{row.code}{row.phone ? ` · +91 ${row.phone.replace(/^\+?91/, "")}` : ""} · {toFleet ? "Nesam Driver" : `Fleet Driver · ${row.linked || "—"}`}</small></div>
        {toFleet ? (
          <label className="ds-field"><span>Nesam partner (the fleet)</span><select className="ds-select" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose Nesam partner</option>{vendors.map((v) => <option key={v.id} value={v.id}>{displayName(v.companyName) || displayName(v.name)}</option>)}</select></label>
        ) : (
          <div className="ds-note">The driver leaves {row.linked || "the fleet"} and works on their own: own wallet, own vehicle. Link their vehicle afterwards from the Nesam Drivers list.</div>
        )}
        <div className="ds-note">Same ID and sign-in; trips and statements stay as they are. It is refused while a duty, a local duty, an open penalty or any wallet balance is still open. The paired vehicle is released.</div>
        <label className="ds-field"><span>Reason</span><input className="ds-input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <label className="ds-check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />The driver has agreed to this change</label>
      </form>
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
        <div><strong className="text-[14px] text-ink">Move an existing driver or vehicle to another Nesam partner<InfoTip title="Move to another Nesam partner" how={<>Select → Verify → Confirm. Permanent IDs and earlier trip / account history continue.</>} /></strong></div>
        <ErrorLine text={error} />
        <div className="ds-sheet-card" style={{ marginBottom: 0 }}><span>Driver / vehicle</span><strong>{displayName(row.name)}</strong><small>{row.code}{row.phone ? ` · +91 ${row.phone.replace(/^\+?91/, "")}` : ""} · {row.account}</small></div>
        <dl className="ds-facts" data-cols={1}><div><dt>FROM VENDOR · AUTOMATIC</dt><dd>{row.linked || `${displayName(row.name)} · Nesam Driver`}</dd></div></dl>
        <label className="ds-field"><span>To Nesam partner</span><select className="ds-select" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose Nesam partner</option>{row.linkedId && row.kind !== "vehicle" && <option value="__own">Nesam Driver (own vehicle)</option>}{vendors.map((v) => <option key={v.id} value={v.id}>{displayName(v.companyName) || displayName(v.name)}</option>)}</select><span className="text-[11px] text-faint">Approved + Active Nesam partners only · Current Nesam partner excluded</span></label>
        {duties.length > 0 && <div className="ds-error"><Icon name="triangle-alert" />{duties.length} assigned / running duties block this transfer.</div>}
        {row.kind !== "vehicle" && <label className="ds-check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />Driver consents to changing {row.kind === "driver" ? "Nesam Driver to Fleet Driver" : "the linked Nesam partner"}</label>}
        <label className="ds-field"><span>Reason for transfer</span><input className="ds-input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <label className="ds-field"><span>Verification / call reference · Optional</span><input className="ds-input" value={ref} onChange={(e) => setRef(e.target.value)} /></label>
        <label className="ds-check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I have verified the selected driver / vehicle and destination Nesam partner</label>
      </form>
    </Modal>
  );
}
