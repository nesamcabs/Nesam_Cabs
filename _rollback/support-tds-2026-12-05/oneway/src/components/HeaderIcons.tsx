import { useId } from 'react';

/** Full-colour flat icons for the phone header buttons (Help, My trips, Notifications), in the same two-tone style as the map
 *  icon on the location buttons: each shape is split into a lighter left half and a deeper right half. Fixed colours. */
type P = { size?: number };
const base = (size: number, cls: string, viewBox = '0 0 24 24') => ({ viewBox, width: size, height: size, className: `hdr-icon ${cls}`, 'aria-hidden': true, focusable: false });

/** Support: a blue headset with cushioned ear cups and a red-tipped microphone. */
export function HeadsetIcon({ size = 22 }: P) {
  return (
    <svg {...base(size, 'hdr-icon--headset')}>
      <path d="M4.6 14v-2.4a7.4 7.4 0 0 1 14.8 0V14" fill="none" stroke="#0a6a34" strokeWidth="2.1" strokeLinecap="round" />
      <rect x="2.6" y="12.4" width="4.8" height="7.2" rx="2.1" fill="#12a357" />
      <rect x="16.6" y="12.4" width="4.8" height="7.2" rx="2.1" fill="#0d8a45" />
      <rect x="5.7" y="13.6" width="1.7" height="4.8" rx="0.85" fill="#cdebd9" />
      <rect x="16.6" y="13.6" width="1.7" height="4.8" rx="0.85" fill="#9dd4b3" />
      <path d="M19 19.6c0 1.6-1.6 2.5-4 2.5h-1.4" fill="none" stroke="#0a6a34" strokeWidth="1.6" strokeLinecap="round" />
      <rect x="10.6" y="20.9" width="3.4" height="2.4" rx="1.2" fill="#ef4444" />
    </svg>
  );
}

/** My trips: a yellow ride ticket with notched sides, a perforated stub and a little route (green start, red drop) printed on it. */
export function TicketIcon({ size = 22 }: P) {
  return (
    <svg {...base(size, 'hdr-icon--ticket', '1.6 2.6 20.8 18.8')}>
      <path d="M2.5 6.2H15v11.6H2.5v-3.4a2.4 2.4 0 0 0 0-4.8z" fill="#fcc419" />
      <path d="M15 6.2h6.5v3.4a2.4 2.4 0 0 0 0 4.8v3.4H15z" fill="#f59f00" />
      <path d="M15 7.4v1.6M15 11.2v1.6M15 15v1.6" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M6.3 10c2.3 0 1.9 4.2 5 4.2" fill="none" stroke="#0d8a45" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="6.1" cy="10" r="1.35" fill="#16a34a" />
      <circle cx="11.4" cy="14.2" r="1.35" fill="#ef4444" />
      <path d="M18.3 10.1l.6 1.3 1.4.2-1 1 .2 1.4-1.2-.7-1.2.7.2-1.4-1-1 1.4-.2z" fill="#fff" />
    </svg>
  );
}

/** Notifications: a two-tone gold bell with a darker rim and clapper. The `.hdr-icon__bell` group swings when something is unread. */
export function BellIcon({ size = 22 }: P) {
  return (
    <svg {...base(size, 'hdr-icon--bell')}>
      <g className="hdr-icon__bell">
        <path d="M12 2.6a1.5 1.5 0 0 0-1.5 1.5v.6A6.2 6.2 0 0 0 5.8 10.8v4.5L4.2 17.6H12z" fill="#fcc419" />
        <path d="M12 2.6a1.5 1.5 0 0 1 1.5 1.5v.6a6.2 6.2 0 0 1 4.7 6.1v4.5l1.6 2.3H12z" fill="#f59f00" />
        <rect x="3.4" y="16.9" width="17.2" height="2.2" rx="1.1" fill="#e67700" />
        <path d="M9.6 19.4a2.4 2.4 0 0 0 4.8 0z" fill="#b35c00" />
        <ellipse cx="9.2" cy="9.6" rx="1" ry="2.2" fill="#fff" opacity="0.45" transform="rotate(18 9.2 9.6)" />
      </g>
    </svg>
  );
}

/* ── Sticker icons for the header (Help, My bookings, Notifications) ─────────────────────────────────────────────
   One set in the app theme: the brand blue gradient (--brand-gradient) for the main shape, a dark ink outline (--ink) so
   each shape stands out clearly on the white header, white / light brand-tint details, and the brand blue (--brand) for
   accents. Drawn on a 48-unit grid so the detail stays crisp at header size.
   Gradient ids are unique per copy: the header renders a desktop copy too (hidden on phones, and first in the page), and a
   shared id would point the phone copy at that hidden gradient, which does not paint, so the shape would show empty. */
const INK = '#0f1713';
const BRAND = '#0d8a45';
/** Each header button has a colour of its own: Help teal, My bookings violet, Notifications warm gold. */
type Palette = { fill: [string, string, string]; ink: string; accent: string; tint: string };
const HELP: Palette = { fill: ['#2dd4bf', '#0d9488', '#0f766e'], ink: '#083f3b', accent: '#0d9488', tint: '#ccfbf1' };
const BOOKING: Palette = { fill: ['#a78bfa', '#7c3aed', '#5b21b6'], ink: '#2e1065', accent: '#7c3aed', tint: '#ede9fe' };
const BELL: Palette = { fill: ['#ffd54a', '#f59e0b', '#ea580c'], ink: '#6b2d06', accent: '#ea7a0c', tint: '#ffedd5' };
const BrandFill = ({ id, c }: { id: string; c: Palette }) => (
  <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stopColor={c.fill[0]} />
    <stop offset="0.55" stopColor={c.fill[1]} />
    <stop offset="1" stopColor={c.fill[2]} />
  </linearGradient>
);
const TintFill = ({ id, c }: { id: string; c: Palette }) => (
  <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stopColor="#ffffff" />
    <stop offset="1" stopColor={c.tint} />
  </linearGradient>
);

