// Copy of shared/ocr/autofill.ts. Do not edit here: change it there and run node shared/ocr/sync.cjs.
// Putting suggestions into a form: only the ones the person ticked, and never over something already typed unless
// the person asked for that field to be replaced. Manual entry always wins by default.
import type { FieldKey, ReadResult } from './types';
import { compact } from './ids';

export interface ReviewRow {
  field: FieldKey;
  scanned: string;
  current: string;
  /** Ticked when the review opens: a clearly read value for an empty field. */
  preselected: boolean;
  /** The form already holds something else. */
  replaces: boolean;
  needsCheck: boolean;
}

/** `current` maps each field the form has to its present value. A field the form does not have is left out. */
export function reviewRows(result: ReadResult, current: Partial<Record<FieldKey, string>>): ReviewRow[] {
  return (Object.keys(result.fields) as FieldKey[]).filter((f) => f in current).map((field) => {
    const s = result.fields[field]!;
    const now = (current[field] ?? '').trim();
    const replaces = !!now && compact(now) !== compact(s.value);
    return { field, scanned: s.value, current: now, replaces, needsCheck: s.confidence === 'check', preselected: !now && s.confidence === 'good' };
  });
}

/** The change to make: the ticked rows only, with whatever the person edited in the review. An emptied value changes nothing. */
export function patchFrom(rows: readonly ReviewRow[], ticked: ReadonlySet<FieldKey>, edited: Partial<Record<FieldKey, string>> = {}): Partial<Record<FieldKey, string>> {
  const patch: Partial<Record<FieldKey, string>> = {};
  for (const row of rows) {
    if (!ticked.has(row.field)) continue;
    const value = (edited[row.field] ?? row.scanned).trim();
    if (value) patch[row.field] = value;
  }
  return patch;
}
