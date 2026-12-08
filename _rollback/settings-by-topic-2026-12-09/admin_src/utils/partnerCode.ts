import type { Booking, Driver, Vendor } from "../types";

/**
 * The partner's ID as the partner lists show it (PartnerRegistry `rowOf`): vendor code for a
 * Nesam Partner, licence number for a driver without a partner. Empty when nobody is assigned.
 */
export function bookingPartnerCode(b: Booking, vendors: Map<string, Vendor>, drivers: Map<string, Driver>): string {
  if (b.assignedVendorId) {
    const v = vendors.get(b.assignedVendorId) as (Vendor & { vendorCode?: string }) | undefined;
    return v?.vendorCode || `NSM-VN-${b.assignedVendorId.slice(0, 6).toUpperCase()}`;
  }
  if (!b.assignedDriverId) return "";
  const d = drivers.get(b.assignedDriverId);
  return d?.licenseNumber || d?.license || b.assignedDriverId.slice(0, 12);
}
