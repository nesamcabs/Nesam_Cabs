import { useEffect, useState } from "react";
import { GST_STATES } from "../domain/gstStates";
import type { ServiceArea } from "../domain/updates";
import { SERVICE_ABOUT, SERVICE_KEYS, SERVICE_LABELS, type ServiceKey } from "../domain/serviceAvailability";
import { Switch } from "./booking/ruleControls";
import "../styles/stateServices.css";

/** The services still ON for a pickup in this state (all six unless some are switched off). */
export const servicesOn = (v: ServiceArea, code: string): ServiceKey[] => SERVICE_KEYS.filter((k) => !v.closed[code]?.includes(k));

/** Turns one service on or off for one state; a state with nothing switched off has no entry. */
export function withService(v: ServiceArea, code: string, key: ServiceKey, on: boolean): ServiceArea {
  const off = (v.closed[code] ?? []).filter((k) => k !== key);
  const next = on ? off : [...off, key];
  const closed = { ...v.closed };
  if (next.length) closed[code] = SERVICE_KEYS.filter((k) => next.includes(k)); else delete closed[code];
  return { ...v, closed };
}

/**
 * Updates → Service Area → States: one row for each state. The switch opens the state; once it is open, "Services" says which
 * of the six services can be booked from a pickup there (all of them until some are switched off).
 */
export default function StateServices({ value, disabled, onToggleState, onChange }: {
  value: ServiceArea | undefined;
  disabled: boolean;
  onToggleState: (code: string, on: boolean) => void;
  onChange: (next: ServiceArea) => void;
}) {
  const [openCode, setOpenCode] = useState<string | null>(null);
  useEffect(() => {
    if (!openCode) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenCode(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openCode]);
  const openName = GST_STATES.find(([code]) => code === openCode)?.[1];

  return (
    <>
      <div className="ss-grid">
        {GST_STATES.map(([code, name]) => {
          const open = value?.states.includes(code) === true;
          const on = value ? servicesOn(value, code).length : SERVICE_KEYS.length;
          return (
            <div key={code} className={`ss-row ${open ? "is-open" : ""}`}>
              <span className="ss-name">{name}</span>
              {open && value ? (
                <>
                  <span className={`ss-count ${on < SERVICE_KEYS.length ? "is-part" : ""}`} title={`${on} of ${SERVICE_KEYS.length} services can be booked from ${name}`}>{on} of {SERVICE_KEYS.length}</span>
                  <button type="button" className="ss-btn" disabled={disabled} onClick={() => setOpenCode(code)} aria-label={`Services in ${name}`}>Services ▾</button>
                </>
              ) : null}
              <Switch bare label={name} checked={open} disabled={disabled} onChange={(v) => onToggleState(code, v)} />
            </div>
          );
        })}
      </div>

      {openCode && value ? (
        <div className="ss-back" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpenCode(null); }}>
          <div className="ss-pop" role="dialog" aria-modal="true" aria-label={`${openName} services`}>
            <h4>{openName} · services</h4>
            <p>Which services can be booked from a pickup in {openName}.</p>
            {SERVICE_KEYS.map((key) => (
              <div key={key} className="ss-line">
                <span><strong>{SERVICE_LABELS[key]}</strong><small>{SERVICE_ABOUT[key]}</small></span>
                <Switch bare label={`${SERVICE_LABELS[key]} in ${openName}`} checked={!value.closed[openCode]?.includes(key)} disabled={disabled}
                  onChange={(v) => onChange(withService(value, openCode, key, v))} />
              </div>
            ))}
            <div className="ss-done"><button type="button" onClick={() => setOpenCode(null)}>Done</button></div>
            <small className="ss-hint">Press Save on the page to keep these changes.</small>
          </div>
        </div>
      ) : null}
    </>
  );
}
