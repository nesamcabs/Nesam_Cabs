import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from "react";

/**
 * The sidebar logo (public/brand/admin.png) with its one animation: a small cab drives up the road in the mark,
 * the pin hops when it arrives, and a light passes over "NESAM". It plays once when the admin opens and again on
 * hover. At rest only the picture is drawn, so the logo itself looks exactly as before.
 * All numbers below are in the picture's own 2172 x 724 space.
 */
const IMG = "/brand/admin.png";
const BG = "#eeeeee";
const ROAD = "M175 497 C195 520 230 522 262 517 C330 508 400 485 460 450 C515 418 555 375 578 335 C600 295 610 260 609 225 C608 200 603 185 598 170";
const PIN = "M596 170 C586 150 560 134 560 111 C560 91 576 76 596 76 C617 76 633 91 633 111 C633 134 606 150 596 170 Z";
const LENGTH = 4.2; // seconds

const seg = (t: number, a: number, b: number) => Math.max(0, Math.min(1, (t - a) / (b - a)));
const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);
const hop = (p: number) => Math.sin(Math.PI * p);

export interface BrandBannerHandle {
  play: () => void;
}

const BrandBanner = forwardRef<BrandBannerHandle>(function BrandBanner(_, ref) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [playing, setPlaying] = useState(false);
  const road = useRef<SVGPathElement>(null);
  const cab = useRef<SVGGElement>(null);
  const pinLayer = useRef<SVGGElement>(null);
  const pin = useRef<SVGGElement>(null);
  const ripples = useRef<(SVGEllipseElement | null)[]>([]);
  const shine = useRef<SVGRectElement>(null);

  const play = useCallback(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setPlaying(true); // already playing: nothing changes, so a second hover does not restart it
  }, []);
  useImperativeHandle(ref, () => ({ play }), [play]);

  // Once when the admin opens, after the page has had a moment to settle.
  useEffect(() => {
    const timer = window.setTimeout(play, 700);
    return () => window.clearTimeout(timer);
  }, [play]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const start = performance.now();
    const draw = (now: number) => {
      const t = Math.max(0, now - start) / 1000;
      const path = road.current;
      if (t >= LENGTH || !path) {
        setPlaying(false);
        return;
      }

      // The cab follows the road and gets smaller as the road narrows towards the pin.
      const length = path.getTotalLength();
      const p = ease(seg(t, 0.2, 2.4));
      const at = path.getPointAtLength(p * length);
      const ahead = path.getPointAtLength(Math.min(length, p * length + 8));
      const behind = path.getPointAtLength(Math.max(0, p * length - 8));
      const angle = (Math.atan2(ahead.y - behind.y, ahead.x - behind.x) * 180) / Math.PI;
      cab.current?.setAttribute("transform", `translate(${at.x} ${at.y}) rotate(${angle}) scale(${1.45 - 0.8 * p})`);
      cab.current?.setAttribute("opacity", String(seg(t, 0.1, 0.4) * (1 - seg(t, 2.25, 2.5))));

      // The pin is lifted off the picture only while it hops.
      const jump = seg(t, 2.35, 3.05);
      pinLayer.current?.setAttribute("opacity", jump > 0 && jump < 1 ? "1" : "0");
      pin.current?.setAttribute("transform", `translate(0 ${-62 * hop(jump)})`);

      ripples.current.forEach((ring, i) => {
        const r = seg(t, 2.4 + i * 0.35, 3.4 + i * 0.35);
        ring?.setAttribute("rx", String(15 + r * 105));
        ring?.setAttribute("ry", String(6 + r * 40));
        ring?.setAttribute("opacity", String(r > 0 && r < 1 ? 1 - r : 0));
      });

      shine.current?.setAttribute("x", String(-300 + seg(t, 2.8, 4.1) * 2750));
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  return (
    <svg className="ds-brand__banner" viewBox="0 0 2172 724" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <image href={IMG} width="2172" height="724" />
      {playing && (
        <g>
          <defs>
            <clipPath id={`${uid}pin`}>
              <path d={PIN} transform="translate(596 123) scale(1.06) translate(-596 -123)" />
            </clipPath>
            {/* White wherever the picture is red, so the light falls only on the red letters and ring. */}
            <filter id={`${uid}red`} colorInterpolationFilters="sRGB">
              <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  3 -3 0 0 -0.7" />
            </filter>
            <mask id={`${uid}mask`} maskUnits="userSpaceOnUse" x="0" y="0" width="2172" height="724">
              <image href={IMG} width="2172" height="724" filter={`url(#${uid}red)`} />
            </mask>
            <linearGradient id={`${uid}light`}>
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset=".5" stopColor="#fff" stopOpacity=".9" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path ref={road} d={ROAD} fill="none" />
          {[9, 7].map((width, i) => (
            <ellipse key={width} ref={(el) => { ripples.current[i] = el; }} cx="596" cy="170" fill="none" stroke="#e30613" strokeWidth={width} opacity="0" />
          ))}
          <g ref={pinLayer} opacity="0">
            <path d={PIN} fill={BG} stroke={BG} strokeWidth="9" />
            <g ref={pin}>
              <g clipPath={`url(#${uid}pin)`}>
                <image href={IMG} width="2172" height="724" />
              </g>
            </g>
          </g>
          <g mask={`url(#${uid}mask)`}>
            <rect ref={shine} x="-300" y="-60" width="230" height="860" fill={`url(#${uid}light)`} transform="skewX(-18)" />
          </g>
          <g ref={cab} opacity="0">
            <ellipse cx="0" cy="8" rx="74" ry="36" fill="#000" opacity=".28" />
            <path d="M62 -22 L150 -46 L150 46 L62 22 Z" fill="#ffd84d" opacity=".5" />
            <rect x="-66" y="-34" width="132" height="68" rx="24" fill="#fff" stroke="#e30613" strokeWidth="8" />
            <rect x="14" y="-25" width="24" height="50" rx="9" fill="#1f2937" />
            <rect x="-44" y="-25" width="16" height="50" rx="7" fill="#1f2937" />
            <rect x="-18" y="-13" width="22" height="26" rx="5" fill="#ffc20e" />
          </g>
        </g>
      )}
    </svg>
  );
});

export default BrandBanner;
