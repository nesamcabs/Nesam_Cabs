import { categoryTitle } from "../domain/categoryLabel";
import { Fragment, useEffect, useMemo, useState } from "react";
import type { FareRule, MasterLocation, VehicleCategory } from "../types";
import { subscribeFareRules, subscribeLocations, subscribeVehicleCategories } from "../services/adminFirestoreService";
import { saveFixedRouteFare } from "../services/bookingOpsService";
import { saveLocation, deriveLocationCode, type LocationForm } from "../services/locationService";
import { localOnlyClassOf } from "../domain/localPricing";
import { auth } from "../services/firebase";
import { CITIES_BY_STATE } from "../domain/placeDirectory";
import { GST_STATES } from "../domain/gstStates";
import { ActionError } from "../services/callables";
import { BRAND_LABELS, inr, type FareWorkspaceScope } from "../services/tariffService";
import { useCan, useCanDo } from "./AccessContext";
import { Button, Icon } from "./ui";
import { CardBody, OnSwitch, Problems, RateTable, SaveBar, SettingCard, type RateColumn, type RateGroup } from "./RateTable";
import { DateField } from "./DateTimePicker";
import InfoTip from "./ui/InfoTip";
import PowerSwitch from "./PowerSwitch";
import "./routeFare.css";
import { displayName } from "../utils/displayFormat";

// Fixed route fares, on one page like Booking rules: add a route at the top (pick the two places, type the fare for each cab, Save),
// and the saved routes in a table underneath: switch a fare on or off, change it in the form, copy it as the start of a new one, or delete it —
// one at a time or many at once (tick the rows). Nothing opens a drawer.
// Records are the saved FIXED_ROUTE fare rules; every change goes through the audited, versioned server function.

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));
const text = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? String(n) : "");

/** A route fare the booking server may price with: saved by this tool, so it carries the partner payout, GST and peak choices. */
const complete = (r: FareRule) => r.managed === true && (r.partnerPayout ?? 0) > 0 && !!r.gstMode && !!r.peakAdjustment && typeof r.reverseDirection === "boolean";

type Fares = Record<string, { fare: string; payout: string }>;
const blank = { origin: "", dest: "", direction: "one", gst: "included", peak: "exclude", enabled: true, priority: "1", from: "", until: "" };
type Form = typeof blank;

