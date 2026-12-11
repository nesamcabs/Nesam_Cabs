import "../styles/powerSwitch.css";

/** The ON / OFF pill used on saved route fares and price changes. "mixed" = some of a group are on. */
export default function PowerSwitch({ checked, mixed, disabled, onChange, label }: {
  checked: boolean; mixed?: boolean; disabled?: boolean; onChange: (on: boolean) => void; label: string;
}) {
  return (
    <label className={`pw ${mixed ? "is-mixed" : checked ? "is-on" : "is-off"}`} title={mixed ? "Some are on" : checked ? "On" : "Off"}>
      <input type="checkbox" role="switch" checked={checked && !mixed} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span className="pw__text" aria-hidden="true">{mixed ? "SOME" : checked ? "ON" : "OFF"}</span>
      <span className="pw__knob" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M8 2.5v5" /><path d="M4.6 4.6a5 5 0 1 0 6.8 0" /></svg>
      </span>
    </label>
  );
}
