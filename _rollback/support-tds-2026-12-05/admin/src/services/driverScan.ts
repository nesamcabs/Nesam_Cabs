// Reading a driver's papers for the office's Add driver form, the way the vendor app does it (vendor/src/services/docScan.ts):
// a value goes into the form only into an empty field, and the office still checks the picture. Change both together.
import { OcrError, parseDocument, reviewRows, scanDocument, type FieldKey, type ReadResult } from "../ocr";
import { browserRuntime, createWebEngine } from "../ocr/engine.web";

export type LicenceRead =
  /** `unread`: nothing at all came out of the picture. `dates`: several expiry dates were read, so none was taken. */
  | { ok: true; values: Partial<Record<FieldKey, string>>; unread: boolean; dates: string[] }
  | { ok: false; message: string };

let engine: ReturnType<typeof createWebEngine> | null = null;
const reader = () => (engine ??= createWebEngine(browserRuntime("/ocr/"), { pdf: true }));

// ── A driving licence ──
// The reader tries a hard photo several ways, and the number, the name and the date often come out of different tries.

const LICENCE_FIELDS = ["licenceNumber", "name", "expiryDate"] as const;

/** A field the kept reading missed, taken from the other tries: a clear value first, and only when those that read it agree. */
function fromOtherTries(kept: ReadResult, tries: readonly ReadResult[]): ReadResult["fields"] {
  const fields = { ...kept.fields };
  for (const field of LICENCE_FIELDS) {
    // Several different values in one reading stay a choice for the person.
    if (fields[field] || kept.warnings.some((w) => w.field === field && w.code === "several-values")) continue;
    const seen = tries.flatMap((r) => r.fields[field] ?? []);
    const clear = seen.filter((s) => s.confidence === "good");
    const pool = clear.length ? clear : seen;
    if (pool.length && new Set(pool.map((s) => s.value)).size === 1) fields[field] = pool[0];
  }
  return fields;
}

/** The name to take when no reading had it clearly: the longest opening that two readings share. */
function sharedName(tries: readonly ReadResult[]): string {
  const names = tries.flatMap((r) => r.fields.name?.value ?? []);
  const openings = names.flatMap((n) => n.split(" ").map((_, i, words) => words.slice(0, i + 1).join(" ")));
  const shared = openings.filter((o) => o.replace(/[^A-Za-z]/g, "").length >= 3 && names.filter((n) => n === o || n.startsWith(`${o} `)).length >= 2);
  return shared.sort((a, b) => b.length - a.length)[0] ?? "";
}

/** The picture in grey, with more contrast and up to twice the size: small print on a patterned card reads better so. */
async function enlargedGrey(picture: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(picture);
  const scale = Math.max(1, Math.min(2, 2600 / bitmap.width));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (context) {
    context.filter = "grayscale(1) contrast(1.6)";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  bitmap.close?.();
  const out = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.92));
  return out ?? picture;
}

/** `current` holds what the form has now, for each field the licence may fill. */
export async function readLicenceScan(file: Blob, current: Partial<Record<FieldKey, string>>, today: string): Promise<LicenceRead> {
  try {
    const context = { today };
    const tries: ReadResult[] = [];
    const rate = (lines: string[]) => {
      tries.push(parseDocument("licence", lines, context));
      return LICENCE_FIELDS.filter((f) => tries.some((r) => r.fields[f])).length / LICENCE_FIELDS.length;
    };
    const outcome = await scanDocument(reader(), "licence", [file], context, { rate });
    if (!outcome.ok) return { ok: false, message: outcome.message };
    const { warnings } = outcome.result;
    const fields = fromOtherTries(outcome.result, tries);
    // A name that is missing or unsure gets one more reading, to be settled between the readings.
    if (fields.name?.confidence !== "good") {
      try {
        tries.push(parseDocument("licence", (await reader().read(await enlargedGrey(file))).lines, context));
      } catch {
        /* the readings in hand still stand */
      }
      const clear = tries.flatMap((r) => (r.fields.name?.confidence === "good" ? r.fields.name.value : []));
      const name = new Set(clear).size === 1 ? clear[0]! : sharedName(tries);
      if (name) fields.name = { value: name, confidence: "check" };
      else fields.name ??= tries.flatMap((r) => r.fields.name ?? [])[0];
      if (!fields.name) delete fields.name;
    }
    // On a licence a value the reader is unsure of is filled too: the office checks it against the card.
    const unsureToo: readonly string[] = LICENCE_FIELDS;
    const values: Partial<Record<FieldKey, string>> = {};
    for (const row of reviewRows({ ...outcome.result, fields }, current)) {
      if (row.preselected || (!row.current && unsureToo.includes(row.field))) values[row.field] = row.scanned;
    }
    const dates = warnings.find((w) => w.field === "expiryDate" && w.code === "several-values")?.choices ?? [];
    const unread = !Object.keys(fields).length && !warnings.some((w) => w.choices?.length);
    return { ok: true, values, unread, dates };
  } catch {
    return { ok: false, message: "This scan could not be read. Type the details instead." };
  }
}

