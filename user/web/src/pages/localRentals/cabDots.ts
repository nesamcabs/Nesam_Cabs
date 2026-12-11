// The nearby drivers drawn on the Local Rentals map: a small top-down car, auto or bike (fixed artwork, no rider data in it),
// turned to a steady angle worked out from its position so the map looks like traffic rather than a grid.
import type { NearbyDot, NearbyKind } from '@/lib/nearbyDrivers';

const SVG: Record<NearbyKind, string> = {
  cab:
    // NESAM Cabs: the office's own top-view photo of a white sedan, nose up. The logo badge is laid on its roof by cabDotHtml.
    '<img src="/nesam/cab-top.png?v=2" width="18" height="37" alt="" draggable="false">',
  auto:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 32" width="38" height="61" aria-hidden="true">' +
    '<path d="M10 1.5c4 0 7 3 7 7V28a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 3 28V8.5c0-4 3-7 7-7z" fill="#facc15" stroke="#14171c" stroke-width="1.3"/>' +
    '<rect x="4.6" y="11" width="10.8" height="17" rx="2.5" fill="#1e293b"/>' +
    '<path d="M6 8Q10 5.5 14 8L13.5 10.5Q10 9.2 6.5 10.5Z" fill="#f9dcdd"/>' +
    '<rect x="4.6" y="25" width="10.8" height="3" fill="#16a34a"/>' +
    '</svg>',
  bike:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 30" width="24" height="60" aria-hidden="true">' +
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

/** The roof is this far behind the middle of the picture (px at the size drawn), so the logo has to follow the car's turn. */
const ROOF_BACK = 1.9;

/** Where the roof is once the car is turned: the logo's shift from the marker's centre. */
const roofShift = (deg: number) => {
  const a = (deg * Math.PI) / 180;
  return `translate(${(-Math.sin(a) * ROOF_BACK).toFixed(1)}px,${(Math.cos(a) * ROOF_BACK).toFixed(1)}px)`;
};

// The server rounds every position to about 100 m, so drivers standing together arrive on the same spot and would be drawn
// exactly on top of each other (two drivers looking like one).
const TOGETHER = 0.0015; // degrees, about 160 m
const together = (a: NearbyDot, b: NearbyDot) => Math.abs(a.lat - b.lat) <= TOGETHER && Math.abs(a.lng - b.lng) <= TOGETHER;
const GAP_X = 32;
const GAP_Y = 64;
// Cabs are drawn smaller than autos and bikes, so a group made only of cabs stands closer together.
const CAB_GAP_X = 20;
const CAB_GAP_Y = 40;
const PER_ROW = 4;

/** How far (px) a driver is moved from their spot so that those standing together are side by side; null for one on their own. */
export function sideBySide(d: NearbyDot, all: NearbyDot[]): { x: number; y: number } | null {
  const groups: NearbyDot[][] = [];
  for (const c of all) {
    const g = groups.find((x) => together(x[0]!, c));
    if (g) g.push(c);
    else groups.push([c]);
  }
  const group = groups.find((g) => g.includes(d));
  if (!group || group.length < 2) return null;
  const i = group.indexOf(d);
  const row = Math.floor(i / PER_ROW);
  const inRow = Math.min(PER_ROW, group.length - row * PER_ROW);
  // Measured from the first one's spot, so the whole group stays together.
  const tight = group.every((c) => c.kind === 'cab');
  return { x: ((i % PER_ROW) - (inRow - 1) / 2) * (tight ? CAB_GAP_X : GAP_X), y: row * (tight ? CAB_GAP_Y : GAP_Y) };
}

/** The marker's inner HTML: fixed artwork only. The car turns; the NESAM logo on a cab's roof stays upright. */
export const cabDotHtml = (d: NearbyDot, all: NearbyDot[] = []) => {
  const move = sideBySide(d, all);
  // Standing together they are drawn upright, like parked cars, so turned ones cannot cross each other.
  const angle = move ? 0 : angleOf(d);
  const place = move ? `;transform:translate(${move.x}px,${move.y}px)` : '';
  return `<span class="lr-cabdot lr-cabdot--${d.kind}" style="--d:-${(angleOf(d) % 24) / 10}s${place}"><span class="lr-cabdot__car" style="transform:rotate(${angle}deg)">${SVG[d.kind]}</span>${
    d.kind === 'cab' ? `<img class="lr-cabdot__logo" src="/nesam/emblem.webp" alt="" width="8" height="8" draggable="false" style="transform:${roofShift(angle)}">` : ''
  }</span>`;
};
