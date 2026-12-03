import { useEffect, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { saveNightAllowance } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { TARIFF_CLASSES, type TariffClass } from "../services/tariffService";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, primaryBtn } from "./FormKit";
import { OnSwitch } from "./RateTable";
import InfoTip from "./ui/InfoTip";
import { MORE_HELP } from "../domain/helpContent";
import { Amount, CHARGE_SERVICES, ServiceDropdown, VehicleCards, vehicleName, type VehicleNames } from "./extraCharges/ScopeToggles";

interface Stored { enabled?: boolean; amount?: number; classes?: Partial<Record<TariffClass, number>>; partnerClasses?: Partial<Record<TariffClass, number>>; offServices?: string[]; offClasses?: string[]; offByClass?: Partial<Record<TariffClass, string[]>>; version?: number; updatedByName?: string }
type Amounts = Partial<Record<TariffClass, string>>;

const MAX_RUPEES = 100000;

/**
 * Night allowance (Service & Fare Settings → Extra charges): a fixed amount added automatically to a booking whose pickup is between
 * 11:00 PM and 6:00 AM (India time), for every brand. Each vehicle has what the customer pays and what the partner gets (0 = none);
 * a vehicle, or any service of a vehicle, can be switched off.
 */
export default function NightAllowanceCard({ names = {}, onStatus }: { names?: VehicleNames; onStatus?: (on: boolean) => void }) {
  const holdsPricing = useCan("pricing");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsPricing && editsSettings;
  const [stored, setStored] = useState<Stored | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [on, setOn] = useState(true);
  const [amounts, setAmounts] = useState<Amounts>({});
  const [partner, setPartner] = useState<Amounts>({});
  const [offBy, setOffBy] = useState<Partial<Record<TariffClass, string[]>>>({});
  const [offClasses, setOffClasses] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(
    () =>
      subscribeToDocument<Stored>("business_config/night_allowance", (d) => {
        setStored(d);
        setError(null);
        if (!dirty) {
          const text = (v: number | undefined) => (v !== undefined && v !== null ? String(v) : "");
          // A vehicle with no amount of its own shows the older common amount.
          setAmounts(Object.fromEntries(TARIFF_CLASSES.map((c) => [c, text(d?.classes?.[c] ?? d?.amount)])) as Amounts);
          setPartner(Object.fromEntries(TARIFF_CLASSES.map((c) => [c, text(d?.partnerClasses?.[c])])) as Amounts);
          setOn(d ? d.enabled === true : true);
          // A service switched off for every vehicle (the older common list) shows as off on each card.
          setOffBy(Object.fromEntries(TARIFF_CLASSES.map((c) => [c, CHARGE_SERVICES.filter((s) => d?.offServices?.includes(s) || d?.offByClass?.[c]?.includes(s))])));
          setOffClasses(d?.offClasses ?? []);
        }
      }, setError),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => { if (stored !== undefined) onStatus?.(stored?.enabled === true); }, [stored?.enabled, stored === undefined]); // eslint-disable-line react-hooks/exhaustive-deps
  const touch = () => { setDirty(true); setMsg(null); };
  const numOf = (src: Amounts, c: TariffClass) => ((src[c] ?? "").trim() === "" ? 0 : Number(src[c]));
  const badOf = (src: Amounts) => TARIFF_CLASSES.find((c) => !Number.isFinite(numOf(src, c)) || numOf(src, c) < 0 || numOf(src, c) > MAX_RUPEES);
  const badCustomer = badOf(amounts), badPartner = badOf(partner);
  const problem = badCustomer ? `Enter what the customer pays for ${vehicleName(names, badCustomer)} as an amount from 0 to ${MAX_RUPEES.toLocaleString("en-IN")} rupees.`
    : badPartner ? `Enter what the partner gets for ${vehicleName(names, badPartner)} as an amount from 0 to ${MAX_RUPEES.toLocaleString("en-IN")} rupees.`
    : null;
  const hasAmount = TARIFF_CLASSES.some((c) => numOf(amounts, c) > 0 || numOf(partner, c) > 0);

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const classes = Object.fromEntries(TARIFF_CLASSES.map((c) => [c, numOf(amounts, c)])) as Record<string, number>;
      const partnerClasses = Object.fromEntries(TARIFF_CLASSES.map((c) => [c, numOf(partner, c)])) as Record<string, number>;
      // Off on every vehicle = off for the service as a whole (Auto and Bike too); the rest is kept per vehicle.
      const offServices: string[] = CHARGE_SERVICES.filter((s) => TARIFF_CLASSES.every((c) => offBy[c]?.includes(s)));
      const offByClass = Object.fromEntries(TARIFF_CLASSES.map((c) => [c, (offBy[c] ?? []).filter((s) => !offServices.includes(s))] as const).filter(([, list]) => list.length));
      // The common amount stays as the fallback for any vehicle class added later.
      const saved = await saveNightAllowance({ enabled: on && hasAmount, amount: classes.sedan ?? 0, classes, partnerClasses, offServices, offClasses, offByClass, expectedVersion: stored?.version ?? 0 });
      setDirty(false);
      if ((!saved.scoped && (offServices.length || offClasses.length)) || (!saved.perVehicle && Object.keys(offByClass).length)) setMsg({ tone: "error", text: "The amounts were saved, but the server is not updated yet: the services and vehicles you switched off are still charged." });
      else setMsg({ tone: "ok", text: "Saved. New bookings use it; existing bookings keep their fare." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The night allowance was not saved." });
    } finally {
      setBusy(false);
    }
  };

  const amount = (cls: TariffClass, on_: boolean, title: string, src: Amounts, set: (fn: (a: Amounts) => Amounts) => void) => (
    <Amount label={title} sign="₹" placeholder="0" value={src[cls] ?? ""} disabled={!canEdit || busy || !on || !on_} aria={`${title}: ${vehicleName(names, cls)}`}
      onChange={(v) => { set((a) => ({ ...a, [cls]: v })); touch(); }} />
  );

  return (
    <section className="xc-card" aria-label="Night allowance">
      <div className="xc-card__head">
        <h3 className="xc-card__title">Night allowance<InfoTip {...MORE_HELP.nightAllowance} current={stored === undefined ? undefined : stored?.enabled ? "On" : "Off"} /></h3>
        <OnSwitch label={on ? "On · 11 PM to 6 AM" : "Off"} checked={on} onChange={(v) => { setOn(v); touch(); }} disabled={!canEdit || busy} />
      </div>
      {error && <div className="xc-card__body"><Notice tone="error">{error}</Notice></div>}
      <VehicleCards names={names} off={offClasses} disabled={!canEdit || busy || !on} onChange={(v) => { setOffClasses(v); touch(); }}>
        {(c, carOn) => <>
          <ServiceDropdown vehicle={vehicleName(names, c)} off={offBy[c] ?? []} disabled={!canEdit || busy || !on || !carOn} onChange={(v) => { setOffBy((all) => ({ ...all, [c]: v })); touch(); }} />
          {amount(c, carOn, "Customer pays", amounts, setAmounts)}
          {amount(c, carOn, "Partner gets", partner, setPartner)}
        </>}
      </VehicleCards>
      {problem && dirty && <p className="ds-error m-3" role="alert">{problem}</p>}
      {msg && <div className="xc-card__body"><Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice></div>}
      <div className="fm-foot">
        <div className="fm-foot__row">
          <span className="fm-foot__note">{stored?.updatedByName ? `Last changed by ${stored.updatedByName} (version ${stored.version}).` : ""}</span>
          <div className="fm-foot__actions">{canEdit ? <button onClick={save} disabled={!dirty || !!problem || busy} className={primaryBtn}>{busy ? "Saving…" : "Save night allowance"}</button> : <span className="text-sm text-muted">Changing this needs pricing access.</span>}</div>
        </div>
      </div>
    </section>
  );
}
