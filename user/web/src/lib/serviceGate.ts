// "Coming soon": the services a pickup at this place cannot be booked for, asked from the server (serviceAreaGate). It counts
// both office switches: a service switched off for the pickup's state (Master Settings → Service area) and one switched off
// for this brand (Services open for booking). The quote and the booking still refuse such a service on their own; this only
// lets the page show the "Coming soon" card before the rider fills anything in. A failure (offline, an older server) shows
// nothing, and the page works as before.
import { useEffect, useState } from 'react';
import { callFunction } from '@core/services/callables';

export type GateService = 'local' | 'rental' | 'oneway' | 'roundtrip' | 'multicity' | 'airport';
export interface ServiceGate { stateName: string; closed: GateService[] }

const BRAND = 'nesam';
const KEYS: readonly GateService[] = ['local', 'rental', 'oneway', 'roundtrip', 'multicity', 'airport'];
const memo = new Map<string, { at: number; gate: ServiceGate }>();
const KEEP_MS = 2 * 60_000;
let serverLacksIt = false;

async function askGate(at: { lat: number; lng: number; id?: string }): Promise<ServiceGate> {
  const r = await callFunction<{ pickup: { lat: number; lng: number; id?: string }; brand: string }, { stateName?: unknown; closed?: unknown }>(
    'serviceAreaGate', { pickup: { lat: at.lat, lng: at.lng, ...(at.id ? { id: at.id } : {}) }, brand: BRAND }, 15000);
  const closed = Array.isArray(r?.closed) ? KEYS.filter((k) => (r.closed as unknown[]).includes(k)) : [];
  return { stateName: typeof r?.stateName === 'string' ? r.stateName : '', closed };
}

/** The gate for this pickup: `null` until it is known, or when it cannot be asked. About 100 m steps, so a small pin move does not ask again. */
export function useServiceGate(place: { lat: number; lng: number; id?: string } | null, enabled = true): ServiceGate | null {
  const lat = place ? Math.round(place.lat * 1000) / 1000 : null;
  const lng = place ? Math.round(place.lng * 1000) / 1000 : null;
  const id = place?.id && place.id !== 'pin' && !place.id.startsWith('pin') ? place.id : undefined;
  const key = lat === null || lng === null ? '' : `${lat},${lng}`;
  const [got, setGot] = useState<{ key: string; gate: ServiceGate } | null>(null);

  useEffect(() => {
    if (!enabled || !key || lat === null || lng === null || serverLacksIt) return undefined;
    const kept = memo.get(key);
    if (kept && Date.now() - kept.at < KEEP_MS) { setGot({ key, gate: kept.gate }); return undefined; }
    let live = true;
    // Waits a moment while the pin is being dragged.
    const timer = window.setTimeout(() => {
      askGate({ lat, lng, id })
        .then((gate) => { memo.set(key, { at: Date.now(), gate }); if (live) setGot({ key, gate }); })
        .catch((e: unknown) => { if ((e as { code?: string })?.code === 'functions/not-found') serverLacksIt = true; });
    }, 350);
    return () => { live = false; window.clearTimeout(timer); };
  }, [enabled, key, lat, lng, id]);

  return enabled && got && got.key === key ? got.gate : null;
}
