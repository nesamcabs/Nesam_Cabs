import { BookingLink } from "../peek/BookingLink";
import GstinVerify from "../GstinVerify";
import { isGstinVerified } from "../../domain/gstin";
import { useEffect, useState } from "react";
import type { Booking } from "../../types";
import Icon from "../ui/Icon";
import InfoTip from "../ui/InfoTip";
import { paymentOf } from "../../domain/bookingFlow";
import { brandLabel, isActiveStatus, isBlockedStatus, joinCompanyGstin, offerFor, primaryBadge, statusLabel, type Row } from "../../domain/customerDirectory";
import { refDateTime } from "../../domain/officeStage";
import { fetchSavedPlaces } from "../../services/customerDirectoryService";
import { bookingPickupDate } from "../../utils/time";
import { CloseButton, Layer, useTitleId } from "./Layer";
import { cabChoices } from "./Dialogs";
import { PhoneLine, customerCodeOf, maskedEmailOf } from "./CustomerTable";
import { Chip, FIELD, type Tone } from "./Parts";
import { money as inr } from "../../utils/displayFormat";
import { displayName } from "../../utils/displayFormat";

export interface OfferState { ok: boolean; message: string }

export interface DrawerProps {
  row: Row;
  owned: Booking[];
  phone?: string;
  /** The full address, only while a logged reveal is open. */
  email?: string;
  cabs: string[];
  offer: OfferState;
  canReveal: boolean;
  canBook: boolean;
  canEdit: boolean;
  canSettle: boolean;
  onClose: () => void;
  onReveal: () => void;
  onBook: () => void;
  onStatement: () => void;
  onCopyStatement: () => void;
  onToggleBlock: () => void;
  onEdit: () => void;
  onRemind: () => void;
  onMarkPaid: () => void;
  onCoupon: () => void;
  onOffers: () => void;
  onSavePrefs: (p: { preferredCab: string; preferredDriver: string; notes: string }) => Promise<void>;
}

