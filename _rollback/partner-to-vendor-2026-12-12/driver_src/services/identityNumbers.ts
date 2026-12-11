// One number, one NESAM account (functions/src/identityNumbers.ts). The server decides; these only ask it and show its
// answer. A server that does not have the functions yet changes nothing here, so the app never gets stuck behind it.
import { useEffect, useState } from 'react';
import { ActionError, callFunction } from './callables';

export type NumberKind = 'licence' | 'plate' | 'aadhaar' | 'pan';
export type Numbers = Partial<Record<NumberKind, string>>;
type Side = 'driver' | 'vendor';

const compact = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Only a number that is complete is asked about. */
const COMPLETE: Record<NumberKind, RegExp> = {
  licence: /^[A-Z]{2}[A-Z0-9]{11,18}$/,
  plate: /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})$/,
  aadhaar: /^\d{12}$/,
  pan: /^[A-Z]{5}\d{4}[A-Z]$/,
};

export const TAKEN_MESSAGE: Record<NumberKind, string> = {
  licence: 'This licence is already registered with NESAM. Call the NESAM office.',
  plate: 'This vehicle number is already registered with NESAM. Call the NESAM office.',
  aadhaar: 'This Aadhaar is already registered with NESAM. Call the NESAM office.',
  pan: 'This PAN is already registered with NESAM. Call the NESAM office.',
};

/** The messages for the numbers someone else already holds, asked a moment after they are typed or scanned. */
export function useTakenNumbers(side: Side, numbers: Numbers): Numbers {
  const asked: Numbers = {};
  for (const [kind, value] of Object.entries(numbers) as [NumberKind, string][]) {
    if (value && COMPLETE[kind].test(compact(value))) asked[kind] = compact(value);
  }
  const key = JSON.stringify(asked);
  const [answer, setAnswer] = useState<{ key: string; taken: NumberKind[] }>({ key: '{}', taken: [] });
  useEffect(() => {
    if (key === '{}') return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      callFunction<Record<string, string>, { taken: NumberKind[] }>('checkIdentityNumbers', { side, ...(JSON.parse(key) as Record<string, string>) }, 15000)
        // No answer blocks nothing: saving is checked again by the server.
        .then((r) => { if (alive) setAnswer({ key, taken: r?.taken ?? [] }); })
        .catch(() => undefined);
    }, 700);
    return () => { alive = false; clearTimeout(timer); };
  }, [side, key]);
  const out: Numbers = {};
  if (answer.key === key) for (const kind of answer.taken) out[kind] = TAKEN_MESSAGE[kind];
  return out;
}

/** Takes the numbers for this account, or says why it cannot. */
export async function holdNumbers(side: Side, numbers: { aadhaar?: string; pan?: string; plates?: string[] }): Promise<void> {
  try {
    await callFunction('holdIdentityNumbers', { side, ...numbers }, 30000);
  } catch (e) {
    const message = e instanceof ActionError ? e.message : (e as Error)?.message ?? '';
    // The server has not been updated yet.
    if (/unknown function|callable-unavailable|unknown-operation/i.test(`${message} ${(e as { diagnostic?: string })?.diagnostic ?? ''}`)) return;
    // describeDataError shows the message of a failed-precondition as it is.
    throw Object.assign(new Error(message), { code: 'failed-precondition' });
  }
}
