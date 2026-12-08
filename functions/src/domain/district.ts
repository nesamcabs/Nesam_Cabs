// The district of a booked place, for what partners see before a duty is theirs ("Theni → Madurai"). Read from the
// place's PIN code, else from a district or a listed town named in its address. '' when it cannot be told: the card then
// keeps the area name. Pure.
import { PINCODES_BY_CITY } from './pincodeCities';
import { ZONES_BY_CITY } from './placeZones';

/** The districts of Tamil Nadu and Puducherry, each with the other ways it is written. */
const TAMIL: Record<string, string[]> = {
  Ariyalur: [], Chengalpattu: ['chengalpet'], Chennai: ['madras'], Coimbatore: ['kovai'], Cuddalore: [], Dharmapuri: [], Dindigul: [], Erode: [],
  Kallakurichi: [], Kanchipuram: ['kancheepuram'], Kanyakumari: ['kanniyakumari'], Karur: [], Krishnagiri: [], Madurai: [], Mayiladuthurai: [],
  Nagapattinam: [], Namakkal: [], Nilgiris: ['the nilgiris'], Perambalur: [], Pudukkottai: [], Ramanathapuram: [], Ranipet: [], Salem: [],
  Sivaganga: ['sivagangai'], Tenkasi: [], Thanjavur: ['tanjore'], Theni: [], Thoothukudi: ['tuticorin'], Tiruchirappalli: ['trichy', 'tiruchirapalli', 'tiruchi'],
  Tirunelveli: ['nellai'], Tirupathur: ['tirupattur'], Tiruppur: ['tirupur'], Tiruvallur: ['thiruvallur'], Tiruvannamalai: ['thiruvannamalai'],
  Tiruvarur: ['thiruvarur'], Vellore: [], Viluppuram: ['villupuram'], Virudhunagar: [], Puducherry: ['pondicherry', 'pondy'],
};
/** Towns the PIN code list keeps under their own name. */
const TOWN_DISTRICT: Record<string, string> = {
  chidambaram: 'Cuddalore', coonoor: 'Nilgiris', hosur: 'Krishnagiri', karaikudi: 'Sivaganga', kodaikanal: 'Dindigul', kumbakonam: 'Thanjavur',
  mahabalipuram: 'Chengalpattu', mettupalayam: 'Coimbatore', nagercoil: 'Kanyakumari', ooty: 'Nilgiris', palani: 'Dindigul', pollachi: 'Coimbatore',
  rameswaram: 'Ramanathapuram', sivakasi: 'Virudhunagar', yercaud: 'Salem', periyakulam: 'Theni', bodinayakanur: 'Theni', cumbum: 'Theni',
  andipatti: 'Theni', koduvilarpatty: 'Theni', rameshwaram: 'Ramanathapuram',
};
/** The states next door, whose places the PIN code list names by city or district. */
const NEIGHBOURS = ['29', '32', '36', '37', '34'];

const titled = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const NAMES = new Map<string, string>();
for (const [district, others] of Object.entries(TAMIL)) for (const name of [district.toLowerCase(), ...others]) NAMES.set(name, district);

let byPin: Map<string, string> | null = null;
function pins(): Map<string, string> {
  if (byPin) return byPin;
  byPin = new Map();
  const put = (list: string, name: string) => { for (const pin of list.split(' ')) if (!byPin!.has(pin)) byPin!.set(pin, name); };
  const entries = Object.entries(PINCODES_BY_CITY).map(([key, list]) => { const [state, city] = key.split('|'); return { state: state!, city: city!, list }; });
  // A district's own list first, so a PIN code also listed under one of its towns reads as the district.
  for (const e of entries) if (e.state === '33' && NAMES.has(e.city)) put(e.list, NAMES.get(e.city)!);
  for (const e of entries) if (e.state === '33' && TOWN_DISTRICT[e.city]) put(e.list, TOWN_DISTRICT[e.city]!);
  for (const e of entries) if (NEIGHBOURS.includes(e.state)) put(e.list, titled(e.city));
  return byPin;
}

const NEIGHBOUR_CITIES = new Map(Object.keys(PINCODES_BY_CITY).map((key) => key.split('|')).filter(([state]) => NEIGHBOURS.includes(state!)).map(([, city]) => [city!, titled(city!)] as const));

const partsOf = (value: string): string[] => value.split(',')
  .map((p) => p.replace(/\b\d{6}\b/g, '').replace(/[.]/g, '').replace(/\s+(district|dist|dt)$/i, '').trim().toLowerCase()).filter(Boolean);

/** The district named by these texts (the address first, then the place's name); '' when none says. */
export function districtOf(...texts: (string | undefined)[]): string {
  const given = texts.filter((t): t is string => !!t);
  for (const t of given) {
    const pin = /\b([1-9]\d{2}\s?\d{3})\b/.exec(t)?.[1]?.replace(/\s/g, '');
    const found = pin ? pins().get(pin) : undefined;
    if (found) return found;
  }
  // From the end, where an address names its town and district: "Kamarajar Road, Madurai, Tamil Nadu".
  const parts = given.flatMap((t) => partsOf(t).reverse());
  const exact = parts.map((p) => NAMES.get(p) ?? TOWN_DISTRICT[p] ?? NEIGHBOUR_CITIES.get(p)).find(Boolean);
  if (exact) return exact;
  for (const part of parts) {
    for (const [district, areas] of Object.entries(ZONES_BY_CITY)) {
      const name = NAMES.get(district);
      // Short and compass names ("East") belong to many places.
      if (name && areas.some((a) => a.length > 5 && a.toLowerCase() === part)) return name;
    }
  }
  // "Trichy Airport", "Madurai Junction": a district's name at the start of a place's name.
  const leading = parts.map((p) => NAMES.get(p.replace(/\s+(international airport|airport|central|junction|railway station|new bus stand|bus stand|city|town)$/, ''))).find(Boolean);
  return leading ?? '';
}
