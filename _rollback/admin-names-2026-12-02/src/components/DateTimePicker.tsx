// Date, time and month fields in the People Taxi outstation design. The box shows the value; a tap opens our own sheet
// instead of the browser's picker:
//   date  – quick day cards with a month calendar under them; one tap chooses the day
//   time  – hour / minutes / AM-PM wheels with "Confirm time"
//   month – the twelve months of a year
// Values stay "YYYY-MM-DD", "HH:mm" (24 h) and "YYYY-MM", so nothing that is saved changes.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import Button from "./ui/Button";
import Icon from "./ui/Icon";
import { addDaysISO, isoDateIST } from "../utils/time";
import "../styles/dateTimePicker.css";

const QUICK_DAYS = 7;
const ITEM_H = 44;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const FOCUSABLE = 'button:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

const pad = (n: number) => String(n).padStart(2, "0");
/** A calendar date in words. Calendar dates carry no time zone, so they are read and written as UTC. */
const say = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { ...options, timeZone: "UTC" });
const shownDate = (iso: string) => (DATE_RE.test(iso) ? iso.split("-").reverse().join("-") : "");
const shownTime = (hhmm: string) => {
  if (!TIME_RE.test(hhmm)) return "";
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}:${hhmm.slice(3)} ${h < 12 ? "AM" : "PM"}`;
};
const shownMonth = (ym: string) => (MONTH_RE.test(ym) ? say(`${ym}-01`, { month: "short", year: "numeric" }) : "");

// ── The sheet ─────────────────────────────────────────────────────────────

/** Stops React events from the sheet reaching the form, label or row the field sits in (portals bubble through them). */
const keep = (e: SyntheticEvent) => e.stopPropagation();

function Sheet({ title, subtitle, onClose, footer, children }: { title: string; subtitle?: string; onClose: () => void; footer?: ReactNode; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = panel.current;
    (el?.querySelector<HTMLElement>("[data-autofocus]:not([disabled])") ?? el)?.focus({ preventScroll: true });
    // On `window` in the capture phase, so it runs before the Escape / Tab handlers of the drawer or dialog the field is in.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Tab") return;
      e.stopPropagation();
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      const items = Array.from(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      const outside = !panel.current?.contains(document.activeElement);
      if (e.shiftKey && (outside || document.activeElement === first)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (outside || document.activeElement === last)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div className="adt-layer" onClick={keep} onKeyDown={keep} onChange={keep} onFocus={keep} onBlur={keep}
      onMouseDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="adt-sheet">
        <div className="adt-sheet__head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="adt-sheet__close" aria-label="Close" onClick={onClose}><Icon name="x" size={18} /></button>
        </div>
        <div className="adt-sheet__body">{children}</div>
        {footer && <div className="adt-sheet__foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ── Date ──────────────────────────────────────────────────────────────────

function DateSheet({ title, value, min, max, clearable, onSelect, onClose }: {
  title: string; value: string; min?: string; max?: string; clearable: boolean; onSelect: (iso: string) => void; onClose: () => void;
}) {
  const today = isoDateIST(new Date());
  const ok = (iso: string) => (!min || iso >= min) && (!max || iso <= max);
  const anchor = DATE_RE.test(value) ? value : min && min > today ? min : max && max < today ? max : today;
  const [view, setView] = useState({ y: Number(anchor.slice(0, 4)), m: Number(anchor.slice(5, 7)) - 1 });

  // The quick cards: upcoming days when only those are allowed, the last week when only the past is, else around today.
  const start = min && min >= today ? min : max && max <= today ? addDaysISO(max, 1 - QUICK_DAYS) : addDaysISO(today, -1);
  const quick = Array.from({ length: QUICK_DAYS }, (_, i) => addDaysISO(start, i)).filter(ok);
  const nameOf = (iso: string) => (iso === today ? "Today" : iso === addDaysISO(today, 1) ? "Tomorrow" : iso === addDaysISO(today, -1) ? "Yesterday" : say(iso, { weekday: "short" }));

  const monthOf = (y: number, m: number) => `${y}-${pad(m + 1)}`;
  const show = (y: number, m: number) => {
    const d = new Date(Date.UTC(y, m, 1));
    let next = monthOf(d.getUTCFullYear(), d.getUTCMonth());
    if (min && next < min.slice(0, 7)) next = min.slice(0, 7);
    if (max && next > max.slice(0, 7)) next = max.slice(0, 7);
    setView({ y: Number(next.slice(0, 4)), m: Number(next.slice(5)) - 1 });
  };
  const canPrev = !min || monthOf(view.y, view.m) > min.slice(0, 7);
  const canNext = !max || monthOf(view.y, view.m) < max.slice(0, 7);

  // The year is a list, so an expiry date years ahead (or an old record) is quick to reach.
  const thisYear = Number(today.slice(0, 4));
  const firstYear = Math.min(view.y, min ? Number(min.slice(0, 4)) : thisYear - 15);
  const lastYear = Math.max(view.y, max ? Number(max.slice(0, 4)) : thisYear + 30);

  const lead = new Date(Date.UTC(view.y, view.m, 1)).getUTCDay();
  const count = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate();
  // Sunday first (2 Jan 2000 was a Sunday).
  const weekdays = Array.from({ length: 7 }, (_, i) => say(`2000-01-0${2 + i}`, { weekday: "short" }));
  const monthName = say(`${monthOf(view.y, view.m)}-01`, { month: "long" });
  const days = Array.from({ length: count }, (_, i) => `${monthOf(view.y, view.m)}-${pad(i + 1)}`);
  const focusDay = days.includes(value) ? value : days.includes(today) ? today : days.find(ok);

  return (
    <Sheet title={title} onClose={onClose}
      footer={clearable && value ? <Button variant="ghost" onClick={() => onSelect("")}>Clear date</Button> : undefined}>
      <div className="adt-date">
        <div className="adt-quick" role="group" aria-label={title}>
          {quick.map((iso) => (
            <button key={iso} type="button" className="adt-quick__day" aria-pressed={iso === value} aria-label={say(iso, { weekday: "long", day: "numeric", month: "long" })} onClick={() => onSelect(iso)}>
              <small>{nameOf(iso)}</small>
              <b>{Number(iso.slice(8))}</b>
              <span>{say(iso, { month: "short" })}</span>
            </button>
          ))}
        </div>

        <div className="adt-cal">
          <div className="adt-cal__head">
            <button type="button" className="adt-cal__nav" aria-label="Previous month" disabled={!canPrev} onClick={() => show(view.y, view.m - 1)}><Icon name="chevron-left" size={18} /></button>
            <strong aria-live="polite">
              {monthName}{" "}
              <select aria-label="Year" value={view.y} onChange={(e) => show(Number(e.target.value), view.m)}>
                {Array.from({ length: lastYear - firstYear + 1 }, (_, i) => firstYear + i).map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </strong>
            <button type="button" className="adt-cal__nav" aria-label="Next month" disabled={!canNext} onClick={() => show(view.y, view.m + 1)}><Icon name="chevron-right" size={18} /></button>
          </div>
          <div className="adt-cal__grid">
            {weekdays.map((w) => <span key={w} className="adt-cal__wd" aria-hidden="true">{w}</span>)}
            {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} aria-hidden="true" />)}
            {days.map((iso) => (
              <button key={iso} type="button" className={`adt-cal__date${iso === today ? " is-today" : ""}`} data-autofocus={iso === focusDay ? "" : undefined}
                aria-pressed={iso === value} aria-current={iso === today ? "date" : undefined}
                aria-label={say(iso, { weekday: "long", day: "numeric", month: "long" })} disabled={!ok(iso)} onClick={() => onSelect(iso)}>
                {Number(iso.slice(8))}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

// ── Time ──────────────────────────────────────────────────────────────────

/** One vertically scrolling column; the item snapped to the centre band is the selected value. */
function Wheel<T extends string | number>({ label, items, value, format = String, onChange }: { label: string; items: T[]; value: T; format?: (item: T) => string; onChange: (item: T) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const at = items.indexOf(value);

  // Opens on the chosen item. While the user scrolls this wheel it is already in place, so nothing moves under them.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && at >= 0 && Math.round(el.scrollTop / ITEM_H) !== at) el.scrollTo({ top: at * ITEM_H });
  }, [at]);

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const next = items[Math.min(items.length - 1, Math.max(0, Math.round(el.scrollTop / ITEM_H)))] as T;
    if (next !== value) onChange(next);
  };

  const go = (i: number) => {
    ref.current?.scrollTo({ top: i * ITEM_H, behavior: "smooth" });
    onChange(items[i] as T);
  };

  // Keyboard: arrows step by one, Page Up / Down by five, Home / End jump to the ends.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = ({ ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 } as Record<string, number | undefined>)[e.key];
    const to = step !== undefined ? at + step : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    go(Math.min(items.length - 1, Math.max(0, to)));
  };

  return (
    <div ref={ref} className="adt-wheel" role="listbox" aria-label={label} tabIndex={0} onScroll={onScroll} onKeyDown={onKeyDown}>
      {items.map((item, i) => (
        <div key={item} role="option" aria-selected={item === value} className={item === value ? "is-on" : ""} onClick={() => go(i)}>{format(item)}</div>
      ))}
    </div>
  );
}

function TimeSheet({ title, value, step, hourOnly, onConfirm, onClose }: {
  title: string; value: string; step: number; hourOnly?: boolean; onConfirm: (hhmm: string) => void; onClose: () => void;
}) {
  const start = TIME_RE.test(value) ? value : "10:00";
  const [h24, setH24] = useState(() => Number(start.slice(0, 2)));
  const [minute, setMinute] = useState(() => (hourOnly ? 0 : Number(start.slice(3))));
  // A saved minute between the steps (6:46) is listed in its place, never rounded.
  const [minutes] = useState(() => (hourOnly ? [0] : Array.from(new Set([...Array.from({ length: Math.ceil(60 / step) }, (_, i) => i * step), Number(start.slice(3))])).sort((a, b) => a - b)));
  const pm = h24 >= 12;
  const hour = h24 % 12 || 12;
  const period = pm ? "PM" : "AM";

  return (
    <Sheet title={title} subtitle="Times are in IST." onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" icon="check" onClick={() => onConfirm(`${pad(h24)}:${pad(minute)}`)}>Confirm time</Button>
        </>
      }>
      <div className="adt-time">
        <p className="adt-time__now" aria-live="polite">{hour}:{pad(minute)} <span>{period}</span></p>
        <div className="adt-time__wheels">
          <Wheel label="Hour" items={HOURS} value={hour} onChange={(h) => setH24((now) => (h % 12) + (now >= 12 ? 12 : 0))} />
          <Wheel label="Minutes" items={minutes} value={minute} format={pad} onChange={setMinute} />
          <Wheel label="AM or PM" items={["AM", "PM"]} value={period} onChange={(p) => setH24((now) => (now % 12) + (p === "PM" ? 12 : 0))} />
        </div>
      </div>
    </Sheet>
  );
}

// ── Month ─────────────────────────────────────────────────────────────────

function MonthSheet({ title, value, clearable, onSelect, onClose }: { title: string; value: string; clearable: boolean; onSelect: (ym: string) => void; onClose: () => void }) {
  const now = isoDateIST(new Date()).slice(0, 7);
  const [year, setYear] = useState(() => Number((MONTH_RE.test(value) ? value : now).slice(0, 4)));
  return (
    <Sheet title={title} onClose={onClose}
      footer={clearable && value ? <Button variant="ghost" onClick={() => onSelect("")}>Clear month</Button> : undefined}>
      <div className="adt-cal">
        <div className="adt-cal__head">
          <button type="button" className="adt-cal__nav" aria-label="Previous year" onClick={() => setYear(year - 1)}><Icon name="chevron-left" size={18} /></button>
          <strong aria-live="polite">{year}</strong>
          <button type="button" className="adt-cal__nav" aria-label="Next year" onClick={() => setYear(year + 1)}><Icon name="chevron-right" size={18} /></button>
        </div>
        <div className="adt-cal__months">
          {Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`).map((ym) => (
            <button key={ym} type="button" className={`adt-cal__date${ym === now ? " is-today" : ""}`} data-autofocus={ym === value ? "" : undefined}
              aria-pressed={ym === value} aria-label={say(`${ym}-01`, { month: "long", year: "numeric" })} onClick={() => onSelect(ym)}>
              {say(`${ym}-01`, { month: "short" })}
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}

// ── Fields ────────────────────────────────────────────────────────────────

interface FieldProps {
  value: string;
  onChange: (value: string) => void;
  /** Title of the sheet and the field's name for screen readers. */
  label: string;
  id?: string;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
  /** Shows the value without letting it be changed. */
  readOnly?: boolean;
  "aria-invalid"?: boolean;
}

/** The box itself: a read-only text input, so it takes the same classes as every other field on its form. */
function Box({ kind, text, placeholder, open, label, className = "ds-input", readOnly, disabled, ...rest }: Omit<FieldProps, "value" | "onChange"> & {
  kind: "date" | "time" | "month"; text: string; placeholder: string; open: () => void;
}) {
  const press = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!readOnly && !disabled) open();
  };
  return (
    <input {...rest} type="text" readOnly size={11} disabled={disabled} className={`adt-field ${className}`} data-picker={kind} data-locked={readOnly ? "" : undefined}
      value={text} placeholder={placeholder} aria-label={label} aria-haspopup="dialog"
      onClick={press} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") press(e); }} />
  );
}

