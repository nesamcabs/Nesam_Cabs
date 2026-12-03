import { useState, type ReactNode } from "react";
import { serviceLabel } from "../../domain/serviceNames";
import { CLASS_LABEL, TARIFF_CLASSES, type TariffClass } from "../../services/tariffService";
import { Icon } from "../ui";
import "./extraCharges.css";

/** The services a setting can be switched off for, as the server names them. Pickup & Drop is priced as One Way. */
export const CHARGE_SERVICES = ["One Way", "Round Trip", "Multicity", "Airport Taxi", "Local Rental"] as const;
export type ChargeService = (typeof CHARGE_SERVICES)[number];

export const chargeServiceLabel = (s: ChargeService) => (s === "One Way" ? "One Way / Pickup & Drop" : serviceLabel(s));

export type VehicleNames = Partial<Record<TariffClass, string>>;
export const vehicleName = (names: VehicleNames, c: TariffClass) => names[c] ?? CLASS_LABEL[c];

/** "Dzire Or Similar · Sedan" is shown as Sedan, with the car name small under it. */
export const vehicleParts = (names: VehicleNames, c: TariffClass) => {
  const [car, ...rest] = vehicleName(names, c).split(" · ");
  return rest.length ? { title: rest.join(" · "), car: car! } : { title: car!, car: "" };
};

const toggled = (list: string[], key: string) => (list.includes(key) ? list.filter((x) => x !== key) : [...list, key]);

/** One row of on / off buttons for the services a setting applies to. Only the OFF ones are stored. */
export function ServiceToggles({ off, onChange, disabled }: { off: string[]; onChange: (off: string[]) => void; disabled?: boolean }) {
  return (
    <div className="xc-services" role="group" aria-label="Services">
      <span className="xc-label">Services</span>
      <div className="xc-chips">
        {CHARGE_SERVICES.map((s) => {
          const on = !off.includes(s);
          return (
            <button key={s} type="button" className={`xc-chip ${on ? "is-on" : ""}`} aria-pressed={on} disabled={disabled} onClick={() => onChange(toggled(off, s))}>
              {on ? <Icon name="check" size={13} strokeWidth={3} /> : <span className="xc-chip__dot" aria-hidden="true" />}{chargeServiceLabel(s)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Inside a vehicle card: a drop-down with an on / off switch for each service of that vehicle. Only the OFF ones are stored. */
export function ServiceDropdown({ off, onChange, disabled, vehicle }: { off: string[]; onChange: (off: string[]) => void; disabled?: boolean; vehicle: string }) {
  const [open, setOpen] = useState(false);
  const count = CHARGE_SERVICES.filter((s) => !off.includes(s)).length;
  return (
    <div className={`xc-drop ${open ? "is-open" : ""}`}>
      <button type="button" className="xc-drop__btn" aria-expanded={open} aria-label={`Services for ${vehicle}`} onClick={() => setOpen(!open)}>
        <span>Services</span>
        <em className={count === CHARGE_SERVICES.length ? "" : "is-part"}>{count === CHARGE_SERVICES.length ? "All on" : count ? `${count} of ${CHARGE_SERVICES.length} on` : "All off"}</em>
        <Icon name="chevron-down" size={14} />
      </button>
      {open && (
        <div className="xc-drop__list" role="group" aria-label={`Services for ${vehicle}`}>
          {CHARGE_SERVICES.map((s) => {
            const on = !off.includes(s);
            return (
              <button key={s} type="button" role="switch" aria-checked={on} className={`xc-drop__row ${on ? "is-on" : ""}`} title={chargeServiceLabel(s)} disabled={disabled} onClick={() => onChange(toggled(off, s))}>
                <span>{chargeServiceLabel(s)}</span>
                <i className="xc-car__switch" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** One card per vehicle: its name with its own on / off switch on top, and that vehicle's amounts underneath. */
export function VehicleCards({ names, off, onChange, disabled, children }: {
  names: VehicleNames;
  off: string[];
  onChange: (off: string[]) => void;
  disabled?: boolean;
  children?: (cls: TariffClass, on: boolean) => ReactNode;
}) {
  return (
    <div className="xc-cars" role="group" aria-label="Vehicles">
      {TARIFF_CLASSES.map((c) => {
        const on = !off.includes(c);
        const { title, car } = vehicleParts(names, c);
        return (
          <div key={c} className={`xc-car ${on ? "is-on" : ""}`}>
            <button type="button" className="xc-car__head" aria-pressed={on} aria-label={`${vehicleName(names, c)}: ${on ? "on" : "off"}`} title={vehicleName(names, c)} disabled={disabled} onClick={() => onChange(toggled(off, c))}>
              <span className="xc-car__name"><strong>{title}</strong><small>{car || String.fromCharCode(160)}</small></span>
              <span className="xc-car__switch" aria-hidden="true" />
            </button>
            {children ? <div className="xc-car__body">{children(c, on)}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

/** A labelled amount inside a vehicle card, with its ₹ or % sign. */
export function Amount({ label, sign, value, onChange, disabled, placeholder, bad, aria }: {
  label: string; sign: "₹" | "%"; value: string; onChange: (v: string) => void; disabled?: boolean; placeholder?: string; bad?: boolean; aria: string;
}) {
  return (
    <label className="xc-amount">
      <span>{label}</span>
      <span className={`xc-amount__box ${value.trim() ? "is-own" : ""} ${bad ? "is-bad" : ""}`} data-sign={sign}>
        <input type="number" inputMode="decimal" min={0} step={sign === "₹" ? "0.01" : "0.5"} value={value} placeholder={placeholder} disabled={disabled} aria-label={aria} onChange={(e) => onChange(e.target.value)} />
      </span>
    </label>
  );
}
