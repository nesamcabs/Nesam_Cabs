import SearchSelect from "../ui/SearchSelect";
import { BookingLink } from "../peek/BookingLink";
import { categoryTitle } from "../../domain/categoryLabel";
import { byServiceOrder } from '../../domain/serviceNames';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { serviceLabel } from "../../services/tariffService";
import { isCampaignCoupon } from "../../domain/couponWorkspace";
import type { MasterLocation, VehicleCategory } from "../../types";
import { subscribeCoupons, subscribeLocations, subscribeVehicleCategories } from "../../services/adminFirestoreService";
import {
  AUDIENCES, COUPON_SERVICES, checkCoupon, couponState, draftOf, emptyCouponDraft, generateCode, isEnabled, istAt, istInput, saveCoupon,
  setCouponActive, validateDraft, type Coupon, type CouponCheck, type CouponDraft, type CouponState,
} from "../../services/couponService";
import { normalizeCouponCode } from "../../services/couponEngine";
import { bookableCategories, newRequestId, quoteAdminBooking, type FareQuote } from "../../services/adminBookingService";
import { ActionError } from "../../services/callables";
import { useBookings } from "../../hooks/useOfficeData";
import { agreedPayoutOf, fareOf, refDate, refDateTime, refTime, rupee } from "../../domain/officeStage";
import { Modal, Toast, useToast } from "../Feedback";
import { DateField, TimeField } from "../DateTimePicker";
import { Badge, Button, DataTable, EmptyState, Icon, PageHeader } from "../ui";
import { TripFields, emptyTrip, estimateFacts, tripPickupDate, tripToForm, useQuickData, validateTrip, vehiclesForTrip, type QuickTrip } from "../booking/QuickFare";
import { displayName } from "../../utils/displayFormat";
import InfoTip from "../ui/InfoTip";
import "../../styles/couponsLook.css";
import "../../styles/couponForm.css";
import { customerRef } from "../../utils/recordCode";

const FILTERS = ["All", "Active", "Scheduled", "Ended", "Disabled", "Archived"] as const;
/** One window of a coupon: the two dates on one line, their times under them. */
function Period({ label, from, until }: { label: string; from: string; until: string }) {
  const at = (v: string) => (Number.isFinite(istAt(v)) ? new Date(istAt(v)) : null);
  const a = at(from), b = at(until);
  return (
    <div className="cpn-period">
      <em>{label}</em>
      <div><span>{a ? refDate(a) : "—"} – {b ? refDate(b) : "—"}</span><small>{a ? refTime(a) : "—"} – {b ? refTime(b) : "—"}</small></div>
    </div>
  );
}

