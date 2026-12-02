import { useId } from "react";

/**
 * The People Taxi notification bell (its components/HeaderIcons.tsx), with the same shapes and colours: an upright gold
 * bell with a white band, a light clapper and orange sound waves either side. The `.hdr-bell-art__swing` group swings
 * when something is unread (the waves stay still); see styles/shellHeader.css.
 */
const INK = "#6b2d06";
const WAVE = "#ea7a0c";

export default function BellRingIcon({ size = 34 }: { size?: number }) {
  const uid = useId();
  const body = `${uid}bell-body`;
  const tint = `${uid}bell-tint`;
  return (
    <svg viewBox="1 0.25 46 46" width={size} height={size} className="hdr-bell-art shrink-0" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={body} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffd54a" />
          <stop offset="0.55" stopColor="#f59e0b" />
          <stop offset="1" stopColor="#ea580c" />
        </linearGradient>
        <linearGradient id={tint} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#ffedd5" />
        </linearGradient>
      </defs>
      <path d="M9.2 10.8C7.4 12.8 6.4 15.6 6.4 18.6M38.8 10.8c1.8 2 2.8 4.8 2.8 7.8" fill="none" stroke={WAVE} strokeWidth="2.8" strokeLinecap="round" />
      <g className="hdr-bell-art__swing">
        <circle cx="24" cy="38.2" r="3.4" fill={`url(#${tint})`} stroke={INK} strokeWidth="2" />
        <circle cx="24" cy="7.6" r="2.6" fill={`url(#${body})`} stroke={INK} strokeWidth="2" />
        <path
          d="M24 9.6c-6.6 0-11 5-11 11.6v7.4l-3.2 4c-.7.9-.1 2.2 1 2.2h26.4c1.1 0 1.7-1.3 1-2.2l-3.2-4v-7.4c0-6.6-4.4-11.6-11-11.6z"
          fill={`url(#${body})`}
          stroke={INK}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path d="M13.8 29.4h20.4" stroke="#fff" strokeOpacity="0.75" strokeWidth="1.4" strokeLinecap="round" />
        <ellipse cx="18.6" cy="19.4" rx="1.5" ry="4.4" fill="#fff" opacity="0.5" transform="rotate(14 18.6 19.4)" />
      </g>
    </svg>
  );
}
