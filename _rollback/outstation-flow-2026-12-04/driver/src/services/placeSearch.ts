// Address search and map-pin names for the driver's saved places (Go-To). Both go through the booking server's Google Maps
// proxy (searchGooglePlaces, reverseGoogleGeocode), the same one the customer apps use, so no map key is kept in the app.
import { callFunction } from './callables';
import { reverseCity } from './locationService';

export interface FoundPlace {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

/** Places matching what the driver typed, nearest first when the phone's position is known. Throws a readable error. */
export async function searchPlaces(query: string, near?: { lat: number; lng: number } | null): Promise<FoundPlace[]> {
  const res = await callFunction<{ query: string; near?: { lat: number; lng: number } }, { places?: FoundPlace[] }>(
    'searchGooglePlaces',
    near ? { query, near: { lat: near.lat, lng: near.lng } } : { query },
    15000,
  );
  return Array.isArray(res?.places) ? res.places : [];
}

/** One line for a found place: its name, then its address when the address does not already start with it. */
export const placeLine = (p: Pick<FoundPlace, 'name' | 'address'>): string =>
  !p.name || p.address.toLowerCase().startsWith(p.name.toLowerCase()) ? p.address : `${p.name}, ${p.address}`;

/** The address at a point on the map; the town, else the coordinates, when the lookup fails. Never throws. */
export async function addressAt(lat: number, lng: number): Promise<string> {
  try {
    const res = await callFunction<{ lat: number; lng: number }, { place?: { name?: string; address?: string } }>('reverseGoogleGeocode', { lat, lng }, 15000);
    const place = res?.place;
    if (place?.address) return placeLine({ name: place.name ?? '', address: place.address });
  } catch {
    // Falls back below.
  }
  const town = await reverseCity(lat, lng).catch(() => '');
  return town || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}
