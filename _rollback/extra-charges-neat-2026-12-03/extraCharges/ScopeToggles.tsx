import { serviceLabel } from "../../domain/serviceNames";
import { CLASS_LABEL, TARIFF_CLASSES, type TariffClass } from "../../services/tariffService";
import "./extraCharges.css";

/** The services a setting can be switched off for, as the server names them. Pickup & Drop is priced as One Way. */
export const CHARGE_SERVICES = ["One Way", "Round Trip", "Multicity", "Airport Taxi", "Local Rental"] as const;
export type ChargeService = (typeof CHARGE_SERVICES)[number];

export const chargeServiceLabel = (s: ChargeService) => (s === "One Way" ? "One Way / Pickup & Drop" : serviceLabel(s));

export type VehicleNames = Partial<Record<TariffClass, string>>;
export const vehicleName = (names: VehicleNames, c: TariffClass) => names[c] ?? CLASS_LABEL[c];

const toggled = (list: string[], key: string) => (list.includes(key) ? list.filter((x) => x !== key) : [...list, key]);

function Row({ title, items, off, onChange, disabled }: {
  title: string; items: { key: string; label: string }[]; off: string[]; onChange: (off: string[]) => void; disabled?: boolean;
}) {
  return (
    <div className="xc-row" role="group" aria-label={title}>
      <span className="xc-row__title">{title}</span>
      <div className="xc-chips">
        {items.map((it) => {
          const on = !off.includes(it.key);
          return (
            <button key={it.key} type="button" className={`xc-chip ${on ? "is-on" : ""}`} aria-pressed={on} disabled={disabled} onClick={() => onChange(toggled(off, it.key))}>
              <span className="xc-chip__dot" aria-hidden="true" />{it.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Two rows of on / off buttons: which services and which vehicles a setting applies to. Only the OFF ones are stored. */
export default function ScopeToggles({ names, offServices, offClasses, onServices, onClasses, disabled }: {
  names: VehicleNames;
  offServices: string[];
  offClasses: string[];
  onServices: (off: string[]) => void;
  onClasses: (off: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="xc-scope">
      <Row title="Services" items={CHARGE_SERVICES.map((s) => ({ key: s, label: chargeServiceLabel(s) }))} off={offServices} onChange={onServices} disabled={disabled} />
      <Row title="Vehicles" items={TARIFF_CLASSES.map((c) => ({ key: c, label: vehicleName(names, c) }))} off={offClasses} onChange={onClasses} disabled={disabled} />
    </div>
  );
}
