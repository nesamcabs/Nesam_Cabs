import { useEffect, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { saveNightAllowance } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { CLASS_LABEL, TARIFF_CLASSES, type TariffClass } from "../services/tariffService";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, primaryBtn } from "./FormKit";
import { CardBody, SettingCard } from "./RateTable";

interface Stored { enabled?: boolean; amount?: number; classes?: Partial<Record<TariffClass, number>>; partnerClasses?: Partial<Record<TariffClass, number>>; version?: number; updatedByName?: string }
type Amounts = Partial<Record<TariffClass, string>>;

const MAX_RUPEES = 100000;
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/**
 * Night allowance, set for each vehicle in Service & Fare Settings → Fares: a fixed amount added automatically to a booking whose pickup is
 * between 11:00 PM and 6:00 AM (India time), for every brand and service, shown to the customer as its own "Night allowance" line.
 * Each vehicle has what the customer pays (added to the total) and what the partner gets (added to the partner payout); 0 = none.
 */
export default function NightAllowanceCard({ names = {} }: { names?: Partial<Record<TariffClass, string>> }) {
  const holdsPricing = useCan("pricing");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsPricing && editsSettings;
  const [stored, setStored] = useState<Stored | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [amounts, setAmounts] = useState<Amounts>({});
  const [partner, setPartner] = useState<Amounts>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(
    () =>
      subscribeToDocument<Stored>("business_config/night_allowance", (d) => {
        setStored(d);
        setError(null);
        if (!dirty) {
          // A vehicle with no amount of its own shows the older common amount.
          setAmounts(Object.fromEntries(TARIFF_CLASSES.map((c) => {
            // A night allowance an older save left switched off shows as zero (none).
            const v = d?.enabled === true ? d?.classes?.[c] ?? d?.amount : 0;
            return [c, v !== undefined && v !== null ? String(v) : ""];
          })) as Amounts);
          setPartner(Object.fromEntries(TARIFF_CLASSES.map((c) => {
            const v = d?.enabled === true ? d?.partnerClasses?.[c] : 0;
            return [c, v !== undefined && v !== null ? String(v) : ""];
          })) as Amounts);
        }
      }, setError),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const numOf = (src: Amounts, c: TariffClass) => ((src[c] ?? "").trim() === "" ? 0 : Number(src[c]));
  const badOf = (src: Amounts) => TARIFF_CLASSES.find((c) => !Number.isFinite(numOf(src, c)) || numOf(src, c) < 0 || numOf(src, c) > MAX_RUPEES);
  const badCustomer = badOf(amounts), badPartner = badOf(partner);
  const problem = badCustomer ? `Enter what the customer pays for ${CLASS_LABEL[badCustomer]} as an amount from 0 to ${MAX_RUPEES.toLocaleString("en-IN")} rupees.`
    : badPartner ? `Enter what the partner gets for ${CLASS_LABEL[badPartner]} as an amount from 0 to ${MAX_RUPEES.toLocaleString("en-IN")} rupees.`
    : null;
  // No on/off switch: it is on whenever a vehicle has an amount above zero.
  const enabled = TARIFF_CLASSES.some((c) => numOf(amounts, c) > 0 || numOf(partner, c) > 0);

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const classes = Object.fromEntries(TARIFF_CLASSES.map((c) => [c, numOf(amounts, c)])) as Record<string, number>;
      const partnerClasses = Object.fromEntries(TARIFF_CLASSES.map((c) => [c, numOf(partner, c)])) as Record<string, number>;
      // The common amount stays as the fallback for any vehicle class added later.
      await saveNightAllowance({ enabled, amount: classes.sedan ?? 0, classes, partnerClasses, expectedVersion: stored?.version ?? 0 });
      setDirty(false);
      setMsg({ tone: "ok", text: "Saved. New quotes and bookings with a pickup between 11:00 PM and 6:00 AM include each vehicle's amounts; existing bookings keep the fare they were booked at." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The night allowance was not saved." });
    } finally {
      setBusy(false);
    }
  };

  /** One row of the table: an amount for every vehicle. */
  const row = (tone: "customer" | "partner", title: string, hint: string, src: Amounts, set: (fn: (a: Amounts) => Amounts) => void) => (
    <tr>
      <th scope="row" className={`fm-field fm-field--${tone}`}>
        <span className="fm-field__row"><span className="fm-field__label">{title}</span></span>
        <small className="fm-field__hint">{hint}</small>
      </th>
      {TARIFF_CLASSES.map((c) => (
        <td key={c}>
          <input className={`fm-input ${(src[c] ?? "").trim() ? "is-own" : ""}`} type="number" min={0} step="0.01" inputMode="decimal" placeholder="0" disabled={!canEdit || busy}
            value={src[c] ?? ""} onChange={(e) => { set((a) => ({ ...a, [c]: e.target.value })); setDirty(true); setMsg(null); }} aria-label={`${title}: ${names[c] ?? CLASS_LABEL[c]}`} />
        </td>
      ))}
    </tr>
  );

  return (
    <SettingCard title="Night allowance" className="fm-card--center"
      description={<>Added automatically to a booking whose pickup is between <strong className="text-ink">11:00 PM and 6:00 AM</strong> (India time), on every service and brand. Set the amounts for each vehicle; 0 means none.</>}
      footer={<>
        <div className="fm-foot">
          <div className="fm-foot__row">
            <span className="fm-foot__note">{stored?.updatedByName ? `Last changed by ${stored.updatedByName} (version ${stored.version}).${stored?.amount ? ` Common amount ${inr(stored.amount)}.` : ""}` : ""}</span>
            <div className="fm-foot__actions">{canEdit ? <button onClick={save} disabled={!dirty || !!problem || busy} className={primaryBtn}>{busy ? "Saving…" : "Save night allowance"}</button> : <span className="text-sm text-muted">Changing this needs pricing access.</span>}</div>
          </div>
        </div>
        <p className="fm-note">The customer amount follows the booking’s GST setting like the roof carrier charge: with GST added on top, the amount you enter is before GST; with GST included, it is what the customer pays. The partner amount is paid as entered. The platform fee, if on, is worked out on the fare including the night allowance.</p>
      </>}>
      {error && <CardBody><Notice tone="error">{error}</Notice></CardBody>}
      <div className="fm-scroll">
        <table className="fm-table" aria-label="Night allowance" style={{ minWidth: 250 + TARIFF_CLASSES.length * 120 }}>
          <thead>
            <tr>
              <th className="fm-corner" scope="col">₹ per booking</th>
              {TARIFF_CLASSES.map((c) => <th key={c} scope="col" className="fm-vehicle"><span className="fm-vehicle__name">{names[c] ?? CLASS_LABEL[c]}</span></th>)}
            </tr>
          </thead>
          <tbody>
            {row("customer", "Customer pays", "Added to the customer's total", amounts, setAmounts)}
            {row("partner", "Partner gets", "Added to the partner's payout", partner, setPartner)}
          </tbody>
        </table>
      </div>
      {problem && dirty && <p className="ds-error m-3" role="alert">{problem}</p>}
      {msg && <CardBody><Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice></CardBody>}
    </SettingCard>
  );
}
