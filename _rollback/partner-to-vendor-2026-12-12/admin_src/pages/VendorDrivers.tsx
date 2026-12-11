import PartnerRegistry from "../components/partners/PartnerRegistry";

/** Vendor Drivers: drivers who work for a vendor (DL number is the Driver ID). */
export default function VendorDrivers({ onOpenBooking, onNavigate, initialProfile }: { onOpenBooking: (id: string) => void; onNavigate?: (page: string, tab?: string) => void; initialProfile?: string }) {
  return <PartnerRegistry kind="vendor-driver" initialProfile={initialProfile} onOpenBooking={onOpenBooking} onNavigate={onNavigate} />;
}