/** Help: a white chat bubble with three teal dots, and a teal phone handset in front of it. */
export function SupportChatIcon({ size = 34 }: P) {
  const uid = useId();
  const b = `${uid}sup-b`;
  const t = `${uid}sup-t`;
  return (
    <svg {...base(size, 'hdr-icon--support', '-1.95 0.45 51 51')}>
      <defs>
        <BrandFill id={b} c={HELP} />
        <TintFill id={t} c={HELP} />
      </defs>
      <path d="M25 7.5h11a9.5 9.5 0 0 1 0 19h-5l-6.6 5.4.7-5.5A9.5 9.5 0 0 1 25 7.5z" fill={`url(#${t})`} stroke={HELP.ink} strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="25" cy="17" r="2.1" fill={HELP.accent} />
      <circle cx="30.5" cy="17" r="2.1" fill={HELP.accent} />
      <circle cx="36" cy="17" r="2.1" fill={HELP.accent} />
      <g transform="translate(-1 17) scale(1.25)">
        <path
          d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"
          fill={`url(#${b})`}
          stroke={HELP.ink}
          strokeWidth="1.76"
          strokeLinejoin="round"
        />
        <ellipse cx="5.4" cy="5.6" rx="0.9" ry="1.9" fill="#fff" opacity="0.65" transform="rotate(-24 5.4 5.6)" />
        <path d="M6.6 11.6c1.4 2.4 3.4 4.4 5.8 5.8" fill="none" stroke="#fff" strokeOpacity="0.4" strokeWidth="1.1" strokeLinecap="round" />
      </g>
    </svg>
  );
}

/** My bookings: a booking calendar — white page, violet header band with two white rings, and a large "confirmed"
 *  tick. Framed so it sits dead centre at the same visual size as the icons beside it. */
export function BookingIcon({ size = 34 }: P) {
  const uid = useId();
  const band = `${uid}book-band`;
  const page = `${uid}book-page`;
  return (
    <svg {...base(size, 'hdr-icon--booking', '-0.5 -1.3 49 49')}>
      <defs>
        <BrandFill id={band} c={BOOKING} />
        <TintFill id={page} c={BOOKING} />
      </defs>
      <rect x="7" y="9" width="34" height="32" rx="7" fill={`url(#${page})`} stroke={BOOKING.ink} strokeWidth="2.4" />
      <path d="M8.2 20v-4c0-3.2 2.6-5.8 5.8-5.8h20c3.2 0 5.8 2.6 5.8 5.8v4z" fill={`url(#${band})`} />
      <path d="M7 20h34" stroke={BOOKING.ink} strokeWidth="1.8" />
      <rect x="13.6" y="5" width="4.6" height="10" rx="2.3" fill="#fff" stroke={BOOKING.ink} strokeWidth="1.8" />
      <rect x="29.8" y="5" width="4.6" height="10" rx="2.3" fill="#fff" stroke={BOOKING.ink} strokeWidth="1.8" />
      <path d="M16.2 30.4l5.4 5.4 10.4-10.6" fill="none" stroke={BOOKING.accent} strokeWidth="4.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Notifications: an upright gold bell with a white band, a light clapper and orange sound waves either side.
 *  The `.hdr-icon__bell` group swings when something is unread (the waves stay still). */
export function BellRingIcon({ size = 34 }: P) {
  const uid = useId();
  const body = `${uid}bell-body`;
  const t = `${uid}bell-t`;
  return (
    <svg {...base(size, 'hdr-icon--bell', '1 0.25 46 46')}>
      <defs>
        <BrandFill id={body} c={BELL} />
        <TintFill id={t} c={BELL} />
      </defs>
      <path d="M9.2 10.8C7.4 12.8 6.4 15.6 6.4 18.6M38.8 10.8c1.8 2 2.8 4.8 2.8 7.8" fill="none" stroke={BELL.accent} strokeWidth="2.8" strokeLinecap="round" />
      <g className="hdr-icon__bell">
        <circle cx="24" cy="38.2" r="3.4" fill={`url(#${t})`} stroke={BELL.ink} strokeWidth="2" />
        <circle cx="24" cy="7.6" r="2.6" fill={`url(#${body})`} stroke={BELL.ink} strokeWidth="2" />
        <path
          d="M24 9.6c-6.6 0-11 5-11 11.6v7.4l-3.2 4c-.7.9-.1 2.2 1 2.2h26.4c1.1 0 1.7-1.3 1-2.2l-3.2-4v-7.4c0-6.6-4.4-11.6-11-11.6z"
          fill={`url(#${body})`}
          stroke={BELL.ink}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path d="M13.8 29.4h20.4" stroke="#fff" strokeOpacity="0.75" strokeWidth="1.4" strokeLinecap="round" />
        <ellipse cx="18.6" cy="19.4" rx="1.5" ry="4.4" fill="#fff" opacity="0.5" transform="rotate(14 18.6 19.4)" />
      </g>
    </svg>
  );
}

/** Menu (opens the side drawer): three crisp left-aligned bars in ink, the middle one shorter and in the brand blue.
 *  On hover the middle bar slides out to full length (header-icons.css). */
export function MenuIcon({ size = 26 }: P) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className="menu-icon" aria-hidden="true" focusable="false" fill="none" strokeWidth="2.3" strokeLinecap="round">
      <path d="M4 6.5h16" stroke={INK} />
      <path className="menu-icon__mid" d="M4 12h10" stroke={BRAND} />
      <path d="M4 17.5h13" stroke={INK} />
    </svg>
  );
}
