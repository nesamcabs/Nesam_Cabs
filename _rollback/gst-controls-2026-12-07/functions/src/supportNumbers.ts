// The office's support numbers (settings/updates.support, admin sidebar Updates → Support Numbers). Websites and apps ask
// for them without signing in; emails and the chat assistant use them too. An audience with none keeps the built-in number.
import { onCall } from 'firebase-functions/v2/https';
import { db } from './admin';
import { BRANDS } from './mailer';
import { supportNumbersOf, type SupportAudience, type SupportNumber } from './domain/updates';

const KEEP_MS = 60_000;
let cached: { at: number; value: Partial<Record<SupportAudience, SupportNumber>> } | null = null;
const builtIn = Object.fromEntries(Object.values(BRANDS).map((b) => [b.id, { supportPhone: b.supportPhone, supportPhoneDisplay: b.supportPhoneDisplay, whatsapp: b.whatsapp }]));

export const displayNumber = (phone: string) => `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`;

/** Reads the numbers (at most once a minute) and puts the customer ones on the email brands. Never throws. */
export async function refreshSupportNumbers(): Promise<Partial<Record<SupportAudience, SupportNumber>>> {
  if (cached && Date.now() - cached.at < KEEP_MS) return cached.value;
  try {
    const value = supportNumbersOf((await db.doc('settings/updates').get()).data());
    cached = { at: Date.now(), value };
    for (const brand of Object.values(BRANDS)) {
      const n = value[brand.id];
      Object.assign(brand, n ? { supportPhone: `+91${n.phone}`, supportPhoneDisplay: displayNumber(n.phone), whatsapp: `91${n.whatsapp}` } : builtIn[brand.id]);
    }
    return value;
  } catch (err) {
    console.warn('support numbers could not be read', err);
    return cached?.value ?? {};
  }
}

export const getSupportNumbers = onCall(async () => ({ numbers: await refreshSupportNumbers() }));

/** Rewrites the built-in customer number inside finished text (the chat assistant's replies) with the brand's own. */
export function withSupportNumber<T>(value: T, n: SupportNumber | undefined): T {
  if (!n) return value;
  return JSON.parse(JSON.stringify(value)
    .split('+91 90250 99990').join(displayNumber(n.phone))
    .split('+919025099990').join(`+91${n.phone}`)
    .split('919025099990').join(`91${n.whatsapp}`)) as T;
}
