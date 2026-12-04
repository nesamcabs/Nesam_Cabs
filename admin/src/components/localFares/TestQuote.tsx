import { useState } from "react";
import { Calculator, ChevronDown, Zap } from "lucide-react";
import type { AreaEntry } from "../../domain/pincodes";
import { LOCAL_HOURS, WEEKDAYS, areaSlug, istParts, matchPeak, type DistrictGeo, type FaresByBrand, type LocalClass, type LocalSettings, type Weekday } from "../../domain/localPricing";
import type { LocalVehicle } from "./RateTables";
import { testQuote, type CommonNight, type PlatformRules } from "./quotePreview";
import { NumberBox, hourLabel, rupees, selectClass } from "./parts";
import { displayName } from "../../utils/displayFormat";

const DAY = 86_400_000;
const hourLabel2 = (h: number) => `${h} ${h === 1 ? "hour" : "hours"}`;
/** The date (YYYY-MM-DD) in India `offset` days from now. */
const istDay = (offset: number) => new Date(Date.now() + 330 * 60000 + offset * DAY).toISOString().slice(0, 10);

export default function TestQuote({ service, district, fares, brand, geo, settings, areas, areaLabel, vehicles, cls, areaKey, hours, platform, night, unsaved, onCls, onArea, onHours }: {
  service: "ride" | "rental"; district: string; fares: FaresByBrand; brand: string; geo: DistrictGeo; settings: LocalSettings;
  areas: AreaEntry[]; areaLabel: (a: AreaEntry) => string; vehicles: LocalVehicle[]; cls: LocalClass; areaKey: string; hours: number; platform: PlatformRules; night: CommonNight;
  /** The preview includes changes that are not saved yet. */
  unsaved: boolean;
  onCls: (c: LocalClass) => void; onArea: (key: string) => void; onHours: (h: number) => void;
}) {
  const [km, setKm] = useState(8);
  const [hour, setHour] = useState(8);
  const [dayOffset, setDayOffset] = useState(0);
  const [waitMins, setWaitMins] = useState(0);
  const [routeHasToll, setRouteHasToll] = useState(false);
  const [airport, setAirport] = useState(false);
  // Closed until asked for, so the rates get the whole width.
  const [open, setOpen] = useState(false);

  const date = istDay(dayOffset);
  const pickupMs = Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00+05:30`);
  const { weekday } = istParts(pickupMs);
  const dateText = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  // Until an area is chosen the district's own town is tested.
  const area = areas.find((a) => a.key === areaKey) ?? areas.find((a) => areaSlug(a.name) === areaSlug(district)) ?? areas[0];
  const vehicle = vehicles.find((v) => v.cls === cls) ?? vehicles[0];
  const result = !area || !vehicle ? null : testQuote({
    service, fares, brand, geo, settings, district, cls: vehicle.cls, vehicle: vehicle.name, pin: area.pin, areaNames: [areaSlug(area.name)], km, hours, waitMins, pickupMs, routeHasToll, airport, platform, night,
  });
  const peakService = service === "ride" ? "local" : "rental";
  /** The next date (today or later) that falls on a weekday. */
  const pickWeekday = (day: Weekday) => {
    for (let n = 0; n < 7; n++) if (istParts(Date.parse(`${istDay(n)}T12:00:00+05:30`)).weekday === day) return setDayOffset(n);
  };

  return (
    <section className="lfx-quote" aria-label="Test quote">
      <button type="button" className="lfx-quote__head" aria-expanded={open} aria-controls="lfx-quote-body" onClick={() => setOpen((v) => !v)}>
        <span className="lfx-quote__icon"><Calculator className="w-4 h-4" /></span>
        <span className="lfx-quote__title">Test quote</span>
        <span className="lfx-quote__what">{[vehicle?.name, area?.name, service === "ride" ? `${km} km` : hourLabel2(hours)].filter(Boolean).join(" · ")}</span>
        {unsaved && <span className="lfx-quote__unsaved">Includes unsaved changes</span>}
        <span className={`lfx-quote__sum ${result?.ok ? "" : "is-none"}`}>{!result ? "Loading…" : result.ok ? rupees(result.total) : "No fare"}</span>
        <ChevronDown className="lfx-quote__chev w-4 h-4" />
      </button>
      {open && <div className="lfx-quote__body" id="lfx-quote-body">

      <div className="space-y-3 text-xs">
        <label className="block"><span className="lf-label">Pickup area</span>
          <select className={selectClass} value={area?.key ?? ""} onChange={(e) => onArea(e.target.value)}>
            {areas.map((a) => <option key={a.key} value={a.key}>{areaLabel(a)} · {a.pin}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="block"><span className="lf-label">Vehicle</span>
            <select className={selectClass} value={vehicle?.cls ?? ""} onChange={(e) => onCls(e.target.value as LocalClass)}>
              {vehicles.map((v) => <option key={v.cls} value={v.cls}>{displayName(v.name)}</option>)}
            </select>
          </label>
          {service === "ride" ? (
            <div><span className="lf-label">Distance (km)</span><NumberBox label="Distance in km" className="w-full h-9" value={km} onChange={setKm} /></div>
          ) : (
            <label className="block"><span className="lf-label">Package hours</span>
              <select className={selectClass} value={hours} onChange={(e) => onHours(Number(e.target.value))}>
                {LOCAL_HOURS.map((h) => <option key={h} value={h}>{h} {h === 1 ? "hour" : "hours"}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className="lf-when">
          <div>
            <div className="flex items-center justify-between gap-1 mb-1">
              <span className="lf-label lf-label--flat">Day &amp; time</span>
              <button type="button" onClick={() => setDayOffset(dayOffset === 0 ? 1 : 0)} className="text-[10px] font-bold text-[var(--lfx-accent-dark,#d6162a)] hover:underline whitespace-nowrap">
                {dayOffset === 0 ? "Today" : dayOffset === 1 ? "Tomorrow" : "Later"} ({weekday})
              </button>
            </div>
            <select className={selectClass} aria-label="Pickup time" value={hour} onChange={(e) => setHour(Number(e.target.value))}>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)} ({matchPeak(settings, peakService, weekday, h) ? "Peak" : "Normal"})</option>)}
            </select>
          </div>
          {service === "ride" ? (
            <div><span className="lf-label">Total wait (mins)</span><NumberBox label="Total waiting minutes" className="w-full h-9" integer max={1440} value={waitMins} onChange={setWaitMins} /></div>
          ) : (
            <label className="block"><span className="lf-label">Day of week</span>
              <select className={selectClass} value={weekday} onChange={(e) => pickWeekday(e.target.value as Weekday)}>
                {WEEKDAYS.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
          )}
        </div>
        {service === "ride" && (
          <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-slate-700"><input type="checkbox" className="lf-check" checked={routeHasToll} onChange={(e) => setRouteHasToll(e.target.checked)} /><span>Route has toll</span></label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-slate-700"><input type="checkbox" className="lf-check" checked={airport} onChange={(e) => setAirport(e.target.checked)} /><span>Airport pickup/drop</span></label>
          </div>
        )}
      </div>

      <dl className="lfx-quote__facts space-y-2 text-xs">
        <div className="flex justify-between gap-3"><dt className="text-slate-500">Pickup schedule</dt><dd className="font-bold text-slate-800 text-right">{dateText} ({weekday})</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-slate-500">Matched area</dt><dd className="font-bold text-slate-900 text-right">{area ? `${displayName(area.name)} (${area.pin})` : "—"}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-slate-500">Applied rate</dt><dd className="font-bold text-[var(--lfx-accent-dark,#d6162a)] text-right">{result?.ok ? result.rateLabel : "—"}</dd></div>
      </dl>

      <div className="lfx-receipt space-y-2 text-xs" aria-live="polite">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Customer quote breakdown</p>
        {!result ? <p className="text-slate-500">Loading areas…</p> : !result.ok ? <p className="font-semibold text-amber-800">{result.message}</p> : (
          <>
            {result.lines.map((l) => l.tone === "peak" ? (
              <div key={l.key} className="flex justify-between items-center gap-2 text-amber-900 bg-amber-50 border border-amber-200/80 px-2.5 py-1.5 rounded-lg font-bold">
                <span className="flex items-center gap-1"><Zap className="w-3.5 h-3.5 text-amber-600 shrink-0" /> {l.label}</span><span className="whitespace-nowrap">+{rupees(l.amount)}</span>
              </div>
            ) : (
              <div key={l.key} className={`flex justify-between gap-2 ${l.tone === "minimum" ? "text-[11px] font-semibold text-blue-700 bg-blue-50 px-2 py-1 rounded" : "text-slate-600"}`}>
                <span>{l.label}</span><span className="font-semibold text-slate-900 whitespace-nowrap">{l.key === "base" || l.key === "package" ? "" : "+"}{rupees(l.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between text-slate-600">
              <span>GST ({settings.gst.percent}%{settings.gst.mode === "included" ? ", included" : ""})</span>
              <span className="font-semibold text-slate-900">{settings.gst.mode === "included" ? "" : "+"}{rupees(result.gst)}</span>
            </div>
            <div className="lfx-total">
              <span className="font-bold text-slate-900">Estimated total</span>
              <span className="lfx-total__amount">{rupees(result.total)}</span>
            </div>
          </>
        )}
      </div>
      </div>}
    </section>
  );
}
