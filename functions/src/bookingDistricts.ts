// A booking's pickup and drop districts, found from the map point (a shop's name says nothing about its district) and
// kept on the booking as pickupDistrict / dropDistrict. Without a map answer the address is read (domain/district.ts).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { type DocumentData } from 'firebase-admin/firestore';
import { db } from './admin';
import { inIndia, requirePermission, text } from './shared';
import { districtOf } from './domain/district';

const MOST = 30;

/** Google's district (administrative area level 3 in India) of a point; '' when it cannot be asked or does not say. */
async function districtAt(lat: number, lng: number): Promise<string> {
  const key = (process.env.GOOGLE_MAPS_SERVER_API_KEY ?? '').trim();
  if (!key || !inIndia(lat, lng)) return '';
  try {
    const params = new URLSearchParams({ latlng: `${lat},${lng}`, key, language: 'en', region: 'in' });
    const response = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${params}`, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return '';
    const results = ((await response.json()) as { results?: { address_components?: { long_name?: string; types?: string[] }[] }[] }).results ?? [];
    const parts = results.flatMap((r) => r.address_components ?? []);
    for (const level of ['administrative_area_level_3', 'administrative_area_level_2']) {
      const name = parts.find((c) => c.types?.includes(level))?.long_name?.replace(/\s+district$/i, '').trim();
      // The listed spelling where we have one ("Trichy" → Tiruchirappalli). A "Division" is not a district.
      if (name && !/division/i.test(name)) return districtOf(name) || name;
    }
    return '';
  } catch {
    return '';
  }
}

const endOf = async (b: DocumentData, end: 'pickup' | 'drop'): Promise<string> =>
  (await districtAt(Number(b[`${end}Lat`] ?? b[`${end}Latitude`]), Number(b[`${end}Lng`] ?? b[`${end}Longitude`])))
  || districtOf(text(b[`${end}Address`], 300), text(b[end], 150));

/** Fills in what the booking does not have yet. Never fails: a district is for reading, nothing depends on it. */
export async function ensureBookingDistricts(bookingId: string): Promise<void> {
  try {
    const ref = db.doc(`bookings/${bookingId}`);
    const b = (await ref.get()).data();
    if (!b || (text(b.pickupDistrict, 80) && text(b.dropDistrict, 80))) return;
    const [pickupDistrict, dropDistrict] = await Promise.all([
      text(b.pickupDistrict, 80) || endOf(b, 'pickup'),
      text(b.dropDistrict, 80) || endOf(b, 'drop'),
    ]);
    const patch = { ...(pickupDistrict ? { pickupDistrict } : {}), ...(dropDistrict ? { dropDistrict } : {}) };
    if (Object.keys(patch).length) await ref.update(patch);
  } catch (e) {
    console.warn('[districts] not filled', bookingId, e instanceof Error ? e.message : e);
  }
}

/** The office's booking lists ask for the rows that have no district yet. */
export const fillBookingDistricts = onCall({ timeoutSeconds: 60 }, async (request) => {
  await requirePermission(request.auth, 'operations');
  const ids = request.data?.bookingIds;
  if (!Array.isArray(ids)) throw new HttpsError('invalid-argument', 'Name the bookings.');
  const wanted = [...new Set(ids.slice(0, MOST).map((id) => text(id, 128)).filter((id) => /^[A-Za-z0-9_-]+$/.test(id)))];
  await Promise.all(wanted.map((id) => ensureBookingDistricts(id)));
  return { checked: wanted.length };
});
