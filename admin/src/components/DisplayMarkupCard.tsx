import { serviceLabel } from "../domain/serviceNames";
import { useEffect, useState } from "react";
import { saveTariffSection } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { BRANDS, BRAND_LABELS, useTariff, type FareWorkspaceScope } from "../services/tariffService";
import { useCan, useCanDo } from "./AccessContext";
import { CardBody, SaveBar, SettingCard } from "./RateTable";
import InfoTip from "./ui/InfoTip";

/**
 * Strike-through price: the real fare is shown as this % off a crossed-out price (15% → ₹1,000 under ₹1,176, "15% OFF").
 * It is display only: the fare, GST and partner payout never change. Saved for the selected brand and service.
 */
export default function DisplayMarkupCard({ scope }: { scope: FareWorkspaceScope }) {
  const { tariff } = useTariff();
  const pricingAccess = useCan("pricing");
  const settingsEdit = useCanDo("Settings", "edit");
  const canEdit = pricingAccess && settingsEdit;
  const saved = tariff?.displayMarkup?.[scope.brand]?.[scope.service];
  const inherited = scope.brand !== "common" ? tariff?.displayMarkup?.common?.[scope.service] : undefined;
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [allBrands, setAllBrands] = useState(true);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setValue(saved ? String(saved) : ""); setReason(""); setMessage(null); }, [saved, scope.brand, scope.service]);

  const pct = value.trim() === "" ? null : Number(value);
  const invalid = pct !== null && (!Number.isFinite(pct) || pct <= 0 || pct > 90);
  const changed = (pct ?? 0) !== (saved ?? 0);
  /** Brands with their own percentage for this service: a new shared one replaces it unless unticked. */
  const ownBrands = scope.brand === "common" ? BRANDS.filter((b) => tariff?.displayMarkup?.[b.id]?.[scope.service]) : [];
  // The preview shows what applies: the typed percentage, else the shared one this brand inherits.
  const shownPct = invalid ? null : pct ?? inherited ?? null;
  const example = shownPct ? Math.round(1000 / (1 - shownPct / 100)) : null;
  const where = `${scope.brand === "common" ? "All brands" : BRAND_LABELS[scope.brand]} → ${serviceLabel(scope.service)}`;

  const save = async () => {
    if (!canEdit || busy || invalid || !changed) return;
    if (reason.trim().length < 5) return setMessage({ ok: false, text: "Add a short reason." });
    setBusy(true);
    setMessage(null);
    try {
      let { version } = await saveTariffSection({ section: "displayMarkup", expectedVersion: tariff?.version ?? 0, reason: reason.trim(), brand: scope.brand, service: scope.service, data: { percent: pct } });
      if (pct && allBrands) {
        for (const b of ownBrands) ({ version } = await saveTariffSection({ section: "displayMarkup", expectedVersion: version, reason: reason.trim(), brand: b.id, service: scope.service, data: { percent: null } }));
      }
      setReason("");
      setMessage({ ok: true, text: pct ? `Saved: ${pct}% for ${where}.` : `Removed for ${where}.` });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ActionError ? err.message : "It was not saved. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingCard label="Strike out price" title={<>Strike out price<InfoTip title="Strike out price" what="Shown crossed out above the real fare in the customer apps." caution="Display only: the fare, GST and partner pay do not change." /></>} className="fm-card--center fm-card--line"
      footer={<SaveBar reason={reason} onReason={setReason} onSave={save} busy={busy} disabled={invalid || !changed || !canEdit} message={message} note={`Applies to ${where}.`} />}>
      <CardBody>
        <fieldset disabled={!canEdit || busy} className="min-w-0">
          <label className="fm-inline-field">
            <span>Show as % off</span>
            <span className="fm-affix">
              <input className={`fm-input ${value.trim() ? "is-own" : ""} ${invalid ? "is-bad" : ""}`} type="number" inputMode="decimal" min={0} max={90} step="0.5" value={value} placeholder={inherited ? String(inherited) : "None"} onChange={(e) => setValue(e.target.value)} aria-label="Percent off shown" />
              <span>%</span>
            </span>
            {inherited && !value.trim() ? <small className="fm-hint">Shared: {inherited}%</small> : null}
          </label>
        </fieldset>
        <div className="fm-preview" aria-live="polite">
          {example
            ? <><span>Customer sees</span><s>₹{example.toLocaleString("en-IN")}</s><strong>₹1,000</strong><em>{shownPct}% OFF</em></>
            : <span>No crossed-out price is shown.</span>}
        </div>
        {pct && changed && ownBrands.length > 0 ? (
          <label className="ds-check mt-2"><input type="checkbox" checked={allBrands} disabled={busy} onChange={(e) => setAllBrands(e.target.checked)} />Also apply to {ownBrands.map((b) => b.name).join(", ")} (replaces the brand's own percentage)</label>
        ) : null}
        {invalid ? <p className="ds-error mt-2" role="alert">Enter a percentage above 0 and up to 90, or leave it blank for none.</p> : null}
      </CardBody>
    </SettingCard>
  );
}
