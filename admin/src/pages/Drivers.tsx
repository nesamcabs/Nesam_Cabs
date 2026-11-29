import { useState } from "react";
import PartnerRegistry from "../components/partners/PartnerRegistry";
import { DriverActivityBoard } from "../components/priority/DriverActivity";
import { Button, PageHeader } from "../components/ui";
import DriverKycDesk from "./DriverKycDesk";

/** Driver Partners: the Master Admin registry; the previous KYC review desk and Activity & Ratings stay one click away. */
export default function Drivers({ onOpenBooking, onNavigate, initialProfile }: { onOpenBooking: (id: string) => void; onNavigate?: (page: string, tab?: string) => void; initialProfile?: string }) {
  const [view, setView] = useState<"registry" | "kyc" | "activity">("registry");
  const [profile, setProfile] = useState<string | undefined>(initialProfile);
  if (view === "kyc") {
    return (
      <div>
        <div className="ds-page-body" style={{ paddingBottom: 0 }}><Button icon="arrow-left" onClick={() => setView("registry")}>Back to Driver Partners</Button></div>
        <DriverKycDesk />
      </div>
    );
  }
  if (view === "activity") {
    return (
      <div className="ds-page-body">
        <PageHeader title="Activity & Ratings" actions={<Button icon="arrow-left" onClick={() => setView("registry")}>Back to Driver Partners</Button>} />
        <DriverActivityBoard onOpen={(id) => { setProfile(id); setView("registry"); }} />
      </div>
    );
  }
  return (
    <PartnerRegistry key={profile ?? "list"} kind="driver" initialProfile={profile} onOpenBooking={onOpenBooking} onNavigate={onNavigate}
      aside={<><Button variant="ghost" icon="star" onClick={() => setView("activity")}>Activity &amp; Ratings</Button><Button variant="ghost" icon="scan-text" onClick={() => setView("kyc")}>KYC review desk</Button></>} />
  );
}
