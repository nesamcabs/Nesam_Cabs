// The nearby drivers drawn on the Local Rentals map: a small top-down car, auto or bike (fixed artwork, no rider data in it),
// turned to a steady angle worked out from its position so the map looks like traffic rather than a grid.
import type { NearbyDot, NearbyKind } from '@/lib/nearbyDrivers';

const SVG: Record<NearbyKind, string> = {
  cab:
    // People Taxi: yellow car, cobalt roof with a white P.
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 48" width="22" height="38" aria-hidden="true">' +
    '<path d="M3.4 11.5v6M24.6 11.5v6M3.4 33v6M24.6 33v6" stroke="#0c1b3d" stroke-width="3.2" stroke-linecap="round"/>' +
    '<path d="M4.4 18.2 1.6 19.8M23.6 18.2l2.8 1.6" stroke="#0c1b3d" stroke-width="2.2" stroke-linecap="round"/>' +
    '<path d="M14 2C20.2 2 23.4 4.8 23.8 10.2L24.4 18V38.4C24.4 43.2 20.8 46 14 46S3.6 43.2 3.6 38.4V18L4.2 10.2C4.6 4.8 7.8 2 14 2Z" fill="#ffc53d" stroke="#fff" stroke-width="1.8"/>' +
    '<path d="M14 3.4C8.6 3.4 5.9 5.8 5.6 10.4L5 18V38.4C5 42.2 7.9 44.5 14 44.6Z" fill="#fff" opacity=".14"/>' +
    '<path d="M7 16.6Q14 11.8 21 16.6L19.7 21.2Q14 19.4 8.3 21.2Z" fill="#0c1b3d"/><path d="M8.3 36.4Q14 38.2 19.7 36.4L20.6 39.6Q14 43 7.4 39.6Z" fill="#0c1b3d"/>' +
    '<rect x="7.4" y="22" width="13.2" height="13.4" rx="4.4" fill="#1665e8"/>' +
    '<path d="M11.4 33V24.4H14.7a2.9 2.9 0 0 1 0 5.8H11.4" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M7.2 6.6 10.2 5M20.8 6.6 17.8 5" stroke="#fff" stroke-width="2" stroke-linecap="round"/><path d="M7.4 43h2.8M17.8 43h2.8" stroke="#ff6b6b" stroke-width="1.5" stroke-linecap="round"/>' +
    '</svg>',
  auto:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 32" width="17" height="27" aria-hidden="true">' +
    '<path d="M10 1.5c4 0 7 3 7 7V28a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 3 28V8.5c0-4 3-7 7-7z" fill="#facc15" stroke="#0f172a" stroke-width="1.3"/>' +
    '<rect x="4.6" y="11" width="10.8" height="17" rx="2.5" fill="#1e293b"/>' +
    '<path d="M6 8Q10 5.5 14 8L13.5 10.5Q10 9.2 6.5 10.5Z" fill="#bfdbfe"/>' +
    '<rect x="4.6" y="25" width="10.8" height="3" fill="#16a34a"/>' +
    '</svg>',
  bike:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 30" width="11" height="27" aria-hidden="true">' +
    '<rect x="4.5" y=".8" width="3" height="6" rx="1.5" fill="#0f172a"/><rect x="4.5" y="23" width="3" height="6.2" rx="1.5" fill="#0f172a"/>' +
    '<path d="M1 7.5h10" stroke="#0f172a" stroke-width="1.6" stroke-linecap="round"/>' +
    '<rect x="3" y="6.5" width="6" height="17" rx="3" fill="#1665e8" stroke="#0f172a" stroke-width="1"/>' +
    '<circle cx="6" cy="13.5" r="2.6" fill="#fcd34d" stroke="#0f172a" stroke-width=".8"/>' +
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
