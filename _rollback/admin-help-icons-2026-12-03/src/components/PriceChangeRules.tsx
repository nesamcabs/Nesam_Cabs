import { Fragment, useEffect, useMemo, useState } from "react";
import { saveRule, setRuleStatus, type Adjustment, type ServiceRule } from "../services/serviceRulesService";
import { BRAND_LABELS, serviceLabel, useTariff, type FareWorkspaceScope } from "../services/tariffService";
import { Button } from "./ui";
import PlacePicker, { emptyChoice, useAreaNames, usePlaceScope } from "./PlacePicker";
import { CardBody, Problems, SaveBar, SettingCard } from "./RateTable";
import InfoTip from "./ui/InfoTip";
import PowerSwitch from "./PowerSwitch";
import Icon from "./ui/Icon";
import "../styles/priceChanges.css";

// Price changes: one row per rule. Every row names the place, the SERVICE the change is for (One Way, Round Trip, Airport, Hourly
// Rental, Multicity) and, for a Round Trip, which time-based PACKAGES it covers (all, or e.g. only the 5-hour and 3-hour slabs).
// Each row is an ordinary service rule (service_rules) that the booking server applies exactly as shown: the brand's own rule first,
// then the most specific place, then a rule for the service over an all-services one, then a rule for named packages over an
// all-packages one. Rules with dates or pickup-only / drop-only stay in the special-rules list.

type Place = { state: string; city: string; area: string };
type Edit = { cust?: string; part?: string; packages?: string[]; on?: boolean };
type NewRow = { key: string; place: Place; service: string; packages: string[]; cust: string; part: string };

const SERVICES = ["Local Rental", "One Way", "Round Trip", "Multicity", "Airport Taxi"] as const;
const ALL = "";
const norm = (s?: string) => (s ?? "").trim().toLowerCase();
const signed = (a?: Adjustment) => (!a || a.mode === "Normal" ? "0" : `${a.mode === "Decrease" ? "-" : ""}${a.percent}`);
const shown = (a?: Adjustment) => (!a || a.mode === "Normal" ? "0" : `${a.mode === "Decrease" ? "−" : "+"}${a.percent}`);
const adjOf = (v: string): Adjustment => {
  const n = Number(v.trim() === "" ? 0 : v);
  return n === 0 ? { mode: "Normal", percent: 0 } : { mode: n > 0 ? "Increase" : "Decrease", percent: Math.abs(n) };
};
const badPct = (v: string) => v.trim() !== "" && !(Number.isFinite(Number(v)) && Math.abs(Number(v)) < 100);
const keyOf = (p: Place) => `${p.state}|${p.city}|${p.area}`;
const pkgKey = (p?: string[]) => (p?.length ? [...p].sort().join(",") : "");
/** A standing price change this table can show and edit: on or switched off, no dates, for pickup or drop. */
const standing = (r: ServiceRule) => r.kind === "pricing" && r.status !== "Removed" && r.schedule.mode === "Always" && (r.scope.side ?? "Pickup or drop") === "Pickup or drop";
let seq = 0;

