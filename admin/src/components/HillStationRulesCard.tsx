import { useEffect, useState } from "react";
import { HILL_STATES, HILL_STATIONS, type HillState, type HillStation } from "../domain/hillStations";
import { newHillStation, type NewHillStation } from "../domain/hillStationAdd";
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
function stationsOf(extra: HillStation[]): HillStation[] {
  const byId = new Map(HILL_STATIONS.map((s) => [s.id, s]));
  for (const s of extra) byId.set(s.id, s);
  return [...byId.values()];
}

const BUILT_IN = new Set(HILL_STATIONS.map((s) => s.id));
const BLANK: NewHillStation = { name: "", tamil: "", state: "Tamil Nadu", pincodes: "" };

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
  const [extra, setExtra] = useState<HillStation[]>([]);
  /** The "Add hill station" form; null while it is closed. */
  const [adding, setAdding] = useState<NewHillStation | null>(null);
  const [addProblem, setAddProblem] = useState("");
  /** The added station whose Remove was pressed once. */
  const [removing, setRemoving] = useState("");

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  // What is saved fills the switches until one is touched.
  useEffect(() => {
    if (tariff === undefined || dirty) return;
    setOff(savedOff(tariff));
    setPer(tariff?.hillStation?.chargePer === "station" ? "station" : "trip");
    setExtra(tariff?.hillStation?.stations ?? []);
  }, [tariff, dirty]);

  const stations = stationsOf(extra);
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

  /** Saves everything on the card: the switches, how often it is charged and the added stations. */
  const write = async (next: { off: string[]; extra: HillStation[] }, reason: string, done: string) => {
    setBusy(true); setMsg(null);
    try {
      await saveTariffSection({
        section: "hillStation", expectedVersion: tariff?.version ?? 0, reason,
        data: { enabled: tariff?.hillStation?.enabled === true, chargePer: per, disabledStations: next.off, stations: next.extra },
      });
      setOff(next.off); setExtra(next.extra);
      setDirty(false);
      setMsg({ ok: true, text: done });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ActionError ? e.message : "It was not saved. Please try again." });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (locked || !dirty) return;
    void write({ off, extra }, "Hill station switches updated", "Hill stations saved.");
  };

  const type = (change: Partial<NewHillStation>) => { setAdding((f) => (f ? { ...f, ...change } : f)); setAddProblem(""); };

  const add = async () => {
    if (locked || !adding) return;
    const made = newHillStation(adding, stations);
    if ("problem" in made) { setAddProblem(made.problem); return; }
    if (extra.length >= 80) { setAddProblem("No more hill stations can be added."); return; }
    const ok = await write({ off, extra: [...extra, made.station] }, `Hill station added: ${made.station.name}`, `${made.station.name} added.`);
    if (ok) setAdding(null);
  };

  const remove = (station: HillStation) => {
    if (locked) return;
    if (removing !== station.id) { setRemoving(station.id); return; }
    setRemoving("");
    void write({ off: off.filter((id) => id !== station.id), extra: extra.filter((s) => s.id !== station.id) }, `Hill station removed: ${station.name}`, `${station.name} removed.`);
  };

  const shared = adding ? stations.filter((s) => s.pincodes.some((p) => adding.pincodes.split(/[\s,;]+/).includes(p))).map((s) => s.name) : [];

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
          {canEdit ? <button type="button" className="hs-new" disabled={locked || !!adding} onClick={() => { setAdding(BLANK); setAddProblem(""); setMsg(null); }}>+ Add hill station</button> : null}
          <button type="button" disabled={locked || onCount === stations.length} onClick={() => setStations(stations.map((s) => s.id), true)}>All on</button>
          <button type="button" disabled={locked || onCount === 0} onClick={() => setStations(stations.map((s) => s.id), false)}>All off</button>
        </div>
      </div>

      {adding ? (
        <form className="hs-add" aria-label="Add hill station" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <h4>
            New hill station
            <InfoTip title="New hill station"
              what="A trip whose pickup, stop or drop has one of these pincodes gets the hill charge."
              how="Enter every 6-digit post office pincode on and around the hill, separated by commas."
              caution="A pincode shared with a town below the hill charges that town too." />
          </h4>
          <div className="hs-fields">
            <label>Name<input autoFocus value={adding.name} maxLength={80} onChange={(e) => type({ name: e.target.value })} placeholder="Sirumalai" /></label>
            <label>Tamil name (optional)<input value={adding.tamil} maxLength={80} onChange={(e) => type({ tamil: e.target.value })} placeholder="சிறுமலை" /></label>
            <label>State<select value={adding.state} onChange={(e) => type({ state: e.target.value as HillState })}>{HILL_STATES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            <label>Pincodes<input value={adding.pincodes} inputMode="numeric" onChange={(e) => type({ pincodes: e.target.value })} placeholder="624003, 624004" /></label>
          </div>
          {shared.length ? <p className="hs-shared">A pincode here is already in {shared.join(", ")}.</p> : null}
          {addProblem ? <p className="rb-error" role="alert">{addProblem}</p> : null}
          <div className="hs-add-foot">
            <button type="button" disabled={busy} onClick={() => setAdding(null)}>Cancel</button>
            <button type="submit" className="hs-new" disabled={locked}>{busy ? "Saving…" : "Add and save"}</button>
          </div>
        </form>
      ) : null}

      {msg ? <div className="rb-note"><Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice></div> : null}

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
                    {canEdit && !BUILT_IN.has(s.id) ? (
                      <button type="button" className="hs-remove" disabled={locked} onClick={() => remove(s)} onBlur={() => setRemoving("")}>
                        {removing === s.id ? "Remove?" : "Remove"}
                      </button>
                    ) : null}
                    <input id={`hill-${s.id}`} type="checkbox" role="switch" checked={isOn(s.id)} disabled={locked} onChange={(e) => setStations([s.id], e.target.checked)} />
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      <div className="rb-foot">
        {canEdit ? <button type="button" onClick={save} disabled={!dirty || locked}>{busy ? "Saving…" : "Save"}</button> : <p>Changing these needs the Settings permission.</p>}
      </div>
    </div>
  );
}
