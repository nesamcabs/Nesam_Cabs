import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Layers } from "lucide-react";
import { BrandLogo } from "../booking/BrandLogo";
import { brandLookOf } from "../../domain/brandLook";
import "../../styles/sourcePicker.css";
import { displayName } from "../../utils/displayFormat";

export interface SourceOption {
  value: string;
  name: string;
  /** Null while the bookings are loading or could not be read: no number is shown then. */
  count: number | null;
}

/** A short mark and the brand's own colour for each source; "All Sources" shows the three logos together. */
const LOOK: Record<string, { mark: string; tone: string }> = {
  nesam: { mark: "NC", tone: "nesam" },
  people_taxi: { mark: "PT", tone: "people" },
  onewaycarrentals: { mark: "OW", tone: "oneway" },
};

/**
 * The header's booking source choice: the chosen source on the button; each choice in the list with its brand mark, its
 * booking count and a bar for its share of all bookings. Like the select it replaces, it reports only a changed choice.
 * Keys: Up / Down / Home / End move, Enter or Space picks, Escape closes.
 */
export default function SourcePicker({ value, options, onChange, className, title }: {
  value: string;
  options: SourceOption[];
  onChange: (value: string) => void;
  /** The box's size rules come from the header. */
  className: string;
  title: string;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const chosen = Math.max(0, options.findIndex((o) => o.value === value));
  const current = options[chosen];
  const total = options.find((o) => o.value === "ALL")?.count ?? null;
  const text = (o: SourceOption) => (o.count === null ? o.name : `${o.name} (${o.count})`);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const show = () => { setActive(chosen); setOpen(true); };
  const pick = (o: SourceOption) => {
    setOpen(false);
    if (o.value !== value) onChange(o.value);
  };

  return (
    <div ref={box} data-filtered={value !== "ALL" ? "true" : undefined} className={className} title={open ? undefined : title}>
      <button type="button" className="src-card" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${active}` : undefined} aria-label={`Booking source: ${current ? text(current) : ""}`}
        onClick={() => (open ? setOpen(false) : show())}
        onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) return show();
            setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
          } else if (open && (e.key === "Home" || e.key === "End")) {
            e.preventDefault();
            setActive(e.key === "Home" ? 0 : options.length - 1);
          } else if (open && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            if (options[active]) pick(options[active]!);
          } else if (open && e.key === "Escape") {
            e.stopPropagation();
            setOpen(false);
          }
        }}>
        <span className={`src-card__icon ${brandLookOf(value) ? "src-card__icon--logo" : "src-card__icon--all"}`} aria-hidden="true">{brandLookOf(value) ? <BrandLogo brand={brandLookOf(value)} size={24} /> : <span className="src-card__all">{Object.keys(LOOK).map((brand) => <BrandLogo key={brand} brand={brandLookOf(brand)} size={18} />)}</span>}</span>
        <span className="src-card__text">{displayName(current?.name) ?? ""}</span>
        {current && current.count !== null && <span className="src-card__count" aria-hidden="true">{current.count}</span>}
        <ChevronDown className="src-card__chevron" size={16} strokeWidth={2} aria-hidden="true" />
      </button>
      {open && (
        <div className="src-menu" onMouseDown={(e) => e.preventDefault()}>
          <p className="src-menu__head" aria-hidden="true">Booking source</p>
          <ul id={`${id}-list`} role="listbox" aria-label="Booking source">
            {options.map((o, i) => {
              const look = LOOK[o.value];
              const share = total && o.count !== null ? Math.round((o.count / total) * 100) : null;
              return (
                <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={o.value === value} aria-label={text(o)}
                  className={`src-opt src-opt--${look?.tone ?? "all"} ${i === active ? "is-active" : ""}`} onMouseEnter={() => setActive(i)} onClick={() => pick(o)}>
                  <span className="src-opt__mark" aria-hidden="true">{look ? <BrandLogo brand={brandLookOf(o.value)} size={26} /> : <Layers size={16} strokeWidth={2} />}</span>
                  <span className="src-opt__body" aria-hidden="true">
                    <span className="src-opt__name">{displayName(o.name)}{o.value === value && <Check className="src-opt__tick" size={14} strokeWidth={3} />}</span>
                    <span className="src-opt__bar"><i style={{ width: `${share ?? 0}%` }} /></span>
                  </span>
                  <span className="src-opt__count" aria-hidden="true"><b>{o.count ?? "—"}</b><small>{share === null ? "" : `${share}%`}</small></span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
