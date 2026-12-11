// Reading a scanned vehicle paper for the office's Add vehicle form, the way the vendor app does it (vendor/src/services/docScan.ts):
// a value goes into the form only when it was read clearly and the field is still empty. Change both together.
import { parseDocument, reviewRows, scanDocument, type DocumentType, type FieldKey, type ReadResult } from "../ocr";
import { browserRuntime, createWebEngine } from "../ocr/engine.web";

export type ScanRead =
  /** `unread`: nothing at all came out of the picture. `dates`: several expiry dates were read, so none was taken. */
  | { ok: true; values: Partial<Record<FieldKey, string>>; otherVehicle: boolean; unread: boolean; dates: string[] }
  | { ok: false; message: string };

let engine: ReturnType<typeof createWebEngine> | null = null;

const RC_FIELDS = ['vehicleNumber', 'make', 'model', 'fuelType', 'colour', 'year', 'regYear'] as const;
/** The front of an RC card: it shows the chassis number, and neither a maker nor a model. */
const isRcFront = (lines: readonly string[]): boolean => lines.some((l) => /chassis/i.test(l)) && !lines.some((l) => /maker|model/i.test(l));

/** A field the kept reading missed, taken from the other tries: a clear value first, and only when those that read it agree. */
function fromOtherTries(kept: ReadResult, tries: readonly ReadResult[], wanted: readonly FieldKey[]): ReadResult['fields'] {
  const fields = { ...kept.fields };
  for (const field of wanted) {
    // Several different values in one reading stay a choice for the person.
    if (fields[field] || kept.warnings.some((w) => w.field === field && w.code === 'several-values')) continue;
    const seen = tries.flatMap((r) => r.fields[field] ?? []);
    const clear = seen.filter((s) => s.confidence === 'good');
    const pool = clear.length ? clear : seen;
    if (pool.length && new Set(pool.map((s) => s.value)).size === 1) fields[field] = pool[0];
  }
  return fields;
}

/** `current` holds what the form has now, for each field the paper may fill. */
export async function readVehicleScan(type: Exclude<DocumentType, "licence">, file: Blob, current: Partial<Record<FieldKey, string>>, today: string, vehicleNumber?: string): Promise<ScanRead> {
  try {
    engine ??= createWebEngine(browserRuntime("/ocr/"), { pdf: true });
    const context = { today, ...(vehicleNumber ? { expectedVehicleNumber: vehicleNumber } : {}) };
    const tries: ReadResult[] = [];
    // An RC is read until number, maker, model and year are in, or until the number from a front side, which carries no maker or model.
    const wanted: readonly FieldKey[] = ["vehicleNumber", "make", "model", "year"];
    let front = false;
    const rate = (lines: string[]) => {
      tries.push(parseDocument(type, lines, context));
      front ||= type === "rc" && isRcFront(lines);
      if (front && (["vehicleNumber", "fuelType", "regYear"] as const).every((f) => tries.some((r) => r.fields[f]))) return 1;
      return wanted.filter((f) => tries.some((r) => r.fields[f])).length / wanted.length;
    };
    const outcome = await scanDocument(engine, type, [file], context, type === "rc" ? { rate } : undefined);
    if (!outcome.ok) return { ok: false, message: outcome.message };
    const values: Partial<Record<FieldKey, string>> = {};
    const { warnings } = outcome.result;
    const fields = type === "rc" ? fromOtherTries(outcome.result, tries, RC_FIELDS) : outcome.result.fields;
    // Smart cards often print the number where its label is not read, so an unsure one is filled too and checked by the person.
    for (const row of reviewRows({ ...outcome.result, fields }, current)) {
      if (row.preselected || (type === "rc" && row.field === "vehicleNumber" && !row.current)) values[row.field] = row.scanned;
    }
    const dates = warnings.find((w) => w.field === "expiryDate" && w.code === "several-values")?.choices ?? [];
    const unread = !Object.keys(fields).length && !warnings.some((w) => w.choices?.length);
    return { ok: true, values, otherVehicle: warnings.some((w) => w.code === "number-differs"), unread, dates };
  } catch {
    return { ok: false, message: "This scan could not be read. Type the details instead." };
  }
}
