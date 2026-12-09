import { Plus, Timer, Trash2, TrendingUp } from "lucide-react";
import { MAX_DEMAND_PERCENT, MAX_DEMAND_STEPS, demandProblem, type DemandSettings, type DemandStep } from "../../domain/localPricing";
import { Accordion, NumberBox, rupees } from "./parts";
import "./demandSection.css";

/** The automatic extra while many bookings come from one PIN code: on / off, the steps, the cap and the partner's share. */
export default function DemandSection({ open, onToggle, demand, canEdit, onChange }: {
  open: boolean; onToggle: () => void; demand: DemandSettings; canEdit: boolean; onChange: (next: DemandSettings) => void;
}) {
  const set = (p: Partial<DemandSettings>) => onChange({ ...demand, ...p });
  const setStep = (i: number, p: Partial<DemandStep>) => set({ steps: demand.steps.map((s, n) => (n === i ? { ...s, ...p } : s)) });
  const on = demand.localEnabled || demand.rentalEnabled;
  const problem = demandProblem(demand);
  const last = demand.steps[demand.steps.length - 1];
  const example = (percent: number) => rupees(100 + Math.min(demand.maxCap || Infinity, percent));

  return (
    <Accordion open={open} onToggle={onToggle} icon={<TrendingUp className="w-4 h-4 text-amber-600" />} title="High demand pricing (automatic)"
      badge={`Local: ${demand.localEnabled ? "ON" : "OFF"} • Rental: ${demand.rentalEnabled ? "ON" : "OFF"}`}>
      <fieldset disabled={!canEdit} className="lfx-demand">
        <div className="lfx-demand__switches">
          {([["localEnabled", "Local"], ["rentalEnabled", "Rental"]] as const).map(([key, label]) => (
            <button key={key} type="button" role="switch" aria-checked={demand[key]} onClick={() => set({ [key]: !demand[key] })} className="lfx-toggle">
              <i aria-hidden="true" />{label}: {demand[key] ? "ON" : "OFF"}
            </button>
          ))}
        </div>

        <label className="lfx-demand__line">
          <Timer className="w-4 h-4" aria-hidden="true" />
          Count the bookings of the last
          <NumberBox label="Minutes counted" className="w-16 text-center" integer max={180} value={demand.windowMins} onChange={(n) => set({ windowMins: n })} />
          minutes from one PIN code
        </label>

        <table className="lfx-demand__table">
          <thead><tr><th>When bookings reach</th><th>That area&rsquo;s fare goes up</th><th>A ₹100 fare becomes</th><th aria-label="Remove" /></tr></thead>
          <tbody>
            {demand.steps.map((step, i) => (
              <tr key={i}>
                <td><NumberBox label={`Step ${i + 1} bookings`} className="w-16 text-center" integer max={1000} value={step.bookings} onChange={(n) => setStep(i, { bookings: n })} /> bookings</td>
                <td>+ <NumberBox label={`Step ${i + 1} percent`} className="w-16 text-center lf-red" max={MAX_DEMAND_PERCENT} value={step.percent} onChange={(n) => setStep(i, { percent: n })} /> %</td>
                <td><b>{example(step.percent)}</b></td>
                <td>{demand.steps.length > 1 && <button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => set({ steps: demand.steps.filter((_, n) => n !== i) })} className="lfx-demand__remove"><Trash2 className="w-3.5 h-3.5" /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {demand.steps.length < MAX_DEMAND_STEPS && (
          <button type="button" onClick={() => set({ steps: [...demand.steps, { bookings: (last?.bookings ?? 0) + 5, percent: Math.min(MAX_DEMAND_PERCENT, (last?.percent ?? 0) + 10) }] })} className="lfx-peak__add">
            <Plus className="w-3.5 h-3.5" /> Add step
          </button>
        )}

        <div className="lfx-demand__pair">
          <label className="lfx-demand__line">Most extra on one trip ₹
            <NumberBox label="Most extra on one trip" className="w-20 text-center lf-red" value={demand.maxCap} onChange={(n) => set({ maxCap: n })} />
          </label>
          <label className="lfx-demand__line">Driver gets
            <NumberBox label="Driver share of the extra" className="w-16 text-center lf-green" max={100} value={demand.partnerShare} onChange={(n) => set({ partnerShare: n })} />
            % of the extra
          </label>
        </div>

        {on && problem ? <p className="lfx-demand__problem" role="alert">{problem}</p> : null}
        <p className="lfx-demand__note">Only for a pickup within 1 hour. The fare returns to normal by itself when the bookings drop. Confirmed bookings keep their fare.</p>
      </fieldset>
    </Accordion>
  );
}
