// Copy of shared/ocr/engine.ts. Do not edit here: change it there and run node shared/ocr/sync.cjs.
// The one shape every platform's reader has, and what is common to them: time limits, cancelling, size and type checks.
// A reader never stores, logs or sends what it reads. Whatever goes wrong, typing the details by hand still works.

export type OcrFailureCode = 'unavailable' | 'timeout' | 'cancelled' | 'unsupported-file' | 'too-large' | 'pdf-password' | 'unreadable';

export class OcrError extends Error {
  constructor(public readonly code: OcrFailureCode, message: string) {
    super(message);
    this.name = 'OcrError';
  }
}

export interface ReadLines {
  lines: string[];
  /** `pdf-text`: taken from the text inside a PDF, with no picture reading. */
  source: 'ocr' | 'pdf-text';
}

export interface ReadOptions {
  signal?: AbortSignal;
  /** How much of what is wanted these lines hold, from 0 to 1. A reader that can try a picture again stops at 1. */
  rate?: (lines: string[]) => number;
  /** The most the whole reading may take. A blocked browser engine never answers, so there is always a limit. */
  timeoutMs?: number;
}

export interface OcrEngine<Input> {
  /** False hides the Scan button: nothing else on the form changes. */
  available(): boolean;
  /** Whether this engine can read this kind of file. */
  accepts(mimeType: string): boolean;
  read(input: Input, options?: ReadOptions): Promise<ReadLines>;
}

/** The apps' upload limit (storage.rules). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 60_000;

/** Runs a job under the time limit and the person's Cancel. `onStop` releases whatever the job holds. */
export function guarded<T>(job: () => Promise<T>, options: ReadOptions = {}, onStop?: () => void): Promise<T> {
  const { signal, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  if (signal?.aborted) return Promise.reject(new OcrError('cancelled', 'Scanning was cancelled.'));
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const finish = (act: () => void, stop: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      if (stop) onStop?.();
      act();
    };
    const cancel = () => finish(() => reject(new OcrError('cancelled', 'Scanning was cancelled.')), true);
    const timer = setTimeout(() => finish(() => reject(new OcrError('timeout', 'Scanning took too long. Type the details instead.')), true), timeoutMs);
    signal?.addEventListener('abort', cancel);
    job().then(
      (value) => finish(() => resolve(value), false),
      (error: unknown) => finish(() => reject(error instanceof OcrError ? error : new OcrError('unreadable', 'This file could not be read. Type the details instead.')), true),
    );
  });
}

/** For a platform with no reader. */
export const noEngine: OcrEngine<unknown> = {
  available: () => false,
  accepts: () => false,
  read: () => Promise.reject(new OcrError('unavailable', 'Scanning is not available on this device. Type the details.')),
};
