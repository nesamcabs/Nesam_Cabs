import { useEffect, useState } from "react";
import { GST_STATES } from "../domain/gstStates";
import { circlesMeet, HILL_STATES, HILL_STATIONS, type HillState, type HillStation } from "../domain/hillStations";
import { newHillStation, placeAsHillStation } from "../domain/hillStationAdd";
import { useTariff, type Tariff } from "../services/tariffService";
import { saveTariffSection } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { useCan, useCanDo } from "./AccessContext";
import { Notice } from "./FormKit";
import InfoTip from "./ui/InfoTip";
import { Button } from "./ui";
import PlacePicker, { emptyChoice, usePlaceScope } from "./PlacePicker";
import { tamilNameOf } from "./localFares/model";
import { displayName } from "../utils/displayFormat";
import "../styles/ruleBoard.css";
import "../styles/hillStationRules.css";
import "./bookingPlacesRow.css";

type ChargePer = "trip" | "station";

/** The built-in stations plus any added or corrected on the server (matched by id), as the server merges them. */
function stationsOf(extra: HillStation[]): HillStation[] {
  const byId = new Map(HILL_STATIONS.map((s) => [s.id, s]));
  for (const s of extra) byId.set(s.id, s);
  return [...byId.values()];
}

const BUILT_IN = new Set(HILL_STATIONS.map((s) => s.id));
const savedRemoved = (tariff: Tariff | null | undefined) => tariff?.hillStation?.removedStations ?? [];
/** The states a hill station can be added in, by the GST code the place boxes use. */
const STATE_OPTIONS = HILL_STATES.map((name) => ({ value: GST_STATES.find(([, n]) => n === name)?.[0] ?? "", label: name }));
const noCities = () => [];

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
  /** The place chosen to be added, with the same boxes as Booking rules. */
  const [pick, setPick] = useState(emptyChoice);
  const scope = usePlaceScope(pick);
  const [addProblem, setAddProblem] = useState("");
  /** Built-in stations taken off the list. */
  const [removed, setRemoved] = useState<string[]>([]);
  /** The station whose Remove was pressed once. */
  const [removing, setRemoving] = useState("");

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  // What is saved fills the switches until one is touched.
  useEffect(() => {
    if (tariff === undefined || dirty) return;
    setOff(savedOff(tariff));
    setPer(tariff?.hillStation?.chargePer === "station" ? "station" : "trip");
    setExtra(tariff?.hillStation?.stations ?? []);
    setRemoved(savedRemoved(tariff));
  }, [tariff, dirty]);

  const every = stationsOf(extra);
  const stations = every.filter((s) => !removed.includes(s.id));
  const gone = every.filter((s) => removed.includes(s.id));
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
    stations.filter((o) => o.id !== station.id && isOn(o.id) && o.pincodes.some((p) => station.pincodes.includes(p)) && circlesMeet(o.near, station.near)).map((o) => o.name);

  /** Saves everything on the card: the switches, how often it is charged, the added and the removed stations. */
  const write = async (next: { off: string[]; extra: HillStation[]; removed: string[] }, reason: string, done: string) => {
    setBusy(true); setMsg(null);
    try {
      await saveTariffSection({
        section: "hillStation", expectedVersion: tariff?.version ?? 0, reason,
        data: { enabled: tariff?.hillStation?.enabled === true, chargePer: per, disabledStations: next.off, stations: next.extra, removedStations: next.removed },
      });
      setOff(next.off); setExtra(next.extra); setRemoved(next.removed);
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
    void write({ off, extra, removed }, "Hill station switches updated", "Hill stations saved.");
  };

  const stateName = STATE_OPTIONS.find((o) => o.value === pick.state)?.label as HillState | undefined;

  /** Only a district is chosen: "All zones", "All areas" and "All PIN codes". */
  const wholeDistrict = !!pick.city && !pick.zone && !pick.areaKey && !pick.pin;

  /** The chosen village, PIN code, service zone or whole district in words. A whole state is never a hill station. */
  const chosen = (() => {
    if (pick.areaKey || pick.pin) {
      const here = pick.areaKey ? scope.areas.filter((a) => a.key === pick.areaKey) : scope.areas.filter((a) => a.pin === pick.pin);
      const pin = pick.pin || here[0]?.pin;
      if (!pin) return null;
      const one = here.length === 1 ? here[0] : undefined;
      const postOffice = scope.pins.find((p) => p.pin === pin)?.label.split(" · ")[1];
      return { name: displayName(one?.name || postOffice || `${pick.city} ${pin}`), tamil: one ? tamilNameOf(scope.geo, one) : "", pincodes: [pin] };
    }
    if (wholeDistrict) {
      // Not while loading, or only part of the district's PIN codes could be saved.
      return !scope.loading && scope.pins.length ? { name: displayName(pick.city), tamil: "", pincodes: scope.pins.map((p) => p.pin) } : null;
    }
    const zone = scope.zones.find((z) => z.id === pick.zone);
    return zone?.pins.length ? { name: displayName(zone.name), tamil: "", pincodes: zone.pins } : null;
  })();

  const add = async () => {
    if (locked || !chosen || !stateName) return;
    // Removed stations count too, so a new one never takes a removed one's id and stays hidden.
    const wanted = placeAsHillStation({ ...chosen, state: stateName }, every);
    const taken = gone.find((s) => s.name.toLowerCase() === wanted.name.toLowerCase());
    if (taken) { setAddProblem(`${taken.name} was removed. Press Add back in the Removed list below.`); return; }
    const made = newHillStation(wanted, every);
    if ("problem" in made) { setAddProblem(made.problem); return; }
    if (extra.length >= 80) { setAddProblem("No more hill stations can be added."); return; }
    const ok = await write({ off, extra: [...extra, made.station], removed }, `Hill station added: ${made.station.name}`, `${made.station.name} added.`);
    // The district is cleared too, so a second press cannot add the whole district by mistake.
    if (ok) setPick({ ...emptyChoice, state: pick.state });
  };

  const remove = (station: HillStation) => {
    if (locked) return;
    if (removing !== station.id) { setRemoving(station.id); return; }
    setRemoving("");
    // A built-in station stays in the code, so it is marked removed. It is switched off too: a server without
    // the removed list then still does not charge it. An added station is simply deleted.
    const builtIn = BUILT_IN.has(station.id);
    const others = off.filter((id) => id !== station.id);
    void write({
      off: builtIn ? [...others, station.id].sort() : others,
      extra: extra.filter((s) => s.id !== station.id),
      removed: builtIn ? [...removed, station.id] : removed,
    }, `Hill station removed: ${station.name}`, `${station.name} removed.`);
  };

  const addBack = (station: HillStation) => {
    if (locked) return;
    void write({ off: off.filter((id) => id !== station.id), extra, removed: removed.filter((id) => id !== station.id) }, `Hill station added back: ${station.name}`, `${station.name} added back.`);
  };

  const shared = chosen ? stations.filter((s) => s.pincodes.some((p) => chosen.pincodes.includes(p))).map((s) => s.name) : [];

  return (
    <div className="rb-sheet hs-sheet">
      <div className="rb-head">
        <h3>Hill station charge</h3>
        <InfoTip title="Hill station charge"
          what="A One Way, Round Trip or Multicity trip whose pickup, stop or drop is in a switched-on hill station gets the hill charge added by itself."
          how="The place is found by its pincode. Where a hill shares its pincode with a town below, the map point must also be on the hill. The amount for each vehicle is set in Extra charges → Trip add-ons."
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

      {canEdit ? (
        <div className="hs-add">
          <h4>
            Add hill station
            <InfoTip title="Add hill station"
              what="A trip whose pickup, stop or drop has the pincode of the added place gets the hill charge."
              how="Choose the state and district, then a service zone, area / village or PIN code, or leave them on All for the whole district, and press Add place. It is saved at once."
              caution="A pincode shared with a town below the hill charges that town too." />
          </h4>
          <div className="brp-places">
            <PlacePicker value={pick} onChange={(next) => { setPick(next); setAddProblem(""); setMsg(null); }} scope={scope} stateOptions={STATE_OPTIONS} citiesOf={noCities} statePlaceholder="Choose a state" disabled={locked} />
            <Button icon="plus" onClick={() => void add()} disabled={locked || !chosen}>Add place</Button>
          </div>
          {wholeDistrict && chosen ? <p className="hs-shared">The whole district will be added: {chosen.pincodes.length} PIN codes.</p> : null}
          {shared.length ? <p className="hs-shared">A pincode here is already in {shared.join(", ")}.</p> : null}
          {addProblem ? <p className="rb-error" role="alert">{addProblem}</p> : null}
        </div>
      ) : null}

      {msg ? <div className="rb-note"><Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice></div> : null}

      {HILL_STATES.map((state) => {
        const here = stations.filter((s) => s.state === state);
        if (!here.length) return null;
        return (
          <section key={state} className="hs-state" aria-label={state}>
            <h4>{state} <span>{here.filter((s) => isOn(s.id)).length} / {here.length}</span></h4>
            <div className="hs-grid">
              {here.map((s) => {
                const via = isOn(s.id) ? [] : stillChargedBy(s);
                return (
                  <div key={s.id} className={`rb-switch ${isOn(s.id) ? "is-on" : ""}`} title={`Pincodes: ${s.pincodes.join(", ")}${s.near ? ` · only within ${s.near.km} km on the hill` : ""}`}>
                    <label htmlFor={`hill-${s.id}`}>
                      {s.name}
                      {s.tamil ? <small>{s.tamil}</small> : null}
                      {via.length ? <em>Some pincodes still charged as {via.join(", ")}</em> : null}
                    </label>
                    {canEdit ? (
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

      {canEdit && gone.length ? (
        <section className="hs-state hs-gone" aria-label="Removed hill stations">
          <h4>Removed <span>{gone.length}</span></h4>
          <div className="hs-back">
            {gone.map((s) => (
              <button key={s.id} type="button" disabled={locked} onClick={() => addBack(s)}>{s.name} <b>Add back</b></button>
            ))}
          </div>
        </section>
      ) : null}

      <div className="rb-foot">
        {canEdit ? <button type="button" onClick={save} disabled={!dirty || locked}>{busy ? "Saving…" : "Save"}</button> : <p>Changing these needs the Settings permission.</p>}
      </div>
    </div>
  );
}
