import { useEffect, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError } from "../services/callables";
import { MAX_SELFIES_PER_DAY, saveSelfieRules, type SelfieService } from "../services/selfieRulesService";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, inputCls, primaryBtn } from "./FormKit";

/** The services a Local Duty serves. Keep in step with functions/src/domain/selfieRules.ts. */
const SERVICES: { id: SelfieService; label: string; hint: string }[] = [
  { id: "pickup_drop", label: "Local Pickup & Drop", hint: "Bike, Auto and Cab rides inside the city" },
  { id: "rental", label: "Hourly Rental", hint: "Cab by the hour" },
];

interface Stored { driverSelfie?: { enabled?: boolean; perDay?: Partial<Record<SelfieService, number>>; version?: number; updatedByName?: string } }
interface Form { enabled: boolean; perDay: Record<SelfieService, number> }

const DEFAULTS: Form = { enabled: true, perDay: { pickup_drop: 1, rental: 1 } };
const count = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_SELFIES_PER_DAY ? (v as number) : 1);
const fromStored = (d: Stored | null | undefined): Form => {
  const r = d?.driverSelfie;
  return r ? { enabled: r.enabled !== false, perDay: { pickup_drop: count(r.perDay?.pickup_drop), rental: count(r.perDay?.rental) } } : DEFAULTS;
};
/** What one selfie covers, as the server works it out: 24/N hours, and never past midnight. */
const lasts = (n: number) => (n === 1 ? "Once a day: the first On Duty of the day" : `One selfie lasts up to ${Number.isInteger(24 / n) ? 24 / n : (24 / n).toFixed(1)} hours (resets at midnight)`);

export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${on ? "bg-green-600 border-green-600" : "bg-gray-300 border-gray-300"}`}>
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-[21px]" : "translate-x-[1px]"}`} />
    </button>
  );
}

/**
 * Driver verification: whether a driver going On Duty for Local and Rental orders takes a live selfie, and how many times a
 * day for each service. A selfie is never asked per order; a new one is asked when the last has run out for the service of
 * the order, and the server refuses orders until it is taken.
 */
export default function DriverSelfieSettings() {
  const holdsPricing = useCan("pricing");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsPricing && editsSettings;
  const [stored, setStored] = useState<Stored | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(DEFAULTS);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(
    () =>
      subscribeToDocument<Stored>("settings/operations", (d) => {
        setStored(d);
        setError(null);
        if (!dirty) setForm(fromStored(d));
      }, setError),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const change = (next: Partial<Form>) => {
    setForm((f) => ({ ...f, ...next }));
    setDirty(true);
    setMsg(null);
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await saveSelfieRules({ enabled: form.enabled, perDay: form.perDay, expectedVersion: stored?.driverSelfie?.version ?? 0 });
      setDirty(false);
      setMsg({ tone: "ok", text: "Saved. It applies from the next On Duty, order and ring; a selfie already taken keeps counting by the new rule." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "Driver verification was not saved." });
    } finally {
      setBusy(false);
    }
  };

  const by = stored?.driverSelfie?.updatedByName;
  return (
    <section className="bg-white rounded-2xl border border-line shadow-sm p-5 space-y-4" aria-label="Driver verification">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-ink">Driver verification</h2>
          <p className="text-sm text-muted">The live selfie a driver takes to go On Duty for Local and Rental orders. Camera only; gallery photos are refused.</p>
        </div>
        <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${form.enabled ? "bg-green-50 text-green-800 border-green-300" : "bg-gray-100 text-gray-700 border-gray-300"}`}>
          {stored === undefined ? "Loading…" : form.enabled ? "Selfie on" : "Selfie off"}
        </span>
      </div>
      {error && <Notice tone="error">{error}</Notice>}

      <div className="flex items-center justify-between gap-4 rounded-xl border border-line px-4 py-3">
        <div>
          <p className="text-sm font-bold text-ink">Daily selfie verification</p>
          <p className="text-xs text-muted">Off: drivers go On Duty and take Local and Rental orders without any selfie.</p>
        </div>
        <Switch on={form.enabled} onChange={(v) => change({ enabled: v })} disabled={!canEdit || busy} label="Daily selfie verification" />
      </div>

      <div className={`rounded-xl border border-line divide-y divide-line ${form.enabled ? "" : "opacity-50"}`}>
        <p className="px-4 py-2 text-xs font-bold uppercase tracking-wide text-muted">Selfies a day, by service</p>
        {SERVICES.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink">{s.label}</p>
              <p className="text-xs text-muted">{s.hint} · {lasts(form.perDay[s.id])}</p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <select
                aria-label={`${s.label}: selfies a day`}
                value={form.perDay[s.id]}
                disabled={!canEdit || busy || !form.enabled}
                onChange={(e) => change({ perDay: { ...form.perDay, [s.id]: Number(e.target.value) } })}
                className={`${inputCls} w-20`}
              >
                {Array.from({ length: MAX_SELFIES_PER_DAY }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <span className="text-muted">{form.perDay[s.id] === 1 ? "time a day" : "times a day"}</span>
            </label>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">
        A driver on duty for both services is asked by the stricter one. A new selfie is asked only between trips: an order the driver
        already has is never stopped, and a driver whose selfie has run out is not offered new orders of that service until it is taken.
      </p>

      <Notice tone="info">
        Face matching with the KYC selfie, liveness (fake photo) checks, new-device checks and random checks are not set up yet.
        They need a face-verification service; until then NESAM reviews flagged selfies.
      </Notice>

      {msg && <Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted">{by ? `Last saved by ${by}` : "Not saved yet: once a day for both services."}</span>
        {canEdit ? <button type="button" onClick={save} disabled={!dirty || busy} className={primaryBtn}>{busy ? "Saving…" : "Save driver verification"}</button> : null}
      </div>
    </section>
  );
}
