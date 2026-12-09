import { useState, type ReactNode } from "react";
import { byServiceOrder, serviceLabel } from "../../domain/serviceNames";
import { CHARGE_CLASSES, CLASS_LABEL, type ChargeClass } from "../../services/tariffService";
import { Icon } from "../ui";
import "./extraCharges.css";

/** The services a setting can be switched off for, as the server names them, in the office's order. Local is Pickup & Drop. */
export const CHARGE_SERVICES = ["Local", "Local Rental", "One Way", "Round Trip", "Multicity", "Airport Taxi"] as const;
export type ChargeService = (typeof CHARGE_SERVICES)[number];

export const chargeServiceLabel = (s: ChargeService) => serviceLabel(s);

/** Auto and Bike run only inside the city and by the hour. */
export const servicesOf = (c: ChargeClass): readonly ChargeService[] => (c === "auto" || c === "bike" ? ["Local", "Local Rental"] : CHARGE_SERVICES);

export type VehicleNames = Partial<Record<ChargeClass, string>>;
export const vehicleName = (names: VehicleNames, c: ChargeClass) => names[c] ?? (c === "auto" ? "Auto" : c === "bike" ? "Bike" : CLASS_LABEL[c]);

/** "Dzire Or Similar · Sedan" is shown as Sedan, with the car name small under it. */
export const vehicleParts = (names: VehicleNames, c: ChargeClass) => {
  const [car, ...rest] = vehicleName(names, c).split(" · ");
  return rest.length ? { title: rest.join(" · "), car: car! } : { title: car!, car: "" };
};

const toggled = (list: string[], key: string) => (list.includes(key) ? list.filter((x) => x !== key) : [...list, key]);

export type OffByClass = Partial<Record<ChargeClass, string[]>>;

/** The saved lists as one list per vehicle card: a service off for everything shows as off on each card. */
export const offByCard = (d?: { offServices?: string[]; offByClass?: OffByClass } | null): OffByClass =>
  Object.fromEntries(CHARGE_CLASSES.map((c) => [c, servicesOf(c).filter((s) => d?.offServices?.includes(s) || d?.offByClass?.[c]?.includes(s))]));

/** What is saved. Off on every vehicle that runs the service = off for the service as a whole; the rest is kept per vehicle. */
export const splitOff = (offBy: OffByClass) => {
  const offServices: string[] = CHARGE_SERVICES.filter((s) => CHARGE_CLASSES.filter((c) => servicesOf(c).includes(s)).every((c) => offBy[c]?.includes(s)));
  const offByClass: Record<string, string[]> = Object.fromEntries(CHARGE_CLASSES.map((c) => [c, (offBy[c] ?? []).filter((s) => !offServices.includes(s))] as const).filter(([, list]) => list.length));
  return { offServices, offByClass };
};

/** A drop-down that picks the one service being edited (Trip add-ons). */
export function ServicePick<S extends string>({ services, value, onPick }: { services: readonly S[]; value: string; onPick: (s: S) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="xc-pick">
      <div className={`xc-drop ${open ? "is-open" : ""}`}>
        <button type="button" className="xc-drop__btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>Service</span>
          <em className="is-part">{serviceLabel(value)}</em>
          <Icon name="chevron-down" size={14} />
        </button>
        {open && (
          <div className="xc-drop__list" role="radiogroup" aria-label="Service">
            {[...services].sort(byServiceOrder).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={s === value} className={`xc-drop__row ${s === value ? "is-on" : ""}`} onClick={() => { setOpen(false); onPick(s); }}>
                <span>{serviceLabel(s)}</span>
                {s === value ? <Icon name="check" size={13} strokeWidth={3} /> : null}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Inside a vehicle card: a drop-down with an on / off switch for each service of that vehicle. Only the OFF ones are stored. */
export function ServiceDropdown({ off, onChange, disabled, vehicle, services = CHARGE_SERVICES }: { off: string[]; onChange: (off: string[]) => void; disabled?: boolean; vehicle: string; services?: readonly ChargeService[] }) {
  const [open, setOpen] = useState(false);
  const count = services.filter((s) => !off.includes(s)).length;
  return (
    <div className={`xc-drop ${open ? "is-open" : ""}`}>
      <button type="button" className="xc-drop__btn" aria-expanded={open} aria-label={`Services for ${vehicle}`} onClick={() => setOpen(!open)}>
        <span>Services</span>
        <em className={count === services.length ? "" : "is-part"}>{count === services.length ? "All on" : count ? `${count} of ${services.length} on` : "All off"}</em>
        <Icon name="chevron-down" size={14} />
      </button>
      {open && (
        <div className="xc-drop__list" role="group" aria-label={`Services for ${vehicle}`}>
          {services.map((s) => {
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
export function VehicleCards({ names, off, onChange, disabled, children, oneLine }: {
  /** Small cards, every vehicle on one line. */
  oneLine?: boolean;
  names: VehicleNames;
  off: string[];
  onChange: (off: string[]) => void;
  disabled?: boolean;
  children?: (cls: ChargeClass, on: boolean) => ReactNode;
}) {
  return (
    <div className={`xc-cars ${oneLine ? "xc-cars--line" : ""}`} role="group" aria-label="Vehicles">
      {CHARGE_CLASSES.map((c) => {
        const on = !off.includes(c);
        const { title, car } = vehicleParts(names, c);
        return (
          <div key={c} className={`xc-car ${on ? "is-on" : ""}`}>
            <button type="button" className="xc-car__head" aria-pressed={on} aria-label={`${vehicleName(names, c)}: ${on ? "on" : "off"}`} title={vehicleName(names, c)} disabled={disabled} onClick={() => onChange(toggled(off, c))}>
              <span className="xc-car__name"><strong>{title}</strong><small className={car ? undefined : "is-blank"}>{car || String.fromCharCode(160)}</small></span>
              <span className="xc-car__switch" aria-hidden="true" />
            </button>
            {children ? <div className="xc-car__body">{children(c, on)}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

/** A labelled amount inside a vehicle card, with its ₹, % or km sign. */
export function Amount({ label, sign, value, onChange, disabled, placeholder, bad, aria }: {
  label: string; sign: "₹" | "%" | "km"; value: string; onChange: (v: string) => void; disabled?: boolean; placeholder?: string; bad?: boolean; aria: string;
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
