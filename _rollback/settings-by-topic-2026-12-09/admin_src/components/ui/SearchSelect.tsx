import { useEffect, useLayoutEffect, useRef, useState, type SelectHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import "./searchSelect.css";

// A <select> whose list opens with a search box. The box itself stays a real select (same look, same value / onChange,
// same <option> and <optgroup> children); only the browser's own list is replaced.

interface Item { value: string; text: string; group: string; disabled: boolean }

const OPEN_KEYS = ["Enter", " ", "ArrowDown", "ArrowUp"];

export default function SearchSelect({ children, onMouseDown, onKeyDown, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  const select = useRef<HTMLSelectElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** The list as it was when opened; null while closed. */
  const [items, setItems] = useState<Item[] | null>(null);
  const [host, setHost] = useState<Element | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const open = items !== null && !rest.disabled;

  const wanted = query.trim().toLowerCase();
  const shown = (items ?? []).filter((i) => i.text.toLowerCase().includes(wanted));

  const show = () => {
    const el = select.current;
    if (!el || el.disabled) return;
    const list = Array.from(el.options, (o) => ({
      value: o.value, text: o.text, disabled: o.disabled,
      group: o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label : "",
    }));
    // Inside a popup form the list belongs to that popup, so its focus stays there.
    setHost(el.closest("dialog, [role='dialog']") ?? document.body);
    setQuery("");
    setActive(Math.max(0, el.selectedIndex));
    setItems(list);
  };

  const close = (refocus: boolean) => {
    setItems(null);
    if (refocus) select.current?.focus();
  };

  const choose = (item: Item | undefined) => {
    const el = select.current;
    if (!el || !item || item.disabled) return;
    close(true);
    if (el.value === item.value) return;
    el.value = item.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  useLayoutEffect(() => {
    if (!open) return undefined;
    const box = pop.current, el = select.current;
    if (!box || !el) return undefined;
    if (typeof box.showPopover === "function" && !box.matches(":popover-open")) box.showPopover();
    const place = () => {
      const r = el.getBoundingClientRect();
      const width = Math.min(Math.max(r.width, 230), window.innerWidth - 16);
      const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
      const up = below < 240 && above > below;
      box.style.width = `${width}px`;
      box.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`;
      box.style.top = up ? "auto" : `${r.bottom + 4}px`;
      box.style.bottom = up ? `${window.innerHeight - r.top + 4}px` : "auto";
      box.style.maxHeight = `${Math.max(160, Math.min(320, up ? above : below))}px`;
    };
    place();
    input.current?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!pop.current?.contains(at) && at !== select.current) setItems(null);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  // The highlighted row stays in sight.
  useEffect(() => {
    if (open) pop.current?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }, [open, active, query]);

  return (
    <>
      <select {...rest} ref={select} data-search-open={open || undefined} aria-expanded={open}
        onMouseDown={(e) => {
          onMouseDown?.(e);
          if (e.defaultPrevented || e.button !== 0) return;
          e.preventDefault();
          if (open) close(true); else show();
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented || !OPEN_KEYS.includes(e.key)) return;
          e.preventDefault();
          show();
        }}>
        {children}
      </select>
      {open && host && createPortal(
        <div ref={pop} popover="manual" className="ss-pop" onClick={(e) => e.stopPropagation()}>
          <input ref={input} type="text" className="ss-q" value={query} placeholder="Search..." aria-label="Search the list" autoComplete="off"
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") { e.preventDefault(); close(true); }
              else if (e.key === "Tab") close(true);
              else if (e.key === "Enter") { e.preventDefault(); choose(shown[active]); }
              else if (e.key === "ArrowDown") { e.preventDefault(); setActive((n) => Math.min(shown.length - 1, n + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((n) => Math.max(0, n - 1)); }
            }} />
          <div className="ss-list" role="listbox">
            {shown.map((item, i) => (
              <div key={`${item.group}:${item.value}`}>
                {item.group && item.group !== shown[i - 1]?.group ? <p className="ss-group">{item.group}</p> : null}
                <div role="option" aria-selected={item.value === select.current?.value} aria-disabled={item.disabled || undefined}
                  className={`ss-item ${i === active ? "is-active" : ""}`}
                  onMouseMove={() => { if (active !== i) setActive(i); }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(item)}>
                  {item.text}
                </div>
              </div>
            ))}
            {!shown.length ? <p className="ss-none">Nothing found</p> : null}
          </div>
        </div>,
        host,
      )}
    </>
  );
}
