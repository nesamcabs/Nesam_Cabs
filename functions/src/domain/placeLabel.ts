// The place name partners see on an open duty. A place the customer chose by dropping a map pin can be saved as "Pinned location"
// or as bare coordinates; partners then read the area taken from its address instead. Only the area is shared (locality, town and
// state): the exact address stays private until the duty is theirs. Pure functions only.

const PIN_ONLY = /^\s*(pinned location\b.*|-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+)\s*$/i;
const STATE_ONLY = /^(tamil\s*nadu|kerala|karnataka|andhra\s*pradesh|telangana|puducherry|pondicherry|maharashtra|goa|odisha|orissa)$/i;
/** A Google plus code ("7JW4+8Q"), which is not a place a driver can read. */
const PLUS_CODE = /\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\b/gi;

export const isPinOnly = (name: string): boolean => PIN_ONLY.test(name);

/**
 * A looked-up address without its plus codes. When only the state and country are left, `name` (the area, street or town)
 * goes in front, so a pin never reads as just "Tamil Nadu". '' when nothing readable is left.
 */
export function readableAddress(address: string, name = ''): string {
  const clean = (v: string) => v.split(',').map((p) => p.replace(PLUS_CODE, '').trim()).filter(Boolean);
  const parts = clean(address || '');
  const vague = parts.every((p) => /^india$/i.test(p) || STATE_ONLY.test(p.replace(/\b\d{6}\b/g, '').trim()));
  const front = vague ? clean(name).filter((n) => !parts.includes(n)) : [];
  return [...front, ...parts].join(', ');
}

/** "Koduvilarpatty, Theni, Tamil Nadu" from a full address; '' when the address names no area. */
export function areaOf(address: string): string {
  const parts = (address || '').split(',').map((p) => p.replace(/\b\d{6}\b/g, '').replace(PLUS_CODE, '').trim()).filter(Boolean);
  const state = parts.find((p) => STATE_ONLY.test(p)) ?? '';
  const named = parts.filter((p) => !STATE_ONLY.test(p) && !/^india$/i.test(p)
    // Coordinates, door numbers and the stand-in texts are not an area.
    && !/^(no\.?\s*)?-?\d/i.test(p) && !/\d+\s*\/\s*\d+/.test(p) && !/pinned location|unnamed road|city limits|city disposal/i.test(p));
  const area = [...new Set(named)].slice(-2);
  return area.length ? [...area, state].filter(Boolean).join(', ') : '';
}

/** The booked place's own name, or its area when the name is only a map pin (the name is kept when no area is known). */
export function partnerPlace(name: string, address: string): string {
  if (name && !isPinOnly(name)) return name;
  return areaOf(address) || name;
}
