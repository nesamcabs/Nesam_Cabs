// DVF-20 (11 Dec 2026): errors that would crash the app or fail silently are sent to the office (functions/src/clientErrors.ts).
// No extra library: JavaScript errors and rejected promises only (a native crash needs a native crash reporter).
// Sent only while signed in, at most a few a session, never twice the same message, and never a problem itself: reporting
// must not break the app. The app's own error screen / behaviour is unchanged (the previous handler still runs).
import { Platform } from 'react-native';
import * as Application from 'expo-application';
import { auth } from '../config/firebase';
import { callFunction } from './callables';

const APP = 'driver';
const MAX_PER_SESSION = 10;
const sent = new Set<string>();
let installed = false;

/** Sends one error (best effort). Use for caught errors worth seeing too. */
export function reportError(err: unknown, fatal = false, route = ''): void {
  try {
    if (!auth.currentUser || sent.size >= MAX_PER_SESSION) return;
    const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'Unknown error');
    const message = String(e.message || e.name || 'Error').slice(0, 300);
    if (sent.has(message)) return;
    sent.add(message);
    void callFunction('reportClientError', {
      app: APP, message, stack: String(e.stack ?? '').slice(0, 2000), fatal, route,
      appVersion: Application.nativeApplicationVersion ?? '', platform: Platform.OS,
    }, 15000).catch(() => undefined);
  } catch {
    /* reporting never breaks the app */
  }
}

/** Installs the handlers once, at app start (index.ts). */
export function installErrorReporting(): void {
  if (installed) return;
  installed = true;
  try {
    const g = globalThis as unknown as {
      ErrorUtils?: { getGlobalHandler(): (e: unknown, fatal?: boolean) => void; setGlobalHandler(h: (e: unknown, fatal?: boolean) => void): void };
      addEventListener?: (type: string, fn: (ev: { reason?: unknown; error?: unknown; message?: string }) => void) => void;
    };
    if (g.ErrorUtils) {
      const previous = g.ErrorUtils.getGlobalHandler();
      g.ErrorUtils.setGlobalHandler((e, fatal) => {
        reportError(e, fatal === true);
        previous(e, fatal);
      });
    }
    if (Platform.OS === 'web' && g.addEventListener) {
      g.addEventListener('error', (ev) => reportError(ev.error ?? ev.message, false));
      g.addEventListener('unhandledrejection', (ev) => reportError(ev.reason, false));
    }
  } catch {
    /* never stop the app from starting */
  }
}
