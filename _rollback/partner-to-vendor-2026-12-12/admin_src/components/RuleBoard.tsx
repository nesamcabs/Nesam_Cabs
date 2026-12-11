import { useId, type ReactNode } from "react";
import Icon, { type IconName } from "./ui/Icon";
import "../styles/ruleBoard.css";

/** One group of settings: its name on a red-tinted tab at the left, its values in a row beside it. */
export function Lane({ icon, title, fieldsClass = "", children }: { icon: IconName; title: string; fieldsClass?: string; children: ReactNode }) {
  return (
    <section className="rb-lane" aria-label={title}>
      <div className="rb-tag">
        <span className="rb-ico"><Icon name={icon} size={18} /></span>
        <h4>{title}</h4>
      </div>
      <div className={`rb-fields ${fieldsClass}`}>{children}</div>
    </section>
  );
}

/** One number: its name and ⓘ above, the value large with its unit inside the same box. */
export function Tile({ label, unit, info, value, disabled, placeholder, inputMode = "decimal", onChange }: {
  label: string; unit: string; info: ReactNode; value: string; disabled: boolean; placeholder?: string; inputMode?: "decimal" | "numeric"; onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="rb-tile">
      <div className="rb-name"><label htmlFor={id}>{label}</label>{info}</div>
      <div className="rb-box">
        <input id={id} value={value} disabled={disabled} placeholder={placeholder} inputMode={inputMode} aria-describedby={`${id}-unit`} onChange={(e) => onChange(e.target.value)} />
        <span id={`${id}-unit`}>{unit}</span>
      </div>
    </div>
  );
}
