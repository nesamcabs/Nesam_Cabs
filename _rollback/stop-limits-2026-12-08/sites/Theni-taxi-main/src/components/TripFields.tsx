import { useEffect, type MouseEvent } from 'react';
import { LocationField } from '@/components/LocationField';
import type { GeoPlace } from '@core/types';
import { defaultScheduledAt, MAX_STOPS, MAX_TRIP_DAYS, roundTripEnd, type BookingDraft } from '@/lib/bookingDraft';

/** Rental hours offered, 1 to 10, on a strip that slides sideways. Tapping the chosen one again returns to the shortest available. */
const RENTAL_HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function openPicker(e: MouseEvent<HTMLInputElement>) {
  try {
    e.currentTarget.showPicker();
  } catch {
    /* older browsers open their own picker on tap */
  }
}

/** Pickup, drop, date and time, laid out as on People Taxi. Used by the home card and the booking page. */
export function TripFields({ idPrefix, draft, onChange, addingStop = false, onAddingStop }: { idPrefix: string; draft: BookingDraft; onChange: (patch: Partial<BookingDraft>) => void; /** A stop box is open and empty until a place is picked (kept by the page, shared by both parts of the form). */ addingStop?: boolean; onAddingStop?: (open: boolean) => void }) {
  const showStops = draft.tripType === 'Round Trip';
  const swap = (
    <button type="button" className={showStops ? 'ride-swap ride-swap--inline' : 'ride-swap'} aria-label="Swap pickup and drop" onClick={() => onChange({ pickup: draft.drop, drop: draft.pickup, stops: [...draft.stops].reverse() })}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 4v16M4 16l4 4 4-4M16 20V4M12 8l4-4 4 4" />
      </svg>
    </button>
  );
  const [day = '', time = ''] = draft.scheduledAt.split('T');
  const when = new Date(draft.scheduledAt);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const dayTag = day === dayKey(new Date()) ? 'Today' : day === dayKey(tomorrow) ? 'Tomorrow' : '';

  return (
    <div className="ride-fields">
      <div className={showStops && (draft.stops.length > 0 || addingStop) ? 'ride-places ride-places--stops' : 'ride-places'}>
        <div className="ride-place ride-place--from">
          <LocationField id={`${idPrefix}-pickup`} label="Pickup location" placeholder="City, area or landmark" value={draft.pickup} onChange={(p) => onChange({ pickup: p })} allowCurrentLocation locate />
        </div>
        {showStops ? draft.stops.map((stop, i) => (
          <StopRow key={`${stop.id}-${i}`} idPrefix={idPrefix} n={i + 1} place={stop} onPick={(p) => onChange({ stops: draft.stops.map((s, k) => (k === i ? p : s)) })} onRemove={() => onChange({ stops: draft.stops.filter((_, k) => k !== i) })} />
        )) : null}
        {showStops && addingStop ? (
          <StopRow idPrefix={idPrefix} n={draft.stops.length + 1} place={null} onPick={(p) => { onChange({ stops: [...draft.stops, p] }); onAddingStop?.(false); }} onRemove={() => onAddingStop?.(false)} />
        ) : null}
        {showStops ? (
          <div className="ride-tools">
            {draft.stops.length < MAX_STOPS && !addingStop ? (
              <button type="button" className="ride-add-stop" onClick={() => onAddingStop?.(true)}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                Add stop
              </button>
            ) : <span />}
            {swap}
          </div>
        ) : null}
        <div className="ride-place ride-place--to">
          <LocationField id={`${idPrefix}-drop`} label="Drop location" placeholder="City, area or landmark" value={draft.drop} onChange={(p) => onChange({ drop: p })} allowCurrentLocation locate />
        </div>
        {!showStops ? swap : null}
      </div>

      <div className="ride-when">
        <label className="ride-cell">
          {dayTag ? <em>{dayTag}</em> : null}
          <span>Pickup date</span>
          <strong>{`${pad(when.getDate())}-${pad(when.getMonth() + 1)}-${when.getFullYear()}`}</strong>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M8 3v4M16 3v4" />
          </svg>
          <input type="date" aria-label="Pickup date" value={day} min={defaultScheduledAt().slice(0, 10)} onClick={openPicker} onChange={(e) => e.target.value && onChange({ scheduledAt: `${e.target.value}T${time}` })} />
        </label>
        <label className="ride-cell">
          <span>Pickup time</span>
          <strong>{when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</strong>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2" />
          </svg>
          <input type="time" aria-label="Pickup time" value={time} onClick={openPicker} onChange={(e) => e.target.value && onChange({ scheduledAt: `${day}T${e.target.value}` })} />
        </label>
      </div>
    </div>
  );
}

/** Round trip: how many days it lasts, chosen with − and +. The trip ends on the last day, so no return date is asked. */
function TripDays({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  return (
    <div className="ride-cell ride-cell--center ride-days">
      <span>Trip days</span>
      <div className="ride-days__step">
        <button type="button" aria-label="One day less" disabled={days <= 1} onClick={() => onChange(days - 1)}>&minus;</button>
        <strong aria-live="polite">{days} {days === 1 ? "day" : "days"}</strong>
        <button type="button" aria-label="One day more" disabled={days >= MAX_TRIP_DAYS} onClick={() => onChange(days + 1)}>+</button>
      </div>
    </div>
  );
}

/** One stop on the way, with its number and a remove button. */
function StopRow({ idPrefix, n, place, onPick, onRemove }: { idPrefix: string; n: number; place: GeoPlace | null; onPick: (p: GeoPlace) => void; onRemove: () => void }) {
  return (
    <div className="ride-stop">
      <span className="ride-stop__pin" aria-hidden="true">{n}</span>
      <LocationField id={`${idPrefix}-stop-${n}`} label={`Stop ${n}`} placeholder="City, area or landmark" value={place} onChange={onPick} />
      <button type="button" className="ride-stop__remove" aria-label={`Remove stop ${n}`} onClick={onRemove}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
  );
}

/** The one extra field some trip types need: return time, rental package or flight number. */
export function TripExtras({ idPrefix, draft, onChange, addingStop = false, onAddingStop }: { idPrefix: string; draft: BookingDraft; onChange: (patch: Partial<BookingDraft>) => void; /** A stop box is open and empty until a place is picked (kept by the page, shared by both parts of the form). */ addingStop?: boolean; onAddingStop?: (open: boolean) => void }) {
  // The end of a round trip follows the pickup day and the days chosen.
  const round = draft.tripType === 'Round Trip';
  const end = roundTripEnd(draft.scheduledAt, draft.tripDays);
  useEffect(() => { if (round && draft.tripEndAt !== end) onChange({ tripEndAt: end }); }, [round, end]); // eslint-disable-line react-hooks/exhaustive-deps
  if (round) {
    return (
      <>
        <TripDays days={draft.tripDays} onChange={(tripDays) => onChange({ tripDays })} />
      </>
    );
  }
  if (draft.tripType === 'Local Rental') {
    return (
      <div className="rent-dur">
        <div className="rent-dur__head">
          <span className="rent-dur__label" id={`${idPrefix}-rental-label`}>Rental duration</span>
          <span className={draft.rentalHours ? 'rent-dur__pick' : 'rent-dur__pick is-empty'}>
            {draft.rentalHours ? (draft.rentalHours === 1 ? '1 hour' : `${draft.rentalHours} hours`) : 'Shortest available'}
          </span>
        </div>
        <div className="rent-dur__strip" role="radiogroup" aria-labelledby={`${idPrefix}-rental-label`}>
          {RENTAL_HOURS.map((h) => (
            <button key={h} type="button" role="radio" aria-checked={draft.rentalHours === h} aria-label={h === 1 ? '1 hour' : `${h} hours`} className={draft.rentalHours === h ? 'rent-dur__opt is-on' : 'rent-dur__opt'} onClick={() => onChange({ rentalHours: draft.rentalHours === h ? null : h })}>
              <strong>{h}</strong>
              <small>{h === 1 ? 'hr' : 'hrs'}</small>
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (draft.tripType === 'Airport Taxi') {
    return (
      <div className="field">
        <label htmlFor={`${idPrefix}-flight`}>Flight number (optional)</label>
        <input id={`${idPrefix}-flight`} type="text" placeholder="e.g. 6E 234" value={draft.flight} onChange={(e) => onChange({ flight: e.target.value })} />
      </div>
    );
  }
  return null;
}

export function FindCabIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 13l1.5-4.5A2 2 0 0 1 8.4 7h7.2a2 2 0 0 1 1.9 1.5L19 13m-14 0v5h2v-2h10v2h2v-5m-14 0h14M10 7V4h4v3M7.5 14.5h.01M16.5 14.5h.01" />
    </svg>
  );
}