export default function FixedRouteFares({ onToast, scope = { brand: "common", service: "One Way" } }: { onToast: (t: string) => void; scope?: FareWorkspaceScope }) {
  const pricingAccess = useCan("pricing");
  const settingsEdit = useCanDo("Settings", "edit");
  const canEdit = pricingAccess && settingsEdit;
  const brand = scope.brand === "common" ? "" : scope.brand;
  const scopeLabel = (scope.brand === "common" ? "Common — all brands" : BRAND_LABELS[scope.brand]) + " → " + scope.service;
  const owns = (r: FareRule) => (r.brand ?? "") === brand && (!r.fareService || r.fareService === scope.service);

  const [rules, setRules] = useState<FareRule[] | null>(null);
  const [locations, setLocations] = useState<MasterLocation[]>([]);
  const [categories, setCategories] = useState<VehicleCategory[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRules(null);
    setError(null);
    const fail = (m: string) => setError(m);
    const u = [subscribeFareRules((r) => { setRules(r); setError(null); }, fail), subscribeLocations(setLocations, fail), subscribeVehicleCategories(setCategories, fail)];
    return () => u.forEach((x) => x());
  }, []);

  const routes = useMemo(() => (rules ?? []).filter((r) => r.pricingType === "FIXED_ROUTE" && (!r.brand || r.brand === brand) && (!r.fareService || r.fareService === scope.service)), [rules, brand, scope.service]);
  const place = (id?: string, saved?: string) => locations.find((l) => l.id === id)?.name || saved || "Unknown location";
  const categoryName = (r: FareRule) => categories.find((c) => c.id === r.vehicleCategoryId)?.name || r.vehicleCategoryName || "Unknown cab";

  // ── The add / edit form ───────────────────────────────────────────────────────────────────────────────────────
  const [f, setF] = useState<Form>(blank);
  const [fares, setFares] = useState<Fares>({});
  const [editing, setEditing] = useState<FareRule | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (p: Partial<Form>) => { setMessage(null); setF((x) => ({ ...x, ...p })); };
  const setFare = (id: string, p: Partial<Fares[string]>) => { setMessage(null); setFares((all) => ({ ...all, [id]: { ...(all[id] ?? { fare: "", payout: "" }), ...p } })); };

  const columns: RateColumn[] = useMemo(() => categories
    // A route fare is a One Way between two places, so Auto and Bike (local vehicles) get no column; a saved one can still be edited.
    .filter((c) => (editing ? c.id === editing.vehicleCategoryId : c.status === "Active" && !localOnlyClassOf(c.name)))
    .sort((a, b) => (a.displayOrder || 99) - (b.displayOrder || 99))
    .map((c) => ({ key: c.id, name: c.name })), [categories, editing]);

  // Built-in cities that are not in Locations yet: choosing one adds it to Locations as an active City, then selects it.
  const builtIn = useMemo(() => {
    const have = new Set(locations.filter((l) => l.type === "City").map((l) => (l.name || l.city).trim().toLowerCase()));
    const out: { key: string; name: string; state: string }[] = [];
    for (const [code, names] of Object.entries(CITIES_BY_STATE)) {
      const state = GST_STATES.find(([c]) => c === code)?.[1] ?? code;
      for (const name of names) if (!have.has(name.toLowerCase())) out.push({ key: `new:${name}`, name, state });
    }
    return out;
  }, [locations]);
  const [adding, setAdding] = useState(false);
  const pickPlace = async (side: "origin" | "dest", value: string) => {
    if (!value.startsWith("new:")) return set({ [side]: value } as Partial<Form>);
    const entry = builtIn.find((b) => b.key === value);
    if (!entry || adding) return;
    setAdding(true);
    const form: LocationForm = {
      name: entry.name, code: deriveLocationCode(entry.name), type: "City", state: entry.state, district: "", city: entry.name, area: "", pincode: "", address: "",
      parentLocationId: "", lat: "", lng: "", placeId: "", pickupEnabled: true, dropEnabled: true, onlineBookingEnabled: true, adminBookingEnabled: true,
      serviceIds: [], status: "Active", displayOrder: locations.length + 1,
    };
    try {
      const saved = await saveLocation(form, null, locations, auth.currentUser?.uid || "");
      set({ [side]: saved.id } as Partial<Form>);
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "The city could not be added to Locations." });
    } finally {
      setAdding(false);
    }
  };
  const pickLocations = locations.filter((l) => l.status === "Active" || l.id === f.origin || l.id === f.dest);
  const placeOptions = (
    <>
      {pickLocations.length > 0 && <optgroup label="In locations">{pickLocations.map((l) => <option key={l.id} value={l.id}>{displayName(l.name)}{l.city && l.city !== l.name ? ` (${displayName(l.city)})` : ""}</option>)}</optgroup>}
      {canEdit && builtIn.length > 0 && <optgroup label="Add city from the built-in list">{builtIn.map((b) => <option key={b.key} value={b.key}>{displayName(b.name)} · {b.state}</option>)}</optgroup>}
    </>
  );

  const used = columns.filter((c) => (fares[c.key]?.fare ?? "").trim() !== "" || (fares[c.key]?.payout ?? "").trim() !== "");
  const touched = !!(f.origin || f.dest || used.length);
  const problems: string[] = [];
  if (touched) {
    if (!f.origin || !f.dest) problems.push("Choose both the pickup and the drop place.");
    else if (f.origin === f.dest) problems.push("Pickup and drop must be different places.");
    if (!used.length) problems.push("Type the customer fare and partner payout for at least one cab.");
    for (const c of used) {
      const v = fares[c.key];
      if (!(num(v.fare) > 0)) problems.push(`${c.name}: enter the customer fare (more than zero).`);
      if (!(num(v.payout) > 0)) problems.push(`${c.name}: enter the partner payout (more than zero).`);
    }
    const p = num(f.priority);
    if (!Number.isInteger(p) || p < 1 || p > 99) problems.push("Priority must be a whole number from 1 (highest) to 99.");
    if (f.from && f.until && f.until < f.from) problems.push("The end date is before the start date.");
  }

  const startEdit = (r: FareRule) => {
    setEditing(r);
    setF({
      origin: r.originLocationId ?? "", dest: r.destinationLocationId ?? "", direction: r.reverseDirection === true ? "both" : "one", gst: r.gstMode ?? "included",
      peak: r.peakAdjustment ?? "exclude", enabled: r.status === "Active", priority: String(r.priority ?? 1), from: r.effectiveFrom ?? "", until: r.effectiveUntil ?? "",
    });
    setFares({ [r.vehicleCategoryId ?? ""]: { fare: text(r.baseFare), payout: text(r.partnerPayout) } });
    setReason("");
    setMessage(null);
    window.setTimeout(() => document.getElementById("route-add")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  };
  // Copy: the same values as the start of a NEW route fare (pick the places, adjust the fares, save). Pickup and drop come over swapped.
  const startCopy = (r: FareRule) => {
    startEdit(r);
    setEditing(null);
    setF((x) => ({ ...x, origin: r.destinationLocationId ?? "", dest: r.originLocationId ?? "" }));
    setMessage({ ok: true, text: "Copied as a new route fare with pickup and drop swapped. Choose the places, check the fares and save." });
  };
  const reset = () => { setEditing(null); setF(blank); setFares({}); setReason(""); setMessage(null); };

  const save = async () => {
    if (!canEdit || busy || !touched || problems.length) return;
    if (reason.trim().length < 5) return setMessage({ ok: false, text: "Add a short reason (at least 5 characters)." });
    setBusy(true);
    setMessage(null);
    let done = 0;
    try {
      for (const c of used) {
        await saveFixedRouteFare({
          ...(editing ? { ruleId: editing.id, expectedVersion: editing.version ?? 0 } : {}), reason: reason.trim(),
          data: {
            brand, fareService: scope.service, originLocationId: f.origin, destinationLocationId: f.dest, vehicleCategoryId: c.key, serviceId: editing?.serviceId ?? "",
            customerFare: num(fares[c.key].fare), partnerPayout: num(fares[c.key].payout), gstMode: f.gst as "included" | "excluded", peakAdjustment: f.peak as "apply" | "exclude",
            reverseDirection: f.direction === "both", status: f.enabled ? "Active" : "Inactive", priority: num(f.priority), effectiveFrom: f.from, effectiveUntil: f.until,
          },
        });
        done++;
      }
      onToast(`${done} route fare${done === 1 ? "" : "s"} ${editing ? "updated" : "saved"}. New quotes use ${done === 1 ? "it" : "them"} now.`);
      reset();
    } catch (err) {
      const t = err instanceof ActionError || err instanceof Error ? err.message : "The route fare was not saved.";
      setMessage({ ok: false, text: done ? `${done} of ${used.length} saved. ${t}` : t });
    } finally {
      setBusy(false);
    }
  };

  const groups: RateGroup[] = [{ title: "", rows: [
    { key: "fare", label: "Customer fare", unit: "₹", cell: (k) => ({ value: fares[k]?.fare ?? "", onChange: (v) => setFare(k, { fare: v }), own: !!fares[k]?.fare, step: "0.01" }) },
    { key: "payout", label: "Partner payout", unit: "₹", cell: (k) => ({ value: fares[k]?.payout ?? "", onChange: (v) => setFare(k, { payout: v }), own: !!fares[k]?.payout, step: "0.01" }) },
  ] }];

  // ── Saved route fares ─────────────────────────────────────────────────────────────────────────────────────────
  const cabOrder = (r: FareRule) => categories.find((c) => c.id === r.vehicleCategoryId)?.displayOrder || 99;
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"All" | "Active" | "Inactive">("All");
  const [cab, setCab] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return routes
      .filter((r) => status === "All" || r.status === status)
      .filter((r) => !cab || r.vehicleCategoryId === cab)
      .filter((r) => !t || [place(r.originLocationId, r.originLocationName), place(r.destinationLocationId, r.destinationLocationName), categoryName(r), r.name].some((v) => (v || "").toLowerCase().includes(t)))
      .sort((a, b) => place(a.originLocationId, a.originLocationName).localeCompare(place(b.originLocationId, b.originLocationName)) || place(a.destinationLocationId, a.destinationLocationName).localeCompare(place(b.destinationLocationId, b.destinationLocationName)) || (a.priority ?? 99) - (b.priority ?? 99) || cabOrder(a) - cabOrder(b));
  }, [routes, q, status, cab, locations, categories]); // eslint-disable-line react-hooks/exhaustive-deps
  // One heading per route (and direction), so the route is not repeated on every cab's row.
  const byRoute = useMemo(() => {
    const map = new Map<string, FareRule[]>();
    for (const r of shown) {
      const key = [r.originLocationId, r.destinationLocationId, String(r.reverseDirection)].join("|");
      map.set(key, [...(map.get(key) ?? []), r]);
    }
    return [...map.entries()];
  }, [shown]);

  // Each route is one line; these are the ones opened. A search or filter shows every match.
  const [openRoutes, setOpenRoutes] = useState<Record<string, boolean>>({});
  const filtering = !!q.trim() || !!cab || status !== "All";
  const [onOff, setOnOff] = useState<Record<string, boolean>>({});
  const [listReason, setListReason] = useState("");
  const [listBusy, setListBusy] = useState(false);
  const [listMessage, setListMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const changed = routes.filter((r) => owns(r) && onOff[r.id] !== undefined && onOff[r.id] !== (r.status === "Active"));
  const saveList = async () => {
    if (!canEdit || listBusy || !changed.length) return;
    if (listReason.trim().length < 5) return setListMessage({ ok: false, text: "Add a short reason (at least 5 characters)." });
    setListBusy(true);
    setListMessage(null);
    let done = 0;
    try {
      for (const r of changed) {
        await saveFixedRouteFare({ action: "status", ruleId: r.id, expectedVersion: r.version ?? 0, status: onOff[r.id] ? "Active" : "Inactive", reason: listReason.trim() });
        done++;
      }
      setOnOff({});
      setListReason("");
      onToast(`${done} route fare${done === 1 ? "" : "s"} updated.`);
    } catch (err) {
      const t = err instanceof Error ? err.message : "Not saved. Please try again.";
      setListMessage({ ok: false, text: done ? `${done} of ${changed.length} changes were saved. ${t}` : t });
    } finally {
      setListBusy(false);
    }
  };

  // ── Many at once: tick rows, then turn them on, off or delete them ──────────────────────────────────────────────
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const pickable = shown.filter(owns);
  const chosen = pickable.filter((r) => picked[r.id]);
  const allPicked = pickable.length > 0 && chosen.length === pickable.length;
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkMessage, setBulkMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const nameOf = (r: FareRule) => `${place(r.originLocationId, r.originLocationName)} → ${place(r.destinationLocationId, r.destinationLocationName)} · ${categoryName(r)}`;
  const bulk = async (kind: "on" | "off" | "delete") => {
    const rows = chosen;
    if (!canEdit || bulkBusy || !rows.length) return;
    if (bulkReason.trim().length < 5) return setBulkMessage({ ok: false, text: "Add a short reason (at least 5 characters)." });
    if (kind === "delete" && !window.confirm(rows.length === 1
      ? `Delete this route fare for good?\n\n${nameOf(rows[0])}\n\nBookings already made keep the price they were quoted. New quotes on this route go back to normal pricing.`
      : `Delete ${rows.length} route fares for good? Bookings already made keep the price they were quoted. New quotes on these routes go back to normal pricing.`)) return;
    setBulkBusy(true);
    setBulkMessage(null);
    let done = 0;
    const left: Record<string, boolean> = {};
    let failure = "";
    for (const r of rows) {
      try {
        await saveFixedRouteFare({ action: kind === "delete" ? "delete" : "status", ruleId: r.id, expectedVersion: r.version ?? 0, ...(kind === "delete" ? {} : { status: kind === "on" ? "Active" : "Inactive" }), reason: bulkReason.trim() });
        done++;
      } catch (err) {
        failure ||= `${nameOf(r)}: ${err instanceof Error ? err.message : "not saved."}`;
        left[r.id] = true;
      }
    }
    setBulkBusy(false);
    setPicked(left);
    if (kind === "delete" && editing && rows.some((r) => r.id === editing.id) && !left[editing.id]) reset();
    const verb = kind === "delete" ? "deleted" : kind === "on" ? "turned on" : "turned off";
    if (!failure) setBulkReason("");
    setBulkMessage(failure ? { ok: false, text: `${done} of ${rows.length} ${verb}. ${failure}` } : null);
    if (done) onToast(`${done} route fare${done === 1 ? "" : "s"} ${verb}.`);
  };

  const loading = rules === null && !error;
  return (
    <div className="space-y-4">
      {canEdit && (
        <SettingCard id="route-add" label="Add a route fare" className="rf-add"
          title={<>
            <span className="rf-badge" aria-hidden="true"><Icon name="route" size={17} /></span>
            <span className="rf-name">{editing ? `Change route fare · ${place(editing.originLocationId, editing.originLocationName)} → ${place(editing.destinationLocationId, editing.destinationLocationName)}` : "Add a route fare"}</span>
            <span className="rf-scope">{scopeLabel}</span>
            <InfoTip title="Route fare" what="An agreed fare for one route. Routes without one keep the normal pricing." how="Used for office bookings whose pickup and drop are chosen from Locations." />
          </>}
          aside={<OnSwitch checked={f.enabled} onChange={(on) => set({ enabled: on })} label="On for customers" />}
          footer={<SaveBar reason={reason} onReason={setReason} onSave={save} busy={busy} disabled={!touched || problems.length > 0}
            saveLabel={editing ? "Save changes" : "Save route fare"}
            note={editing ? <>Changing one cab. <button type="button" className="fm-linkbtn" onClick={reset}>Cancel change</button></> : undefined} message={message} />}>
          <CardBody className="rf-top">
            <div className="rf-strip">
              <label className="rf-cell rf-cell--from"><span>Pickup place</span>
                <select className="ds-select" value={f.origin} onChange={(e) => void pickPlace("origin", e.target.value)} disabled={busy || adding}>
                  <option value="">{adding ? "Adding city…" : "Choose pickup"}</option>{placeOptions}
                </select>
              </label>
              <label className="rf-cell rf-cell--to"><span>Drop place</span>
                <select className="ds-select" value={f.dest} onChange={(e) => void pickPlace("dest", e.target.value)} disabled={busy || adding}>
                  <option value="">{adding ? "Adding city…" : "Choose drop"}</option>{placeOptions}
                </select>
              </label>
              <label className="rf-cell rf-cell--rule"><span>Direction</span>
                <select className="ds-select" value={f.direction} onChange={(e) => set({ direction: e.target.value })}>
                  <option value="one">This direction only</option>
                  <option value="both">Both directions (same fare back)</option>
                </select>
              </label>
              <label className="rf-cell"><span>Tax on the fare</span>
                <select className="ds-select" value={f.gst} onChange={(e) => set({ gst: e.target.value })}>
                  <option value="included">Fare includes GST</option>
                  <option value="excluded">GST added on top</option>
                </select>
              </label>
              <label className="rf-cell"><span>Peak adjustments</span>
                <select className="ds-select" value={f.peak} onChange={(e) => set({ peak: e.target.value })}>
                  <option value="exclude">Keep the fare as agreed</option>
                  <option value="apply">Apply the peak adjustment</option>
                </select>
              </label>
            </div>
          </CardBody>
          {columns.length === 0
            ? <CardBody><p className="fm-sub" role="status">{loading ? "Loading cabs…" : "No active vehicle categories yet. Add one under Vehicle categories."}</p></CardBody>
            : <RateTable label="Fare for each cab on this route" columns={columns} groups={groups} disabled={busy} />}
          <CardBody className="rf-more">
            <details className="fm-details">
              <summary>More options (priority and dates)</summary>
              <div className="fm-mini-grid mt-3">
                <label className="fm-mini"><span>Priority (1 = highest)</span><input className="ds-input" type="number" min={1} max={99} step={1} value={f.priority} onChange={(e) => set({ priority: e.target.value })} /></label>
                <label className="fm-mini"><span>Valid from</span><DateField label="Valid from" value={f.from} onChange={(from) => set({ from })} /></label>
                <label className="fm-mini"><span>Valid until</span><DateField label="Valid until" value={f.until} onChange={(until) => set({ until })} /></label>
              </div>
              <div className="inf-line inf-line--note mt-2"><span>How this works</span><InfoTip title="Dates and priority" how={<>Leave the dates empty for a fare that is always on. When two fares cover the same route and cab, the one with the lower priority number is used.</>} /></div>
            </details>
          </CardBody>
          <Problems items={problems} />
        </SettingCard>
      )}

      <SettingCard id="route-saved" label="Saved route fares" className="rf-saved"
        title={<>
          <span className="rf-badge" aria-hidden="true"><Icon name="list-checks" size={17} /></span>
          <span className="rf-name">Saved route fares</span>
          <span className="rf-count">{loading ? "Loading…" : `${shown.length}${shown.length !== routes.length ? ` of ${routes.length}` : ""} fare${routes.length === 1 ? "" : "s"}`}</span>
          <span className="rf-scope">{scopeLabel}</span>
        </>}
        aside={
          <div className="rf-filters">
            <div className="ds-search">
              <Icon name="search" />
              <input type="search" className="ds-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search route or cab" aria-label="Search route or cab" />
            </div>
            <select className="ds-select" value={cab} onChange={(e) => setCab(e.target.value)} aria-label="Cab">
              <option value="">All cabs</option>
              {categories.filter((c) => routes.some((r) => r.vehicleCategoryId === c.id)).map((c) => <option key={c.id} value={c.id}>{categoryTitle(c)}</option>)}
            </select>
            <select className="ds-select" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
              <option value="All">All</option><option value="Active">On</option><option value="Inactive">Off</option>
            </select>
          </div>}
        footer={canEdit && chosen.length > 0
          ? (
            <div className="px-4 py-3 border-t border-line flex flex-wrap items-center gap-2" role="region" aria-label="Selected route fares">
              <strong className="text-[13px]">{chosen.length} selected</strong>
              <input className="ds-input" style={{ width: 260 }} value={bulkReason} onChange={(e) => { setBulkMessage(null); setBulkReason(e.target.value); }} placeholder="Reason (at least 5 characters)" aria-label="Reason for the change" />
              <Button size="sm" onClick={() => void bulk("on")} disabled={bulkBusy}>Turn on</Button>
              <Button size="sm" onClick={() => void bulk("off")} disabled={bulkBusy}>Turn off</Button>
              <Button size="sm" onClick={() => void bulk("delete")} disabled={bulkBusy}><span className="text-bad">Delete…</span></Button>
              <button type="button" className="fm-linkbtn" onClick={() => { setPicked({}); setBulkMessage(null); }}>Clear selection</button>
              {bulkBusy && <span className="text-[12px] text-muted">Working…</span>}
              {bulkMessage && <span className={`text-[12px] font-semibold ${bulkMessage.ok ? "text-ok" : "text-bad"}`} role="alert">{bulkMessage.text}</span>}
            </div>
          )
          : canEdit && changed.length > 0
          ? <SaveBar reason={listReason} onReason={setListReason} onSave={saveList} busy={listBusy} message={listMessage} note={`${changed.length} change${changed.length === 1 ? "" : "s"} not saved yet.`} />
          : null}>
        {error && <CardBody><p className="ds-error" role="alert">Saved route fares could not be loaded: {error}. Reload to try again.</p></CardBody>}
        {!error && (
          <CardBody>
            <div className="overflow-x-auto">
              <table className="rf-table">
                <thead>
                  <tr>
                    <th className="rf-tick">{canEdit && pickable.length > 0 ? <input type="checkbox" checked={allPicked} onChange={(e) => setPicked(e.target.checked ? Object.fromEntries(pickable.map((r) => [r.id, true])) : {})} aria-label="Select all shown route fares" /> : null}</th><th>Cab</th><th className="rf-money">Customer fare</th><th className="rf-money">Partner payout</th><th>Tax / peak</th><th>On</th><th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {byRoute.map(([key, list]) => {
                    const first = list[0];
                    const open = filtering || !!openRoutes[key];
                    const toggle = () => { if (!filtering) setOpenRoutes((o) => ({ ...o, [key]: !o[key] })); };
                    const isOn = (r: FareRule) => onOff[r.id] ?? r.status === "Active";
                    const mineList = list.filter(owns);
                    const onCount = list.filter(isOn).length;
                    const fares = list.map((r) => r.baseFare ?? 0);
                    const low = Math.min(...fares), high = Math.max(...fares);
                    const selected = list.filter((r) => picked[r.id]).length;
                    const unsaved = mineList.some((r) => onOff[r.id] !== undefined && onOff[r.id] !== (r.status === "Active"));
                    const routeName = `${place(first.originLocationId, first.originLocationName)} to ${place(first.destinationLocationId, first.destinationLocationName)}`;
                    return (
                      <Fragment key={key}>
                        <tr className={`rf-route ${open ? "is-open" : ""}`} onClick={toggle}>
                          <th colSpan={5} scope="rowgroup">
                            <span className="rf-route__line">
                              <button type="button" className="rf-route__toggle" aria-expanded={open} aria-label={`${open ? "Close" : "Open"} ${routeName}`}><Icon name={open ? "chevron-down" : "chevron-right"} size={15} /></button>
                              <b>{place(first.originLocationId, first.originLocationName)}</b>
                              <i aria-hidden="true"><Icon name={first.reverseDirection ? "arrow-left-right" : "arrow-right"} size={13} /></i>
                              <b>{place(first.destinationLocationId, first.destinationLocationName)}</b>
                              <small>{first.reverseDirection ? "Both directions" : typeof first.reverseDirection === "boolean" ? "This direction only" : "Direction not set"} · {list.length} cab fare{list.length === 1 ? "" : "s"} · {low === high ? inr(low) : `${inr(low)} – ${inr(high)}`}</small>
                              {selected > 0 && <em>{selected} selected</em>}
                              {unsaved && <em>not saved</em>}
                            </span>
                          </th>
                          <th className="rf-route__on" onClick={(e) => e.stopPropagation()}>
                            {canEdit && mineList.length > 0
                              ? <PowerSwitch checked={mineList.every(isOn)} mixed={mineList.some(isOn) && !mineList.every(isOn)} label={`All cab fares of ${routeName} on or off`}
                                  onChange={() => { const next = !mineList.every(isOn); setListMessage(null); setOnOff((s) => ({ ...s, ...Object.fromEntries(mineList.map((r) => [r.id, next])) })); }} />
                              : <span>{onCount === list.length ? "On" : onCount ? "Some" : "Off"}</span>}
                          </th>
                          <th className="rf-route__open">{filtering ? null : <span>{open ? "Close" : "Open"}</span>}</th>
                        </tr>
                        {open && list.map((r) => {
                          const mine = owns(r);
                          const on = onOff[r.id] ?? r.status === "Active";
                          return (
                            <tr key={r.id} className={`rf-row ${picked[r.id] ? "is-picked" : ""} ${on ? "" : "is-off"}`}>
                              <td className="rf-tick">{mine && canEdit ? <input type="checkbox" checked={!!picked[r.id]} onChange={(e) => { setBulkMessage(null); setPicked((p) => ({ ...p, [r.id]: e.target.checked })); }} aria-label={`Select ${nameOf(r)}`} /> : null}</td>
                              <td className="rf-cab">
                                <strong>{categoryName(r)}</strong>
                                {!mine && <span className="rf-tag">shared</span>}
                                {(r.effectiveFrom || r.effectiveUntil || (r.priority ?? 1) !== 1) && <small>{[r.effectiveFrom || r.effectiveUntil ? `${r.effectiveFrom || "any time"} to ${r.effectiveUntil || "no end"}` : "", (r.priority ?? 1) !== 1 ? `Priority ${r.priority}` : ""].filter(Boolean).join(" · ")}</small>}
                              </td>
                              <td className="rf-money"><strong>{inr(r.baseFare)}</strong></td>
                              <td className="rf-money">{r.partnerPayout ? inr(r.partnerPayout) : <span className="text-muted">Not set</span>}</td>
                              <td className="rf-tax">
                                {r.gstMode ? (r.gstMode === "included" ? "GST included" : "GST added") : <span className="text-muted">GST not set</span>}
                                <small>{r.peakAdjustment ? (r.peakAdjustment === "apply" ? "Peak applies" : "No peak change") : "Peak not set"}</small>
                              </td>
                              <td>
                                {mine && canEdit
                                  ? <PowerSwitch checked={on} onChange={(next) => { setListMessage(null); setOnOff((s) => ({ ...s, [r.id]: next })); }} label={`${place(r.originLocationId, r.originLocationName)} to ${place(r.destinationLocationId, r.destinationLocationName)} ${categoryName(r)} on or off`} />
                                  : <span>{on ? "On" : "Off"}</span>}
                                {r.status === "Active" && !complete(r) && <small>Not used until completed in change</small>}
                              </td>
                              <td className="rf-actions">{mine && canEdit ? (
                                <span>
                                  <button type="button" onClick={() => startEdit(r)}><Icon name="pencil" size={13} />Change</button>
                                  <button type="button" onClick={() => startCopy(r)} title="Use this fare as the start of a new one"><Icon name="copy" size={13} />Copy</button>
                                  <button type="button" className="is-danger" onClick={() => { setBulkMessage(null); setPicked({ [r.id]: true }); window.setTimeout(() => document.querySelector<HTMLInputElement>("[aria-label='Reason for the change']")?.focus(), 0); }} title="Select this fare to delete it"><Icon name="trash-2" size={13} />Delete</button>
                                </span>
                              ) : null}</td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    );
                  })}
                  {loading ? <tr><td colSpan={7} className="rf-empty">Loading saved route fares…</td></tr>
                    : !shown.length ? <tr><td colSpan={7} className="rf-empty">{routes.length ? "No route fares match. Change the search or the filter." : "No route fares yet. Add one above."}</td></tr> : null}
                </tbody>
              </table>
            </div>
          </CardBody>
        )}
      </SettingCard>
    </div>
  );
}
