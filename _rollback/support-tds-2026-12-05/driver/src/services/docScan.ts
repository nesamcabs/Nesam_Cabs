// A copy of vendor/src/services/docScan.ts: change them together.
// Reading a scanned paper (shared/ocr, copied into src/ocr). The reader only suggests: a value goes into the form only
// when it was read clearly and the field is still empty, and the NESAM office still checks the picture itself.
// Reading works on the web; the Android / iOS app has no reader yet, so there a scan saves the picture only.
import { Platform } from 'react-native';
import { OcrError, parseDocument, reviewRows, scanDocument, type DocumentType, type FieldKey, type ReadResult } from '../ocr';
import { browserRuntime, createWebEngine } from '../ocr/webEngine';
import { uriToBlob } from './storageService';

/** The picture just taken, as the reader needs it. */
export interface LocalFile { uri: string; name: string; mimeType: string; size: number }

export const canReadScans = Platform.OS === 'web';

export type ScanRead =
  /** `unread`: nothing at all came out of the picture. `dates`: several expiry dates were read, so none was taken. */
  | { ok: true; values: Partial<Record<FieldKey, string>>; otherVehicle: boolean; unread: boolean; dates: string[] }
  | { ok: false; message: string };

let engine: ReturnType<typeof createWebEngine> | null = null;

async function pictureOf(file: LocalFile): Promise<Blob> {
  const blob = await uriToBlob(file.uri);
  return blob.type ? blob : new Blob([blob], { type: file.mimeType });
}

// The check digit every real Aadhaar number carries (Verhoeff), so a misread digit is not filled in.
const D = ['0123456789', '1234067895', '2340178956', '3401289567', '4012395678', '5987604321', '6598710432', '7659821043', '8765932104', '9876543210'];
const P = ['0123456789', '1576283094', '5803796142', '8916043527', '9453126870', '4286573901', '2793806415', '7046913258'];
const checks = (digits: string): boolean => [...digits].reverse().reduce((c, n, i) => Number(D[c]![Number(P[i % 8]![Number(n)])]), 0) === 0;

/** Everything in the lines that has the shape of this number, whether or not it is a real one. */
function idShapesIn(kind: 'aadhaar' | 'pan', lines: readonly string[]): string[] {
  const text = lines.join('\n').toUpperCase();
  return kind === 'pan'
    ? text.match(/\b[A-Z]{5}\d{4}[A-Z]\b/g) ?? []
    // Twelve digits on their own: a piece of the sixteen-digit virtual ID is not an Aadhaar number.
    : (text.match(/(?<!\d[ ]?)\d{4}[ ]?\d{4}[ ]?\d{4}(?![ ]?\d)/g) ?? []).map((v) => v.replace(/ /g, ''));
}

/** The different real numbers among them. */
const idNumbersIn = (kind: 'aadhaar' | 'pan', lines: readonly string[]): string[] =>
  [...new Set(idShapesIn(kind, lines).filter((v) => kind === 'pan' || checks(v)))];

/** `problem` says why no number was filled, so the person knows what to do next. */
export type IdScan = { number: string; problem: string };

/** No further slice is started after this long. */
const SLICE_BUDGET_MS = 25_000;

/**
 * The picture as overlapping strips from top to bottom, each enlarged. On a photo of a whole card the number line can be
 * passed over among the photo, the code square and a shadow; in a strip of its own it is read.
 */
async function slicesOf(picture: Blob): Promise<Blob[]> {
  const bitmap = await createImageBitmap(picture);
  const high = Math.round(bitmap.height * 0.22);
  const step = Math.max(1, Math.round(high / 2));
  const scale = Math.min(3, 2200 / bitmap.width);
  const out: Blob[] = [];
  for (let y = 0; y < bitmap.height - step; y += step) {
    const part = Math.min(high, bitmap.height - y);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(part * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, y, bitmap.width, part, 0, 0, canvas.width, canvas.height);
    const strip = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.92));
    if (strip) out.push(strip);
  }
  bitmap.close?.();
  return out;
}

