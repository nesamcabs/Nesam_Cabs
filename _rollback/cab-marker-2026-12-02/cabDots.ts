// The nearby drivers drawn on the Local Rentals map: a small top-down car, auto or bike (fixed artwork, no rider data in it),
// turned to a steady angle worked out from its position so the map looks like traffic rather than a grid.
import type { NearbyDot, NearbyKind } from '@/lib/nearbyDrivers';

const SVG: Record<NearbyKind, string> = {
  cab:
    // NESAM Cabs: a realistic top-down white sedan in NESAM livery: the logo's black road with a red centre line on the hood and
    // boot, red mirrors and wheel centres, a white outline. The logo badge is laid on the roof's centre by cabDotHtml.
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 120" width="50" height="100" aria-hidden="true">' +
    '<defs>' +
    '<linearGradient id="ncB" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#b9c1cc"/><stop offset=".2" stop-color="#f1f4f8"/><stop offset=".5" stop-color="#fff"/><stop offset=".8" stop-color="#f1f4f8"/><stop offset="1" stop-color="#b9c1cc"/></linearGradient>' +
    '<linearGradient id="ncG" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#3b4857"/><stop offset="1" stop-color="#0f151d"/></linearGradient>' +
    '<linearGradient id="ncR" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#dfe4ea"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#dfe4ea"/></linearGradient>' +
    '</defs>' +
    // wheels, then the body over them
    '<g fill="#14171c"><rect x="3.4" y="15" width="8" height="21" rx="3"/><rect x="48.6" y="15" width="8" height="21" rx="3"/><rect x="3.4" y="84" width="8" height="21" rx="3"/><rect x="48.6" y="84" width="8" height="21" rx="3"/></g>' +
    '<g fill="#d3202a"><rect x="5.6" y="20" width="3.6" height="11" rx="1.6"/><rect x="50.8" y="20" width="3.6" height="11" rx="1.6"/><rect x="5.6" y="89" width="3.6" height="11" rx="1.6"/><rect x="50.8" y="89" width="3.6" height="11" rx="1.6"/></g>' +
    // a white outline all round, so the car stands out on any map colour
    '<path d="M30 3.5C42.5 3.5 49 7.6 50.6 17.5L52.2 36C53.2 50 53.2 72 52.2 88L50.6 103C49 112.4 42.5 116.5 30 116.5S11 112.4 9.4 103L7.8 88C6.8 72 6.8 50 7.8 36L9.4 17.5C11 7.6 17.5 3.5 30 3.5Z" fill="#fff" stroke="#fff" stroke-width="3.4" stroke-linejoin="round"/>' +
    '<path d="M30 3.5C42.5 3.5 49 7.6 50.6 17.5L52.2 36C53.2 50 53.2 72 52.2 88L50.6 103C49 112.4 42.5 116.5 30 116.5S11 112.4 9.4 103L7.8 88C6.8 72 6.8 50 7.8 36L9.4 17.5C11 7.6 17.5 3.5 30 3.5Z" fill="url(#ncB)" stroke="#a9b1bd" stroke-width=".9"/>' +
    // mirrors
    '<ellipse cx="5.2" cy="40" rx="3.6" ry="2.6" fill="#d3202a" stroke="#8f1015" stroke-width=".7"/><ellipse cx="54.8" cy="40" rx="3.6" ry="2.6" fill="#d3202a" stroke="#8f1015" stroke-width=".7"/>' +
    // hood and boot: grille slit, creases, soft shine
    '<path d="M23 6.4Q30 4.6 37 6.4" fill="none" stroke="#6b7480" stroke-width="1.3" stroke-linecap="round"/>' +
    '<ellipse cx="19.5" cy="22" rx="4.6" ry="8.5" fill="#fff" opacity=".6"/>' +
    // the NESAM road: a black ribbon with a red centre line down the hood and the boot, like the road in the logo
    '<path d="M26 9.5 34 9.5 37 31.5 23 31.5Z" fill="#14171c"/><path d="M30 11.5V30" stroke="#e5252e" stroke-width="1.3" stroke-dasharray="3.4 2.4"/>' +
    '<path d="M24 92.5 36 92.5 34.4 112 25.6 112Z" fill="#14171c"/><path d="M30 94.5V110" stroke="#e5252e" stroke-width="1.3" stroke-dasharray="3.4 2.4"/>' +
    // head and tail lights
    '<path d="M11.6 14.5Q13.6 9.4 19.6 8.4L20.6 12.6Q15.6 13.6 12.8 18Z" fill="#fff6c8" stroke="#9aa3af" stroke-width=".6"/><path d="M48.4 14.5Q46.4 9.4 40.4 8.4L39.4 12.6Q44.4 13.6 47.2 18Z" fill="#fff6c8" stroke="#9aa3af" stroke-width=".6"/>' +
    '<path d="M11.6 105.5Q13.6 110.6 19.6 111.6L20.6 107.4Q15.6 106.4 12.8 102Z" fill="#e5252e" stroke="#9b1c22" stroke-width=".6"/><path d="M48.4 105.5Q46.4 110.6 40.4 111.6L39.4 107.4Q44.4 106.4 47.2 102Z" fill="#e5252e" stroke="#9b1c22" stroke-width=".6"/>' +
    // windscreen (with reflection), side glass, rear screen
    '<path d="M15.5 33Q30 25.5 44.5 33L47.4 48.5Q30 44.4 12.6 48.5Z" fill="url(#ncG)"/><path d="M19.5 33.6 26.5 31.6 22.5 46.6 15.8 47.4Z" fill="#fff" opacity=".2"/>' +
    '<rect x="10.4" y="51" width="3.2" height="20" rx="1.6" fill="#1b222c" opacity=".85"/><rect x="46.4" y="51" width="3.2" height="20" rx="1.6" fill="#1b222c" opacity=".85"/>' +
    '<path d="M17 77Q30 80.6 43 77L45.4 90.4Q30 95 14.6 90.4Z" fill="url(#ncG)"/>' +
    // roof
    '<rect x="13.4" y="47.5" width="33.2" height="29" rx="9" fill="url(#ncR)" stroke="#cfd5dd" stroke-width=".7"/>' +
    '</svg>',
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

/** The marker's inner HTML: fixed artwork only. The car turns; the NESAM logo on a cab's roof stays upright. */
export const cabDotHtml = (d: NearbyDot) =>
  `<span class="lr-cabdot lr-cabdot--${d.kind}" style="--d:-${(angleOf(d) % 24) / 10}s"><span class="lr-cabdot__car" style="transform:rotate(${angleOf(d)}deg)">${SVG[d.kind]}</span>${
    d.kind === 'cab' ? '<img class="lr-cabdot__logo" src="/nesam/emblem.webp" alt="" width="27" height="27" draggable="false">' : ''
  }</span>`;
