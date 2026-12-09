import type { ReactNode } from "react";
import { Plus, Timer, Trash2, TrendingUp } from "lucide-react";
import { MAX_DEMAND_PERCENT, MAX_DEMAND_STEPS, demandProblem, type DemandSettings, type DemandStep } from "../../domain/localPricing";
import { Accordion, NumberBox, rupees } from "./parts";
import "./demandSection.css";

export interface DemandNumbers { windowMins: number; steps: DemandStep[]; maxCap: number }

/**
 * The high demand box, the same for every service: on / off, how long bookings are counted, each step's extra with the driver's
 * part of it, and the cap.
 */
export function DemandBox({ open, onToggle, switches, value, canEdit, problem, onChange, note, children }: {
  open: boolean; onToggle: () => void;
  switches: { label: string; on: boolean; set: (on: boolean) => void }[];
  value: DemandNumbers; canEdit: boolean; problem: string; onChange: (p: Partial<DemandNumbers>) => void;
  note: string;
  /** More settings under the cap. */
  children?: ReactNode;
}) {
  const { windowMins, steps, maxCap } = value;
  const setStep = (i: number, p: Partial<DemandStep>) => onChange({ steps: steps.map((s, n) => (n === i ? { ...s, ...p } : s)) });
  const last = steps[steps.length - 1];
  const example = (percent: number) => rupees(100 + Math.min(maxCap || Infinity, percent));
  const addStep = () => {
    const percent = Math.min(MAX_DEMAND_PERCENT, (last?.percent ?? 0) + 10);
    onChange({ steps: [...steps, { bookings: (last?.bookings ?? 0) + 5, percent, driverPercent: percent }] });
  };

  return (
    <Accordion open={open} onToggle={onToggle} icon={<TrendingUp className="w-4 h-4 text-amber-600" />} title="High demand pricing (automatic)"
      badge={switches.map((s) => `${s.label}: ${s.on ? "ON" : "OFF"}`).join(" • ")}>
      <fieldset disabled={!canEdit} className="lfx-demand">
        <div className="lfx-demand__switches">
          {switches.map((s) => (
            <button key={s.label} type="button" role="switch" aria-checked={s.on} onClick={() => s.set(!s.on)} className="lfx-toggle">
              <i aria-hidden="true" />{s.label}: {s.on ? "ON" : "OFF"}
            </button>
          ))}
        </div>

        <label className="lfx-demand__line">
          <Timer className="w-4 h-4" aria-hidden="true" />
          Count the bookings of the last
          <NumberBox label="Minutes counted" className="w-16 text-center" integer max={180} value={windowMins} onChange={(n) => onChange({ windowMins: n })} />
          minutes from one PIN code
        </label>

        <div className="lfx-demand__scroll">
          <table className="lfx-demand__table">
            <thead><tr><th>When bookings reach</th><th>Customer pays extra</th><th>Driver gets</th><th>NESAM keeps</th><th>A ₹100 fare becomes</th><th aria-label="Remove" /></tr></thead>
            <tbody>
              {steps.map((step, i) => (
                <tr key={i}>
                  <td><NumberBox label={`Step ${i + 1} bookings`} className="w-16 text-center" integer max={1000} value={step.bookings} onChange={(n) => setStep(i, { bookings: n })} /> bookings</td>
                  {/* While the driver gets all of it, their number moves with the customer's. */}
                  <td>+ <NumberBox label={`Step ${i + 1} customer percent`} className="w-16 text-center lf-red" max={MAX_DEMAND_PERCENT} value={step.percent}
                    onChange={(n) => setStep(i, step.driverPercent === step.percent ? { percent: n, driverPercent: n } : { percent: n })} /> %</td>
                  <td><NumberBox label={`Step ${i + 1} driver percent`} className="w-16 text-center lf-green" max={MAX_DEMAND_PERCENT} value={step.driverPercent} onChange={(n) => setStep(i, { driverPercent: n })} /> %</td>
                  <td>{Math.max(0, Math.round((step.percent - step.driverPercent) * 100) / 100)} %</td>
                  <td><b>{example(step.percent)}</b></td>
                  <td>{steps.length > 1 && <button type="button" aria-label={`Remove step ${i + 1}`} onClick={() => onChange({ steps: steps.filter((_, n) => n !== i) })} className="lfx-demand__remove"><Trash2 className="w-3.5 h-3.5" /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {steps.length < MAX_DEMAND_STEPS && <button type="button" onClick={addStep} className="lfx-peak__add"><Plus className="w-3.5 h-3.5" /> Add step</button>}

        <div className="lfx-demand__pair">
          <label className="lfx-demand__line">Most extra on one trip ₹
            <NumberBox label="Most extra on one trip" className="w-20 text-center lf-red" value={maxCap} onChange={(n) => onChange({ maxCap: n })} />
          </label>
          {children}
        </div>

        {problem ? <p className="lfx-demand__problem" role="alert">{problem}</p> : null}
        <p className="lfx-demand__note">{note}</p>
      </fieldset>
    </Accordion>
  );
}

/** Local and Rental: one box with a switch for each, saved with the other settings of the Local fare page. */
export default function DemandSection({ open, onToggle, demand, canEdit, onChange }: {
  open: boolean; onToggle: () => void; demand: DemandSettings; canEdit: boolean; onChange: (next: DemandSettings) => void;
}) {
  const set = (p: Partial<DemandSettings>) => onChange({ ...demand, ...p });
  return (
    <DemandBox open={open} onToggle={onToggle} canEdit={canEdit} value={demand} onChange={set} problem={demandProblem(demand)}
      switches={[{ label: "Local", on: demand.localEnabled, set: (localEnabled) => set({ localEnabled }) }, { label: "Rental", on: demand.rentalEnabled, set: (rentalEnabled) => set({ rentalEnabled }) }]}
      note="Only for a pickup within 1 hour. The fare returns to normal by itself when the bookings drop. Confirmed bookings keep their fare." />
  );
}
