import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Icon from "../ui/Icon";
import { displayName } from "../../utils/displayFormat";

export interface PickerAccount { type: string; id: string; name: string; code: string; phone?: string }
export interface PickerGroup { label: string; accounts: PickerAccount[] }

const keyOf = (a: PickerAccount) => `${a.type}:${a.id}`;

/** Name or ID by text; mobile number once four digits are typed. */
function matches(a: PickerAccount, query: string): boolean {
  if (`${a.name} ${a.code}`.toLowerCase().includes(query)) return true;
  const digits = query.replace(/[\s+-]/g, "");
  return /^\d{4,}$/.test(digits) && (a.phone ?? "").replace(/\D/g, "").includes(digits);
}

/** The Statements account chooser: a grouped list with a search box. Drawn on the page body so the sheet cannot cut it off. */
export default function AccountPicker({ value, groups, onChange }: { value: string; groups: PickerGroup[]; onChange: (key: string) => void }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [at, setAt] = useState({ left: 0, top: 0, width: 0, height: 360 });

  const q = query.trim().toLowerCase();
  const found = groups.map((g) => ({ label: g.label, accounts: q ? g.accounts.filter((a) => matches(a, q)) : g.accounts })).filter((g) => g.accounts.length > 0);
  const flat = found.flatMap((g) => g.accounts);
  const chosen = groups.flatMap((g) => g.accounts).find((a) => keyOf(a) === value);
  const text = (a: PickerAccount) => `${displayName(a.name)} · ${a.code}`;

  const close = (refocus: boolean) => { setOpen(false); setQuery(""); if (refocus) button.current?.focus(); };
  const show = () => {
    setQuery("");
    setActive(Math.max(0, groups.flatMap((g) => g.accounts).findIndex((a) => keyOf(a) === value)));
    setOpen(true);
  };
  const choose = (a: PickerAccount) => { onChange(keyOf(a)); close(true); };

  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = button.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(Math.max(r.width, 320), window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      const below = window.innerHeight - r.bottom - 14;
      setAt({ left, top: r.bottom + 6, width, height: Math.max(220, Math.min(420, below)) });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) close(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (open) panel.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" }); }, [open, active]);

  let index = -1;
  return (
    <>
      <button ref={button} type="button" className="ds-select stm-pick" aria-haspopup="listbox" aria-expanded={open} aria-label="Account"
        onClick={() => (open ? close(false) : show())}>
        <span>{chosen ? text(chosen) : "—"}</span>
        <Icon name="chevron-down" size={14} />
      </button>
      {open && createPortal(
        <div ref={panel} className="stm-pick__panel" style={{ left: at.left, top: at.top, width: at.width, maxHeight: at.height }}>
          <div className="stm-pick__search">
            <Icon name="search" size={15} />
            <input autoFocus value={query} placeholder="Search name, ID or mobile" aria-label="Search accounts" role="combobox" aria-expanded
              aria-controls={id} aria-activedescendant={flat[active] ? `${id}-${active}` : undefined} autoComplete="off"
              onChange={(e) => { setQuery(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  if (flat.length) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + flat.length) % flat.length);
                } else if (e.key === "Enter") { e.preventDefault(); if (flat[active]) choose(flat[active]!); }
                else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
                else if (e.key === "Tab") close(true);
              }} />
          </div>
          <div id={id} role="listbox" aria-label="Account" className="stm-pick__list">
            {found.length === 0 && <p className="stm-pick__none">No account found</p>}
            {found.map((g) => (
              <div key={g.label} role="group" aria-label={g.label}>
                {groups.length > 1 && <h4>{g.label}</h4>}
                {g.accounts.map((a) => {
                  const i = ++index;
                  return (
                    <button key={keyOf(a)} id={`${id}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={keyOf(a) === value}
                      data-active={i === active} onMouseEnter={() => setActive(i)} onClick={() => choose(a)}>{text(a)}</button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>, document.body)}
    </>
  );
}