/**
 * The lines that hold exactly one real number, or the last try's. The picture as taken comes first, then strip by strip,
 * and last the whole picture cleaned and turned each way up, which is the slowest. Every line read is added to `seen`.
 */
async function idLines(kind: 'aadhaar' | 'pan', reader: ReturnType<typeof createWebEngine>, picture: Blob, seen: string[]): Promise<string[]> {
  const found = (lines: string[]) => idNumbersIn(kind, lines).length === 1;
  const keep = (lines: string[]) => { seen.push(...lines, ''); return lines; };
  const asTaken = keep((await reader.read(picture)).lines);
  if (idNumbersIn(kind, asTaken).length) return asTaken;
  const started = Date.now();
  try {
    for (const strip of await slicesOf(picture)) {
      if (Date.now() - started > SLICE_BUDGET_MS) break;
      const lines = keep((await reader.read(strip)).lines);
      if (found(lines)) return lines;
    }
  } catch {
    /* a strip that cannot be cut or read: the whole picture is still tried */
  }
  return (await reader.read(picture, { rate: (lines) => (found(keep(lines)) ? 1 : 0) })).lines;
}

/** Reads the number off an Aadhaar or PAN card. A number is given only when exactly one real one was read. */
export async function readIdScan(kind: 'aadhaar' | 'pan', file: LocalFile): Promise<IdScan> {
  const what = kind === 'pan' ? 'PAN' : 'Aadhaar number';
  // The lines of every try, to tell why nothing was taken. Never stored or sent.
  const seen: string[] = [];
  try {
    engine ??= createWebEngine(browserRuntime('/ocr/'), { pdf: false });
    const lines = await idLines(kind, engine, await pictureOf(file), seen);
    const numbers = idNumbersIn(kind, lines);
    if (numbers.length === 1) return { number: numbers[0]!, problem: '' };
    if (numbers.length > 1) return { number: '', problem: `More than one ${what} is in this picture. Scan one card only, or type the number.` };
    if (kind === 'aadhaar' && /(?:[X*]{4}[ -]?){2}\d{4}/i.test(seen.join('\n'))) {
      return { number: '', problem: 'This is a masked Aadhaar: only the last 4 digits show. Scan the full card, or type the number.' };
    }
    if (idShapesIn(kind, seen).length) return { number: '', problem: 'A 12-digit number was read, but it is not a valid Aadhaar number. Check the card and take the photo again, or type it.' };
    return { number: '', problem: `No ${what} could be read. Take the photo again with the card flat and close, filling the picture, without glare, or type it.` };
  } catch (e) {
    return { number: '', problem: e instanceof OcrError ? e.message : 'The scanner did not run. Refresh the page and scan again, or type the number.' };
  }
}

// ── A driving licence ──
// The reader tries a hard photo several ways, and the number, the name and the date often come out of different tries.

const LICENCE_FIELDS = ['licenceNumber', 'name', 'expiryDate'] as const;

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

/**
 * The name to take when no reading had it clearly beside its label. Marks beside a name are often read as extra short
 * words ("TEST P ZF" for "TEST P"), so the longest opening that two readings share is taken. Empty when none is shared.
 */
function sharedName(tries: readonly ReadResult[]): string {
  const names = tries.flatMap((r) => r.fields.name?.value ?? []);
  const openings = names.flatMap((n) => n.split(' ').map((_, i, words) => words.slice(0, i + 1).join(' ')));
  const shared = openings.filter((o) => o.replace(/[^A-Za-z]/g, '').length >= 3 && names.filter((n) => n === o || n.startsWith(`${o} `)).length >= 2);
  return shared.sort((a, b) => b.length - a.length)[0] ?? '';
}

