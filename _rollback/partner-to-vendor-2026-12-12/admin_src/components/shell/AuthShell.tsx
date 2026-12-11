import type { ReactNode } from "react";
import { LANGUAGES, setLanguage, useLanguage } from "../../i18n";
import type { IconName } from "../ui/Icon";
import "../../styles/authCab.css";

interface AuthShellProps {
  /** Kept for the pages that pass it; the "Cab Drive" layout has no icon chip. */
  icon?: IconName;
  title: string;
  subtitle: string;
  children: ReactNode;
  /** Small line under the form (links, legal text). */
  footer?: ReactNode;
}

/* ── Skyline: buildings + a temple gopuram, drawn once (same every load) ─────── */
const TILE = 1080; // one repeat; the strip holds 4, and slides one tile to loop
const BASE = 300;

function seeded(start: number) {
  let s = start;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}
const n1 = (v: number) => Math.round(v * 10) / 10;

function buildTile(seed: number, density: number, gopuramX: number): string[] {
  const rnd = seeded(seed);
  const paths: string[] = [];
  let x = 0;
  while (x < TILE) {
    const w = 28 + rnd() * 46;
    const h = 50 + rnd() * 150 * density;
    paths.push(`M${n1(x)} ${BASE}v${-n1(h)}h${n1(w)}v${n1(h)}z`);
    if (rnd() > 0.6) {
      const bx = x + w * 0.3;
      paths.push(`M${n1(bx)} ${n1(BASE - h)}v-14h${n1(w * 0.4)}v14z`);
    }
    x += w + 4 + rnd() * 10;
  }
  // gopuram
  let cw = 118;
  let y = BASE;
  paths.push(`M${gopuramX - cw / 2} ${y}v-26h${cw}v26z`);
  y -= 26;
  for (let i = 0; i < 7; i++) {
    cw *= 0.84;
    paths.push(`M${n1(gopuramX - cw / 2 - 4)} ${n1(y)}h${n1(cw + 8)}l-4 -15h${n1(-cw)}z`);
    y -= 15;
  }
  paths.push(`M${n1(gopuramX - cw / 2)} ${n1(y)}q${n1(cw / 2)} -26 ${n1(cw)} 0z`);
  paths.push(`M${n1(gopuramX - 1.5)} ${n1(y - 22)}v-16h3v16z`);
  return paths;
}

const FAR_TILE = buildTile(11, 0.9, 820);
const NEAR_TILE = buildTile(23, 0.55, 140);

function SkyLayer({ id, fill, tile, className }: { id: string; fill: string; tile: string[]; className: string }) {
  return (
    <svg className={className} width={TILE * 4} height={BASE} viewBox={`0 0 ${TILE * 4} ${BASE}`} aria-hidden="true">
      <defs>
        <g id={id} fill={fill}>
          {tile.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </g>
      </defs>
      {[0, 1, 2, 3].map((i) => (
        <use key={i} href={`#${id}`} x={i * TILE} />
      ))}
    </svg>
  );
}

function Cab() {
  return (
    <svg className="ds-cab-car" viewBox="0 0 250 104" fill="none" aria-hidden="true">
      <rect x="104" y="2" width="42" height="12" rx="3" fill="#fff" stroke="#d6162a" strokeWidth="2.5" />
      <text x="125" y="11.5" textAnchor="middle" fontFamily="Poppins, sans-serif" fontWeight="800" fontSize="7" fill="#d6162a" letterSpacing="1">
        TAXI
      </text>
      <path d="M10 76V60Q10 52 20 50L52 44 72 20Q76 15 83 15H158Q166 15 170 20L194 44 230 50Q242 52 242 62V76Q242 82 236 82H16Q10 82 10 76Z" fill="#d6162a" />
      <path d="M62 44 78 24H112V44Z" fill="#fff1f2" />
      <path d="M120 24H156Q160 24 163 28L182 44H120Z" fill="#fff1f2" />
      <g fill="#fff">
        {[18, 36, 54, 72, 90, 108, 126, 144, 162].map((x) => (
          <rect key={x} x={x} y="62" width="9" height="9" />
        ))}
      </g>
      <path d="M232 56h10v9h-10z" fill="#fff" />
      <path d="M10 70h6v8h-6z" fill="#b30f20" />
      {[64, 190].map((cx) => (
        <g key={cx}>
          <circle cx={cx} cy="84" r="17" fill="#fff" stroke="#b30f20" strokeWidth="7" />
          <g className="ds-cab-wh">
            <circle cx={cx} cy="84" r="9" fill="#fff" />
            <path
              d={`M${cx} 76v16M${cx - 8} 84h16M${cx - 5.7} 78.3l11.4 11.4M${cx + 5.7} 78.3 ${cx - 5.7} 89.7`}
              stroke="#d6162a"
              strokeWidth="2"
            />
          </g>
        </g>
      ))}
    </svg>
  );
}

/** Sign-in / request-access layout: a NESAM cab drives past a Tamil Nadu skyline under the card ("Cab Drive"). */
export default function AuthShell({ title, subtitle, children, footer }: AuthShellProps) {
  const lang = useLanguage();
  return (
    <div className="ds-auth ds-cab">
      <div className="ds-cab-scene" aria-hidden="true">
        <SkyLayer id="ds-cab-far" fill="#f8dde0" tile={FAR_TILE} className="ds-cab-sky ds-cab-sky-far" />
        <SkyLayer id="ds-cab-near" fill="#f4cbd1" tile={NEAR_TILE} className="ds-cab-sky" />
        <div className="ds-cab-road" />
        <span className="ds-cab-spd" style={{ left: 80, bottom: 112, width: 70 }} />
        <span className="ds-cab-spd" style={{ left: 60, bottom: 98, width: 46, animationDelay: "0.3s" }} />
        <span className="ds-cab-spd" style={{ left: 90, bottom: 80, width: 80, animationDelay: "0.6s" }} />
        <Cab />
      </div>

      <div className="ds-auth-lang" role="group" aria-label="Language" data-no-translate>
        {LANGUAGES.map((opt) => (
          <button
            key={opt.id}
            type="button"
            aria-pressed={lang === opt.id}
            onClick={() => setLanguage(opt.id)}
            title={opt.id === "ta" ? "தமிழ் (Tamil)" : "English"}
          >
            {opt.short}
          </button>
        ))}
      </div>

      <main className="ds-cab-card">
        <img className="ds-cab-logo" src="/icons/nesam-cabs-logo.png" alt="NESAM Cabs" />
        <h1>{title}</h1>
        <p className="ds-cab-sub">{subtitle}</p>
        {children}
        {footer && <div className="ds-auth-foot">{footer}</div>}
      </main>
    </div>
  );
}
