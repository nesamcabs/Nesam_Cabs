import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Icon from "./Icon";
import "../../styles/infoTip.css";

/**
 * The one information icon of the admin: a small outlined ⓘ that explains a setting, rule or control.
 * Desktop: a compact popover anchored to the icon. Phone / small tablet: a bottom sheet.
 * Text is written in English; Tamil comes from the admin's language dictionary (i18n/ta.help.ts), like every other string.
 * Only pass what is true for that control — an empty part is simply not shown. It never changes anything.
 */
export interface InfoContent {
  /** Name of the setting or control. */
  title: string;
  what?: ReactNode;
  why?: ReactNode;
  how?: ReactNode;
  /** The value in force right now. */
  current?: ReactNode;
  /** Default / usual value. */
  usual?: ReactNode;
  /** Smallest and largest value accepted. */
  allowed?: ReactNode;
  example?: ReactNode;
  affects?: ReactNode;
  /** Restrictions, or what changing it causes. */
  caution?: ReactNode;
}

const PARTS: [keyof InfoContent, string][] = [
  ["what", "What it does"], ["why", "Why it is needed"], ["how", "How it works"], ["current", "Current value"], ["usual", "Usual value"],
  ["allowed", "Allowed range"], ["example", "Example"], ["affects", "Who it affects"], ["caution", "Please note"],
];

const FACTS = new Set<keyof InfoContent>(["current", "usual", "allowed"]);
const isSheet = () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
const shown = (v: ReactNode) => v !== undefined && v !== null && v !== false && v !== "";

export default function InfoTip({ className = "", ...info }: InfoContent & { className?: string }) {
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus({ preventScroll: true });
  }, []);

  /** Keeps the popover beside its icon and inside the window; below when it fits, otherwise on the roomier side. */
  const position = useCallback(() => {
    const b = button.current, p = panel.current;
    if (!b || !p) return;
    if (isSheet()) { setSheet(true); setPlace({}); return; }
    setSheet(false);
    const r = b.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = window.innerHeight;
    if (r.bottom < 0 || r.top > vh) { setOpen(false); return; }
    const width = Math.min(344, vw - 16), left = Math.max(8, Math.min(r.left + r.width / 2 - width / 2, vw - width - 8));
    const below = vh - r.bottom - 16, above = r.top - 16, down = below >= Math.min(p.scrollHeight, 320) || below >= above;
    setPlace({ width, left, maxHeight: Math.max(160, down ? below : above), ...(down ? { top: r.bottom + 8 } : { bottom: vh - r.top + 8 }) });
  }, []);

  useLayoutEffect(() => {
    if (open) position();
    else setPlace({ visibility: "hidden" });
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>(".inf-close")?.focus({ preventScroll: true });
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    // Caught first, so Escape closes only this popover and not the dialog it was opened from.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close(true);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, close, position]);

  const facts = PARTS.filter(([k]) => FACTS.has(k) && shown(info[k] as ReactNode));
  const texts = PARTS.filter(([k]) => !FACTS.has(k) && shown(info[k] as ReactNode));
  const before = texts.filter(([k]) => k === "what" || k === "why" || k === "how");
  const after = texts.filter(([k]) => k === "example" || k === "affects" || k === "caution");
  const block = ([k, label]: [keyof InfoContent, string]) => (
    <section key={k} className={`inf-part inf-part--${k}`}>
      <h4>{label}</h4>
      <div>{info[k] as ReactNode}</div>
    </section>
  );

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`inf-btn ${className}`.trim()}
        aria-label={`About ${info.title}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); }}
      >
        <Icon name="info" size={15} />
      </button>
      {open && createPortal(
        // Clicks stay here: a popover opened from a table row or a label must not act on it.
        <div className={`inf-layer ${sheet ? "inf-layer--sheet" : ""}`} onClick={(e) => e.stopPropagation()}>
          {sheet && <div className="inf-scrim" aria-hidden="true" />}
          <div ref={panel} id={id} className="inf-pop" role="dialog" aria-modal={sheet} aria-labelledby={`${id}-t`} style={sheet ? undefined : place}>
            <header className="inf-head">
              <h3 id={`${id}-t`}>{info.title}</h3>
              <button type="button" className="inf-close" aria-label="Close" onClick={() => close(true)}><Icon name="x" size={16} /></button>
            </header>
            <div className="inf-body" tabIndex={0}>
              {before.map(block)}
              {facts.length > 0 && (
                <dl className="inf-facts">
                  {facts.map(([k, label]) => (
                    <div key={k}><dt>{label}</dt><dd>{info[k] as ReactNode}</dd></div>
                  ))}
                </dl>
              )}
              {after.map(block)}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
