// Reading the kilometres off a photo of the dashboard (shared/ocr, copied into src/ocr). The reader only suggests: the
// number goes into the box for the driver to check, the picture is read in the browser and never stored or sent.
// Reading works on the web; the Android / iOS app has no reader yet, so there the Scan button is not shown.
import { Platform } from 'react-native';
import { OcrError, parseOdometer, type OdometerReading } from '../ocr';
import { browserRuntime, createWebEngine } from '../ocr/webEngine';
import { uriToBlob } from './storageService';

export const canReadOdometer = Platform.OS === 'web';

export type OdometerScan = { ok: true; reading: OdometerReading } | { ok: false; message: string };

let engine: ReturnType<typeof createWebEngine> | null = null;

export async function scanOdometer(uri: string): Promise<OdometerScan> {
  try {
    const blob = await uriToBlob(uri);
    const picture = blob.type ? blob : new Blob([blob], { type: 'image/jpeg' });
    engine ??= createWebEngine(browserRuntime('/ocr/'), { pdf: false });
    if (!engine.available()) return { ok: false, message: 'Scanning is not available on this device. Type the reading.' };
    const { lines } = await engine.read(picture, { rate: (found) => (parseOdometer(found) ? 1 : 0) });
    const reading = parseOdometer(lines);
    return reading ? { ok: true, reading } : { ok: false, message: 'Could not read the kilometres. Take the photo again, closer and in good light, or type the reading.' };
  } catch (e) {
    return { ok: false, message: e instanceof OcrError ? e.message : 'Could not read the photo. Type the reading.' };
  }
}
