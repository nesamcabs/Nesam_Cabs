// Reading a scanned paper (shared/ocr, copied into src/ocr). The reader only suggests: a value goes into the form only
// when it was read clearly and the field is still empty, and the NESAM office still checks the picture itself.
// Reading works on the web; the Android / iOS app has no reader yet, so there a scan saves the picture only.
import { Platform } from 'react-native';
import { reviewRows, scanDocument, type DocumentType, type FieldKey } from '../ocr';
import { browserRuntime, createWebEngine } from '../ocr/webEngine';
import { uriToBlob, type LocalFile } from './storageService';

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

/** The one number of its kind in the lines read; empty when there is none, or more than one. */
function idNumberIn(kind: 'aadhaar' | 'pan', lines: readonly string[]): string {
  const text = lines.join('\n').toUpperCase();
  const found = kind === 'pan'
    ? text.match(/\b[A-Z]{5}\d{4}[A-Z]\b/g) ?? []
    // Twelve digits on their own: a piece of the sixteen-digit virtual ID is not an Aadhaar number.
    : (text.match(/(?<!\d[ ]?)\d{4}[ ]?\d{4}[ ]?\d{4}(?![ ]?\d)/g) ?? []).map((v) => v.replace(/ /g, '')).filter(checks);
  const list = [...new Set(found)];
  return list.length === 1 ? list[0]! : '';
}

/** Reads the number off an Aadhaar or PAN card. Empty when it could not be read clearly. */
export async function readIdScan(kind: 'aadhaar' | 'pan', file: LocalFile): Promise<string> {
  try {
    engine ??= createWebEngine(browserRuntime('/ocr/'), { pdf: false });
    const { lines } = await engine.read(await pictureOf(file), { rate: (found) => (idNumberIn(kind, found) ? 1 : 0) });
    return idNumberIn(kind, lines);
  } catch {
    return '';
  }
}

/** `current` holds what the form has now, for each field the paper may fill. */
export async function readScan(type: DocumentType, file: LocalFile, current: Partial<Record<FieldKey, string>>, today: string, vehicleNumber?: string): Promise<ScanRead> {
  try {
    engine ??= createWebEngine(browserRuntime('/ocr/'), { pdf: false });
    const picture = await pictureOf(file);
    const outcome = await scanDocument(engine, type, [picture], { today, ...(vehicleNumber ? { expectedVehicleNumber: vehicleNumber } : {}) });
    if (!outcome.ok) return { ok: false, message: outcome.message };
    const values: Partial<Record<FieldKey, string>> = {};
    const { fields, warnings } = outcome.result;
    // A camera often reads the 0 of "TN01" as the letter O. Only digits can stand there in a licence number, so the
    // corrected number is filled too; the form asks for it to be checked, and the office checks it against the picture.
    const lookAlike = warnings.some((w) => w.field === 'licenceNumber' && w.code === 'look-alike');
    for (const row of reviewRows(outcome.result, current)) if (row.preselected || (row.field === 'licenceNumber' && lookAlike && !row.current)) values[row.field] = row.scanned;
    const dates = warnings.find((w) => w.field === 'expiryDate' && w.code === 'several-values')?.choices ?? [];
    const unread = !Object.keys(fields).length && !warnings.some((w) => w.choices?.length);
    return { ok: true, values, otherVehicle: warnings.some((w) => w.code === 'number-differs'), unread, dates };
  } catch {
    return { ok: false, message: 'This scan could not be read. Type the details instead.' };
  }
}
