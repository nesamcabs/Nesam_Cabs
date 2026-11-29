import { serviceLabel } from "../../domain/serviceNames";
import DateTime12Input from "../DateTime12Input";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import type { Booking, Driver, MarketplaceTrip, Vehicle, Vendor } from "../../types";
import { Modal } from "../Feedback";
import { Button, Icon } from "../ui";
import { assignDriver, publishToMarketplace } from "../../services/bookingOpsService";
import { awardBid, rejectBid } from "../../services/marketplaceService";
import { ActionError } from "../../services/callables";
import { db } from "../../services/firebase";
import type { OfficeData } from "../../hooks/useOfficeData";
import { fareOf, refDateTime, routeLabel, rupee, suggestedPayoutOf, tripTypeOf } from "../../domain/officeStage";
import { requestedFuelOf } from "../../domain/fuel";
import {
  AUDIENCE_LABEL, BID_CEILING_FACTOR, BID_CLOSE_BEFORE_PICKUP_MINUTES, BID_INTERVAL_MINUTES, BID_STEP_PERCENT, DEFAULT_DUTY_TERMS, DUTY_TERM_CHOICES, DUTY_TERM_ITEMS,
  autoPublishNotice, autoPublishOf, dutyTermsSummary, payoutRequestOf, payoutText, samePayout, type DutyTermKey, type OfferAudience,
} from "../../domain/publishing";
import { bookingPickupDate, isoDateIST, toDate } from "../../utils/time";

const code = (b: Booking) => b.bookingId || b.id;
const errText = (e: unknown, fallback: string) => (e instanceof ActionError || e instanceof Error ? e.message || fallback : fallback);

/**
 * Booking summary card at the top of every duty sheet: pickup, route, then trip type · vehicle class · requested fuel on one
 * line and the booking ID (`extra` adds a quieter line under them).
 */
export function DutyCard({ b, extra }: { b: Booking; extra?: ReactNode }) {
  const p = bookingPickupDate(b);
  return (
    <div className="ds-sheet-card">
      <span>{p ? refDateTime(p) : `${b.date} · ${b.time}`}</span>
      <strong>{routeLabel(b)}</strong>
      <p className="ds-sheet-trip">{serviceLabel(tripTypeOf(b))} · {b.vehicleCategory || b.vehicle} · Fuel: {requestedFuelOf(b)}</p>
      <small>Booking ID {code(b)}{extra ? <> · {extra}</> : null}</small>
    </div>
  );
}

function ErrorLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div role="alert" className="ds-error" style={{ margin: "0 0 14px" }}>
      <Icon name="circle-alert" />
      <span>{text}</span>
    </div>
  );
}

// ── Publish duty / Edit published payout ──────────────────────────────────

interface StoredTerms {
  items?: Partial<Record<DutyTermKey, string>>;
  receiptRequired?: boolean;
}

/** Local "YYYY-MM-DDTHH:mm" (India time) for a datetime-local input. */
function localInput(d: Date): string {
  const ist = new Date(d.getTime() + 330 * 60000);
  return ist.toISOString().slice(0, 16);
}
const fromLocalInput = (v: string) => (v ? new Date(Date.parse(`${v}:00Z`) - 330 * 60000) : null);

