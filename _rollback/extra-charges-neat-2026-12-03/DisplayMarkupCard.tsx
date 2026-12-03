import { serviceLabel } from "../domain/serviceNames";
import { useEffect, useState } from "react";
import { saveTariffSection } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { BRANDS, BRAND_LABELS, TARIFF_CLASSES, useTariff, type FareWorkspaceScope, type TariffClass } from "../services/tariffService";
import { useCan, useCanDo } from "./AccessContext";
import { OnSwitch, SaveBar } from "./RateTable";
import InfoTip from "./ui/InfoTip";
import ScopeToggles, { vehicleName, type VehicleNames } from "./extraCharges/ScopeToggles";

type Percents = Partial<Record<TariffClass, string>>;
const text = (v: number | undefined) => (v !== undefined ? String(v) : "");
const bad = (v: string) => v.trim() !== "" && !(Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 90);

/**
 * Strike-through price (Service & Fare Settings → Extra charges): the real fare is shown as this % off a crossed-out price
 * (15% → ₹1,000 under ₹1,176, "15% OFF"). It is display only: the fare, GST and partner payout never change. Saved for the
 * selected brand (or all brands), for every vehicle or each on its own, with services and vehicles that can be switched off.
 */
export default function DisplayMarkupCard({ scope, names = {} }: { scope: FareWorkspaceScope; names?: VehicleNames }) {
  const { tariff } = useTariff();
  const pricingAccess = useCan("pricing");
  const settingsEdit = useCanDo("Settings", "edit");
  const canEdit = pricingAccess && settingsEdit;
  const own = tariff?.strikeRules?.[scope.brand];
  const rule = own ?? tariff?.strikeRules?.common;
  // The earlier per-service percentages of this brand (else the shared ones) still apply where no % is set here.
  const older = Object.entries({ ...tariff?.displayMarkup?.common, ...tariff?.displayMarkup?.[scope.brand] });
  const [on, setOn] = useState(true);
  const [all, setAll] = useState("");
  const [each, setEach] = useState<Percents>({});
  const [offServices, setOffServices] = useState<string[]>([]);
  const [offClasses, setOffClasses] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const ruleKey = JSON.stringify([scope.brand, rule ?? null]);
  const load = () => {
    setOn(rule ? rule.enabled : true);
    setAll(text(rule?.percent));
    setEach(Object.fromEntries(TARIFF_CLASSES.map((c) => [c, text(rule?.classes?.[c])])) as Percents);
    setOffServices(rule?.offServices ?? []);
    setOffClasses(rule?.offClasses ?? []);
    setReason("");
    setDirty(false);
  };
  useEffect(() => { load(); }, [ruleKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setMessage(null); }, [scope.brand]);

  const touch = () => { setDirty(true); setMessage(null); };
  const invalid = bad(all) || TARIFF_CLASSES.some((c) => bad(each[c] ?? ""));
  const shown = !invalid && on && all.trim() ? Number(all) : 0;
  const example = shown > 0 ? Math.round(1000 / (1 - shown / 100)) : null;
  const where = scope.brand === "common" ? "All brands" : BRAND_LABELS[scope.brand];
  const others = scope.brand === "common" ? BRANDS.filter((b) => tariff?.strikeRules?.[b.id]) : [];

  const save = async () => {
    if (!canEdit || busy || invalid || !dirty) return;
    if (reason.trim().length < 5) return setMessage({ ok: false, text: "Add a short reason." });
    setBusy(true);
    setMessage(null);
    try {
      const num = (v: string) => (v.trim() === "" ? null : Number(v));
      const classes = Object.fromEntries(TARIFF_CLASSES.map((c) => [c, num(each[c] ?? "")]));
      await saveTariffSection({ section: "strikeRule", expectedVersion: tariff?.version ?? 0, reason: reason.trim(), brand: scope.brand, data: { enabled: on, percent: num(all), classes, offServices, offClasses } });
      setReason("");
      setDirty(false);
      setMessage({ ok: true, text: `Saved for ${where}.` });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ActionError ? err.message : "It was not saved. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="xc-card" aria-label="Strike out price">
      <div className="xc-card__head">
        <h3 className="xc-card__title">Strike out price · {where}<InfoTip title="Strike out price" what="Shown crossed out above the real fare in the customer apps." caution="Display only: the fare, GST and partner pay do not change. Choose the brand at the top of the page." /></h3>
        <OnSwitch label={on ? "On" : "Off"} checked={on} onChange={(v) => { setOn(v); touch(); }} disabled={!canEdit || busy} />
      </div>
      <div className="xc-card__body">
        <fieldset disabled={!canEdit || busy || !on} className="min-w-0">
          <label className="fm-inline-field">
            <span>Same % off for all vehicles</span>
            <span className="fm-affix">
              <input className={`fm-input ${all.trim() ? "is-own" : ""} ${bad(all) ? "is-bad" : ""}`} type="number" inputMode="decimal" min={0} max={90} step="0.5" value={all} placeholder="None" onChange={(e) => { setAll(e.target.value); touch(); }} aria-label="Percent off for all vehicles" />
              <span>%</span>
            </span>
          </label>
        </fieldset>
        {example ? <div className="fm-preview" aria-live="polite"><span>Customer sees</span><s>₹{example.toLocaleString("en-IN")}</s><strong>₹1,000</strong><em>{shown}% OFF</em></div> : null}
      </div>
      <div className="fm-scroll">
        <table className="fm-table" aria-label="Strike out price by vehicle" style={{ minWidth: 190 + TARIFF_CLASSES.length * 110 }}>
          <thead>
            <tr>
              <th className="fm-corner" scope="col">% off by vehicle</th>
              {TARIFF_CLASSES.map((c) => <th key={c} scope="col" className="fm-vehicle"><span className="fm-vehicle__name">{vehicleName(names, c)}</span></th>)}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="fm-field"><span className="fm-field__row"><span className="fm-field__label">Own %</span></span></th>
              {TARIFF_CLASSES.map((c) => (
                <td key={c}>
                  <input className={`fm-input ${(each[c] ?? "").trim() ? "is-own" : ""} ${bad(each[c] ?? "") ? "is-bad" : ""}`} type="number" inputMode="decimal" min={0} max={90} step="0.5" placeholder={all.trim() || "—"}
                    disabled={!canEdit || busy || !on || offClasses.includes(c)} value={each[c] ?? ""} onChange={(e) => { setEach((a) => ({ ...a, [c]: e.target.value })); touch(); }} aria-label={`Percent off: ${vehicleName(names, c)}`} />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {older.length || others.length || (!own && rule) || invalid ? (
        <div className="xc-card__body">
          {older.length && !all.trim() ? <p className="xc-note">Empty boxes use the earlier percentages: {older.map(([s, p]) => `${serviceLabel(s)} ${p}%`).join(", ")}.</p> : null}
          {!own && rule ? <p className="xc-note">This brand uses the All brands setting. Saving gives it its own.</p> : null}
          {others.length ? <p className="xc-note">{others.map((b) => b.name).join(", ")} keep their own setting.</p> : null}
          {invalid ? <p className="ds-error" role="alert">Each percentage must be from 0 to 90, or empty.</p> : null}
        </div>
      ) : null}
      <ScopeToggles names={names} offServices={offServices} offClasses={offClasses} disabled={!canEdit || busy || !on}
        onServices={(v) => { setOffServices(v); touch(); }} onClasses={(v) => { setOffClasses(v); touch(); }} />
      <SaveBar reason={reason} onReason={setReason} onSave={save} busy={busy} disabled={invalid || !dirty || !canEdit} message={message} saveLabel="Save strike out price" />
    </section>
  );
}
