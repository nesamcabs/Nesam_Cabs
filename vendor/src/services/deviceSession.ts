// This phone's sign-in (functions/src/deviceControl.ts). The app reports its phone when it opens, when it comes back to
// the front and every few minutes. A phone logged out by the office, the Nesam Partner or a newer sign-in signs out.
import { useEffect, useRef } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { callFunction } from './callables';

const CHECK_EVERY_MS = 2 * 60 * 1000;
const KEY = 'nesam.deviceId';

const phoneName = (): string => {
  const c = Platform.constants as { Manufacturer?: string; Brand?: string; Model?: string };
  return [c.Manufacturer || c.Brand, c.Model].filter(Boolean).join(' ') || (Platform.OS === 'ios' ? 'iPhone' : 'Phone');
};

const MESSAGES = {
  ended: 'You were signed out of this phone because your ID was signed in on another phone, or it was logged out from your account or by NESAM. Sign in again with OTP to use this phone.',
  blocked: 'NESAM office has blocked this phone for your ID. Please call the office.',
  busy: 'Your ID is in use on another phone. Please call the NESAM office.',
} as const;

/** Stays the same after a reinstall on Android and iOS; elsewhere a number kept on this phone. */
async function deviceId(): Promise<string> {
  try {
    const id = Platform.OS === 'android' ? Application.getAndroidId() : Platform.OS === 'ios' ? await Application.getIosIdForVendorAsync() : '';
    if (id) return `${Platform.OS}-${id}`;
  } catch {
    /* fall through to a kept number */
  }
  let kept = await AsyncStorage.getItem(KEY);
  if (!kept) {
    kept = `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    await AsyncStorage.setItem(KEY, kept);
  }
  return kept;
}

/** So the server can stop pushes to a phone once it is logged out. Never asks for permission. */
async function pushToken(): Promise<string> {
  if (Platform.OS === 'web') return '';
  try {
    if (!(await Notifications.getPermissionsAsync()).granted) return '';
    const t = await Notifications.getDevicePushTokenAsync();
    return typeof t.data === 'string' ? t.data : '';
  } catch {
    return '';
  }
}

export function useDeviceSession(uid: string | undefined, role: 'driver' | 'vendor', signOut: () => void): void {
  const leave = useRef(signOut);
  useEffect(() => { leave.current = signOut; }, [signOut]);

  useEffect(() => {
    if (!uid) return undefined;
    let alive = true;
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const name = Platform.OS === 'web' ? 'Web browser' : phoneName();
        const { result } = await callFunction<unknown, { result: 'ok' | keyof typeof MESSAGES }>('registerDevice', {
          role, deviceId: await deviceId(), name, platform: Platform.OS, appVersion: Application.nativeApplicationVersion ?? '', pushToken: await pushToken(),
        }, 30000);
        if (alive && result !== 'ok' && MESSAGES[result]) {
          alive = false;
          Alert.alert('Signed out', MESSAGES[result]);
          leave.current();
        }
      } catch {
        /* no network, or a server without this feature: the app carries on */
      } finally {
        busy = false;
      }
    };
    void check();
    const timer = setInterval(() => { if (alive && AppState.currentState !== 'background') void check(); }, CHECK_EVERY_MS);
    const back = AppState.addEventListener('change', (s) => { if (alive && s === 'active') void check(); });
    return () => {
      alive = false;
      clearInterval(timer);
      back.remove();
    };
  }, [uid, role]);
}
