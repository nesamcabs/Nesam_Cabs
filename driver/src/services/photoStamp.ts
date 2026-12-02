// Date, time and location printed on the photo itself (a strip along the bottom), so a trip photo shows when and where it was taken.
// The picture keeps its size: the server flags odd dimensions, and only the bottom strip is covered.
// Web: drawn on a canvas. The Android app has no image-drawing library yet, so there the file is returned as taken (see stampSupported).
import { Platform } from 'react-native';

export const stampSupported = Platform.OS === 'web';

export interface StampPlace {
  lat: number;
  lng: number;
  /** Metres, from the device fix. */
  accuracy?: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');

/** "02 Dec 2026, 02:35:41 PM" in the device's own time. */
export function stampTime(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  return `${two(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(h % 12 || 12)}:${two(d.getMinutes())}:${two(d.getSeconds())} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Lat 13.08270  Lng 80.27070 (±12 m)", or a plain note when the phone gave no position. */
export function stampPlace(place: StampPlace | null): string {
  if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return 'Location not available';
  const accuracy = place.accuracy && place.accuracy > 0 ? ` (±${Math.round(place.accuracy)} m)` : '';
  return `Lat ${place.lat.toFixed(5)}  Lng ${place.lng.toFixed(5)}${accuracy}`;
}

function loadImage(uri: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not open the photo.'));
    img.src = uri;
  });
}

/**
 * Returns the address of a copy of the photo with the time and place printed on it.
 * Never throws: when stamping is not possible the original photo is returned, so a trip is not held up by it.
 */
export async function stampPhoto(uri: string, takenAtMs: number, place: StampPlace | null): Promise<string> {
  if (!stampSupported || typeof document === 'undefined') return uri;
  try {
    const img = await loadImage(uri);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return uri;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return uri;
    ctx.drawImage(img, 0, 0, w, h);

    // Sizes follow the short edge so the text reads the same on a selfie and on a wide car photo.
    const unit = Math.min(w, h) / 100;
    const font = Math.max(12, Math.round(unit * 3.4));
    const pad = Math.round(font * 0.7);
    const line = Math.round(font * 1.35);
    const strip = pad * 2 + line * 2 - (line - font);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, h - strip, w, strip);
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'top';
    ctx.font = `700 ${font}px sans-serif`;
    ctx.fillText(stampTime(takenAtMs), pad, h - strip + pad, w - pad * 2);
    ctx.font = `600 ${Math.round(font * 0.9)}px sans-serif`;
    ctx.fillText(stampPlace(place), pad, h - strip + pad + line, w - pad * 2);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob ? URL.createObjectURL(blob) : uri;
  } catch {
    return uri;
  }
}
