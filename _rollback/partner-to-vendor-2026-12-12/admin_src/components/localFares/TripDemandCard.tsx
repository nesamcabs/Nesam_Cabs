import { useState } from "react";
import { CalendarDays, CheckCircle2, CircleAlert, Save, TrendingUp, Zap } from "lucide-react";
import { MAX_DEMAND_DAYS, MAX_DEMAND_HOURS, TRIP_DEMAND_DOC, parseTripDemand, tripDemandProblem, tripDemandRuleOf, type LocalBrand, type TripDemandRule, type TripDemandService } from "../../domain/localPricing";
import { saveDemandPricing, useSavedDoc } from "../../services/localFareService";
import { ActionError } from "../../services/callables";
import { useCan, useCanDo } from "../AccessContext";
import { CapLine, DemandSwitch, StepsTable, WindowLine } from "./DemandSection";
import { Accordion, NumberBox } from "./parts";
import { sameData } from "./model";
import "./localFaresPage.css";
import "./localFares.css";
import "./peakWindows.css";

/** High demand pricing of One Way, Round Trip, Multicity or Airport Taxi: under that service's fare table, with its own Save. */
export default function TripDemandCard({ brand, service }: { brand: LocalBrand; service: TripDemandService }) {
  const pricingAccess = useCan("pricing");
  const settingsEdit = useCanDo("Settings", "edit");
  const allowed = pricingAccess && settingsEdit;
  const saved = useSavedDoc(TRIP_DEMAND_DOC, parseTripDemand);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ rule: TripDemandRule; base: number } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const savedRule = tripDemandRuleOf(saved.value, brand, service);
  const rule = draft?.rule ?? savedRule;
  const dirty = !!draft && !sameData(draft.rule, savedRule);
  const set = (p: Partial<TripDemandRule>) => { setMessage(null); setDraft((d) => ({ rule: { ...(d?.rule ?? savedRule), ...p }, base: d?.base ?? saved.version })); };

  const setDate = (p: Partial<TripDemandRule["date"]>) => set({ date: { ...rule.date, ...p } });
  const problem = tripDemandProblem(rule);

  const save = async () => {
    if (!allowed || busy || !draft) return;
    const problem = tripDemandProblem(draft.rule);
    if (problem) return setMessage({ ok: false, text: problem });
    if (reason.trim().length < 5) return setMessage({ ok: false, text: "Please enter a short reason for the change (at least 5 characters)." });
    setBusy(true);
    setMessage(null);
    try {
      await saveDemandPricing({ brand, service, rule: draft.rule, expectedVersion: draft.base, reason: reason.trim() });
      setDraft(null);
      setReason("");
      setMessage({ ok: true, text: `Saved high demand pricing for ${service}.` });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ActionError ? err.message : "It was not saved. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lf-root lfx text-slate-900 space-y-2">
      {saved.error ? <p className="ds-error" role="alert"><CircleAlert className="w-4 h-4" /> High demand pricing could not be loaded: {saved.error}</p> : null}
      <Accordion open={open} onToggle={() => setOpen((o) => !o)} icon={<TrendingUp className="w-4 h-4 text-amber-600" />} title="High demand pricing (automatic)"
        badge={`Last-minute: ${rule.enabled ? "ON" : "OFF"} • Travel date: ${rule.date.enabled ? "ON" : "OFF"}`}>
        <fieldset disabled={!allowed || !saved.loaded || !!saved.error || busy} className="lfx-demand">
          <section className="lfx-demand__part" aria-label="Last-minute bookings">
            <h4><Zap className="w-4 h-4" aria-hidden="true" /> Last-minute bookings</h4>
            <DemandSwitch label={service} on={rule.enabled} set={(enabled) => set({ enabled })} />
            <WindowLine value={rule.windowMins} onChange={(windowMins) => set({ windowMins })} />
            <label className="lfx-demand__line">Only for a pickup within
              <NumberBox label="Pickup within hours" className="w-16 text-center" integer max={MAX_DEMAND_HOURS} value={rule.withinHours} onChange={(n) => set({ withinHours: n })} />
              hours
            </label>
            <StepsTable steps={rule.steps} maxCap={rule.maxCap} onChange={(steps) => set({ steps })} />
          </section>

          <section className="lfx-demand__part" aria-label="Advance bookings by travel date">
            <h4><CalendarDays className="w-4 h-4" aria-hidden="true" /> Advance bookings (by travel date)</h4>
            <DemandSwitch label={service} on={rule.date.enabled} set={(enabled) => setDate({ enabled })} />
            <p className="lfx-demand__note">Counts all outstation and airport bookings already made for the same date from the district.</p>
            <label className="lfx-demand__line">No extra when booked more than
              <NumberBox label="Days ahead" className="w-16 text-center" integer max={MAX_DEMAND_DAYS} value={rule.date.withinDays} onChange={(n) => setDate({ withinDays: n })} />
              days ahead
            </label>
            <StepsTable head="When that date has" steps={rule.date.steps} maxCap={rule.maxCap} onChange={(steps) => setDate({ steps })} />
          </section>

          <CapLine value={rule.maxCap} onChange={(maxCap) => set({ maxCap })} />
          {problem ? <p className="lfx-demand__problem" role="alert">{problem}</p> : null}
          <p className="lfx-demand__note">If both apply, only the higher extra is charged. Confirmed bookings keep their fare. Fixed route fares do not change.</p>
        </fieldset>
      </Accordion>
      {(dirty || message) && (
        <div className="lfx-demand__save">
          {message ? (
            <p className={message.ok ? "is-ok" : "is-bad"} role={message.ok ? "status" : "alert"}>
              {message.ok ? <CheckCircle2 className="w-4 h-4" /> : <CircleAlert className="w-4 h-4" />} {message.text}
            </p>
          ) : null}
          {dirty ? (
            <div className="lfx-demand__saverow">
              <input type="text" maxLength={300} aria-label="Reason for change" placeholder="Reason for change" className="lf-text" value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void save(); }} />
              <button type="button" className="lfx-discard" disabled={busy} onClick={() => { setDraft(null); setMessage(null); }}>Discard</button>
              <button type="button" className="lfx-demand__go" disabled={!allowed || busy} onClick={() => void save()}><Save className="w-3.5 h-3.5" /> {busy ? "Saving…" : "Save"}</button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
