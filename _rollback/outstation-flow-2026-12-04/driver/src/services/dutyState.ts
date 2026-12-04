// One switch: On Duty means orders can reach the driver. This is where the app keeps what is still missing for that
// while the driver is on duty (hooks/useDutyKeeper puts it right by itself; the Drive page shows it).
import { useSyncExternalStore } from 'react';
import { ActionError } from './callables';
import { describeError } from '../utils/retry';

export type DutyState =
  /** Nothing to say: off duty, ready, or about to be made ready. */
  | { phase: 'idle' }
  | { phase: 'starting' }
  /** Only the selfie is missing. */
  | { phase: 'selfie'; shiftId: string }
  /** The server refused, or could not be reached; `reason` is shown as it is. */
  | { phase: 'blocked'; reason: string };

const IDLE: DutyState = { phase: 'idle' };
let current: DutyState = IDLE;
let retries = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export const dutyState = (): DutyState => current;
export function setDutyState(next: DutyState): void {
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  emit();
}
export const useDutyState = (): DutyState => useSyncExternalStore(subscribe, dutyState, dutyState);

/** "Try again" on the Drive page: the keeper looks at once. */
export function retryDuty(): void {
  retries += 1;
  setDutyState({ phase: 'starting' });
  emit();
}
const retryCount = () => retries;
export const useDutyRetries = (): number => useSyncExternalStore(subscribe, retryCount, retryCount);

/** The switch and the keeper never talk to the server about the duty at the same time. */
let chain: Promise<unknown> = Promise.resolve();
export function dutyQueue<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job, job);
  chain = run.catch(() => undefined);
  return run;
}

/** Set the moment the driver asks to go off duty, so a repair already waiting does not switch them back on. */
let off = false;
export const askedOffDuty = (): boolean => off;
export function setAskedOffDuty(next: boolean): void {
  off = next;
}

/** Why orders cannot reach the driver. The driver knows one duty only, so the server's "local duty" reads as "duty". */
export const dutyReason = (e: unknown): string =>
  (e instanceof ActionError ? e.message : describeError(e, 'Please try again.')).replace(/\blocal duty\b/gi, 'duty');
