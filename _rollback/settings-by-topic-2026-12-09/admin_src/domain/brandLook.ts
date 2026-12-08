/**
 * The logo and name of each booking source, as the customer website / app shows them today. One place, so every admin
 * page (booking badges, source picker, brand filters, customer chips) reads the same mark and name.
 * Files are in public/brand: People Taxi's current P symbol, One Way's current icon, and the Nesam flat line logo
 * (its round N mark is shown by cropping the left square of the line logo, see BrandLogo).
 */
import type { BookingSourceType } from "./bookingSource";

export interface BrandLook {
  id: BookingSourceType;
  name: string;
  logo: string;
  /** True when `logo` is the wide "mark + name" line logo and only its left square (the mark) should show. */
  cropMark?: boolean;
  /** The picture has empty margin around the mark; it is enlarged by this much inside its tile so the mark fills it. */
  zoom?: number;
}

export const BRAND_LOOK: Record<BookingSourceType, BrandLook> = {
  nesam: { id: "nesam", name: "Nesam Cabs", logo: "/brand/nesam-logo-line.png", cropMark: true },
  people_taxi: { id: "people_taxi", name: "People Taxi", logo: "/brand/peopletaxi-mark.png", zoom: 1.12 },
  onewaycarrentals: { id: "onewaycarrentals", name: "One Way Car Rentals", logo: "/brand/ow-icon-192.png", zoom: 1.4 },
};

/** Maps a stored brand id or a shown brand name ("people_taxi", "People Taxi", "NESAM", ...) to its look; null if it is none of the three. */
export function brandLookOf(value: string | null | undefined): BrandLook | null {
  const v = (value ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  if (!v) return null;
  if (v.includes("oneway")) return BRAND_LOOK.onewaycarrentals;
  if (v.includes("people")) return BRAND_LOOK.people_taxi;
  if (v.includes("nesam")) return BRAND_LOOK.nesam;
  return null;
}
