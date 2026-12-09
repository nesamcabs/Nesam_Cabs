// Whether a Nesam Partner is shown the "Driver duties" and "Driver bidding" switches on their Profile
// (settings/vendor_card_visibility, written by the office). `duties` / `bidding` are the general choice for every partner
// (shown unless false); `vendors.{id}.duties|bidding` is one partner's own choice and wins over the general one.
// Hidden means the partner cannot change it: Driver bidding is then off for their drivers (they cannot give the consent it
// needs); Driver duties keeps whatever the partner last chose. Copies: admin/src/domain, vendor/src/utils, driver/src/utils;
// change them together. Pure.
export type VendorCard = 'duties' | 'bidding';

export interface VendorCardSettings {
  duties?: unknown;
  bidding?: unknown;
  vendors?: Record<string, { duties?: unknown; bidding?: unknown } | undefined>;
}

/** One partner's own choice for a card, or null while they follow the general one. */
export function ownCard(s: VendorCardSettings | null | undefined, vendorId: string, card: VendorCard): boolean | null {
  const own = s?.vendors?.[vendorId]?.[card];
  return typeof own === 'boolean' ? own : null;
}

/** Whether this partner is shown the card. */
export function cardShown(s: VendorCardSettings | null | undefined, vendorId: string, card: VendorCard): boolean {
  return ownCard(s, vendorId, card) ?? s?.[card] !== false;
}