type Tab = "Trips" | "Bookings" | "Payments";
export function CustomerDrawer(p: DrawerProps) {
  const { row, owned } = p;
  const { c, s } = row;
  const titleId = useTitleId();
  const blocked = isBlockedStatus(c.status);
  const badge = primaryBadge(row);
  const initials = (c.name || "?").trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const brands = (c.brands ?? []).map(brandLabel);
  const offer = offerFor(row);
  const due = s.outstanding;

  const [tab, setTab] = useState<Tab>("Trips");
  const [places, setPlaces] = useState<{ state: "loading" | "ready" | "error"; list: { id: string; name: string; address: string }[] }>({ state: "loading", list: [] });
  useEffect(() => {
    let live = true;
    setPlaces({ state: "loading", list: [] });
    fetchSavedPlaces(c.id).then((r) => live && setPlaces({ state: "ready", list: r.places })).catch(() => live && setPlaces({ state: "error", list: [] }));
    return () => { live = false; };
  }, [c.id]);

  const [cab, setCab] = useState(c.preferredCab || "Any Cab");
  const [driver, setDriver] = useState(c.preferredDriver ?? "");
  const [note, setNote] = useState(c.notes ?? "");
  const [saving, setSaving] = useState(false);
  // The saved record wins when it changes (another save, a refresh); unsaved typing is kept while it does not.
  useEffect(() => { setCab(c.preferredCab || "Any Cab"); setDriver(c.preferredDriver ?? ""); setNote(c.notes ?? ""); }, [c.id, c.preferredCab, c.preferredDriver, c.notes]);
  const dirty = cab !== (c.preferredCab || "Any Cab") || driver.trim() !== (c.preferredDriver ?? "") || note.trim() !== (c.notes ?? "");

  const completed = owned.filter((b) => b.status === "Completed");
  const list = tab === "Trips" ? completed : owned;

  return (
    <Layer kind="drawer" title={`Customer profile, ${c.name}`} labelledBy={titleId} onClose={p.onClose}>
      {/* Name block sits in the middle; equal side padding keeps it centred with the close button on the right. */}
      <div className="relative px-14 py-4 border-b border-slate-100 flex items-center justify-center shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div aria-hidden="true" className="w-10 h-10 rounded-[12px] bg-crimson-50 text-crimson-800 font-bold text-sm flex items-center justify-center shrink-0">{initials || "?"}</div>
          <div className="min-w-0 text-center">
            <div className="flex items-center justify-center gap-2 min-w-0">
              <h2 id={titleId} className="text-sm leading-5 font-bold text-slate-900 truncate" title={c.name}>{displayName(c.name) || "Unnamed customer"}</h2>
              <Chip tone={badge.tone as Tone}>{badge.label}</Chip>
            </div>
            <p className="text-[11px] leading-4 text-slate-500 truncate text-center">{customerCodeOf(c)}{brands.length ? ` • ${brands.join(", ")}` : ""}</p>
          </div>
        </div>
        <div className="absolute right-5 inset-y-0 flex items-center">
          <CloseButton onClick={p.onClose} label="Close customer profile" />
        </div>
      </div>

      {/* One white sheet: actions, figures, details, coupon, addresses, preferences, history — parted by one grey line. */}
      <div className="cdp flex-1 overflow-y-auto">
        <div className="cdp-actions">
          <button type="button" onClick={p.onBook} disabled={!p.canBook || blocked} title={blocked ? "Unblock this customer to book" : !p.canBook ? "Your Staff ID does not include creating bookings" : undefined}
            className="cdp-btn cdp-btn--main"><Icon name="circle-plus" size={15} /><span>+ Book cab</span></button>
          {p.canEdit && <button type="button" onClick={p.onEdit} className="cdp-btn"><Icon name="pencil" size={14} /><span>Edit customer</span></button>}
          <button type="button" onClick={p.onToggleBlock} disabled={!p.canEdit} className="cdp-btn cdp-btn--danger">
            <Icon name={blocked ? "circle-check" : "ban"} size={14} /><span>{blocked ? "Unblock" : "Block rider"}</span>
          </button>
        </div>

        <div className="cdp-figs">
          <div><p>Bookings</p><strong>{s.total}</strong></div>
          <div><p>Completed</p><strong>{s.completed}</strong></div>
          <div><p>Total spend</p><strong>{inr(s.spend)}</strong></div>
          <div className={due > 0.004 ? "cdp-figs__due" : undefined}><p>Pending credit due</p><strong>{inr(due)}</strong></div>
        </div>
        {due > 0.004 && (
          <div className="cdp-due">
            <button type="button" onClick={p.onRemind} className="cdp-btn cdp-btn--sm" title="Copies a WhatsApp payment reminder; it is not sent">Copy WA reminder</button>
            {p.canSettle
              ? <button type="button" onClick={p.onMarkPaid} className="cdp-btn cdp-btn--sm">Mark paid</button>
              : <button type="button" onClick={p.onStatement} className="cdp-btn cdp-btn--sm" title="Settlement is recorded in accounts">Open statement</button>}
          </div>
        )}

        <section className="cdp-sec">
          <div className="cdp-head">
            <h3>Contact &amp; billing info</h3>
            {p.phone === undefined && (c.hasPhone !== false || !!maskedEmailOf(c)) && (
              <button type="button" onClick={p.onReveal} disabled={!p.canReveal} title={p.canReveal ? undefined : "Your Staff ID does not include viewing full numbers"} className="cdp-link"><Icon name="eye" size={13} /><span>View full number</span></button>
            )}
          </div>
          <dl className="cdp-facts">
            <div><dt>Mobile number</dt><dd><PhoneLine c={c} phone={p.phone} canReveal={p.canReveal} onReveal={p.onReveal} size="drawer" /></dd></div>
            <div><dt>Email address</dt><dd title={p.email}>{p.email || maskedEmailOf(c) || "Not supplied"}</dd></div>
            <div><dt>Home city &amp; lead source</dt><dd>{[c.city, c.leadSource].filter(Boolean).join(" • ") || "Not recorded"}</dd></div>
            <div><dt>GST / company</dt><dd>{joinCompanyGstin(c.company, c.gstin) || "Individual Rider"}
              <GstinVerify key={`${c.id}-${c.gstin}`} kind="customer" id={c.id} gstin={c.gstin} verified={!!(c as { gstinVerified?: boolean }).gstinVerified || isGstinVerified(c as never)} /></dd></div>
            {(!isActiveStatus(c.status) || s.paid > 0) && <div><dt>Status</dt><dd>{statusLabel(c.status)}{s.paid > 0 ? ` · paid ${inr(s.paid)}` : ""}</dd></div>}
          </dl>
        </section>

        <section className="cdp-sec cdp-offer">
          <Icon name="gift" size={16} className="cdp-offer__icon" />
          <h3>Loyalty &amp; repeat reward coupon</h3>
          <InfoTip title="Loyalty & repeat reward coupon" current={p.offer.ok ? `Copy the ₹${offer.amount} ${offer.code} loyalty discount message for WhatsApp` : p.offer.message} />
          {p.offer.ok
            ? <button type="button" onClick={p.onCoupon} className="cdp-btn cdp-btn--sm">Copy {offer.code} message</button>
            : <button type="button" onClick={p.onOffers} className="cdp-link">Open Offers &amp; Coupons</button>}
        </section>

        <section className={`cdp-sec${places.list.length ? "" : " cdp-inline"}`}>
          <div className="cdp-head"><h3>Saved pickup addresses</h3></div>
          {places.state === "loading" ? <p className="cdp-muted" role="status">Loading saved addresses…</p>
            : places.state === "error" ? <p className="cdp-muted" role="alert">Saved addresses could not be loaded.</p>
            : places.list.length === 0 ? <p className="cdp-muted">No saved pickup addresses.</p>
            : <ul className="cdp-places">{places.list.map((a) => (
              <li key={a.id}>
                <Icon name="map-pin" size={14} /><span>{a.name ? <strong>{displayName(a.name)} · </strong> : null}{a.address}</span>
              </li>
            ))}</ul>}
        </section>

        <form className="cdp-sec cdp-form" onSubmit={async (e) => { e.preventDefault(); if (!dirty || saving) return; setSaving(true); try { await p.onSavePrefs({ preferredCab: cab === "Any Cab" ? "" : cab, preferredDriver: driver.trim(), notes: note.trim() }); } finally { setSaving(false); } }}>
          <div className="cdp-form__pair">
            <div>
              <label htmlFor="cd-d-cab" className="cdp-label">Preferred cab</label>
              <select id="cd-d-cab" value={cab} disabled={!p.canEdit} onChange={(e) => setCab(e.target.value)} className={`${FIELD} px-2.5`}>{cabChoices(p.cabs, cab).map((x) => <option key={x}>{x}</option>)}</select>
            </div>
            <div>
              <label htmlFor="cd-d-driver" className="cdp-label">Preferred driver</label>
              <input id="cd-d-driver" maxLength={60} value={driver} disabled={!p.canEdit} onChange={(e) => setDriver(e.target.value)} placeholder="e.g., Murugan S" className={FIELD} />
            </div>
          </div>
          <div>
            <label htmlFor="cd-d-note" className="cdp-label">Admin note &amp; special instructions</label>
            <input id="cd-d-note" maxLength={300} value={note} disabled={!p.canEdit} onChange={(e) => setNote(e.target.value)} placeholder="e.g., 5 AM airport pickup" className={FIELD} />
          </div>
          {/* Save appears only when something has been changed. */}
          {(dirty || saving) && <div className="cdp-form__save"><button type="submit" disabled={!p.canEdit || saving} className="cdp-btn cdp-btn--main cdp-btn--sm">{saving ? "Saving…" : "Save"}</button></div>}
          {!p.canEdit && <p className="cdp-muted">Your Staff ID does not include editing customers.</p>}
        </form>

        <section className="cdp-sec">
          <div className="cdp-head">
            <h3>{tab === "Trips" ? "Completed & recent trips" : tab === "Bookings" ? "All bookings" : "Payments"}</h3>
          </div>
          <div role="tablist" aria-label="Booking history" className="cdp-tabs">
            {(["Trips", "Bookings", "Payments"] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className="cdp-tab">{t === "Trips" ? "Completed trips" : t === "Bookings" ? "All bookings" : "Payments"}</button>
            ))}
          </div>
          <div className="cdp-list" role="tabpanel">
            {list.length === 0 ? <p className="cdp-muted">{tab === "Trips" ? "No completed trips recorded yet." : tab === "Bookings" ? "No bookings yet." : "No payments recorded."}</p> : list.map((b) => {
              const pay = paymentOf(b);
              return (
                <div key={b.id} className="cdp-trip">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 break-words">{displayName(b.pickup)} → {displayName(b.drop)}</p>
                    <p className="text-[11px] text-slate-500 break-words">
                      <BookingLink id={b.id}>{b.bookingId || b.id}</BookingLink> • {refDateTime(bookingPickupDate(b)) || "Date not recorded"} • {b.vehicleCategory || b.vehicle || "Vehicle not recorded"}
                      {tab === "Bookings" ? ` • ${b.status}` : ""}
                      {tab === "Payments" ? ` • ${pay.status} · paid ${inr(pay.totalPaid)} · balance ${inr(pay.balanceDue)}` : ""}
                    </p>
                  </div>
                  <span className={`font-semibold shrink-0 ${tab === "Payments" && pay.balanceDue > 0 ? "text-amber-700" : "text-emerald-700"}`}>{inr(tab === "Payments" ? pay.balanceDue || pay.totalPaid : pay.amountDue)}</span>
                </div>
              );
            })}
          </div>
          <div className="cdp-statements">
            <button type="button" onClick={p.onCopyStatement} className="cdp-link"><Icon name="file-text" size={13} /><span>Copy statement</span></button>
            <button type="button" onClick={p.onStatement} className="cdp-link"><Icon name="file-text" size={13} /><span>Full account statement</span></button>
          </div>
        </section>
      </div>
    </Layer>
  );
}
