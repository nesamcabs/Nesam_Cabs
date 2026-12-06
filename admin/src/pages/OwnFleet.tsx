import Attendance from "../components/ownFleet/Attendance";
import Cash from "../components/ownFleet/Cash";
import Payroll from "../components/ownFleet/Payroll";
import Roster from "../components/ownFleet/Roster";
import { useOwnFleet } from "../components/ownFleet/useOwnFleet";
import VehicleCost from "../components/ownFleet/VehicleCost";

export type OwnFleetSection = "roster" | "payroll" | "attendance" | "cash" | "cost";

/**
 * Sidebar → Updates → NESAM Own Fleet, Own Payroll, Own Attendance, Cash Handover, Vehicle Cost: the company's own
 * drivers and vehicles, managed as one vendor account. Each page is its own menu row; they share the same data.
 */
export default function OwnFleetPage({ section }: { section: OwnFleetSection }) {
  const fleet = useOwnFleet({ bookings: true });
  switch (section) {
    case "payroll": return <Payroll fleet={fleet} />;
    case "attendance": return <Attendance fleet={fleet} />;
    case "cash": return <Cash fleet={fleet} />;
    case "cost": return <VehicleCost fleet={fleet} />;
    default: return <Roster fleet={fleet} />;
  }
}
