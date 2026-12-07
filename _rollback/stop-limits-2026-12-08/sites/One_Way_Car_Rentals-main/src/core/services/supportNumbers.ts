// The office's support number (admin Updates → Support Numbers). Asked from the server, so a signed-out visitor gets it too;
// the last answer is kept for the next start. Off in the admin panel means the built-in number.
import { SUPPORT } from '../config/constants';
import { callFunction } from './callables';

export interface SupportStore { getItem(key: string): string | null | Promise<string | null>; setItem(key: string, value: string): unknown }

const BRAND = 'onewaycarrentals';
const KEY = `nesam.support.${BRAND}`;
const BUILT_IN = { ...SUPPORT };

const mobile = (v: unknown): string => (typeof v === 'string' && /^[6-9]\d{9}$/.test(v) ? v : '');

export function applySupport(number: unknown): void {
  const n = (number ?? {}) as { phone?: unknown; whatsapp?: unknown };
  const phone = mobile(n.phone);
  Object.assign(SUPPORT, phone
    ? { phone: `+91${phone}`, display: `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`, whatsapp: `91${mobile(n.whatsapp) || phone}` }
    : BUILT_IN);
}

export async function loadSupportNumbers(store?: SupportStore): Promise<void> {
  try {
    const kept = await store?.getItem(KEY);
    if (kept) applySupport(JSON.parse(kept));
  } catch {
    // No storage, or a damaged copy: the server is asked anyway.
  }
  try {
    const r = await callFunction<Record<string, never>, { numbers?: Record<string, unknown> }>('getSupportNumbers', {}, 20000);
    if (!r?.numbers) return;
    applySupport(r.numbers[BRAND]);
    await store?.setItem(KEY, JSON.stringify(r.numbers[BRAND] ?? null));
  } catch {
    // Offline or an older server: the number in hand stays.
  }
}
