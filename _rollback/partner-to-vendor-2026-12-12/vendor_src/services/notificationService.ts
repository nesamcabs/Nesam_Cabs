/**
 * Push notifications. Three Android channels, each with its own tone (the same
 * three the web panels play): new booking, approval, general. The channel ids and
 * sound files match what the server sends (functions/src/notify.ts), and the
 * sounds are bundled into the app by the expo-notifications plugin.
 *
 * Registration stores this phone's FCM token in device_tokens with the audience of
 * this app (rules: a device may create and delete only its own). The server pushes
 * each audience's notifications only to that audience's app, so one login that is a
 * rider, a driver and a vendor gets each push on the right app only. While the app is
 * open the in-app popups show the notification and play the tone themselves, so the
 * system banner is suppressed.
 */
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import type { NotificationSound } from '../types/notifications';

export const CHANNELS: Record<NotificationSound, { id: string; name: string; sound: string; vibration: number[]; light: string }> = {
  new_booking: { id: 'nesam_new_booking', name: 'New bookings', sound: 'new_booking.wav', vibration: [0, 250, 150, 250, 150, 400], light: '#2563EB' },
  approval: { id: 'nesam_approval', name: 'Approvals', sound: 'approval.wav', vibration: [0, 200, 100, 200], light: '#16A34A' },
  general: { id: 'nesam_general', name: 'General', sound: 'general.wav', vibration: [0, 250], light: '#6F7785' },
};

const TONE_FILES: Record<NotificationSound, number> = {
  new_booking: require('../../assets/sounds/new_booking.wav') as number,
  approval: require('../../assets/sounds/approval.wav') as number,
  general: require('../../assets/sounds/general.wav') as number,
};

/** The only audience this app serves; pushes for any other audience are not ours. */
export const APP_AUDIENCE = 'vendor' as const;

let handlerSet = false;

/** Creates the channels and installs the foreground handler. Safe to call more than once. */
export async function setupNotifications(): Promise<void> {
  if (!handlerSet) {
    handlerSet = true;
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
    });
  }
  if (Platform.OS !== 'android') return;
  await Promise.all(
    (Object.keys(CHANNELS) as NotificationSound[]).map((k) =>
      Notifications.setNotificationChannelAsync(CHANNELS[k].id, {
        name: CHANNELS[k].name,
        importance: k === 'general' ? Notifications.AndroidImportance.DEFAULT : Notifications.AndroidImportance.HIGH,
        sound: CHANNELS[k].sound,
        vibrationPattern: CHANNELS[k].vibration,
        lightColor: CHANNELS[k].light,
        enableVibrate: true,
      }),
    ),
  );
}

/** Where this phone keeps the id of its own device_tokens record, so Log out can remove it (DVF-03). */
const PUSH_RECORD_KEY = 'nesam.vendor.pushRecord';

/**
 * Removes this phone's push registration for the signed-in account. Called on Log out, before signing out (the rules let
 * only the owner delete it). Never throws and gives up after a few seconds, so Log out still works offline; the server
 * then stops using a token that a newer account registered on the same phone.
 */
export async function unregisterPush(): Promise<void> {
  const id = await AsyncStorage.getItem(PUSH_RECORD_KEY).catch(() => null);
  if (!id) return;
  const removed = deleteDoc(doc(db, 'device_tokens', id)).then(() => true, () => false);
  const done = await Promise.race([removed, new Promise<boolean>((r) => setTimeout(() => r(false), 4000))]);
  if (done) await AsyncStorage.removeItem(PUSH_RECORD_KEY).catch(() => undefined);
}

/** Small stable hash so one device token maps to one document id. */
function tokenKey(token: string): string {
  let h = 5381;
  for (let i = 0; i < token.length; i++) h = ((h << 5) + h + token.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export type PushRegistration = 'registered' | 'denied' | 'unavailable';

/** Asks permission (once) and stores this device's push token for the signed-in user. */
export async function registerForPush(uid: string, role: 'driver' | 'vendor' | 'customer'): Promise<PushRegistration> {
  // The web panel has no web-push set-up (no VAPID key or service worker): it shows notifications in the page instead, and
  // asking expo-notifications for a token there only fails and logs a warning.
  if (Platform.OS === 'web') return 'unavailable';
  try {
    await setupNotifications();
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return 'denied';
    const t = await Notifications.getDevicePushTokenAsync();
    const token = typeof t.data === 'string' ? t.data : '';
    if (!token) return 'unavailable';
    // The role is part of the id: the same login registers separately from each app it uses.
    const id = `${uid}_${role}_${tokenKey(token)}`;
    const ref = doc(db, 'device_tokens', id);
    // DVF-03: the record is made afresh at every sign-in, so its time says who used this phone last. When two people have
    // signed in on one phone, the server sends that phone only the newer one's notifications (functions/src/notify.ts).
    await deleteDoc(ref).catch(() => undefined);
    try {
      await setDoc(ref, { ownerId: uid, token, platform: Platform.OS, role, createdAt: serverTimestamp() });
    } catch (err) {
      // Rules allow create only: a record that could not be removed above stays as it is.
      if ((err as { code?: string }).code !== 'permission-denied') throw err;
    }
    await AsyncStorage.setItem(PUSH_RECORD_KEY, id).catch(() => undefined);
    return 'registered';
  } catch {
    return 'unavailable';
  }
}

const players: Partial<Record<NotificationSound, AudioPlayer>> = {};

/** How long a tone the browser refused is still worth playing: as long as an ordinary popup stays up. */
const HELD_TONE_MS = 8000;
let held: { tone: NotificationSound; times: number; at: number } | null = null;

/** Keeps a refused tone and plays it on the first click or key press, which is when the browser allows sound. */
function holdTone(tone: NotificationSound, times: number): void {
  const waiting = held !== null;
  held = { tone, times, at: Date.now() };
  if (waiting || typeof window === 'undefined') return;
  const release = () => {
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('keydown', release, true);
    const h = held;
    held = null;
    if (h && Date.now() - h.at < HELD_TONE_MS) playTone(h.tone, h.times);
  };
  window.addEventListener('pointerup', release, true);
  window.addEventListener('keydown', release, true);
}

/** Plays one of the three tones while the app is open. Never throws. */
export function playTone(tone: NotificationSound, times = 1): void {
  // Browsers refuse sound until the page has been clicked or typed in once; asking earlier only logs an error.
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.userActivation && !navigator.userActivation.hasBeenActive) {
    holdTone(tone, times);
    return;
  }
  try {
    const player = (players[tone] ??= createAudioPlayer(TONE_FILES[tone]));
    for (let i = 0; i < times; i++) {
      setTimeout(() => {
        try {
          void player.seekTo(0);
          player.play();
        } catch {
          /* a tone must never break the app */
        }
      }, i * 900);
    }
  } catch {
    /* audio unavailable */
  }
}

/** Calls back with the page a tapped push points to (only pushes for this app's audience). Returns an unsubscribe. */
export function onPushOpened(cb: (data: { page: string; bookingId: string }) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    const d = (r.notification.request.content.data ?? {}) as Record<string, unknown>;
    if (typeof d.audience === 'string' && d.audience && d.audience !== APP_AUDIENCE) return;
    cb({ page: typeof d.page === 'string' ? d.page : '', bookingId: typeof d.bookingId === 'string' ? d.bookingId : '' });
  });
  return () => sub.remove();
}
