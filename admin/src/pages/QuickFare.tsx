import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { BellRing, CircleAlert } from "lucide-react";
import "../styles/quickFareDesk.css";
import {
  DESK_BRANDS,
  DESK_TABS,
  addOnRateLabel,
  buildQueue,
  clock12,
  coverageNote,
  coverageOf,
  ddmmyyyy,
  deskAddOnLabels,
  deskExtrasLabel,
  istDateOf,
  deskFuelLabel,
  deskKeyOf,
  fareEstimateText,
  formatINR,
  normalizeBrand,
  openDuplicateOf,
  scheduleLabel,
  slabLabelOf,
  type DeskBrand,
  type DeskQueueRow,
  type DeskQuoteLine,
  type QueueFilter,
} from "../domain/quickFareDesk";
import {
  useQuickData,
  estimateAll,
  vehiclesForTrip,
  emptyTrip,
  validateTrip,
  withPickup,
  withTripType,
  tripServiceOffered,
  type QuickTrip,
  type CategoryEstimate,
} from "../components/booking/QuickFare";
import { useCustomers } from "../hooks/useOfficeData";
import { useNow } from "../hooks/useNow";
import { useQuickFareDesk } from "../hooks/useQuickFareDesk";
import { loadSoundConfig, playAlert, repeatIntervalMs } from "../utils/notificationSound";
import { stepFollowUpReminders, type ReminderEntry } from "../utils/followUpReminders";
import { useCanDo, useStaffFlag } from "../components/AccessContext";
import { copyText } from "../services/customerDirectoryService";
import type { PickedPoint } from "../components/MapLocationPicker";
import { SERVICE_KEY, TAB_TRIP, activeTrip, deskTabOf, lineOfEstimate, pricingOf, quickTripOfRecord, quoteKeyOf, routeOf, snapshotOf, vehicleLabelsOf } from "../components/quickFareDesk/deskTrip";
import TripForm, { type QuickRoute } from "../components/quickFareDesk/TripForm";
import FareResults, { type FareExtras, type FareView } from "../components/quickFareDesk/FareResults";
import { AlertPill, DueBanner, SourceSwitcher, TodayPill } from "../components/quickFareDesk/DeskHeader";
import { FollowUpQueue, NumberViewLog } from "../components/quickFareDesk/FollowUpQueue";
import FollowUpDialog, { type FollowUpSubmit } from "../components/quickFareDesk/FollowUpDialog";
import ConfirmBookingDialog, { type BookTarget, type BookedResult } from "../components/quickFareDesk/ConfirmBookingDialog";
import { LostDialog, RentalDialog, RevealDialog } from "../components/quickFareDesk/SmallDialogs";
import MapPickerDialog from "../components/quickFareDesk/MapPickerDialog";
import QuotationDialog, { type QuotationBase } from "../components/quickFareDesk/QuotationDialog";

interface QuickFareProps {
  /** The signed-in account may create bookings (Bookings → Create); without it the Book buttons are hidden. */
  canBook?: boolean;
  onEnquirySaved?: () => void;
  onNavigate?: (page: string, tab?: string) => void;
  /** Kept for the App route contract. */
  onSelectBooking?: (bookingId: string) => void;
}

/** The trip that was priced, with its results. Every action uses this snapshot, never the live form. */
interface Quote {
  key: string;
  trip: QuickTrip;
  brand: DeskBrand;
  estimates: CategoryEstimate[] | null;
  lines: DeskQuoteLine[];
  unpriced: { vehicle: string; reason: string }[];
  roadKm: number | null;
  roadMinutes: number | null;
  /** Set when no server price exists for this trip. */
  unavailable: string | null;
  /** Whether a typed draft quote is offered for it (never for CNG: the CNG rate cards are the only CNG prices). */
  draftAllowed: boolean;
}

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const duration = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);

/** Desk wording for missing places; every other rule is the shared booking validation. */
function deskProblem(t: QuickTrip): string | null {
  if (!t.pickup) return t.pickupText.trim() ? "Choose the pickup from the suggestions or set it on the map." : "Please enter a pickup location.";
  if (t.tripType !== "Local Rental" && !t.drop) return t.dropText.trim() ? "Choose the drop from the suggestions or set it on the map." : "Please enter a drop location.";
  return validateTrip(t);
}

