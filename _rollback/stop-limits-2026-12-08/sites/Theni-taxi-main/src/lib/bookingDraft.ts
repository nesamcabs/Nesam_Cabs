import type { GeoPlace, TripType } from '@core/types';
import { scheduleProblem } from '@core/utils/bookingRules';

export interface BookingDraft {
  tripType: TripType;
  pickup: GeoPlace | null;
  drop: GeoPlace | null;
  scheduledAt: string;
  tripEndAt: string | null;
  /** Round trip: how many days it lasts; the end is worked out from this (no return date is asked). */
  tripDays: number;
  rentalHours: number | null;
  flight: string;
  /** Round trip: places to visit on the way, in order (up to MAX_STOPS). */
  stops: GeoPlace[];
}

export const MAX_STOPS = 8;
export const MAX_TRIP_DAYS = 30;

/** A round trip ends on its last day at 11:45 PM (the day packages end); a late pickup that is past that ends the next morning. */
export function roundTripEnd(scheduledAt: string, days: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const at = (offset: number, time: string) => {
    const x = new Date(scheduledAt.slice(0, 10) + 'T12:00');
    x.setDate(x.getDate() + offset);
    return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${time}`;
  };
  const end = at(days - 1, '23:45');
  return end > scheduledAt ? end : at(days, '00:00');
}

const KEY = 'theni_taxi_booking_draft_v1';

export function defaultScheduledAt(): string {
  const d = new Date(Date.now() + 45 * 60000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function emptyDraft(): BookingDraft {
  return { tripType: 'One Way', pickup: null, drop: null, scheduledAt: defaultScheduledAt(), tripEndAt: null, tripDays: 1, rentalHours: null, flight: '', stops: [] };
}

/** What stops this trip from being searched, or '' when it is ready. */
export function tripProblem(draft: BookingDraft): string {
  if (!draft.pickup || !draft.drop) return 'Choose both pickup and drop locations.';
  if (draft.pickup.id === draft.drop.id && draft.pickup.lat === draft.drop.lat) return 'Pickup and drop can’t be the same place.';
  const pickupTime = new Date(draft.scheduledAt);
  const problem = scheduleProblem(pickupTime);
  if (problem) return problem;
  if (draft.tripType === 'Round Trip' && (!draft.tripEndAt || new Date(draft.tripEndAt) <= pickupTime)) return 'Choose how many days your round trip lasts.';
  if (draft.tripType === 'Round Trip') {
    const points = [draft.pickup, ...draft.stops, draft.drop];
    if (points.some((p, i) => i > 0 && p.id === points[i - 1]!.id && p.lat === points[i - 1]!.lat)) return 'Two places next to each other on the trip can’t be the same.';
  }
  return '';
}

export function readDraft(): BookingDraft {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return emptyDraft();
    const parsed = JSON.parse(raw) as Partial<BookingDraft>;
    return { ...emptyDraft(), ...parsed, tripDays: Math.min(MAX_TRIP_DAYS, Math.max(1, Math.round(Number(parsed.tripDays) || 1))), stops: Array.isArray(parsed.stops) ? parsed.stops.slice(0, MAX_STOPS) : [] };
  } catch {
    return emptyDraft();
  }
}

export function writeDraft(draft: BookingDraft): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    /* storage blocked — the draft simply isn't remembered across a refresh */
  }
}

export function clearDraft(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
