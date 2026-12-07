/**
 * Theni Taxi logo "Roof Sign": a taxi roof lamp reading TAXI, on the roof of a cab, above THENI.
 * The letters are drawn as paths, so the logo never changes with the fonts on a device.
 * The roof and THENI take the surrounding text colour.
 * public/favicon.svg and the PNG icons are the small version of the same mark.
 */
export function Logo({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 140 72" role="img" aria-label="Theni Taxi" fill="none">
      <path d="M45 3H95Q100 3 101.5 8L109 32H31L38.5 8Q40 3 45 3Z" fill="var(--brand)" />
      <path
        d="M46 11.5H57M51.5 11.5V24.5M60 24.5L66 11.5L72 24.5M62.5 20H69.5M76 11L86 24.5M86 11L76 24.5M92 10V24.5"
        stroke="#fff"
        strokeWidth="3"
        strokeLinejoin="bevel"
      />
      <path d="M2 44C18 36 38 32 70 32S122 36 138 44" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" />
      <path
        d="M18.5 54H32.5M25.5 54V70M45.5 52V70M58.5 52V70M45.5 61H58.5M121 52V70"
        stroke="currentColor"
        strokeWidth="4.2"
      />
      {/* E and N as solid shapes, so their corners stay sharp */}
      <path d="M69.5 52H81.5V56H73.7V59H80.5V63H73.7V66H81.5V70H69.5ZM92.5 70V52H97.2L105.3 63.4V52H109.5V70H104.8L96.7 58.6V70Z" fill="currentColor" />
    </svg>
  );
}
