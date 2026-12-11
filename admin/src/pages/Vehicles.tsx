import { useState } from "react";
import PartnerRegistry from "../components/partners/PartnerRegistry";
import { last10, useVendorInvites } from "../components/partners/VendorAddedDrivers";
import { useAccess } from "../components/AccessContext";
import { DriverActivityBoard } from "../components/priority/DriverActivity";
import { Button, Icon, PageHeader } from "../components/ui";
import { approvalOf } from "../domain/partners";
import DriverKycDesk from "./DriverKycDesk";
import Verification from "./Verification";
import type { IconName } from "../components/ui/Icon";
import { canAccessPage, canExportFrom } from "../config/permissions";
import { useOfficeData } from "../hooks/useOfficeData";
import "../styles/fleetPage.css";

type View = "vehicle" | "driver" | "vendor-driver";
const PAGE_OF = { vehicle: "vehicles", driver: "drivers", "vendor-driver": "vendor-drivers" } as const;

/**
 * Fleet: vehicles and drivers on one page, as on the partner app's Fleet screen. One "+ Add" menu adds a vehicle, a temporary
 * vehicle, a Nesam driver or a Fleet driver; one Review per record holds its papers and the approval decision; the
 * Verification queue (renewals too), the KYC desk and Activity & ratings open here, not from the menu. Drivers are split into Nesam Drivers and
 * Fleet Drivers; each list is the same registry (add, swap, view, review) as on its own page.
 */
export default function Vehicles({ onOpenBooking, onNavigate, initialProfile }: { onOpenBooking: (id: string) => void; onNavigate?: (page: string, tab?: string) => void; initialProfile?: string }) {
  const [view, setView] = useState<View>("vehicle");
  const [profile, setProfile] = useState(initialProfile);
  const [desk, setDesk] = useState<null | "queue" | "kyc" | "activity">(null);
  const access = useAccess();
  const data = useOfficeData();
  const invites = useVendorInvites(true);

  // A staff ID sees only the driver lists it may open on their own pages.
  const own = canAccessPage(access, "drivers");
  const fleet = canAccessPage(access, "vendor-drivers");
  const signedUp = new Set(data.drivers.map((d) => last10(d.phone || "")));
  const ownCount = data.drivers.filter((d) => !d.vendorId).length;
  const fleetCount = data.drivers.filter((d) => !!d.vendorId).length + invites.filter((i) => !signedUp.has(last10(i.phone || i.id))).length;
  const waiting = data.vehicles.filter((v) => approvalOf("vehicle", v as never) !== "Approved").length + data.drivers.filter((d) => approvalOf(d.vendorId ? "vendor-driver" : "driver", d as never) !== "Approved").length;
  const back = <Button icon="arrow-left" onClick={() => setDesk(null)}>Back to Fleet</Button>;
  if (desk === "queue") return <Verification onBack={() => setDesk(null)} />;
  if (desk === "kyc") return <div><div className="ds-page-body" style={{ paddingBottom: 0 }}>{back}</div><DriverKycDesk /></div>;
  if (desk === "activity") return <div className="ds-page-body"><PageHeader title="Activity & Ratings" actions={back} /><DriverActivityBoard onOpen={(id) => { setProfile(id); setView("driver"); setDesk(null); }} /></div>;
  const go = (v: View) => { setProfile(undefined); setView(v); };
  const pill = (v: View, icon: IconName, label: string, count: number) => (
    <button type="button" role="tab" aria-selected={view === v} onClick={() => go(v)}><i aria-hidden="true"><Icon name={icon} size={17} /></i><span>{label}</span><b>{count}</b></button>
  );

  // One bar: Vehicles, then the two kinds of driver.
  const switcher = (own || fleet) && (
    <div className="prg-fleet">
      <div role="tablist" aria-label="Fleet">
        {pill("vehicle", "car-front", "Vehicles", data.vehicles.length)}
        {own && pill("driver", "user-round-check", "Nesam Drivers", ownCount)}
        {fleet && pill("vendor-driver", "users-round", "Fleet Drivers", fleetCount)}
      </div>
    </div>
  );

  return (
    <PartnerRegistry key={`${view}:${profile ?? ""}`} kind={view} initialProfile={profile} switcher={switcher}
      aside={<>
        {canAccessPage(access, "verification") && <Button variant="ghost" icon="file-check-2" onClick={() => setDesk("queue")}>Verification queue{waiting ? ` (${waiting})` : ""}</Button>}
        {view === "driver" && own && <><Button variant="ghost" icon="star" onClick={() => setDesk("activity")}>Activity &amp; ratings</Button><Button variant="ghost" icon="scan-text" onClick={() => setDesk("kyc")}>KYC review desk</Button></>}
      </>}
      hideExport={!canExportFrom(access, PAGE_OF[view])} onOpenBooking={onOpenBooking}
      onNavigate={(page, tab) => {
        // "Open that vehicle" from a driver row stays on this page.
        if (page === "vehicles" && tab?.startsWith("profile:")) { setView("vehicle"); setProfile(tab.slice("profile:".length)); }
        else onNavigate?.(page, tab);
      }} />
  );
}
