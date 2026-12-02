import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "./ui";
import type { IconName } from "./ui/Icon";
import { BrandLogo } from "./booking/BrandLogo";
import { brandLookOf } from "../domain/brandLook";

export interface ScopeOption {
  value: string;
  label: string;
  /** One short line under the name. */
  hint: string;
  icon: IconName;
  /** A booking source / brand ("people_taxi", "People Taxi", ...): its current logo is shown in place of the icon. */
  brand?: string;
}

/**
 * The Brand / Service choice of Service & Fare Settings: a card showing the choice, opening a white list in the Quick Fare
 * style (an icon, a name and a short line for every choice). Like a select, it reports only a changed choice.
 * Keys: Up / Down / Home / End move, Enter or Space picks, Escape closes.
 */
export default function ScopeSelect({ label, icon, value, options, onChange }: {
  label: string;
  icon: IconName;
  value: string;
  options: ScopeOption[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const chosen = Math.max(0, options.findIndex((o) => o.value === value));
  const current = options[chosen];

  useEffect(() => {
    if (!open) return undefined;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useEffect(() => { if (open) list.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [open, active]);

  const show = () => { setActive(chosen); setOpen(true); };
  const pick = (option: ScopeOption) => {
    setOpen(false);
    if (option.value !== value) onChange(option.value);
  };

  return (
    <div ref={box} className="fs-pick">
      <button type="button" className="fs-pick__card" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${active}` : undefined} aria-label={`${label}: ${current?.label ?? ""}`}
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
        <span className={`fs-pick__badge ${brandLookOf(current?.brand) ? "fs-pick__badge--logo" : ""}`} aria-hidden="true">{brandLookOf(current?.brand) ? <BrandLogo brand={current?.brand} size={28} /> : <Icon name={icon} size={18} />}</span>
        <span className="fs-pick__text">
          <small>{label}</small>
          <strong>{current?.label}</strong>
        </span>
        <Icon name="chevron-down" size={16} className="fs-pick__chevron" />
      </button>
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} className="fs-pick__list" onMouseDown={(e) => e.preventDefault()}>
          {options.map((o, i) => (
            <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={o.value === value} className={`fs-pick__opt ${i === active ? "is-active" : ""}`}
              onMouseEnter={() => setActive(i)} onClick={() => pick(o)}>
              <span className={`fs-pick__icon ${brandLookOf(o.brand) ? "fs-pick__icon--logo" : ""}`} aria-hidden="true">{brandLookOf(o.brand) ? <BrandLogo brand={o.brand} size={24} /> : <Icon name={o.icon} size={16} />}</span>
              <span className="fs-pick__name"><strong>{o.label}</strong><small>{o.hint}</small></span>
              {o.value === value && <Icon name="check" size={16} strokeWidth={3} className="fs-pick__tick" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
