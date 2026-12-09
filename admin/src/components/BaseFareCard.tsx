import { useEffect, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { saveBaseFare, type BaseFareService } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { TARIFF_CLASSES, type ChargeClass } from "../services/tariffService";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, primaryBtn } from "./FormKit";
import InfoTip from "./ui/InfoTip";
import { MORE_HELP } from "../domain/helpContent";
import { Amount, vehicleName, vehicleParts, chargeServiceLabel, type VehicleNames } from "./extraCharges/ScopeToggles";

/** The services a base fare can be set for: the ones that run outside the city. Local services keep their own district fares. */
export const BASE_FARE_SERVICES: readonly BaseFareService[] = ["One Way", "Round Trip", "Multicity", "Airport Taxi"];
type Cell = { customer: string; partner: string; km: string };
type Cells = Record<string, Partial<Record<BaseFareService, Cell>>>;
interface Stored {
  enabled?: Partial<Record<BaseFareService, boolean>>;
  rates?: Record<string, Partial<Record<BaseFareService, { customer?: number; partner?: number; km?: number }>>>;
  version?: number;
  updatedByName?: string;
}

const MAX_RUPEES = 1_000_000;
const MAX_KM = 5000;
const blank: Cell = { customer: "", partner: "", km: "" };
const text = (v: number | undefined) => (typeof v === "number" ? String(v) : "");
const touched = (c: Cell | undefined) => !!c && (c.customer.trim() !== "" || c.partner.trim() !== "" || c.km.trim() !== "");
const within = (v: string, max: number) => v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) <= max;
const complete = (c: Cell | undefined) => !!c && within(c.customer, MAX_RUPEES) && within(c.partner, MAX_RUPEES) && within(c.km, MAX_KM);

/**
 * Base fare (Fare Settings → Extra charges): a fixed starting amount that covers the first km of a trip, for One Way, Round Trip,
 * Multicity and Airport Taxi, with an on / off switch for each service. Per car: what the customer pays, what the partner gets and
 * the km it covers. Switched off, or a car left blank, the fare is worked out as it always was.
 */
