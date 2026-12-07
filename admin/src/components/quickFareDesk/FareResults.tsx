import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BellPlus, Calculator, Check, CircleAlert, Copy, FileText, Info, LoaderCircle, Luggage, PawPrint, Pencil } from "lucide-react";
import { DESK_ADDON_LABELS, formatINR, type DeskQuoteLine } from "../../domain/quickFareDesk";
import { bagsOf, seatsOf, vehicleLabelsOf } from "./deskTrip";
import type { VehicleCategory } from "../../types";
import InfoTip from "../ui/InfoTip";

export interface FareView {
  busy: boolean;
  /** A quote exists (results, an error or the unavailable state are shown instead of the empty state). */
  quoted: boolean;
  /** Lines of the last quoted trip (server-priced, or one typed draft). */
  lines: DeskQuoteLine[];
  /** Vehicles the server could not price for this trip, with its reason. */
  unpriced: { vehicle: string; reason: string }[];
  /** The trip changed since these fares were priced. */
  stale: boolean;
  route: string;
  /** "22-11-2026" and "8:00 AM" of the quoted pickup. */
  date: string;
  time: string;
  distance: string;
  /** "Diesel • Pet Friendly" as priced; empty for a typed draft. */
  config: { fuel: "CNG" | "Diesel"; addOns: string[] } | null;
  slab: string;
  coverage: string;
  /** Set when no server price is available for this trip. */
  unavailable: string | null;
  /** Whether the typed draft quote is offered for it (not for CNG). */
  draftAllowed: boolean;
}

/** The fuel toggle and add-ons that the next quote is priced with. */
export interface FareExtras {
  /** The fuel chosen; null when none was (the standard Diesel / Petrol rate is shown). */
  fuel: "cng" | "diesel" | null;
  addOns: { pets: boolean; carrier: boolean };
  /** "+₹300" / "from +₹250" from the last quote's add-on rates; "" while not known. */
  petRate: string;
  carrierRate: string;
  /** False when no vehicle category offers CNG. */
  cngOffered: boolean;
}

const ADDONS = [
  { key: "pets", label: DESK_ADDON_LABELS.pets, Icon: PawPrint },
  { key: "carrier", label: DESK_ADDON_LABELS.carrier, Icon: Luggage },
] as const;

/** The People Taxi fuel choices, Diesel first: each has its own glyph and, when chosen, its own tint and outline. */
const FUELS = [
  {
    id: "diesel", label: "Diesel", on: "bg-[#fff7ed] text-[#ea580c] shadow-[inset_0_0_0_1.5px_#fdba74]",
    glyph: <path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M7 8h4M14 10h2a2 2 0 0 1 2 2v4.5a1.5 1.5 0 0 0 3 0V8.5L18 5.5" />,
  },
  {
    id: "cng", label: "CNG", on: "bg-[#ecfdf5] text-[#047857] shadow-[inset_0_0_0_1.5px_#6ee7b7]",
    glyph: <path d="M10.3 15.6C9.6 10.1 13 5.4 20.2 3.8c.6 7.1-3.3 11.3-9.9 11.8ZM10.3 15.6c2.2-3.4 4.4-6 6.9-8.3M9.3 18.4C8.7 14.8 6.1 12.5 2.5 12.8c-.2 3.6 2.7 6 6.8 5.6ZM8.3 17.3C7.3 16.1 6.2 15.2 4.9 14.6M8.4 21.2c.6-1.5 1.1-3.3 1.9-5.6" />,
  },
] as const;

