// Copy of shared/ocr/index.ts. Do not edit here: change it there and run node shared/ocr/sync.cjs.
// Shared document reading. Source of truth for every app: apps get a copy, never their own version.
import type { DocumentType, FieldKey, ReadContext, ReadResult } from './types';
import { OcrError, type OcrEngine, type OcrFailureCode, type ReadOptions } from './engine';
import { parseDocument } from './parsers';

export * from './types';
export * from './ids';
export * from './parsers';
export * from './autofill';
export * from './engine';
export * from './odometer';

/** What each paper is scanned for. A reading with all of it needs no second try. */
const WANTED: Record<DocumentType, readonly FieldKey[]> = {
  licence: ['licenceNumber', 'expiryDate'],
  rc: ['vehicleNumber', 'make', 'model', 'year'],
  insurance: ['expiryDate'],
  fitness: ['expiryDate'],
  permit: ['expiryDate'],
  puc: ['expiryDate'],
};

/** How much of what is wanted these lines hold, from 0 to 1. Other values read only break a tie, and never make 1. */
export function rateReading(type: DocumentType, lines: readonly string[], context: ReadContext): number {
  const { fields, warnings } = parseDocument(type, lines, context);
  const wanted = WANTED[type];
  const held = wanted.filter((f) => fields[f] || warnings.some((w) => w.field === f && w.choices?.length)).length;
  return held === wanted.length ? 1 : (held + Math.min(Object.keys(fields).length, 9) / 10) / wanted.length;
}

export type ScanOutcome =
  /** `lines`: the text as read, so the person can see why a value was missed. Never stored or sent. */
  | { ok: true; result: ReadResult; lines: string[] }
  | { ok: false; code: OcrFailureCode; message: string };

/**
 * One scan of one or more files (a licence has a front and a back). The outcome never throws and never changes a form:
 * the app shows it for review, and a failure leaves manual entry exactly as it was.
 */
export async function scanDocument<Input>(engine: OcrEngine<Input>, type: DocumentType, files: readonly Input[], context: ReadContext, options?: ReadOptions): Promise<ScanOutcome> {
  try {
    if (!engine.available()) throw new OcrError('unavailable', 'Scanning is not available on this device. Type the details.');
    const lines: string[] = [];
    const rate = (found: string[]) => rateReading(type, found, context);
    for (const file of files) lines.push(...(await engine.read(file, { rate, ...options })).lines);
    return { ok: true, result: parseDocument(type, lines, context), lines };
  } catch (e) {
    const error = e instanceof OcrError ? e : new OcrError('unreadable', 'This file could not be read. Type the details instead.');
    return { ok: false, code: error.code, message: error.message };
  }
}
