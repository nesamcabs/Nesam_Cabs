import { useState } from "react";
import type { LocalClass, LocalRuleField, Party, RentalRowField, Scope } from "../../domain/localPricing";
import { LOCAL_HOURS } from "../../domain/localPricing";
import { clearRow, clearRules, editRow, editRule, readRow, readRule, sourceLabel, unpairedRules, type Cell, type EditContext, type Level } from "./model";
import { RateTable, type RateColumn, type RateGroup, type RateRow } from "../RateTable";
import type { CommonNight } from "./quotePreview";
import "./rideTable.css";

export interface LocalVehicle { cls: LocalClass; name: string; subtitle: string }

/**
 * The night allowance that applies to this table, to read only: it is saved in Extra charges. A Local percentage saved on
 * this page replaces it for the customer, and then the partner gets nothing extra.
 */
function nightRow(party: Party, night: CommonNight, service: "Local" | "Local Rental", ownPercent: number, ownPartnerPercent = 0): RateRow {
  return {
    key: `${party}:night`,
    label: party === "customer" ? "Night allowance" : "Partner night allowance",
    unit: "₹",
    info: { title: "Night allowance", how: "For a pickup between 11 PM and 6 AM. Change it in Extra charges → Night allowance." },
    cell: (cls) => {
      if (ownPercent > 0) return { display: `${party === "customer" ? ownPercent : ownPartnerPercent}%` };
      const off = !night.enabled || night.offServices?.includes(service) || night.offClasses?.includes(cls) || night.offByClass?.[cls]?.includes(service);
      if (off) return { display: "Off" };
      return { display: String((party === "customer" ? night.classes[cls] ?? night.amount : night.partnerClasses?.[cls]) ?? 0) };
    },
  };
}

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
      <span className={`inline-block px-2 py-0.5 rounded-xl text-[10px] leading-tight text-center font-bold border max-w-[96px] ${tone}`}>{text}</span>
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
export function RideTable({ context, vehicles, levels, tab, canEdit, night, ownNightPercent, ownPartnerNightPercent, onSelect, onChange }: {
  context: EditContext; vehicles: LocalVehicle[]; levels: Level[]; tab: Scope; canEdit: boolean; night: CommonNight; ownNightPercent: number; ownPartnerNightPercent: number;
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
    rows: [...RIDE_ROWS.map((row): RateRow => ({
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
    })), nightRow(party, night, "Local", ownNightPercent, ownPartnerNightPercent)],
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

/** The boxes of one rental package, split into what the customer pays and what the partner gets. */
const RENTAL_ROWS: Record<Party, { field: RentalRowField; label: string; unit: string }[]> = {
  customer: [
    { field: "customerFare", label: "Package fare", unit: "₹" },
    { field: "includedKm", label: "Included km", unit: "km" },
    { field: "extraKmRate", label: "Price per extra km", unit: "₹/km" },
    { field: "extraHourRate", label: "Price per extra hour", unit: "₹/hr" },
  ],
  partner: [
    { field: "partnerPayout", label: "Partner payout", unit: "₹" },
    { field: "partnerIncludedKm", label: "Partner included km", unit: "km" },
    { field: "partnerExtraKmRate", label: "Partner pay per extra km", unit: "₹/km" },
    { field: "partnerExtraHourRate", label: "Partner pay per extra hour", unit: "₹/hr" },
  ],
};

/** Hourly Rental: choose the hours, then the same table as Local — vehicles across the top. */
export function RentalTable({ context, vehicles, levels, tab, canEdit, night, selectedHours, onSelectHours, onSelect, onChange }: {
  context: EditContext; vehicles: LocalVehicle[]; levels: Level[]; tab: Scope; canEdit: boolean; night: CommonNight;
  selectedHours: number; onSelectHours: (h: number) => void; onSelect: (cls: LocalClass) => void; onChange: (next: EditContext["mine"]) => void;
}) {
  const [typed, setTyped] = useState<{ key: string; raw: string } | null>(null);
  const at = `${tab}:${selectedHours}:${levels.map((l) => ("id" in l ? l.id : "d")).join()}`;
  // An hour with a rate for any vehicle is marked, so the filled packages are seen without opening each one.
  const filled = (h: number) => vehicles.some((v) => readRow(context, v.cls, h, levels).source !== null);

  const columns: RateColumn[] = vehicles.map((v) => ({
    key: v.cls,
    name: tidyName(v.name.split(" · ").pop() ?? v.name),
    status: readRow(context, v.cls, selectedHours, levels).incomplete ? { tone: "warn", text: "Incomplete" } : undefined,
  }));
  const side = (party: Party, title: string): RateGroup => ({
    id: party, title, tone: party,
    rows: [...RENTAL_ROWS[party].map((row): RateRow => ({
      key: row.field, label: row.label, unit: row.unit,
      cell: (column) => {
        const cls = column as LocalClass;
        const cell = readRow(context, cls, selectedHours, levels);
        const value = cell.value[row.field] ?? 0;
        const key = `${at}:${cls}:${row.field}`;
        // An empty partner box shows what the partner gets without it: the same km, and the same share of each extra rate.
        const { customerFare, partnerPayout, includedKm, extraKmRate, extraHourRate } = cell.value;
        const share = customerFare > 0 ? Math.min(1, partnerPayout / customerFare) : 0;
        const auto = row.field === "partnerIncludedKm" ? includedKm
          : row.field === "partnerExtraKmRate" ? Math.round(extraKmRate * share * 100) / 100
          : row.field === "partnerExtraHourRate" ? Math.round(extraHourRate * share * 100) / 100 : 0;
        return {
          value: typed?.key === key && Number(typed.raw) === value ? typed.raw : value ? String(value) : "",
          placeholder: cell.mixed.includes(row.field) ? "Mixed" : auto > 0 ? `Auto ${auto}` : "—",
          own: cell.own !== "none",
          onChange: (raw: string) => {
            setTyped({ key, raw });
            const n = raw === "" ? 0 : Number(raw);
            if (!Number.isFinite(n)) return;
            onSelect(cls);
            onChange(editRow(context, cls, selectedHours, levels, row.field, Math.round(Math.min(1_000_000, Math.max(0, n)) * 100) / 100));
          },
        };
      },
    })), nightRow(party, night, "Local Rental", 0)],
  });
  const source: RateGroup = {
    id: "source", title: "",
    rows: [{
      key: "source", label: "Rate source",
      cell: (column) => {
        const cls = column as LocalClass;
        return { display: <SourceBadge cell={readRow(context, cls, selectedHours, levels)} brand={context.brand} canEdit={canEdit} clearText={tab === "district" ? "Clear" : "Use inherited"} onClear={() => onChange(clearRow(context, cls, selectedHours, levels))} /> };
      },
    }],
  };

  return (
    <div className="space-y-3">
      <div className="lf-hourpick" role="group" aria-label="Package hours">
        <span>Package</span>
        {LOCAL_HOURS.map((h) => (
          <button key={h} type="button" aria-pressed={selectedHours === h} data-filled={filled(h)} aria-label={`${h} hour package${filled(h) ? ", rate set" : ""}`} onClick={() => onSelectHours(h)}>{h}h</button>
        ))}
      </div>
      <div className="fm-card fm-card--plain fm-card--nohead lf-ridecard" onWheel={(e) => { if (e.target instanceof HTMLInputElement) e.target.blur(); }}>
        <RateTable label={`${selectedHours} hour rental rates`} columns={columns} groups={[side("customer", "Customer pays"), side("partner", "Partner gets"), source]}
          disabled={!canEdit} minWidth={340 + vehicles.length * 92} />
      </div>
    </div>
  );
}