/** One line: Diesel / CNG on the left, the Pet Friendly / Luggage Carrier toggles on the right; what was quoted (`summary`) sits under them. Every price comes from the server. */
function FuelBar({ extras, disabled, summary, onFuel, onAddOn }: { extras: FareExtras; disabled: boolean; summary?: ReactNode; onFuel: (f: "cng" | "diesel") => void; onAddOn: (k: "pets" | "carrier") => void }) {
  return (
    <div className="@container px-4 py-3 bg-slate-50/80 border-b border-slate-200/80">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="Fuel Type" className="grid grid-cols-2 gap-1 w-full @[700px]:w-[228px] shrink-0 p-[3px] rounded-[14px] bg-white border border-[#dbe2ee] shadow-[0_1px_3px_rgb(15_23_42/0.05)]">
        {FUELS.map((f) => {
          const on = (extras.fuel ?? "diesel") === f.id;
          const off = f.id === "cng" && !extras.cngOffered;
          return (
            <button key={f.label} type="button" aria-pressed={on} disabled={disabled || off} onClick={() => extras.fuel !== f.id && onFuel(f.id)}
              title={f.id === "diesel" ? "Standard Diesel / Petrol rate" : off ? "No vehicle category offers CNG. Turn on CNG in Vehicle categories." : "Price on the CNG rate card (vehicles that offer CNG)"}
              className={`min-h-10 px-3 rounded-[11px] text-[15px] font-extrabold flex items-center justify-center gap-2 whitespace-nowrap transition-all disabled:opacity-50 disabled:cursor-not-allowed ${on ? f.on : "text-[#5b6478] enabled:hover:bg-slate-50"}`}>
              <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{f.glyph}</svg>
              <span>{f.label}</span>
            </button>
          );
        })}
      </div>
      {/* The two add-ons side by side, as tall as the fuel switch. On a narrow card they share their own full line. */}
      <div className="grid grid-cols-2 gap-2 w-full @[700px]:w-auto">
        {ADDONS.map(({ key, label, Icon }) => {
          const on = extras.addOns[key];
          const rate = key === "pets" ? extras.petRate : extras.carrierRate;
          return (
            <button key={key} type="button" aria-pressed={on} disabled={disabled} onClick={() => onAddOn(key)}
              className={`h-12 @[700px]:min-w-[164px] justify-center px-3 rounded-[14px] border transition-all flex items-center gap-2 text-[13px] whitespace-nowrap shadow-2xs disabled:opacity-50 disabled:cursor-not-allowed ${
                on ? "border-[#d6162a] bg-crimson-50 text-[#d6162a] font-bold" : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold"
              }`}>
              <span className={`w-4 h-4 rounded-md border flex items-center justify-center text-white transition-colors ${on ? "border-[#d6162a] bg-[#d6162a]" : "border-slate-300 bg-white"}`} aria-hidden="true">
                {on && <Check className="w-3 h-3" strokeWidth={3} />}
              </span>
              <Icon className={`w-4 h-4 ${on ? "text-[#d6162a]" : "text-slate-500"}`} aria-hidden="true" />
              <span>{label}</span>
              {rate && <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded-md ${on ? "bg-[#d6162a] text-white" : "bg-slate-100 text-slate-600"}`}>{rate}</span>}
            </button>
          );
        })}
      </div>
      {summary}
    </div>
    </div>
  );
}

const INPUT = "w-full h-9 px-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#d6162a]";

/** A typed draft quote, offered only when no server price exists. Always marked as a draft, never shown as a server fare. */
function ManualQuote({ categories, onUse }: { categories: VehicleCategory[]; onUse: (line: DeskQuoteLine, km: number | null) => void }) {
  const [catId, setCatId] = useState(categories[0]?.id ?? "");
  const [vehicle, setVehicle] = useState("");
  const [fare, setFare] = useState("");
  const [km, setKm] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The list follows the trip type, so a vehicle no longer in it gives way to the first one.
  const picked = categories.find((c) => c.id === catId) ?? categories[0];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const amount = Number(fare.replace(/[,\s₹]/g, ""));
    const dist = km.trim() ? Number(km) : null;
    const cat = picked;
    const name = cat ? vehicleLabelsOf(cat).vehicle : vehicle.trim();
    if (!name) return setError("Choose or type the vehicle.");
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) return setError("Enter the fare in rupees.");
    if (dist !== null && (!Number.isFinite(dist) || dist <= 0 || dist > 5000)) return setError("Distance must be a number of kilometres, or leave it empty.");
    onUse({
      categoryId: cat?.id ?? `manual:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      ...(cat ? vehicleLabelsOf(cat) : { vehicle: name, classBadge: "", categoryName: name }),
      seats: cat ? seatsOf(cat) : "",
      bags: cat ? bagsOf(cat) : "",
      fare: Math.round(amount),
      rateNote: "",
      includedKm: null,
      manual: true,
    }, dist !== null ? Math.round(dist) : null);
  };
  return (
    <form onSubmit={submit} noValidate aria-label="Draft quote" className="p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 space-y-2.5">
      <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5"><Pencil className="w-3.5 h-3.5" aria-hidden="true" />Enter a draft quote<InfoTip title="Draft quote" how={<>Typed by you and saved as a draft quote. It is not a price from the fare settings, so it cannot be booked from here.</>} /></p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div>
          <label htmlFor="mqVehicle" className="block text-[10px] font-medium text-slate-500 mb-1">Vehicle</label>
          {categories.length ? (
            <select id="mqVehicle" className={INPUT} value={picked?.id ?? ""} onChange={(e) => setCatId(e.target.value)}>
              {categories.map((c) => {
                const l = vehicleLabelsOf(c);
                return <option key={c.id} value={c.id}>{l.classBadge ? `${l.vehicle} · ${l.classBadge}` : l.vehicle}</option>;
              })}
            </select>
          ) : (
            <input id="mqVehicle" className={INPUT} maxLength={60} value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
          )}
        </div>
        <div>
          <label htmlFor="mqFare" className="block text-[10px] font-medium text-slate-500 mb-1">Fare (₹) *</label>
          <input id="mqFare" className={INPUT} inputMode="numeric" value={fare} onChange={(e) => { setFare(e.target.value); setError(null); }} />
        </div>
        <div>
          <label htmlFor="mqKm" className="block text-[10px] font-medium text-slate-500 mb-1">Distance (km)</label>
          <input id="mqKm" className={INPUT} inputMode="numeric" value={km} onChange={(e) => { setKm(e.target.value); setError(null); }} placeholder="Optional" />
        </div>
      </div>
      {error && <p role="alert" className="text-[11px] font-semibold text-red-700">{error}</p>}
      <button type="submit" className="h-9 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold">Use as draft quote</button>
    </form>
  );
}

export default function FareResults({ toolbar, view, extras, categories, canBook, onFuel, onAddOn, onFollowUp, onBook, onCopy, onQuotation, onManual }: {
  /** The desk's own controls (alerts, booking source), shown at the top right of this card. */
  toolbar?: ReactNode;
  view: FareView;
  extras: FareExtras;
  categories: VehicleCategory[];
  canBook: boolean;
  onFuel: (fuel: "cng" | "diesel") => void;
  onAddOn: (key: "pets" | "carrier") => void;
  onFollowUp: (line: DeskQuoteLine) => void;
  onBook: (line: DeskQuoteLine) => void;
  onCopy: () => Promise<boolean>;
  /** Opens the quotation dialog: for one cab (its category id), or for every cab on screen ("all"). */
  onQuotation: (categoryId: string) => void;
  onManual: (line: DeskQuoteLine, km: number | null) => void;
}) {
  const [copyLabel, setCopyLabel] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);
  useEffect(() => () => { if (copyTimer.current) window.clearTimeout(copyTimer.current); }, []);
  const lines = view.lines;
  const actionable = !view.stale && !view.busy && lines.length > 0;
  const showResults = view.quoted && (lines.length > 0 || view.unpriced.length > 0 || !!view.unavailable);
  const copy = async () => {
    const ok = await onCopy();
    setCopyLabel(ok ? "Copied for WhatsApp!" : "Copy failed — select and copy manually");
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyLabel(null), 2000);
  };
  const config = view.config;
  // What was quoted, shown under the fuel switch and add-ons: the route, its date, time and distance (or hours), then the
  // fare's slab. Each is its own centred line. A narrow card wraps the text, so every detail stays readable.
  const details = [view.date && `${view.date} • ${view.time}`, view.distance].filter(Boolean).join(" • ");
  const summary = showResults ? (
    <div className="basis-full flex flex-col items-center text-center text-balance pt-3 border-t border-slate-200">
      <p className="max-w-full text-sm font-bold text-slate-900 break-words">{view.route}</p>
      <p className="max-w-full mt-0.5 text-xs font-medium text-slate-500">{details}</p>
      {view.busy ? (
        <p className="mt-1 text-xs font-semibold text-slate-500 flex items-center justify-center gap-1" role="status"><LoaderCircle className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />Updating fares…</p>
      ) : view.slab ? (
        <p className="mt-1 max-w-full text-xs font-semibold px-2.5 py-0.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/70">{view.slab}</p>
      ) : null}
    </div>
  ) : null;

  return (
    <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 shadow-xs flex flex-col min-w-0" aria-label="Fare results" aria-busy={view.busy || undefined}>
      <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center gap-2.5">
        {actionable && (
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" onClick={copy} className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition-colors flex items-center gap-1.5">
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              <span aria-live="polite">{copyLabel ?? "Copy All for WhatsApp"}</span>
            </button>
            {lines.length > 1 && (
              <button type="button" onClick={() => onQuotation("all")} title="One quotation with every cab on screen"
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white text-[#d6162a] border border-[#fda29b] hover:bg-[#fef3f2] transition-colors flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Quote all cabs</span>
              </button>
            )}
            <button type="button" onClick={() => onFollowUp(lines[0])} className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors flex items-center gap-1.5">
              <BellPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save follow-up</span>
            </button>
          </div>
        )}
        {toolbar && <div className={`flex flex-wrap items-center gap-2.5 ${actionable ? "ml-auto" : "w-full justify-between"}`}>{toolbar}</div>}
      </div>

      <FuelBar extras={extras} disabled={view.busy} summary={summary} onFuel={onFuel} onAddOn={onAddOn} />

      {view.busy && !showResults && (
        <div className="flex-1 p-8 sm:p-12 flex flex-col items-center justify-center text-center" role="status">
          <LoaderCircle className="w-6 h-6 text-[#d6162a] animate-spin" aria-hidden="true" />
          <p className="text-sm font-bold text-slate-800 mt-3">Getting fares…</p>
          <p className="text-xs text-slate-500 mt-1">Pricing every vehicle with the fare settings.</p>
        </div>
      )}

      {!view.busy && !showResults && (
        <div className="flex-1 p-8 sm:p-12 flex flex-col items-center justify-center text-center">
          <div className="w-14 h-14 rounded-2xl bg-crimson-50 text-[#d6162a] flex items-center justify-center mb-3" aria-hidden="true"><Calculator className="w-6 h-6" /></div>
          <p className="text-sm font-bold text-slate-800">No fare calculated yet</p>
          <p className="text-xs text-slate-500 mt-1 max-w-xs">Enter pickup, drop, and date on the left, then click <strong>Get fare</strong> to view the vehicle prices.</p>
        </div>
      )}

      {showResults && (
        <div className="flex-1 flex flex-col min-w-0 fade-slide-in">
          {view.stale && !view.busy && (
            <div role="status" className="px-5 py-2 bg-amber-50 border-b border-amber-200 text-[11px] font-semibold text-amber-800 flex items-center gap-2">
              <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />The trip changed. Complete the trip details and Get Fare again before saving or booking.
            </div>
          )}

          {view.unavailable && !lines.length && (
            <div className="px-5 py-3 border-b border-slate-100 space-y-3">
              <p role="alert" className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-start gap-2">
                <CircleAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />{view.unavailable}
              </p>
              {view.draftAllowed && <ManualQuote categories={categories} onUse={onManual} />}
            </div>
          )}

          <div className={`divide-y divide-slate-100 flex-1 transition-opacity ${view.stale || view.busy ? "opacity-60" : ""}`} role="list" aria-label="Vehicle fares">
            {lines.map((l) => (
              <div key={l.categoryId} role="listitem" className="px-5 py-3.5 hover:bg-slate-50/80 transition-colors flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                <button type="button" disabled={!actionable} onClick={() => onQuotation(l.categoryId)} title="Make a quotation for this cab" aria-label={`Make a quotation for ${l.vehicle}`}
                  className="h-9 shrink-0 px-2.5 rounded-[10px] text-[11px] font-bold text-[#d6162a] bg-white border border-[#fda29b] hover:bg-[#d6162a] hover:text-white hover:border-[#d6162a] transition-colors flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed">
                  <FileText className="w-4 h-4" aria-hidden="true" /><span>Quote</span>
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-slate-900">{l.vehicle}</span>
                    {l.classBadge && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{l.classBadge}</span>}
                    {!l.manual && config && (
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${config.fuel === "Diesel" ? "bg-orange-50 text-orange-600 border border-orange-200/70" : "bg-emerald-50 text-emerald-700 border border-emerald-200/70"}`}>{config.fuel}</span>
                    )}
                    {l.manual && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-900 text-white">Draft quote</span>}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">{[l.seats, l.bags, l.rateNote].filter(Boolean).join(" • ") || " "}</p>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-right mr-1"><p className="text-base font-bold text-slate-900 tabular-nums">{formatINR(l.fare)}</p></div>
                  <button type="button" disabled={!actionable} onClick={() => onFollowUp(l)} title="Save follow-up for this cab" aria-label={`Follow-up for ${l.vehicle}`}
                    className="h-8 px-2.5 rounded-lg text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200/80 transition-colors flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed">
                    <BellPlus className="w-3.5 h-3.5" aria-hidden="true" /><span className="hidden sm:inline">Follow-up</span>
                  </button>
                  {canBook && (
                    <button type="button" disabled={!actionable || l.manual} onClick={() => onBook(l)} aria-label={`Book ${l.vehicle}`}
                      title={l.manual ? "A draft quote cannot be booked: get a server fare first" : "Customer approved the fare: confirm the booking"}
                      className="h-8 px-3 rounded-lg text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition-colors flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed">
                      <Check className="w-3.5 h-3.5" aria-hidden="true" /><span>Book</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
            {view.unpriced.map((u) => (
              <div key={u.vehicle} role="listitem" className="px-5 py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-sm font-bold text-slate-900">{u.vehicle}</span>
                  <p className="text-[11px] font-medium text-amber-700 mt-0.5">{u.reason}</p>
                </div>
                <span className="text-base font-bold text-slate-300" aria-label="No fare">—</span>
              </div>
            ))}
          </div>

          {lines.length > 0 && (
            <div className="px-5 py-2.5 bg-slate-50/70 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>{view.coverage}</span>
              <span className="font-medium text-slate-700">{canBook ? <>Click <strong>Book</strong> if customer says OK</> : "Your access can quote and save follow-ups"}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
