import { useEffect, useState } from "react";
import { Lane, Tile } from "./RuleBoard";
import { ChosenDrivers } from "./IncentiveBoard";
import type { IconName } from "./ui/Icon";
import { AUTO_PUBLISH_TRIP_LABEL, AUTO_PUBLISH_TRIP_TYPES } from "../domain/publishing";
import {
  INCENTIVE_KINDS, INCENTIVE_NAMES, MAX_TIERS, PARTNER_KINDS, type IncentiveKind, type IncentiveSettings, type Plan, type Tier,
} from "../domain/incentives";
import "../styles/incentiveBoard.css";

const ICONS: Record<IncentiveKind, IconName> = { trips: "route", star: "star", onTime: "clock", noCancel: "ban", score: "award" };
const num = (x: string) => Number(x.replace(/\D/g, "")) || 0;
const text = (n: number) => (n ? String(n) : "");

function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className={`rb-switch ${checked ? "is-on" : ""}`}>
      <label>{label}<input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></label>
    </div>
  );
}

function Chips({ title, items, disabled }: { title: string; disabled: boolean; items: { label: string; on: boolean; toggle: () => void }[] }) {
  return (
    <div className="ip-chips" role="group" aria-label={title}>
      <span>{title}</span>
      {items.map((i) => <button key={i.label} type="button" aria-pressed={i.on} disabled={disabled} onClick={i.toggle}>{i.label}</button>)}
    </div>
  );
}

/** A star average, typed with one decimal. */
function StarsTile({ value, disabled, onChange }: { value: number; disabled: boolean; onChange: (n: number) => void }) {
  const [typed, setTyped] = useState(String(value));
  useEffect(() => { setTyped((t) => (Number(t) === value ? t : String(value))); }, [value]);
  return (
    <Tile label="Average at least" unit="★" info={null} value={typed} disabled={disabled}
      onChange={(x) => { const t = x.replace(/[^\d.]/g, "").slice(0, 3); setTyped(t); onChange(Number(t) || 0); }} />
  );
}

