import { useEffect, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { saveFareAdjustment } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { useCan, useCanDo } from "./AccessContext";
import { Field, Notice, inputCls, primaryBtn } from "./FormKit";
import { isoDateIST } from "../utils/time";
import { DateField } from "./DateTimePicker";
import InfoTip from "./ui/InfoTip";
import { OnSwitch } from "./RateTable";
import { CHARGE_CLASSES } from "../services/tariffService";
import { CHARGE_SERVICES, ServiceDropdown, VehicleCards, chargeServiceLabel, offByCard, servicesOf, splitOff, vehicleName, vehicleParts, type OffByClass, type VehicleNames } from "./extraCharges/ScopeToggles";

interface Stored {
  enabled: boolean;
  name: string;
  direction: "increase" | "decrease";
  percent: number;
  startDate: string;
  endDate: string;
  reason: string;
  version: number;
  updatedByName?: string;
  offServices?: string[];
  offClasses?: string[];
  offByClass?: OffByClass;
  perVehicle?: boolean;
  rates?: Record<string, Record<string, number>>;
  unit?: "per_km";
  perKm?: number;
  kmRates?: Record<string, Record<string, number>>;
}

/** The most rupees per km (the server checks the same). */
const MAX_PER_KM = 50;

/** The typed percentage of each service and vehicle, keyed "service|class". */
type Grid = Record<string, string>;
const gridOf = (rates: Stored["rates"]): Grid => Object.fromEntries(Object.entries(rates ?? {}).flatMap(([s, row]) => Object.entries(row).map(([c, v]) => [`${s}|${c}`, String(v)])));

/** Effective now, on the India calendar. */
function status(s: Stored | null, today: string): { label: string; tone: "ok" | "warn" | "off" } {
  const value = s?.unit === "per_km" ? Math.max(s.perKm ?? 0, ...Object.values(s.kmRates ?? {}).flatMap((row) => Object.values(row))) : s?.percent ?? 0;
  if (!s || !s.enabled || !(value > 0)) return { label: "Not active", tone: "off" };
  if (s.startDate && today < s.startDate) return { label: `Scheduled from ${s.startDate}`, tone: "warn" };
  if (s.endDate && today > s.endDate) return { label: "Ended", tone: "off" };
  return { label: "Active now", tone: "ok" };
}

/**
 * One adjustment, a percentage or rupees per km, applied to the package fare of every vehicle
 * category (festival pricing, a promotional reduction…). It is applied once to
 * the base package — never compounded — and each booking shows it as its own line.
 */
export default function FareAdjustmentCard({ names = {}, onStatus }: { names?: VehicleNames; onStatus?: (on: boolean) => void }) {
  const holdsPricing = useCan("pricing");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsPricing && editsSettings;
  const [stored, setStored] = useState<Stored | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ enabled: false, name: "", direction: "increase" as "increase" | "decrease", percent: "", startDate: "", endDate: "", reason: "" });
  const [dirty, setDirty] = useState(false);
  const [offBy, setOffBy] = useState<OffByClass>({});
  const [offClasses, setOffClasses] = useState<string[]>([]);
  const [perVehicle, setPerVehicle] = useState(false);
  const [grid, setGrid] = useState<Grid>({});
  // Per km has its own amount and boxes, so a percentage is never read as rupees or the other way round.
  const [byKm, setByKm] = useState(false);
  const [perKmText, setPerKmText] = useState("");
  const [kmGrid, setKmGrid] = useState<Grid>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(
    () =>
      subscribeToDocument<Stored>("business_config/fare_adjustment", (d) => {
        setStored(d);
        setError(null);
        if (!dirty) setForm({ enabled: d?.enabled ?? false, name: d?.name ?? "", direction: d?.direction ?? "increase", percent: d ? String(d.percent) : "", startDate: d?.startDate ?? "", endDate: d?.endDate ?? "", reason: d?.reason ?? "" });
        if (!dirty) {
          setOffBy(offByCard(d));
          setOffClasses(d?.offClasses ?? []);
          setPerVehicle(d?.perVehicle === true);
          setGrid(gridOf(d?.rates));
          setByKm(d?.unit === "per_km");
          setPerKmText(d?.unit === "per_km" ? String(d.perKm ?? "") : "");
          setKmGrid(gridOf(d?.kmRates));
        }
      }, setError),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setDirty(true);
    setMsg(null);
  };

  const touch = () => { setDirty(true); setMsg(null); };
  const pct = Number(form.percent);
  const perKm = Number(perKmText);
  const activeGrid = byKm ? kmGrid : grid;
  const setActiveGrid = byKm ? setKmGrid : setGrid;
  const mainText = byKm ? perKmText : form.percent;
  const main = byKm ? perKm : pct;
  const typed = perVehicle ? Object.values(activeGrid).filter((v) => v.trim() !== "") : [];
  const gridMax = byKm ? MAX_PER_KM : form.direction === "decrease" ? 99.99 : 100;
  const badGrid = typed.some((v) => !(Number(v) >= 0 && Number(v) <= gridMax));
  const problem =
    byKm && mainText.trim() !== "" && (!Number.isFinite(main) || main < 0 || main > MAX_PER_KM) ? `Enter an amount from ₹0 to ₹${MAX_PER_KM} per km.`
    : !byKm && form.percent.trim() !== "" && (!Number.isFinite(pct) || pct < 0 || pct > 100) ? "Enter a percentage from 0 to 100."
    : !byKm && form.direction === "decrease" && pct >= 100 ? "A decrease must be below 100%."
    : form.endDate && form.startDate && form.endDate < form.startDate ? "The end date is before the start date."
    : form.enabled && !form.name.trim() ? "Enter a name for the adjustment."
    : badGrid ? (byKm ? `Each amount must be from ₹0 to ₹${MAX_PER_KM} per km.` : form.direction === "decrease" ? "Each percentage must be from 0 to below 100." : "Each percentage must be from 0 to 100.")
    : form.enabled && !(main > 0) && !typed.some((v) => Number(v) > 0) ? (byKm ? "Enter the amount per km." : "Enter the percentage.")
    : form.enabled && form.reason.trim().length < 5 ? "Give a short reason."
    : null;

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const rates: Record<string, Record<string, number>> = {};
      for (const [key, v] of Object.entries(activeGrid)) {
        const [service, cls] = key.split("|") as [string, string];
        if (v.trim() !== "") (rates[service] ??= {})[cls] = Number(v);
      }
      const { offServices, offByClass } = splitOff(offBy);
      const saved = await saveFareAdjustment({
        offServices, offByClass, offClasses, perVehicle,
        // A server that does not know per km yet sees 0% and applies nothing.
        ...(byKm ? { unit: "per_km" as const, perKm: Number.isFinite(perKm) ? perKm : 0, kmRates: rates, rates: {}, percent: 0 } : { unit: "percent" as const, rates, percent: Number.isFinite(pct) ? pct : 0 }),
        enabled: form.enabled, name: form.name.trim(), direction: form.direction,
        startDate: form.startDate, endDate: form.endDate, reason: form.reason.trim(), expectedVersion: stored?.version ?? 0,
      });
      setDirty(false);
      if (byKm && !saved.byKm) setMsg({ tone: "error", text: "Saved, but the server is not updated yet: the per km amount is not applied to any fare." });
      else if ((!saved.scoped && (perVehicle || offServices.length || offClasses.length)) || (!saved.byVehicle && Object.keys(offByClass).length)) setMsg({ tone: "error", text: "Saved, but the server is not updated yet: the services and vehicles you switched off still get the adjustment." });
      else setMsg({ tone: "ok", text: form.enabled ? "Saved. New bookings use it; existing bookings keep their fare." : "Saved. The adjustment is switched off." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The adjustment was not saved." });
    } finally {
      setBusy(false);
    }
  };

  const st = status(stored ?? null, isoDateIST(new Date()));
  const savedOn = stored?.enabled === true;
  useEffect(() => { if (stored !== undefined) onStatus?.(savedOn); }, [savedOn, stored === undefined]); // eslint-disable-line react-hooks/exhaustive-deps
  const sign = form.direction === "increase" ? 1 : -1;
  const example = !mainText || !Number.isFinite(main) ? null : byKm ? Math.round(300 * main * 100) / 100 : Math.round(10000 * (1 + sign * (pct / 100)));

  return (
    // Not clipped: the date pickers open over the card's edge.
    <section className="xc-card" aria-label="Global fare adjustment">
      <div className="xc-card__head">
        <h3 className="xc-card__title">Global fare adjustment<InfoTip title="Global fare adjustment" what="Raises or lowers the package fare, on every brand, by a percentage or by an amount for each km." how="Per km: the amount × the km the fare covers (for example the One Way minimum km, or a rental package's included km). Extra km driven are adjusted the same way on the final bill." caution="Applied once, never on top of an earlier adjustment. A discount is taken off after it. The partner payout does not change." /></h3>
        <div className="xc-card__aside">
        <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${st.tone === "ok" ? "bg-green-50 text-green-800 border-green-300" : st.tone === "warn" ? "bg-amber-50 text-amber-900 border-amber-300" : "bg-gray-100 text-gray-700 border-gray-300"}`}>
          {stored === undefined ? "Loading…" : st.label}
        </span>
        <OnSwitch label={form.enabled ? "On" : "Off"} checked={form.enabled} onChange={(on) => set("enabled", on)} disabled={!canEdit} />
        </div>
      </div>
      <VehicleCards oneLine names={names} off={offClasses} disabled={!canEdit || busy}onChange={(v) => { setOffClasses(v); touch(); }}>
        {(c, carOn) => <ServiceDropdown services={servicesOf(c)} vehicle={vehicleName(names, c)} off={offBy[c] ?? []} disabled={!canEdit || busy || !carOn} onChange={(v) => { setOffBy((a) => ({ ...a, [c]: v })); touch(); }} />}
      </VehicleCards>
      <div className="xc-card__body fm-adjust">
      {error && <Notice tone="error">{error}</Notice>}
      <div className="fm-center-grid">
        {/* Not a <label>: it holds two buttons. */}
        <div>
          <span className="block text-[12px] font-medium text-muted mb-1.5">Direction</span>
          <div className="fm-two" role="radiogroup" aria-label="Direction">
            {([["increase", "Increase (+)"], ["decrease", "Decrease (−)"]] as const).map(([value, text]) => (
              <button key={value} type="button" role="radio" aria-checked={form.direction === value} className={form.direction === value ? "is-on" : ""} disabled={!canEdit} onClick={() => { if (form.direction !== value) set("direction", value); }}>{text}</button>
            ))}
          </div>
        </div>
        <div>
          <span className="block text-[12px] font-medium text-muted mb-1.5">Rate</span>
          <div className="fm-two" role="radiogroup" aria-label="Rate">
            {([[false, "Same for all"], [true, "Each one differs"]] as const).map(([value, label]) => (
              <button key={label} type="button" role="radio" aria-checked={perVehicle === value} className={perVehicle === value ? "is-on" : ""} disabled={!canEdit} onClick={() => { if (perVehicle !== value) { setPerVehicle(value); touch(); } }}>{label}</button>
            ))}
          </div>
        </div>
        {/* Not a <label>: it holds two buttons beside the box. */}
        <div>
          <span className="block text-[12px] font-medium text-muted mb-1.5">{byKm ? (perVehicle ? "₹ per km for empty boxes" : "₹ per km") : perVehicle ? "Percentage for empty boxes" : "Percentage"}</span>
          <div className="flex gap-2">
            <input value={mainText} onChange={(e) => { const v = e.target.value.replace(/[^\d.]/g, ""); if (byKm) { setPerKmText(v); touch(); } else set("percent", v); }} inputMode="decimal" disabled={!canEdit} className={`${inputCls} flex-1 min-w-0`} aria-label={byKm ? "Amount per km in rupees" : "Percentage"} />
            <div className="fm-two shrink-0 w-[132px]" role="radiogroup" aria-label="Adjust by">
              {([[false, "%"], [true, "₹ / km"]] as const).map(([value, label]) => (
                <button key={label} type="button" role="radio" aria-checked={byKm === value} className={byKm === value ? "is-on" : ""} disabled={!canEdit} onClick={() => { if (byKm !== value) { setByKm(value); touch(); } }}>{label}</button>
              ))}
            </div>
          </div>
        </div>
        <Field label="Name"><input value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={80} disabled={!canEdit} className={inputCls} /></Field>
        <Field label="Start date (optional)"><DateField label="Start date" value={form.startDate} onChange={(v) => set("startDate", v)} disabled={!canEdit} className={inputCls} /></Field>
        <Field label="End date (optional)"><DateField label="End date" value={form.endDate} onChange={(v) => set("endDate", v)} disabled={!canEdit} className={inputCls} /></Field>
        <div className="xc-wide"><Field label="Reason"><input value={form.reason} onChange={(e) => set("reason", e.target.value)} maxLength={300} disabled={!canEdit} className={inputCls} /></Field></div>
      </div>
      {example !== null && !problem && (
        <p className="fm-preview">{byKm ? <>Example: on a 300 km fare, <strong>₹{example.toLocaleString("en-IN")}</strong> is {sign > 0 ? "added" : "taken off"}</> : <>Example: a ₹10,000 package fare becomes <strong>₹{example.toLocaleString("en-IN")}</strong></>}</p>
      )}
      {problem && dirty && <p className="text-sm font-semibold text-red-700" role="alert">{problem}</p>}
      {msg && <Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice>}
      </div>
      {perVehicle && (
        <div className="fm-scroll">
          <table className="fm-table" aria-label={byKm ? "Amount per km for each service and vehicle" : "Percentage for each service and vehicle"} style={{ minWidth: 190 + CHARGE_CLASSES.length * 110 }}>
            <thead>
              <tr>
                <th className="fm-corner" scope="col">{byKm ? "₹ / km by service" : "% by service"}</th>
                {CHARGE_CLASSES.map((c) => <th key={c} scope="col" className="fm-vehicle" title={vehicleName(names, c)}><span className="fm-vehicle__name">{vehicleParts(names, c).title}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {CHARGE_SERVICES.map((s) => (
                <tr key={s}>
                  <th scope="row" className="fm-field"><span className="fm-field__row"><span className="fm-field__label">{chargeServiceLabel(s)}</span></span></th>
                  {CHARGE_CLASSES.map((c) => !servicesOf(c).includes(s) ? <td key={c} className="text-center text-faint" title={`${vehicleName(names, c)} does not run ${chargeServiceLabel(s)}`}>—</td> : (
                    <td key={c}>
                      <input className={`fm-input ${(activeGrid[`${s}|${c}`] ?? "").trim() ? "is-own" : ""}`} inputMode="decimal" placeholder={offBy[c]?.includes(s) || offClasses.includes(c) ? "Off" : mainText || "0"} disabled={!canEdit || offBy[c]?.includes(s) || offClasses.includes(c)}
                        value={activeGrid[`${s}|${c}`] ?? ""} onChange={(e) => { const v = e.target.value.replace(/[^\d.]/g, ""); setActiveGrid((g) => ({ ...g, [`${s}|${c}`]: v })); touch(); }} aria-label={`${byKm ? "Rupees per km" : "Percentage"}: ${chargeServiceLabel(s)}, ${vehicleName(names, c)}`} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="fm-foot">
        <div className="fm-foot__row">
          <span className="fm-foot__note">{stored?.updatedByName && `Last changed by ${stored.updatedByName} (version ${stored.version}).`}</span>
          <div className="fm-foot__actions">{canEdit ? <button onClick={save} disabled={!dirty || !!problem || busy} className={primaryBtn}>{busy ? "Saving…" : "Save adjustment"}</button> : <span className="text-sm text-muted">Changing this needs pricing access.</span>}</div>
        </div>
      </div>
    </section>
  );
}
