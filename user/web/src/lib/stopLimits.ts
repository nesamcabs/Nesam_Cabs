// The office's stops-a-day numbers (Admin → Rules & Limits), published for every visitor. The booking server checks the
// same ones (functions/src/domain/stopLimits.ts), so what the form offers is what can be booked.
import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/platform/firebase';

/** The most stops one booking may carry, however many days it lasts. */
const STOP_CEILING = 8;

export interface StopRules { oneWay: number; roundTrip: number; multicity: number }

/** In force until the office saves its own numbers (the server's usual values). */
const USUAL: StopRules = { oneWay: 3, roundTrip: 3, multicity: 3 };

const count = (v: unknown, min: number, usual: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= STOP_CEILING ? v : usual);

/** The most stops for a trip of this many days. */
export const stopLimit = (perDay: number, days = 1): number => Math.min(STOP_CEILING, perDay * Math.max(1, days));

export function useStopRules(): StopRules {
  const [rules, setRules] = useState(USUAL);
  useEffect(
    () =>
      onSnapshot(
        doc(db, 'public_content', 'booking_stops'),
        (s) => {
          const d = s.data();
          setRules({ oneWay: count(d?.oneWay, 0, USUAL.oneWay), roundTrip: count(d?.roundTrip, 0, USUAL.roundTrip), multicity: count(d?.multicity, 1, USUAL.multicity) });
        },
        () => setRules(USUAL),
      ),
    [],
  );
  return rules;
}
