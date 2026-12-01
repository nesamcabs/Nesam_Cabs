// Copy of shared/ocr/index.ts. Do not edit here: change it there and run node shared/ocr/sync.cjs.
// Shared document reading. Source of truth for every app: apps get a copy, never their own version.
import type { DocumentType, ReadContext, ReadResult } from './types';
import { OcrError, type OcrEngine, type OcrFailureCode, type ReadOptions } from './engine';
import { parseDocument } from './parsers';

export * from './types';
export * from './ids';
export * from './parsers';
export * from './autofill';
export * from './engine';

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
    for (const file of files) lines.push(...(await engine.read(file, options)).lines);
    return { ok: true, result: parseDocument(type, lines, context), lines };
  } catch (e) {
    const error = e instanceof OcrError ? e : new OcrError('unreadable', 'This file could not be read. Type the details instead.');
    return { ok: false, code: error.code, message: error.message };
  }
}