export default function CouponsPanel({ canEdit, canSeeUsage, includeLegacy = false }: { canEdit: boolean; canSeeUsage: boolean; includeLegacy?: boolean }) {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [categories, setCategories] = useState<VehicleCategory[]>([]);
  const [locations, setLocations] = useState<MasterLocation[]>([]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const [sheet, setSheet] = useState<{ kind: "new" | "history" } | { kind: "edit" | "test" | "state"; c: Coupon } | null>(null);
  const { toast, show } = useToast(6000);
  useEffect(() => {
    const u = [subscribeCoupons((r) => setCoupons(r as Coupon[])), subscribeVehicleCategories(setCategories), subscribeLocations(setLocations)];
    return () => u.forEach((x) => x());
  }, []);
  const cats = useMemo(() => bookableCategories(categories).sort((a, b) => (a.displayOrder ?? 99) - (b.displayOrder ?? 99)), [categories]);
  const cities = useMemo(() => [...new Set(locations.filter((l) => l.status !== "Inactive" && l.city).map((l) => l.city!))].sort(), [locations]);
  const shown = coupons.filter((c) => isCampaignCoupon(c) || includeLegacy).filter((c) => !includeLegacy || !c.adminBookingOnly);
  const inFilter = (c: Coupon, f: (typeof FILTERS)[number]) => (f === "Archived" ? c.status === "Archived" : c.status !== "Archived" && (f === "All" || couponState(c) === f));
  const list = shown
    .filter((c) => inFilter(c, filter) && (!q || `${c.code} ${c.name}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => String(a.code).localeCompare(String(b.code)));
  const catName = (id: string) => displayName(cats.find((c) => c.id === id)?.name ?? id).replace(/\b(suv|muv)\b/gi, (m) => m.toUpperCase());
  const done = (t: string) => { setSheet(null); show(t); };

  return (
    <>
      <Toast toast={toast} />
      <PageHeader title="Offers & Coupons" />
      <section className="cpn-sheet">
      <header className="cpn-head">
        <h2>Coupons<InfoTip title="About coupons" how={<>NESAM-funded discounts · Partner payout stays unchanged · One coupon per booking</>} /></h2>
        <div className="cpn-head__acts">
          {canSeeUsage && <Button icon="history" onClick={() => setSheet({ kind: "history" })}>Usage history</Button>}
          {canEdit && <Button variant="primary" icon="plus" onClick={() => setSheet({ kind: "new" })}>Create coupon</Button>}
        </div>
      </header>
      <div className="cpn-bar">
        <div role="group" aria-label="Coupon status">
          {FILTERS.map((f) => <button key={f} type="button" className="cpn-pill" aria-pressed={filter === f} onClick={() => setFilter(f)}><span>{f}</span><em>{shown.filter((c) => inFilter(c, f)).length}</em></button>)}
        </div>
        <input type="search" className="cpn-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code or offer name" aria-label="Search coupons" />
      </div>
      {list.length > 0 && (
      <DataTable label="Coupons" minWidth={980} hasActions>
          <thead><tr><th>CODE / OFFER</th><th className="ds-num">DISCOUNT / MINIMUM</th><th>ELIGIBILITY</th><th>VALIDITY · IST</th><th>USED / LIMIT</th><th>STATUS</th><th className="ds-actions">ACTIONS</th></tr></thead>
          <tbody>
            {list.map((c) => {
              const d = draftOf(c, cats.map((x) => x.id));
              const state: CouponState = couponState(c);
              const services = !c.serviceNames?.length ? "All services" : [...c.serviceNames].sort(byServiceOrder).map(serviceLabel).join(" · ");
              const area = !c.scope || c.scope === "Any" ? "All configured areas" : `${displayName(c.city)}${c.scope === "Exact route" ? ` → ${displayName(c.dropCity)}` : " pickups"}`;
              return (
                <tr key={c.id}>
                  <td><span className="cpn-code">{c.code}</span><small>{displayName(c.name)}{c.sample ? " · Sample" : ""}</small><small>{c.adminBookingOnly ? "Office bookings only" : "Customer & office bookings"}</small></td>
                  <td className="ds-num"><strong className="cpn-amount">{c.discountType === "PERCENTAGE" ? `${c.discountValue}% · Max ${rupee(c.maximumDiscount || 0)}` : rupee(c.discountValue)}</strong><small>Base fare ≥ {rupee(c.minimumBookingAmount || 0)}</small></td>
                  <td><strong>{d.audience} customers</strong><small>{services} · {area}</small>{!!c.vehicleCategoryIds?.length && <small>{c.vehicleCategoryIds.map(catName).join(" · ")}</small>}</td>
                  <td>
                    <Period label="Booking" from={d.bookFrom} until={d.bookUntil} />
                    {c.audience && <Period label="Pickup" from={d.pickupFrom} until={d.pickupUntil} />}
                  </td>
                  <td><strong>{c.usedCount ?? 0} / {c.totalUsageLimit || "No limit"}</strong><small>{c.perCustomerLimit ? `${c.perCustomerLimit} per customer` : "No per-customer limit"}</small></td>
                  <td>
                    <label className="flex items-center gap-2 text-[12px]">
                      <button type="button" role="switch" aria-checked={isEnabled(c)} aria-label={`${isEnabled(c) ? "Disable" : "Enable"} ${c.code}`} disabled={!canEdit} onClick={() => setSheet({ kind: "state", c })}
                        className="relative inline-flex h-6 w-11 items-center rounded-full transition disabled:opacity-50" style={{ background: isEnabled(c) ? "var(--color-brand)" : "#cfd6df" }}>
                        <span className="inline-block h-5 w-5 rounded-full bg-white shadow transition" style={{ transform: `translateX(${isEnabled(c) ? 22 : 2}px)` }} />
                      </button>
                      {c.status === "Archived" ? "Archived" : isEnabled(c) ? "Enabled" : "Disabled"}
                    </label>
                    {(state === "Scheduled" || state === "Ended") && <Badge tone={state === "Scheduled" ? "amber" : "neutral"}>{state}</Badge>}
                  </td>
                  <td><div className="flex gap-1">{canEdit && <Button size="sm" variant="ghost" icon="pencil" onClick={() => setSheet({ kind: "edit", c })}>Edit</Button>}<Button size="sm" icon="flask-conical" onClick={() => setSheet({ kind: "test", c })}>Test</Button></div></td>
                </tr>
              );
            })}
          </tbody>
      </DataTable>
      )}
      {!list.length && <EmptyState title={coupons.length ? "No matching records" : "No coupons created yet"} hint={coupons.length ? undefined : "Create a coupon to offer a NESAM-funded discount."} />}
      </section>

      {canEdit && sheet?.kind === "new" && <CouponSheet coupons={coupons} cats={cats} cities={cities} onClose={() => setSheet(null)} onDone={done} />}
      {canEdit && sheet?.kind === "edit" && <CouponSheet editing={sheet.c} coupons={coupons} cats={cats} cities={cities} onClose={() => setSheet(null)} onDone={done} />}
      {canEdit && sheet?.kind === "state" && <StateSheet c={sheet.c} onClose={() => setSheet(null)} onDone={done} />}
      {sheet?.kind === "test" && <TestSheet c={sheet.c} cats={cats} onClose={() => setSheet(null)} />}
      {sheet?.kind === "history" && <UsageSheet coupons={coupons} onClose={() => setSheet(null)} />}
    </>
  );
}

/** Date + Today / Tomorrow + time, as in the reference window fields. Value: "YYYY-MM-DDTHH:mm" IST. */
function WindowField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const date = value.slice(0, 10), time = value.slice(11, 16) || "10:00";
  const day = (n: number) => istInput(Date.now() + n * 86_400_000).slice(0, 10);
  return (
    <div className="ds-field">
      <span>{label}</span>
      <DateField label={`${label} · date`} value={date} onChange={(d) => onChange(`${d}T${time}`)} />
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="ghost" onClick={() => onChange(`${day(0)}T${time}`)}>Today</Button>
        <Button size="sm" variant="ghost" onClick={() => onChange(`${day(1)}T${time}`)}>Tomorrow</Button>
        <TimeField label={`${label} · time`} value={time} onChange={(v) => onChange(`${date}T${v || "10:00"}`)} />
      </div>
    </div>
  );
}

/** Which input a validation message is about, so the form can scroll to it and focus it. */
function fieldFor(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("coupon code") || m.includes("already exists") || m.includes("keeps its original")) return "cp-code";
  if (m.includes("offer name")) return "cp-name";
  if (m.includes("reason")) return "cp-reason";
  if (m.includes("maximum discount")) return "cp-max";
  if (m.includes("discount") || m.includes("whole rupees")) return "cp-value";
  if (m.includes("minimum")) return "cp-min";
  if (m.includes("service")) return "cp-services";
  if (m.includes("pickup city") || m.includes("drop city")) return "cp-city";
  if (m.includes("end date")) return "cp-window";
  if (m.includes("overall limit")) return "cp-total";
  if (m.includes("usage limits")) return "cp-per";
  return "";
}

function CouponSheet({ editing, coupons, cats, cities, onClose, onDone }: { editing?: Coupon; coupons: Coupon[]; cats: VehicleCategory[]; cities: string[]; onClose: () => void; onDone: (t: string) => void }) {
  const catIds = cats.map((c) => c.id);
  const [d, setD] = useState<CouponDraft>(() => (editing ? draftOf(editing, catIds) : emptyCouponDraft(catIds)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<CouponDraft>) => setD((x) => ({ ...x, ...p }));
  // Categories arrive after the sheet opens: a new coupon starts with every category selected.
  const catKey = catIds.join(",");
  useEffect(() => { if (!editing && catKey) setD((x) => (x.categories.length ? x : { ...x, categories: catKey.split(",") })); }, [catKey, editing]);
  const toggle = (k: "services" | "categories", v: string) => set({ [k]: d[k].includes(v) ? d[k].filter((x) => x !== v) : [...d[k], v] } as Partial<CouponDraft>);
  const num = (v: string) => (v === "" ? NaN : Number(v));
  // The message sits next to the Save button (always on screen); the form also jumps to the field to fix.
  const fail = (message: string) => {
    setError(message);
    const el = document.getElementById(fieldFor(message));
    if (el) {
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      window.setTimeout(() => (el.matches("input,select,textarea") ? el : el.querySelector<HTMLElement>("input,select,button"))?.focus({ preventScroll: true }), 250);
    }
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const err = validateDraft(d, coupons, editing ?? null, cities, cats.length);
    if (err) return fail(err);
    setBusy(true);
    setError(null);
    try {
      await saveCoupon(d, editing ?? null, cats.map((c) => ({ id: c.id, name: c.name })));
      onDone(editing ? `${d.code.toUpperCase()} updated.` : `${d.code.toUpperCase()} created.`);
    } catch (x) {
      const code = String((x as { code?: string })?.code ?? "");
      setBusy(false);
      fail(
        code.includes("permission-denied")
          ? "You do not have permission to save coupons. Ask an admin for Pricing access."
          : code.includes("unavailable") || code.includes("network")
            ? "The coupon was not saved: no connection. Check your internet and try again."
            : `The coupon was not saved${code ? ` (${code.replace("functions/", "").replace("firestore/", "")})` : ""}. Please try again.`,
      );
    }
  };
  const title = (n: number, t: string, tip?: ReactNode) => <h3 className="cpf-title"><b>{n}</b>{t}{tip}</h3>;
  const chip = (text: string, checked: boolean, onChange: (on: boolean) => void, key = text) => <label key={key} className="cpf-chip"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{text}</span></label>;
  const amount = (id: string | undefined, text: string, value: number, onChange: (n: number) => void, min: number, step = 1, max?: number) => <label className="ds-field"><span>{text}</span><input id={id} type="number" className="ds-input" min={min} max={max} step={step} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(num(e.target.value))} /></label>;
  return (
    <Modal title={editing ? "Edit coupon" : "Create coupon"} onClose={onClose} busy={busy} size="lg" footNote={error ? <span role="alert" className="text-[12px] font-semibold" style={{ color: "#a32831" }}>{error}</span> : undefined} footer={<Button variant="primary" type="submit" form="coupon-form" loading={busy}>Save coupon</Button>}>
      <form id="coupon-form" onSubmit={save} className="cpf" noValidate>
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <section className="cpf-card">
          {title(1, "Code & discount", <InfoTip title="How the discount is applied" how={<>Discount is rounded to whole rupees and applies to eligible base fare. Toll, parking, other actual extras and agreed partner payout are retained.</>} />)}
          <div className="cpf-two">
            <div className="ds-field">
              <label htmlFor="cp-code">Coupon code</label>
              <div className="cpf-code">
                <input id="cp-code" className="ds-input" maxLength={24} autoComplete="off" value={d.code} onChange={(e) => set({ code: e.target.value.toUpperCase() })} disabled={!!editing?.usedCount} />
                <Button icon="sparkles" disabled={!!editing?.usedCount} onClick={() => { try { set({ code: generateCode(coupons) }); } catch (x) { setError((x as Error).message); } }}>Generate code</Button>
              </div>
            </div>
            <label className="ds-field"><span>Offer name</span><input id="cp-name" className="ds-input" value={d.name} onChange={(e) => set({ name: e.target.value })} /></label>
          </div>
          <div className="cpf-row">
            <label className="ds-field"><span>Discount type</span><select className="ds-select" value={d.type} onChange={(e) => set({ type: e.target.value as CouponDraft["type"] })}><option value="Amount">₹ amount</option><option value="Percent">Percentage</option></select></label>
            {amount("cp-value", d.type === "Percent" ? "Discount · %" : "Discount · ₹", d.value, (value) => set({ value }), d.type === "Percent" ? 0.01 : 1, d.type === "Percent" ? 0.01 : 1)}
            {d.type === "Percent" && amount("cp-max", "Maximum discount · ₹", d.max, (max) => set({ max }), 1)}
            {amount("cp-min", "Minimum eligible base fare · ₹", d.minFare, (minFare) => set({ minFare }), 0)}
            <label className="ds-field"><span>Customers</span><select className="ds-select" value={d.audience} onChange={(e) => set({ audience: e.target.value as CouponDraft["audience"] })}>{AUDIENCES.map((a) => <option key={a}>{a}</option>)}</select></label>
          </div>
          <div className="cpf-two">
            <label className="ds-field"><span>Description</span><textarea className="ds-input" rows={2} value={d.description} onChange={(e) => set({ description: e.target.value })} /></label>
            <label className="ds-field"><span>Terms & conditions</span><textarea className="ds-input" rows={2} value={d.termsAndConditions} onChange={(e) => set({ termsAndConditions: e.target.value })} /></label>
          </div>
          <div className="cpf-chips">{chip("Office bookings only", d.adminBookingOnly, (adminBookingOnly) => set({ adminBookingOnly }))}</div>
        </section>

        <section className="cpf-card">
          {title(2, "Eligibility & area")}
          <fieldset id="cp-services" className="cpf-set"><legend>Services</legend><div className="cpf-chips">{COUPON_SERVICES.map((s) => chip(serviceLabel(s), d.services.includes(s), () => toggle("services", s), s))}</div></fieldset>
          <fieldset className="cpf-set"><legend>Vehicle categories</legend><div className="cpf-chips">{cats.map((c) => chip(categoryTitle(c), d.categories.includes(c.id), () => toggle("categories", c.id), c.id))}</div>{!cats.length && <small className="text-[11px] text-muted">No active vehicle categories. The coupon applies to every category.</small>}</fieldset>
          <div className="cpf-row">
            <label className="ds-field"><span>Location scope</span><select className="ds-select" value={d.scope} onChange={(e) => set({ scope: e.target.value as CouponDraft["scope"] })}><option>Any</option><option>Pickup city</option><option>Exact route</option></select></label>
            {d.scope !== "Any" && <label id="cp-city" className="ds-field"><span>Pickup city</span><SearchSelect className="ds-select" value={d.city} onChange={(e) => set({ city: e.target.value })}><option value="">Select city</option>{cities.map((c) => <option key={c}>{c}</option>)}</SearchSelect></label>}
            {d.scope === "Exact route" && <label className="ds-field"><span>Drop city</span><SearchSelect className="ds-select" value={d.dropCity} onChange={(e) => set({ dropCity: e.target.value })}><option value="">Select city</option>{cities.map((c) => <option key={c}>{c}</option>)}</SearchSelect></label>}
          </div>
          <div className="cpf-chips">
            {chip("Allow fixed route fares", d.allowFixed, (allowFixed) => set({ allowFixed }))}
            {chip("Allow B2B bookings", d.allowBusiness, (allowBusiness) => set({ allowBusiness }))}
            {chip("Allow peak-adjusted fares", d.allowPeak, (allowPeak) => set({ allowPeak }))}
          </div>
        </section>

        <section className="cpf-card">
          {title(3, "Booking & travel windows", <InfoTip title="Booking and travel windows" how={<>Booking time and pickup time must both qualify. End times are exclusive.</>} />)}
          <div id="cp-window" className="cpf-two">
            <WindowField label="Bookings start · IST" value={d.bookFrom} onChange={(v) => set({ bookFrom: v })} />
            <WindowField label="Bookings end · IST" value={d.bookUntil} onChange={(v) => set({ bookUntil: v })} />
            <WindowField label="Pickup dates start · IST" value={d.pickupFrom} onChange={(v) => set({ pickupFrom: v })} />
            <WindowField label="Pickup dates end · IST" value={d.pickupUntil} onChange={(v) => set({ pickupUntil: v })} />
          </div>
        </section>

        <section className="cpf-card">
          {title(4, "Limits & save")}
          <div className="cpf-two">
            {amount("cp-per", "Uses per customer", d.perCustomer, (perCustomer) => set({ perCustomer }), 1, 1, 100)}
            {amount("cp-total", "Total confirmed uses", d.totalLimit, (totalLimit) => set({ totalLimit }), 1, 1, 1000000)}
          </div>
          <label className="ds-field"><span>Reason for this change (required)</span><input id="cp-reason" className="ds-input" maxLength={500} value={d.reason} onChange={(e) => set({ reason: e.target.value })} /></label>
          <div className="cpf-chips">{chip("Enable coupon", d.active, (active) => set({ active }))}</div>
        </section>
      </form>
    </Modal>
  );
}

function StateSheet({ c, onClose, onDone }: { c: Coupon; onClose: () => void; onDone: (t: string) => void }) {
  const enabling = !isEnabled(c);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 5) return setError(`Record why the coupon is being ${enabling ? "enabled" : "disabled"}.`);
    setBusy(true);
    try { await setCouponActive(c, enabling, reason.trim()); onDone(`${c.code} ${enabling ? "enabled" : "disabled"}.`); }
    catch { setError("The change was not saved."); setBusy(false); }
  };
  return (
    <Modal title={enabling ? "Enable coupon?" : "Disable coupon?"} onClose={onClose} busy={busy} footer={<><Button onClick={onClose}>Cancel</Button><Button variant={enabling ? "primary" : "danger"} type="submit" form="coupon-state" loading={busy}>{enabling ? "Confirm enable" : "Confirm disable"}</Button></>}>
      <form id="coupon-state" onSubmit={save} className="grid gap-4" noValidate>
        <div className="ds-sheet-card" style={{ marginBottom: 0 }}><strong>{c.code}</strong><small className="block">Confirmed booking fares and prior usage stay saved.</small></div>
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <label className="ds-field"><span>Reason</span><input className="ds-input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      </form>
    </Modal>
  );
}

function TestSheet({ c, cats, onClose }: { c: Coupon; cats: VehicleCategory[]; onClose: () => void }) {
  const data = useQuickData();
  const [trip, setTrip] = useState<QuickTrip>(emptyTrip);
  const [categoryId, setCategoryId] = useState(cats[0]?.id ?? "");
  const [group, setGroup] = useState<"New" | "Returning" | "Regular">("New");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ check: CouponCheck; quote: FareQuote } | null>(null);
  // Auto and Bike are listed for Local and Rental trips only.
  const tripCats = vehiclesForTrip(trip, cats);
  const chosenId = tripCats.some((x) => x.id === categoryId) ? categoryId : tripCats[0]?.id ?? "";
  const run = async (e: FormEvent) => {
    e.preventDefault();
    const err = validateTrip(trip);
    if (err) return setError(err);
    if (!chosenId) return setError("Choose the car category.");
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const quote = await quoteAdminBooking(tripToForm(trip, chosenId), newRequestId());
      const f = quote.quote;
      const service = data.services.find((s) => s.id === trip.serviceId)?.name || quote.service || trip.tripType;
      const check = checkCoupon(c, {
        service, categoryId: chosenId, pickupAt: tripPickupDate(trip)?.getTime() ?? Date.now(), pickupText: `${trip.pickup?.name ?? ""} ${trip.pickup?.address ?? ""}`, dropText: `${trip.drop?.name ?? ""} ${trip.drop?.address ?? ""}`,
        group, base: f.subtotal, total: f.total, taxable: f.taxableAmount || f.subtotal, peakAdjusted: f.globalAdjustment?.direction === "increase",
      });
      setResult({ check, quote });
    } catch (x) {
      setError(x instanceof ActionError ? x.message : "This trip could not be priced.");
    }
    setBusy(false);
  };
  const payout = result ? estimateFacts.partnerPayoutOf(result.quote) : null;
  return (
    <Modal title="Test coupon" onClose={onClose} busy={busy} size="xl">
      <div className="ds-sheet-card"><strong>{c.code}</strong><small className="block">Preview only · No booking or usage is recorded</small></div>
      <form onSubmit={run} className="grid gap-4" noValidate>
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <TripFields trip={trip} set={(p) => setTrip((t) => ({ ...t, ...p }))} data={data} idPrefix="coupon-test" compact />
        <div className="ds-form-grid">
          <label className="ds-field"><span>Car category</span><select className="ds-select" value={chosenId} onChange={(e) => setCategoryId(e.target.value)}>{tripCats.map((x) => <option key={x.id} value={x.id}>{displayName(x.name)}</option>)}</select></label>
          <label className="ds-field"><span>Sample customer group</span><select className="ds-select" value={group} onChange={(e) => setGroup(e.target.value as typeof group)}><option>New</option><option>Returning</option><option>Regular</option></select></label>
        </div>
        <div><Button variant="primary" type="submit" icon="flask-conical" loading={busy}>Test coupon</Button></div>
      </form>
      {result && (
        <section className="ds-sheet-card mt-4" aria-live="polite" style={{ borderLeftColor: result.check.eligible ? "var(--color-ok)" : "var(--color-brand)" }}>
          <header className="flex items-center gap-2"><Icon name={result.check.eligible ? "circle-check" : "circle-alert"} /><strong>{result.check.eligible ? "Eligible" : "Not eligible"}</strong></header>
          <p className="text-[12px] text-body mt-1">{result.check.reason}</p>
          {result.check.eligible && (
            <>
              <div className="ds-kpi-grid mt-3" style={{ marginBottom: 8 }}>
                <div className="ds-kpi"><span className="ds-kpi-label">Original estimate</span><strong>{rupee(result.quote.quote.total)}</strong></div>
                <div className="ds-kpi"><span className="ds-kpi-label">Coupon discount</span><strong>−{rupee(result.check.amount)}</strong></div>
                <div className="ds-kpi"><span className="ds-kpi-label">New customer total</span><strong>{rupee(result.check.total)}</strong></div>
                {payout != null && <div className="ds-kpi"><span className="ds-kpi-label">Partner payout</span><strong>{rupee(payout)}</strong></div>}
              </div>
              <small className="text-[11px] text-muted">Same km coverage · Partner payout unchanged</small>
            </>
          )}
        </section>
      )}
    </Modal>
  );
}

function UsageSheet({ coupons, onClose }: { coupons: Coupon[]; onClose: () => void }) {
  const bookings = useBookings();
  const codes = useMemo(() => new Set(coupons.map((c) => normalizeCouponCode(c.code))), [coupons]);
  const rows = (bookings.rows ?? [])
    .filter((b) => b.couponCode && codes.has(normalizeCouponCode(String(b.couponCode))) && !["Cancelled", "Rejected"].includes(b.status))
    .sort((a, b) => String(b.createdAt?.seconds ?? 0).localeCompare(String(a.createdAt?.seconds ?? 0), undefined, { numeric: true }));
  return (
    <Modal title="Coupon usage history" onClose={onClose} size="xl">
      <div className="inf-line inf-line--note mb-4"><span>How this works</span><InfoTip title="What is counted" how={<>Only confirmed bookings count. Disabling an offer does not rewrite existing booking fares.</>} /></div>
      <DataTable label="Coupon usage" minWidth={860}>
          <thead><tr><th>DATE / TIME</th><th>COUPON</th><th>BOOKING / CUSTOMER ID</th><th>DISCOUNT</th><th>CUSTOMER TOTAL</th><th>PARTNER PAYOUT</th></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td>{refDateTime(b.createdAt as never)}</td>
                <td><strong>{String(b.couponCode).toUpperCase()}</strong></td>
                <td><BookingLink id={b.id}>{b.bookingId || b.id}</BookingLink><small>{customerRef(b.customerId) || "Customer record"}</small></td>
                <td>{rupee(Number(b.discount) || 0)}</td>
                <td>{rupee(fareOf(b))}</td>
                <td>{agreedPayoutOf(b) ? rupee(agreedPayoutOf(b)) : "Not agreed yet"}</td>
              </tr>
            ))}
          </tbody>
        
      </DataTable>
      {bookings.rows !== null && !rows.length && <EmptyState />}
    </Modal>
  );
}
