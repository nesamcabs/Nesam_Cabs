import { useState } from "react";
import { Moon, Plus, Sliders, Tag, Trash2, Zap } from "lucide-react";
import { MAX_CORRIDORS, MAX_PEAK_RULES, WEEKDAYS, type LocalSettings, type PeakChargeMode, type PeakRule, type TollCorridor, type TollSource } from "../../domain/localPricing";
import { Accordion, NumberBox } from "./parts";
import DemandSection from "./DemandSection";
import { TimeField } from "../DateTimePicker";
import "./peakWindows.css";
import "./moreCharges.css";
import InfoTip from "../ui/InfoTip";

export interface AreaOption { pin: string; label: string }
type Open = "demand" | "peak" | "more" | null;

const check = "rounded border-slate-300 lf-check";

/** High demand, peak hours, additional charges, night allowance and GST: one setting for every district of the brand. */
export default function SharedSections({ settings, canEdit, areas, onChange, onUseShared, strike }: {
  settings: LocalSettings; canEdit: boolean;
  /** PIN codes offered for mapped toll routes (the open district's, plus any already mapped). */
  areas: AreaOption[];
  onChange: (next: LocalSettings) => void;
  /** Set when the brand has its own settings: hands it back to the All brands ones. */
  onUseShared?: () => void;
  /** Hourly Rental: the percentage shown as a struck-out higher price in the customer apps. */
  strike?: { value: string; inherited: number | undefined; onChange: (value: string) => void };
}) {
  const [open, setOpen] = useState<Open>(null);
  const toggle = (k: Exclude<Open, null>) => setOpen((o) => (o === k ? null : k));
  const { peak, additional: add, night, gst } = settings;
  const setPeak = (p: Partial<LocalSettings["peak"]>) => onChange({ ...settings, peak: { ...peak, ...p } });
  const setRule = (id: string, p: Partial<PeakRule>) => setPeak({ rules: peak.rules.map((r) => (r.id === id ? { ...r, ...p } : r)) });
  const setAdd = (p: Partial<LocalSettings["additional"]>) => onChange({ ...settings, additional: { ...add, ...p } });
  const setCorridor = (id: string, p: Partial<TollCorridor>) => setAdd({ corridors: add.corridors.map((c) => (c.id === id ? { ...c, ...p } : c)) });
  const areaName = (pin: string) => areas.find((a) => a.pin === pin)?.label ?? pin;
  const overlapping = peak.rules.filter((r) => r.active).some((a, i, all) => all.some((b, j) => j > i && a.startHour < b.endHour && b.startHour < a.endHour));

  return (
    <div className="space-y-2.5">
      {onUseShared && (
        <div className="flex justify-end">
          <button type="button" disabled={!canEdit} onClick={onUseShared} className="text-[11px] font-bold text-[var(--lfx-accent-dark,#d6162a)] hover:underline">Use the all brands settings</button>
        </div>
      )}

      <DemandSection open={open === "demand"} onToggle={() => toggle("demand")} demand={settings.demand} canEdit={canEdit} onChange={(demand) => onChange({ ...settings, demand })} />

      <Accordion open={open === "peak"} onToggle={() => toggle("peak")} icon={<Zap className="w-4 h-4 text-amber-600" />} title="Scheduled peak-hour pricing (IST)"
        badge={`Local: ${peak.localEnabled ? "ON" : "OFF"} • Rental: ${peak.rentalEnabled ? "ON" : "OFF"}`}>
        <fieldset disabled={!canEdit} className="px-5 pb-4 pt-3 text-xs min-w-0">
          <div className="lfx-peak">
            <div className="lfx-peak__bar">
              <div className="lfx-peak__switches">
                {([["localEnabled", "Local Peak"], ["rentalEnabled", "Rental Peak"]] as const).map(([key, label]) => (
                  <button key={key} type="button" role="switch" aria-checked={peak[key]} onClick={() => setPeak({ [key]: !peak[key] })} className="lfx-toggle">
                    <i aria-hidden="true" />{label}: {peak[key] ? "ON" : "OFF"}
                  </button>
                ))}
              </div>
              <div className="lfx-peak__days" role="group" aria-label="Peak weekdays">
                {WEEKDAYS.map((day) => {
                  const on = peak.weekdays.includes(day);
                  return (
                    <button key={day} type="button" aria-pressed={on} onClick={() => setPeak({ weekdays: WEEKDAYS.filter((d) => (d === day ? !on : peak.weekdays.includes(d))) })}>
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lfx-peak__cols lfx-peak__head" aria-hidden="true">
              <span />
              <span>Window</span>
              <span>Time (IST)</span>
              <span>Charge type</span>
              <span>Customer pays</span>
              <span>Partner gets</span>
              <span>Max cap ₹</span>
              <span />
            </div>
            {peak.rules.map((r) => (
              <div key={r.id} className={`lfx-peak__cols lfx-peak__row ${r.active ? "is-on" : ""}`}>
                <input type="checkbox" className={check} aria-label={`Use ${r.label}`} checked={r.active} onChange={(e) => setRule(r.id, { active: e.target.checked })} />
                <input aria-label="Peak window name" className="lf-bare" maxLength={60} value={r.label} onChange={(e) => setRule(r.id, { label: e.target.value })} />
                <div className="lfx-peak__time">
                  <TimeField label={`${r.label} starts`} hourOnly className="lf-select" style={{ width: 112 }} value={`${String(r.startHour).padStart(2, "0")}:00`} onChange={(v) => setRule(r.id, { startHour: Number(v.slice(0, 2)) })} />
                  <span className="font-bold text-slate-400">–</span>
                  <TimeField label={`${r.label} ends`} hourOnly className="lf-select" style={{ width: 112 }} value={`${String(r.endHour % 24).padStart(2, "0")}:00`} onChange={(v) => setRule(r.id, { endHour: Number(v.slice(0, 2)) || 24 })} />
                </div>
                <select aria-label={`${r.label} charge type`} className="lf-select" value={r.chargeMode} onChange={(e) => setRule(r.id, { chargeMode: e.target.value as PeakChargeMode })}>
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed">Fixed extra (₹)</option>
                </select>
                <div className="lfx-peak__num">
                  <span className="lfx-peak__tag">Customer</span>
                  <span className="lfx-peak__unit">+</span>
                  <NumberBox label={`${r.label} extra charge`} className="w-16 text-center" max={r.chargeMode === "percentage" ? 100 : undefined} value={r.value} onChange={(n) => setRule(r.id, { value: n })} />
                  <span className="lfx-peak__unit">{r.chargeMode === "percentage" ? "%" : "₹"}</span>
                </div>
                <div className="lfx-peak__num">
                  <span className="lfx-peak__tag">Partner</span>
                  <span className="lfx-peak__unit">+</span>
                  <NumberBox label={`${r.label} partner extra`} className="w-16 text-center lf-green" max={r.chargeMode === "percentage" ? 100 : undefined} value={r.partnerValue ?? 0} onChange={(n) => setRule(r.id, { partnerValue: n })} />
                  <span className="lfx-peak__unit">{r.chargeMode === "percentage" ? "%" : "₹"}</span>
                </div>
                <div className="lfx-peak__num">
                  <span className="lfx-peak__tag">Max cap ₹</span>
                  <NumberBox label={`${r.label} maximum extra`} className="w-16 text-center lf-red" value={r.maxCap} onChange={(n) => setRule(r.id, { maxCap: n })} />
                </div>
                {peak.rules.length > 1 && <button type="button" aria-label={`Remove ${r.label}`} onClick={() => setPeak({ rules: peak.rules.filter((x) => x.id !== r.id) })} className="lfx-peak__remove"><Trash2 className="w-3.5 h-3.5" /></button>}
              </div>
            ))}
            {peak.rules.length < MAX_PEAK_RULES && (
              <button type="button" onClick={() => setPeak({ rules: [...peak.rules, { id: `peak_${Date.now().toString(36)}`, label: "Extra peak", startHour: 12, endHour: 14, chargeMode: "percentage", value: 0, maxCap: 0, active: false }] })}
                className="lfx-peak__add"><Plus className="w-3.5 h-3.5" /> Add peak window</button>
            )}
            {overlapping && <p className="text-center text-[11px] font-semibold text-[var(--lfx-accent-dark,#d6162a)]" role="alert">Two ticked windows overlap. A trip can have only one peak window.</p>}
          </div>
        </fieldset>
      </Accordion>

      <Accordion open={open === "more"} onToggle={() => toggle("more")} icon={<Sliders className="w-4 h-4 text-slate-500" />}
        title={`Additional charges, night allowance & GST (${gst.percent}%${gst.mode === "included" ? " included" : ""})`}>
        <fieldset disabled={!canEdit} className="px-5 pb-4 pt-4 text-xs min-w-0">
          <div className="lfx-more">
            <div className="lfx-more__grid">
              <section className="lfx-more__panel" aria-label="Tolls and parking">
                <h4><Sliders aria-hidden="true" /> Tolls &amp; parking</h4>
                <div className="lfx-more__row">
                  <label className="lfx-more__check">
                    <input type="checkbox" className={check} checked={add.autoToll} onChange={(e) => setAdd({ autoToll: e.target.checked })} />
                    Auto-add local route toll
                  </label>
                  <span className="lfx-more__value" title="Fallback / rate">
                    ₹ <NumberBox label="Fallback toll amount" className="w-20" disabled={!add.autoToll || add.tollSource === "at_actuals"} value={add.tollAmount} onChange={(n) => setAdd({ tollAmount: n })} />
                  </span>
                </div>
                <label className="lfx-more__row lfx-more__row--sub">
                  <span>Toll amount from</span>
                  <select aria-label="How system gets toll amount" className="lf-select" value={add.tollSource} onChange={(e) => setAdd({ tollSource: e.target.value as TollSource })}>
                    <option value="mapped_rate">Mapped route / plaza rate table</option>
                    <option value="route_api">Live route toll API (with fallback ₹)</option>
                    <option value="at_actuals">At actuals (receipt at trip end)</option>
                  </select>
                </label>
                <div className="lfx-more__row">
                  <label className="lfx-more__check">
                    <input type="checkbox" className={check} checked={add.airportEnabled} onChange={(e) => setAdd({ airportEnabled: e.target.checked })} />
                    Airport entry charge
                  </label>
                  <span className="lfx-more__value">
                    ₹ <NumberBox label="Airport entry charge" className="w-20" disabled={!add.airportEnabled} value={add.airportFee} onChange={(n) => setAdd({ airportFee: n })} />
                  </span>
                </div>
                <div className="lfx-more__row">
                  <label className="lfx-more__check">
                    <input type="checkbox" className={check} checked={add.tollsAtActuals} onChange={(e) => setAdd({ tollsAtActuals: e.target.checked })} />
                    Other tolls at actuals
                  </label>
                </div>
                <div className="lfx-more__row">
                  <label className="lfx-more__check">
                    <input type="checkbox" className={check} checked={add.parkingAtActuals} onChange={(e) => setAdd({ parkingAtActuals: e.target.checked })} />
                    Parking charges at actuals
                  </label>
                </div>
              </section>

              <div className="lfx-more__stack">
                <section className="lfx-more__panel" aria-label="Night allowance">
                  <h4><Moon aria-hidden="true" /> Night allowance</h4>
                  <label className="lfx-more__row">
                    <span>Customer pays</span>
                    <span className="lfx-more__value">
                      <NumberBox label="Night allowance percent" className="w-16" max={100} value={night.percent} onChange={(n) => onChange({ ...settings, night: { ...night, percent: n } })} />
                      % extra
                    </span>
                  </label>
                  <label className="lfx-more__row">
                    <span>Partner gets</span>
                    <span className="lfx-more__value">
                      <NumberBox label="Partner night percent" className="w-16 lf-green" max={100} disabled={!night.percent} value={night.partnerPercent ?? 0} onChange={(n) => onChange({ ...settings, night: { ...night, partnerPercent: n } })} />
                      % extra
                    </span>
                  </label>
                  <p className="lfx-more__note">Local only, 10 PM – 5 AM. At 0%, the ₹ amounts in Extra charges → Night allowance apply instead.</p>
                </section>

                <section className="lfx-more__panel" aria-label="Price display and GST">
                  <h4><Tag aria-hidden="true" /> Price display &amp; GST</h4>
                  <div className="lfx-more__row">
                    <span>GST</span>
                    <span className="lfx-more__value">
                      <NumberBox label="GST percent" className="w-16" max={40} value={gst.percent} onChange={(n) => onChange({ ...settings, gst: { ...gst, percent: n } })} />
                      %
                      <select aria-label="How GST is shown" className="lf-select" value={gst.mode} onChange={(e) => onChange({ ...settings, gst: { ...gst, mode: e.target.value === "included" ? "included" : "excluded" } })}>
                        <option value="excluded">Added on top of the fare</option>
                        <option value="included">Already included in the fare</option>
                      </select>
                    </span>
                  </div>
                  {strike && (
                    <label className="lfx-more__row" title="The fare is shown as this % off a crossed-out price in the customer apps. The fare, GST and partner pay do not change.">
                      <span>Strike-out price</span>
                      <span className="lfx-more__value">
                        <input type="number" inputMode="decimal" min={0} max={90} step="0.5" aria-label="Strike-out price percent off" className="lf-num w-16" value={strike.value}
                          placeholder={strike.inherited ? String(strike.inherited) : "None"} onChange={(e) => strike.onChange(e.target.value)} />
                        % off
                      </span>
                    </label>
                  )}
                  <div className="inf-line inf-line--note"><span>How this works</span><InfoTip title="When this is used" how={<>Used only while no rule is saved on <strong>GST &amp; tax</strong> for Local Rental (Hourly Rental) or One Way (Pickup &amp; Drop). A saved rule there wins.</>} /></div>
                </section>
              </div>
            </div>

            {add.autoToll && add.tollSource === "mapped_rate" && (
              <section className="lfx-more__panel lfx-more__routes" aria-label="Toll routes">
                <h4>Toll routes</h4>
                {add.corridors.map((c) => (
                  <div key={c.id} className="lfx-more__route">
                    {(["fromPin", "toPin"] as const).map((end) => (
                      <select key={end} aria-label={end === "fromPin" ? "Toll route from" : "Toll route to"} className="lf-select max-w-44" value={c[end]} onChange={(e) => setCorridor(c.id, { [end]: e.target.value })}>
                        <option value="">{end === "fromPin" ? "From area" : "To area"}</option>
                        {c[end] && !areas.some((a) => a.pin === c[end]) ? <option value={c[end]}>{c[end]}</option> : null}
                        {areas.map((a) => <option key={a.pin} value={a.pin}>{a.label}</option>)}
                      </select>
                    ))}
                    <input aria-label="Toll plaza name" className="lf-text w-36" maxLength={80} placeholder="Plaza name" value={c.name} onChange={(e) => setCorridor(c.id, { name: e.target.value })} />
                    <span className="text-slate-500">₹</span>
                    <NumberBox label={`Toll between ${areaName(c.fromPin)} and ${areaName(c.toPin)}`} className="w-20" placeholder={add.tollAmount ? String(add.tollAmount) : "0"} value={c.amount} onChange={(n) => setCorridor(c.id, { amount: n })} />
                    <button type="button" aria-label="Remove toll route" onClick={() => setAdd({ corridors: add.corridors.filter((x) => x.id !== c.id) })} className="p-1.5 rounded-lg text-slate-400 hover:text-[var(--lfx-accent-dark,#d6162a)]"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
                {add.corridors.length < MAX_CORRIDORS && (
                  <button type="button" onClick={() => setAdd({ corridors: [...add.corridors, { id: `toll_${Date.now().toString(36)}`, fromPin: "", toPin: "", name: "", amount: 0 }] })}
                    className="lfx-peak__add"><Plus className="w-3.5 h-3.5" /> Add toll route</button>
                )}
              </section>
            )}
          </div>
        </fieldset>
      </Accordion>
    </div>
  );
}
