// The hill stations the server detects by pincode. A copy of functions/src/domain/hillStations.ts (HILL_STATIONS): change both together.
import { gstStateGroups } from "./gstStates";

/** A state or union territory by name. */
export type HillState = string;
/** `near`: set when a pincode also serves a town below; the server then wants the map point inside this circle on the hill. */
export interface HillStation { id: string; name: string; tamil: string; state: HillState; pincodes: string[]; near?: HillCircle }
export interface HillCircle { lat: number; lng: number; km: number }

const st = (id: string, name: string, tamil: string, state: HillState, pincodes: string[], near?: HillCircle): HillStation => ({ id, name, tamil, state, pincodes, ...(near ? { near } : {}) });
const on = (lat: number, lng: number, km: number): HillCircle => ({ lat, lng, km });

/** Can one map point be charged by both? Only two circles that are apart cannot. */
export function circlesMeet(a?: HillCircle, b?: HillCircle): boolean {
  if (!a || !b) return true;
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h))) < a.km + b.km;
}

/** Every state and union territory, South India first. */
export const HILL_STATES: readonly HillState[] = gstStateGroups().flatMap(([, states]) => states.map(([, name]) => name));

export const HILL_STATIONS: readonly HillStation[] = [
  // ── Tamil Nadu ──
  st('ooty', 'Ooty', 'ஊட்டி', 'Tamil Nadu', ['643001', '643002', '643003', '643004', '643005', '643006', '643007', '643202', '643215', '643243']),
  st('coonoor', 'Coonoor', 'குன்னூர்', 'Tamil Nadu', ['643101', '643102', '643103', '643105', '643201', '643202', '643213', '643214', '643215', '643218', '643231', '643243']),
  st('kotagiri', 'Kotagiri', 'கோத்தகிரி', 'Tamil Nadu', ['643201', '643206', '643214', '643216', '643217', '643242']),
  st('kodaikanal', 'Kodaikanal', 'கொடைக்கானல்', 'Tamil Nadu', ['624101', '624103']),
  st('yercaud', 'Yercaud', 'ஏற்காடு', 'Tamil Nadu', ['636601', '636602']),
  st('valparai', 'Valparai', 'வால்பாறை', 'Tamil Nadu', ['642125', '642127', '642105', '642106', '642108', '642117']),
  st('topslip', 'Topslip', 'டாப்ஸ்லிப்', 'Tamil Nadu', ['642133']),
  st('megamalai', 'Megamalai', 'மேகமலை', 'Tamil Nadu', ['625519']),
  st('kolli-hills', 'Kolli Hills', 'கொல்லிமலை', 'Tamil Nadu', ['637411', '637415']),
  st('yelagiri', 'Yelagiri', 'ஏலகிரி', 'Tamil Nadu', ['635853']),
  st('jawadhu-hills', 'Jawadhu Hills', 'ஜவ்வாது மலை', 'Tamil Nadu', ['635703']),
  st('kalvarayan-hills', 'Kalvarayan Hills', 'கல்வராயன் மலை', 'Tamil Nadu', ['606209']),
  st('manjolai', 'Manjolai', 'மாஞ்சோலை', 'Tamil Nadu', ['627420', '627427']),
  st('kolukkumalai', 'Kolukkumalai', 'கொழுக்குமலை', 'Tamil Nadu', ['685618']),
  st('pandrimalai', 'Pandrimalai', 'பன்றிமலை', 'Tamil Nadu', ['624212']),
  st('thalavadi-hills', 'Thalavadi Hills', 'தாளவாடி மலை', 'Tamil Nadu', ['638461']),
  st('sirumalai', 'Sirumalai', 'சிறுமலை', 'Tamil Nadu', ['624003'], on(10.215, 78.0, 6)),
  st('pachamalai', 'Pachamalai', 'பச்சமலை', 'Tamil Nadu', ['621011'], on(11.325, 78.588, 4)),
  st('sitheri-hills', 'Sitheri Hills', 'சித்தேரி மலை', 'Tamil Nadu', ['636903'], on(11.89, 78.51, 6)),
  st('vathalmalai', 'Vathalmalai', 'வத்தல்மலை', 'Tamil Nadu', ['636804'], on(12.036, 78.214, 3)),
  st('bargur-hills', 'Bargur Hills', 'பர்கூர் மலை', 'Tamil Nadu', ['638501'], on(11.811, 77.545, 6)),
  st('thamaraikarai', 'Thamaraikarai', 'தாமரைக்கரை', 'Tamil Nadu', ['638501'], on(11.766, 77.562, 5)),
  st('kadambur-hills', 'Kadambur Hills', 'கடம்பூர் மலை', 'Tamil Nadu', ['638503'], on(11.626, 77.328, 5)),
  st('bodimettu', 'Bodimettu', 'போடிமெட்டு', 'Tamil Nadu', ['625582'], on(10.02, 77.265, 3)),
  st('kurangani', 'Kurangani', 'குரங்கணி', 'Tamil Nadu', ['625582'], on(10.083, 77.252, 4)),
  // Nilgiris: the whole district is hills, so the pincode alone decides.
  st('gudalur', 'Gudalur (Nilgiris)', 'கூடலூர்', 'Tamil Nadu', ['643211', '643212']),
  st('pandalur', 'Pandalur', 'பந்தலூர்', 'Tamil Nadu', ['643233']),
  st('kundah', 'Kundah · Manjoor', 'குந்தா · மஞ்சூர்', 'Tamil Nadu', ['643219']),
  st('pykara', 'Pykara · Glenmorgan', 'பைக்காரா', 'Tamil Nadu', ['643237']),
  st('naduvattam', 'Naduvattam', 'நடுவட்டம்', 'Tamil Nadu', ['643224']),
  st('emerald-avalanche', 'Emerald · Avalanche', 'எமரால்டு · அவலாஞ்சி', 'Tamil Nadu', ['643209']),
  st('devala', 'Devala', 'தேவாலா', 'Tamil Nadu', ['643270']),
  st('cherambadi', 'Cherambadi', 'சேரம்பாடி', 'Tamil Nadu', ['643205', '643220']),
  // Hill-only pincodes of the Palani, Anamalai and Manjolai hills.
  st('thandikudi', 'Thandikudi', 'தாண்டிக்குடி', 'Tamil Nadu', ['624216']),
  st('masinagudi', 'Masinagudi · Mudumalai', 'மசினகுடி', 'Tamil Nadu', ['643223']),
  st('nilgiris-hill-villages', 'Nilgiris · other hill villages', 'நீலகிரி மலைக் கிராமங்கள்', 'Tamil Nadu', ['643203', '643204', '643207', '643221', '643225', '643226', '643236', '643238', '643239', '643240', '643241', '643253']),
  st('pannaikadu', 'Pannaikadu', 'பன்னைக்காடு', 'Tamil Nadu', ['624210']),
  // Pincodes shared with a town: the map point must be on the hill.
  st('hasanur', 'Hasanur', 'ஹாசனூர்', 'Tamil Nadu', ['638401'], on(11.647, 77.127, 5)),
  st('germalam', 'Germalam', 'கெர்மாளம்', 'Tamil Nadu', ['638401'], on(11.612, 77.294, 5)),
  st('kongadai', 'Kongadai', 'கொங்காடை', 'Tamil Nadu', ['638501'], on(11.696, 77.462, 5)),
  st('kavalur', 'Kavalur · Javadi Hills', 'காவலூர்', 'Tamil Nadu', ['635701'], on(12.576, 78.827, 4)),
  // ── Kerala ──
  st('munnar', 'Munnar', 'மூணாறு', 'Kerala', ['685565', '685612', '685613', '685614', '685616']),
  st('thekkady', 'Thekkady', 'தேக்கடி', 'Kerala', ['685509']),
  st('vagamon', 'Vagamon', 'வாகமன்', 'Kerala', ['685501', '685503']),
  st('peermade', 'Peermade', 'பீர்மேடு', 'Kerala', ['685531']),
  st('ponmudi', 'Ponmudi', 'பொன்முடி', 'Kerala', ['695551']),
  st('wayanad', 'Wayanad', 'வயநாடு', 'Kerala', ['673121', '673123', '673575', '673576', '673577']),
  st('nelliyampathy', 'Nelliyampathy', 'நெல்லியம்பதி', 'Kerala', ['678508']),
  // ── Karnataka (Coorg, the Chikmagalur and Western Ghats hills, and the Bangalore side) ──
  st('madikeri', 'Madikeri (Coorg)', 'குடகு', 'Karnataka', ['571201']),
  st('bhagamandala', 'Bhagamandala · Talacauvery', '', 'Karnataka', ['571247']),
  st('chikmagalur', 'Chikmagalur · Mullayanagiri', 'சிக்மகளூர்', 'Karnataka', ['577101', '577130', '577131']),
  st('kemmangundi', 'Kemmangundi', '', 'Karnataka', ['577137']),
  st('sakleshpur', 'Sakleshpur', '', 'Karnataka', ['573134']),
  st('agumbe', 'Agumbe', '', 'Karnataka', ['577411']),
  st('kudremukh', 'Kudremukh', '', 'Karnataka', ['577142']),
  st('nandi-hills', 'Nandi Hills · Skandagiri', '', 'Karnataka', ['562103']),
];
