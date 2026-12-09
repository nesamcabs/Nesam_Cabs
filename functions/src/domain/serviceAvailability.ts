// Services open for booking: an on/off switch for each service of each brand (settings/service_availability).
//
// A service that is OFF takes no new customer bookings or quotes on that brand's website and app. Bookings already made, trips
// on the road and the office's own phone bookings (Quick Fare, Bookings → New booking) are not affected.
// The record holds only what is CLOSED, so a service nobody has touched is open, and a new brand or service starts open.

export const SERVICE_KEYS = ['local', 'rental', 'oneway', 'roundtrip', 'multicity', 'airport'] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];

export const SERVICE_LABELS: Record<ServiceKey, string> = {
  local: 'Local',
  rental: 'Rental',
  oneway: 'One Way',
  roundtrip: 'Round Trip',
  multicity: 'Multicity',
  airport: 'Airport',
};

export const AVAILABILITY_BRANDS = ['nesam', 'people_taxi', 'onewaycarrentals'] as const;
export type AvailabilityBrand = (typeof AVAILABILITY_BRANDS)[number];

export const MESSAGE_MAX = 160;

export interface ServiceAvailability {
  /** The services switched OFF, for each brand. */
  closed: Record<AvailabilityBrand, ServiceKey[]>;
  /** What the customer reads for a closed service; empty uses the standard line. */
  messages: Partial<Record<ServiceKey, string>>;
  version: number;
}

export const emptyAvailability = (): ServiceAvailability => ({
  closed: { nesam: [], people_taxi: [], onewaycarrentals: [] },
  messages: {},
  version: 0,
});

const isKey = (v: unknown): v is ServiceKey => typeof v === 'string' && (SERVICE_KEYS as readonly string[]).includes(v);

/** Reads whatever is stored; anything unknown is ignored, so a bad record can never close a service by accident. */
export function parseServiceAvailability(raw: unknown): ServiceAvailability {
  const out = emptyAvailability();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  const closed = (r.closed && typeof r.closed === 'object' ? r.closed : {}) as Record<string, unknown>;
  for (const brand of AVAILABILITY_BRANDS) {
    const list = closed[brand];
    out.closed[brand] = Array.isArray(list) ? [...new Set(list.filter(isKey))] : [];
  }
  const messages = (r.messages && typeof r.messages === 'object' ? r.messages : {}) as Record<string, unknown>;
  for (const key of SERVICE_KEYS) {
    const m = messages[key];
    if (typeof m === 'string' && m.trim()) out.messages[key] = m.trim().slice(0, MESSAGE_MAX);
  }
  out.version = typeof r.version === 'number' && Number.isFinite(r.version) ? r.version : 0;
  return out;
}

export const isServiceClosed = (cfg: ServiceAvailability, brand: AvailabilityBrand, key: ServiceKey): boolean => cfg.closed[brand]?.includes(key) === true;

/**
 * Which of the six services a trip is. `name` is the engine's own label for it (domain/pricing serviceName):
 * Airport, Rental, Outstation or Local. A Round Trip is always Round Trip (unless it is an airport trip).
 */
export function serviceKeyOf(o: { tripType: string; multicity?: boolean; name: string }): ServiceKey {
  if (o.multicity) return 'multicity';
  if (o.name === 'Airport' || o.tripType === 'Airport Taxi') return 'airport';
  if (o.name === 'Rental' || o.tripType === 'Local Rental') return 'rental';
  if (o.tripType === 'Round Trip') return 'roundtrip';
  return o.name === 'Local' ? 'local' : 'oneway';
}

export const closedMessage = (cfg: ServiceAvailability, key: ServiceKey): string =>
  cfg.messages[key] || `${SERVICE_LABELS[key]} bookings are not available right now. Please try again later or call us.`;
