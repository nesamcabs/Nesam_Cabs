import { serviceLabel } from "../domain/serviceNames";
import { useEffect, useState, type ReactNode } from "react";
import { saveTariffSection } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { BRANDS, BRAND_LABELS, CHARGE_CLASSES, useTariff, type FareWorkspaceScope, type ChargeClass } from "../services/tariffService";
import { useCan, useCanDo } from "./AccessContext";
import { OnSwitch, SaveBar } from "./RateTable";
import InfoTip from "./ui/InfoTip";
import { Amount, ServiceDropdown, VehicleCards, offByCard, servicesOf, splitOff, vehicleName, type OffByClass, type VehicleNames } from "./extraCharges/ScopeToggles";

type Percents = Partial<Record<ChargeClass, string>>;
const text = (v: number | undefined) => (v !== undefined ? String(v) : "");
const bad = (v: string) => v.trim() !== "" && !(Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 90);

/**
 * Strike-through price (Service & Fare Settings → Extra charges): the real fare is shown as this % off a crossed-out price
 * (15% → ₹1,000 under ₹1,176, "15% OFF"). It is display only: the fare, GST and partner payout never change. Saved for the
 * selected brand (or all brands), for every vehicle or each on its own, with services and vehicles that can be switched off.
 */
export default function DisplayMarkupCard({ scope, names = {}, onStatus, brandPicker }: { brandPicker?: ReactNode; scope: FareWorkspaceScope; names?: VehicleNames; onStatus?: (on: boolean | undefined) => void }) {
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
  const [offBy, setOffBy] = useState<OffByClass>({});
  const [offClasses, setOffClasses] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const ruleKey = JSON.stringify([scope.brand, rule ?? null]);
  const load = () => {
    setOn(rule ? rule.enabled : true);
    setAll(text(rule?.percent));
    setEach(Object.fromEntries(CHARGE_CLASSES.map((c) => [c, text(rule?.classes?.[c])])) as Percents);
    setOffBy(offByCard(rule));
    setOffClasses(rule?.offClasses ?? []);
    setReason("");
    setDirty(false);
  };
  useEffect(() => { load(); }, [ruleKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setMessage(null); }, [scope.brand]);

  const savedOn = rule ? rule.enabled : older.length > 0 ? true : undefined;
  useEffect(() => { if (tariff !== undefined) onStatus?.(savedOn); }, [savedOn, tariff === undefined]); // eslint-disable-line react-hooks/exhaustive-deps
  const touch = () => { setDirty(true); setMessage(null); };
  const invalid = bad(all) || CHARGE_CLASSES.some((c) => bad(each[c] ?? ""));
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
      const classes = Object.fromEntries(CHARGE_CLASSES.map((c) => [c, num(each[c] ?? "")]));
      await saveTariffSection({ section: "strikeRule", expectedVersion: tariff?.version ?? 0, reason: reason.trim(), brand: scope.brand, data: { enabled: on, percent: num(all), classes, ...splitOff(offBy), offClasses } });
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
        <h3 className="xc-card__title">Strike out price · {where}<InfoTip title="Strike out price" what="Shown crossed out above the real fare in the customer apps." caution="Display only: the fare, GST and partner pay do not change. Choose the brand with the buttons below." /></h3>
        <OnSwitch label={on ? "On" : "Off"} checked={on} onChange={(v) => { setOn(v); touch(); }} disabled={!canEdit || busy} />
      </div>
      {brandPicker}
      <div className="xc-same">
        <Amount label="Same % off for all vehicles" sign="%" placeholder="None" value={all} bad={bad(all)} disabled={!canEdit || busy || !on} aria="Percent off for all vehicles" onChange={(v) => { setAll(v); touch(); }} />
        {example ? <div className="fm-preview" aria-live="polite"><span>Customer sees</span><s>₹{example.toLocaleString("en-IN")}</s><strong>₹1,000</strong><em>{shown}% OFF</em></div> : null}
      </div>
      <VehicleCards names={names} off={offClasses} disabled={!canEdit || busy || !on} onChange={(v) => { setOffClasses(v); touch(); }}>
        {(c, carOn) => <>
          <ServiceDropdown services={servicesOf(c)} vehicle={vehicleName(names, c)} off={offBy[c] ?? []} disabled={!canEdit || busy || !on || !carOn} onChange={(v) => { setOffBy((a) => ({ ...a, [c]: v })); touch(); }} />
          <Amount label="Own % off" sign="%" placeholder={all.trim() || "—"} value={each[c] ?? ""} bad={bad(each[c] ?? "")} disabled={!canEdit || busy || !on || !carOn}
            aria={`Percent off: ${vehicleName(names, c)}`} onChange={(v) => { setEach((a) => ({ ...a, [c]: v })); touch(); }} />
        </>}
      </VehicleCards>
      {older.length || others.length || (!own && rule) || invalid ? (
        <div className="xc-notes">
          {older.length && !all.trim() ? <p className="xc-note">Empty boxes use the earlier percentages: {older.map(([s, p]) => `${serviceLabel(s)} ${p}%`).join(", ")}.</p> : null}
          {!own && rule ? <p className="xc-note">This brand uses the All brands setting. Saving gives it its own.</p> : null}
          {others.length ? <p className="xc-note">{others.map((b) => b.name).join(", ")} keep their own setting.</p> : null}
          {invalid ? <p className="ds-error" role="alert">Each percentage must be from 0 to 90, or empty.</p> : null}
        </div>
      ) : null}
      <SaveBar reason={reason} onReason={setReason} onSave={save} busy={busy} disabled={invalid || !dirty || !canEdit} message={message} saveLabel="Save strike out price" />
    </section>
  );
}
