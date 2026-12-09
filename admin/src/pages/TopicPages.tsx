// Master Settings → one tab per topic (9 Dec): the settings that were spread over several pages, shown together. Each box is
// the same component as before and keeps its own saving; only where it is shown changed. Each part keeps the right it needed
// before (config/permissions.ts), and its id still opens it (Find a Setting, old shortcuts).
import type { ReactNode } from "react";
import { useAccess } from "../components/AccessContext";
import { canAccessPage } from "../config/permissions";
import BulkWallet from "../components/BulkWallet";
import DeviceRulesCard from "../components/DeviceRulesCard";
import DispatchRulesCard from "../components/DispatchRulesCard";
import DriverSelfieSettings from "../components/DriverSelfieSettings";
import DutyVisibility from "../components/DutyVisibility";
import VendorCardSwitches from "../components/VendorCardSwitches";
import VendorSignupSwitch from "../components/VendorSignupSwitch";
import HillStationRulesCard from "../components/HillStationRulesCard";
import ServiceAvailabilityCard from "../components/ServiceAvailabilityCard";
import OperationsSettingsCard from "../components/OperationsSettingsCard";
import RuleGroupsCard from "../components/RuleGroupsCard";
import PriorityDispatchSettings from "../components/priority/PriorityDispatchSettings";
import Locations from "./Locations";
import SecurityDeposit from "./SecurityDeposit";
import Settings from "./Settings";
import { SwitchSheet } from "./Updates";

interface Part { id: string; node: ReactNode }

/** One topic tab: its boxes one under another, starting clear of the pinned tab row. */
const TOPIC = "flex flex-col gap-4 pt-3";

/** The parts this admin may open, one under another. */
function Topic({ parts }: { parts: Part[] }) {
  const access = useAccess();
  return (
    <div className="flex flex-col gap-4">
      {parts.filter((p) => canAccessPage(access, p.id)).map((p) => <div key={p.id} id={`hubpart-${p.id}`} className="flex flex-col gap-4">{p.node}</div>)}
    </div>
  );
}

/** The chosen switches this admin may open, in one sheet with one Save. */
function Switches({ ids }: { ids: string[] }) {
  const access = useAccess();
  const mine = ids.filter((id) => canAccessPage(access, id));
  return mine.length ? <SwitchSheet ids={mine} /> : null;
}

export function CompanyTopic() {
  const access = useAccess();
  return (
    <div className={TOPIC}>
      {canAccessPage(access, "settings") ? <div id="hubpart-settings" className="[&>.set-page]:!p-0 [&_.set-sheet]:!min-h-0"><Settings /></div> : null}
      <Switches ids={["updates-support", "updates-sos"]} />
    </div>
  );
}

export function DepositTopic() {
  const access = useAccess();
  return (
    <div className={TOPIC}>
      <Switches ids={["updates-deposit"]} />
      {canAccessPage(access, "security-deposit") ? <div id="hubpart-security-deposit" className="[&>div]:!px-0 [&>div]:!pt-0"><SecurityDeposit /></div> : null}
    </div>
  );
}

export function DispatchTopic() {
  return (
    <div className={TOPIC}><Topic parts={[
      { id: "dispatch-visibility", node: <><DutyVisibility /><VendorCardSwitches /><VendorSignupSwitch /></> },
      { id: "dispatch-priority", node: <><PriorityDispatchSettings /><DispatchRulesCard part="release" /></> },
      { id: "dispatch-rules", node: <><DispatchRulesCard /><OperationsSettingsCard part="alerts" /><RuleGroupsCard titles={["Local duty and ringing"]} /></> },
    ]} /></div>
  );
}

export function MoneyTopic() {
  const access = useAccess();
  return (
    <div className={TOPIC}>
      <Topic parts={[{ id: "money-rules", node: <><RuleGroupsCard titles={["Money"]} /><DispatchRulesCard part="settlement" /></> }]} />
      <Switches ids={["updates-tds", "updates-ledger", "updates-commission", "updates-pay"]} />
      {canAccessPage(access, "updates-bulk") ? <div id="hubpart-updates-bulk"><BulkWallet /></div> : null}
    </div>
  );
}

export function VerificationTopic() {
  return (
    <div className={TOPIC}>
      <Topic parts={[
        { id: "verify-selfie", node: <DriverSelfieSettings /> },
        { id: "verify-phone", node: <><OperationsSettingsCard part="security" /><DeviceRulesCard /><RuleGroupsCard titles={["Documents"]} /></> },
      ]} />
      <Switches ids={["updates-expiry", "updates-phones", "updates-photos"]} />
    </div>
  );
}

export function AreaTopic() {
  return (
    <div className={TOPIC}>
      <Topic parts={[{ id: "area-services", node: <ServiceAvailabilityCard /> }]} />
      <Switches ids={["updates-area", "updates-pause"]} />
      <Topic parts={[{ id: "area-hills", node: <HillStationRulesCard /> }, { id: "locations", node: <Locations /> }]} />
    </div>
  );
}