export function DateField({ value, onChange, min, max, clearable = true, ...box }: FieldProps & {
  /** Earliest and latest day that can be chosen, "YYYY-MM-DD". */
  min?: string;
  max?: string;
  /** Offers "Clear date" in the sheet. */
  clearable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Box {...box} kind="date" text={shownDate(value)} placeholder="dd-mm-yyyy" open={() => setOpen(true)} />
      {open && <DateSheet title={box.label} value={value} min={min} max={max} clearable={clearable} onClose={() => setOpen(false)}
        onSelect={(iso) => { setOpen(false); if (iso !== value) onChange(iso); }} />}
    </>
  );
}

export function TimeField({ value, onChange, step = 5, hourOnly, ...box }: FieldProps & {
  /** Minutes between the choices on the minutes wheel. */
  step?: number;
  /** Whole hours only (the minutes wheel holds just "00"). */
  hourOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Box {...box} kind="time" text={shownTime(value)} placeholder="Choose time" open={() => setOpen(true)} />
      {open && <TimeSheet title={box.label} value={value} step={step} hourOnly={hourOnly} onClose={() => setOpen(false)}
        onConfirm={(hhmm) => { setOpen(false); if (hhmm !== value) onChange(hhmm); }} />}
    </>
  );
}

export function MonthField({ value, onChange, clearable = true, ...box }: FieldProps & { clearable?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Box {...box} kind="month" text={shownMonth(value)} placeholder="Choose month" open={() => setOpen(true)} />
      {open && <MonthSheet title={box.label} value={value} clearable={clearable} onClose={() => setOpen(false)}
        onSelect={(ym) => { setOpen(false); if (ym !== value) onChange(ym); }} />}
    </>
  );
}

/** The quick button beside a pickup date: "Tomorrow", or "Today" once the date is tomorrow. It changes only the date. */
export function DayChip({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const today = isoDateIST(new Date());
  const tomorrow = addDaysISO(today, 1);
  const [label, to] = value === tomorrow ? ["Today", today] : ["Tomorrow", tomorrow];
  return <button type="button" className="adt-chip" aria-label={`Change the pickup date to ${label.toLowerCase()}`} onClick={() => onChange(to)}>{label}</button>;
}
