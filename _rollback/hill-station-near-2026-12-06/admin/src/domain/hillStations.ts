// The hill stations the server detects by pincode. A copy of functions/src/domain/hillStations.ts (HILL_STATIONS): change both together.
import { gstStateGroups } from "./gstStates";

/** A state or union territory by name. */
export type HillState = string;
export interface HillStation { id: string; name: string; tamil: string; state: HillState; pincodes: string[] }

const st = (id: string, name: string, tamil: string, state: HillState, pincodes: string[]): HillStation => ({ id, name, tamil, state, pincodes });

/** Every state and union territory, South India first. */
export const HILL_STATES: readonly HillState[] = gstStateGroups().flatMap(([, states]) => states.map(([, name]) => name));

export const HILL_STATIONS: readonly HillStation[] = [
  // ── Tamil Nadu ──
  st('ooty', 'Ooty', 'ஊட்டி', 'Tamil Nadu', ['643001', '643002', '643003', '643004', '643005', '643006', '643007', '643202', '643215', '643243']),
  st('coonoor', 'Coonoor', 'குன்னூர்', 'Tamil Nadu', ['643101', '643102', '643103', '643105', '643201', '643202', '643213', '643214', '643215', '643218', '643231', '643243']),
  st('kotagiri', 'Kotagiri', 'கோத்தகிரி', 'Tamil Nadu', ['643201', '643206', '643214', '643216', '643217']),
  st('kodaikanal', 'Kodaikanal', 'கொடைக்கானல்', 'Tamil Nadu', ['624101', '624103']),
  st('yercaud', 'Yercaud', 'ஏற்காடு', 'Tamil Nadu', ['636601', '636602']),
  st('valparai', 'Valparai', 'வால்பாறை', 'Tamil Nadu', ['642125', '642127']),
  st('topslip', 'Topslip', 'டாப்ஸ்லிப்', 'Tamil Nadu', ['642133']),
  st('megamalai', 'Megamalai', 'மேகமலை', 'Tamil Nadu', ['625519']),
  st('kolli-hills', 'Kolli Hills', 'கொல்லிமலை', 'Tamil Nadu', ['637411']),
  st('yelagiri', 'Yelagiri', 'ஏலகிரி', 'Tamil Nadu', ['635853']),
  st('jawadhu-hills', 'Jawadhu Hills', 'ஜவ்வாது மலை', 'Tamil Nadu', ['635703']),
  st('kalvarayan-hills', 'Kalvarayan Hills', 'கல்வராயன் மலை', 'Tamil Nadu', ['606209']),
  st('manjolai', 'Manjolai', 'மாஞ்சோலை', 'Tamil Nadu', ['627420']),
  st('kolukkumalai', 'Kolukkumalai', 'கொழுக்குமலை', 'Tamil Nadu', ['685618']),
  st('pandrimalai', 'Pandrimalai', 'பன்றிமலை', 'Tamil Nadu', ['624212']),
  st('thalavadi-hills', 'Thalavadi Hills', 'தாளவாடி மலை', 'Tamil Nadu', ['638461']),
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
