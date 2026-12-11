import { useState, type ReactNode } from "react";
import { Bike, Car, CarFront, CarTaxiFront, ChevronDown } from "lucide-react";

/** A rate box: blank means 0 / not set. What is being typed is kept until the box is left, so "1." can be typed. */
export function NumberBox({ value, onChange, label, className = "", integer, disabled, placeholder = "0", step, max }: {
  value: number; onChange: (n: number) => void; label: string; className?: string; integer?: boolean; disabled?: boolean; placeholder?: string; step?: number; max?: number;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  // What was typed is shown only while it still means the saved number: a value changed from outside ("Use inherited", Discard)
  // replaces it at once.
  const current = typed !== null && Number(typed) === value;
  return (
    <input type="number" inputMode="decimal" min={0} max={max} step={step ?? "any"} aria-label={label} title={label} disabled={disabled} placeholder={placeholder}
      className={`lf-num ${className}`}
      value={current ? typed : value ? String(value) : ""}
      onWheel={(e) => e.currentTarget.blur()}
      onBlur={() => setTyped(null)}
      onChange={(e) => {
        const raw = e.target.value;
        setTyped(raw);
        const n = raw === "" ? 0 : Number(raw);
        if (!Number.isFinite(n)) return;
        const bounded = Math.min(max ?? 1_000_000, Math.max(0, n));
        onChange(integer ? Math.round(bounded) : Math.round(bounded * 100) / 100);
      }} />
  );
}

export function Accordion({ open, onToggle, icon, title, badge, children }: { open: boolean; onToggle: () => void; icon: ReactNode; title: string; badge?: string; children: ReactNode }) {
  return (
    <div className={`lfx-acc ${open ? "is-open" : ""}`}>
      <button type="button" aria-expanded={open} onClick={onToggle} className="lfx-acc__head">
        <span className="flex items-center gap-2.5 flex-wrap">
          <span className="lfx-acc__icon" aria-hidden="true">{icon}</span>
          <span className="text-xs font-bold text-slate-900">{title}</span>
          {badge ? <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">{badge}</span> : null}
        </span>
        <ChevronDown className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="lfx-acc__body">{children}</div>}
    </div>
  );
}

/** The picture beside a vehicle's name. */
export function VehicleGlyph({ cls }: { cls: string }) {
  const Glyph = cls === "bike" ? Bike : cls === "auto" ? CarTaxiFront : cls === "hatchback" || cls === "sedan" ? Car : CarFront;
  return <span className="lfx-glyph" aria-hidden="true"><Glyph className="w-4 h-4" /></span>;
}

export const rupees = (n: number): string => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const hourLabel = (h: number): string => `${String(h % 12 === 0 ? 12 : h % 12).padStart(2, "0")}:00 ${h % 24 < 12 ? "AM" : "PM"}`;
export const selectClass = "w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:border-[var(--lfx-accent,#d6162a)]";
