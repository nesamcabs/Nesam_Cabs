import { useState } from "react";
import PartnerRegistry from "../components/partners/PartnerRegistry";
import { last10, useVendorInvites } from "../components/partners/VendorAddedDrivers";
import { useAccess } from "../components/AccessContext";
import { Button, Icon } from "../components/ui";
import type { IconName } from "../components/ui/Icon";
import { canAccessPage, canExportFrom } from "../config/permissions";
import { useOfficeData } from "../hooks/useOfficeData";
import VehicleDesk from "./VehicleDesk";
import "../styles/fleetPage.css";

type View = "vehicle" | "driver" | "vendor-driver";
const PAGE_OF = { vehicle: "vehicles", driver: "drivers", "vendor-driver": "vendor-drivers" } as const;

/**
 * Fleet: vehicles and drivers on one page, as on the partner app's Fleet screen. Drivers are split into Nesam Drivers and
 * Fleet Drivers; each list is the same registry (add, swap, view, review) as on its own page. The previous Fleet desk stays
 * one click away.
 */
export default function Vehicles({ onOpenBooking, onNavigate, initialProfile }: { onOpenBooking: (id: string) => void; onNavigate?: (page: string, tab?: string) => void; initialProfile?: string }) {
  const [desk, setDesk] = useState(false);
  const [view, setView] = useState<View>("vehicle");
  const [profile, setProfile] = useState(initialProfile);
  const access = useAccess();
  const data = useOfficeData();
  const invites = useVendorInvites(true);

  if (desk) {
    return (
      <div>
        <div className="ds-page-body" style={{ paddingBottom: 0 }}><Button icon="arrow-left" onClick={() => setDesk(false)}>Back to Fleet</Button></div>
        <VehicleDesk />
      </div>
    );
  }

  // A staff ID sees only the driver lists it may open on their own pages.
  const own = canAccessPage(access, "drivers");
  const fleet = canAccessPage(access, "vendor-drivers");
  const signedUp = new Set(data.drivers.map((d) => last10(d.phone || "")));
  const ownCount = data.drivers.filter((d) => !d.vendorId).length;
  const fleetCount = data.drivers.filter((d) => !!d.vendorId).length + invites.filter((i) => !signedUp.has(last10(i.phone || i.id))).length;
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
      hideExport={!canExportFrom(access, PAGE_OF[view])} onOpenBooking={onOpenBooking}
      onNavigate={(page, tab) => {
        // "Open that vehicle" from a driver row stays on this page.
        if (page === "vehicles" && tab?.startsWith("profile:")) { setView("vehicle"); setProfile(tab.slice("profile:".length)); }
        else onNavigate?.(page, tab);
      }}
      aside={view === "vehicle" ? <Button variant="ghost" icon="car-front" onClick={() => setDesk(true)}>Fleet desk</Button> : undefined} />
  );
}
