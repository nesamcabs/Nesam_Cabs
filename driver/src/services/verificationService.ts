/**
 * Pre-trip evidence: the driver's own selfie, then the vehicle front, taken live with
 * the in-app camera inside a short-lived session the server issues. Each photo is
 * uploaded to a path the server named and then checked by the server; a retake
 * is a brand-new upload. The gallery is never offered, and nothing here can mark
 * a trip verified by itself — the server decides and records every photo's signals.
 */
import { ref, uploadBytes } from 'firebase/storage';
import { storage } from '../config/firebase';
import { CLIENT_PLATFORM } from './platform';
import { callFunction } from './callables';
import { uriToBlob } from './storageService';
import type { Fix } from './tripService';

export type Slot = 'selfie' | 'front' | 'odometer';
export const SLOTS: { slot: Slot; label: string; hint: string }[] = [
  { slot: 'selfie', label: 'Driver Selfie', hint: 'Face the camera with your face fully visible. Remove sunglasses and keep your cap off.' },
  { slot: 'front', label: 'Vehicle Front', hint: 'Stand in front so the whole front and the number plate are visible.' },
  // Asked on a One Way, Round Trip, Multicity or Airport trip (the server says which photos a check needs).
  { slot: 'odometer', label: 'Odometer', hint: 'Ignition on. The kilometre reading must be sharp and fill the frame.' },
];

export interface CaptureSession {
  sessionId: string;
  expiresAtMs: number;
  vehicleNumber: string;
  /** The photos this check needs, by the office's setting. */
  slots?: { slot: Slot }[];
}

export interface Challenge {
  slot: Slot;
  instruction: string;
  code: string;
  expiresAtMs: number;
  storagePath: string;
}

/** A session for one trip (its booking id), or for a whole local duty ({ shiftId }) — the duty is checked once, before it starts. */
export const createCaptureSession = (target: string | { shiftId: string }) =>
  callFunction<unknown, CaptureSession>('createCaptureSession', typeof target === 'string' ? { bookingId: target, platform: CLIENT_PLATFORM, odometerPhoto: true } : { shiftId: target.shiftId, platform: CLIENT_PLATFORM });

/** The ending odometer photo of a running trip; taking it is all there is to do (no finalize step). */
export const createEndOdometerSession = (bookingId: string) =>
  callFunction<unknown, CaptureSession>('createCaptureSession', { bookingId, platform: CLIENT_PLATFORM, phase: 'end' });

/** What a trip's check needs (a selfie or not), asked before the steps are shown. Starts nothing. */
export const getTripCheckPlan = (bookingId: string) =>
  callFunction<unknown, CaptureSession>('createCaptureSession', { bookingId, platform: CLIENT_PLATFORM, planOnly: true, odometerPhoto: true });

export const getSlotChallenge =(sessionId: string, slot: Slot) => callFunction<unknown, Challenge>('getSlotChallenge', { sessionId, slot });

/** Uploads the camera photo to the server-issued path, tagged as a camera capture for this session and slot. */
export async function uploadCapture(challenge: Challenge, sessionId: string, fileUri: string): Promise<void> {
  const blob = await uriToBlob(fileUri);
  await uploadBytes(ref(storage, challenge.storagePath), blob, {
    contentType: 'image/jpeg',
    customMetadata: { source: 'camera_session', sessionId, slot: challenge.slot },
  });
}

export const submitCapturePhoto = (args: { sessionId: string; slot: Slot; storagePath: string; capturedAt: number; gps: Fix | null }) =>
  callFunction<unknown, { accepted: boolean; flagged: boolean }>(
    'submitCapturePhoto',
    { sessionId: args.sessionId, slot: args.slot, storagePath: args.storagePath, capturedAt: args.capturedAt, gps: args.gps ?? undefined },
    120000,
  );

/** A trip needs the odometer reading; a local duty (selfie only) sends none. */
export const finalizeVehicleVerification = (sessionId: string, odometerReading?: number) =>
  callFunction<unknown, { ok: boolean; flagged: boolean }>('finalizeVehicleVerification', { sessionId, odometerReading });

/** Test accounts only (the office turns it on for a driver): finishes the trip's check without photos. The server refuses anyone else. */
export const finalizeVehicleVerificationTest = (sessionId: string, odometerReading: number) =>
  callFunction<unknown, { ok: boolean; flagged: boolean }>('finalizeVehicleVerification', { sessionId, odometerReading, skipPhotos: true });