/** The picture in grey, with more contrast and up to twice the size: small print on a patterned card reads better so. */
async function enlargedGrey(picture: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(picture);
  const scale = Math.max(1, Math.min(2, 2600 / bitmap.width));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (context) {
    context.filter = 'grayscale(1) contrast(1.6)';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  bitmap.close?.();
  const out = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.92));
  return out ?? picture;
}

/** `current` holds what the form has now, for each field the paper may fill. */
export async function readScan(type: DocumentType, file: LocalFile, current: Partial<Record<FieldKey, string>>, today: string, vehicleNumber?: string): Promise<ScanRead> {
  try {
    // Papers may come as PDFs, so this reader takes them too; the ID readers are given pictures only.
    const reader = createWebEngine(browserRuntime('/ocr/'), { pdf: true });
    const picture = await pictureOf(file);
    const context = { today, ...(vehicleNumber ? { expectedVehicleNumber: vehicleNumber } : {}) };
    const tries: ReadResult[] = [];
    // For a licence the reader goes on until all three have come out of one try or another; for an RC until the number,
    // maker, model and year have, or the number from a front side, which carries no maker or model to wait for.
    const wanted: readonly FieldKey[] = type === 'licence' ? LICENCE_FIELDS : ['vehicleNumber', 'make', 'model', 'year'];
    let front = false;
    const rate = (lines: string[]) => {
      tries.push(parseDocument(type, lines, context));
      front ||= type === 'rc' && isRcFront(lines);
      // A front side is done once its number, fuel and registration date are in.
      if (front && (['vehicleNumber', 'fuelType', 'regYear'] as const).every((f) => tries.some((r) => r.fields[f]))) return 1;
      return wanted.filter((f) => tries.some((r) => r.fields[f])).length / wanted.length;
    };
    const outcome = await scanDocument(reader, type, [picture], context, type === 'licence' || type === 'rc' ? { rate } : undefined);
    if (!outcome.ok) return { ok: false, message: outcome.message };
    const values: Partial<Record<FieldKey, string>> = {};
    const { warnings } = outcome.result;
    const fields = type === 'licence' ? fromOtherTries(outcome.result, tries, LICENCE_FIELDS)
      : type === 'rc' ? fromOtherTries(outcome.result, tries, RC_FIELDS)
      : outcome.result.fields;
    // A licence name that is missing or unsure gets one more reading, to be settled between the readings.
    if (type === 'licence' && fields.name?.confidence !== 'good') {
      try {
        tries.push(parseDocument(type, (await reader.read(await enlargedGrey(picture))).lines, context));
      } catch {
        /* the readings in hand still stand */
      }
      const clear = tries.flatMap((r) => (r.fields.name?.confidence === 'good' ? r.fields.name.value : []));
      const name = new Set(clear).size === 1 ? clear[0]! : sharedName(tries);
      if (name) fields.name = { value: name, confidence: 'check' };
      else fields.name ??= tries.flatMap((r) => r.fields.name ?? [])[0];
      if (!fields.name) delete fields.name;
    }
    // On a licence, a value the reader is unsure of (the O of "TNO1", a name with no label, one of two dates) is filled
    // too: the form asks for it to be checked, and the office checks it against the picture. So is the number on an RC, which
    // smart cards often print where its label is not read. Other values keep to clear readings.
    const unsureToo: readonly string[] = type === 'licence' ? LICENCE_FIELDS : type === 'rc' ? ['vehicleNumber'] : [];
    for (const row of reviewRows({ ...outcome.result, fields }, current)) {
      if (row.preselected || (!row.current && unsureToo.includes(row.field))) values[row.field] = row.scanned;
    }
    const dates = warnings.find((w) => w.field === 'expiryDate' && w.code === 'several-values')?.choices ?? [];
    const unread = !Object.keys(fields).length && !warnings.some((w) => w.choices?.length);
    return { ok: true, values, otherVehicle: warnings.some((w) => w.code === 'number-differs'), unread, dates };
  } catch {
    return { ok: false, message: 'This scan could not be read. Type the details instead.' };
  }
}