export default function QuickFare({ canBook = false }: QuickFareProps) {
  const data = useQuickData();
  const customers = useCustomers();
  const customerRows = customers.rows ?? [];
  // The 15 s tick moves follow-ups from Upcoming to Due; status is always read against the real current time.
  useNow(15000);
  const nowMs = Date.now();
  const desk = useQuickFareDesk();
  // The server's rule for a number reveal (functions/src/customerDirectory.ts viewerOf): it checks again on every reveal.
  const canViewCustomers = useCanDo("Customers", "view");
  const canTemporarilyReveal = useStaffFlag("privacy", "temporaryReveal");
  const canReveal = canViewCustomers && canTemporarilyReveal;

  // ── The enquiry being quoted ──
  const [brand, setBrand] = useState<DeskBrand>("nesam");
  const [trip, setTrip] = useState<QuickTrip>(emptyTrip);
  const [notice, setNotice] = useState<string | null>(null);
  const set = (patch: Partial<QuickTrip>) => { setTrip((t) => ({ ...t, ...patch })); setNotice(null); };
  const [swapping, setSwapping] = useState(false);
  const [pinFor, setPinFor] = useState<"pickup" | "drop" | null>(null);
  const [rentalOpen, setRentalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  // The quotation dialog: one cab's category id (its Quote button), or "all" (Quote all cabs); null while closed.
  const [quotationFor, setQuotationFor] = useState<string | null>(null);
  const currentKey = quoteKeyOf(trip, brand);
  const stale = !!quote && quote.key !== currentKey;

  // ── Queue and dialogs ──
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const revealTimers = useRef<number[]>([]);
  const [working, setWorking] = useState<ReadonlySet<string>>(() => new Set());
  const [fuTarget, setFuTarget] = useState<{ line: DeskQuoteLine; quote: Quote } | null>(null);
  const [bookTarget, setBookTarget] = useState<(BookTarget & { estimates: CategoryEstimate[] | null }) | null>(null);
  const [revealTarget, setRevealTarget] = useState<DeskQueueRow | null>(null);
  const [lostTarget, setLostTarget] = useState<DeskQueueRow | null>(null);

  const [toast, setToast] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const showToast = (text: string, tone: "info" | "error" = "info") => {
    setToast({ text, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), tone === "error" ? 6000 : 3500);
  };
  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    revealTimers.current.forEach((t) => window.clearTimeout(t));
  }, []);

  // ── Follow-up queue: the office's enquiries, read on the India clock ──
  const queue = useMemo(() => buildQueue(desk.enquiries ?? [], nowMs), [desk.enquiries, nowMs]);
  const topDue = queue.rows.find((r) => r.status === "due") ?? null;
  // Today's numbers and the routes quoted before, both from the real enquiries.
  const todayIst = istDateOf(nowMs);
  const todayStats = useMemo(() => {
    let saved = 0;
    let booked = 0;
    for (const e of desk.enquiries ?? []) {
      const created = e.createdAt?.toMillis?.();
      if (created && istDateOf(created) === todayIst) saved += 1;
      if (e.history?.some((h) => h.status === "Converted" && h.at?.toMillis && istDateOf(h.at.toMillis()) === todayIst)) booked += 1;
    }
    return { saved, booked };
  }, [desk.enquiries, todayIst]);
  const recentRoutes = useMemo<QuickRoute[]>(() => {
    const out: QuickRoute[] = [];
    const sorted = [...(desk.enquiries ?? [])].sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    for (const e of sorted) {
      const t = quickTripOfRecord(e.deskTrip);
      if (!t || !t.pickup || !t.drop || t.tripType === "Local Rental") continue;
      const key = `${t.pickup.placeId}>${t.drop.placeId}`;
      if (out.some((r) => r.key === key)) continue;
      const pickupText = t.pickupText || t.pickup.name || "";
      const dropText = t.dropText || t.drop.name || "";
      if (!pickupText || !dropText) continue;
      out.push({ key, label: `${pickupText} → ${dropText}`, pickup: t.pickup, pickupText, drop: t.drop, dropText });
      if (out.length >= 4) break;
    }
    return out;
  }, [desk.enquiries]);
  const [callerMobile, setCallerMobile] = useState("");

  // Follow-up reminders: a follow-up that becomes due alerts once (sound + toast), then repeats its sound at the
  // saved "Follow-up reminder" interval while it stays due. Snoozing moves the due time (it alerts again then);
  // booked / lost follow-ups are no longer due, so they stop. The state is a ref, so re-renders never repeat a sound.
  const reminders = useRef<Map<string, ReminderEntry> | null>(null);
  /** "code:due" of follow-ups saved as already due: their save toast is the confirmation, so the first alert is skipped. */
  const confirmedDue = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (desk.enquiries === null) return;
    const due = queue.rows.filter((r) => r.status === "due").map((r) => ({ ...r, dueAtMs: r.followUpAtMs }));
    const step = stepFollowUpReminders(reminders.current, due, nowMs, repeatIntervalMs(loadSoundConfig()["Follow-up reminder"].repeat));
    reminders.current = step.state;
    const fresh = step.fresh.filter((r) => !confirmedDue.current.has(`${r.code}:${r.followUpAtMs}`));
    // Global sound off, or this alert off, mutes it inside playAlert; the saved tone and volume are used.
    if (fresh.length || step.repeated) playAlert("Follow-up reminder");
    const f = fresh[0];
    if (f) showToast(`Follow-up Alert: Call ${f.name || "Enquiry Caller"}${f.masked ? ` (${f.masked})` : ""} for ${f.route}`);
  }, [queue, desk.enquiries]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Trip form ──
  const tabs = DESK_TABS.filter((t) => tripServiceOffered(SERVICE_KEY[t], data, SERVICE_KEY[deskTabOf(trip)]));
  const pickTab = (tab: (typeof DESK_TABS)[number]) => {
    const def = TAB_TRIP[tab];
    setTrip((t) => {
      const sameKind = t.tripType === "Round Trip" && !!t.multicity === !!def.multicity;
      const stops = def.tripType !== "Round Trip" ? [] : sameKind ? t.stops ?? [] : def.multicity ? [{ text: "", point: null }] : [];
      return { ...t, serviceId: "", multicity: !!def.multicity, local: !!def.local, ...withTripType(t, def.tripType), stops };
    });
    setNotice(null);
  };
  const pickPoint = (side: "pickup" | "drop", p: PickedPoint | null, text: string) => {
    setTrip((t) => ({ ...t, ...(side === "pickup" ? withPickup(t, p, text) : { drop: p, dropText: text }) }));
    setNotice(null);
  };
  const swap = () => {
    setSwapping(false);
    window.requestAnimationFrame(() => setSwapping(true));
    window.setTimeout(() => setSwapping(false), 400);
    setTrip((t) => ({
      ...t, pickup: t.drop, pickupText: t.dropText, drop: t.pickup, dropText: t.pickupText,
      ...(t.tripType === "Airport Taxi" ? { airportDirection: t.airportDirection === "to" ? ("from" as const) : ("to" as const) } : {}),
    }));
  };
  const clear = () => { quoteSeq.current++; setBusy(false); setTrip(emptyTrip()); setQuote(null); setNotice(null); };

  const quoteSeq = useRef(0);
  /** Prices `t` for every vehicle category with the server's fare settings; a newer request replaces an older one. */
  const runQuote = async (t: QuickTrip, b: DeskBrand) => {
    const snapshot = activeTrip(t);
    const problem = deskProblem(snapshot);
    if (problem) {
      setNotice(problem);
      const fields = document.querySelectorAll<HTMLInputElement>("[data-place-field] input");
      (!snapshot.pickup ? fields[0] : snapshot.tripType !== "Local Rental" && !snapshot.drop ? fields[fields.length - 1] : null)?.focus();
      return;
    }
    setNotice(null);
    const seq = ++quoteSeq.current;
    const base = { key: quoteKeyOf(t, b), trip: snapshot, brand: b, roadKm: null, roadMinutes: null, unpriced: [] as Quote["unpriced"], draftAllowed: true };
    if (!data.categories.length) {
      setQuote({ ...base, estimates: null, lines: [], unavailable: "No vehicle categories are set up, so no fare could be priced. You can enter a draft quote." });
      return;
    }
    setBusy(true);
    try {
      const priced = await estimateAll(snapshot, data.categories, b);
      if (seq !== quoteSeq.current) return;
      const lines = priced.map(lineOfEstimate).filter((l): l is DeskQuoteLine => !!l);
      const unpriced = priced.filter((r) => !r.quote).map((r) => ({ vehicle: vehicleLabelsOf(r.category).vehicle, reason: r.error || "Not available on this route" }));
      const road = priced.find((r) => r.quote?.roadKm)?.quote;
      // CNG that no vehicle could be priced on is reported with the server's own reason(s), and Diesel is the way on.
      // No typed price is offered for it: a CNG fare comes only from the saved CNG rate cards.
      const cng = snapshot.fuel === "cng";
      const reasons = [...new Set(unpriced.map((u) => u.reason.replace(/\s*\[\d{3}\]\s*$/, "")))];
      setQuote({
        ...base, estimates: priced, lines,
        unpriced: lines.length || (cng && reasons.length > 1) ? unpriced : [],
        roadKm: road?.roadKm ? Math.round(road.roadKm) : null, roadMinutes: road?.roadMinutes ? Math.round(road.roadMinutes) : null,
        unavailable: lines.length ? null
          : cng && !reasons.length ? "No vehicle category offers CNG. Turn on CNG in Vehicle categories, or switch to Diesel."
          : cng ? `No vehicle could be priced on CNG. ${reasons.length === 1 ? reasons[0].replace(/([^.])$/, "$1.") : "Each vehicle's reason is below."} Switch to Diesel for the standard rate.`
          : `The fare settings could not price this trip${priced[0]?.error ? ` (${priced[0].error})` : ""}. You can enter a draft quote.`,
        draftAllowed: !cng,
      });
    } catch (err) {
      if (seq !== quoteSeq.current) return;
      setQuote({ ...base, estimates: null, lines: [], unavailable: `Fares are unavailable right now (${errText(err, "pricing service not reachable")}). You can enter a draft quote.` });
    } finally {
      if (seq === quoteSeq.current) setBusy(false);
    }
  };
  const getFare = (e: FormEvent) => {
    e.preventDefault();
    void runQuote(trip, brand);
  };
  // With fares on screen, a change to the trip, fuel, add-ons or source re-prices once the trip is complete (as the
  // reference desk recalculates). An incomplete trip keeps the old fares marked out of date and unusable.
  useEffect(() => {
    if (!quote || quote.key === currentKey || deskProblem(activeTrip(trip))) return undefined;
    const t = window.setTimeout(() => void runQuote(trip, brand), 350);
    return () => window.clearTimeout(t);
  }, [currentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Fuel bar and add-ons: priced by the server (CNG rate card, pet and roof-carrier charges) ──
  const pricedRates = quote?.estimates ?? [];
  const extras: FareExtras = {
    fuel: trip.fuel ?? null,
    addOns: { pets: trip.pets === true, carrier: trip.carrier === true },
    petRate: addOnRateLabel(pricedRates.map((e) => e.quote?.addOnRates?.petCharge)),
    carrierRate: addOnRateLabel(pricedRates.map((e) => e.quote?.addOnRates?.carrierCharge)),
    cngOffered: data.categories.some((c) => c.cngEnabled === true),
  };

  // ── What the fares card shows, all from the quoted snapshot ──
  const firstPriced = quote?.estimates?.find((e) => e.quote)?.quote ?? null;
  const manual = !!quote?.lines.some((l) => l.manual);
  const qTab = quote ? deskTabOf(quote.trip) : "One Way";
  const rentalKm = quote && quote.trip.tripType === "Local Rental" && quote.lines[0]?.includedKm ? `${quote.lines[0].includedKm} km` : null;
  const coverage = coverageOf(firstPriced?.breakup?.lines);
  const fareView: FareView = {
    busy,
    quoted: !!quote,
    lines: quote?.lines ?? [],
    unpriced: quote?.unpriced ?? [],
    stale,
    route: quote ? routeOf(quote.trip) : "",
    date: quote ? ddmmyyyy(quote.trip.date) : "",
    time: quote ? clock12(quote.trip.time) : "",
    distance: !quote ? "" : quote.trip.tripType === "Local Rental"
      ? (rentalKm ? `${quote.trip.rentalHours ?? 1}h / ${rentalKm}` : `${quote.trip.rentalHours ?? 1}h`)
      : quote.roadKm ? `${manual ? "" : "Est. "}${quote.roadKm} km${quote.roadMinutes ? ` • ~${duration(quote.roadMinutes)}` : ""}${manual ? " (entered)" : ""}` : "",
    config: quote && quote.lines.length && !manual ? { fuel: deskFuelLabel(quote.trip.fuel === "cng" ? "cng" : null), addOns: deskAddOnLabels({ pets: quote.trip.pets === true, carrier: quote.trip.carrier === true }) } : null,
    slab: quote && !manual ? slabLabelOf(qTab, pricingOf(firstPriced), quote.trip.tripType === "Round Trip" && !quote.trip.multicity ? quote.trip.days : null, quote.trip.tripType === "Local Rental" ? quote.trip.rentalHours ?? 1 : null) : "",
    coverage: manual ? "" : coverageNote(coverage),
    unavailable: quote?.unavailable ?? null,
    draftAllowed: quote?.draftAllowed ?? true,
  };

  const copyQuote = async () => {
    if (!quote?.lines.length) return false;
    return copyText(fareEstimateText({
      brandName: DESK_BRANDS[quote.brand].name, route: routeOf(quote.trip), date: ddmmyyyy(quote.trip.date), time: clock12(quote.trip.time),
      fuel: quote.trip.fuel ?? null,
      addOns: manual ? [] : deskAddOnLabels({ pets: quote.trip.pets === true, carrier: quote.trip.carrier === true }),
      lines: quote.lines, coverage: manual ? { includes: [], excludes: [] } : coverage,
    }));
  };

  /** The fares on screen as a client quotation: the same lines, add-ons and coverage the WhatsApp copy uses. */
  const quotationBase = (): QuotationBase | null => {
    const chosen = quote?.lines.filter((l) => quotationFor === "all" || l.categoryId === quotationFor) ?? [];
    if (!quote || !chosen.length) return null;
    const fuel = quote.trip.fuel === "cng" ? "CNG" : quote.trip.fuel === "diesel" ? "Diesel" : "";
    return {
      brandName: quote.brand === "nesam" ? undefined : DESK_BRANDS[quote.brand].name,
      service: qTab, route: routeOf(quote.trip), when: `${ddmmyyyy(quote.trip.date)} • ${clock12(quote.trip.time)}`, distance: fareView.distance,
      fuel: manual ? "" : fuel || "Diesel",
      addOns: manual ? [] : deskAddOnLabels({ pets: quote.trip.pets === true, carrier: quote.trip.carrier === true }),
      lines: chosen.map((l) => ({ vehicle: l.vehicle, seats: l.seats, extraKm: l.extraKmRate ? `₹${l.extraKmRate}/km` : "", fare: formatINR(l.fare), note: l.includedKm ? `Includes ${l.includedKm} km` : "" })),
      includes: manual ? [] : coverage.includes, excludes: manual ? [] : coverage.excludes, draft: manual,
    };
  };

  // ── Follow-ups ──
  const fuSnapshot = fuTarget ? snapshotOf(fuTarget.quote.trip, fuTarget.quote.brand, fuTarget.quote.roadKm) : null;
  const saveFollowUp = async (v: FollowUpSubmit) => {
    if (!fuTarget || !fuSnapshot) return;
    const res = await desk.saveFollowUp({
      ...v,
      trip: fuTarget.quote.trip,
      snapshot: fuSnapshot,
      line: fuTarget.line,
      estimate: fuTarget.quote.estimates?.find((e) => e.category.id === fuTarget.line.categoryId && e.quote) ?? null,
    });
    setFuTarget(null);
    const dueNow = v.followUpAtMs <= Date.now() + 5000;
    // A follow-up saved as already due is confirmed by this toast; the due alert is for callbacks that fall due later.
    if (dueNow) confirmedDue.current.add(`${res.code}:${v.followUpAtMs}`);
    const when = dueNow ? "Follow-up Alert triggered immediately!" : `Follow-up scheduled for ${scheduleLabel(v.followUpAtMs)}`;
    showToast(res.kind === "updated" ? `${when} (updated ${res.code})` : `${when} (${res.code})`);
  };

  const busyFor = (id: string, on: boolean) => setWorking((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const snooze = async (r: DeskQueueRow, from: "banner" | "queue", minutes = 15) => {
    if (working.has(r.id)) return;
    busyFor(r.id, true);
    try {
      await desk.snooze(r.id, minutes);
      const span = minutes === 15 ? "15 mins" : minutes === 60 ? "1 hour" : minutes > 60 * 4 ? "tomorrow morning" : `${minutes} mins`;
      showToast(from === "banner" ? `Alert snoozed for ${span} (${r.name || "Enquiry Caller"})` : `Follow-up snoozed (${span}) for ${r.name || "Enquiry Caller"}`);
    } catch (e) {
      showToast(`Snooze failed: ${errText(e, "try again")}`, "error");
    } finally {
      busyFor(r.id, false);
    }
  };
  const scrollToQueue = () => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("followUpQueueSection")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  };

  /** "Fare OK • Book" on a saved follow-up: its own trip, source and quoted vehicle — never the live calculator. */
  const bookFromRow = (r: DeskQueueRow) => {
    const e = desk.byId(r.id);
    if (!e) return;
    const qt = quickTripOfRecord(e.deskTrip);
    const q = e.deskQuote;
    const source = normalizeBrand(e.brand);
    if (qt && q && !q.manual && q.categoryId && typeof q.fare === "number" && q.fare > 0) {
      // The names stay as they were quoted (saved with the follow-up); the category id selects the vehicle.
      const line: DeskQuoteLine = { categoryId: q.categoryId, vehicle: q.vehicle || e.vehicle || "Vehicle", classBadge: q.classBadge || "", categoryName: q.categoryName || e.vehicle || "", seats: q.seats || "", bags: q.bags || "", fare: q.fare, rateNote: q.rateNote || "", includedKm: q.includedKm ?? null, manual: false };
      const t = activeTrip(qt);
      setBookTarget({ trip: t, snapshot: snapshotOf(t, source, null), line, estimates: null, enquiry: { id: e.id, code: e.code, phone: e.phone || "", name: e.customerName || "", customerId: e.customerId ?? null } });
      return;
    }
    if (qt) {
      // A typed draft quote has no server price to book on: the trip is priced again in the calculator.
      setBrand(source);
      setTrip(qt);
      void runQuote(qt, source);
      window.scrollTo({ top: 0, behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      showToast("Draft quote loaded into the calculator. Book from the server fare once it shows.");
      return;
    }
    // Saved without a Quick Fare quote (nothing to book on): the trip is entered and priced here first.
    showToast("This enquiry has no saved Quick Fare quote. Enter its trip above, get the fare, then book it.");
  };

  const onBooked = async (res: BookedResult): Promise<string | null> => {
    const t = bookTarget;
    if (!t) return null;
    const target = t.enquiry ? desk.byId(t.enquiry.id) : openDuplicateOf(desk.enquiries ?? [], deskKeyOf(res.digits, t.snapshot), Date.now());
    let warning: string | null = null;
    if (target) {
      try { await desk.markConverted(target.id, res.bookingId); }
      catch (e) { warning = `Booking created, but enquiry ${target.code} could not be marked converted (${errText(e, "try again")}). Mark it in Bookings › Enquiries & quotes.`; }
    }
    showToast(`Booking ${res.bookingId} created`);
    return warning;
  };

  const caller = (r: DeskQueueRow) => r.name || "Enquiry Caller";
  return (
    <div className="qfd-root w-full min-h-full bg-[#F8FAFC] text-slate-900">
      <main className="w-full px-4 sm:px-5 py-4 space-y-4">
        <h1 className="sr-only">Quick Fare &amp; enquiry desk</h1>

        {topDue && (
          <DueBanner row={topDue} phone={revealed[topDue.id] ?? null} busy={working.has(topDue.id)} canBook={canBook}
            onSnooze={() => void snooze(topDue, "banner")} onBook={() => bookFromRow(topDue)} />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <TripForm trip={trip} set={set} data={data} tabs={tabs} notice={notice} busy={busy} swapping={swapping} nowMs={nowMs}
            rentalKm={!stale ? rentalKm : null}
            mobile={callerMobile} customers={customerRows} routes={recentRoutes} onMobile={setCallerMobile}
            onTab={pickTab} onPickPoint={pickPoint} onSwap={swap} onPin={setPinFor} onRental={() => setRentalOpen(true)} onClear={clear} onSubmit={getFare} />
          <FareResults toolbar={<><TodayPill saved={todayStats.saved} booked={todayStats.booked} /><AlertPill due={queue.counts.due} onClick={scrollToQueue} /><SourceSwitcher brand={brand} onChange={setBrand} /></>}
            view={fareView} extras={extras} categories={vehiclesForTrip(quote?.trip ?? activeTrip(trip), data.categories)} canBook={canBook}
            onFuel={(f) => set({ fuel: f })}
            onAddOn={(k) => set(k === "pets" ? { pets: !trip.pets } : { carrier: !trip.carrier })}
            onFollowUp={(line) => quote && !stale && setFuTarget({ line, quote })}
            onBook={(line) => {
              if (!quote || stale || line.manual) return;
              const s = snapshotOf(quote.trip, quote.brand, quote.roadKm);
              setBookTarget({ trip: quote.trip, snapshot: s, line, estimates: quote.estimates, enquiry: null });
            }}
            onCopy={copyQuote}
            onQuotation={(categoryId) => setQuotationFor(categoryId)}
            onManual={(line, km) => quote && setQuote({ ...quote, lines: [line], unpriced: [], roadKm: km, roadMinutes: null })} />
        </div>

        <FollowUpQueue rows={queue.rows} counts={queue.counts} filter={filter} onFilter={setFilter} nowMs={nowMs} loading={desk.enquiries === null} error={desk.loadError}
          revealed={revealed} canReveal={canReveal} canBook={canBook} busy={working}
          onReveal={setRevealTarget} onSnooze={(r, minutes) => void snooze(r, "queue", minutes)} onLost={setLostTarget} onBook={bookFromRow} />

        <NumberViewLog rows={desk.views.rows} scope={desk.views.scope} loading={desk.views.loading} error={desk.views.error} nowMs={nowMs} onRetry={() => void desk.reloadViews()} />
      </main>

      {pinFor && (
        <MapPickerDialog side={pinFor} value={pinFor === "pickup" ? trip.pickup : trip.drop} startNear={pinFor === "drop" ? trip.pickup : null}
          saved={pinFor === "pickup" ? data.pickups : data.drops}
          onChange={(p) => pickPoint(pinFor, p, p?.name || p?.address || "")} onClose={() => setPinFor(null)} />
      )}

      {quotationFor && quotationBase() ? <QuotationDialog base={quotationBase()!} onClose={() => setQuotationFor(null)} /> : null}

      {rentalOpen && <RentalDialog hours={trip.rentalHours ?? 1} onPick={(h) => { set({ rentalHours: h }); setRentalOpen(false); }} onClose={() => setRentalOpen(false)} />}

      {fuTarget && fuSnapshot && (
        <FollowUpDialog customers={customerRows} initialMobile={callerMobile} onSave={saveFollowUp} onClose={() => setFuTarget(null)}
          summary={`${fuSnapshot.route} • ${fuTarget.line.vehicle} (${fuTarget.line.manual ? "Draft quote" : deskExtrasLabel(fuSnapshot)}) • ${formatINR(fuTarget.line.fare)}`} />
      )}

      {bookTarget && (
        <ConfirmBookingDialog target={bookTarget} customers={customerRows} onBooked={onBooked} onClose={() => setBookTarget(null)} />
      )}

      {revealTarget && (
        <RevealDialog caller={`${caller(revealTarget)} (${revealTarget.code}) • Reason logged to Master Admin`} onClose={() => setRevealTarget(null)}
          onReveal={async (category, note) => {
            const r = revealTarget;
            const res = await desk.reveal(r.id, category, note);
            setRevealed((m) => ({ ...m, [r.id]: res.phone }));
            const secs = Math.max(10, Number(res.revealSeconds) || 60);
            revealTimers.current.push(window.setTimeout(() => setRevealed((m) => { const n = { ...m }; delete n[r.id]; return n; }), secs * 1000));
            setRevealTarget(null);
            showToast(`Caller number revealed & logged (${caller(r)}) — hidden again in ${secs}s`);
          }} />
      )}

      {lostTarget && (
        <LostDialog caller={`${caller(lostTarget)} • ${lostTarget.route}`} onClose={() => setLostTarget(null)}
          onSave={async (reason) => {
            const r = lostTarget;
            const res = await desk.markLost(r.id, reason);
            setLostTarget(null);
            showToast(res.converted ? `Not changed: ${caller(r)} was already converted to booking ${res.bookingId ?? ""}`.trim() : `Marked ${caller(r)} as Lost (${reason})`);
          }} />
      )}

      {toast && (
        <div role={toast.tone === "error" ? "alert" : "status"}
          className={`fixed bottom-5 right-5 left-5 sm:left-auto z-50 sm:max-w-sm px-4 py-3 rounded-xl shadow-xl text-xs font-medium flex items-center gap-2.5 fade-slide-in text-white ${toast.tone === "error" ? "bg-red-700" : "bg-slate-900"}`}>
          {toast.tone === "error" ? <CircleAlert className="w-4 h-4 shrink-0" aria-hidden="true" /> : <BellRing className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
