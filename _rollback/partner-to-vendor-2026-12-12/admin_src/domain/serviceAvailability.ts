// Services open for booking: an on/off switch for each service of each brand (settings/service_availability).
// Mirrors functions/src/domain/serviceAvailability.ts, which decides on the server; this copy only draws the switches.
// The record holds only what is CLOSED, so a service nobody has touched is open.

export const SERVICE_KEYS = ["local", "rental", "oneway", "roundtrip", "multicity", "airport"] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];

export const SERVICE_LABELS: Record<ServiceKey, string> = {
  local: "Local",
  rental: "Rental",
  oneway: "One Way",
  roundtrip: "Round Trip",
  multicity: "Multicity",
  airport: "Airport",
};

/** What each service is, for the line under its name. */
export const SERVICE_ABOUT: Record<ServiceKey, string> = {
  local: "Pickup & drop inside a city",
  rental: "Hourly rental with a driver",
  oneway: "Outstation, one direction",
  roundtrip: "Outstation, there and back",
  multicity: "Tour through several cities",
  airport: "Airport pickup or drop",
};

export const BRANDS = ["nesam", "people_taxi", "onewaycarrentals"] as const;
export type Brand = (typeof BRANDS)[number];
export const BRAND_NAMES: Record<Brand, string> = { nesam: "NESAM", people_taxi: "People Taxi", onewaycarrentals: "One Way Car Rentals" };

export const MESSAGE_MAX = 160;

export interface ServiceAvailability {
  closed: Record<Brand, ServiceKey[]>;
  messages: Partial<Record<ServiceKey, string>>;
  version: number;
}

export const emptyAvailability = (): ServiceAvailability => ({ closed: { nesam: [], people_taxi: [], onewaycarrentals: [] }, messages: {}, version: 0 });

const isKey = (v: unknown): v is ServiceKey => typeof v === "string" && (SERVICE_KEYS as readonly string[]).includes(v);

export function parseAvailability(raw: unknown): ServiceAvailability {
  const out = emptyAvailability();
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  const closed = (r.closed && typeof r.closed === "object" ? r.closed : {}) as Record<string, unknown>;
  for (const brand of BRANDS) out.closed[brand] = Array.isArray(closed[brand]) ? [...new Set((closed[brand] as unknown[]).filter(isKey))] : [];
  const messages = (r.messages && typeof r.messages === "object" ? r.messages : {}) as Record<string, unknown>;
  for (const key of SERVICE_KEYS) if (typeof messages[key] === "string" && (messages[key] as string).trim()) out.messages[key] = (messages[key] as string).trim().slice(0, MESSAGE_MAX);
  out.version = typeof r.version === "number" && Number.isFinite(r.version) ? r.version : 0;
  return out;
}

/** Turns one service on or off for the chosen brands; the other switches stay as they are. */
export function setOpen(cfg: ServiceAvailability, key: ServiceKey, brands: readonly Brand[], open: boolean): ServiceAvailability {
  const closed = { ...cfg.closed };
  for (const brand of brands) {
    const without = closed[brand].filter((k) => k !== key);
    closed[brand] = open ? without : [...without, key].sort((a, b) => SERVICE_KEYS.indexOf(a) - SERVICE_KEYS.indexOf(b));
  }
  return { ...cfg, closed };
}

export const isOpen = (cfg: ServiceAvailability, brand: Brand, key: ServiceKey): boolean => !cfg.closed[brand].includes(key);

/** How many switches are OFF in `now` that were ON in `saved` (what pressing Save will switch off). */
export function newlyClosed(saved: ServiceAvailability, now: ServiceAvailability): number {
  let n = 0;
  for (const brand of BRANDS) for (const key of SERVICE_KEYS) if (isOpen(saved, brand, key) && !isOpen(now, brand, key)) n += 1;
  return n;
}

export const sameAvailability = (a: ServiceAvailability, b: ServiceAvailability): boolean =>
  JSON.stringify([a.closed, a.messages]) === JSON.stringify([b.closed, b.messages]);
