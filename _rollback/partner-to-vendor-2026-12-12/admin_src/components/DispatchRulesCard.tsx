import { useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../services/firebase";
import { describeDataError, subscribeToDocument } from "../services/adminFirestoreService";
import { useCan, useCanDo } from "./AccessContext";
import { Field, Notice, inputCls, primaryBtn } from "./FormKit";
import InfoTip from "./ui/InfoTip";
import { OPS_HELP } from "../domain/helpContent";
import { Lane, Tile } from "./RuleBoard";

type Ops = Record<string, any>;

interface Form {
  minLead: string; maxDays: string;
  radius: string; fixAge: string; fixAcc: string; startWindow: string;
  buffer: string; speed: string; tripMin: string;
  waves: boolean; ownersAll: string; vendors: string; topRated: string;
  settleSmall: string; settleMode: "payout" | "wallet"; settleHours: string;
}

const DEFAULTS: Form = {
  minLead: "30", maxDays: "30", radius: "3", fixAge: "120", fixAcc: "200", startWindow: "180",
  buffer: "45", speed: "40", tripMin: "180", waves: false, ownersAll: "120", vendors: "180", topRated: "4.5",
  settleSmall: "300", settleMode: "payout", settleHours: "5",
};

const fromOps = (o: Ops | null): Form => ({
  minLead: String(o?.bookingMinLeadMinutes ?? DEFAULTS.minLead),
  maxDays: String(o?.bookingMaxAdvanceDays ?? DEFAULTS.maxDays),
  radius: String(o?.pickupRadiusKm ?? DEFAULTS.radius),
  fixAge: String(o?.locationMaxAgeSeconds ?? DEFAULTS.fixAge),
  fixAcc: String(o?.locationMaxAccuracyMeters ?? DEFAULTS.fixAcc),
  startWindow: String(o?.tripStartWindowMinutes ?? DEFAULTS.startWindow),
  buffer: String(o?.assignmentBufferMinutes ?? DEFAULTS.buffer),
  speed: String(o?.repositionSpeedKmh ?? DEFAULTS.speed),
  tripMin: String(o?.defaultTripMinutes ?? DEFAULTS.tripMin),
  waves: o?.dutyRelease?.enabled === true,
  ownersAll: String(o?.dutyRelease?.ownersAllSeconds ?? DEFAULTS.ownersAll),
  vendors: String(o?.dutyRelease?.vendorsSeconds ?? DEFAULTS.vendors),
  topRated: String(o?.dutyRelease?.topRatedMin ?? DEFAULTS.topRated),
  settleSmall: String(o?.settlement?.smallAmount ?? DEFAULTS.settleSmall),
  settleMode: o?.settlement?.belowThreshold === "wallet" ? "wallet" : "payout",
  settleHours: String(o?.settlement?.payoutHours ?? DEFAULTS.settleHours),
});

const num = (v: string) => (v.trim() === "" ? NaN : Number(v));

/**
 * Booking window, pickup gate, scheduling buffers and the settlement policy (Fare Settings → Rules & Limits),
 * or the duty release waves alone
 * (part="release", Fare Settings → Driver priority). Each part saves only its own fields. Every
 * value here is a working default awaiting business sign-off (decisions D09, D11, D14); the server reads
 * them from settings/operations and falls back to the same defaults when a field is absent.
 */
export default function DispatchRulesCard({ part = "rest", onDirtyChange }: { part?: "rest" | "release" | "settlement"; onDirtyChange?: (dirty: boolean) => void }) {
  const release = part === "release";
  const money = part === "settlement";
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsSystem && editsSettings;
  const [ops, setOps] = useState<Ops | null | undefined>(undefined);
  const [form, setForm] = useState<Form>(DEFAULTS);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  useEffect(() => subscribeToDocument<Ops>("settings/operations", setOps, (m) => setMsg({ tone: "error", text: m })), []);
  useEffect(() => {
    if (ops === undefined || dirty) return;
    setForm(fromOps(ops));
  }, [ops, dirty]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setForm((f) => ({ ...f, [k]: v })); setDirty(true); setMsg(null); };
  const digits = (v: string) => v.replace(/[^\d.]/g, "");

  const releaseProblem =
    !(num(form.ownersAll) >= 0 && num(form.vendors) >= num(form.ownersAll)) ? "Nesam Partners open at or after the Nesam driver wave."
    : !(num(form.topRated) >= 0 && num(form.topRated) <= 5) ? "Top-rated threshold must be 0 to 5."
    : null;
  const restProblem =
    !(num(form.minLead) >= 0 && num(form.minLead) <= 10080) ? "Minimum notice must be between 0 and 10,080 minutes."
    : !(num(form.maxDays) >= 1 && num(form.maxDays) <= 365) ? "The booking horizon must be 1 to 365 days."
    : !(num(form.radius) >= 0.1 && num(form.radius) <= 25) ? "Pickup radius must be between 0.1 and 25 km."
    : !(num(form.fixAge) >= 10 && num(form.fixAge) <= 900) ? "Location freshness must be 10 to 900 seconds."
    : !(num(form.fixAcc) >= 10 && num(form.fixAcc) <= 2000) ? "Location accuracy must be 10 to 2,000 metres."
    : !(num(form.startWindow) >= 15 && num(form.startWindow) <= 4320) ? "The start window must be 15 to 4,320 minutes."
    : !(num(form.buffer) >= 0 && num(form.buffer) <= 600) ? "The operating buffer must be 0 to 600 minutes."
    : !(num(form.speed) >= 10 && num(form.speed) <= 120) ? "Repositioning speed must be 10 to 120 km/h."
    : !(num(form.tripMin) >= 30 && num(form.tripMin) <= 2880) ? "Default trip length must be 30 to 2,880 minutes."
    : null;
  const settleProblem = !(num(form.settleSmall) >= 0) || !(num(form.settleHours) >= 0 && num(form.settleHours) <= 168) ? "Check the settlement values." : null;
  const problem = release ? releaseProblem : money ? settleProblem : restProblem;

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await setDoc(doc(db, "settings", "operations"), {
        ...(release ? { dutyRelease: { enabled: form.waves, ownersAllSeconds: num(form.ownersAll), vendorsSeconds: num(form.vendors), topRatedMin: num(form.topRated) } }
          : money ? { settlement: { smallAmount: num(form.settleSmall), belowThreshold: form.settleMode, payoutHours: num(form.settleHours) } } : {
        bookingMinLeadMinutes: num(form.minLead), bookingMaxAdvanceDays: num(form.maxDays),
        pickupRadiusKm: num(form.radius), locationMaxAgeSeconds: num(form.fixAge), locationMaxAccuracyMeters: num(form.fixAcc), tripStartWindowMinutes: num(form.startWindow),
        assignmentBufferMinutes: num(form.buffer), repositionSpeedKmh: num(form.speed), defaultTripMinutes: num(form.tripMin),
        }),
        updatedAt: serverTimestamp(),
      }, { merge: true });
      setDirty(false);
      setMsg({ tone: "ok", text: release ? "Release waves saved." : money ? "Settlement saved." : "Dispatch rules saved." });
    } catch (e) {
      setMsg({ tone: "error", text: describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };

  const heading = (t: string) => <h3 className="text-[15px] font-bold text-ink flex items-center gap-2"><span className="w-1 h-4 rounded-full bg-brand" />{t}</h3>;
  // The saved value (else the usual one), for the ⓘ.
  const saved = fromOps(ops ?? null);
  const shownNow = (k: keyof Form) => (k === "waves" ? (saved.waves ? "On" : "Off")
    : k === "settleMode" ? (saved.settleMode === "wallet" ? "Keep in the wallet for withdrawal" : "Pay on the same schedule")
    : String(saved[k]));
  const info = (k: keyof Form) => <InfoTip {...OPS_HELP[k]} current={ops === undefined ? undefined : shownNow(k)} />;
  const text = (label: string, k: keyof Form) => (
    <Field label={label} info={info(k)}><input value={String(form[k])} onChange={(e) => set(k, digits(e.target.value) as never)} inputMode="decimal" disabled={!canEdit} className={inputCls} /></Field>
  );

  const feedback = (
    <>
      {problem && dirty && <p className={release ? "text-sm font-semibold text-red-700" : "rb-error"} role="alert">{problem}</p>}
      {msg && <div className={release ? "" : "rb-note"}><Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice></div>}
    </>
  );

  if (release) return (
    <div className="space-y-6 w-full mt-4 ds-panel ds-panel-pad">
      <section className="space-y-3">
        {heading("Release in waves")}
        <div className="inf-line"><label className="flex items-center gap-2 text-sm font-semibold text-body"><input type="checkbox" checked={form.waves} onChange={(e) => set("waves", e.target.checked)} disabled={!canEdit} className="w-4 h-4 accent-brand" />Release a published duty in waves (top-rated Nesam drivers, then others, then Nesam partners)</label>{info("waves")}</div>
        <div className="grid sm:grid-cols-3 gap-3">
          {text("Other Nesam drivers after (seconds)", "ownersAll")}
          {text("Nesam Partners after (seconds)", "vendors")}
          {text("Top-rated at or above", "topRated")}
        </div>
      </section>
      {feedback}
      {canEdit ? <button onClick={save} disabled={!dirty || !!problem || busy} className={primaryBtn}>{busy ? "Saving…" : "Save release waves"}</button> : <p className="text-sm text-muted">Changing these needs system access.</p>}
    </div>
  );

  const tile = (label: string, unit: string, k: keyof Form) => (
    <Tile label={label} unit={unit} info={info(k)} value={String(form[k])} disabled={!canEdit} onChange={(v) => set(k, digits(v) as never)} />
  );
  const modes = [["payout", "Pay on the same schedule"], ["wallet", "Keep in the wallet for withdrawal"]] as const;
  if (money) return (
    <div className="rb-sheet">
      <div className="rb-head"><h3>Partner settlement</h3></div>
      <Lane icon="wallet" title="Partner settlement">
        {tile("Payout due after completion", "hours", "settleHours")}
        {tile("Small amount below", "₹", "settleSmall")}
        <div className="rb-tile rb-choice">
          <div className="rb-name"><label id="rb-small-amounts">Small amounts</label>{info("settleMode")}</div>
          <div className="rb-seg" role="radiogroup" aria-labelledby="rb-small-amounts">
            {modes.map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={form.settleMode === value} disabled={!canEdit} onClick={() => { if (form.settleMode !== value) set("settleMode", value); }}>{label}</button>
            ))}
          </div>
        </div>
      </Lane>
      {feedback}
      <div className="rb-foot">
        {canEdit ? <button type="button" onClick={save} disabled={!dirty || !!problem || busy}>{busy ? "Saving…" : "Save settlement"}</button> : <p>Changing these needs system access.</p>}
      </div>
    </div>
  );
  return (
    <div className="rb-sheet">
      <div className="rb-head"><h3>Dispatch rules</h3><InfoTip {...OPS_HELP.defaults} /></div>
      <Lane icon="calendar-days" title="Booking window">
        {tile("Minimum notice before pickup", "minutes", "minLead")}
        {tile("Furthest pickup", "days ahead", "maxDays")}
      </Lane>
      <Lane icon="map-pin" title="Trip start and pickup gate">
        {tile("Pickup radius", "km", "radius")}
        {tile("Start window before pickup", "minutes", "startWindow")}
        {tile("Location must be fresher than", "seconds", "fixAge")}
        {tile("Location accuracy no worse than", "metres", "fixAcc")}
      </Lane>
      <Lane icon="route" title="Driver and vehicle scheduling">
        {tile("Operating buffer", "minutes", "buffer")}
        {tile("Repositioning speed", "km/h", "speed")}
        {tile("Trip length when unknown", "minutes", "tripMin")}
      </Lane>

      {feedback}
      <div className="rb-foot">
        {canEdit ? <button type="button" onClick={save} disabled={!dirty || !!problem || busy}>{busy ? "Saving…" : "Save dispatch rules"}</button> : <p>Changing these needs system access.</p>}
      </div>
    </div>
  );
}
