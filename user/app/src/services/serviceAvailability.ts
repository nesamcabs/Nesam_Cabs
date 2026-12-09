// Services the office has switched off for booking (Admin → Master Settings → Service area → Services open).
// Read live from public_config/service_availability. The server refuses a closed service on its own; this only lets the
// booking page grey the tab out first, with the office's own line.
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';

export type ClosedService = 'local' | 'rental' | 'oneway' | 'roundtrip' | 'multicity' | 'airport';
export interface ClosedServices { closed: ClosedService[]; messages: Partial<Record<ClosedService, string>> }
export const NONE_CLOSED: ClosedServices = { closed: [], messages: {} };

const KEYS: ClosedService[] = ['local', 'rental', 'oneway', 'roundtrip', 'multicity', 'airport'];
const LABEL: Record<ClosedService, string> = { local: 'Local', rental: 'Rental', oneway: 'One Way', roundtrip: 'Round Trip', multicity: 'Multicity', airport: 'Airport' };

/** What the customer reads for a closed service: the office's line, or a plain one. */
export const closedLine = (c: ClosedServices, key: ClosedService): string =>
  c.messages[key] || `${LABEL[key]} bookings are not available right now. Please try again later or call us.`;

/** The services closed for this brand, live; nothing is closed when the record is missing or cannot be read. */
export function subscribeToClosedServices(brand: string, cb: (c: ClosedServices) => void): () => void {
  return onSnapshot(
    doc(db, 'public_config', 'service_availability'),
    (snap) => {
      const d = snap.exists() ? snap.data() : undefined;
      const list = d?.closed?.[brand];
      const messages: ClosedServices['messages'] = {};
      for (const k of KEYS) if (typeof d?.messages?.[k] === 'string' && d.messages[k].trim()) messages[k] = d.messages[k].trim();
      cb({ closed: Array.isArray(list) ? KEYS.filter((k) => list.includes(k)) : [], messages });
    },
    () => cb(NONE_CLOSED),
  );
}
