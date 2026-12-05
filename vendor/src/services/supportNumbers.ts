// The office's support number for this app (admin Updates → Support Numbers). Followed live once signed in; the last one
// is kept so the sign-in and help screens show it at the next start. Off in the admin panel means the built-in number.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';
import { SUPPORT } from '../config/constants';

const AUDIENCE = 'vendor';
const KEY = `nesam.support.${AUDIENCE}`;
const BUILT_IN = { ...SUPPORT };

const mobile = (v: unknown): string => (typeof v === 'string' && /^[6-9]\d{9}$/.test(v) ? v : '');

export function applySupport(number: unknown): void {
  const n = (number ?? {}) as { on?: unknown; phone?: unknown; whatsapp?: unknown };
  const phone = n.on === true ? mobile(n.phone) : '';
  const whatsapp = `91${mobile(n.whatsapp) || phone}`;
  Object.assign(SUPPORT, phone
    ? { phone: `+91${phone}`, display: `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`, whatsapp, whatsappUrl: `https://wa.me/${whatsapp}` }
    : BUILT_IN);
}

export async function restoreSupportNumbers(): Promise<void> {
  try {
    const kept = await AsyncStorage.getItem(KEY);
    if (kept) applySupport(JSON.parse(kept));
  } catch {
    // The built-in number stays.
  }
}

export function watchSupportNumbers(): () => void {
  return onSnapshot(
    doc(db, 'settings', 'updates'),
    (snap) => {
      const number = (snap.data() as { support?: Record<string, unknown> } | undefined)?.support?.[AUDIENCE] ?? null;
      applySupport(number);
      void AsyncStorage.setItem(KEY, JSON.stringify(number)).catch(() => undefined);
    },
    () => undefined,
  );
}
