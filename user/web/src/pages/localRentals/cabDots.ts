// The nearby drivers drawn on the Local Rentals map: a small top-down car, auto or bike (fixed artwork, no rider data in it),
// turned to a steady angle worked out from its position so the map looks like traffic rather than a grid.
import type { NearbyDot, NearbyKind } from '@/lib/nearbyDrivers';

const SVG: Record<NearbyKind, string> = {
  cab:
    // NESAM Cabs: logo-red body, charcoal roof with a gold N.
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 36" width="17" height="31" aria-hidden="true">' +
    '<path d="M2.6 12.2.6 13.6M17.4 12.2l2 1.4" stroke="#c8181f" stroke-width="1.8" stroke-linecap="round"/>' +
    '<path d="M10 1.4C14.6 1.4 17.1 3.2 17.4 7L17.8 12V29.2C17.8 32.7 15.2 34.6 10 34.6S2.2 32.7 2.2 29.2V12L2.6 7C2.9 3.2 5.4 1.4 10 1.4Z" fill="#c8181f" stroke="#fff" stroke-width="1.5"/>' +
    '<path d="M4.2 11.6Q10 8.2 15.8 11.6L14.8 15.6Q10 14.2 5.2 15.6Z" fill="#14171c"/>' +
    '<rect x="5" y="16.4" width="10" height="9.6" rx="2.6" fill="#14171c" stroke="#e5b95c" stroke-width=".7"/>' +
    '<path d="M7.7 23.9V18.5L12.3 23.9V18.5" fill="none" stroke="#e5b95c" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M5.2 27Q10 28.4 14.8 27L15.5 29.9Q10 32 4.5 29.9Z" fill="#14171c"/>' +
    '<rect x="4" y="3.4" width="3.2" height="1.7" rx=".85" fill="#fde68a"/><rect x="12.8" y="3.4" width="3.2" height="1.7" rx=".85" fill="#fde68a"/>' +
    '<rect x="4.1" y="32.1" width="2.8" height="1.2" rx=".6" fill="#ff8a80"/><rect x="13.1" y="32.1" width="2.8" height="1.2" rx=".6" fill="#ff8a80"/>' +
    '</svg>',
  auto:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 32" width="17" height="27" aria-hidden="true">' +
    '<path d="M10 1.5c4 0 7 3 7 7V28a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 3 28V8.5c0-4 3-7 7-7z" fill="#facc15" stroke="#14171c" stroke-width="1.3"/>' +
    '<rect x="4.6" y="11" width="10.8" height="17" rx="2.5" fill="#1e293b"/>' +
    '<path d="M6 8Q10 5.5 14 8L13.5 10.5Q10 9.2 6.5 10.5Z" fill="#f9dcdd"/>' +
    '<rect x="4.6" y="25" width="10.8" height="3" fill="#16a34a"/>' +
    '</svg>',
  bike:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 30" width="11" height="27" aria-hidden="true">' +
    '<rect x="4.5" y=".8" width="3" height="6" rx="1.5" fill="#14171c"/><rect x="4.5" y="23" width="3" height="6.2" rx="1.5" fill="#14171c"/>' +
    '<path d="M1 7.5h10" stroke="#14171c" stroke-width="1.6" stroke-linecap="round"/>' +
    '<rect x="3" y="6.5" width="6" height="17" rx="3" fill="#c8181f" stroke="#14171c" stroke-width="1"/>' +
    '<circle cx="6" cy="13.5" r="2.6" fill="#fcd34d" stroke="#14171c" stroke-width=".8"/>' +
    '</svg>',
};

/** A steady angle for a dot (the same place always faces the same way). */
const angleOf = (d: NearbyDot) => Math.abs(Math.round((d.lat * 7919 + d.lng * 104729) * 1000)) % 360;

export const cabDotKey = (cabs: NearbyDot[]) => cabs.map((d) => `${d.kind}:${d.lat},${d.lng}`).join('|');

/** The plain artwork for one kind, upright (the "drivers nearby" card shows it). */
export const cabArt = (kind: NearbyKind) => SVG[kind];

/** The kind most of the nearby drivers are, so the card shows a bike when only bikes are out. */
export function mostKind(cabs: NearbyDot[]): NearbyKind {
  const n: Record<NearbyKind, number> = { cab: 0, auto: 0, bike: 0 };
  for (const d of cabs) n[d.kind] += 1;
  return n.bike > n.cab && n.bike >= n.auto ? 'bike' : n.auto > n.cab && n.auto > n.bike ? 'auto' : 'cab';
}

/** The marker's inner HTML: fixed artwork only. */
export const cabDotHtml = (d: NearbyDot) => `<span class="lr-cabdot lr-cabdot--${d.kind}" style="transform:rotate(${angleOf(d)}deg)">${SVG[d.kind]}</span>`;