function Slabs({ kind, tiers, disabled, onChange }: { kind: IncentiveKind; tiers: Tier[]; disabled: boolean; onChange: (t: Tier[]) => void }) {
  const set = (i: number, part: Partial<Tier>) => onChange(tiers.map((t, j) => (j === i ? { ...t, ...part } : t)));
  const score = kind === "score";
  return (
    <div className="ip-slabs">
      {tiers.map((t, i) => (
        <div className="ip-slab" key={i}>
          <Tile label={score ? "NESAM Score at least" : "Completed trips"} unit={score ? "%" : "trips"} info={null} inputMode="numeric" value={text(t.at)} disabled={disabled} onChange={(x) => set(i, { at: num(x) })} />
          <Tile label="Bonus" unit="₹" info={null} inputMode="numeric" value={text(t.bonus)} disabled={disabled} onChange={(x) => set(i, { bonus: num(x) })} />
          <button type="button" className="ip-remove" aria-label="Remove this slab" disabled={disabled || tiers.length === 1} onClick={() => onChange(tiers.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      {tiers.length < MAX_TIERS ? <button type="button" className="ip-add" disabled={disabled} onClick={() => onChange([...tiers, { at: 0, bonus: 0 }])}>+ Add slab</button> : null}
    </div>
  );
}

function PlanLane({ kind, plan: p, disabled, onChange }: { kind: IncentiveKind; plan: Plan; disabled: boolean; onChange: (p: Plan) => void }) {
  const set = (part: Partial<Plan>) => onChange({ ...p, ...part });
  const trips = <Tile label={kind === "onTime" ? "On-time trips at least" : "Completed trips at least"} unit="trips" info={null} inputMode="numeric" value={text(p.minTrips)} disabled={disabled} onChange={(x) => set({ minTrips: num(x) })} />;
  const bonus = <Tile label="Bonus" unit="₹" info={null} inputMode="numeric" value={text(p.bonus)} disabled={disabled} onChange={(x) => set({ bonus: num(x) })} />;
  return (
    <Lane icon={ICONS[kind]} title={INCENTIVE_NAMES[kind]} fieldsClass="up-one">
      <div className="ip-plan">
        <Switch label={kind === "score" ? "Pay it every month" : "Pay it every week"} checked={p.on} disabled={disabled} onChange={(on) => set({ on })} />
        {p.on ? (
          <>
            {kind === "trips" ? <Slabs kind={kind} tiers={p.tiers} disabled={disabled} onChange={(tiers) => set({ tiers })} /> : null}
            {kind === "score" ? <><div className="ip-values">{trips}</div><Slabs kind={kind} tiers={p.tiers} disabled={disabled} onChange={(tiers) => set({ tiers })} /></> : null}
            {kind === "star" ? (
              <div className="ip-values">
                <StarsTile value={p.minStars} disabled={disabled} onChange={(minStars) => set({ minStars })} />
                <Tile label="Rated trips at least" unit="trips" info={null} inputMode="numeric" value={text(p.minRated)} disabled={disabled} onChange={(x) => set({ minRated: num(x) })} />
                {bonus}
              </div>
            ) : null}
            {kind === "onTime" || kind === "noCancel" ? <div className="ip-values">{trips}{bonus}</div> : null}
            <Chips title="Who" disabled={disabled} items={[
              { label: "Nesam Drivers", on: p.drivers, toggle: () => set({ drivers: !p.drivers }) },
              ...(PARTNER_KINDS.includes(kind) ? [{ label: "Nesam Partners", on: p.vendors, toggle: () => set({ vendors: !p.vendors }) }] : []),
            ]} />
            {p.drivers ? (
              <>
                <Chips title="Drivers" disabled={disabled} items={[
                  { label: "All drivers", on: p.who === "all", toggle: () => set({ who: "all" }) },
                  { label: "Only chosen drivers", on: p.who === "selected", toggle: () => set({ who: "selected" }) },
                ]} />
                {p.who === "selected" ? <ChosenDrivers ids={p.driverIds} disabled={disabled} onChange={(driverIds) => set({ driverIds })} /> : null}
              </>
            ) : null}
            <Chips title="Services" disabled={disabled} items={AUTO_PUBLISH_TRIP_TYPES.map((t) => ({
              label: AUTO_PUBLISH_TRIP_LABEL[t], on: !p.skip.includes(t),
              toggle: () => set({ skip: AUTO_PUBLISH_TRIP_TYPES.filter((x) => (x === t ? !p.skip.includes(x) : p.skip.includes(x))) }),
            }))} />
          </>
        ) : null}
      </div>
    </Lane>
  );
}

/** The five incentives, then the rules that apply to all of them. */
export default function IncentivePlans({ value: v, disabled, onChange }: { value: IncentiveSettings; disabled: boolean; onChange: (next: IncentiveSettings) => void }) {
  return (
    <>
      {INCENTIVE_KINDS.map((kind) => (
        <PlanLane key={kind} kind={kind} plan={v.plans[kind]} disabled={disabled} onChange={(p) => onChange({ ...v, plans: { ...v.plans, [kind]: p } })} />
      ))}
      <Lane icon="shield-check" title="Safety" fieldsClass="up-one">
        <div className="ip-plan">
          <div className="ip-pair">
            <Switch label="A penalty in that time: no incentive" checked={v.stopOnPenalty} disabled={disabled} onChange={(stopOnPenalty) => onChange({ ...v, stopOnPenalty })} />
            <Switch label="An extra money complaint: no incentive" checked={v.stopOnComplaint} disabled={disabled} onChange={(stopOnComplaint) => onChange({ ...v, stopOnComplaint })} />
            <Switch label="Weekly: pay only the biggest one" checked={v.stack === "best"} disabled={disabled} onChange={(on) => onChange({ ...v, stack: on ? "best" : "all" })} />
            <Tile label="Most money in one payout (empty = no limit)" unit="₹" info={null} inputMode="numeric" value={text(v.cap)} disabled={disabled} onChange={(x) => onChange({ ...v, cap: num(x) })} />
          </div>
        </div>
      </Lane>
    </>
  );
}
