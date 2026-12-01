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

/** `current` holds what the form has now, for each field the paper may fill. */
export async function readScan(type: DocumentType, file: LocalFile, current: Partial<Record<FieldKey, string>>, today: string, vehicleNumber?: string): Promise<ScanRead> {
  try {
    engine ??= createWebEngine(browserRuntime('/ocr/'), { pdf: false });
    const blob = await uriToBlob(file.uri);
    const picture = blob.type ? blob : new Blob([blob], { type: file.mimeType });
    const outcome = await scanDocument(engine, type, [picture], { today, ...(vehicleNumber ? { expectedVehicleNumber: vehicleNumber } : {}) });
    if (!outcome.ok) return { ok: false, message: outcome.message };
    const values: Partial<Record<FieldKey, string>> = {};
    for (const row of reviewRows(outcome.result, current)) if (row.preselected) values[row.field] = row.scanned;
    const { fields, warnings } = outcome.result;
    const dates = warnings.find((w) => w.field === 'expiryDate' && w.code === 'several-values')?.choices ?? [];
    const unread = !Object.keys(fields).length && !warnings.some((w) => w.choices?.length);
    return { ok: true, values, otherVehicle: warnings.some((w) => w.code === 'number-differs'), unread, dates };
  } catch {
    return { ok: false, message: 'This scan could not be read. Type the details instead.' };
  }
}