// ── Aadhaar and PAN ──

type IdKind = "aadhaar" | "pan";

// The check digit every real Aadhaar number carries (Verhoeff), so a misread digit is not filled in.
const D = ["0123456789", "1234067895", "2340178956", "3401289567", "4012395678", "5987604321", "6598710432", "7659821043", "8765932104", "9876543210"];
const P = ["0123456789", "1576283094", "5803796142", "8916043527", "9453126870", "4286573901", "2793806415", "7046913258"];
const checks = (digits: string): boolean => [...digits].reverse().reduce((c, n, i) => Number(D[c]![Number(P[i % 8]![Number(n)])]), 0) === 0;

/** Everything in the lines that has the shape of this number, whether or not it is a real one. */
function idShapesIn(kind: IdKind, lines: readonly string[]): string[] {
  const text = lines.join("\n").toUpperCase();
  return kind === "pan"
    ? text.match(/\b[A-Z]{5}\d{4}[A-Z]\b/g) ?? []
    // Twelve digits on their own: a piece of the sixteen-digit virtual ID is not an Aadhaar number.
    : (text.match(/(?<!\d[ ]?)\d{4}[ ]?\d{4}[ ]?\d{4}(?![ ]?\d)/g) ?? []).map((v) => v.replace(/ /g, ""));
}

/** The different real numbers among them. */
const idNumbersIn = (kind: IdKind, lines: readonly string[]): string[] =>
  [...new Set(idShapesIn(kind, lines).filter((v) => kind === "pan" || checks(v)))];

/** No further slice is started after this long. */
const SLICE_BUDGET_MS = 25_000;

/** The picture as overlapping strips from top to bottom, each enlarged: the number line is read better on its own. */
async function slicesOf(picture: Blob): Promise<Blob[]> {
  const bitmap = await createImageBitmap(picture);
  const high = Math.round(bitmap.height * 0.22);
  const step = Math.max(1, Math.round(high / 2));
  const scale = Math.min(3, 2200 / bitmap.width);
  const out: Blob[] = [];
  for (let y = 0; y < bitmap.height - step; y += step) {
    const part = Math.min(high, bitmap.height - y);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(part * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, y, bitmap.width, part, 0, 0, canvas.width, canvas.height);
    const strip = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.92));
    if (strip) out.push(strip);
  }
  bitmap.close?.();
  return out;
}

/** As taken first, then strip by strip, and last the whole picture cleaned and turned. Every line read is added to `seen`. */
async function idLines(kind: IdKind, picture: Blob, seen: string[]): Promise<string[]> {
  const found = (lines: string[]) => idNumbersIn(kind, lines).length === 1;
  const keep = (lines: string[]) => { seen.push(...lines, ""); return lines; };
  const asTaken = keep((await reader().read(picture)).lines);
  if (idNumbersIn(kind, asTaken).length) return asTaken;
  const started = Date.now();
  try {
    for (const strip of await slicesOf(picture)) {
      if (Date.now() - started > SLICE_BUDGET_MS) break;
      const lines = keep((await reader().read(strip)).lines);
      if (found(lines)) return lines;
    }
  } catch {
    /* a strip that cannot be cut or read (a PDF): the whole file is still tried */
  }
  return (await reader().read(picture, { rate: (lines) => (found(keep(lines)) ? 1 : 0) })).lines;
}

/** The number off an Aadhaar or PAN card, only when exactly one real one was read. `problem` says why none was filled. */
export async function readIdScan(kind: IdKind, file: Blob): Promise<{ number: string; problem: string }> {
  const what = kind === "pan" ? "PAN" : "Aadhaar number";
  // The lines of every try, to tell why nothing was taken. Never stored or sent.
  const seen: string[] = [];
  try {
    const numbers = idNumbersIn(kind, await idLines(kind, file, seen));
    if (numbers.length === 1) return { number: numbers[0]!, problem: "" };
    if (numbers.length > 1) return { number: "", problem: `More than one ${what} is in this picture. Scan one card only, or type the number.` };
    if (kind === "aadhaar" && /(?:[X*]{4}[ -]?){2}\d{4}/i.test(seen.join("\n"))) {
      return { number: "", problem: "This is a masked Aadhaar: only the last 4 digits show. Scan the full card, or type the number." };
    }
    if (idShapesIn(kind, seen).length) return { number: "", problem: "A 12-digit number was read, but it is not a valid Aadhaar number. Check the card or type it." };
    return { number: "", problem: `No ${what} could be read. Use a flat, close photo without glare, or type it.` };
  } catch (e) {
    return { number: "", problem: e instanceof OcrError ? e.message : "The scanner did not run. Refresh the page and scan again, or type the number." };
  }
}