export default function BaseFareCard({ names = {}, onStatus }: { names?: VehicleNames; onStatus?: (on: boolean) => void }) {
  const holdsPricing = useCan("pricing");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsPricing && editsSettings;
  const [stored, setStored] = useState<Stored | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [service, setService] = useState<BaseFareService>("One Way");
  const [enabled, setEnabled] = useState<Record<BaseFareService, boolean>>({ "One Way": false, "Round Trip": false, Multicity: false, "Airport Taxi": false });
  const [cells, setCells] = useState<Cells>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(
    () =>
      subscribeToDocument<Stored>("business_config/base_fare", (d) => {
        setStored(d);
        setError(null);
        if (!dirty) {
          setEnabled(Object.fromEntries(BASE_FARE_SERVICES.map((s) => [s, d?.enabled?.[s] === true])) as Record<BaseFareService, boolean>);
          setCells(Object.fromEntries(TARIFF_CLASSES.map((c) => [c, Object.fromEntries(BASE_FARE_SERVICES.map((s) => {
            const r = d?.rates?.[c]?.[s];
            return [s, r ? { customer: text(r.customer), partner: text(r.partner), km: text(r.km) } : { ...blank }];
          }))])) as Cells);
        }
      }, setError),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const anyOn = BASE_FARE_SERVICES.some((s) => stored?.enabled?.[s] === true);
  useEffect(() => { if (stored !== undefined) onStatus?.(anyOn); }, [anyOn, stored === undefined]); // eslint-disable-line react-hooks/exhaustive-deps

  const cell = (c: string, s: BaseFareService): Cell => cells[c]?.[s] ?? blank;
  const setCell = (c: string, s: BaseFareService, field: keyof Cell, v: string) => {
    setCells((all) => ({ ...all, [c]: { ...all[c], [s]: { ...(all[c]?.[s] ?? blank), [field]: v } } }));
    setDirty(true);
    setMsg(null);
  };

  // A car with something typed needs all three numbers; a switch that is on needs at least one finished car.
  const half = TARIFF_CLASSES.flatMap((c) => BASE_FARE_SERVICES.filter((s) => touched(cell(c, s)) && !complete(cell(c, s))).map((s) => ({ c, s })))[0];
  const empty = BASE_FARE_SERVICES.find((s) => enabled[s] && !TARIFF_CLASSES.some((c) => complete(cell(c, s))));
  const problem = half ? `${vehicleName(names, half.c)} · ${chargeServiceLabel(half.s)}: enter what the customer pays, what the partner gets and the km it covers, each above zero, or clear all three.`
    : empty ? `${chargeServiceLabel(empty)} is on but no vehicle has a base fare. Enter at least one, or switch it off.` : null;

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const rates: Record<string, Partial<Record<BaseFareService, { customer: number; partner: number; km: number } | null>>> = {};
      for (const c of TARIFF_CLASSES) {
        rates[c] = Object.fromEntries(BASE_FARE_SERVICES.map((s) => {
          const x = cell(c, s);
          return [s, complete(x) ? { customer: Number(x.customer), partner: Number(x.partner), km: Number(x.km) } : null];
        }));
      }
      await saveBaseFare({ enabled, rates, expectedVersion: stored?.version ?? 0 });
      setDirty(false);
      setMsg({ tone: "ok", text: "Saved. New quotes and bookings use it; existing bookings keep their fare." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The base fare was not saved." });
    } finally {
      setBusy(false);
    }
  };

  const on = enabled[service];
  const off = !canEdit || busy;
  return (
    <section className="xc-card" aria-label="Base fare">
      <div className="xc-card__head">
        <h3 className="xc-card__title">Base fare<InfoTip {...MORE_HELP.baseFare} current={stored === undefined ? undefined : anyOn ? "On" : "Off"} /></h3>
      </div>
      {error && <div className="xc-card__body"><Notice tone="error">{error}</Notice></div>}
      {/* One tile and one On / Off switch for each service: the tile picks which service's amounts are shown below. */}
      <div className="xc-svcs" role="group" aria-label="Services">
        {BASE_FARE_SERVICES.map((s) => (
          <div key={s} className={`xc-svc ${service === s ? "is-open" : ""} ${enabled[s] ? "is-on" : ""}`}>
            <button type="button" className="xc-svc__pick" aria-current={service === s ? "true" : undefined} onClick={() => setService(s)}>
              <strong>{chargeServiceLabel(s)}</strong>
              <small>{enabled[s] ? "On" : "Off"}</small>
            </button>
            <button type="button" role="switch" aria-checked={enabled[s]} aria-label={`Base fare for ${chargeServiceLabel(s)}`} className="xc-svc__sw" disabled={off}
              onClick={() => { setEnabled((e) => ({ ...e, [s]: !e[s] })); setService(s); setDirty(true); setMsg(null); }}><i aria-hidden="true" /></button>
          </div>
        ))}
      </div>
      <p className="xc-base-note">
        The <strong>base fare</strong> covers the first km of the trip. Each km beyond it is charged at the vehicle&rsquo;s usual per-km rate; driver allowance, night allowance and GST work as before.
        A vehicle left blank keeps its usual fare{service === "Round Trip" ? ". Short same-day, overnight and time-based round trips keep their own packages" : ""}.
      </p>
      <div className="xc-cars xc-cars--base" role="group" aria-label={`Base fare for ${chargeServiceLabel(service)}`}>
        {TARIFF_CLASSES.map((c) => {
          const { title, car } = vehicleParts(names, c as ChargeClass);
          const x = cell(c, service), bad = touched(x) && !complete(x);
          return (
            <div key={c} className={`xc-car ${on ? "is-on" : ""}`}>
              <div className="xc-car__head xc-car__head--static" title={vehicleName(names, c as ChargeClass)}>
                <span className="xc-car__name"><strong>{title}</strong><small className={car ? undefined : "is-blank"}>{car || String.fromCharCode(160)}</small></span>
              </div>
              <div className="xc-car__body">
                <Amount label="Customer pays" sign="₹" placeholder="0" value={x.customer} disabled={off || !on} bad={bad && !within(x.customer, MAX_RUPEES)} aria={`Customer pays, ${vehicleName(names, c as ChargeClass)}`} onChange={(v) => setCell(c, service, "customer", v)} />
                <Amount label="Partner gets" sign="₹" placeholder="0" value={x.partner} disabled={off || !on} bad={bad && !within(x.partner, MAX_RUPEES)} aria={`Partner gets, ${vehicleName(names, c as ChargeClass)}`} onChange={(v) => setCell(c, service, "partner", v)} />
                <Amount label="Covers first" sign="km" placeholder="0" value={x.km} disabled={off || !on} bad={bad && !within(x.km, MAX_KM)} aria={`Km covered, ${vehicleName(names, c as ChargeClass)}`} onChange={(v) => setCell(c, service, "km", v)} />
              </div>
            </div>
          );
        })}
      </div>
      {problem && dirty && <p className="ds-error m-3" role="alert">{problem}</p>}
      {msg && <div className="xc-card__body"><Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice></div>}
      <div className="fm-foot">
        <div className="fm-foot__row">
          <span className="fm-foot__note">{stored?.updatedByName ? `Last changed by ${stored.updatedByName} (version ${stored.version}).` : ""}</span>
          <div className="fm-foot__actions">{canEdit ? <button onClick={save} disabled={!dirty || !!problem || busy} className={primaryBtn}>{busy ? "Saving…" : "Save base fare"}</button> : <span className="text-sm text-muted">Changing this needs pricing access.</span>}</div>
        </div>
      </div>
    </section>
  );
}
