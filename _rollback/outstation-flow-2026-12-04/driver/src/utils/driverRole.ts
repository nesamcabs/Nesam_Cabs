// Mirrors functions/src/domain/driverRole.ts: an Owner-cum-Driver (independent, owns and
// drives their own vehicle) or a Vendor Driver (works under a fleet Vendor). The only signal
// for this is whether the driver profile's vendorId is set.

export type DriverRole = 'owner' | 'vendor_driver';

export function driverRoleOf(d: { vendorId?: string | null }): DriverRole {
  return d.vendorId ? 'vendor_driver' : 'owner';
}

export const isOwnerDriver = (d: { vendorId?: string | null }): boolean => driverRoleOf(d) === 'owner';
export const isVendorDriver = (d: { vendorId?: string | null }): boolean => driverRoleOf(d) === 'vendor_driver';

/** Whether an offer is for this kind of driver: the office may send a duty to owner drivers only, or vendor drivers only. */
export const offeredToDriver = (driver: { vendorId?: string | null }, offer: { driverGroup?: string }): boolean =>
  !offer.driverGroup || offer.driverGroup === (driver.vendorId ? 'fleet' : 'owner');

/**
 * Both kinds of driver accept a duty directly, except that a Vendors-only duty is never a vendor driver's to take: it reaches
 * them when their vendor assigns it. (The server enforces this; a vendor driver is not even listed one.)
 */
export const takesDirectly = (driver: { vendorId?: string | null }, offer: { audience?: string }): boolean => !driver.vendorId || offer.audience !== 'vendors';
