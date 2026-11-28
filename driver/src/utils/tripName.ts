// The trip names a duty is shown with, in the order they are listed: Local, Rental, One Way, Round Trip, Multicity, Airport.
// Display only — stored values ("Local Rental", "Airport Taxi", ...) and the rules that read them stay as they are.
const ORDER = ['Local', 'Rental', 'One Way', 'Round Trip', 'Multicity', 'Airport'];
/** The six trip types, in that order. */
export const TRIP_NAMES: readonly string[] = ORDER;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function tripName(b: { tripType?: unknown; service?: unknown; tourType?: unknown; pricing?: { model?: unknown } | null }): string {
  const tripType = str(b.tripType);
  const service = str(b.service);
  const raw = `${tripType} ${service} ${str(b.tourType)}`.toLowerCase();
  // A Multicity tour is stored as a Round Trip through its cities, so it is recognised first.
  if (/multi/.test(raw)) return 'Multicity';
  if (/airport/.test(raw)) return 'Airport';
  if (/round/.test(raw)) return 'Round Trip';
  if (/rental|hour/.test(raw)) return 'Rental';
  // A pickup and drop inside one city is stored as a One Way trip named "Local".
  if (/local|pickup\s*(&|and)\s*drop/.test(raw) || str(b.pricing?.model) === 'local_pickup_drop') return 'Local';
  if (/one|drop|outstation/.test(raw)) return 'One Way';
  return tripType || service;
}

const rank = (name: string) => {
  const i = ORDER.indexOf(name);
  return i < 0 ? ORDER.length : i;
};
export const byTripOrder = (a: string, b: string) => rank(a) - rank(b);
