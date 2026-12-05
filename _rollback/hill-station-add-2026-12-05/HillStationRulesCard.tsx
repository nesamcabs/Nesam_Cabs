import { useEffect, useState } from "react";
import { HILL_STATES, HILL_STATIONS, type HillStation } from "../domain/hillStations";
import { useTariff, type Tariff } from "../services/tariffService";
import { saveTariffSection } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { useCan, useCanDo } from "./AccessContext";
import { Notice } from "./FormKit";
import InfoTip from "./ui/InfoTip";
import "../styles/ruleBoard.css";
import "../styles/hillStationRules.css";

type ChargePer = "trip" | "station";

/** The built-in stations plus any added or corrected on the server (matched by id), as the server merges them. */
function stationsOf(tariff: Tariff | null | undefined): HillStation[] {
  const byId = new Map(HILL_STATIONS.map((s) => [s.id, s]));
  for (const s of tariff?.hillStation?.stations ?? []) byId.set(s.id, s);
  return [...byId.values()];
}

/** Is a customer hill amount set for any One Way / Round Trip / Multicity vehicle? Without one nothing is ever added. */
function hasAmount(tariff: Tariff | null | undefined): boolean {
  const scoped = Object.values(tariff?.brandOverrides ?? {}).some((services) =>
    ["One Way", "Round Trip", "Multicity"].some((s) => Object.values(services?.[s] ?? {}).some((row) => Number(row?.hillCharge) > 0)));
  return scoped || Object.values(tariff?.extraCharges?.categories ?? {}).some((row) => Number(row?.customer?.hill) > 0);
}

const savedOff = (tariff: Tariff | null | undefined) => [...(tariff?.hillStation?.disabledStations ?? [])].sort();

/** Service & Fare Settings → Rules & Limits → Hill stations: which places add the hill station charge by itself. */
export default function HillStationRulesCard({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const { tariff, error } = useTariff();
  // The same two rights the server asks for (saveTariffSection).
  const pricing = useCan("pricing");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = pricing && editsSettings;
  const [off, setOff] = useState<string[]>([]);
  const [per, setPer] = useState<ChargePer>("trip");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  // What is saved fills the switches until one is touched.
  useEffect(() => {
    if (tariff === undefined || dirty) return;
    setOff(savedOff(tariff));
    setPer(tariff?.hillStation?.chargePer === "station" ? "station" : "trip");
  }, [tariff, dirty]);

  const stations = stationsOf(tariff);
  const isOn = (id: string) => !off.includes(id);
  const onCount = stations.filter((s) => isOn(s.id)).length;
  const locked = !canEdit || tariff === undefined || busy;
  const touch = () => { setDirty(true); setMsg(null); };
  const setStations = (ids: string[], on: boolean) => {
    touch();
    setOff((current) => (on ? current.filter((id) => !ids.includes(id)) : [...new Set([...current, ...ids])].sort()));
  };

  /** A pincode can serve two hills: a switched-off one is still charged where a switched-on one shares the pincode. */
  const stillChargedBy = (station: HillStation) =>
    stations.filter((o) => o.id !== station.id && isOn(o.id) && o.pincodes.some((p) => station.pincodes.includes(p))).map((o) => o.name);

  const save = async () => {
    if (locked || !dirty) return;
    setBusy(true); setMsg(null);
    try {
      await saveTariffSection({
        section: "hillStation", expectedVersion: tariff?.version ?? 0, reason: "Hill station switches updated",
        data: { enabled: tariff?.hillStation?.enabled === true, chargePer: per, disabledStations: off },
      });
      setDirty(false);
      setMsg({ ok: true, text: "Hill stations saved." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ActionError ? e.message : "It was not saved. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rb-sheet hs-sheet">
      <div className="rb-head">
        <h3>Hill station charge</h3>
        <InfoTip title="Hill station charge"
          what="A One Way, Round Trip or Multicity trip whose pickup, stop or drop is in a switched-on hill station gets the hill charge added by itself."
          how="The place is found by its pincode. The amount for each vehicle is set in Extra charges → Trip add-ons."
          caution="Applies to every brand. Bookings already made keep their fare." />
      </div>
      {error ? <div className="rb-note"><Notice tone="error">The hill stations could not be read: {error}</Notice></div> : null}
      {tariff !== undefined && !hasAmount(tariff) ? (
        <div className="rb-note"><Notice tone="info">No hill charge amount is set, so nothing is added yet. Set it in Extra charges → Trip add-ons.</Notice></div>
      ) : null}

      <div className="hs-bar">
        <strong className="hs-count">{onCount} of {stations.length} on</strong>
        <div className="rb-seg hs-per" role="radiogroup" aria-label="How often the charge is added">
          {([["trip", "Once per trip"], ["station", "For each hill station"]] as const).map(([value, text]) => (
            <button key={value} type="button" role="radio" aria-checked={per === value} disabled={locked} onClick={() => { if (per !== value) { setPer(value); touch(); } }}>{text}</button>
          ))}
        </div>
        <div className="hs-all">
          <button type="button" disabled={locked || onCount === stations.length} onClick={() => setStations(stations.map((s) => s.id), true)}>All on</button>
          <button type="button" disabled={locked || onCount === 0} onClick={() => setStations(stations.map((s) => s.id), false)}>All off</button>
        </div>
      </div>

      {HILL_STATES.map((state) => {
        const here = stations.filter((s) => s.state === state);
        return (
          <section key={state} className="hs-state" aria-label={state}>
            <h4>{state} <span>{here.filter((s) => isOn(s.id)).length} / {here.length}</span></h4>
            <div className="hs-grid">
              {here.map((s) => {
                const via = isOn(s.id) ? [] : stillChargedBy(s);
                return (
                  <div key={s.id} className={`rb-switch ${isOn(s.id) ? "is-on" : ""}`} title={`Pincodes: ${s.pincodes.join(", ")}`}>
                    <label htmlFor={`hill-${s.id}`}>
                      {s.name}
                      {s.tamil ? <small>{s.tamil}</small> : null}
                      {via.length ? <em>Some pincodes still charged as {via.join(", ")}</em> : null}
                    </label>
                    <input id={`hill-${s.id}`} type="checkbox" role="switch" checked={isOn(s.id)} disabled={locked} onChange={(e) => setStations([s.id], e.target.checked)} />
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      {msg ? <div className="rb-note"><Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice></div> : null}
      <div className="rb-foot">
        {canEdit ? <button type="button" onClick={() => void save()} disabled={!dirty || locked}>{busy ? "Saving…" : "Save"}</button> : <p>Changing these needs the Settings permission.</p>}
      </div>
    </div>
  );
}
