import { useEffect, useRef, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError } from "../services/callables";
import { MAX_POPUP_SHOWS, MAX_POPUP_WINDOW_HOURS, saveRatingPopupRules } from "../services/ratingPopupService";
import { useCan, useCanDo } from "./AccessContext";
import { Switch } from "./DriverSelfieSettings";
import { Notice, inputCls, primaryBtn } from "./FormKit";

interface Stored { ratingPopup?: { enabled?: boolean; maxShows?: number; windowHours?: number; version?: number; updatedByName?: string } }
/** The numbers are kept as typed text, so a box can be emptied while it is being changed. */
interface Form { enabled: boolean; maxShows: string; windowHours: string }

/** On, 3 times within 24 hours. Keep in step with functions/src/domain/ratingPopup.ts. */
const DEFAULTS: Form = { enabled: true, maxShows: "3", windowHours: "24" };
const whole = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max;
const fromStored = (d: Stored | null | undefined): Form => {
  const r = d?.ratingPopup;
  if (!r) return DEFAULTS;
  return {
    enabled: r.enabled !== false,
    maxShows: whole(r.maxShows, MAX_POPUP_SHOWS) ? String(r.maxShows) : DEFAULTS.maxShows,
    windowHours: whole(r.windowHours, MAX_POPUP_WINDOW_HOURS) ? String(r.windowHours) : DEFAULTS.windowHours,
  };
};

/** The customer app's "rate your driver" popup after a trip: on or off, how many times, and for how many hours. */
export default function RatingPopupSettings() {
  const holdsEngagement = useCan("engagement");
  const editsSupport = useCanDo("Support", "edit");
  const canEdit = holdsEngagement && editsSupport;
  const [stored, setStored] = useState<Stored | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(DEFAULTS);
  const dirtyRef = useRef(false);
  const [dirty, setDirtyState] = useState(false);
  const setDirty = (v: boolean) => { dirtyRef.current = v; setDirtyState(v); };
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(
    () =>
      subscribeToDocument<Stored>("settings/operations", (d) => {
        setStored(d);
        setError(null);
        if (!dirtyRef.current) setForm(fromStored(d));
      }, setError),
    [],
  );

  const change = (next: Partial<Form>) => {
    setForm((f) => ({ ...f, ...next }));
    setDirty(true);
    setMsg(null);
  };

  const times = Number(form.maxShows);
  const hours = Number(form.windowHours);
  const timesOk = whole(times, MAX_POPUP_SHOWS);
  const hoursOk = whole(hours, MAX_POPUP_WINDOW_HOURS);

  const save = async () => {
    if (busy || !timesOk || !hoursOk) return;
    setBusy(true);
    setMsg(null);
    try {
      await saveRatingPopupRules({ enabled: form.enabled, maxShows: times, windowHours: hours, expectedVersion: stored?.ratingPopup?.version ?? 0 });
      setDirty(false);
      setMsg({ tone: "ok", text: "Saved. Customers get the new rule straight away." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The rating popup settings were not saved." });
    } finally {
      setBusy(false);
    }
  };

  const by = stored?.ratingPopup?.updatedByName;
  const number = (key: "maxShows" | "windowHours", label: string, hint: string, unit: string, max: number, ok: boolean) => (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-bold text-ink">{label}</p>
        <p className={`text-xs ${ok ? "text-muted" : "text-bad"}`}>{ok ? hint : `Enter a whole number from 1 to ${max}.`}</p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="number" inputMode="numeric" min={1} max={max} step={1}
          aria-label={label} aria-invalid={!ok}
          value={form[key]}
          disabled={!canEdit || busy || !form.enabled}
          onChange={(e) => change({ [key]: e.target.value })}
          className={`${inputCls} w-24`}
        />
        <span className="text-muted">{unit}</span>
      </label>
    </div>
  );

  return (
    <section className="bg-white rounded-2xl border border-line shadow-sm p-5 space-y-4" aria-label="Rating popup">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-ink">Rating popup after a trip</h2>
          <p className="text-sm text-muted">People Taxi asks the customer for a star rating in a popup after the trip is completed.</p>
        </div>
        <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${form.enabled ? "bg-green-50 text-green-800 border-green-300" : "bg-gray-100 text-gray-700 border-gray-300"}`}>
          {stored === undefined ? "Loading…" : form.enabled ? "Popup on" : "Popup off"}
        </span>
      </div>
      {error && <Notice tone="error">{error}</Notice>}

      <div className="flex items-center justify-between gap-4 rounded-xl border border-line px-4 py-3">
        <div>
          <p className="text-sm font-bold text-ink">Show the rating popup</p>
          <p className="text-xs text-muted">Off: no popup. The customer can still rate from the trip page.</p>
        </div>
        <Switch on={form.enabled} onChange={(v) => change({ enabled: v })} disabled={!canEdit || busy} label="Show the rating popup" />
      </div>

      <div className={`rounded-xl border border-line divide-y divide-line ${form.enabled ? "" : "opacity-50"}`}>
        {number("maxShows", "Times to show", "The most times for one trip. It stops as soon as the customer rates.", times === 1 ? "time" : "times", MAX_POPUP_SHOWS, timesOk)}
        {number("windowHours", "Hours after the trip", "Counted from trip completion. After this the popup never shows.", hours === 1 ? "hour" : "hours", MAX_POPUP_WINDOW_HOURS, hoursOk)}
      </div>
      <p className="text-xs text-muted">
        “Later” closes the popup. It can come again after 30 minutes or more, when the customer opens People Taxi again or comes back
        to it. The count is kept on the customer&apos;s own phone or browser.
      </p>

      {msg && <Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted">{by ? `Last saved by ${by}` : "Not saved yet: on, 3 times within 24 hours."}</span>
        {canEdit ? <button type="button" onClick={save} disabled={!dirty || busy || !timesOk || !hoursOk} className={primaryBtn}>{busy ? "Saving…" : "Save rating popup"}</button> : null}
      </div>
    </section>
  );
}