export default function PriceChangeRules({ rules, fareScope, canEdit, loaded, loadError, stateName, stateOptions, citiesOf, onToast }: {
  /** Every rule of this brand (any service) plus the shared All-brands ones; removed ones may be included. */
  rules: ServiceRule[];
  fareScope: FareWorkspaceScope;
  canEdit: boolean;
  loaded: boolean;
  loadError: string | null;
  stateName: (code: string) => string;
  stateOptions: { value: string; label: string }[];
  citiesOf: (state: string) => string[];
  onToast: (text: string) => void;
}) {
  const { tariff } = useTariff();
  const common = fareScope.brand === "common";
  const brandId = common ? "" : fareScope.brand;
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [added, setAdded] = useState<NewRow[]>([]);
  const [pick, setPick] = useState(emptyChoice);
  // The whole state / district, one village, one pincode, or one row per pincode of a zone.
  const pins = usePlaceScope(pick);
  const [services, setServices] = useState<string[]>([fareScope.service]);
  const [pickPkgs, setPickPkgs] = useState<string[]>([]);
  const [cust, setCust] = useState("");
  const [part, setPart] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  // Places with more than one change are folded into one line; these are the ones opened.
  const [openPlaces, setOpenPlaces] = useState<Set<string>>(new Set());
  useEffect(() => { setOpenPlaces(new Set()); setEdits({}); setRemoved(new Set()); setAdded([]); setMessage(null); setServices([fareScope.service]); }, [fareScope.brand]); // eslint-disable-line react-hooks/exhaustive-deps

  // The time-based packages a Round Trip price change can name: the 5-hour, the 8-hour, any extra hour slabs, Full Day, Morning, Next-Day.
  const packageChoices = useMemo(() => {
    const tb = tariff?.roundTrip?.timeBased;
    const five = tb?.fiveHours ?? 5, eight = tb?.eightHours ?? 8;
    const slabs = [
      { id: "same:five", hours: five, label: tb?.names?.five || `${five}-hour package` },
      { id: "same:eight", hours: eight, label: tb?.names?.eight || `${eight}-hour package` },
      ...(tb?.extraSlabs ?? []).map((x) => ({ id: `same:h${x.hours}`, hours: x.hours, label: x.name || `${x.hours}-hour package` })),
    ].sort((a, b) => a.hours - b.hours);
    return [...slabs.map(({ id, label }) => ({ id, label })), { id: "same:full", label: tb?.names?.full || "Full-Day Return" }, { id: "morning", label: tb?.names?.morning || "Morning Return" }, { id: "next", label: tb?.names?.next ? `${tb.names.next} / multi-day` : "Next-Day / multi-day" }];
  }, [tariff]);
  const pkgName = (id: string) => packageChoices.find((p) => p.id === id)?.label ?? id;

  const own = (r: ServiceRule) => (r.brand ?? "") === brandId;
  const live = useMemo(() => rules.filter((r) => standing(r) && (!r.brand || r.brand === brandId)), [rules, brandId]);
  const place = (r: ServiceRule): Place => ({ state: r.scope.state, city: r.scope.city, area: r.scope.area });
  const areaText = useAreaNames([...rules.map((r) => r.scope.state), pick.state]);
  const where = (p: Place) => (p.area ? `${areaText(p.state, p.city, p.area)}, ${p.city}` : p.city ? p.city : p.state ? stateName(p.state) : "All locations");
  const serviceText = (s: string) => (s === ALL ? "All services" : serviceLabel(s));
  const rows = useMemo(() => [...live].sort((a, b) => (a.scope.state || "").localeCompare(b.scope.state || "") || (a.scope.city || "").localeCompare(b.scope.city || "") || (a.scope.area || "").localeCompare(b.scope.area || "") || (a.fareService ?? "").localeCompare(b.fareService ?? "")), [live]);

  const setEdit = (id: string, patch: Edit) => { setMessage(null); setEdits((e) => ({ ...e, [id]: { ...e[id], ...patch } })); };
  const togglePkg = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  // ── What will be saved ──
  type Op = { kind: "create"; row: NewRow; service: string } | { kind: "update"; rule: ServiceRule; patch?: Partial<ServiceRule>; status?: "Enabled" | "Disabled" } | { kind: "remove"; rule: ServiceRule };
  const isOn = (r: ServiceRule) => edits[r.id]?.on ?? r.status === "Enabled";
  // Switched-off changes of this brand: a new one for the same place, service and packages would only duplicate them.
  const offKeys = new Set<string>();
  const ops: Op[] = [];
  const problems: string[] = [];
  const seen = new Map<string, string>();
  const note = (k: string, text: string) => { if (seen.has(k)) problems.push(`${text}: there is already a price change for this place, service and packages. Edit that one instead.`); else seen.set(k, text); };
  for (const r of rows.filter(own)) {
    if (removed.has(r.id)) { ops.push({ kind: "remove", rule: r }); continue; }
    const name = `${where(place(r))} · ${serviceText(r.fareService ?? ALL)}`;
    const e = edits[r.id] ?? {};
    const c = e.cust ?? signed(r.customer), p = e.part ?? signed(r.partner);
    const pk = e.packages ?? r.packages ?? [];
    const key = `${keyOf(place(r))}|${r.fareService ?? ""}|${pkgKey(pk)}`;
    const on = isOn(r);
    if (on) note(key, name); else offKeys.add(key);
    const status = on === (r.status === "Enabled") ? undefined : on ? "Enabled" as const : "Disabled" as const;
    if (e.cust === undefined && e.part === undefined && e.packages === undefined) { if (status) ops.push({ kind: "update", rule: r, status }); continue; }
    if (badPct(c) || badPct(p)) { problems.push(`${name}: a price change must be between −99% and +99%.`); continue; }
    const customer = adjOf(c), partner = adjOf(p);
    if (customer.mode === "Normal" && partner.mode === "Normal") { problems.push(`${name}: enter a change for the customer fare or the partner pay, or remove the row.`); continue; }
    ops.push({ kind: "update", rule: r, patch: { customer, partner, packages: pk.length ? pk : undefined }, status });
  }
  for (const n of added) {
    const name = `${where(n.place)} · ${serviceText(n.service)}`;
    const key = `${keyOf(n.place)}|${n.service}|${pkgKey(n.service === "Round Trip" ? n.packages : [])}`;
    note(key, name);
    if (offKeys.has(key)) problems.push(`${name}: this price change is already saved but switched off. Switch it on instead.`);
    ops.push({ kind: "create", row: n, service: n.service });
  }
  const pending = ops.length > 0;

  // ── Add form ──
  const serviceChoices = common ? [ALL, ...SERVICES] : SERVICES;
  const addProblem = !pins.canAdd ? "This zone has no pincode. Choose another zone, or All zones." : !services.length ? "Choose at least one service." : badPct(cust) || badPct(part) ? "A price change must be between −99% and +99%." : adjOf(cust).mode === "Normal" && adjOf(part).mode === "Normal" ? "Enter a change for the customer fare or the partner pay." : "";
  const addRow = () => {
    if (addProblem) return setMessage({ ok: false, text: addProblem });
    setMessage(null);
    for (const area of pins.targets) {
      const p = { state: pick.state, city: pick.city, area };
      for (const s of services) setAdded((list) => [...list, { key: `n${seq++}`, place: p, service: s, packages: s === "Round Trip" ? pickPkgs : [], cust, part }]);
    }
    setCust(""); setPart(""); setPickPkgs([]);
  };

  const save = async () => {
    if (!canEdit || busy || !pending || problems.length) return;
    if (reason.trim().length < 5) return setMessage({ ok: false, text: "Add a short reason (at least 5 characters)." });
    setBusy(true);
    setMessage(null);
    let done = 0;
    const why = reason.trim();
    try {
      // Switching on goes last, so a change being switched off in the same save no longer clashes with it.
      const turnsOn = (op: Op) => Number(op.kind === "create" || (op.kind === "update" && op.status === "Enabled"));
      for (const op of [...ops].sort((a, b) => turnsOn(a) - turnsOn(b))) {
        if (op.kind === "remove") await setRuleStatus(op.rule, "Removed", why);
        else if (op.kind === "update") {
          let rule = op.rule;
          if (op.patch) {
            const saved = await saveRule({ ...op.rule, ...op.patch, packages: op.patch.packages, reason: why }, op.rule.id, op.rule);
            rule = { ...op.rule, ...op.patch, version: saved.version };
          }
          if (op.status) await setRuleStatus(rule, op.status, why);
        } else {
          const n = op.row;
          await saveRule({
            brand: brandId, fareService: op.service, kind: "pricing", name: `${where(n.place)} · ${serviceText(op.service)} price change`, status: "Enabled", priority: 1,
            scope: { ...n.place, side: "Pickup or drop" }, service: op.service, schedule: { mode: "Always" },
            customer: adjOf(n.cust), partner: adjOf(n.part), ...(op.service === "Round Trip" && n.packages.length ? { packages: n.packages } : {}), reason: why,
          });
        }
        done++;
      }
      setEdits({}); setRemoved(new Set()); setAdded([]); setReason("");
      onToast(`Price changes saved for ${common ? "All brands" : BRAND_LABELS[fareScope.brand as keyof typeof BRAND_LABELS]}. New quotes and bookings use them now.`);
    } catch (err) {
      setMessage({ ok: false, text: `${done ? `${done} of ${ops.length} changes were saved. ` : ""}${err instanceof Error ? err.message : "Not saved. Please try again."}` });
    } finally {
      setBusy(false);
    }
  };

  const PackagePicker = ({ value, onChange, disabled }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) => (
    <details className="relative">
      <summary className={`ds-select cursor-pointer text-[12px] ${disabled ? "opacity-50 pointer-events-none" : ""}`} aria-label="Packages this price change covers">
        {value.length ? `${value.length} package${value.length === 1 ? "" : "s"}` : "All packages"}
      </summary>
      <div className="absolute z-20 mt-1 w-56 rounded-xl border border-line bg-white p-2 shadow-lg">
        <button type="button" className="mb-1 w-full rounded-lg px-2 py-1 text-left text-[12px] font-semibold text-brand hover:bg-gray-50" onClick={() => onChange([])}>All packages</button>
        {packageChoices.map((p) => (
          <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-[12px] hover:bg-gray-50">
            <input type="checkbox" checked={value.includes(p.id)} onChange={() => onChange(togglePkg(value, p.id))} /> {p.label}
          </label>
        ))}
      </div>
    </details>
  );

  const places = [...rows.reduce((map, r) => map.set(keyOf(place(r)), [...(map.get(keyOf(place(r))) ?? []), r]), new Map<string, ServiceRule[]>())];
  const ruleRow = (r: ServiceRule, child = false) => {
    const mine = own(r), gone = removed.has(r.id), e = edits[r.id] ?? {};
    const service = r.fareService ?? ALL;
    const pk = e.packages ?? r.packages ?? [];
    return (
      <tr key={r.id} className={`border-t border-line ${child ? "pc-child" : ""} ${isOn(r) ? "" : "pc-off"} ${gone ? "opacity-40 line-through" : ""}`}>
        <td className="py-2 pr-3 font-semibold">{child ? null : where(place(r))}{!mine && <span className="ml-2 rounded-full border border-line px-1.5 text-[10px] font-bold text-muted">shared</span>}</td>
        <td className="pr-3">{serviceText(service)}</td>
        <td className="pr-3">
          {service === "Round Trip" ? (mine && canEdit ? <PackagePicker value={pk} onChange={(v) => setEdit(r.id, { packages: v })} disabled={gone} /> : <span className="text-[12px]">{pk.length ? pk.map(pkgName).join(", ") : "All packages"}</span>) : <span className="text-muted">—</span>}
        </td>
        {(["cust", "part"] as const).map((f) => {
          const v = e[f] ?? signed(f === "cust" ? r.customer : r.partner);
          return (
            <td key={f} className="pr-3 text-right">
              {mine && canEdit
                ? <input className={`ds-input w-20 text-right ${badPct(v) ? "ds-input--bad" : ""}`} inputMode="decimal" value={v} disabled={gone} onChange={(ev) => setEdit(r.id, { [f]: ev.target.value })} aria-label={f === "cust" ? "Customer fare change" : "Partner pay change"} />
                : <span>{shown(f === "cust" ? r.customer : r.partner)}</span>}
            </td>
          );
        })}
        <td className="pr-3">
          {mine && canEdit
            ? <PowerSwitch checked={isOn(r)} disabled={gone} onChange={(on) => setEdit(r.id, { on })} label={`${where(place(r))} ${serviceText(service)} price change on or off`} />
            : <span>{isOn(r) ? "On" : "Off"}</span>}
        </td>
        <td className="text-right">
          {mine && canEdit ? <button type="button" className="fm-linkbtn" onClick={() => setRemoved((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })}>{gone ? "Undo" : "Remove"}</button> : null}
        </td>
      </tr>
    );
  };

  /** One switch for every change of a place: all on → off, otherwise → on. */
  const placeSwitch = (list: ServiceRule[], name: string) => {
    const mine = canEdit ? list.filter((r) => own(r) && !removed.has(r.id)) : [];
    const seenList = mine.length ? mine : list;
    const all = seenList.every(isOn), some = seenList.some(isOn);
    if (!mine.length) return <span>{all ? "On" : some ? "Some" : "Off"}</span>;
    return <PowerSwitch checked={all} mixed={some && !all} label={`All price changes of ${name} on or off`}
      onChange={() => { setMessage(null); setEdits((e) => ({ ...e, ...Object.fromEntries(mine.map((r) => [r.id, { ...e[r.id], on: !all }])) })); }} />;
  };

  const total = rows.length;
  return (
    <SettingCard id="rules-prices" label="Price changes" title={<>Price changes by service<InfoTip title="Price changes by service" what="Raise or lower the customer fare or the partner pay for a place, for the services you choose." how="A Round Trip change can cover all packages or only some (for example just the short hour slabs). A rule for one service beats an all-services rule; a rule for named packages beats an all-packages rule." /></>}
      footer={canEdit
        ? <SaveBar reason={reason} onReason={setReason} onSave={save} busy={busy} disabled={!pending || problems.length > 0 || !loaded || !!loadError} message={message}
            note={pending ? `${ops.length} change${ops.length === 1 ? "" : "s"} not saved yet.` : "Type 10 for +10%, -5 for −5%. Shared rows come from All brands and are changed there."} />
        : null}>
      {canEdit && (
        <CardBody className="pc-add">
          <PlacePicker value={pick} onChange={setPick} scope={pins} stateOptions={stateOptions} citiesOf={citiesOf} />
          <div className="fm-place-picker mt-3">
            <label className="fm-mini"><span>Customer fare %</span><input className="ds-input text-right" inputMode="decimal" value={cust} placeholder="0" onChange={(e) => setCust(e.target.value)} aria-label="Customer fare change" /></label>
            <label className="fm-mini"><span>Partner pay %</span><input className="ds-input text-right" inputMode="decimal" value={part} placeholder="0" onChange={(e) => setPart(e.target.value)} aria-label="Partner pay change" /></label>
          </div>
          <fieldset className="mt-3">
            <legend className="text-[11px] font-bold uppercase text-muted">Applies to which service</legend>
            <div className="pc-services mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {serviceChoices.map((s) => (
                <label key={s || "all"} className="flex cursor-pointer items-center gap-1.5 text-[13px]">
                  <input type="checkbox" checked={services.includes(s)} onChange={() => setServices((list) => (s === ALL ? (list.includes(ALL) ? [] : [ALL]) : togglePkg(list.filter((x) => x !== ALL), s)))} />
                  {serviceText(s)}
                </label>
              ))}
            </div>
          </fieldset>
          {services.includes("Round Trip") && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase text-muted">Round Trip packages</span>
              <PackagePicker value={pickPkgs} onChange={setPickPkgs} />
              {pickPkgs.length ? <span className="text-[12px] text-muted">{pickPkgs.map(pkgName).join(", ")}</span> : null}
            </div>
          )}
          <div className="mt-3"><Button icon="plus" onClick={addRow}>{pins.targets.length > 1 ? `Add ${pins.targets.length} price changes per service` : "Add price change"}</Button></div>
        </CardBody>
      )}

      {loadError ? <CardBody><p className="ds-error" role="alert">Saved rules could not be loaded: {loadError}. Reload to try again.</p></CardBody>
        : !loaded ? <CardBody><p className="fm-sub" role="status">Loading saved rules…</p></CardBody>
        : (
          <CardBody>
            {/* No column headings over an empty list. */}
            {!total && !added.length ? <p className="pc-empty">No price changes yet. Add one above.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-[13px]">
                <thead>
                  <tr className="text-left text-[11px] font-bold uppercase text-muted">
                    <th className="py-2 pr-3">Place</th><th className="pr-3">Service</th><th className="pr-3">Packages</th>
                    <th className="pr-3 text-right">Customer fare %</th><th className="pr-3 text-right">Partner pay %</th><th className="pr-3">On / off</th><th />
                  </tr>
                </thead>
                <tbody>
                  {places.map(([key, list]) => {
                    if (list.length === 1) return ruleRow(list[0]);
                    const open = openPlaces.has(key);
                    const unsaved = list.some((r) => own(r) && (removed.has(r.id) || edits[r.id]));
                    // One figure when every service of the place has the same one.
                    const summary = (f: "cust" | "part") => {
                      const values = new Set(list.map((r) => edits[r.id]?.[f] ?? signed(f === "cust" ? r.customer : r.partner)));
                      const [only] = values;
                      return values.size === 1 && !badPct(only) ? shown(adjOf(only)) : "Different";
                    };
                    return (
                      <Fragment key={key}>
                        <tr className={`pc-group border-t border-line ${open ? "is-open" : ""}`} onClick={() => setOpenPlaces((all) => { const n = new Set(all); if (n.has(key)) n.delete(key); else n.add(key); return n; })}>
                          <td className="py-2 pr-3 font-semibold"><button type="button" className="pc-toggle" aria-expanded={open}><Icon name={open ? "chevron-down" : "chevron-right"} size={14} />{where(place(list[0]))}</button></td>
                          <td className="pr-3"><span className="pc-count">{list.length} price changes</span>{unsaved && <span className="pc-unsaved">not saved</span>}</td>
                          <td className="pr-3" />
                          <td className="pr-3 text-right">{summary("cust")}</td>
                          <td className="pr-3 text-right">{summary("part")}</td>
                          <td className="pr-3" onClick={(e) => e.stopPropagation()}>{placeSwitch(list, where(place(list[0])))}</td>
                          <td className="text-right"><span className="fm-linkbtn">{open ? "Close" : "Open"}</span></td>
                        </tr>
                        {open && list.map((r) => ruleRow(r, true))}
                      </Fragment>
                    );
                  })}
                  {added.map((n) => (
                    <tr key={n.key} className="border-t border-line bg-amber-50/50">
                      <td className="py-2 pr-3 font-semibold">{where(n.place)} <span className="ml-1 rounded-full border border-amber-300 px-1.5 text-[10px] font-bold text-amber-800">new</span></td>
                      <td className="pr-3">{serviceText(n.service)}</td>
                      <td className="pr-3 text-[12px]">{n.service === "Round Trip" ? (n.packages.length ? n.packages.map(pkgName).join(", ") : "All packages") : <span className="text-muted">—</span>}</td>
                      <td className="pr-3 text-right">{shown(adjOf(n.cust))}</td>
                      <td className="pr-3 text-right">{shown(adjOf(n.part))}</td>
                      <td className="pr-3"><PowerSwitch checked disabled onChange={() => {}} label="New price changes start switched on" /></td>
                      <td className="text-right"><button type="button" className="fm-linkbtn" onClick={() => setAdded((l) => l.filter((x) => x.key !== n.key))}>Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </CardBody>
        )}
      <Problems items={problems} />
    </SettingCard>
  );
}