export function PublishDutyDrawer({ booking, market, edit, canSetPayout, onClose, onDone }: {
  booking: Booking;
  market?: MarketplaceTrip;
  /** Change the payout / mode of a duty that is already published. */
  edit?: boolean;
  canSetPayout: boolean;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const stored = ((booking as { dutyTerms?: StoredTerms }).dutyTerms ?? (market as { terms?: StoredTerms } | undefined)?.terms ?? {}) as StoredTerms;
  // The saved partner payout, exactly as the server reads it; a published duty starts from the amount it is open at.
  const suggested = suggestedPayoutOf(booking);
  const start = edit && market ? Number(market.offeredPayout) || 0 : suggested ?? 0;
  const fare = fareOf(booking);
  const pickup = bookingPickupDate(booking);
  // When Auto Publish could not finish, the drawer starts from the mode and audience it was meant to use.
  const waiting = edit ? null : autoPublishOf(booking);
  const planned = waiting && (waiting.state === "review" || waiting.state === "queued") ? waiting : null;
  const notice = edit ? null : autoPublishNotice(booking);
  const [mode, setMode] = useState<"fixed" | "bid">((edit ? market?.mode === "bid_review" : planned?.mode === "bid") ? "bid" : "fixed");
  const [amount, setAmount] = useState(payoutText(start));
  const [maximum, setMaximum] = useState(() => {
    if (market?.ceiling) return String(market.ceiling);
    if (!start) return "";
    const ceiling = Math.ceil(start * BID_CEILING_FACTOR);
    return String(fare > 0 ? Math.min(ceiling, Math.floor(fare)) : ceiling);
  });
  // Bidding closes 2 hours before the trip's pickup time unless the admin picks another time (never in the past).
  const [closes, setCloses] = useState(pickup ? localInput(new Date(Math.max(Date.now(), pickup.getTime() - BID_CLOSE_BEFORE_PICKUP_MINUTES * 60000))) : "");
  const [note, setNote] = useState("");
  const [items, setItems] = useState<Record<DutyTermKey, string>>(() => Object.fromEntries(DUTY_TERM_ITEMS.map(([k]) => [k, stored.items?.[k] ?? DEFAULT_DUTY_TERMS[k]])) as Record<DutyTermKey, string>);
  const [receipt, setReceipt] = useState(stored.receiptRequired !== false);
  // Who may take it. A published duty keeps the audience it was published with (the server does not change it on an edit).
  const [audience, setAudience] = useState<OfferAudience>(
    ((market as { audience?: OfferAudience } | undefined)?.audience) || (planned?.audience === "drivers" || planned?.audience === "vendors" ? planned.audience : "all"),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typed = Number(amount) || 0;
  const startNum = typed || start;
  const step = Math.round(startNum * BID_STEP_PERCENT) / 100;
  const overridden = suggested !== null && typed > 0 && !samePayout(typed, suggested);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const request = payoutRequestOf({ typed: amount, start, edit: !!edit, canSetPayout });
    if (request.kind === "error") return setError(request.message);
    const publishing = request.kind === "manual" ? request.amount : start;
    if (mode === "bid") {
      const ceiling = Number(maximum);
      if (!(ceiling > 0)) return setError("Enter the maximum payout.");
      if (publishing > 0 && !(ceiling > publishing)) return setError("Maximum payout must be above the starting payout.");
      if (fare > 0 && ceiling > fare) return setError("Maximum payout cannot exceed the customer fare.");
    }
    if (edit && note.trim().length < 5) return setError("Record the reason for changing a published payout.");
    const closeAt = fromLocalInput(closes);
    const cutoffMinutes = mode === "bid" && closeAt && pickup ? Math.max(0, Math.round((pickup.getTime() - closeAt.getTime()) / 60000)) : undefined;
    setBusy(true);
    setError(null);
    try {
      const r = await publishToMarketplace(booking.id, request.kind === "manual" ? request.amount : undefined, {
        mode: mode === "bid" ? "bid_review" : "accept_offer",
        ...(mode === "bid" ? { escalation: { enabled: true, ceiling: Number(maximum), stepPercent: BID_STEP_PERCENT, intervalMinutes: BID_INTERVAL_MINUTES } } : {}),
        ...(cutoffMinutes !== undefined ? { cutoffMinutes } : {}),
        // A first Publish never overwrites a publication that landed meanwhile (Auto Publish, another staff member).
        ...(edit ? (request.kind === "keep" ? { keepPayout: true } : {}) : { audience, republish: false }),
        // The extra-km rates are not asked for: the server takes them from the booking's saved tariff (Service & Fare Settings).
        terms: { items, receiptRequired: receipt },
        note: note.trim(),
      });
      onDone(r.duplicate ? "This duty is already being offered to priority partners. Nothing was changed."
        : edit ? "Published duty updated."
        : r.priority ? `Duty published at ${rupee(r.offeredPayout)} with priority: ${r.priority.groupSize} partner${r.priority.groupSize === 1 ? "" : "s"} have it for ${r.priority.firstStageSeconds} s, then every eligible partner.`
        : `Duty published at ${rupee(r.offeredPayout)}. ${r.partnersNotified} partner${r.partnersNotified === 1 ? "" : "s"} notified.`);
    } catch (err) {
      setError(errText(err, "The duty was not published."));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={edit ? "Edit published payout" : "Publish duty"}
      onClose={onClose}
      busy={busy}
      footNote="Customer fare stays unchanged"
      footer={<Button variant="primary" icon="send" type="submit" form="publish-duty-form" loading={busy}>{edit ? "Save payout" : "Publish duty"}</Button>}
    >
      <form id="publish-duty-form" onSubmit={submit} noValidate>
        <ErrorLine text={error} />
        <DutyCard b={booking} extra={<>Customer {booking.customer || "Not supplied"} · {booking.phone || "Not supplied"}</>} />
        {notice && (
          <div className="ds-alert mb-4" data-tone={notice.tone === "red" ? "bad" : "warn"} role="status">
            <Icon name="triangle-alert" />
            <span><strong>{notice.title}</strong> · {notice.detail}</span>
          </div>
        )}
        <div className="ds-seg ds-seg-mode mb-4" role="group" aria-label="Publication mode">
          <button type="button" aria-pressed={mode === "fixed"} onClick={() => setMode("fixed")}>{mode === "fixed" && <Icon name="check" size={14} />}Fixed payout</button>
          <button type="button" aria-pressed={mode === "bid"} onClick={() => setMode("bid")}>{mode === "bid" && <Icon name="check" size={14} />}Bidding</button>
        </div>
        <dl className="ds-facts mb-4" data-cols={edit ? 3 : overridden ? 2 : 1}>
          <div><dt>Suggested payout</dt><dd>{suggested === null ? "From the saved tariff when published" : rupee(suggested)}</dd></div>
          {edit && <div><dt>Published now</dt><dd>{rupee(start)}</dd></div>}
          {/* Named separately only when it is not simply the suggested amount. */}
          {(edit || overridden) && <div><dt>{mode === "bid" ? "Publish payout (start)" : "Publish payout"}</dt><dd>{startNum > 0 ? rupee(startNum) : "From the saved tariff"}{overridden ? " · office override" : ""}</dd></div>}
        </dl>
        <label className="ds-field mb-2">
          <span>Who can take it</span>
          <select className="ds-select" value={audience} disabled={edit} onChange={(e) => setAudience(e.target.value as typeof audience)}>
            <option value="all">Drivers and vendors</option>
            <option value="drivers">Drivers only (never shown to vendors)</option>
            <option value="vendors">Vendors only</option>
          </select>
        </label>
        {!edit && audience !== "vendors" && mode === "fixed" && (
          <p className="ds-note mb-4">Priority: when it is on for this service (Service &amp; Fare Settings → Driver priority), {audience === "all" ? "the best vendor, vendor driver and owner driver (then the next best, by group size) get it" : "the top drivers by priority score get it"} first for the set seconds, then everyone else eligible. Otherwise it opens to everyone eligible at once.</p>
        )}
        {mode === "fixed" ? (
          <>
            <label className="ds-field mb-2">
              <span>Publish payout · ₹</span>
              <input className="ds-input" type="number" min={1} max={1000000} step="any" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={!canSetPayout} style={{ fontSize: 17, fontWeight: 600, minHeight: 48 }} />
            </label>
            <p className="text-[12px] text-muted mb-4">
              The saved partner payout is used as it is. A changed amount is entered in whole rupees.
              {!canSetPayout && " Changing the payout needs finance access."}
            </p>
          </>
        ) : (
          <>
            <div className="ds-form-grid mb-3">
              <label className="ds-field"><span>Starting payout · ₹</span><input className="ds-input" type="number" min={1} step="any" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={!canSetPayout} /></label>
              <label className="ds-field"><span>Maximum payout · ₹</span><input className="ds-input" type="number" min={1} step={1} value={maximum} onChange={(e) => setMaximum(e.target.value)} /></label>
            </div>
            <p className="ds-note mb-3">
              <strong>Every 1 hour · +5% of starting payout</strong>
              <br />
              Hourly increment: {rupee(step)}. Stops at the maximum or when the duty is accepted.
            </p>
            <label className="ds-field mb-1">
              <span>Bidding closes · IST</span>
              <DateTime12Input value={closes} onChange={setCloses} />
            </label>
            <div className="flex gap-3 mb-3 text-[11px]">
              <button type="button" className="ds-link" onClick={() => setCloses(localInput(new Date(Date.parse(`${isoDateIST(new Date())}T${closes.slice(11) || "08:00"}:00Z`) - 330 * 60000)))}>Today</button>
              <button type="button" className="ds-link" onClick={() => setCloses(localInput(new Date(Date.parse(`${isoDateIST(new Date(Date.now() + 86400000))}T${closes.slice(11) || "08:00"}:00Z`) - 330 * 60000)))}>Tomorrow</button>
            </div>
            <p className="ds-note mb-4">Partners send bids. Choose the winning bid from View dispatch or Vendor bids. The customer fare is unchanged.</p>
          </>
        )}
        {edit ? (
          <label className="ds-field mb-3">
            <span>Reason for payout change</span>
            <input className="ds-input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        ) : null}
        <details className="ds-disclosure">
          <summary>Included / Extra terms<span className="ds-disclosure-note">{dutyTermsSummary(items, receipt)}</span></summary>
          <div className="ds-form-grid">
            {DUTY_TERM_ITEMS.map(([k, label]) => (
              <label key={k} className="ds-field">
                <span>{label}</span>
                <select className="ds-select" value={items[k]} onChange={(e) => setItems({ ...items, [k]: e.target.value })}>
                  {DUTY_TERM_CHOICES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
            ))}
          </div>
          <label className="ds-check mt-3">
            <input type="checkbox" checked={receipt} onChange={(e) => setReceipt(e.target.checked)} />
            Receipt required for actual expenses
          </label>
          <p className="text-[11px] text-faint mt-2">Saved with the duty. These rates and terms are frozen when a partner accepts.</p>
        </details>
      </form>
    </Modal>
  );
}

// ── Published duty (Manage) ───────────────────────────────────────────────

interface Bid {
  id: string;
  vendorId?: string;
  vendorName?: string;
  driverId?: string;
  driverName?: string;
  bidderType?: string;
  vendorCounterRate?: number | string;
  amount?: number | string;
  biddingNote?: string;
  status?: string;
  submittedAt?: unknown;
  createdAt?: unknown;
  validUntil?: unknown;
}
const bidTime = (b: Bid) => toDate((b.submittedAt ?? b.createdAt) as never)?.getTime() ?? 0;

export function PublishedDutyDrawer({ booking, market, onClose, onEditPayout, onAllocate, onDone }: {
  booking: Booking;
  market?: MarketplaceTrip;
  onClose: () => void;
  onEditPayout: () => void;
  onAllocate: () => void;
  onDone: (text: string) => void;
}) {
  const [bids, setBids] = useState<Bid[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(
    () => onSnapshot(
      collection(db, "marketplace_trips", booking.id, "bids"),
      (s) => { setLoadFailed(false); setBids(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Bid, "id">) })).sort((a, b) => bidTime(a) - bidTime(b))); },
      () => { setLoadFailed(true); setBids([]); },
    ),
    [booking.id],
  );
  const offerInfo = market as { audience?: OfferAudience; status?: string } | undefined;
  const offer = Number(market?.offeredPayout) || 0;
  const bidding = market?.mode === "bid_review" || Boolean(market?.escalation?.enabled);
  const max = market?.ceiling ?? (market?.escalation?.ceilingPaise ? market.escalation.ceilingPaise / 100 : undefined);
  const nextAt = toDate((market as { nextEscalationAt?: never } | undefined)?.nextEscalationAt);
  const act = async (id: string, kind: "award" | "reject") => {
    setBusy(id);
    setError(null);
    try {
      if (kind === "award") await awardBid(booking.id, id);
      else await rejectBid(booking.id, id);
      onDone(kind === "award" ? "Duty allocated at the selected bid." : "Bid declined.");
    } catch (e) {
      setError(errText(e, "The bid was not updated."));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal title="Published duty" onClose={onClose} busy={!!busy}>
      <ErrorLine text={error} />
      <DutyCard b={booking} />
      {offerInfo?.status === "Dispatching" && <p className="ds-note mb-4">Being offered to priority partners. See Booking details → Partner &amp; assignment → Dispatch history.</p>}
      <dl className="ds-facts mb-4" data-cols={3}>
        <div><dt>Current payout</dt><dd>{rupee(offer)}</dd></div>
        <div><dt>Maximum</dt><dd>{bidding && max ? rupee(max) : "Fixed"}</dd></div>
        <div><dt>Next increase</dt><dd>{market?.escalation?.enabled ? (nextAt ? refDateTime(nextAt) : "Within the hour") : "Not scheduled"}</dd></div>
      </dl>
      <div className="flex items-center gap-2 mb-5 flex-wrap">
        <span className="ds-badge" data-tone={bidding ? "amber" : "blue"}>{bidding ? "Bidding" : "Fixed payout"}</span>
        <span className="ds-badge" data-tone="neutral">To {AUDIENCE_LABEL[offerInfo?.audience ?? "all"]}</span>
        <Button size="sm" icon="pencil" onClick={onEditPayout}>Edit payout</Button>
        <Button size="sm" icon="user-round-check" onClick={onAllocate}>Office allocation</Button>
      </div>
      {bids === null ? (
        <p className="text-[12px] text-muted">Loading bids…</p>
      ) : loadFailed ? (
        <p className="ds-error" role="alert">Bids could not be loaded. Check your access and connection, then open this again.</p>
      ) : bids.length === 0 ? (
        <p className="ds-note">No bids received. Bids and their submission times appear here.</p>
      ) : (
        <ol className="grid gap-3">
          {bids.map((bid, i) => (
            <li key={bid.id} className="ds-panel ds-panel-pad">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <strong className="text-[13px] text-ink">{i + 1}. {bid.vendorName || bid.driverName || "Partner"}</strong>
                  <div className="text-[11px] text-faint">{bid.bidderType === "driver" ? "Driver" : "Vendor"} · {bid.vendorId || bid.driverId}</div>
                </div>
                <div className="text-right">
                  <strong className="text-[15px] text-ink">{rupee(Number(bid.vendorCounterRate ?? bid.amount) || 0)}</strong>
                  <div className="text-[11px] text-faint">Expected payout</div>
                </div>
              </div>
              <div className="text-[11px] text-muted mt-2">
                {bid.status === "Pending Review" ? "Waiting for your review" : bid.status} · Bid {refDateTime((bid.submittedAt ?? bid.createdAt) as never) || "time not recorded"}
                {bid.validUntil ? ` · Valid until ${refDateTime(bid.validUntil as never)}` : ""}
                {bid.biddingNote ? ` · “${bid.biddingNote}”` : ""}
              </div>
              {bid.status === "Pending Review" && (
                <div className="flex gap-2 mt-3">
                  <Button size="sm" variant="primary" loading={busy === bid.id} onClick={() => act(bid.id, "award")}>Allocate at this payout</Button>
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act(bid.id, "reject")}>Decline</Button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      <p className="text-[11px] text-faint mt-4">Payout steps</p>
      <p className="text-[12px] text-body">{rupee(Number(market?.startOffer ?? offer))} · {refDateTime((market as { publishedAt?: never } | undefined)?.publishedAt) || "—"} · Published</p>
    </Modal>
  );
}

// ── Assign on behalf (vendor → driver → vehicle → confirm) ────────────────

function driverBlock(d: Driver): string | null {
  const s = String(d.status || "");
  if (/reject/i.test(s)) return "Approval rejected";
  if (/suspend/i.test(s) || d.fleetStatus === "Suspended") return "ID suspended · office email verification and reactivation required";
  if (/inactive|deactiv/i.test(s) || d.fleetStatus === "Inactive") return "Vendor Drivers ID inactive";
  if (!/approved|active/i.test(s)) return "Driver document / verification hold";
  if (d.docStatus && !/verified|approved/i.test(d.docStatus)) return "Driver document / verification hold";
  return null;
}

function vehicleBlock(v: Vehicle, b: Booking): string | null {
  const need = (b.vehicleCategory || b.vehicle || "").toLowerCase();
  const has = (v.category || "").toLowerCase();
  if (need && has && need !== has) return `${b.vehicleCategory || b.vehicle} required`;
  const end = bookingPickupDate(b)?.getTime() ?? Date.now();
  const expiries = [v.insuranceExpiry, v.fitnessExpiry, v.permitExpiry].map((x) => (x ? Date.parse(x) : NaN)).filter((x) => Number.isFinite(x));
  if (expiries.some((x) => x < end + 86400000)) return "Document expires before trip ends";
  if (v.docStatus && !/verified|approved/i.test(v.docStatus)) return "Document renewal required";
  if (["Inactive", "Maintenance"].includes(v.status || "")) return "Vehicle not in service";
  return null;
}

export function AssignOnBehalfDrawer({ booking, data, agreedPayout, onClose, onDone }: {
  booking: Booking;
  data: OfficeData;
  /** Payout shown on the confirmation step. */
  agreedPayout: number | null;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const vendorFixed = booking.assignedVendorId || "";
  const [vendorId, setVendorId] = useState(vendorFixed);
  const [driverId, setDriverId] = useState(booking.assignedDriverId || "");
  const [vehicleId, setVehicleId] = useState(booking.assignedVehicleId || "");
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [reference, setReference] = useState("");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const vendors = useMemo(() => data.vendors.filter((v) => /approved|active/i.test(String(v.status))).sort((a, b) => (a.companyName || a.name || "").localeCompare(b.companyName || b.name || "")), [data.vendors]);
  const vendor: Vendor | undefined = data.vendorById.get(vendorId);
  const drivers = useMemo(() => data.drivers.filter((d) => (d.vendorId || "") === vendorId && vendorId), [data.drivers, vendorId]);
  const vehicles = useMemo(() => data.vehicles.filter((v) => (v.vendorId || "") === vendorId && vendorId), [data.vehicles, vendorId]);
  const driver = data.driverById.get(driverId);
  const vehicle = data.vehicleById.get(vehicleId);
  const licence = (d?: Driver) => d?.licenseNumber || d?.license || d?.phone || "";

  const next = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (step === 1) {
      if (!vendorId || !driverId) return setError("Choose vendor and driver.");
      const why = driver ? driverBlock(driver) : "Choose vendor and driver.";
      if (why) return setError(why);
      return setStep(2);
    }
    if (step === 2) {
      if (!vehicleId) return setError("Choose a vehicle.");
      const why = vehicle ? vehicleBlock(vehicle, booking) : "Choose a vehicle.";
      if (why) return setError(why);
      return setStep(3);
    }
    if (reference.trim().length < 3) return setError("Record the vendor request / call reference.");
    if (!checked) return setError("Review the payout details and tick the confirmation.");
    setBusy(true);
    try {
      await assignDriver({ bookingId: booking.id, driverId, vehicleId, reason: `Assigned on behalf of ${vendor?.companyName || vendor?.name || "vendor"} · ${reference.trim()}` });
      onDone(`${driver?.name || "Driver"} and ${vehicle?.vehicleNumber || "vehicle"} confirmed for ${code(booking)}.`);
    } catch (err) {
      setError(errText(err, "The assignment was not confirmed."));
      setBusy(false);
    }
  };

  const stepper = (
    <div className="ds-steps" aria-label="Steps">
      {(["Driver", "Vehicle", "Confirm"] as const).map((s, i) => (
        <span key={s} data-on={step === i + 1 ? "true" : undefined} data-done={step > i + 1 ? "true" : undefined}><b>{i + 1}</b>{s}</span>
      ))}
    </div>
  );

  return (
    <Modal
      title="Assign on behalf"
      onClose={onClose}
      busy={busy}
      footNote={step === 1 ? "Office assistance" : undefined}
      footer={
        <>
          {step > 1 && <Button onClick={() => { setError(null); setStep((step - 1) as 1 | 2); }} disabled={busy}>Back</Button>}
          <Button variant="primary" icon="arrow-right" type="submit" form="assign-behalf-form" loading={busy}>
            {step === 1 ? "Continue to vehicle" : step === 2 ? "Review assignment" : "Confirm assignment"}
          </Button>
        </>
      }
    >
      <form id="assign-behalf-form" onSubmit={next} noValidate>
        <ErrorLine text={error} />
        {stepper}
        <DutyCard b={booking} extra={`Payout ${rupee(agreedPayout)}`} />
        {step === 1 && (
          <>
            {vendorFixed ? (
              <div className="ds-note mb-4"><span className="block text-[11px] text-muted">Accepted vendor</span><strong>{vendor?.companyName || vendor?.name || booking.assignedVendorName} · {vendorFixed.slice(0, 12)}</strong></div>
            ) : (
              <label className="ds-field mb-4">
                <span>Vendor</span>
                <select className="ds-select" value={vendorId} onChange={(e) => { setVendorId(e.target.value); setDriverId(""); setVehicleId(""); }}>
                  <option value="">Choose vendor</option>
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.companyName || v.name} · {v.id.slice(0, 12)}</option>)}
                </select>
              </label>
            )}
            <label className="ds-field mb-3">
              <span>Driver</span>
              <select className="ds-select" value={driverId} onChange={(e) => { setDriverId(e.target.value); setVehicleId(data.driverById.get(e.target.value)?.assignedVehicleId || ""); }}>
                <option value="">Choose driver</option>
                {drivers.map((d) => {
                  const why = driverBlock(d);
                  return <option key={d.id} value={d.id} disabled={!!why}>{d.name} · {licence(d)}{why ? ` — ${why}` : ""}</option>;
                })}
              </select>
            </label>
          </>
        )}
        {step === 2 && (
          <label className="ds-field mb-3">
            <span>Vehicle</span>
            <select className="ds-select" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
              <option value="">Choose vehicle</option>
              {vehicles.map((v) => {
                const why = vehicleBlock(v, booking);
                return <option key={v.id} value={v.id} disabled={!!why}>{v.vehicleNumber || v.number} · {v.model || v.category}{why ? ` — ${why}` : ""}</option>;
              })}
            </select>
          </label>
        )}
        {step === 3 && (
          <>
            <dl className="ds-facts mb-4" data-cols={2}>
              <div><dt>Vendor</dt><dd>{vendor?.companyName || vendor?.name} · {vendorId.slice(0, 12)}</dd></div>
              <div><dt>Driver</dt><dd>{driver?.name} · {licence(driver)}</dd></div>
              <div><dt>Vehicle</dt><dd>{vehicle?.vehicleNumber || vehicle?.number} · {vehicle?.model || vehicle?.category}</dd></div>
              <div><dt>Agreed payout</dt><dd>{rupee(agreedPayout)}</dd></div>
            </dl>
            <div className="ds-note mb-4">
              <strong>Terms &amp; penalty</strong>
              <br />
              Toll, parking and state tax are extra at actuals unless the duty terms say otherwise. Only this confirmed driver and vehicle can operate the duty.
            </div>
            <label className="ds-field mb-3">
              <span>Vendor request / call reference</span>
              <input className="ds-input" maxLength={200} value={reference} onChange={(e) => setReference(e.target.value)} />
            </label>
            <label className="ds-check">
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
              I checked driver, vehicle, agreed payout, terms and penalty details.
            </label>
          </>
        )}
        <p className="text-[11px] text-faint mt-4">Linked, verified IDs only. Documents and schedule overlap are checked at final confirmation.</p>
      </form>
    </Modal>
  );
}
