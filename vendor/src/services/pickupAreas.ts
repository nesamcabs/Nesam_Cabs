// The name of a pickup the customer only pinned on the map. The duty carries the pin's position, so its area name is asked from
// the booking server's map lookup (reverseGoogleGeocode, the same one the customer apps use) and shown in place of the pin.
// Each position is asked once; a failed lookup is tried again after a few minutes.
import { callFunction } from './callables';
import { PICKUP_PIN, areaName, pickupLabel } from '../components/kit/format';

export interface PinPickup {
  address: string;
  lat?: unknown;
  lng?: unknown;
}

const RETRY_MS = 5 * 60_000;
/** The most positions looked up for one list. */
const MAX_PER_LIST = 15;
const found = new Map<string, string>();
const failedAt = new Map<string, number>();
const asking = new Map<string, Promise<boolean>>();

const pinOf = (p: PinPickup): { key: string; lat: number; lng: number } | null =>
  p.address === PICKUP_PIN && typeof p.lat === 'number' && typeof p.lng === 'number' ? { key: `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`, lat: p.lat, lng: p.lng } : null;

/** True when a name was learned. Never throws. */
function lookUp(pin: { key: string; lat: number; lng: number }): Promise<boolean> {
  const running = asking.get(pin.key);
  if (running) return running;
  const job = (async () => {
    try {
      const res = await callFunction<{ lat: number; lng: number }, { place?: { name?: string; address?: string } }>('reverseGoogleGeocode', { lat: pin.lat, lng: pin.lng }, 15000);
      const name = areaName(res?.place?.address ?? '') || pickupLabel(res?.place?.name ?? '');
      if (name && name !== PICKUP_PIN) {
        found.set(pin.key, name);
        return true;
      }
    } catch {
      // Left as a pin; the Map button still opens the spot.
    }
    failedAt.set(pin.key, Date.now());
    return false;
  })().finally(() => asking.delete(pin.key));
  asking.set(pin.key, job);
  return job;
}

/**
 * Publishes the list at once (with any names already known), and again when the names of its other pinned pickups arrive,
 * unless a newer list has taken its place by then.
 */
export function emitWithPickupAreas<T>(items: T[], pickupOf: (item: T) => PinPickup, named: (item: T, area: string) => T, emit: (items: T[]) => void, isCurrent: () => boolean): void {
  const withNames = () => items.map((item) => {
    const pin = pinOf(pickupOf(item));
    const area = pin ? found.get(pin.key) : undefined;
    return area ? named(item, area) : item;
  });
  emit(withNames());
  const now = Date.now();
  const unknown = items.map((item) => pinOf(pickupOf(item)))
    .filter((pin): pin is NonNullable<typeof pin> => !!pin && !found.has(pin.key) && now - (failedAt.get(pin.key) ?? 0) >= RETRY_MS)
    .slice(0, MAX_PER_LIST);
  if (!unknown.length) return;
  void Promise.all(unknown.map(lookUp)).then((learned) => {
    if (learned.some(Boolean) && isCurrent()) emit(withNames());
  });
}
