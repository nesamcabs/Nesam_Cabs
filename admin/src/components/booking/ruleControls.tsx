import { Icon } from "../ui";

/** A sliding switch with its state written beside it. */
export function Switch({ checked, onChange, disabled, label, bare }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string; bare?: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-2.5">
      {!bare && <span aria-hidden="true" className={`min-w-[56px] whitespace-nowrap text-right text-[12px] font-semibold ${checked ? "text-[#15803d]" : "text-muted"}`}>{checked ? "Enabled" : "Disabled"}</span>}
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative inline-block h-6 w-11 shrink-0 rounded-full transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-brand/30 disabled:cursor-not-allowed disabled:opacity-60 ${checked ? "bg-[#15803d]" : "bg-[#c3cbd6]"}`}>
        <span aria-hidden="true" className={`absolute left-[3px] top-[3px] h-[18px] w-[18px] rounded-full bg-white shadow transition-transform duration-200 ${checked ? "translate-x-5" : "translate-x-0"}`} />
      </button>
    </span>
  );
}

/** A row of choices; the chosen one is outlined in Nesam red with a red tick. */
export function Chips<T extends string>({ label, options, selected, onPick, disabled, single }: {
  label: string; options: readonly (readonly [T, string])[]; selected: readonly string[]; onPick: (v: T) => void; disabled?: boolean; single?: boolean;
}) {
  return (
    <div role={single ? "radiogroup" : "group"} aria-label={label} className="brx-chips">
      {options.map(([value, text]) => {
        const on = selected.includes(value);
        return (
          <button key={value} type="button" role={single ? "radio" : undefined} aria-checked={single ? on : undefined} aria-pressed={single ? undefined : on} disabled={disabled} onClick={() => onPick(value)}
            className={`brx-chip ${on ? "is-on" : ""}`}>
            {on && <span className="brx-chip__tick"><Icon name="check" size={11} strokeWidth={3.5} /></span>}{text}
          </button>
        );
      })}
    </div>
  );
}
