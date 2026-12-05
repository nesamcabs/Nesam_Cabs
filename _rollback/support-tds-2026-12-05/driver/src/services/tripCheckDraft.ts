// The trip-start steps already done, kept on the phone so a page refresh or an app restart does not send the driver back to
// step 1. The photos themselves are already on the server; this keeps only the open session, a small copy of each photo to
// show, the typed reading and the step. Photos last as long as the server's session does.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { CaptureSession, Slot } from './verificationService';

export interface TripCheckDraft {
  session: CaptureSession | null;
  photos: Partial<Record<Slot, string>>;
  reading: string;
  step: number;
}

const keyOf = (driverId: string, tripId: string) => `nesam.tripCheck.${driverId}.${tripId}`;

export async function loadTripCheck(driverId: string, tripId: string): Promise<TripCheckDraft | null> {
  try {
    const saved = await AsyncStorage.getItem(keyOf(driverId, tripId));
    if (!saved) return null;
    const draft = JSON.parse(saved) as TripCheckDraft;
    const live = !!draft.session && draft.session.expiresAtMs > Date.now();
    return { session: live ? draft.session : null, photos: live ? (draft.photos ?? {}) : {}, reading: String(draft.reading ?? ''), step: Number(draft.step) || 0 };
  } catch {
    return null;
  }
}

// A full or blocked storage only costs the resume, never the trip.
export const saveTripCheck = (driverId: string, tripId: string, draft: TripCheckDraft) =>
  Promise.resolve(AsyncStorage.setItem(keyOf(driverId, tripId), JSON.stringify(draft))).catch(() => undefined);

export const clearTripCheck = (driverId: string, tripId: string) => Promise.resolve(AsyncStorage.removeItem(keyOf(driverId, tripId))).catch(() => undefined);

/**
 * A copy of the photo that is still readable after a refresh. A browser's blob: address dies with the page, so there it is
 * a small picture held as text; a phone's file address stays as it is.
 */
export function keepablePhoto(uri: string): Promise<string> {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || uri.startsWith('data:')) return Promise.resolve(uri);
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(uri);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.7));
      } catch {
        resolve(uri);
      }
      return undefined;
    };
    img.onerror = () => resolve(uri);
    img.src = uri;
  });
}
