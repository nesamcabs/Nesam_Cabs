import { useState } from "react";
import type { LocalClass, LocalRuleField, Party, RentalRowField, Scope } from "../../domain/localPricing";
import { LOCAL_HOURS } from "../../domain/localPricing";
import { clearRow, clearRules, editRow, editRule, readRow, readRule, sourceLabel, unpairedRules, type Cell, type EditContext, type Level } from "./model";
import { NumberBox } from "./parts";
import { RateTable, type RateColumn, type RateGroup } from "../RateTable";
import "./rideTable.css";

export interface LocalVehicle { cls: LocalClass; name: string; subtitle: string }

function SourceBadge({ cell, brand, canEdit, onClear, clearText }: { cell: Pick<Cell<object>, "source" | "incomplete" | "own">; brand: string; canEdit: boolean; onClear: (() => void) | null; clearText: string }) {
  const text = sourceLabel(cell, brand);
  const tone = text === "Incomplete" ? "bg-red-50 text-red-700 border-red-200"
    : text === "Not set" ? "bg-slate-100 text-slate-500 border-slate-200"
    : text === "Mixed" ? "bg-blue-50 text-blue-700 border-blue-200"
    : text.startsWith("Area") ? "bg-purple-50 text-purple-800 border-purple-200"
    : text.startsWith("Zone") ? "bg-amber-50 text-amber-800 border-amber-200"
    : "bg-emerald-50 text-emerald-700 border-emerald-200";
  return (
    <span className="inline-flex flex-col items-center gap-0.5">
      <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${tone}`}>{text}</span>
      {canEdit && onClear && cell.own !== "none" ? <button type="button" onClick={(e) => { e.stopPropagation(); onClear(); }} className="text-[10px] font-bold text-slate-500 hover:text-[var(--lfx-accent-dark,#d6162a)] hover:underline">{clearText}</button> : null}
    </span>
  );
}

/** "Suv" reads as SUV and "Wagon R Or Similar" as "Wagon R or similar". Display only. */
export const tidyName = (s: string) => s.replace(/\b(suv|muv)\b/gi, (w) => w.toUpperCase()).replace(/\bOr Similar\b/i, "or similar");

/** The rate rows of one side of a Local ride fare, in the order they are shown. */
const RIDE_ROWS: { field: LocalRuleField; customer: string; partner: string; unit: string; integer?: boolean }[] = [
  { field: "minimumFare", customer: "Min fare", partner: "Partner min payout", unit: "₹" },
  { field: "includedKm", customer: "Included km", partner: "Partner included km", unit: "km" },
  { field: "extraPerKm", customer: "Price per extra km", partner: "Partner pay per extra km", unit: "₹/km" },
  { field: "freeWaitMins", customer: "Free waiting", partner: "Partner free waiting", unit: "min", integer: true },
  { field: "waitPerMin", customer: "Waiting charge", partner: "Partner waiting pay", unit: "₹/min" },
];

/** Local Pickup & Drop: the same table as One Way — vehicles across the top, "Customer pays" and "Partner gets" together. */
export function RideTable({ context, vehicles, levels, tab, canEdit, onSelect, onChange }: {
  context: EditContext; vehicles: LocalVehicle[]; levels: Level[]; tab: Scope; canEdit: boolean;
  onSelect: (cls: LocalClass) => void; onChange: (next: EditContext["mine"]) => void;
}) {
  // What is being typed is kept as text while it still means the saved number, so "1." can be typed.
  const [typed, setTyped] = useState<{ key: string; raw: string } | null>(null);
  const unpaired = unpairedRules(context, levels, vehicles.map((v) => v.cls));
  const at = `${tab}:${levels.map((l) => ("id" in l ? l.id : "d")).join()}`;

  const columns: RateColumn[] = vehicles.map((v) => ({
    key: v.cls,
    name: tidyName(v.name.split(" · ").pop() ?? v.name),
    status: unpaired.includes(v.cls) ? { tone: "warn", text: "Needs both", title: "Needs customer fare and payout" } : undefined,
  }));
  const side = (party: Party, title: string): RateGroup => ({
    id: party, title, tone: party,
    rows: RIDE_ROWS.map((row) => ({
      key: `${party}:${row.field}`, label: row[party], unit: row.unit,
      cell: (column) => {
        const cls = column as LocalClass;
        const cell = readRule(context, party, cls, levels);
        const value = cell.value[row.field];
        const key = `${at}:${party}:${cls}:${row.field}`;
        return {
          value: typed?.key === key && Number(typed.raw) === value ? typed.raw : value ? String(value) : "",
          placeholder: cell.mixed.includes(row.field) ? "Mixed" : "—",
          own: cell.own !== "none",
          onChange: (raw: string) => {
            setTyped({ key, raw });
            const n = raw === "" ? 0 : Number(raw);
            if (!Number.isFinite(n)) return;
            const bounded = Math.min(1_000_000, Math.max(0, n));
            onSelect(cls);
            onChange(editRule(context, party, cls, levels, row.field, row.integer ? Math.round(bounded) : Math.round(bounded * 100) / 100));
          },
        };
      },
    })),
  });
  const source: RateGroup = {
    id: "source", title: "",
    rows: [{
      key: "source", label: "Rate source",
      cell: (column) => {
        const cls = column as LocalClass;
        const customer = readRule(context, "customer", cls, levels);
        const partner = readRule(context, "partner", cls, levels);
        // One badge for the vehicle; "Clear" removes both sides typed here, so it never keeps a half override.
        const shown = { source: customer.source ?? partner.source, incomplete: customer.incomplete || partner.incomplete, own: customer.own !== "none" ? customer.own : partner.own };
        return { display: <SourceBadge cell={shown} brand={context.brand} canEdit={canEdit} clearText={tab === "district" ? "Clear" : "Use inherited"} onClear={() => onChange(clearRules(context, cls, levels))} /> };
      },
    }],
  };

  return (
    // A scroll over the box being typed in must not change its price.
    <div className="fm-card fm-card--plain fm-card--nohead lf-ridecard" onWheel={(e) => { if (e.target instanceof HTMLInputElement) e.target.blur(); }}>
      <RateTable label="Local rates" columns={columns} groups={[side("customer", "Customer pays"), side("partner", "Partner gets"), source]}
        disabled={!canEdit} minWidth={340 + vehicles.length * 92} />
    </div>
  );
}

/** Hourly Rental: packages of one vehicle, 1 to 15 hours. */
export function RentalTable({ context, levels, vehicle, tab, canEdit, selectedHours, onSelectHours, onChange }: {
  context: EditContext; levels: Level[]; vehicle: LocalVehicle; tab: Scope; canEdit: boolean;
  selectedHours: number; onSelectHours: (h: number) => void; onChange: (next: EditContext["mine"]) => void;
}) {
  return (
    <div className="overflow-x-auto lfx-tablewrap">
      <table className="w-full border-collapse lf-table lf-rental lf-rent">
        <thead>
          <tr className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            <th>Package</th><th>Customer fare ₹</th><th>Partner payout ₹</th><th>Included km</th><th>Extra km ₹</th><th>Extra hour ₹</th><th>Rate source</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-xs">
          {LOCAL_HOURS.map((h) => {
            const cell = readRow(context, vehicle.cls, h, levels);
            const box = (field: RentalRowField, label: string, className: string) => (
              <NumberBox key={`${tab}:${vehicle.cls}:${h}:${field}:${levels.map((l) => ("id" in l ? l.id : "d")).join()}`} label={`${vehicle.name} ${h} hour ${label}`} className={className} disabled={!canEdit}
                placeholder={cell.mixed.includes(field) ? "Mixed" : "0"} value={cell.value[field]} onChange={(n) => onChange(editRow(context, vehicle.cls, h, levels, field, n))} />
            );
            return (
              <tr key={h} onClick={() => onSelectHours(h)} className={`cursor-pointer ${selectedHours === h ? "is-selected" : ""}`}>
                <td><span className="lfx-hours">{h} {h === 1 ? "hour" : "hours"}</span></td>
                <td>{box("customerFare", "customer fare", "w-20")}</td>
                <td>{box("partnerPayout", "partner payout", "w-20 lf-green")}</td>
                <td>{box("includedKm", "included km", "w-16")}</td>
                <td>{box("extraKmRate", "extra km rate", "w-16")}</td>
                <td>{box("extraHourRate", "extra hour rate", "w-16")}</td>
                <td><SourceBadge cell={cell} brand={context.brand} canEdit={canEdit} clearText={tab === "district" ? "Clear" : "Use inherited"} onClear={() => onChange(clearRow(context, vehicle.cls, h, levels))} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
